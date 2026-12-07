import {promisify} from 'node:util';
import {gunzip} from 'node:zlib';
import {pool} from './db.ts';

type Query = Record<string, string | string[] | undefined>;
export interface Car {
  id: string; name: string; source: string; external_id: string; path: string;
  price: string | null; price_label: string; partial: boolean; available: boolean;
  archived_at: string | null; last_seen: string; country: string; brand: string; model: string;
  year: number | null; mileage: number | null; thumbnail: string | null; photo: string | null;
  photoKind: 'lot' | 'model' | null;
}
export interface CarDetail extends Car {
  first_seen: string; editor_price: string | null; attributes: Record<string, unknown>; photos: string[];
}

const textFields = ['status','source','country','brand','model','body','fuel','drive'] as const;
const rangeColumns = {
  'year-min': 'l.year', 'year-max': 'l.year', 'price-min': 'coalesce(l.editor_price,l.rule_price,l.price)',
  'price-max': 'coalesce(l.editor_price,l.rule_price,l.price)', 'mileage-min': 'l.mileage', 'mileage-max': 'l.mileage'
} as const;
type RangeKey = keyof typeof rangeColumns;
const rangeFields = Object.keys(rangeColumns) as RangeKey[];
export type CatalogFilters = Record<(typeof textFields)[number] | RangeKey, string>;
interface Choice {value: string; label: string}
export interface CatalogOptions {
  countries: string[]; sources: string[]; brands: Choice[]; models: (Choice & {brand: string})[];
  bodies: string[]; fuels: string[]; drives: string[];
}
export function emptyCatalogOptions(): CatalogOptions {
  return {countries: [], sources: [], brands: [], models: [], bodies: [], fuels: [], drives: []};
}
function textParam(q: Query, k: string, max = 120) {
  const v = q[k];
  return typeof v === 'string' && v.length <= max ? v.trim() : '';
}
export function catalogFilters(q: Query): CatalogFilters {
  const result = {} as CatalogFilters;
  for (const key of textFields) result[key] = textParam(q, key);
  if (!['active','archived','hidden'].includes(result.status)) result.status = '';
  for (const key of rangeFields) {
    const v = textParam(q, key).replace(/[\s\u00a0]/g, '');
    result[key] = /^\d{1,12}$/.test(v) ? v : '';
  }
  return result;
}

const body = "lower(nullif(btrim(l.attributes->>'body'),''))";
const fuel = "lower(nullif(btrim(l.attributes#>>'{engine,type}'),''))";
const drive = "lower(nullif(btrim(l.attributes->>'drive'),''))";

async function readOptions(): Promise<CatalogOptions> {
  // Return one row per make/model or filter value, even for a large supplier feed.
  const {rows} = await pool.query<{
    source: string | null; country: string | null; brand: string | null; model: string | null;
    make_label: string; model_label: string; body: string | null; fuel: string | null; drive: string | null;
  }>(`WITH facets AS (
    SELECT l.source,l.country,l.brand,l.model, nullif(l.attributes->>'brand','') make_label,
      nullif(l.attributes->>'model','') model_label, ${body} body,${fuel} fuel,${drive} drive FROM catalog_carlot l
  )
  SELECT source,country,brand,model,coalesce(min(make_label),brand) make_label,
    coalesce(min(model_label),model) model_label,body,fuel,drive FROM facets
  GROUP BY GROUPING SETS ((source),(country),(brand,model),(body),(fuel),(drive))`);
  const options = emptyCatalogOptions(), brands = new Map<string,string>();
  for (const f of rows) {
    if (f.source) options.sources.push(f.source);
    if (f.country) options.countries.push(f.country);
    if (f.body) options.bodies.push(f.body);
    if (f.fuel) options.fuels.push(f.fuel);
    if (f.drive) options.drives.push(f.drive);
    if (f.brand) {
      if (!brands.has(f.brand) || f.make_label !== f.brand) brands.set(f.brand,f.make_label);
      if (f.model) options.models.push({value:f.model,label:f.model_label,brand:f.brand});
    }
  }
  const compare = new Intl.Collator('ru', {numeric:true}).compare;
  for (const key of ['sources','countries','bodies','fuels','drives'] as const) options[key].sort(compare);
  options.brands = [...brands].map(([value,label])=>({value,label})).sort((a,b)=>compare(a.label,b.label));
  options.models.sort((a,b)=>compare(a.label,b.label)||compare(a.brand,b.brand));
  return options;
}

// A short, shared cache keeps concurrent manager searches from scanning all facets.
let cachedOptions: {until: number; value: Promise<CatalogOptions>} | undefined;
function optionsForList() {
  if (!cachedOptions || cachedOptions.until < Date.now()) {
    const value: Promise<CatalogOptions> = readOptions().catch(error=>{
      if (cachedOptions?.value === value) cachedOptions = undefined;
      throw error;
    });
    cachedOptions = {until: Date.now()+30000, value};
  }
  return cachedOptions.value;
}

const common = `FROM catalog_carlot l JOIN office.stock s ON s.lot_id=l.id
  JOIN website_sitepage p ON p.page_ptr_id=l.parent_id`;
const fields = `l.id,coalesce(nullif(l.editor_name,''),l.name) name,l.source,l.external_id,
  p.source_path||l.slug||'/' path,coalesce(l.editor_price,l.rule_price,l.price) price,
  l.price_label,l.partial,l.available,s.archived_at,s.last_seen,l.country,l.brand,l.model,l.year,l.mileage`;
const mediaFields = `im.file cover_file,thumb.file thumb_file,doc.html saved_html`;
const mediaJoins = `LEFT JOIN wagtailimages_image im ON im.id=page.cover_id
  LEFT JOIN LATERAL (SELECT file FROM wagtailimages_rendition WHERE image_id=im.id AND
    filter_spec=CASE WHEN page.source='snapshot' THEN 'width-480' ELSE 'fill-480x320' END ORDER BY id LIMIT 1) thumb ON true
  LEFT JOIN office.lot_document doc ON doc.lot_id=page.id AND page.archived_at IS NOT NULL`;

type MediaRow = {cover_file: string | null; thumb_file: string | null; saved_html: Buffer | null; supplier_photos: unknown};
type RawCar = Omit<Car,'thumbnail'|'photo'|'photoKind'> & MediaRow;
const unzip = promisify(gunzip);

function imageUrl(raw: unknown): string | null {
  if (typeof raw !== 'string' || !raw || raw.length > 4096 || /[\\\s\u0000-\u001f]/.test(raw) || raw.startsWith('//')) return null;
  try {
    if (raw.startsWith('https://')) {
      const url = new URL(raw);
      return !url.username && !url.password ? url.href : null;
    }
    const url = new URL('/'+raw.replace(/^\//,''), 'http://local.invalid');
    return /^\/(?:assets\/img|media|model-media|auction-media)\//.test(url.pathname) ? url.pathname+url.search : null;
  } catch { return null; }
}

// The retained public gallery is gzip HTML. Its lot-specific links point at the durable media volume.
async function archiveGallery(bytes: Buffer, firstOnly: boolean) {
  const images: {url: string; model: boolean}[] = [];
  let html: string;
  try {
    html = (await unzip(bytes, {maxOutputLength: 16*1024*1024})).toString('utf8');
  } catch {
    // A damaged legacy snapshot must not hide the supplier's retained photo list.
    return images;
  }
  for (const [tag] of html.matchAll(/<a\s[^>]*\bdata-gallery-item(?=[\s=>])[^>]*>/gi)) {
    const url = imageUrl(/\shref="([^"]+)"/i.exec(tag)?.[1]);
    if (url) images.push({url, model: /\sdata-alt="Фото модели(?:\s|")/iu.test(tag)});
    if (firstOnly && images.length) break;
  }
  return images;
}

async function photoData(row: RawCar, firstOnly: boolean) {
  const cover = row.cover_file && imageUrl('/media/'+row.cover_file);
  const rendition = cover && row.thumb_file && imageUrl('/media/'+row.thumb_file);
  let gallery = row.saved_html ? await archiveGallery(row.saved_html, firstOnly) : [];
  if (!gallery.length && Array.isArray(row.supplier_photos)) {
    gallery = row.supplier_photos.map(imageUrl).filter((url):url is string=>!!url)
      .map(url=>({url, model: row.source==='model-offers' && url.startsWith('/assets/img/')}));
  }
  const lotImages = gallery.filter(p=>!p.model).map(p=>p.url);
  if (cover) lotImages.unshift(cover);
  const photos = [...new Set(lotImages.length ? lotImages : gallery.map(p=>p.url))];
  const photo = photos[0] ?? null;
  const photoKind: Car['photoKind'] = !photo ? null : lotImages.length ? 'lot' : 'model';
  return {photo, thumbnail:rendition || photo, photoKind, photos};
}

type ListRow = RawCar & {cover_id: number|null};
export async function catalogList(q: Query, page: number, pageSize: number) {
  const filters = catalogFilters(q), params: string[] = [], clauses: string[] = [];
  const bind = (v: string) => { params.push(v); return '$'+params.length; };
  const search = textParam(q,'search');
  if (search) {
    const p = bind('%'+search.replace(/[\\%_]/g,'\\$&')+'%');
    clauses.push(`(l.name ILIKE ${p} OR l.editor_name ILIKE ${p} OR l.external_id ILIKE ${p})`);
  }
  for (const key of ['country','source','brand','model'] as const) {
    if (filters[key]) clauses.push(`l.${key}=${bind(filters[key])}`);
  }
  for (const [key,expr] of [['body',body],['fuel',fuel],['drive',drive]] as const) {
    if (filters[key]) clauses.push(`${expr}=lower(${bind(filters[key])})`);
  }
  for (const key of rangeFields) {
    if (filters[key]) clauses.push(`${rangeColumns[key]} ${key.endsWith('-min')?'>=':'<='} ${bind(filters[key])}::bigint`);
  }
  if (filters.status==='active') clauses.push('l.available AND s.archived_at IS NULL');
  if (filters.status==='archived') clauses.push('l.available AND s.archived_at IS NOT NULL');
  if (filters.status==='hidden') clauses.push('NOT l.available');
  const limit = bind(String(pageSize+1)), offset = bind(String((page-1)*pageSize));
  const sql = `SELECT page.*, ${mediaFields} FROM (
    SELECT ${fields},l.cover_id,l.attributes->'photos' supplier_photos
    ${common} ${clauses.length?'WHERE '+clauses.join(' AND '):''}
    ORDER BY s.last_seen DESC,l.id DESC LIMIT ${limit} OFFSET ${offset}
  ) page ${mediaJoins} ORDER BY page.last_seen DESC,page.id DESC`;
  const [{rows}, catalogOptions] = await Promise.all([pool.query<ListRow>(sql,params), optionsForList()]);
  const cars: Car[] = await Promise.all(rows.slice(0,pageSize).map(async row=>{
    const {photo,thumbnail,photoKind} = await photoData(row,true);
    const {saved_html,supplier_photos,cover_id,cover_file,thumb_file,...rest} = row;
    return {...rest,photo,thumbnail,photoKind};
  }));
  return {cars,more:rows.length>pageSize,catalogOptions,catalogFilters:filters};
}
export async function catalogDetail(id: string): Promise<CarDetail|null> {
  type DetailRow = ListRow & Pick<CarDetail,'first_seen'|'editor_price'|'attributes'>;
  const {rows:[row]} = await pool.query<DetailRow>(`SELECT page.*, ${mediaFields} FROM (
    SELECT ${fields},l.cover_id,l.attributes->'photos' supplier_photos,l.attributes,l.editor_price,s.first_seen
    ${common} WHERE l.id=$1
  ) page ${mediaJoins}`,[id]);
  if (!row) return null;
  const media = await photoData(row,false);
  const {saved_html,supplier_photos,cover_id,cover_file,thumb_file,...rest} = row;
  return {...rest,...media};
}
