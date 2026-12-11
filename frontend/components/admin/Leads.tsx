import {useCallback, useEffect, useRef, useState} from 'react';
import {Icon} from './PanelShell';
import styles from './Panel.module.css';
import {tags} from '../../lib/lead-tags';
import type {LeadDetail, LeadList, LeadRow} from '../../server/office-leads';

export const statusNames: Record<string, string> = {
  new: 'Новая', work: 'В работе', offer: 'Расчёт отправлен', contract: 'Договор', won: 'Сделка', lost: 'Отказ', spam: 'Спам'
};
const deliveryNames: Record<string, string> = {
  local: 'Сохранена на сайте, отправка в CRM выключена', pending: 'В очереди', sending: 'Отправляется', sent: 'Доставлена', review: 'Нужна проверка'
};
const crmNames: Record<string, string> = {amo: 'amoCRM', bitrix: 'Битрикс24'};
const detailNames: Record<string, string> = {
  cta: 'Нажатая кнопка', comment: 'Комментарий клиента', answers: 'Ответы', calc: 'Расчёт', car: 'Автомобиль',
  landing: 'Страница входа', entered_at: 'Вход на сайт', referrer: 'Переход с сайта', search_query: 'Поисковый запрос',
  utm_source: 'utm_source', utm_medium: 'utm_medium', utm_campaign: 'utm_campaign', utm_term: 'utm_term', utm_content: 'utm_content',
  source: 'Источник', conversation: 'Переписка', createdAt: 'Время в браузере',
};
const hidden = new Set(['vehicle_snapshot', 'receipt', 'office_v1', 'createdAt']);
const order = ['cta', 'comment', 'answers', 'calc', 'car', 'conversation', 'landing', 'entered_at', 'referrer', 'search_query',
  'utm_source', 'utm_medium', 'utm_campaign', 'utm_term', 'utm_content'];

const tz = 'Asia/Vladivostok';
function when(v: string) {
  const d = new Date(v), now = new Date();
  const day = (x: Date) => x.toLocaleDateString('ru-RU', {timeZone: tz});
  const time = d.toLocaleTimeString('ru-RU', {timeZone: tz, hour: '2-digit', minute: '2-digit'});
  if (day(d) === day(now)) return 'Сегодня, ' + time;
  if (day(d) === day(new Date(now.getTime() - 864e5))) return 'Вчера, ' + time;
  return d.toLocaleDateString('ru-RU', {timeZone: tz, day: 'numeric', month: 'short', year: d.getFullYear() === now.getFullYear() ? undefined : 'numeric'}) + ', ' + time;
}
export function formatPhone(p: string) {
  const d = p.replace(/\D/g, '');
  return d.length === 11 ? `+7 (${d.slice(1, 4)}) ${d.slice(4, 7)}-${d.slice(7, 9)}-${d.slice(9)}` : p;
}
function text(v: unknown): string {
  if (v == null) return '';
  if (typeof v !== 'object') return String(v);
  if (Array.isArray(v)) return v.map(text).join('\n');
  return Object.entries(v).map(([k, x]) => k + ' — ' + text(x)).join('\n');
}
function csrf() {
  return decodeURIComponent(document.cookie.match(/(?:^|;\s*)csrftoken=([^;]+)/)?.[1] || '');
}
async function api<T>(url: string, init?: RequestInit & {json?: unknown}): Promise<T> {
  const res = await fetch(url, {
    ...init, cache: 'no-store', credentials: 'same-origin',
    headers: {Accept: 'application/json', ...(init?.json !== undefined ? {'Content-Type': 'application/json', 'X-CSRFToken': csrf()} : {})},
    body: init?.json !== undefined ? JSON.stringify(init.json) : undefined,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || 'Не удалось выполнить действие. Обновите страницу.');
  return data as T;
}

function Status({status}: {status: string}) {
  return <span className={styles.pill + ' ' + styles['st_' + status]}>{statusNames[status] || status}</span>;
}

export function Leads({initial, query}: {initial: LeadList; query: {status: string; search: string; lead: string}}) {
  const [data, setData] = useState(initial);
  const [status, setStatus] = useState(query.status);
  const [search, setSearch] = useState(query.search);
  const [mode, setMode] = useState<'list' | 'kanban'>('list');
  const [open, setOpen] = useState(query.lead);
  const [toast, setToast] = useState<{text: string; error?: boolean} | null>(null);
  const [page, setPage] = useState(1);
  const first = useRef(true);

  useEffect(() => { if (localStorage.getItem('mg-leads-view') === 'kanban') setMode('kanban'); }, []);
  useEffect(() => { if (toast) { const t = setTimeout(() => setToast(null), 3200); return () => clearTimeout(t); } }, [toast]);

  const load = useCallback(async (p = 1) => {
    const qs = new URLSearchParams();
    if (status) qs.set('status', status);
    if (search) qs.set('search', search);
    if (p > 1) qs.set('p', String(p));
    if (mode === 'kanban') qs.set('board', '1');
    try {
      setData(await api<LeadList>('/api/office/leads/?' + qs));
      setPage(p);
    } catch (e) { setToast({text: (e as Error).message, error: true}); }
  }, [status, search, mode]);

  useEffect(() => {
    if (first.current) { first.current = false; if (mode === 'list') return; }
    const t = setTimeout(() => load(1), search ? 300 : 0);
    return () => clearTimeout(t);
  }, [load, mode, search]);

  useEffect(() => {
    const qs = new URLSearchParams({tab: 'leads'});
    if (status) qs.set('status', status);
    if (search) qs.set('search', search);
    if (open) qs.set('lead', open);
    history.replaceState(history.state, '', '?' + qs);
  }, [status, search, open]);

  async function move(id: string, to: string) {
    const row = data.rows.find(r => r.id === id);
    if (!row || row.status === to) return;
    setData(d => ({...d, rows: d.rows.map(r => r.id === id ? {...r, status: to} : r)}));
    try {
      await api('/api/office/leads/' + id + '/', {method: 'PATCH', json: {status: to}});
      setToast({text: 'Статус: ' + statusNames[to]});
      load(page);
    } catch (e) { setToast({text: (e as Error).message, error: true}); load(page); }
  }

  const s = data.stats;
  const exportQs = new URLSearchParams();
  if (status) exportQs.set('status', status);
  if (search) exportQs.set('search', search);
  return <>
    <div className={styles.head}>
      <div><h1>Заявки</h1><p>Все обращения с форм, квизов, калькулятора и чата. Заявка сначала сохраняется на сайте, поэтому не теряется, даже если CRM недоступна.</p></div>
      <div className={styles.headActions}>
        <a className={styles.btn + ' ' + styles.btnLight} href={'/api/office/leads-export/?' + exportQs}><Icon name="download"/>Выгрузить в Excel</a>
      </div>
    </div>
    <div className={styles.stats}>
      <div className={styles.stat + ' ' + styles.statAccent}><b>{s.today}</b><span>заявок сегодня</span></div>
      <div className={styles.stat}><b>{s.week}</b><span>за 7 дней</span></div>
      <button type="button" className={styles.stat} style={{border: 0, textAlign: 'left'}} onClick={() => setStatus('new')}><b>{s.waiting}</b><span>ждут звонка</span></button>
      <div className={styles.stat + (s.problems ? ' ' + styles.statAlert : '')}><b>{s.problems}</b><span>{s.problems ? 'нужна проверка доставки в CRM' : 'ошибок доставки нет'}</span></div>
    </div>
    <div className={styles.toolbar}>
      {mode === 'list' && <div className={styles.chips} role="group" aria-label="Статус">
        <button type="button" className={styles.chip} aria-pressed={!status} onClick={() => setStatus('')}>Все <small>{s.counts.all || 0}</small></button>
        {Object.entries(statusNames).map(([k, v]) => <button key={k} type="button" className={styles.chip} aria-pressed={status === k}
          onClick={() => setStatus(k)}>{v} <small>{s.counts[k] || 0}</small></button>)}
      </div>}
      <div className={styles.toolbarEnd}>
        <label className={styles.search}><span className={styles.srOnly}>Поиск</span><Icon name="search"/>
          <input className={styles.input} type="search" placeholder="Имя, телефон, автомобиль" value={search} maxLength={120}
            onChange={e => setSearch(e.target.value)}/></label>
        <div className={styles.seg} role="group" aria-label="Вид">
          <button type="button" aria-pressed={mode === 'list'} onClick={() => { setMode('list'); localStorage.setItem('mg-leads-view', 'list'); }}><Icon name="list"/>Список</button>
          <button type="button" aria-pressed={mode === 'kanban'} onClick={() => { setMode('kanban'); localStorage.setItem('mg-leads-view', 'kanban'); }}><Icon name="kanban"/>Канбан</button>
        </div>
      </div>
    </div>
    {mode === 'list' ? <LeadTable rows={data.rows} onOpen={setOpen} filtered={Boolean(status || search)}/> : <Board rows={data.rows} onOpen={setOpen} onMove={move}/>}
    {mode === 'list' && (page > 1 || data.more) && <div className={styles.more}>
      {page > 1 && <button type="button" className={styles.btn + ' ' + styles.btnLight} onClick={() => load(page - 1)}>Предыдущие</button>}
      {data.more && <button type="button" className={styles.btn + ' ' + styles.btnLight} onClick={() => load(page + 1)}>Следующие 50</button>}
    </div>}
    {open && <LeadDrawer id={open} onClose={() => setOpen('')} onChanged={() => load(page)} notify={setToast}/>}
    {toast && <div role="status" className={styles.toast + (toast.error ? ' ' + styles.toastErr : '')}>{toast.text}</div>}
  </>;
}

function LeadTable({rows, onOpen, filtered}: {rows: LeadRow[]; onOpen: (id: string) => void; filtered: boolean}) {
  if (!rows.length) return <div className={styles.empty}>
    <b>{filtered ? 'Ничего не найдено' : 'Заявок пока нет'}</b>
    {filtered ? 'Измените статус или поисковый запрос.' : 'Как только посетитель отправит форму на сайте, заявка появится здесь.'}
  </div>;
  return <table className={styles.table}>
    <thead><tr><th>Когда</th><th>Клиент</th><th>Обращение</th><th>Страница</th><th>Статус</th></tr></thead>
    <tbody>{rows.map(r => <tr key={r.id} className={r.status === 'new' ? styles.rowNew : undefined} onClick={() => onOpen(r.id)}>
      <td className={styles.nowrap}>{when(r.created_at)}</td>
      <td data-cell="name"><a className={styles.rowLink} href={'?tab=leads&lead=' + r.id} onClick={e => { e.preventDefault(); onOpen(r.id); }}>{r.name || 'Без имени'}</a>
        <span className={styles.sub}>{[r.phone && formatPhone(r.phone), r.email].filter(Boolean).join(' · ')}</span></td>
      <td>{tags[r.tag] || r.tag}<span className={styles.sub}>{r.car || r.subject}</span>
        {r.problem && <span className={styles.warn}><Icon name="alert"/>Нужна проверка доставки</span>}</td>
      <td><span className={styles.sub}>{r.page}</span></td>
      <td data-cell="status"><Status status={r.status}/></td>
    </tr>)}</tbody>
  </table>;
}

function Board({rows, onOpen, onMove}: {rows: LeadRow[]; onOpen: (id: string) => void; onMove: (id: string, to: string) => void}) {
  const [over, setOver] = useState('');
  const [drag, setDrag] = useState('');
  return <div className={styles.kanban}>
    {Object.entries(statusNames).map(([k, v]) => {
      const list = rows.filter(r => r.status === k);
      return <section key={k} aria-label={v} className={styles.kcol + (over === k ? ' ' + styles.kcolOver : '')}
        onDragOver={e => { e.preventDefault(); setOver(k); }} onDragLeave={() => setOver('')}
        onDrop={e => { e.preventDefault(); setOver(''); const id = e.dataTransfer.getData('text/plain'); if (id) onMove(id, k); }}>
        <div className={styles.khead}><span>{v}</span><small>{list.length}</small></div>
        {list.map(r => <button key={r.id} type="button" draggable className={styles.kcard + (drag === r.id ? ' ' + styles.kcardDragging : '')}
          onDragStart={e => { e.dataTransfer.setData('text/plain', r.id); e.dataTransfer.effectAllowed = 'move'; setDrag(r.id); }}
          onDragEnd={() => setDrag('')} onClick={() => onOpen(r.id)}>
          <b>{r.name || 'Без имени'}</b>
          <span>{r.phone ? formatPhone(r.phone) : r.email}</span>
          <span>{tags[r.tag] || r.tag}{r.car ? ' · ' + r.car : ''}</span>
          <span>{when(r.created_at)}</span>
          {r.problem && <span className={styles.warn}><Icon name="alert"/>Проверить доставку</span>}
        </button>)}
      </section>;
    })}
  </div>;
}

function LeadDrawer({id, onClose, onChanged, notify}: {id: string; onClose: () => void; onChanged: () => void; notify: (t: {text: string; error?: boolean}) => void}) {
  const [lead, setLead] = useState<LeadDetail | null>(null);
  const [error, setError] = useState('');
  const [comment, setComment] = useState('');
  const [busy, setBusy] = useState(false);
  const closeRef = useRef<HTMLButtonElement>(null);
  const closing = useRef(onClose);
  closing.current = onClose;
  useEffect(() => {
    let live = true;
    setLead(null); setError('');
    api<LeadDetail>('/api/office/leads/' + id + '/').then(v => live && setLead(v)).catch(e => live && setError((e as Error).message));
    closeRef.current?.focus();
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') closing.current(); };
    document.addEventListener('keydown', key);
    const overflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => { live = false; document.removeEventListener('keydown', key); document.body.style.overflow = overflow; };
  }, [id]);

  async function change(json: Record<string, unknown>, done: string, url = '/api/office/leads/' + id + '/', method = 'PATCH') {
    setBusy(true);
    try {
      setLead(await api<LeadDetail>(url, {method, json}));
      notify({text: done}); onChanged();
      return true;
    } catch (e) { notify({text: (e as Error).message, error: true}); return false; } finally { setBusy(false); }
  }

  const digits = lead?.phone.replace(/\D/g, '') || '';
  const snapshot = lead?.details.vehicle_snapshot as Record<string, unknown> | undefined;
  const rows = lead ? Object.entries(lead.details).filter(([k, v]) => !hidden.has(k) && v !== '' && v != null)
    .sort(([a], [b]) => (order.indexOf(a) + 1 || 99) - (order.indexOf(b) + 1 || 99)) : [];
  return <>
    <div className={styles.drawerBg} onClick={onClose}/>
    <aside className={styles.drawer} role="dialog" aria-modal="true" aria-labelledby="lead-title">
      <div className={styles.drawerHead}>
        <div style={{minWidth: 0}}>
          <h2 id="lead-title">{lead ? lead.name || 'Без имени' : 'Заявка'}</h2>
          {lead && <p>{when(lead.created_at)} · {tags[lead.tag] || lead.tag}</p>}
        </div>
        <button ref={closeRef} type="button" className={styles.btn + ' ' + styles.btnGhost + ' ' + styles.btnIcon} onClick={onClose} aria-label="Закрыть"><Icon name="x"/></button>
      </div>
      <div className={styles.drawerBody}>
        {error && <div className={styles.noteBox + ' ' + styles.noteErr}>{error}</div>}
        {!lead && !error && <div className={styles.loading}>Загружаем заявку…</div>}
        {lead && <>
          <section className={styles.card}>
            {lead.phone && <a className={styles.phoneBig} href={'tel:+' + digits}>{formatPhone(lead.phone)}</a>}
            {lead.email && <div><a href={'mailto:' + lead.email}>{lead.email}</a></div>}
            <div className={styles.contact}>
              {lead.phone && <a className={styles.btn} href={'tel:+' + digits}><Icon name="phone"/>Позвонить</a>}
              {lead.phone && <a className={styles.btn + ' ' + styles.wa} href={'https://wa.me/' + digits} target="_blank" rel="noreferrer"><Icon name="message"/>WhatsApp</a>}
              {lead.phone && <a className={styles.btn + ' ' + styles.tg} href={'https://t.me/+' + digits} target="_blank" rel="noreferrer"><Icon name="send"/>Telegram</a>}
              {!lead.phone && lead.email && <a className={styles.btn} href={'mailto:' + lead.email}>Написать</a>}
            </div>
          </section>
          <section className={styles.card}>
            <label className={styles.field}><span className={styles.fieldLabel}>Статус</span>
              <select className={styles.select} value={lead.status} disabled={busy}
                onChange={e => change({status: e.target.value}, 'Статус: ' + statusNames[e.target.value])}>
                {Object.entries(statusNames).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
              </select></label>
          </section>
          <section className={styles.card}>
            <h2>Обращение</h2>
            <dl className={styles.dl}>
              <dt>Тип</dt><dd>{tags[lead.tag] || lead.tag}</dd>
              <dt>Тема</dt><dd>{lead.subject}</dd>
              {lead.form_id && <><dt>Форма</dt><dd>{lead.form_id}</dd></>}
              {snapshot && <><dt>Автомобиль</dt><dd>
                {snapshot.path || snapshot.slug ? <a href={String(snapshot.path || lead.page)} target="_blank" rel="noreferrer">{String(snapshot.name || snapshot.title)}</a> : String(snapshot.name || snapshot.title)}
                {snapshot.price ? '\n' + (snapshot.partial ? 'от ' : '') + Number(snapshot.price).toLocaleString('ru-RU') + ' ₽' + (snapshot.price_label ? ' · ' + snapshot.price_label : '') : ''}
                {snapshot.external_id ? '\nЛот ' + snapshot.external_id : ''}
              </dd></>}
              <dt>Страница</dt><dd><a href={lead.page} target="_blank" rel="noreferrer">{lead.page}</a></dd>
              {rows.map(([k, v]) => <FragmentRow key={k} name={detailNames[k] || k} value={k === 'entered_at' ? when(String(v)) : text(v)}/>)}
            </dl>
          </section>
          {lead.customer_id && <section className={styles.card}>
            <h2>Клиент</h2>
            <p className={styles.muted} style={{margin: 0}}>{lead.visits > 1 ? `Обращений от этого клиента: ${lead.visits}. История собрана по телефону и email.` : 'Первое обращение клиента.'}</p>
          </section>}
          <section className={styles.card}>
            <h2>Доставка в CRM</h2>
            {lead.deliveries.length ? lead.deliveries.map(d => <div key={d.crm} className={styles.delivery}>
              <b>{crmNames[d.crm] || d.crm}</b>
              <span className={styles.pill + ' ' + (d.status === 'sent' ? styles.pillOk : d.status === 'review' ? styles.pillError : '')}>{deliveryNames[d.status] || d.status}</span>
              {d.status === 'review' && <button type="button" className={styles.btn + ' ' + styles.btnLight + ' ' + styles.btnSm} disabled={busy}
                onClick={() => change({crm: d.crm}, 'Заявка снова в очереди ' + (crmNames[d.crm] || d.crm), '/api/office/leads/' + id + '/retry/', 'POST')}>
                <Icon name="refresh"/>Отправить снова</button>}
              {(d.error || d.external_id) && <small>{[d.external_id && 'ID в CRM: ' + d.external_id, d.error].filter(Boolean).join(' · ')}</small>}
            </div>) : <p className={styles.muted} style={{margin: 0}}>Для этой заявки CRM не назначены.</p>}
          </section>
          <section className={styles.card}>
            <h2>Комментарии и история</h2>
            <form onSubmit={async e => { e.preventDefault(); if (comment.trim() && await change({comment}, 'Комментарий добавлен')) setComment(''); }}>
              <label className={styles.field}><span className={styles.srOnly}>Комментарий</span>
                <textarea className={styles.textarea} value={comment} maxLength={4000} placeholder="Например: перезвонить завтра после 15:00, интересует Prius 2022"
                  onChange={e => setComment(e.target.value)}/></label>
              <div style={{display: 'flex', justifyContent: 'flex-end', marginTop: 10}}>
                <button type="submit" className={styles.btn + ' ' + styles.btnDark + ' ' + styles.btnSm} disabled={busy || !comment.trim()}>Добавить комментарий</button>
              </div>
            </form>
            <ul className={styles.timeline} style={{marginTop: 16}}>
              {lead.notes.map(n => <li key={n.id} className={n.kind === 'comment' ? styles.isNote : undefined}>
                <small>{when(n.at)} · {n.author}</small><p>{n.body}</p>
              </li>)}
              <li><small>{when(lead.created_at)}</small><p>Заявка получена с сайта</p></li>
            </ul>
          </section>
        </>}
      </div>
    </aside>
  </>;
}

function FragmentRow({name, value}: {name: string; value: string}) {
  const link = /^\/(?!\/)/.test(value) || /^https?:\/\//.test(value);
  return <><dt>{name}</dt><dd>{link ? <a href={value} target="_blank" rel="noreferrer">{value}</a> : value}</dd></>;
}
