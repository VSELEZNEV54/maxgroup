import type { GetServerSidePropsContext, GetServerSidePropsResult } from 'next';
import { loadPage } from '../lib/cms';
import type { CategoryLanding, CategoryLink, Markup, PageContent, PageProps } from '../lib/content';
import { categoryStock } from './category-stock';
import { lookup, markets, modelsFor, routeCategory, taxonomy } from './catalog-taxonomy';
import type { Category, Market } from './catalog-taxonomy';

function titleOf(item: Category) {
  return item.model ? item.brandLabel + ' ' + item.modelLabel : item.brandLabel;
}

const plural = (n: number, forms: [string, string, string]) =>
  forms[n % 10 === 1 && n % 100 !== 11 ? 0 : n % 10 >= 2 && n % 10 <= 4 && (n % 100 < 10 || n % 100 >= 20) ? 1 : 2];
const rubles = (n: number) => Math.round(n).toLocaleString('ru-RU').replace(/\s/g, ' ') + ' ₽';
const millions = (n: number) => n >= 1e6
  ? (Math.floor(n / 1e5) / 10).toLocaleString('ru-RU') + ' млн ₽' : rubles(n);

export interface LandingFacts { fromText: string; total: number; lowest: number | null; page: number; self: string }

// Release cars have a 1200 × 630 JPEG copy for link previews (tools/og.py), like the imported pages.
function shareImage(block: CategoryLanding) {
  for (const card of block.cards) {
    const match = /^\/assets\/img\/cars\/([a-z0-9-]+)\/(\d+)\.webp$/.exec(card.image?.url || '');
    if (match) return {path: `/assets/img/og/cars-${match[1]}-${match[2]}.jpg`, alt: card.image!.alt};
  }
  return null;
}

export function landingText(block: CategoryLanding, facts: LandingFacts) {
  const subject = block.name + ' ' + facts.fromText;
  let title = facts.lowest
    ? `${subject} | купить под заказ, цены ${new Date().getFullYear()} от ${millions(facts.lowest)}`
    : `${subject} под заказ | Макс Групп`;
  let description = facts.total
    ? `${subject} под заказ: ${facts.total} ${plural(facts.total, ['автомобиль', 'автомобиля', 'автомобилей'])} в каталоге`
      + (facts.lowest ? `, цены под ключ во Владивостоке от ${rubles(facts.lowest)}` : '')
      + '. Проверка перед покупкой, доставка и растаможка.'
    : `${subject} под заказ. Подбор автомобиля на аукционах, проверка, доставка и растаможка во Владивостоке.`;
  if (facts.page > 1) {
    title += ` · Страница ${facts.page}`;
    description = `Страница ${facts.page}. ${description}`;
  }
  return {title, description};
}

function headFor(shell: Markup[], block: CategoryLanding, canonical: string, index: boolean, facts: LandingFacts): Markup[] {
  const self = facts.self;
  const {title, description} = landingText(block, facts);
  const origin = new URL(canonical).origin;
  const cover = shareImage(block);
  const values: Record<string,string> = {
    description, robots: index ? 'index, follow, max-image-preview:large' : 'noindex, follow',
    'og:title': title, 'og:description': description, 'og:url': self, 'og:image:alt': cover?.alt || block.heading,
    'twitter:title': title, 'twitter:description': description, 'twitter:image:alt': cover?.alt || block.heading,
    ...(cover ? {'og:image': origin + cover.path, 'twitter:image': origin + cover.path,
      'og:image:width': '1200', 'og:image:height': '630'} : {}),
  };
  const trail = [...block.crumbs, {label:block.name, url:new URL(self).pathname}];
  const offset = (facts.page - 1) * 24;
  const graph: unknown[] = [];
  const head = shell.flatMap(node => {
    if (node.tag === 'script' && node.attrs.type === 'application/ld+json') {
      // Keep the site-wide organization and website nodes; the page nodes describe the shell page.
      try {
        const nodes = JSON.parse(node.html || '{}')['@graph'];
        if (Array.isArray(nodes)) graph.push(...nodes.filter(item => {
          const types = [item?.['@type']].flat();
          return types.includes('Organization') || types.includes('WebSite');
        }));
      } catch { /* A malformed shell graph is replaced by the page graph below. */ }
      return [];
    }
    if (node.tag === 'title') return [{...node, html:title}];
    if (node.tag === 'link' && node.attrs.rel === 'canonical') return [{...node, attrs:{...node.attrs, href:canonical}}];
    const key = node.attrs.name || node.attrs.property;
    if (node.tag === 'meta' && Object.hasOwn(values, key)) return [{...node, attrs:{...node.attrs, content:values[key]}}];
    return [node];
  });
  graph.push({
    '@type':'BreadcrumbList', '@id':self + '#breadcrumb',
    itemListElement:trail.map((entry,i) => ({'@type':'ListItem',position:i+1,name:entry.label,item:origin+entry.url})),
  }, {
    '@type':'CollectionPage', '@id':self + '#webpage', url:self, name:block.heading, description,
    inLanguage:'ru-RU', isPartOf:{'@id':origin + '/#website'}, breadcrumb:{'@id':self + '#breadcrumb'},
    ...(cover ? {primaryImageOfPage:{'@type':'ImageObject', url:origin + cover.path, width:1200, height:630}} : {}),
    ...(block.cards.length ? {mainEntity:{'@type':'ItemList', numberOfItems:facts.total,
      itemListElement:block.cards.map((card,i) => ({'@type':'ListItem', position:offset+i+1, url:origin+card.url, name:card.title}))}} : {}),
  });
  head.push({type:'markup',tag:'script',attrs:{type:'application/ld+json'},html:JSON.stringify({
    '@context':'https://schema.org', '@graph':graph,
  }).replace(/</g, '\\u003c')});
  return head;
}

function withLanding(content: PageContent, block: CategoryLanding, canonical: string, index: boolean, path: string, facts: LandingFacts): PageContent {
  return {...content, head:headFor(content.head, block, canonical, index, facts), body:content.body.map(node => {
    if (node.type === 'main') return {...node, blocks:[block]};
    // The existing shell supplies per-request CSRF, submission IDs and stable form tags.
    if (node.type === 'markup' && node.html.includes('name="page"')) {
      return {...node, html:node.html.replace(/(<input\b(?=[^>]*\bname="page")[^>]*\bvalue=")[^"]*(")/gi, (_, before, after) => before + path + after)};
    }
    return node;
  })};
}

export async function loadPublicPage(ctx: GetServerSidePropsContext): Promise<GetServerSidePropsResult<PageProps>> {
  const raw = ctx.req.headers['x-original-uri'];
  const requestPath = typeof raw === 'string' && raw.startsWith('/') && !raw.startsWith('/_next/') ? raw : ctx.resolvedUrl;
  const path = requestPath.split('?')[0];
  const params = routeCategory(path);
  if (!params || !['GET','HEAD'].includes(ctx.req.method || '')) return loadPage(ctx);

  ctx.res.setHeader('Cache-Control', 'private, no-store');
  ctx.res.setHeader('X-MaxGroup-Renderer', 'next');
  try {
    const registry = await taxonomy();
    const item = lookup(registry, params.scope, params.brand, params.model);
    if (!item) return loadPage(ctx); // Preserve the release's ordinary branded 404 or an existing CMS page.
    const request = new URL(requestPath, 'http://local.invalid');
    if (item.target !== path) {
      return {redirect:{destination:item.target + request.search, statusCode:301}};
    }
    const pageValues = request.searchParams.getAll('page');
    const page = Number(pageValues[0] || '1');
    // Unknown page numbers get the release's branded 404, like any other missing address.
    if (pageValues.length > 1 || (pageValues.length && !/^[1-9]\d{0,7}$/.test(pageValues[0]))) return loadPage(ctx);
    const {cards,more,total,lowest,countries,models:stockedModels} = await categoryStock(item,page);
    if (page > 1 && !cards.length) return loadPage(ctx);

    const shell = await loadPage(ctx, '/politika-konfidencialnosti/');
    if (!('props' in shell)) return shell;
    const props = await shell.props;
    if (!('content' in props)) return {props};
    if (ctx.res.statusCode !== 200) return {props};

    const market = item.scope === 'all' ? null : markets[item.scope];
    const name = titleOf(item);
    // Name the markets that supply the current stock; the taxonomy lists every market the model was sold in.
    const stocked = countries.filter((scope): scope is Market => Object.hasOwn(markets, scope));
    const sources = market ? [market.from]
      : (stocked.length ? stocked : item.markets.length ? item.markets : Object.keys(markets) as Market[])
        .sort((a, b) => Object.keys(markets).indexOf(a) - Object.keys(markets).indexOf(b)).map(scope => markets[scope].from);
    // «из Японии, Кореи и Китая»
    const places = sources.map((text, i) => i ? text.replace(/^из /, '') : text);
    const fromText = places.length > 1 ? places.slice(0, -1).join(', ') + ' и ' + places.at(-1) : places[0];
    const heading = name + ' ' + fromText + ' под заказ';
    const crumbs: CategoryLink[] = [{label:'Главная',url:'/'}, {label:'Каталог',url:'/catalog/'}];
    if (market) crumbs.push({label:market.name,url:market.path});
    const brand = item.model && lookup(registry, item.scope, item.brand);
    if (brand) crumbs.push({label:item.brandLabel,url:brand.target});
    const alternatives: CategoryLink[] = [];
    if (item.scope !== 'all') {
      const all = lookup(registry, 'all', item.brand, item.model);
      if (all) alternatives.push({label:'Все страны',url:all.target});
    }
    for (const scope of item.markets) {
      if (scope === item.scope || (item.scope === 'all' && stocked.length && !stocked.includes(scope))) continue;
      const country = lookup(registry,scope,item.brand,item.model);
      if (country) alternatives.push({label:markets[scope].name,url:country.target});
    }
    const pageUrl = (n: number) => n === 1 ? item.target : item.target + '?page=' + n;
    const block: CategoryLanding = {
      type:'categoryLanding', heading, name, crumbs, markets:alternatives, cards,
      // Only models with cars: the taxonomy lists hundreds of models whose landings are empty and noindex.
      models:item.model ? [] : modelsFor(registry,item).filter(row => stockedModels.includes(row.model))
        .map(row => ({label:row.modelLabel,url:row.target})),
      previous:page>1 ? pageUrl(page - 1) : null, next:more ? pageUrl(page + 1) : null,
    };
    const origin = (process.env.SEO_ORIGIN || 'https://www.maxgroupvl.ru').replace(/\/$/, '');
    // An all-markets landing whose current stock comes from one market repeats that market's richer page.
    // It points there and stays out of the sitemap (backend/website/seo.py) until another market adds stock.
    const single = item.scope === 'all' && countries.length === 1 && Object.hasOwn(markets, countries[0])
      ? lookup(registry, countries[0] as Market, item.brand, item.model) : undefined;
    const duplicateOf = single && single.target !== item.target ? single.target : null;
    const index = process.env.SITE_INDEXABLE === '1' && cards.length > 0 && pageValues.length === 0;
    if (index) ctx.res.removeHeader('X-Robots-Tag');
    else ctx.res.setHeader('X-Robots-Tag','noindex');
    const self = origin + pageUrl(page);
    const canonical = duplicateOf && page === 1 ? origin + duplicateOf : self;
    return {props:{content:withLanding(props.content, block, canonical, index, item.target, {fromText, total, lowest, page, self})}};
  } catch (cause) {
    console.error('Catalog category unavailable', cause instanceof Error ? cause.name : 'Error');
    ctx.res.statusCode = 503;
    ctx.res.setHeader('X-Robots-Tag','noindex');
    return {props:{errorStatus:503}};
  }
}
