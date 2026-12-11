import {applyPrices} from './pricing.ts';
import type {PoolClient} from 'pg';
import {field, InputError, transaction} from './db.ts';

export interface Slot {kind: string; label: string; value: unknown}
export interface Version {id: string; title: string; author: string; account: string; origin: string; at: string}
export interface Resource {path:string; title:string; current_id:string; fields:Record<string,Slot>; changes:Record<string,unknown>}
export const priceField={price:{kind:'rubles',label:'Ручная цена, ₽',value:null}};
async function prepareLot(c:PoolClient,path:string){
  const id=path.slice(5);
  const {rows:[l]}=await c.query('SELECT name,editor_price FROM catalog_carlot WHERE id=$1 FOR UPDATE',[id]);
  if(!l)throw new InputError('Автомобиль не найден.',404);
  await c.query("INSERT INTO office.layout(hash,fields) VALUES('lot-price-v1',$1) ON CONFLICT DO NOTHING",[priceField]);
  const added=await c.query("INSERT INTO office.resource(path,title,latest_source) VALUES($1,$2,'lot-price-v1') ON CONFLICT DO NOTHING",[path,l.name]);
  if(!added.rowCount)return false;
  const {rows:[v]}=await c.query(`INSERT INTO office.revision(path,layout,changes,origin,title,author,account)
    VALUES($1,'lot-price-v1',$2,'code','Цена до первой правки','Импорт каталога','release') RETURNING id`,[path,l.editor_price==null?{}:{price:Number(l.editor_price)}]);
  await c.query('UPDATE office.resource SET current_id=$2 WHERE path=$1',[path,v.id]);return true;
}
const numeric = (v:unknown) => typeof v==='number' && Number.isFinite(v) && v>=0 && v<=1e12;
function sameMatrix(base:unknown, value:unknown):boolean {
  if(Array.isArray(base)) return Array.isArray(value) && value.length===base.length && base.every((v,i)=>sameMatrix(v,value[i]));
  if(base && typeof base==='object') return !!value && typeof value==='object' && !Array.isArray(value)
    && Object.keys(base).length===Object.keys(value).length && Object.entries(base).every(([k,v])=>Object.hasOwn(value,k)&&sameMatrix(v,(value as Record<string,unknown>)[k]));
  return base===null ? value===null : numeric(value);
}
export function validValue(s:Slot, value:unknown) {
  switch(s.kind) {
    case 'text': return typeof value==='string' && value.trim().length>0 && value.length<=6000;
    case 'background': case 'button': return typeof value==='string' && /^#[0-9a-f]{6}$/i.test(value);
    case 'positive': return numeric(value) && Number(value)>0;
    case 'number': return numeric(value);
    case 'rubles': return numeric(value)&&Number.isSafeInteger(value)&&Number(value)>0;
    case 'matrix': return sameMatrix(s.value,value);
    case 'image': {
      if(!value||typeof value!=='object'||Array.isArray(value))return false;
      const v=value as Record<string,unknown>;
      const size=(n:unknown)=>n===undefined||(Number.isSafeInteger(n)&&Number(n)>0&&Number(n)<=10000);
      return Object.keys(v).every(k=>['src','width','height'].includes(k)) && typeof v.src==='string'
        && /^\/api\/office\/asset\/[0-9a-f]{64}\/[A-Za-z0-9_.-]{1,80}$/.test(v.src) && size(v.width) && size(v.height);
    }
    case 'blocks': {
      if(!value||typeof value!=='object'||Array.isArray(value))return false;
      const keys=new Set((s.value as {key:string}[]).map(b=>b.key));
      const v=value as Record<string,unknown>;
      const list=(l:unknown)=>Array.isArray(l)&&l.length<=keys.size&&new Set(l).size===l.length&&l.every(k=>typeof k==='string'&&keys.has(k));
      return Object.keys(v).every(k=>['order','hidden','deleted'].includes(k)) && list(v.order??[]) && list(v.hidden??[]) && list(v.deleted??[]);
    }
    case 'tiers': {
      const base=s.value as (number|null)[][];
      if(!Array.isArray(value)||!value.length||value.length>128)return false;
      return value.every((r,i)=>Array.isArray(r)&&r.length===base[0].length && r.slice(1).every(numeric)
        && (r[0]===null ? i===value.length-1 : numeric(r[0]) && (!i || (value[i-1][0]!==null && r[0]>value[i-1][0]))))
        && (base.at(-1)?.[0]!==null || value.at(-1)[0]===null);
    }
    default: return false;
  }
}
export async function saveRevision(body:Record<string,unknown>, account:string) {
  const path=field(body.path,512,'Страница',true);
  const author=field(body.author||account,150,'Ответственный',true);
  const title=field(body.title||'Правка в панели',180,'Название изменений',true);
  if(!/^[0-9]+$/.test(String(body.expected)))throw new InputError('Обновите редактор.',409);
  return transaction(async c=>{
    const lot=/^@lot\/[1-9]\d{0,15}$/.test(path);
    const initial=lot&&await prepareLot(c,path);
    const {rows:[r]}=await c.query(`SELECT r.current_id,v.layout,v.changes,l.fields FROM office.resource r
      JOIN office.revision v ON v.id=r.current_id JOIN office.layout l ON l.hash=v.layout WHERE r.path=$1 FOR UPDATE OF r`,[path]);
    if(!r)throw new InputError('Раздел не найден.',404);
    if(String(initial?'0':r.current_id)!==String(body.expected))throw new InputError('Другой редактор уже сохранил изменения. Обновите страницу.',409);
    let changes={...r.changes}, layout=r.layout, origin='editor';
    let restored:string|null=null;
    if(body.restore!=null) {
      if(!/^[0-9]+$/.test(String(body.restore)))throw new InputError('Некорректная версия.');
      const {rows:[v]}=await c.query('SELECT id,layout,changes FROM office.revision WHERE path=$1 AND id=$2',[path,body.restore]);
      if(!v)throw new InputError('Версия не найдена.',404);
      changes=v.changes;layout=v.layout;origin='restore';restored=v.id;
    } else {
      const patch=body.changes;
      if(!patch || typeof patch!=='object' || Array.isArray(patch) || !Object.keys(patch).length)throw new InputError('Нет изменений.');
      for(const [k,v] of Object.entries(patch)) {
        if(!Object.hasOwn(r.fields,k))throw new InputError('Это поле задаёт источник данных.');
        if(v===null)delete changes[k];
        else if(validValue(r.fields[k],v)) changes[k]=v;
        else throw new InputError('Проверьте значение поля «'+r.fields[k].label+'».');
      }
    }
    const {rows:[v]}=await c.query(`INSERT INTO office.revision(path,layout,changes,origin,title,author,account,restored_from)
      VALUES($1,$2,$3,$4,$5,$6,$7,$8) RETURNING id`,[path,layout,changes,origin,title,author,account,restored]);
    await c.query('UPDATE office.resource SET current_id=$2 WHERE path=$1',[path,v.id]);
    if(path==='@tariffs')await applyPrices(c);
    if(lot)await c.query('UPDATE catalog_carlot SET editor_price=$2,updated_at=now() WHERE id=$1',[path.slice(5),changes.price??null]);
    return v;
  });
}
