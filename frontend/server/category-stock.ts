import type { ListingCard } from '../lib/content';
import type { Category } from './catalog-taxonomy';
import { pool } from './db';

export const pageSize = 24;
type StockRow = {
  id: string; title: string; url: string; year: number | null; mileage: number | null;
  grade: string | null; amount: string | null; partial: boolean; calculated: boolean;
  price_label: string; photo: string | null; uploaded: string | null; width: number | null; height: number | null;
};

function photoURL(row: StockRow) {
  if (row.uploaded) return '/media/' + row.uploaded.split('/').map(encodeURIComponent).join('/');
  if (!row.photo || row.photo.startsWith('//') || /[\\\x00-\x1f]/.test(row.photo)) return null;
  if (row.photo.startsWith('https://')) {
    try {
      const url = new URL(row.photo);
      return url.username || url.password ? null : url.href;
    } catch { return null; }
  }
  const path = '/' + row.photo.replace(/^\/+/, '');
  return /^\/(assets|media|model-media|auction-media)\//.test(path) ? path : null;
}

function card(row: StockRow): ListingCard {
  const photo = photoURL(row);
  return {
    type: 'listingCard', id: row.id, url: row.url, title: row.title, year: row.year, mileage: row.mileage,
    image: photo ? {url: photo, alt: row.title, width: row.width || 480, height: row.height || 320} : null,
    grade: row.grade, filterPrice: row.amount,
    price: row.amount === null ? 'По запросу' : (row.partial ? 'от ' : '') + BigInt(row.amount).toLocaleString('ru-RU') + ' ₽',
    priceLabel: row.calculated ? (row.partial ? 'Рассчитанная часть стоимости' : 'Предварительная цена под ключ во Владивостоке') : row.price_label,
  };
}

export async function categoryStock(category: Category, page: number) {
  const values: (number|string)[] = [category.brand];
  const filters = ['l.brand = $1'];
  if (category.model) filters.push('l.model = $' + values.push(category.model));
  if (category.scope !== 'all') filters.push('l.country = $' + values.push(category.scope));
  const offset = values.push((page - 1) * pageSize);
  // Mirror catalog_lots() publication and parent privacy checks, including expiry of model offers.
  const {rows} = await pool.query<StockRow & {total: number; lowest: string | null; countries: string[]; models: string[]}>(`
    WITH stock AS (SELECT l.id AS pk, l.country, l.model, l.external_id AS id, COALESCE(NULLIF(l.editor_name, ''), l.name) AS title,
      '/' || substr(p.url_path, length(site.url_path) + 1) || l.slug || '/' AS url,
      l.year, l.mileage, l.attributes->>'auctionGrade' AS grade, l.attributes->'photos'->>0 AS photo,
      COALESCE(l.editor_price, l.rule_price, l.price)::text AS amount, l.price_label,
      (l.editor_price IS NULL AND jsonb_typeof(l.rule_breakdown) = 'object') AS calculated,
      CASE WHEN l.editor_price IS NULL AND jsonb_typeof(l.rule_breakdown) = 'object'
        THEN COALESCE((l.rule_breakdown->>'partial')::boolean, l.partial) ELSE l.partial END AS partial,
      COALESCE(thumb.file, img.file) AS uploaded, COALESCE(thumb.width,img.width) AS width,
      COALESCE(thumb.height,img.height) AS height
    FROM catalog_carlot l
    JOIN website_sitepage parent ON parent.page_ptr_id = l.parent_id AND parent.source_present
    JOIN wagtailcore_page p ON p.id = l.parent_id AND p.live
    JOIN LATERAL (SELECT root.url_path FROM wagtailcore_site s JOIN wagtailcore_page root ON root.id = s.root_page_id
      WHERE p.path LIKE root.path || '%' ORDER BY root.depth DESC, s.is_default_site DESC, s.id LIMIT 1) site ON true
    LEFT JOIN wagtailimages_image img ON img.id = l.cover_id
    LEFT JOIN LATERAL (SELECT r.file,r.width,r.height FROM wagtailimages_rendition r WHERE r.image_id = img.id
      AND r.filter_spec = CASE WHEN l.source = 'snapshot' THEN 'width-480' ELSE 'fill-480x320' END
      ORDER BY r.id LIMIT 1) thumb ON true
    WHERE l.available AND l.source_present AND ${filters.join(' AND ')}
      AND (l.source <> 'model-offers' OR l.attributes->'expiresAt' > to_jsonb((extract(epoch FROM now()) * 1000)::bigint))
      AND NOT EXISTS (SELECT 1 FROM wagtailcore_pageviewrestriction v JOIN wagtailcore_page ancestor ON ancestor.id = v.page_id
                      WHERE p.path LIKE ancestor.path || '%'))
    -- The whole category's size and lowest full price feed the page title and description.
    SELECT stock.*, (count(*) OVER ())::int AS total,
      (min(amount::numeric) FILTER (WHERE NOT partial) OVER ())::text AS lowest,
      (SELECT array_agg(DISTINCT country ORDER BY country) FROM stock) AS countries,
      (SELECT array_agg(DISTINCT model ORDER BY model) FROM stock) AS models
    FROM stock ORDER BY pk DESC LIMIT ${pageSize + 1} OFFSET $${offset}
  `, values);
  return {cards: rows.slice(0,pageSize).map(card), more: rows.length > pageSize,
    total: rows[0]?.total ?? 0, lowest: rows[0]?.lowest ? Number(rows[0].lowest) : null,
    countries: rows[0]?.countries ?? [], models: rows[0]?.models ?? []};
}
