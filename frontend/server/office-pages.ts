import {createHash} from 'node:crypto';
import {isDeepStrictEqual} from 'node:util';
import {InputError, pool, transaction} from './db.ts';
import {saveRevision, validValue, type Resource, type Slot, type Version} from './revisions.ts';

/** Site pages in the panel: list, unpublished draft per page and one-click publishing of the draft. */
export interface PageRow {path: string; title: string; image: string; group: string; edited: boolean; draft: boolean; noindex: boolean; hidden: number}
export interface PageList {pages: PageRow[]; groups: string[]; drafts: number}
export interface PageDetail {resource: Resource; draft: Record<string, unknown>; versions: Version[]; noindex: boolean}

const groups: [string, string[]][] = [
  ['Основные страницы', ['home', 'about', 'contacts', 'faq', 'calculator', 'reviews', 'video', 'delivery', 'cases', 'blog', 'sitemap', 'privacy']],
  ['Услуги и инструкции', ['service', 'guide']],
  ['Страны и подборки', ['country', 'selection']],
  ['Марки', ['brand']],
  ['Модели', ['model']],
  ['Цены под ключ', ['catalog']],
  ['Доставка по городам', ['city']],
  ['Привезённые автомобили', ['case']],
  ['Статьи блога', ['post']],
  ['Квизы', ['quiz']],
];
const other = 'Другие страницы';
const groupOf = (kind: string | null) => groups.find(([, kinds]) => kinds.includes(kind || ''))?.[0] || other;

export async function pageList(): Promise<PageList> {
  const {rows} = await pool.query(`SELECT r.path, coalesce(p.title, r.title) AS title, r.image, p.kind,
      v.changes <> '{}'::jsonb AS edited, d.path IS NOT NULL AS draft, NOT coalesce(p.allow_index, true) AS noindex,
      coalesce(jsonb_array_length(v.changes->'@blocks'->'hidden'), 0) + coalesce(jsonb_array_length(v.changes->'@blocks'->'deleted'), 0) AS hidden
    FROM office.resource r JOIN office.revision v ON v.id = r.current_id
    LEFT JOIN office.draft d ON d.path = r.path
    LEFT JOIN LATERAL (SELECT w.title, s.kind, s.allow_index FROM website_sitepage s JOIN wagtailcore_page w ON w.id = s.page_ptr_id
      WHERE s.source_path = r.path ORDER BY w.live DESC, w.id LIMIT 1) p ON true
    WHERE r.path LIKE '/%' ORDER BY r.path = '/' DESC, r.path`);
  const pages: PageRow[] = rows.map(r => ({path: r.path, title: r.title, image: r.image, group: groupOf(r.kind), edited: r.edited,
    draft: r.draft, noindex: r.noindex, hidden: Number(r.hidden)}));
  const order = [...groups.map(([name]) => name), other];
  return {pages, groups: order.filter(g => pages.some(p => p.group === g)), drafts: pages.filter(p => p.draft).length};
}

export async function pageDetail(path: string): Promise<PageDetail | null> {
  const {rows: [r]} = await pool.query(`SELECT r.path, r.title, r.current_id, v.changes, l.fields, coalesce(d.changes, '{}'::jsonb) AS draft,
      NOT coalesce((SELECT s.allow_index FROM website_sitepage s WHERE s.source_path = r.path LIMIT 1), true) AS noindex
    FROM office.resource r JOIN office.revision v ON v.id = r.current_id JOIN office.layout l ON l.hash = v.layout
    LEFT JOIN office.draft d ON d.path = r.path WHERE r.path = $1 AND r.path LIKE '/%'`, [path]);
  if (!r) return null;
  const {rows: versions} = await pool.query('SELECT id, title, author, account, origin, at FROM office.revision WHERE path = $1 ORDER BY id DESC LIMIT 20', [path]);
  return {resource: {path: r.path, title: r.title, current_id: String(r.current_id), fields: r.fields, changes: r.changes},
    draft: r.draft, versions: versions.map(v => ({...v, id: String(v.id), at: new Date(v.at).toISOString()})), noindex: r.noindex};
}

function pagePath(value: unknown) {
  if (typeof value !== 'string' || !/^\/[^\s\\]{0,511}$/.test(value)) throw new InputError('Некорректный адрес страницы.');
  return value;
}

/** Merge editor operations into the draft. A value equal to the published one leaves the draft. */
export async function saveDraft(body: Record<string, unknown>, account: string) {
  const path = pagePath(body.path);
  const patch = body.changes;
  if (!patch || typeof patch !== 'object' || Array.isArray(patch) || !Object.keys(patch).length) throw new InputError('Нет изменений.');
  return transaction(async c => {
    const {rows: [r]} = await c.query(`SELECT v.changes, l.fields, coalesce(d.changes, '{}'::jsonb) AS draft
      FROM office.resource r JOIN office.revision v ON v.id = r.current_id JOIN office.layout l ON l.hash = v.layout
      LEFT JOIN office.draft d ON d.path = r.path WHERE r.path = $1 FOR UPDATE OF r`, [path]);
    if (!r) throw new InputError('Страница не найдена.', 404);
    const fields = r.fields as Record<string, Slot>;
    const draft: Record<string, unknown> = {...r.draft};
    for (const [key, value] of Object.entries(patch)) {
      if (!Object.hasOwn(fields, key)) throw new InputError('Этот элемент нельзя изменить в редакторе. Обновите страницу.', 409);
      if (value !== null && !validValue(fields[key], value)) throw new InputError('Проверьте значение «' + fields[key].label + '».');
      draft[key] = value;
    }
    for (const [key, value] of Object.entries(draft)) {
      const published = Object.hasOwn(r.changes, key) ? r.changes[key] : null;
      if (!Object.hasOwn(fields, key) || isDeepStrictEqual(value, published)) delete draft[key];
    }
    if (Object.keys(draft).length) await c.query(`INSERT INTO office.draft(path, changes, account) VALUES($1, $2, $3)
      ON CONFLICT(path) DO UPDATE SET changes = excluded.changes, account = excluded.account, updated_at = now()`, [path, draft, account]);
    else await c.query('DELETE FROM office.draft WHERE path = $1', [path]);
    return {draft};
  });
}

export async function discardDraft(body: Record<string, unknown>) {
  await pool.query('DELETE FROM office.draft WHERE path = $1', [pagePath(body.path)]);
  return {draft: {}};
}

function summary(changes: Record<string, unknown>, fields: Record<string, Slot>) {
  const count = (kind: string) => Object.keys(changes).filter(k => fields[k]?.kind === kind).length;
  const parts = [[count('text'), 'тексты'], [count('image'), 'фото'], [count('background') + count('button'), 'цвета']]
    .filter(([n]) => n).map(([n, name]) => name + ': ' + n);
  if (Object.hasOwn(changes, '@blocks')) parts.push('порядок и видимость блоков');
  return 'Редактор страницы: ' + (parts.join(', ') || 'правки');
}

/** Publish the draft as a new revision. The release value stays available through history. */
export async function publishDraft(body: Record<string, unknown>, account: string) {
  const path = pagePath(body.path);
  const {rows: [r]} = await pool.query(`SELECT r.current_id, l.fields, d.changes FROM office.draft d
    JOIN office.resource r ON r.path = d.path JOIN office.revision v ON v.id = r.current_id JOIN office.layout l ON l.hash = v.layout
    WHERE d.path = $1`, [path]);
  if (!r) throw new InputError('На этой странице нет неопубликованных правок.', 409);
  const changes = Object.fromEntries(Object.entries(r.changes as Record<string, unknown>).filter(([k]) => Object.hasOwn(r.fields, k)));
  const revision = Object.keys(changes).length ? await saveRevision({path, expected: String(r.current_id), changes,
    title: summary(changes, r.fields), author: account}, account) : null;
  await pool.query('DELETE FROM office.draft WHERE path = $1 AND changes = $2', [path, r.changes]);
  return {published: Boolean(revision)};
}

export async function publishAll(account: string) {
  const {rows} = await pool.query('SELECT path FROM office.draft ORDER BY path');
  const failed: string[] = [];
  for (const {path} of rows) {
    try { await publishDraft({path}, account); } catch { failed.push(path); }
  }
  return {published: rows.length - failed.length, failed};
}

const imageTypes = [
  {mime: 'image/jpeg', ext: 'jpg', test: (b: Buffer) => b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff},
  {mime: 'image/png', ext: 'png', test: (b: Buffer) => b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))},
  {mime: 'image/webp', ext: 'webp', test: (b: Buffer) => b.toString('latin1', 0, 4) === 'RIFF' && b.toString('latin1', 8, 12) === 'WEBP'},
];
export const uploadLimit = 4 * 1024 * 1024;

/** Store a photo by content hash. The site serves it from /api/office/asset/ with a long cache. */
export async function storeImage(body: Buffer) {
  if (!body.length) throw new InputError('Файл пустой.');
  if (body.length > uploadLimit) throw new InputError('Фото больше 4 МБ. Уменьшите его и загрузите снова.', 413);
  const type = imageTypes.find(t => t.test(body));
  if (!type) throw new InputError('Загрузите фото в формате JPG, PNG или WebP.');
  const hash = createHash('sha256').update(body).digest('hex');
  await pool.query('INSERT INTO office.asset(hash, mime, body) VALUES($1, $2, $3) ON CONFLICT DO NOTHING', [hash, type.mime, body]);
  return {url: `/api/office/asset/${hash}/photo.${type.ext}`, hash};
}
