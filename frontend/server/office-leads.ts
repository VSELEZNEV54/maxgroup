import {pool, transaction, InputError, field} from './db.ts';
import {tags} from '../lib/lead-tags.ts';

/** Manager workflow over leads_lead: statuses, comments, delivery retries and the Excel export. */
export const statuses: Record<string, string> = {
  new: 'Новая', work: 'В работе', offer: 'Расчёт отправлен', contract: 'Договор', won: 'Сделка', lost: 'Отказ', spam: 'Спам'
};
export const crmNames: Record<string, string> = {amo: 'amoCRM', bitrix: 'Битрикс24'};
const uuid = /^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i;
const pageSize = 50;

export interface LeadRow {
  id: string; created_at: string; name: string; phone: string; email: string; subject: string; page: string;
  tag: string; status: string; customer_id: string | null; car: string; problem: boolean;
}
export interface LeadStats {today: number; week: number; waiting: number; problems: number; counts: Record<string, number>}
export interface LeadList {rows: LeadRow[]; more: boolean; stats: LeadStats}
export interface LeadDetail extends LeadRow {
  form_id: string; details: Record<string, unknown>;
  deliveries: {crm: string; status: string; error: string; external_id: string; attempts: number}[];
  notes: {id: string; kind: string; body: string; author: string; at: string}[];
  visits: number;
}

const columns = `l.id, l.created_at, l.name, l.phone, coalesce(l.details->>'email','') email, l.subject, l.page,
  coalesce(i.tag, nullif(l.details->>'form_tag',''), 'legacy') tag, coalesce(s.status,'new') status, i.customer_id,
  coalesce(l.details->'vehicle_snapshot'->>'name', l.details->'vehicle_snapshot'->>'title', '') car,
  EXISTS(SELECT FROM leads_delivery d WHERE d.lead_id=l.id AND d.status='review') problem`;
const joins = `FROM leads_lead l LEFT JOIN office.inquiry i ON i.lead_id=l.id LEFT JOIN office.lead_state s ON s.lead_id=l.id`;

export function leadQuery(q: Record<string, string | string[] | undefined>) {
  const status = typeof q.status === 'string' && Object.hasOwn(statuses, q.status) ? q.status : '';
  const search = typeof q.search === 'string' ? q.search.trim().slice(0, 120) : '';
  const page = Math.max(1, Math.min(1e5, parseInt(String(q.p), 10) || 1));
  return {status, search, page};
}

function searchFilter(search: string, params: unknown[]) {
  if (!search) return '';
  params.push('%' + search.replace(/[\\%_]/g, m => '\\' + m) + '%');
  const digits = search.replace(/\D/g, '');
  params.push(digits.length >= 3 ? '%' + digits + '%' : null);
  const n = params.length;
  return ` AND (l.name ILIKE $${n - 1} OR l.subject ILIKE $${n - 1} OR l.details->>'email' ILIKE $${n - 1}
    OR l.details->'vehicle_snapshot'->>'name' ILIKE $${n - 1} OR ($${n}::text IS NOT NULL AND regexp_replace(l.phone,'\\D','','g') LIKE $${n}))`;
}

export async function leadStats(): Promise<LeadStats> {
  const {rows: [r]} = await pool.query(`SELECT
      count(*) FILTER (WHERE l.created_at >= date_trunc('day', now() AT TIME ZONE 'Asia/Vladivostok') AT TIME ZONE 'Asia/Vladivostok')::int today,
      count(*) FILTER (WHERE l.created_at >= now() - interval '7 days')::int week,
      count(*) FILTER (WHERE coalesce(s.status,'new')='new')::int waiting,
      (SELECT count(DISTINCT lead_id)::int FROM leads_delivery WHERE status='review') problems,
      count(*)::int total
    FROM leads_lead l LEFT JOIN office.lead_state s ON s.lead_id=l.id`);
  const counts: Record<string, number> = {all: r.total};
  for (const row of (await pool.query(`SELECT coalesce(s.status,'new') status, count(*)::int n FROM leads_lead l
      LEFT JOIN office.lead_state s ON s.lead_id=l.id GROUP BY 1`)).rows) counts[row.status] = row.n;
  return {today: r.today, week: r.week, waiting: r.waiting, problems: r.problems, counts};
}

export async function leadList(q: Record<string, string | string[] | undefined>, board = false): Promise<LeadList> {
  const {status, search, page} = leadQuery(q);
  const params: unknown[] = [];
  let where = 'WHERE true' + searchFilter(search, params);
  if (status && !board) { params.push(status); where += ` AND coalesce(s.status,'new')=$${params.length}`; }
  // The board shows recent work in every column; the list pages through the full history.
  const limit = board ? 400 : pageSize + 1;
  params.push(limit, board ? 0 : (page - 1) * pageSize);
  const rows = (await pool.query(`SELECT ${columns} ${joins} ${where}
    ORDER BY l.created_at DESC, l.id LIMIT $${params.length - 1} OFFSET $${params.length}`, params)).rows;
  const more = !board && rows.length > pageSize;
  return JSON.parse(JSON.stringify({rows: more ? rows.slice(0, pageSize) : rows, more, stats: await leadStats()}));
}

export async function leadDetail(id: string): Promise<LeadDetail | null> {
  if (!uuid.test(id)) throw new InputError('Заявка не найдена.', 404);
  const {rows: [lead]} = await pool.query(`SELECT ${columns}, coalesce(i.form_id, l.details->>'form_id', '') form_id,
      (l.details - 'receipt' - 'office_v1' - 'email' - 'form_tag' - 'form_id') details,
      (SELECT count(*)::int FROM office.inquiry x WHERE x.customer_id=i.customer_id) visits,
      coalesce((SELECT jsonb_agg(jsonb_build_object('crm',crm,'status',status,'error',error,'external_id',external_id,'attempts',attempts) ORDER BY crm)
        FROM leads_delivery WHERE lead_id=l.id),'[]') deliveries,
      coalesce((SELECT jsonb_agg(jsonb_build_object('id',n.id::text,'kind',n.kind,'body',n.body,'author',n.author,'at',n.at) ORDER BY n.at DESC, n.id DESC)
        FROM office.lead_note n WHERE n.lead_id=l.id),'[]') notes
    ${joins} WHERE l.id=$1`, [id]);
  return lead ? JSON.parse(JSON.stringify(lead)) : null;
}

export async function updateLead(id: string, body: Record<string, unknown>, login: string) {
  if (!uuid.test(id)) throw new InputError('Заявка не найдена.', 404);
  const status = body.status == null ? null : String(body.status);
  if (status !== null && !Object.hasOwn(statuses, status)) throw new InputError('Неизвестный статус.');
  const comment = body.comment == null ? '' : field(body.comment, 4000, 'Комментарий');
  if (status === null && !comment) throw new InputError('Нет изменений.');
  await transaction(async c => {
    const {rows: [lead]} = await c.query(`SELECT coalesce(s.status,'new') status FROM leads_lead l
      LEFT JOIN office.lead_state s ON s.lead_id=l.id WHERE l.id=$1 FOR UPDATE OF l`, [id]);
    if (!lead) throw new InputError('Заявка не найдена.', 404);
    if (status !== null && status !== lead.status) {
      await c.query(`INSERT INTO office.lead_state(lead_id,status,changed_by) VALUES($1,$2,$3)
        ON CONFLICT(lead_id) DO UPDATE SET status=excluded.status, changed_at=now(), changed_by=excluded.changed_by`, [id, status, login]);
      await c.query(`INSERT INTO office.lead_note(lead_id,kind,body,author) VALUES($1,'status',$2,$3)`,
        [id, statuses[lead.status] + ' → ' + statuses[status], login]);
    }
    if (comment) await c.query(`INSERT INTO office.lead_note(lead_id,kind,body,author) VALUES($1,'comment',$2,$3)`, [id, comment, login]);
  });
  return leadDetail(id);
}

/** A delivery that stopped for review goes back to the worker, which first looks up the existing CRM card. */
export async function retryDelivery(id: string, crm: string, login: string) {
  if (!uuid.test(id) || !Object.hasOwn(crmNames, crm)) throw new InputError('Доставка не найдена.', 404);
  if (process.env.CRM_ENABLED !== '1') throw new InputError('Отправка в CRM выключена на этом сервере.', 409);
  await transaction(async c => {
    const r = await c.query(`UPDATE leads_delivery SET status='pending', attempts=0, next_attempt=now()
      WHERE lead_id=$1 AND crm=$2 AND status='review' RETURNING id`, [id, crm]);
    if (!r.rowCount) throw new InputError('Эта доставка уже в очереди или выполнена.', 409);
    await c.query(`INSERT INTO office.lead_note(lead_id,kind,body,author) VALUES($1,'delivery',$2,$3)`,
      [id, 'Повторная отправка в ' + crmNames[crm], login]);
  });
  return leadDetail(id);
}

const cell = (v: unknown) => {
  const s = String(v ?? '').replace(/\r?\n/g, ' ');
  // A leading formula character would run in Excel; the apostrophe keeps it as text.
  return '"' + (/^[=+\-@\t]/.test(s) ? "'" + s : s).replace(/"/g, '""') + '"';
};
export async function leadsCsv(q: Record<string, string | string[] | undefined>) {
  const {status, search} = leadQuery(q);
  const params: unknown[] = [];
  let where = 'WHERE true' + searchFilter(search, params);
  if (status) { params.push(status); where += ` AND coalesce(s.status,'new')=$${params.length}`; }
  const {rows} = await pool.query(`SELECT ${columns}, coalesce(i.form_id, l.details->>'form_id','') form_id,
      l.details->>'cta' cta, l.details->>'comment' comment, l.details->>'utm_source' utm_source, l.details->>'utm_medium' utm_medium,
      l.details->>'utm_campaign' utm_campaign, l.details->>'utm_term' utm_term, l.details->>'landing' landing, l.details->>'referrer' referrer,
      (SELECT string_agg(crm||': '||status, ', ' ORDER BY crm) FROM leads_delivery WHERE lead_id=l.id) crm
    ${joins} ${where} ORDER BY l.created_at DESC, l.id LIMIT 20000`, params);
  const head = ['Дата (Владивосток)', 'Статус', 'Имя', 'Телефон', 'Email', 'Тип обращения', 'Форма', 'Кнопка', 'Автомобиль', 'Комментарий',
    'Страница', 'Страница входа', 'Переход с сайта', 'utm_source', 'utm_medium', 'utm_campaign', 'utm_term', 'CRM'];
  // 8 (XXX) XXX-XX-XX stays text in Excel; a leading + would be read as a formula.
  const phone = (p: string) => /^\+7\d{10}$/.test(p) ? `8 (${p.slice(2, 5)}) ${p.slice(5, 8)}-${p.slice(8, 10)}-${p.slice(10)}` : p;
  const lines = rows.map(r => [new Date(r.created_at).toLocaleString('ru-RU', {timeZone: 'Asia/Vladivostok'}), statuses[r.status], r.name, phone(r.phone), r.email,
    tags[r.tag] || r.tag, r.form_id, r.cta, r.car, r.comment, r.page, r.landing, r.referrer, r.utm_source, r.utm_medium, r.utm_campaign, r.utm_term, r.crm]
    .map(cell).join(';'));
  // Excel opens a semicolon-separated UTF-8 file with Cyrillic correctly when it starts with a BOM.
  return '﻿' + [head.map(cell).join(';'), ...lines].join('\r\n') + '\r\n';
}
