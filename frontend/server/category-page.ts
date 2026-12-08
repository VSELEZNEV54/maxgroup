import type { GetServerSidePropsContext, GetServerSidePropsResult } from 'next';
import { loadPage } from '../lib/cms';
import type { CategoryLanding, CategoryLink, Markup, PageContent, PageProps } from '../lib/content';
import { categoryStock } from './category-stock';
import { lookup, markets, modelsFor, routeCategory, taxonomy } from './catalog-taxonomy';
import type { Category } from './catalog-taxonomy';

function titleOf(item: Category) {
  return item.model ? item.brandLabel + ' ' + item.modelLabel : item.brandLabel;
}

function headFor(shell: Markup[], block: CategoryLanding, canonical: string, index: boolean): Markup[] {
  const title = block.heading + ' | Макс Групп';
  const description = block.cards.length
    ? block.heading + ' под заказ. Актуальные предложения, фотографии и стоимость автомобилей в каталоге Макс Групп.'
    : block.heading + ' под заказ. Заявка на индивидуальный подбор автомобиля в Макс Групп.';
  const values: Record<string,string> = {
    description, robots: index ? 'index, follow' : 'noindex, follow',
    'og:title': title, 'og:description': description, 'og:url': canonical, 'og:image:alt': block.heading,
    'twitter:title': title, 'twitter:description': description, 'twitter:image:alt': block.heading,
  };
  const head = shell.filter(node => !(node.tag === 'script' && node.attrs.type === 'application/ld+json')).map(node => {
    if (node.tag === 'title') return {...node, html:title};
    if (node.tag === 'link' && node.attrs.rel === 'canonical') return {...node, attrs:{...node.attrs, href:canonical}};
    const key = node.attrs.name || node.attrs.property;
    if (node.tag === 'meta' && Object.hasOwn(values, key)) return {...node, attrs:{...node.attrs, content:values[key]}};
    return node;
  });
  const origin = new URL(canonical).origin;
  const trail = [...block.crumbs, {label:block.name, url:new URL(canonical).pathname}];
  head.push({type:'markup',tag:'script',attrs:{type:'application/ld+json'},html:JSON.stringify({
    '@context':'https://schema.org','@type':'CollectionPage', url:canonical, name:block.heading,
    breadcrumb:{'@type':'BreadcrumbList',itemListElement:trail.map((entry,i) => ({
      '@type':'ListItem',position:i+1,name:entry.label,item:origin+entry.url,
    }))},
  }).replace(/</g, '\\u003c')});
  return head;
}

function withLanding(content: PageContent, block: CategoryLanding, canonical: string, index: boolean, path: string): PageContent {
  return {...content, head:headFor(content.head, block, canonical, index), body:content.body.map(node => {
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
    if (pageValues.length > 1 || (pageValues.length && !/^[1-9]\d{0,7}$/.test(pageValues[0]))) return {notFound:true};
    const {cards,more} = await categoryStock(item,page);
    if (page > 1 && !cards.length) return {notFound:true};

    const shell = await loadPage(ctx, '/politika-konfidencialnosti/');
    if (!('props' in shell)) return shell;
    const props = await shell.props;
    if (!('content' in props)) return {props};
    if (ctx.res.statusCode !== 200) return {props};

    const market = item.scope === 'all' ? null : markets[item.scope];
    const name = titleOf(item);
    const heading = (item.model ? name : 'Автомобили ' + name) + (market ? ' ' + market.from : '');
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
      if (scope === item.scope) continue;
      const country = lookup(registry,scope,item.brand,item.model);
      if (country) alternatives.push({label:markets[scope].name,url:country.target});
    }
    const pageUrl = (n: number) => n === 1 ? item.target : item.target + '?page=' + n;
    const block: CategoryLanding = {
      type:'categoryLanding', heading, name, crumbs, markets:alternatives, cards,
      models:item.model ? [] : modelsFor(registry,item).map(row => ({label:row.modelLabel,url:row.target})),
      previous:page>1 ? pageUrl(page - 1) : null, next:more ? pageUrl(page + 1) : null,
    };
    const origin = (process.env.SEO_ORIGIN || 'https://www.maxgroupvl.ru').replace(/\/$/, '');
    const index = process.env.SITE_INDEXABLE === '1' && cards.length > 0 && pageValues.length === 0;
    if (index) ctx.res.removeHeader('X-Robots-Tag');
    else ctx.res.setHeader('X-Robots-Tag','noindex');
    return {props:{content:withLanding(props.content, block, origin + item.target, index, item.target)}};
  } catch (cause) {
    console.error('Catalog category unavailable', cause instanceof Error ? cause.name : 'Error');
    ctx.res.statusCode = 503;
    ctx.res.setHeader('X-Robots-Tag','noindex');
    return {props:{errorStatus:503}};
  }
}
