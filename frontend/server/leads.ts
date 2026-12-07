import { randomUUID, createHash } from 'node:crypto';
import { field, InputError, localPath, transaction } from './db.ts';
import { tags } from '../lib/lead-tags.ts';
import { crmDestinations } from './crm.ts';

const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
function stable(v: unknown): unknown {
  if (Array.isArray(v)) return v.map(stable);
  if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v).sort(([a],[b]) => a.localeCompare(b)).map(([k,x])=>[k,stable(x)]));
  return v;
}
export function normalizeLead(input: Record<string,unknown>, chat=false) {
  const key = field(input.submission_id,36,'Идентификатор',true);
  if (!uuid.test(key) || ![true,'on','1','true'].includes(input.agree as string)) throw new InputError('Проверьте согласие и обновите форму.');
  let phone = field(input.phone,40,'Телефон').replace(/[\s()+-]/g,'');
  if (/^\d{10}$/.test(phone)) phone='7'+phone;
  if (phone && !/^[78]\d{10}$/.test(phone)) throw new InputError('Введите телефон полностью.');
  if (phone) phone='+7'+phone.slice(1);
  const email = field(input.email,254,'Email').toLowerCase();
  if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new InputError('Проверьте email.');
  if (!phone && !email) throw new InputError('Укажите телефон или email.');
  const page = localPath(input.page);
  const name = field(input.name,150,'Имя');
  const subject = chat ? 'Заявка из чата Макс Групп' : field(input.subject,250,'Тема') || 'Заявка с сайта';
  const tag = chat ? 'chat' : field(input.form_tag,32,'Тег') || (input.source==='quiz' ? 'selection' : 'consultation');
  if (!Object.hasOwn(tags,tag)) throw new InputError('Неизвестный тип формы.');
  const formId = field(input.form_id,160,'Форма') || (chat?'chat.contact':tag);
  if (!/^[a-zA-Z0-9_.:-]+$/.test(formId)) throw new InputError('Некорректный код формы.');
  if (chat) field(input.conversation,6000,'Переписка');
  const omit = new Set(['name','phone','email','subject','page','agree','csrfmiddlewaretoken','submission_id','office_v1','receipt','customer_id','vehicle_snapshot','form_tag','form_id']);
  const details: Record<string,unknown> = Object.fromEntries(Object.entries(input).filter(([k,v])=>!omit.has(k) && v!=='' && v!=null));
  if (details.landing) details.landing=localPath(details.landing);
  if (details.entered_at && !Number.isFinite(Date.parse(String(details.entered_at)))) throw new InputError('Некорректное время входа.');
  if (chat) details.source='chat';
  Object.assign(details,{email,form_tag:tag,form_id:formId,office_v1:true});
  if (Buffer.byteLength(JSON.stringify(details))>24576) throw new InputError('Форма слишком большая.',413);
  const {createdAt: _clientClock, ...stableDetails} = details;
  const receipt=createHash('sha256').update(JSON.stringify(stable({name,phone,subject,page,details:stableDetails}))).digest('hex');
  return {key,phone,name,subject,page,details,receipt};
}

export async function recordLead(input: Record<string,unknown>, chat=false) {
  const v=normalizeLead(input,chat);
  return transaction(async c=>{
    const lot = await c.query(`SELECT l.id::text, l.external_id, l.source, l.name, l.year, l.country, l.slug,
        coalesce(l.editor_price,l.rule_price,l.price)::text AS price,
        CASE WHEN l.editor_price IS NULL AND jsonb_typeof(l.rule_breakdown)='object'
          THEN CASE WHEN (l.rule_breakdown->>'partial')::boolean THEN 'Рассчитанная часть стоимости'
               ELSE 'Предварительная цена под ключ во Владивостоке' END ELSE l.price_label END AS price_label,
        CASE WHEN l.editor_price IS NULL THEN coalesce((l.rule_breakdown->>'partial')::boolean,l.partial) ELSE l.partial END AS partial
      FROM catalog_carlot l JOIN website_sitepage p ON p.page_ptr_id=l.parent_id
      WHERE l.source_path=$1 OR (p.source_path=regexp_replace($1,'[^/]+/$','') AND l.slug=substring($1 from '/([^/]+)/$')) LIMIT 1`,[v.page]);
    const context=!lot.rowCount && ['similar','vehicle','selection','calculator'].includes(String(v.details.form_tag))
      ? (await c.query("SELECT source_path AS path,source_heading AS title,kind FROM website_sitepage WHERE source_path=$1 AND kind IN ('case','model')",[v.page])).rows[0]
      : undefined;
    const details={...v.details,receipt:v.receipt,...(lot.rowCount?{vehicle_snapshot:lot.rows[0]}:context?{vehicle_snapshot:context}:{})};
    const inserted=await c.query(`INSERT INTO leads_lead(id,submission_id,created_at,name,phone,subject,page,consent,details)
      VALUES($1,$2,now(),$3,$4,$5,$6,true,$7) ON CONFLICT(submission_id) DO NOTHING RETURNING id`,
      [randomUUID(),v.key,v.name,v.phone,v.subject,v.page,details]);
    if (!inserted.rowCount) {
      const {rows:[old]}=await c.query('SELECT id,details FROM leads_lead WHERE submission_id=$1',[v.key]);
      if (old.details.receipt!==v.receipt) throw new InputError('Эта форма уже отправлена с другими данными.',409);
      return {id:old.id,created:false};
    }
    const id=inserted.rows[0].id;
    const targets=crmDestinations();
    const destinations = chat && targets.includes('bitrix') ? ['bitrix'] : targets;
    for (const crm of destinations) {
      const enabled=process.env.CRM_ENABLED==='1';
      await c.query(`INSERT INTO leads_delivery(lead_id,crm,status,attempts,next_attempt,external_id,error)
        VALUES($1,$2,$3,0,now(),'','')`,[id,crm,enabled?'pending':'local']);
    }
    return {id,created:true};
  });
}
