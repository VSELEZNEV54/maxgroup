import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { gunzipSync } from 'node:zlib';

export const markets = {
  japan: { name: 'Япония', from: 'из Японии', path: '/avto-iz-yaponii/' },
  korea: { name: 'Корея', from: 'из Кореи', path: '/avto-iz-korei/' },
  china: { name: 'Китай', from: 'из Китая', path: '/avto-iz-kitaya/' },
} as const;
export type Market = keyof typeof markets;
export type Scope = Market | 'all';
export interface Category {
  scope: Scope;
  brand: string;
  model: string;
  brandLabel: string;
  modelLabel: string;
  markets: Market[];
  target: string;
}

type Registry = { byKey: Map<string, Category>; models: Map<string, Category[]> };
const key = (scope: Scope, brand: string, model: string) => [scope, brand, model].join('/');
let loading: Promise<Registry> | undefined;

async function loadRegistry(): Promise<Registry> {
  let bytes;
  try {
    bytes = await readFile(resolve('data/seo-migration/catalog-taxonomy.tsv.gz'));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
    // Running Next directly from frontend/ in a working checkout.
    bytes = await readFile(resolve('../data/seo-migration/catalog-taxonomy.tsv.gz'));
  }
  const [header, ...lines] = gunzipSync(bytes).toString('utf8').trimEnd().split(/\r?\n/);
  const columns = header.split('\t');
  const names = ['scope','brand','model','brand_label','model_label','markets','target_path'];
  const positions = names.map(name => columns.indexOf(name));
  if (positions.includes(-1)) throw new Error('Unexpected catalog taxonomy columns');
  const registry: Registry = { byKey: new Map(), models: new Map() };
  for (const line of lines) {
    const cells = line.split('\t');
    const [scope, brand, model, brandLabel, modelLabel, available, target] = positions.map(i => cells[i]);
    if (!(scope === 'all' || Object.hasOwn(markets, scope)) || !brand || !brandLabel ||
        !target?.startsWith('/') || target.startsWith('//') || /[\\?#]/.test(target)) {
      throw new Error('Invalid catalog taxonomy row');
    }
    const row: Category = {scope: scope as Scope, brand, model, brandLabel, modelLabel, target,
      markets: available.split(',').filter((v): v is Market => Object.hasOwn(markets, v))};
    const id = key(row.scope, brand, model);
    if (registry.byKey.has(id)) throw new Error('Duplicate catalog taxonomy row');
    registry.byKey.set(id, row);
    if (model) {
      const brandKey = key(row.scope, brand, '');
      const list = registry.models.get(brandKey) || [];
      list.push(row);
      registry.models.set(brandKey, list);
    }
  }
  return registry;
}

export async function taxonomy() {
  if (!loading) loading = loadRegistry().catch(error => { loading = undefined; throw error; });
  return loading;
}

export function lookup(registry: Registry, scope: Scope, brand: string, model = '') {
  return registry.byKey.get(key(scope, brand, model));
}

export function modelsFor(registry: Registry, category: Category) {
  return registry.models.get(key(category.scope, category.brand, '')) || [];
}

export function routeCategory(path: string) {
  const match = /^\/catalog\/(brands|japan|korea|china)\/([^/]+)(?:\/([^/]+))?\/?$/.exec(path);
  if (!match) return;
  try {
    const [brand,model] = [decodeURIComponent(match[2]),decodeURIComponent(match[3] || '')];
    if (/[/\\\x00-\x1f]/.test(brand + model)) return;
    return {scope: (match[1] === 'brands' ? 'all' : match[1]) as Scope, brand, model};
  } catch { return; }
}
