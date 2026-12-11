import type {GetServerSideProps} from 'next';
import {session, type Operator} from '../../server/http';
import {officeCsrf} from '../../server/office-auth';
import {dashboard, type Dashboard} from '../../server/dashboard';
import {OfficeEditor} from '../../components/OfficeEditor';
import {OfficeFilters, marketName, providerName} from '../../components/OfficeFilters';
import {OfficeCarPhotos} from '../../components/OfficeCarPhotos';
import {tags} from '../../lib/lead-tags';
import styles from '../../components/Office.module.css';
import panel from '../../components/admin/Panel.module.css';
import {PanelShell, type Section} from '../../components/admin/PanelShell';
import {Leads} from '../../components/admin/Leads';
import {leadList, leadQuery, type LeadList} from '../../server/office-leads';
import {pageDetail, pageList, type PageDetail, type PageList} from '../../server/office-pages';
import {pool} from '../../server/db';
import type {Resource, Version} from '../../server/revisions';
import {SitePages} from '../../components/admin/SitePages';
import {PageEditor} from '../../components/admin/PageEditor';
import {Tariffs} from '../../components/admin/Tariffs';

type SiteView = {pages?: PageList; page?: PageDetail; tariffs?: {resource: Resource; versions: Version[]}};
type Props = {u: Operator; d: Dashboard | null; leads: LeadList | null; leadQ: {status: string; search: string; lead: string}; csrf: string; listPage: number; siteView?: SiteView | null};
const names: Record<string, string> = {
  leads: 'Заявки', customers: 'Клиенты', catalog: 'Автомобили', imports: 'Импорты',
  editor: 'Страницы', tariffs: 'Тарифы', releases: 'Версии кода'
};
const shortNames: Record<string, string> = {releases: 'Версии'};
const sectionIcons: Record<string, string> = {
  leads: 'inbox', customers: 'users', catalog: 'car', imports: 'import', editor: 'layout', tariffs: 'sliders', releases: 'history'
};
const states: Record<string, string> = {
  local: 'Сохранено на сайте', pending: 'В очереди', sending: 'Отправляется', sent: 'Доставлено', review: 'Нужна сверка'
};
const date = (v: string) => new Date(v).toLocaleString('ru-RU', {timeZone: 'Asia/Vladivostok'});
const info: Record<string, string> = {
  landing: 'Страница входа', entered_at: 'Вход на сайт', cta: 'Нажатая кнопка', search_query: 'Поисковый запрос',
  referrer: 'Переход с сайта', vehicle_snapshot: 'Автомобиль на момент обращения', car: 'Автомобиль',
  calc: 'Расчёт', comment: 'Комментарий', answers: 'Ответы', email: 'Email', conversation: 'Переписка',
  phone: 'Телефон', name: 'Имя при отправке'
};

const marks: Record<string, string> = {
  customers: 'M8.5 13a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7ZM2.5 20v-1.2c0-2.3 2.7-4 6-4s6 1.7 6 4V20M15.4 6a3.4 3.4 0 0 1 0 6.5M17 15c2.5.5 4.5 1.8 4.5 4V20',
  catalog: 'M4 10l1.6-4.1A2.2 2.2 0 0 1 7.7 4.5h8.6a2.2 2.2 0 0 1 2.1 1.4L20 10M4 10h16l1 3v4H3v-4l1-3ZM5 17v2.5M19 17v2.5M6 13.5h2M16 13.5h2',
  imports: 'M12 3v11m-4-4 4 4 4-4M4 14v4a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-4',
  editor: 'M13 4H5a1 1 0 0 0-1 1v14a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-8M10 14l1-4 6.5-6.5a1.8 1.8 0 0 1 2.6 2.6L13.5 13 10 14Z',
  tariffs: 'M3 7h10m5 0h3M3 17h3m5 0h10M18 7a2.5 2.5 0 1 1-5 0 2.5 2.5 0 0 1 5 0ZM11 17a2.5 2.5 0 1 1-5 0 2.5 2.5 0 0 1 5 0Z',
  releases: 'M3.5 10a8.5 8.5 0 1 1 .7 6M3 5.5v5h5M12 7.5v5l3.5 2',
  search: 'M16 16l5 5M18 10.5a7.5 7.5 0 1 1-15 0 7.5 7.5 0 0 1 15 0Z'
};
function Icon({name}: {name: string}) {
  return <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={marks[name]}/></svg>;
}
function Empty({tab, children}: {tab: string; children: React.ReactNode}) {
  return <div className={styles.empty}><span className={styles.emptyIcon}><Icon name={tab}/></span><p>{children}</p></div>;
}

export const getServerSideProps: GetServerSideProps<Props> = async ({req, res, query, resolvedUrl}) => {
  res.setHeader('Cache-Control', 'private, no-store');
  res.setHeader('X-Robots-Tag', 'noindex');
  res.setHeader('Referrer-Policy', 'same-origin');
  const u = await session(req);
  if (!u.login) return {redirect: {destination: '/admin/login/?next='+encodeURIComponent(resolvedUrl), statusCode: 302}};
  const csrf = await officeCsrf(req, res);
  const listPage = Math.min(1e6, Number(typeof query.listPage==='string'&&/^\d+$/.test(query.listPage)?query.listPage:1))||1;
  const wantsLeads = u.leads && (query.tab === 'leads' || query.tab === undefined);
  if (wantsLeads) {
    const q = leadQuery(query);
    const lead = typeof query.lead === 'string' && /^[\da-f-]{36}$/i.test(query.lead) ? query.lead : '';
    return {props: {u, d: null, leads: await leadList(query), leadQ: {status: q.status, search: q.search, lead}, csrf, listPage}};
  }
  const empty = {leads: null, leadQ: {status: '', search: '', lead: ''}, csrf, listPage, d: null};
  if (u.edit && query.tab === 'editor') {
    const page = typeof query.path === 'string' ? await pageDetail(query.path) : null;
    return {props: {u, ...empty, siteView: page ? {page} : {pages: await pageList()}}};
  }
  if (u.edit && query.tab === 'tariffs') {
    const {rows: [r]} = await pool.query(`SELECT r.path, r.title, r.current_id::text AS current_id, v.changes, l.fields FROM office.resource r
      JOIN office.revision v ON v.id = r.current_id JOIN office.layout l ON l.hash = v.layout WHERE r.path = '@tariffs'`);
    const {rows: versions} = await pool.query(`SELECT id::text AS id, title, author, account, origin, to_char(at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') AS at
      FROM office.revision WHERE path = '@tariffs' ORDER BY id DESC LIMIT 20`);
    if (r) return {props: {u, ...empty, siteView: {tariffs: {resource: r, versions}}}};
  }
  return {props: {u, d: await dashboard(query, u), leads: null, leadQ: {status: '', search: '', lead: ''}, csrf, listPage}};
};

function value(v: unknown): string {
  if (v == null) return '';
  if (typeof v !== 'object') return String(v);
  return Object.entries(v).map(([k,n])=>k+' — '+value(n)).join('\n');
}

export default function Office(props: Props) {
  const {u, leads, leadQ, csrf, siteView} = props;
  const keys = [...(u.leads ? ['leads'] : []), ...(u.catalog ? ['catalog','imports'] : []), ...(u.edit ? ['editor','tariffs','releases'] : [])];
  const active = leads ? 'leads' : siteView ? (siteView.tariffs ? 'tariffs' : 'editor') : props.d!.tab;
  const sections: Section[] = keys.map(k => ({key: k, label: names[k], short: shortNames[k], icon: sectionIcons[k], href: '?tab=' + k,
    badge: k === 'leads' && leads ? leads.stats.waiting : undefined}));
  if (leads) return <PanelShell title="Заявки" sections={sections} active="leads" login={u.login} csrf={csrf}>
    <Leads initial={leads} query={leadQ}/>
  </PanelShell>;
  if (siteView) return <PanelShell title={siteView.page ? siteView.page.resource.title : names[active]} sections={sections} active={active} login={u.login} csrf={csrf}>
    {siteView.page ? <PageEditor detail={siteView.page} login={u.login}/>
      : siteView.pages ? <SitePages list={siteView.pages}/>
      : <Tariffs resource={siteView.tariffs!.resource} versions={siteView.tariffs!.versions} login={u.login}/>}
  </PanelShell>;
  return <PanelShell title={titleOf(props.d!)} sections={sections} active={active} login={u.login} csrf={csrf} wide={active === 'editor'}>
    <Legacy {...props} d={props.d!}/>
  </PanelShell>;
}

function titleOf(d: Dashboard) {
  return d.person ? d.person.name || 'Карточка клиента' : d.car?.name || names[d.tab] || 'Управление';
}

function Legacy({d, listPage}: Props & {d: Dashboard}) {
  const title = titleOf(d);
  const filters = d.tab==='catalog'?d.catalogFilters:d.tab==='customers'?{dateFrom:d.dateFrom,dateTo:d.dateTo}:{};
  const hasFilters = Boolean(d.search||Object.values(filters).some(Boolean));
  function officeUrl(page:number, id?:string, originPage=1) {
    const qs = new URLSearchParams({tab:d.tab});
    if(d.search)qs.set('search',d.search);
    for(const [key,value] of Object.entries(filters))if(value)qs.set(key,value);
    if(page>1)qs.set('p',String(page));
    if(id){qs.set('id',id);if(originPage>1)qs.set('listPage',String(originPage));}
    if(d.tab==='editor'&&d.resource)qs.set('path',d.resource.path);
    return '?'+qs;
  }
  const openCard = (id:string) => officeUrl(1,id,d.page);
  const paginate = (page:number) => officeUrl(page,d.person?.id||d.car?.id,listPage);

  return <>
    <div className={panel.head}><div>
      {(d.person || d.car) && <a className={panel.back} href={officeUrl(listPage)}>{d.person ? 'К списку клиентов' : 'К списку автомобилей'}</a>}
      <h1>{title}</h1></div></div>
    <div className={styles.office + ' ' + panel.legacy + (d.tab==='editor' ? ' '+styles.editorShell : '')}>
      <div className={styles.main}>
        {['customers','catalog'].includes(d.tab) && !d.person && !d.car && <OfficeFilters data={d} active={hasFilters}/>}

        {d.tab==='customers' && (d.person ? <>
          <p>{d.person.contacts.join(' · ')}</p><h2>Обращения · {d.person.total}</h2>
          {d.inquiries.map(i=><section className="panel" key={i.id}>
            <small>{date(i.created_at)} ВЛАТ · {i.form_id}</small><h3>{tags[i.tag]||i.tag}</h3>
            <p>{i.subject}</p><a href={i.page} target="_blank" rel="noreferrer">{i.page}</a>
            <dl>{Object.entries(i.details).filter(([k,v])=>!['form_tag','form_id'].includes(k)&&v!=='').map(([k,v])=><div key={k}><dt>{info[k]||k}</dt><dd>{value(v)}</dd></div>)}</dl>
            {i.deliveries.map(x=><small key={x.crm}>{x.crm==='amo'?'amoCRM':'Битрикс24'} · {states[x.status]||x.status} {x.error}</small>)}
          </section>)}
        </> : d.customers.length ? d.customers.map(c=><article key={c.id}>
          <div><a href={openCard(c.id)}>{c.name||c.contacts[0]||'Клиент'}</a><small>{c.contacts.join(' · ')}</small></div>
          <div className={styles.trailing}><strong>Обращений · {c.total}</strong><small>{date(c.last_at)} ВЛАТ</small></div>
        </article>) : <Empty tab="customers">{hasFilters?'Клиенты по выбранным условиям не найдены.':'Здесь появятся клиенты, оставившие заявку на сайте.'}</Empty>)}

        {d.tab==='catalog' && !d.car && (d.cars.length ? d.cars.map(c=><article className={styles.carRow} key={c.id}>
          <OfficeCarPhotos name={c.name} photos={c.photo?[c.photo]:[]} thumbnail={c.thumbnail} modelPhoto={c.photoKind==='model'}/>
          <div><a href={openCard(c.id)}>{c.name}</a>
            <small>{[marketName(c.country),c.year&&c.year+' г.',c.mileage!=null&&c.mileage.toLocaleString('ru-RU')+' км'].filter(Boolean).join(' · ')}</small>
            <small>{providerName(c.source)} · {c.external_id} · Обновлён {date(c.last_seen)}</small></div>
          <div className={styles.trailing}><strong>{c.price?(c.partial?'от ':'')+Number(c.price).toLocaleString('ru-RU')+' ₽':'По запросу'}</strong>
            <small>{[!c.available?'Скрыт редактором':c.archived_at?'Снят с продажи':'В каталоге',c.price_label].filter(Boolean).join(' · ')}</small></div>
        </article>) : <Empty tab="catalog">{hasFilters?'Автомобили по выбранным условиям не найдены.':'В каталоге пока нет автомобилей.'}</Empty>)}
        {d.car && <>
          <OfficeCarPhotos key={d.car.id} name={d.car.name} photos={d.car.photos} modelPhoto={d.car.photoKind==='model'} large/>
          <a href={d.car.path}>Открыть карточку на сайте</a><p>{providerName(d.car.source)} · Впервые получен {date(d.car.first_seen)} · Проверен {date(d.car.last_seen)}</p>
          <details className="panel"><summary>Данные поставщика</summary><dl>{Object.entries(d.car.attributes).map(([k,v])=><div key={k}><dt>{k}</dt><dd>{value(v)}</dd></div>)}</dl></details>
          {d.resource && <OfficeEditor data={d}/>}
        </>}

        {d.tab==='imports' && (d.batches.length ? d.batches.map(b=><article key={b.id}><div>
          <strong>{b.source} · {b.mode==='full'?'Полный снимок':b.mode==='release'?'Сборка сайта':'Обновление'}</strong>
          <small>{date(b.started_at)} ВЛАТ · {b.error||(!b.finished_at?'В работе':'Завершён')}</small>
          <p className={styles.batch}>Новых {b.added} · обновлено {b.updated} · без изменений {b.unchanged} · снято {b.withdrawn} · возвращено {b.restored}</p>
        </div></article>) : <Empty tab="imports">Выгрузки пока не поступали.</Empty>)}
        {d.tab==='releases' && (d.releases.length ? d.releases.map(r=><article key={r.id}><div>
          <strong>{r.title}</strong><small>{r.author} · {date(r.at)} ВЛАТ</small><small>Сборка {r.build} · Git {r.git_ref.slice(0,12)}</small>
        </div></article>) : <Empty tab="releases">Здесь появится история выпусков сайта.</Empty>)}
        {d.tab==='empty' && <p>Для вашей учётной записи пока не назначены разделы.</p>}
        {(d.page>1||d.more) && <div className="actions" aria-label="Страницы">
          {d.page>1&&<a href={paginate(d.page-1)}>Предыдущая страница</a>}{d.more&&<a href={paginate(d.page+1)}>Следующая страница</a>}
        </div>}
      </div>
    </div>
  </>;
}
