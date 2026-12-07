import { readFile, rename, writeFile } from 'node:fs/promises';
import { get, type IncomingMessage } from 'node:http';
import { pathToFileURL } from 'node:url';
import { setTimeout as delay } from 'node:timers/promises';

type Publications = Record<string, string>;
type Pending = {
  before: string | null;
  version: string | null;
  attempts: number;
  retryAt: number | null;
  lastStatus?: number;
};
type State = {
  origin: string;
  publications: Publications | null;
  pending: Record<string, Pending>;
};
type Mode = 'dry-run' | 'live';

const INTERVAL_MS = 60_000;
const MAX_ATTEMPTS = 5;
const BATCH_SIZE = 100;
const endpoint = 'https://api.indexnow.org/indexnow';
const manifestUrl = 'http://web:8000/_util/seo/publications.json';

export function observe(state: State, snapshot: Publications): boolean {
  const previous = state.publications;
  state.publications = snapshot;
  if (previous === null) return true;
  let changed = false;
  for (const path of new Set([...Object.keys(previous), ...Object.keys(snapshot)])) {
    const old = previous[path] ?? null;
    const version = snapshot[path] ?? null;
    if (old === version) continue;
    const before = state.pending[path] ? state.pending[path].before : old;
    if (before === version) delete state.pending[path];
    else state.pending[path] = { before, version, attempts: 0, retryAt: 0 };
    changed = true;
  }
  return changed;
}

export function recordResponse(event: Pending, status: number, retryAfter: string | null, now: number) {
  event.attempts++;
  event.lastStatus = status;
  const retryable = status === 0 || status === 429 || status >= 500;
  const seconds = retryAfter && /^\d+$/.test(retryAfter) ? Number(retryAfter) : NaN;
  const specified = Number.isNaN(seconds) ? Date.parse(retryAfter ?? '') : now + seconds * 1000;
  event.retryAt = retryable && event.attempts < MAX_ATTEMPTS
    ? Math.max(now + INTERVAL_MS * 2 ** (event.attempts - 1), specified || 0)
    : null;
}

export function payload(origin: string, key: string, paths: string[]) {
  return {
    host: new URL(origin).host,
    key,
    keyLocation: new URL('/' + key + '.txt', origin).href,
    urlList: paths.map(path => new URL(path, origin).href),
  };
}

function validPath(path: string) {
  return /^\/(?:[^/?#\\]+\/)*$/.test(path) && new URL(path, 'https://valid.example').pathname === encodeURI(decodeURI(path));
}

function log(event: string, details: object = {}) {
  console.log(JSON.stringify({ time: new Date().toISOString(), event, ...details }));
}

async function readSnapshot(origin: string, mode: Mode): Promise<Publications> {
  const host = new URL(mode === 'live' ? origin : process.env.PUBLIC_ORIGIN || 'http://localhost:8000').host;
  // The CMS resolves the site using the public Host even on the private Docker network.
  const response = await new Promise<IncomingMessage>((resolve, reject) => {
    get(manifestUrl, { headers: { Host: host }, signal: AbortSignal.timeout(15000) }, resolve).on('error', reject);
  });
  if (response.statusCode !== 200) {
    response.resume();
    throw new Error('Манифест публикаций: HTTP ' + response.statusCode);
  }
  response.setEncoding('utf8');
  let body = '';
  for await (const chunk of response) body += chunk;
  const snapshot = JSON.parse(body);
  if (snapshot.origin !== origin || (mode === 'live' && snapshot.indexable !== true) ||
      !snapshot.urls || !snapshot.urls['/'] ||
      !Object.entries(snapshot.urls).every(([path, version]) => validPath(path) && typeof version === 'string' && /^[a-f0-9]{64}$/.test(version))) {
    throw new Error('Манифест публикаций не соответствует основному сайту.');
  }
  return snapshot.urls as Publications;
}

async function checkKey(origin: string, key: string) {
  const response = await fetch(new URL('/' + key + '.txt', origin), {
    redirect: 'error', signal: AbortSignal.timeout(6000),
  });
  if (response.status !== 200 || (await response.text()).trim() !== key) {
    throw new Error('Файл ключа IndexNow не подтверждён на основном домене.');
  }
}

async function publicVersion(origin: string, path: string, version: string | null) {
  try {
    const response = await fetch(new URL(path, origin), {
      method: 'HEAD', redirect: 'manual', signal: AbortSignal.timeout(8000),
    });
    const next = response.headers.get('x-maxgroup-renderer') === 'next';
    const noindex = /\bnoindex\b/i.test(response.headers.get('x-robots-tag') ?? '');
    if (!next) return false;
    if (version === null) return [301, 308, 401, 403, 404, 410].includes(response.status) || (response.status === 200 && noindex);
    return response.status === 200 && !noindex;
  } catch {
    return false;
  }
}

async function loadState(file: string, origin: string): Promise<State> {
  try {
    const state = JSON.parse(await readFile(file, 'utf8')) as State;
    if (state.origin !== origin || !state.publications?.['/'] || !state.pending) {
      throw new Error('Состояние IndexNow не соответствует сайту.');
    }
    return state;
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== 'ENOENT') throw err;
    return { origin, publications: null, pending: {} };
  }
}

async function save(file: string, state: State) {
  await writeFile(file + '.tmp', JSON.stringify(state), { mode: 0o600 });
  await rename(file + '.tmp', file);
}

async function tick(file: string, origin: string, key: string, mode: Mode, retry: boolean) {
  const snapshot = await readSnapshot(origin, mode);
  const state = await loadState(file, origin);
  const first = state.publications === null;
  const changed = observe(state, snapshot);
  if (retry) {
    for (const event of Object.values(state.pending)) {
      if (event.retryAt === null) Object.assign(event, { attempts: 0, retryAt: 0 });
    }
  }
  if (changed || retry) await save(file, state);
  if (first) log('baseline', { origin, urls: Object.keys(snapshot).length });
  const now = Date.now();
  const ready = Object.entries(state.pending).filter(([, e]) => e.retryAt !== null && e.retryAt <= now).slice(0, BATCH_SIZE);
  if (!ready.length) return;
  let batch = ready;
  if (mode === 'live') {
    await checkKey(origin, key);
    batch = [];
    for (let i = 0; i < ready.length; i += 5) {
      const group = ready.slice(i, i + 5);
      const verified = await Promise.all(group.map(([path, e]) => publicVersion(origin, path, e.version)));
      group.forEach((entry, index) => {
        if (verified[index]) batch.push(entry);
        else entry[1].retryAt = now + INTERVAL_MS;
      });
    }
    if (batch.length !== ready.length) log('waiting_for_publication', { count: ready.length - batch.length });
    if (!batch.length) {
      await save(file, state);
      return;
    }
  }
  const body = payload(origin, key, batch.map(([path]) => path));
  const versions = Object.fromEntries(batch.map(([path, event]) => [path, event.version]));
  if (mode === 'dry-run') {
    log('dry-run', { host: body.host, urlList: body.urlList, versions });
    for (const [path] of batch) delete state.pending[path];
  } else {
    let status = 0;
    let retryAfter: string | null = null;
    try {
      const response = await fetch(endpoint, {
        method: 'POST', body: JSON.stringify(body), redirect: 'error',
        headers: { 'Content-Type': 'application/json; charset=utf-8' },
        signal: AbortSignal.timeout(15000),
      });
      status = response.status;
      retryAfter = response.headers.get('retry-after');
      await response.body?.cancel();
    } catch {
      // Keep the batch in the queue when the provider response is unavailable.
    }
    for (const [path, event] of batch) {
      recordResponse(event, status, retryAfter, Date.now());
      if (status === 200 || status === 202) delete state.pending[path];
    }
    log('delivery', { status, versions, attempts: batch.map(([, event]) => event.attempts) });
  }
  await save(file, state);
}

async function main() {
  const mode = process.env.INDEXNOW_MODE;
  if (mode !== 'live' && mode !== 'dry-run') return;
  const origin = (process.env.SEO_ORIGIN || 'https://www.maxgroupvl.ru').replace(/\/+$/, '');
  const key = process.env.INDEXNOW_KEY?.trim() ?? '';
  if (!origin.startsWith('https://') || new URL(origin).origin !== origin ||
      (mode === 'live' && (process.env.SITE_INDEXABLE !== '1' || process.env.PUBLIC_ORIGIN?.replace(/\/+$/, '') !== origin ||
        !/^[a-zA-Z0-9-]{8,128}$/.test(key)))) {
    throw new Error('Проверьте адрес сайта и настройки IndexNow.');
  }
  const once = process.argv.includes('--once');
  let retry = process.argv.includes('--retry');
  for (;;) {
    try {
      await tick('/state/' + mode + '.json', origin, key, mode, retry);
      retry = false;
    } catch (error) {
      log('error', { message: error instanceof Error ? error.message : String(error) });
      if (once) process.exitCode = 1;
    }
    if (once) return;
    await delay(INTERVAL_MS);
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  await main();
}
