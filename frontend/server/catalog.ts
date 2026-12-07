import {createHash,randomUUID} from 'node:crypto';
import {access,mkdir,writeFile,rename,rm} from 'node:fs/promises';
import {join} from 'node:path';
import {pool,transaction} from './db.ts';
import {applyPrices} from './pricing.ts';

type Row=Record<string,unknown>;
const slug=(v:unknown,n:number)=>typeof v==='string'&&v.length<=n&&/^[a-zA-Z0-9_-]+$/.test(v);
const fail=(msg:string):never=>{throw new Error(msg);};
function number(v:unknown,max:number){if(v==null||v==='')return null;return /^\d+$/.test(String(v))&&Number(v)<=max?Number(v):fail('Некорректное число');}
function flag(v:unknown,def:boolean){if(v===undefined)return def;if([true,1,'1','true'].includes(v as string))return true;if([false,0,'0','false'].includes(v as string))return false;return fail('Некорректный флаг');}
async function download(url:string,limit:number,headers:Record<string,string>={},localImage=false){
  const u=new URL(url);
  if((u.protocol!=='https:' && !(localImage&&u.origin==='http://nginx'))||u.username||u.password)fail('Требуется HTTPS');
  const res=await fetch(u,{redirect:'error',signal:AbortSignal.timeout(30000),headers});
  if(res.status===304)return {body:null,headers:res.headers};
  if(!res.ok||!res.body||Number(res.headers.get('content-length'))>limit)fail('Источник не вернул допустимый файл');
  const chunks:Buffer[]=[];let sum=0;
  for await(const part of res.body as unknown as AsyncIterable<Uint8Array>){sum+=part.length;if(sum>limit)fail('Превышен размер файла');chunks.push(Buffer.from(part));}
  return {body:Buffer.concat(chunks),headers:res.headers};
}
function photoReference(photo:string){
  const local=/^\/assets\/img\/[\w./-]+$/.test(photo)&&!photo.includes('..');
  if(local)return photo;
  const u=new URL(photo);
  const hosts=(process.env.CATALOG_PHOTO_HOSTS||'').split(',').map(s=>s.trim().toLowerCase());
  if(u.protocol!=='https:'||u.username||u.password||!hosts.includes(u.hostname)||u.port)fail('Домен фотографии не настроен');
  return u.href;
}
export async function mirrorPhoto(photo:string){
  const reference=photoReference(photo);
  const local=reference.startsWith('/');
  const u=new URL(reference,'http://nginx');
  const root=process.env.CATALOG_MEDIA_ROOT||'/srv/auction-photos';
  const key=createHash('sha256').update(u.href).digest('hex');
  const {rows:[cached]}=await pool.query("SELECT path,etag,modified,checked_at>now()-interval '1 day' fresh FROM office.photo_cache WHERE url_hash=$1",[key]);
  const headers:Record<string,string>={};
  if(cached && await access(join(root,cached.path)).then(()=>true,()=>false)){
    if(cached.fresh)return '/auction-media/'+cached.path;
    if(cached.etag)headers['If-None-Match']=cached.etag;
    if(cached.modified)headers['If-Modified-Since']=cached.modified;
  }
  const res=await download(u.href,12*1024*1024,headers,local);
  const b=res.body;
  if(!b){
    if(!cached||!Object.keys(headers).length)throw Error('Источник не подтвердил фотографию');
    await pool.query('UPDATE office.photo_cache SET checked_at=now() WHERE url_hash=$1',[key]);
    return '/auction-media/'+cached.path;
  }
  let ext='';
  if(b[0]===255&&b[1]===216&&b[2]===255)ext='jpeg';
  else if(b.subarray(0,8).equals(Buffer.from('89504e470d0a1a0a','hex')))ext='png';
  else if(b.toString('ascii',0,4)==='RIFF'&&b.toString('ascii',8,12)==='WEBP')ext='webp';
  if(!ext)fail('Ожидается JPEG, PNG или WebP');
  const hash=createHash('sha256').update(b).digest('hex');
  const folder=join(root,hash.slice(0,2));
  await mkdir(folder,{recursive:true});
  const temp=join(folder,randomUUID()+'.part');
  try{
    await writeFile(temp,b,{flag:'wx'});
    await rename(temp,join(folder,hash+'.'+ext));
  }finally{await rm(temp,{force:true});}
  const path=hash.slice(0,2)+'/'+hash+'.'+ext;
  await pool.query(`INSERT INTO office.photo_cache(url_hash,path,etag,modified) VALUES($1,$2,$3,$4)
    ON CONFLICT(url_hash) DO UPDATE SET path=excluded.path,etag=excluded.etag,modified=excluded.modified,checked_at=now()`,
    [key,path,res.headers.get('etag')||'',res.headers.get('last-modified')||'']);
  return '/auction-media/'+path;
}
const markets:Record<string,string>={'avto-iz-yaponii':'japan','avto-iz-korei':'korea','avto-iz-kitaya':'china'};
export async function importFeed(source:string,load:()=>Promise<unknown>,
  resolvePhoto: (photo:string)=>string|Promise<string> = photoReference){
  if(!slug(source,48)||['snapshot','model-offers','manual'].includes(source))fail('Некорректный источник');
  const runner=await pool.connect();
  try{
    const lock='feed:'+source;
    if(!(await runner.query('SELECT pg_try_advisory_lock(hashtext($1)) ok',[lock])).rows[0].ok)return;
    const id=(await runner.query("INSERT INTO office.import_batch(source,mode) VALUES($1,'delta') RETURNING id",[source])).rows[0].id;
    try{
      const data=await load();
      const env=data as {mode?:string;complete?:boolean;count?:number;items?:unknown[]};
      const list=Array.isArray(data)?data:env?.items;
      const full=!Array.isArray(data)&&env?.mode==='full';
      if(!Array.isArray(list)||(!Array.isArray(data)&&env.mode!==undefined&&!['full','delta'].includes(String(env.mode)))
        || (full && (env.complete!==true||env.count!==list.length)))fail('Полный снимок требует complete=true и точный count');
      const rows:Row[]=[];const seen=new Set<string>();
      const media=new Map<string,string>();
      for(const entry of list!){
        if(!entry||typeof entry!=='object'||Array.isArray(entry))fail('Некорректная запись');
        const r=entry as Row, key=String(r.external_id||'');
        if(!slug(key,180)||seen.has(key))fail('Пустой или повторный внешний ID');seen.add(key);
        if(Object.keys(r).every(k=>['external_id','available'].includes(k))&&!flag(r.available,true)){rows.push({external_id:key,withdraw:true});continue;}
        const parts=String(r.parent_path||'').split('/');
        if(parts.length!==5||parts[0]||parts[4]||!Object.hasOwn(markets,parts[1])||!slug(parts[2],100)||!slug(parts[3],120))fail('Некорректный путь модели');
        if(r.slug!=null&&!slug(r.slug,180))fail('Некорректный адрес лота');
        if(typeof r.name!=='string'||!r.name.trim()||r.name.length>240||String(r.price_label||'').length>180)fail('Проверьте название и подпись цены');
        const photos=r.photos??[];if(!Array.isArray(photos)||photos.length>80)fail('Некорректные фотографии');
        const stored=[];
        for(const p of photos as unknown[]){if(typeof p!=='string'||p.length>2048)throw Error('Неверный адрес фотографии');
          let reference=media.get(p);if(!reference){reference=await resolvePhoto(p);media.set(p,reference);}stored.push(reference);}
        rows.push({external_id:key,parent_path:r.parent_path,slug:r.slug||null,name:(r.name as string).trim(),country:markets[parts[1]],brand:parts[2],model:parts[3],
          year:number(r.year,new Date().getUTCFullYear()+2),mileage:number(r.mileage,9999999),price:number(r.price,99999999999),price_label:r.price_label||'',
          partial:flag(r.partial,false),source_present:flag(r.available,true),attributes:{...r,photos:stored}});
      }
      await transaction(async c=>{
        await c.query("SELECT current_id FROM office.resource WHERE path='@tariffs' FOR SHARE");
        await c.query('SELECT pg_advisory_xact_lock(hashtext($1))',['catalog:'+source]);
        await c.query(`CREATE TEMP TABLE feed ON COMMIT DROP AS SELECT x.*,p.page_ptr_id parent_id FROM jsonb_to_recordset($1) AS x(
          external_id text,withdraw boolean,parent_path text,slug text,name text,country text,brand text,model text,year int,mileage int,price bigint,
          price_label text,partial boolean,source_present boolean,attributes jsonb)
          LEFT JOIN (website_sitepage p JOIN wagtailcore_page w ON w.id=p.page_ptr_id AND w.live
            AND NOT EXISTS(SELECT FROM wagtailcore_pageviewrestriction v JOIN wagtailcore_page a ON a.id=v.page_id WHERE w.path LIKE a.path||'%'))
          ON p.source_path=x.parent_path AND p.kind='model' AND p.source_present`,[JSON.stringify(rows)]);
        const bad=await c.query(`SELECT FROM feed f LEFT JOIN catalog_carlot l ON l.source=$1 AND l.external_id=f.external_id
          WHERE NOT coalesce(f.withdraw,false) AND (f.parent_id IS NULL OR (l.id IS NOT NULL AND (l.parent_id<>f.parent_id OR l.slug<>coalesce(f.slug,l.slug)))
          OR EXISTS(SELECT FROM wagtailcore_page w JOIN wagtailcore_page p ON p.id=f.parent_id WHERE w.depth=p.depth+1 AND w.path LIKE p.path||'%' AND w.slug=coalesce(f.slug,l.slug,f.external_id))) LIMIT 1`,[source]);
        if(bad.rowCount)fail('Модель скрыта, адрес занят или изменён');
        const add=await c.query(`INSERT INTO catalog_carlot(source,external_id,parent_id,slug,name,country,brand,model,year,mileage,price,price_label,partial,source_present,
          available,allow_index,source_path,attributes,editor_name,description,updated_at)
          SELECT $1,external_id,parent_id,coalesce(slug,external_id),name,country,brand,model,year,mileage,price,price_label,partial,source_present,true,true,'',attributes,'','',now()
          FROM feed WHERE withdraw IS NOT TRUE ON CONFLICT(source,external_id) DO NOTHING`,[source]);
        const before=(await c.query(`SELECT count(*) filter (where not l.source_present and f.source_present)::int restored,
          count(*) filter (where l.source_present and f.source_present=false)::int removed FROM feed f JOIN catalog_carlot l ON l.source=$1 AND l.external_id=f.external_id`,[source])).rows[0];
        const updated=await c.query(`UPDATE catalog_carlot l SET (name,year,mileage,price,price_label,partial,source_present,attributes,updated_at)=
          (f.name,f.year,f.mileage,f.price,f.price_label,f.partial,f.source_present,f.attributes,now()) FROM feed f WHERE l.source=$1 AND l.external_id=f.external_id
          AND f.withdraw IS NOT TRUE AND (l.name,l.year,l.mileage,l.price,l.price_label,l.partial,l.source_present,l.attributes) IS DISTINCT FROM
          (f.name,f.year,f.mileage,f.price,f.price_label,f.partial,f.source_present,f.attributes)`,[source]);
        const off=await c.query(`UPDATE catalog_carlot l SET source_present=false,updated_at=now() WHERE l.source=$1 AND l.source_present AND
          (EXISTS(SELECT FROM feed f WHERE f.withdraw AND f.external_id=l.external_id) OR ($2 AND NOT EXISTS(SELECT FROM feed f WHERE f.external_id=l.external_id)))`,[source,full]);
        await c.query(`UPDATE office.stock s SET last_seen=now() FROM catalog_carlot l JOIN feed f ON l.external_id=f.external_id WHERE l.source=$1 AND l.source_present AND s.lot_id=l.id`,[source]);
        const unchanged=(await c.query('SELECT count(*)::int n FROM feed WHERE withdraw IS NOT TRUE')).rows[0].n-(updated.rowCount||0)-(add.rowCount||0);
        await applyPrices(c,source);
        await c.query(`UPDATE office.import_batch SET finished_at=now(),mode=$2,added=$3,updated=$4,unchanged=$5,withdrawn=$6,restored=$7 WHERE id=$1`,
          [id,full?'full':'delta',add.rowCount,(updated.rowCount||0)-before.restored-before.removed,unchanged,(off.rowCount||0)+before.removed,before.restored]);
      });
    }catch(e){
      const safe=e instanceof Error && !('code' in e) && !e.message.includes('://')?e.message.slice(0,160):'Проверьте формат и уникальность адресов';
      await runner.query('UPDATE office.import_batch SET finished_at=now(),error=$2 WHERE id=$1',[id,safe]);throw e;
    }
  }finally{try{await runner.query('SELECT pg_advisory_unlock_all()');}finally{runner.release();}}
}
export async function refreshFeed(){
  const url=process.env.CATALOG_FEED_URL, source=process.env.CATALOG_FEED_SOURCE;
  if(!url||!source)return;
  const token=process.env.CATALOG_FEED_TOKEN;
  await importFeed(source,async()=>{
    const {body}=await download(url,32*1024*1024,token?{Authorization:'Bearer '+token}:{});
    if(!body)throw Error('Поставщик не передал выгрузку');
    return JSON.parse(body.toString());
  },process.env.CATALOG_MIRROR_PHOTOS==='1'?mirrorPhoto:photoReference);
}
