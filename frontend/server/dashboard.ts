import {pool} from './db.ts';
import type {Operator} from './http.ts';
import type {Resource, Version} from './revisions.ts';
import {priceField} from './revisions.ts';
import {catalogDetail, catalogFilters, catalogList, emptyCatalogOptions, type Car, type CarDetail, type CatalogFilters, type CatalogOptions} from './office-catalog.ts';

export interface Customer {id:string;name:string;contacts:string[];total:number;last_at:string}
export interface Inquiry {id:string;subject:string;page:string;tag:string;form_id:string;created_at:string;details:Record<string,unknown>;deliveries:{crm:string;status:string;error:string}[]}
export interface Batch {id:string;source:string;mode:string;started_at:string;finished_at:string|null;added:number;updated:number;unchanged:number;withdrawn:number;restored:number;error:string|null}
export interface Dashboard {tab:string;search:string;page:number;more:boolean;dateFrom:string;dateTo:string;customers:Customer[];person:Customer|null;inquiries:Inquiry[];
 cars:Car[];catalogFilters:CatalogFilters;catalogOptions:CatalogOptions;batches:Batch[];options:{path:string;title:string}[];resource:Resource|null;versions:Version[];
 releases:{id:string;build:string;title:string;author:string;at:string;git_ref:string}[];
 car:CarDetail|null}
type Query = Record<string,string|string[]|undefined>;
const listSize=30;
function calendarDate(value: Query[string]) {
  if (typeof value !== 'string' || !/^[1-9]\d{3}-\d{2}-\d{2}$/.test(value)) return '';
  const day = new Date(value + 'T00:00:00Z');
  return Number.isNaN(day.getTime()) || day.toISOString().slice(0, 10) !== value ? '' : value;
}
export async function dashboard(q:Query, u:Operator):Promise<Dashboard> {
  const tabs=[...(u.leads?['customers']:[]),...(u.catalog?['catalog','imports']:[]),...(u.edit?['editor','tariffs','releases']:[])];
  const tab=tabs.includes(String(q.tab))?String(q.tab):tabs[0] || 'empty';
  const page=Math.max(1,Math.min(1e6,parseInt(String(q.p),10)||1));
  const search=String(q.search||'').slice(0,120), pattern='%'+search+'%';
  const dateFrom=calendarDate(q.dateFrom), dateTo=calendarDate(q.dateTo);
  const d:Dashboard={tab,page,search,dateFrom,dateTo,more:false,customers:[],person:null,inquiries:[],cars:[],catalogFilters:catalogFilters(q),catalogOptions:emptyCatalogOptions(),batches:[],options:[],resource:null,versions:[],releases:[],car:null};
  if(tab==='customers'){
    const customerId = typeof q.id === 'string' && /^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i.test(q.id) ? q.id : null;
    const hasPeriod = !customerId && Boolean(dateFrom || dateTo);
    const lastAt = hasPeriod ? 'in_period.received_at' : 'c.last_at';
    const select=`SELECT c.id,c.name,${lastAt} AS last_at, ARRAY(SELECT value FROM office.identity WHERE customer_id=c.id ORDER BY kind) contacts,
      (SELECT count(*)::int FROM office.inquiry WHERE customer_id=c.id) total FROM office.customer c `;
    if(customerId){
      const {rows:[p]}=await pool.query(select+' WHERE c.id=(SELECT coalesce(merged_into,id) FROM office.customer WHERE id=$1)',[customerId]);
      if(p){
        d.person=p;
        d.inquiries=(await pool.query(`SELECT l.id,l.subject,l.page,l.created_at,i.tag,i.form_id,(l.details-'receipt'-'office_v1')||jsonb_build_object('name',l.name,'phone',l.phone) details,
          coalesce((SELECT jsonb_agg(jsonb_build_object('crm',crm,'status',status,'error',error) ORDER BY crm)
          FROM leads_delivery WHERE lead_id=l.id),'[]') deliveries FROM office.inquiry i JOIN leads_lead l ON l.id=i.lead_id
          WHERE i.customer_id=$1 ORDER BY l.created_at DESC,l.id LIMIT 31 OFFSET $2`,[p.id,(page-1)*listSize])).rows;
        d.more=d.inquiries.length>listSize;d.inquiries=d.inquiries.slice(0,listSize);
      }
    }else{
      const params: (string | number | null)[] = [pattern, search, (page-1)*listSize];
      // Report the last matching inquiry even if this client returned after the selected period.
      const matchingInquiry = hasPeriod ? `JOIN LATERAL (
        SELECT received_at FROM office.inquiry i WHERE i.customer_id=c.id
          AND ($4::date IS NULL OR received_at >= ($4::date::timestamp AT TIME ZONE 'Asia/Vladivostok'))
          AND ($5::date IS NULL OR received_at < (($5::date + 1)::timestamp AT TIME ZONE 'Asia/Vladivostok'))
        ORDER BY received_at DESC LIMIT 1
      ) in_period ON true ` : '';
      if (hasPeriod) params.push(dateFrom || null, dateTo || null);
      d.customers=(await pool.query(select+matchingInquiry+`WHERE c.merged_into IS NULL AND (c.name ILIKE $1 OR EXISTS
        (SELECT FROM office.identity WHERE customer_id=c.id AND value ILIKE $1) OR EXISTS
        (SELECT FROM office.inquiry WHERE customer_id=c.id AND tag=$2)) ORDER BY ${lastAt} DESC,c.id LIMIT 31 OFFSET $3`,params)).rows;
      d.more=d.customers.length>listSize;d.customers=d.customers.slice(0,listSize);
    }
  }else if(tab==='catalog'){
    if(typeof q.id==='string'&&/^[1-9]\d{0,15}$/.test(q.id)){
      d.car=await catalogDetail(q.id);
      if(d.car&&u.edit){
        const path='@lot/'+q.id;
        d.resource=(await pool.query(`SELECT r.path,r.title,r.current_id,v.changes,l.fields FROM office.resource r
          JOIN office.revision v ON v.id=r.current_id JOIN office.layout l ON l.hash=v.layout WHERE r.path=$1`,[path])).rows[0]||
          {path,title:d.car.name,current_id:'0',fields:priceField,changes:d.car.editor_price==null?{}:{price:Number(d.car.editor_price)}};
        d.versions=(await pool.query('SELECT id,title,author,account,origin,at FROM office.revision WHERE path=$1 ORDER BY id DESC LIMIT 31 OFFSET $2',[path,(page-1)*listSize])).rows;
        d.more=d.versions.length>listSize;d.versions=d.versions.slice(0,listSize);
      }
      return JSON.parse(JSON.stringify(d));
    }
    Object.assign(d, await catalogList(q, page, listSize));
  }else if(tab==='imports'){
    d.batches=(await pool.query(`SELECT * FROM office.import_batch ORDER BY started_at DESC,id DESC LIMIT 31 OFFSET $1`,[(page-1)*listSize])).rows;
    d.more=d.batches.length>listSize;d.batches=d.batches.slice(0,listSize);
  }else if(tab==='releases'){
    d.releases=(await pool.query('SELECT * FROM office.release_log ORDER BY id DESC LIMIT 31 OFFSET $1',[(page-1)*listSize])).rows;
    d.more=d.releases.length>listSize;d.releases=d.releases.slice(0,listSize);
  }else if(tab==='editor'||tab==='tariffs'){
    d.options=tab==='tariffs'?[{path:'@tariffs',title:'Тарифы и комиссии'}]:(await pool.query(`SELECT r.path,r.title FROM office.resource r
      JOIN website_sitepage p ON p.source_path=r.path JOIN wagtailcore_page w ON w.id=p.page_ptr_id WHERE p.source_present AND w.live ORDER BY r.path`)).rows;
    const path=d.options.some(x=>x.path===q.path)?String(q.path):d.options[0]?.path;
    if(path){
      d.resource=(await pool.query(`SELECT r.path,r.title,r.current_id,v.changes,l.fields FROM office.resource r
        JOIN office.revision v ON v.id=r.current_id JOIN office.layout l ON l.hash=v.layout WHERE r.path=$1`,[path])).rows[0]||null;
      d.versions=(await pool.query(`SELECT id,title,author,account,origin,at FROM office.revision WHERE path=$1 ORDER BY id DESC LIMIT 31 OFFSET $2`,[path,(page-1)*listSize])).rows;
      d.more=d.versions.length>listSize;d.versions=d.versions.slice(0,listSize);
    }
  }
  return JSON.parse(JSON.stringify(d));
}
