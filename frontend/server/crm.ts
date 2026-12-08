import {randomUUID} from 'node:crypto';
import {pool} from './db.ts';
import {tags} from '../lib/lead-tags.ts';

type Contact={kind:string;value:string};
type Event={id:string;name:string;phone:string;page:string;subject:string;created_at:string;tag:string;form_id:string;details:Record<string,unknown>};
export interface Card{id:string;name:string;contacts:Contact[];events:Event[];firstDetails?:Event['details']}
export interface Adapter{find:(card:Card)=>Promise<string>;write:(card:Card,existing:string)=>Promise<string>}
class ConfigurationError extends Error {}
class RejectedRequest extends Error {
  retryDelay: number;
  constructor(message:string,retryDelay=0){super(message);this.retryDelay=retryDelay;}
}
function env(k:string){const v=process.env[k]?.trim();if(!v)throw new ConfigurationError('Требуется '+k);return v;}
function endpoint(k:string){
  const value=env(k);
  let url:URL;
  try{url=new URL(value);}catch{throw new ConfigurationError('Проверьте '+k);}
  const path=k==='AMO_BASE_URL'?url.pathname==='/':/^\/rest\/\d+\/[\w-]+\/?$/.test(url.pathname);
  if(url.protocol!=='https:'||url.username||url.password||url.search||url.hash||!path)throw new ConfigurationError('Проверьте '+k);
  return url.href.replace(/\/$/,'');
}
function idSetting(k:string,optional=false){
  if(optional&&!process.env[k]?.trim())return undefined;
  const value=env(k);
  const id=Number(value);
  if(!/^[1-9]\d*$/.test(value)||!Number.isSafeInteger(id))throw new ConfigurationError('Проверьте '+k);
  return id;
}
export function crmDestinations():string[]{
  return [...new Set((process.env.CRM_DESTINATIONS??'amo,bitrix').split(',').map(x=>x.trim()))].filter(x=>x==='amo'||x==='bitrix');
}
export function verifyCrmConfiguration(){
  if(process.env.CRM_ENABLED!=='1')return [];
  const targets=crmDestinations();
  if(!targets.length||(process.env.CRM_DESTINATIONS??'amo,bitrix').split(',').some(x=>!targets.includes(x.trim())))
    throw new ConfigurationError('Проверьте CRM_DESTINATIONS');
  for(const crm of targets)adapter(crm);
  return targets;
}
async function request(url:string,method:string,data?:unknown,token?:string){
  const r=await fetch(url,{method,redirect:'error',signal:AbortSignal.timeout(12000),headers:{'Content-Type':'application/json',...(token?{Authorization:'Bearer '+token}:{})},
    ...(data===undefined?{}:{body:JSON.stringify(data)})});
  if(r.status===429){
    const value=r.headers.get('Retry-After')||'';
    const delay=/^\d+$/.test(value)?Number(value):Math.ceil((Date.parse(value)-Date.now())/1000);
    throw new RejectedRequest('CRM временно ограничила запросы',Math.max(1,delay||60));
  }
  if([400,401,403,404,405,422].includes(r.status))throw new RejectedRequest('CRM отклонила запрос (HTTP '+r.status+')');
  if(!r.ok)throw Error('CRM HTTP '+r.status);
  if(r.status===204)return {};
  const v=await r.json().catch(()=>{throw Error('CRM вернула ответ в неизвестном формате');});
  if(['QUERY_LIMIT_EXCEEDED','OPERATION_TIME_LIMIT'].includes(v?.error))throw new RejectedRequest('CRM временно ограничила запросы',60);
  if(v?.error)throw Error('CRM отклонила операцию');
  return v;
}
export function note(card:Card){
  const lines=['Карточка Max Group '+card.id,(process.env.PUBLIC_ORIGIN||'').replace(/\/$/,'')+'/admin/?tab=customers&id='+card.id,
    card.name,card.contacts.map(x=>x.value).join(' · ')];
  for(const e of card.events){
    const d=e.details;
    const more=Object.fromEntries(Object.entries(d).filter(([k])=>!['office_v1','receipt','form_tag','form_id','email','landing','entered_at','cta','search_query'].includes(k)));
    lines.push('',new Date(e.created_at).toISOString()+' · '+(tags[e.tag]||e.tag),e.subject,'Кнопка: '+String(d.cta||e.form_id),
      'Страница: '+e.page,'Вход: '+String(d.landing||e.page)+' '+String(d.entered_at||''),'Запрос: '+String(d.search_query||d.utm_term||'не передан'),JSON.stringify(more));
  }
  return lines.join('\n').slice(0,8000);
}
const bitrixCustomField = /^UF_CRM_[A-Z0-9_]+$/;
const bitrixOriginator = 'maxgroup-site';
const campaignFields = ['utm_source','utm_medium','utm_campaign','utm_content','utm_term'];

function requestSummary(event: Event) {
  const {car, vehicle_snapshot, comment, client_request, conversation} = event.details;
  const snapshot = vehicle_snapshot && typeof vehicle_snapshot === 'object' ? vehicle_snapshot as Record<string, unknown> : {};
  const vehicle = snapshot.name || snapshot.title || car;
  const question = typeof conversation === 'string' ? conversation.split('\n')[0].replace(/^Клиент:\s*/i,'') : '';
  const subject = event.subject === 'Заявка с сайта' ? tags[event.tag] || event.subject : event.subject;
  const parts = [subject];
  for (const value of [vehicle, client_request || comment || question]) {
    if (typeof value !== 'string') continue;
    const text = value.replace(/\s+/g,' ').trim();
    if (text && !parts.some(part=>part.includes(text))) parts.push(text);
  }
  return parts.join(' — ').slice(0,255);
}

function bitrixCampaign(details: Event['details']) {
  const campaign: Record<string,string> = {};
  for (const key of campaignFields) {
    const value = details[key];
    if (typeof value === 'string' && value.trim()) campaign[key.toUpperCase()] = value.trim().slice(0,250);
  }
  return campaign;
}
function bitrixSettings() {
  const base = endpoint('BITRIX_WEBHOOK_URL');
  const key = env('BITRIX_EXTERNAL_ID_FIELD');
  if (key !== 'ORIGIN_ID' && !bitrixCustomField.test(key)) throw new ConfigurationError('Проверьте BITRIX_EXTERNAL_ID_FIELD');
  const requestField = process.env.BITRIX_CLIENT_REQUEST_FIELD?.trim();
  if (requestField && (!bitrixCustomField.test(requestField) || requestField === key))
    throw new ConfigurationError('Проверьте BITRIX_CLIENT_REQUEST_FIELD');
  const stage = process.env.BITRIX_STATUS_ID?.trim();
  if (stage && !/^[a-zA-Z0-9_]+$/.test(stage)) throw new ConfigurationError('Проверьте BITRIX_STATUS_ID');
  const owner = idSetting('BITRIX_ASSIGNED_BY_ID', true);
  const call = async (action: string, data: unknown) => (await request(base+'/crm.lead.'+action+'.json','POST',data)).result;
  return {key, requestField, stage, owner, call};
}

function bitrixAdapter({key, requestField, stage, owner, call}: ReturnType<typeof bitrixSettings>): Adapter {
  function identity(id: string): Record<string,string> {
    return key === 'ORIGIN_ID' ? {ORIGINATOR_ID:bitrixOriginator, ORIGIN_ID:id} : {[key]:id};
  }
  return {
    async find(card) {
      const fields = identity(card.id), entries = Object.entries(fields);
      const filter = Object.fromEntries(entries.map(([k,v])=>['='+k,v]));
      const rows = await call('list',{filter, select:['ID',...Object.keys(fields)]});
      if (!Array.isArray(rows) || rows.some(r=>!r?.ID || entries.some(([k])=>r[k] == null)))
        throw new ConfigurationError('Битрикс24 не вернул поля идентификации лида');
      if (rows.some(r=>entries.some(([k,v])=>r[k]!==v)))
        throw new ConfigurationError('Битрикс24 вернул лиды с другим внешним идентификатором');
      if (rows.length>1) throw new ConfigurationError('Найдено несколько лидов с ID клиента в Битрикс24');
      return String(rows[0]?.ID || '');
    },
    async write(card,id) {
      const multi = (kind: string) => card.contacts.filter(v=>v.kind===kind).map(x=>({VALUE:x.value,VALUE_TYPE:'WORK'}));
      const current = card.events[0];
      const fields = {
        TITLE:current.subject, NAME:card.name, PHONE:multi('phone'), EMAIL:multi('email'), ...identity(card.id), COMMENTS:note(card),
        ...(requestField ? {[requestField]:requestSummary(current)} : {}),
        ...(!id ? {SOURCE_ID:'WEB', ...bitrixCampaign(card.firstDetails || current.details)} : {}),
        ...(!id && stage ? {STATUS_ID:stage} : {}), ...(!id && owner ? {ASSIGNED_BY_ID:owner} : {}),
      };
      const result = await call(id?'update':'add',id?{id,fields}:{fields});
      if (id ? result!==true : !result) throw Error('CRM не подтвердила сохранение');
      return id || String(result);
    },
  };
}

// Explicit portal preflight. It only reads field descriptions and searches for a synthetic key.
export async function verifyBitrixAccess(): Promise<true> {
  const config = bitrixSettings();
  const textFields = new Set([config.key]);
  if (config.key === 'ORIGIN_ID') textFields.add('ORIGINATOR_ID');
  if (config.requestField) textFields.add(config.requestField);
  const required = ['TITLE','NAME','PHONE','EMAIL','COMMENTS','SOURCE_ID',...campaignFields.map(k=>k.toUpperCase()),...textFields];
  if (config.stage) required.push('STATUS_ID');
  if (config.owner) required.push('ASSIGNED_BY_ID');
  const metadata = await config.call('fields',{});
  for (const key of required) {
    const field = metadata?.[key];
    if (field?.isReadOnly !== false) throw new ConfigurationError('Поле Битрикс24 недоступно для записи: '+key);
    if (textFields.has(key) && (field.type!=='string' || field.isMultiple!==false))
      throw new ConfigurationError('Требуется одиночное строковое поле Битрикс24: '+key);
  }
  await bitrixAdapter(config).find({id:randomUUID(),name:'',contacts:[],events:[]});
  return true;
}

export function adapter(crm:string):Adapter{
  if(crm==='bitrix')return bitrixAdapter(bitrixSettings());
  if(crm!=='amo')throw new ConfigurationError('Неизвестное назначение');
  const base=endpoint('AMO_BASE_URL')+'/api/v4/leads',token=env('AMO_ACCESS_TOKEN');
  const ids=['AMO_EXTERNAL_ID_FIELD','AMO_PHONE_FIELD','AMO_DETAILS_FIELD'].map(k=>idSetting(k)!);
  const emailField=idSetting('AMO_EMAIL_FIELD',true);
  if(emailField)ids.push(emailField);
  if(new Set(ids).size!==ids.length)throw new ConfigurationError('Проверьте поля amoCRM');
  const pipeline=idSetting('AMO_PIPELINE_ID',true),stage=idSetting('AMO_STATUS_ID',true),owner=idSetting('AMO_RESPONSIBLE_USER_ID',true);
  if(stage&&!pipeline)throw new ConfigurationError('Для AMO_STATUS_ID укажите AMO_PIPELINE_ID');
  return {async find(c){
    const params=new URLSearchParams({[`filter[custom_fields_values][${ids[0]}][]`]:c.id,limit:'2'});
    const data=await request(base+'?'+params,'GET',undefined,token);
    const matches=(data?._embedded?.leads??[]).filter((r:{custom_fields_values?:{field_id:number;values:{value:string}[]}[]})=>
      r.custom_fields_values?.some(f=>f.field_id===ids[0]&&f.values.some(v=>v.value===c.id)));
    if(matches.length>1)throw new ConfigurationError('Найдено несколько сделок с ID клиента в amoCRM');
    return String(matches[0]?.id||'');
  },async write(c,id){
    const contacts=(kind:string)=>c.contacts.filter(x=>x.kind===kind).map(x=>x.value).join(', ');
    const values=[c.id,contacts('phone'),note(c),contacts('email')];
    const fields={name:c.events[0].subject,custom_fields_values:ids.flatMap((field_id,i)=>values[i]?[{field_id,values:[{value:values[i]}]}]:[]),
      ...(!id&&pipeline?{pipeline_id:pipeline}:{}),...(!id&&stage?{status_id:stage}:{}),...(!id&&owner?{responsible_user_id:owner}:{})};
    const data=await request(id?base+'/'+encodeURIComponent(id):base,id?'PATCH':'POST',id?fields:[fields],token);
    return id||String(data?._embedded?.leads?.[0]?.id||'');
  }};
}

export async function deliverNext(connect:(crm:string)=>Adapter=adapter){
  const targets=crmDestinations();
  if(!targets.length)return false;
  const c=await pool.connect();
  let locked:string|undefined;
  try{
    const result=await c.query(`WITH due AS (SELECT d.id FROM leads_delivery d JOIN leads_lead l ON l.id=d.lead_id
      WHERE l.details ? 'office_v1' AND d.crm=ANY($1::text[]) AND d.status IN ('pending','sending') AND d.next_attempt<=now()
      ORDER BY d.next_attempt,d.id LIMIT 1 FOR UPDATE OF d SKIP LOCKED)
      UPDATE leads_delivery d SET status='sending',attempts=d.attempts+1,next_attempt=now()+interval '3 minutes' FROM due
      WHERE due.id=d.id RETURNING d.id,d.crm,d.lead_id,d.attempts`,[targets]);
    if(!result.rowCount)return false;
    const d=result.rows[0];
    try{
      const person=(await c.query('SELECT customer_id FROM office.inquiry WHERE lead_id=$1',[d.lead_id])).rows[0].customer_id;
      locked='crm:'+d.crm+':'+person;
      await c.query('SELECT pg_advisory_lock(hashtext($1))',[locked]);
      const {rows:[customer]}=await c.query('SELECT id,name,merged_into FROM office.customer WHERE id=$1',[person]);
      if(customer.merged_into)throw Error('Карточка объединена, повторяем доставку');
      const contacts=(await c.query('SELECT kind,value FROM office.identity WHERE customer_id=$1 ORDER BY kind,value',[person])).rows;
      const events=(await c.query(`SELECT l.*,i.tag,i.form_id FROM office.inquiry i JOIN leads_lead l ON l.id=i.lead_id
        WHERE i.customer_id=$1 ORDER BY (l.id=$2) DESC,l.created_at DESC,l.id LIMIT 20`,[person,d.lead_id])).rows;
      const card:Card={...customer,contacts,events};
      const api=connect(d.crm);
      const known=(await c.query('SELECT external_id FROM office.crm_card WHERE customer_id=$1 AND crm=$2',[person,d.crm])).rows[0];
      let id=known?.external_id||await api.find(card);
      if(!id && known)throw Error('Нужна сверка создания в CRM');
      const creating=!id;
      if(creating && d.crm==='bitrix'){
        const first=await c.query(`SELECT l.details FROM office.inquiry i JOIN leads_lead l ON l.id=i.lead_id
          WHERE i.customer_id=$1 ORDER BY l.created_at,l.id LIMIT 1`,[person]);
        card.firstDetails=first.rows[0]?.details;
      }
      if(creating)await c.query("INSERT INTO office.crm_card VALUES($1,$2,'') ON CONFLICT DO NOTHING",[person,d.crm]);
      try{id=await api.write(card,id);}catch(error){
        if(creating&&error instanceof RejectedRequest)
          await c.query("DELETE FROM office.crm_card WHERE customer_id=$1 AND crm=$2 AND external_id=''",[person,d.crm]);
        throw error;
      }
      if(!/^[1-9]\d*$/.test(id))throw Error('CRM не подтвердила ID');
      await c.query(`INSERT INTO office.crm_card VALUES($1,$2,$3) ON CONFLICT(customer_id,crm) DO UPDATE SET external_id=excluded.external_id`,[person,d.crm,id]);
      await c.query("UPDATE leads_delivery SET status='sent',external_id=$2,error='' WHERE id=$1",[d.id,id]);
    }catch(error){
      const rejected=error instanceof RejectedRequest;
      const delay=rejected?error.retryDelay:0;
      const message=error instanceof ConfigurationError||rejected?error.message:'Проверьте доступность CRM и состояние внешней карточки';
      const review=error instanceof ConfigurationError||rejected&&!delay||d.attempts>=8;
      await c.query(`UPDATE leads_delivery SET status=$2,error=$3,next_attempt=now()+$4*interval '1 second' WHERE id=$1`,
        [d.id,review?'review':'pending',message,Math.max(Math.min(86400,delay),Math.min(3600,15*2**d.attempts))]);
    }
    return true;
  }finally{try{if(locked)await c.query('SELECT pg_advisory_unlock(hashtext($1))',[locked]);}finally{c.release();}}
}
