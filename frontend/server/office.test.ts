import {after,test} from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {setTimeout as pause} from 'node:timers/promises';
import {pool} from './db.ts';
import {recordLead} from './leads.ts';
import {dashboard} from './dashboard.ts';
import {saveRevision} from './revisions.ts';
import {leadDetail,leadList,leadsCsv,retryDelivery,updateLead} from './office-leads.ts';
import {discardDraft,pageList,publishDraft,saveDraft,storeImage} from './office-pages.ts';
import {importFeed,mirrorPhoto} from './catalog.ts';
import {mkdtemp,readFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {adapter,deliverNext,note,verifyBitrixAccess,verifyCrmConfiguration,type Card} from './crm.ts';
if(!/^test_office_[0-9a-f]{12}$/.test(process.env.PGDATABASE||''))throw Error('Требуется изолированная тестовая база');
after(()=>pool.end());
const page='/avto-iz-yaponii/toyota/prius/';
const lead=(v:Record<string,unknown>)=>({submission_id:randomUUID(),name:'Клиент',agree:true,page,form_tag:'vehicle',form_id:'vehicle.details',cta:'Заказать автомобиль',
  landing:'/catalog/',entered_at:'2026-11-25T12:55:00Z',...v});

test('separate events merge by phone or email, survive concurrent retries and preserve context',async()=>{
  const one=lead({phone:'8 (999) 000-00-01'}), two=lead({email:'SALES@example.test'});
  const first=await Promise.all(Array.from({length:5},()=>recordLead(one)));
  assert.equal(first.filter(v=>v.created).length,1);
  const other=await recordLead(two);
  await recordLead(lead({phone:'+7 999 000 00 01',email:'sales@example.test',form_tag:'similar'}));
  const rows=(await pool.query('SELECT customer_id FROM office.inquiry')).rows;
  assert.equal(rows.length,3);assert.equal(new Set(rows.map(r=>r.customer_id)).size,1);
  assert.equal((await pool.query('SELECT count(*)::int n FROM office.identity')).rows[0].n,2);
  assert.equal((await pool.query('SELECT details FROM leads_lead WHERE id=$1',[other.id])).rows[0].details.landing,'/catalog/');
  await assert.rejects(()=>recordLead({...one,form_tag:'calculator'}),/другими данными/);
  await assert.rejects(()=>recordLead(lead({email:'incomplete@'})),/email/);
});
test('Bitrix24 native identity, request summary, first campaign and read-only preflight',async(t)=>{
  const settings: Record<string,string> = {
    BITRIX_WEBHOOK_URL:'https://bitrix.example.test/rest/1/mock', BITRIX_EXTERNAL_ID_FIELD:'ORIGIN_ID',
    BITRIX_CLIENT_REQUEST_FIELD:'UF_CRM_REQUEST', BITRIX_STATUS_ID:'NEW', BITRIX_ASSIGNED_BY_ID:'53',
  };
  const previous = Object.fromEntries(Object.keys(settings).map(k=>[k,process.env[k]]));
  t.after(()=>{for(const [key,value] of Object.entries(previous)){if(value===undefined)delete process.env[key];else process.env[key]=value;}});
  Object.assign(process.env,settings);
  // No socket is opened. Record the method and fields exactly as the REST adapter sends them.
  const calls: {method:string;body:Record<string,any>}[] = [];
  let response:unknown = [];
  // One mock for the whole test: a second t.mock.method on fetch would be restored to the first mock, not to the real fetch.
  const fetchMock = t.mock.method(globalThis,'fetch',async(input:URL|string|Request,init?:RequestInit)=>{
    const url = new URL(String(input));
    assert.equal(url.host,'bitrix.example.test');
    assert.equal(init?.method,'POST');
    const match = /^\/rest\/1\/mock\/crm\.lead\.(fields|list|add|update)\.json$/.exec(url.pathname);
    assert.ok(match);
    calls.push({method:match[1],body:JSON.parse(String(init?.body))});
    return Response.json({result:response});
  });
  const fields = ['TITLE','NAME','PHONE','EMAIL','COMMENTS','SOURCE_ID','STATUS_ID','ASSIGNED_BY_ID',
    'UTM_SOURCE','UTM_MEDIUM','UTM_CAMPAIGN','UTM_CONTENT','UTM_TERM','ORIGIN_ID','ORIGINATOR_ID','UF_CRM_REQUEST'];
  const schema = Object.fromEntries(fields.map(name=>[name,{type:'string',isMultiple:false,isReadOnly:false}]));
  const event = {id:randomUUID(),name:'Тест',phone:'+70000000001',page:'/catalog/',subject:'Заявка с сайта',
    created_at:'2026-12-07T12:00:00Z',tag:'selection',form_id:'selection.start',details:{comment:'До двух миллионов',utm_source:'repeat'}};
  const card:Card = {id:randomUUID(),name:'Тест',contacts:[],events:[event],firstDetails:{
    utm_source:'first',utm_medium:'search',utm_campaign:'japan',utm_term:'prius',utm_content:'catalog',gclid:'omit'}};
  const api=adapter('bitrix');
  response=[]; assert.equal(await api.find(card),'');
  const nativeLookup = {'=ORIGIN_ID':card.id,'=ORIGINATOR_ID':'maxgroup-site'};
  assert.deepEqual(calls.at(-1)!.body.filter,nativeLookup);
  response=501; assert.equal(await api.write(card,''),'501');
  const created=calls.at(-1)!.body.fields;
  assert.equal(created.ORIGINATOR_ID,'maxgroup-site');assert.equal(created.ORIGIN_ID,card.id);
  assert.equal(created.UF_CRM_REQUEST,'Подбор автомобиля — До двух миллионов');
  assert.deepEqual([created.SOURCE_ID,created.STATUS_ID,created.ASSIGNED_BY_ID],['WEB','NEW',53]);
  assert.deepEqual([created.UTM_SOURCE,created.UTM_MEDIUM,created.UTM_CAMPAIGN,created.UTM_TERM,created.UTM_CONTENT],['first','search','japan','prius','catalog']);
  assert.equal(created.GCLID,undefined);
  const saved={ID:'501',ORIGINATOR_ID:'maxgroup-site',ORIGIN_ID:card.id};
  response=[saved];assert.equal(await api.find(card),'501');
  response=true;assert.equal(await api.write({...card,events:[{...event,subject:'Доставка',details:{comment:'В Казань',utm_source:'new'}}]},'501'),'501');
  const updated = calls.at(-1)!;
  assert.equal(updated.method,'update');assert.equal(updated.body.id,'501');assert.equal(updated.body.fields.UF_CRM_REQUEST,'Доставка — В Казань');
  for(const key of ['SOURCE_ID','STATUS_ID','ASSIGNED_BY_ID',...fields.filter(k=>k.startsWith('UTM_'))])assert.ok(!(key in updated.body.fields));
  response=[{...saved,ORIGINATOR_ID:'foreign'}];await assert.rejects(api.find(card),/другим внешним/);
  response=[saved,{...saved,ID:'502'}];await assert.rejects(api.find(card),/несколько лидов/);
  process.env.BITRIX_EXTERNAL_ID_FIELD='UF_CRM_UUID';
  const custom=adapter('bitrix');
  response=[{ID:'503',UF_CRM_UUID:card.id}];assert.equal(await custom.find(card),'503');
  assert.deepEqual(calls.at(-1)!.body.filter,{'=UF_CRM_UUID':card.id});
  response=504;assert.equal(await custom.write(card,''),'504');
  assert.equal(calls.at(-1)!.body.fields.UF_CRM_UUID,card.id);
  assert.ok(!('ORIGIN_ID' in calls.at(-1)!.body.fields));
  process.env.BITRIX_CLIENT_REQUEST_FIELD='UF_CRM_UUID';assert.throws(()=>adapter('bitrix'),/BITRIX_CLIENT_REQUEST_FIELD/);
  process.env.BITRIX_CLIENT_REQUEST_FIELD='SOURCE_ID';assert.throws(()=>adapter('bitrix'),/BITRIX_CLIENT_REQUEST_FIELD/);
  Object.assign(process.env,settings);
  const readCalls:string[]=[];
  fetchMock.mock.mockImplementation(async(input:URL|string|Request,init?:RequestInit)=>{
    const method=new URL(String(input)).pathname.split('.').at(-2)!;
    readCalls.push(method);
    if(method==='fields')return Response.json({result:schema});
    assert.equal(method,'list');
    const filter=JSON.parse(String(init?.body)).filter;
    assert.equal(filter['=ORIGINATOR_ID'],'maxgroup-site');
    assert.match(filter['=ORIGIN_ID'],/^[0-9a-f-]{36}$/);
    return Response.json({result:[]});
  });
  assert.equal(await verifyBitrixAccess(),true);assert.deepEqual(readCalls,['fields','list']);
  schema.UF_CRM_REQUEST.isReadOnly=true;await assert.rejects(verifyBitrixAccess(),/недоступно для записи/);
  schema.UF_CRM_REQUEST.isReadOnly=false;schema.UF_CRM_REQUEST.type='integer';await assert.rejects(verifyBitrixAccess(),/строковое поле/);
  delete schema.UF_CRM_REQUEST;await assert.rejects(verifyBitrixAccess(),/UF_CRM_REQUEST/);
  assert.deepEqual(readCalls,['fields','list','fields','fields','fields']);
});
test('CRM recovery and a later inquiry update the same manager card',async()=>{
  process.env.CRM_ENABLED='1';process.env.CRM_DESTINATIONS='bitrix';
  const v=lead({phone:'79990000002',page:page+'toyota-prius-2024-1/'});
  await recordLead(v);let creates=0,updates=0,remote='',notes='';
  const fake=()=>({async find(){return remote;},async write(c:Parameters<typeof note>[0],id:string){notes=note(c);if(id){updates++;return id;}
    creates++;remote='391';throw Error('Lost response after create');}});
  assert.ok(await deliverNext(fake));
  await pool.query("UPDATE leads_delivery SET next_attempt=now() WHERE status='pending'");
  assert.ok(await deliverNext(fake));
  await recordLead({...v,submission_id:randomUUID(),form_tag:'calculator'});
  assert.ok(await deliverNext(fake));
  assert.equal(creates,1);assert.equal(updates,2);assert.match(notes,/Расчёт стоимости/);assert.match(notes,/vehicle_snapshot/);
  assert.equal((await pool.query("SELECT count(*)::int n FROM leads_delivery WHERE status='sent'")).rows[0].n,2);
  process.env.CRM_DESTINATIONS='amo';
  const chat=await recordLead(lead({phone:'79990000003',conversation:'Подскажите стоимость доставки'}),true);
  const routing=await pool.query('SELECT crm,status FROM leads_delivery WHERE lead_id=$1',[chat.id]);
  assert.deepEqual(routing.rows,[{crm:'amo',status:'pending'}]);
  assert.ok(await deliverNext(fake));
  process.env.CRM_ENABLED='0';
});
test('partial and complete feeds, stock history, durable media references and invalid snapshot rollback',async()=>{
 const run=(d:unknown)=>importFeed('fixture',async()=>d,async()=>'/auction-media/ab/immutable.webp');
 const a={external_id:'a',name:'Toyota Prius A',parent_path:page,price:1200000,photos:['https://supplier.example/photo']};
 await run([a,{...a,external_id:'b'}]);
 await run([{...a,price:1100000}]);
 const counts=async()=>(await pool.query("SELECT count(*)::int n FROM catalog_carlot WHERE source='fixture' AND source_present")).rows[0].n;
 assert.equal(await counts(),2);
 await assert.rejects(()=>run({mode:'full',complete:true,count:3,items:[a]}));
 assert.equal(await counts(),2);
 await run({mode:'full',complete:true,count:1,items:[a]});assert.equal(await counts(),1);
 const b=(await pool.query("SELECT l.id,l.attributes,s.archived_at FROM catalog_carlot l JOIN office.stock s ON s.lot_id=l.id WHERE external_id='b' AND source='fixture'")).rows[0];
 assert.ok(b.archived_at);assert.match(b.attributes.photos[0],/immutable/);
 await run([{...a,external_id:'b'}]);assert.equal(await counts(),2);
 assert.equal((await pool.query("SELECT restored FROM office.import_batch WHERE source='fixture' ORDER BY id DESC LIMIT 1")).rows[0].restored,1);
});
test('auction photo survives supplier disappearance; recent media is reused locally',async()=>{
 const folder=await mkdtemp(join(tmpdir(),'mg-catalog-')),fetchReal=globalThis.fetch;
 const url='https://media.supplier.test/fixture.png';
 const image=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+yVRsAAAAASUVORK5CYII=','base64');
 let requests=0;process.env.CATALOG_PHOTO_HOSTS='media.supplier.test';process.env.CATALOG_MEDIA_ROOT=folder;
 try{
   globalThis.fetch=async()=>{requests++;return new Response(image,{headers:{ETag:'"v1"'}});};
   const path=await mirrorPhoto(url);assert.match(path,/^\/auction-media\/[a-f0-9]{2}\/[a-f0-9]{64}\.png$/);
   globalThis.fetch=async()=>{throw Error('Supplier offline');};
   assert.equal(await mirrorPhoto(url),path);assert.equal(requests,1);
   assert.deepEqual(await readFile(join(folder,path.replace('/auction-media/',''))),image);
 }finally{globalThis.fetch=fetchReal;await rm(folder,{force:true,recursive:true});}
});
test('supplier import keeps approved image links without downloading galleries',async (t)=>{
  const image='https://media.supplier.test/photo.webp';
  process.env.CATALOG_PHOTO_HOSTS='media.supplier.test';
  t.mock.method(globalThis,'fetch',async()=>{throw Error('Unexpected gallery download');});
  const item={external_id:'image-only',parent_path:page,name:'Toyota Prius',photos:[image]};
  await importFeed('cdn-fixture',async()=>[item]);
  const {rows:[lot]}=await pool.query("SELECT attributes FROM catalog_carlot WHERE source='cdn-fixture'");
  assert.deepEqual(lot.attributes.photos,[image]);
  await assert.rejects(()=>importFeed('cdn-fixture',async()=>[{...item,photos:['https://unknown.test/photo.webp']}]),/Домен фотографии/);
});
test('catalogue quote follows commission, undo restores source price, locked fields reject updates',async()=>{
 const path='@tariffs',author='Тестовый редактор',title='Проверка комиссии';
 const {rows:[r]}=await pool.query('SELECT current_id FROM office.resource WHERE path=$1',[path]);
 const {rows:[lot]}=await pool.query("SELECT id,price,attributes FROM catalog_carlot WHERE source='snapshot' AND price IS NOT NULL AND attributes->'priceBreakdown' @> '[{\"key\":\"service_fee\"}]' LIMIT 1");
 const old=lot.attributes.priceBreakdown.find((x:{key:string})=>x.key==='service_fee').rub;
 assert.ok(old>=75000);
 const v=await saveRevision({path,author,title,expected:r.current_id,changes:{'costs.commission':[[null,99999]]}},'operator');
 const result=await pool.query('SELECT rule_price,rule_breakdown FROM catalog_carlot WHERE id=$1',[lot.id]);
 assert.equal(Number(result.rows[0].rule_price),Number(lot.price)-old+99999);
 assert.ok(result.rows[0].rule_breakdown.some((x:{key:string;rub:number})=>x.key==='service_fee'&&x.rub===99999));
 await assert.rejects(()=>saveRevision({path,author,title,expected:r.current_id,changes:{fee:[]}},'operator'),/Другой редактор/);
 await assert.rejects(()=>saveRevision({path,author,title,expected:v.id,changes:{'attributes.price':200}},'operator'),/источник/);
 await saveRevision({path,author,title,expected:v.id,restore:r.current_id},'operator');
 assert.equal((await pool.query('SELECT rule_price FROM catalog_carlot WHERE id=$1',[lot.id])).rows[0].rule_price,null);
});
test('page history, named changes and restoration preserve previous versions',async()=>{
 const {rows:[r]}=await pool.query("SELECT v.id,l.fields FROM office.resource r JOIN office.revision v ON v.id=r.current_id JOIN office.layout l ON l.hash=v.layout WHERE r.path='/'");
 const key=Object.keys(r.fields).find(k=>r.fields[k].kind==='text')!;
 const body={path:'/',expected:r.id,changes:{[key]:'Отредактированный оффер'},title:'Правка оффера',author:'Менеджер'};
 await assert.rejects(()=>saveRevision({...body,author:' '},'test'),/Ответственный/);
 const v=await saveRevision(body,'test');await saveRevision({...body,expected:v.id,restore:r.id},'test');
 const items=(await pool.query("SELECT changes,origin,restored_from FROM office.revision WHERE path='/' ORDER BY id DESC LIMIT 2")).rows;
 assert.equal(items[0].origin,'restore');assert.equal(items[1].changes[key],'Отредактированный оффер');assert.equal(items[0].restored_from,r.id);
});

test('page draft keeps editor operations off the site until one publication',async()=>{
 const {rows:[r]}=await pool.query("SELECT r.current_id,v.changes,l.fields FROM office.resource r JOIN office.revision v ON v.id=r.current_id JOIN office.layout l ON l.hash=v.layout WHERE r.path='/'");
 const fields=r.fields as Record<string,{kind:string;value:unknown}>;
 const text=Object.keys(fields).find(k=>fields[k].kind==='text')!,image=Object.keys(fields).find(k=>fields[k].kind==='image')!;
 const keys=(fields['@blocks'].value as {key:string}[]).map(b=>b.key);
 assert.ok(image&&keys.length>2);
 await assert.rejects(()=>saveDraft({path:'/',changes:{[image]:{src:'https://example.org/x.jpg'}}},'qa'),/Проверьте/);
 await assert.rejects(()=>saveDraft({path:'/',changes:{'@blocks':{order:['missing:1']}}},'qa'),/Проверьте/);
 await assert.rejects(()=>saveDraft({path:'/',changes:{missing:'x'}},'qa'),/нельзя изменить/);
 await assert.rejects(()=>storeImage(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"/>')),/JPG, PNG или WebP/);
 const png=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==','base64');
 const {url}=await storeImage(png);
 assert.match(url,/^\/api\/office\/asset\/[0-9a-f]{64}\/photo\.png$/);
 const blocks={order:[keys[1],keys[0],...keys.slice(2)],hidden:[keys[2]],deleted:[]};
 let {draft}=await saveDraft({path:'/',changes:{[text]:'Черновой оффер',[image]:{src:url,width:1,height:1},'@blocks':blocks}},'qa');
 assert.equal(Object.keys(draft).length,3);
 assert.equal((await pool.query("SELECT current_id FROM office.resource WHERE path='/'")).rows[0].current_id,r.current_id);
 ({draft}=await saveDraft({path:'/',changes:{[text]:r.changes[text]??null}},'qa'));
 assert.equal(Object.hasOwn(draft,text),false);
 assert.equal((await pageList()).pages.find(p=>p.path==='/')?.draft,true);
 await publishDraft({path:'/'},'qa');
 const {rows:[after]}=await pool.query("SELECT v.id,v.changes,v.title,v.author FROM office.resource r JOIN office.revision v ON v.id=r.current_id WHERE r.path='/'");
 assert.deepEqual(after.changes['@blocks'],blocks);assert.equal(after.changes[image].src,url);
 assert.match(after.title,/фото: 1/);assert.equal(after.author,'qa');
 assert.equal((await pool.query("SELECT 1 FROM office.draft WHERE path='/'")).rowCount,0);
 await assert.rejects(()=>publishDraft({path:'/'},'qa'),/нет неопубликованных/);
 await saveDraft({path:'/',changes:{'@blocks':null}},'qa');await discardDraft({path:'/'});
 assert.equal((await pool.query("SELECT 1 FROM office.draft WHERE path='/'")).rowCount,0);
 await saveRevision({path:'/',expected:after.id,restore:r.current_id},'qa');
});
test('public Next.js forms, CRM delivery, editorial publication and server-rendered totals',async(t)=>{
 const origin='http://127.0.0.1:3301';
 const app=spawn(process.execPath,['server.js'],{env:{...process.env,PORT:'3301',HOSTNAME:'127.0.0.1',
   CRM_ENABLED:'1',CRM_DESTINATIONS:'amo,bitrix'},stdio:'inherit'});
 const exited=once(app,'exit');
 try{
   let ready=false;
   for(let i=0;i<60&&!ready;i++){
     try{ready=(await fetch(origin+'/api/health')).ok;}catch{}
     if(!ready)await pause(300);
   }
   assert.ok(ready);
   const initial=await fetch(origin+'/kalkulyator/');assert.equal(initial.status,200);
   const pageHtml=await initial.text(), cookie=initial.headers.getSetCookie().find(x=>x.startsWith('csrftoken='))!.split(';')[0];
   const total=(s:string)=>s.match(/data-calc-out="total"[^>]*>([^<]+)</)?.[1];
   assert.ok(total(pageHtml));
   const v=lead({phone:'+79990000009',form_tag:'calculator',page:'/kalkulyator/',cta:'Получить расчёт'});
   const send=(token:string)=>fetch(origin+'/api/leads/',{method:'POST',headers:{Cookie:cookie,'Content-Type':'application/json','X-CSRFToken':token},body:JSON.stringify(v)});
   assert.equal((await send('wrong')).status,403);
   const accepted=await send(cookie.slice('csrftoken='.length));assert.equal(accepted.status,201);
   const receipt=await accepted.json();assert.ok(receipt.accepted);
   assert.equal((await send(cookie.slice('csrftoken='.length))).status,200);
   await t.test('both providers receive the stored inquiry and reuse the remote card',async(t)=>{
     const config={CRM_ENABLED:'1',CRM_DESTINATIONS:'amo,bitrix',AMO_BASE_URL:'https://amo.example.test',
       AMO_ACCESS_TOKEN:'test-token',AMO_EXTERNAL_ID_FIELD:'1',AMO_PHONE_FIELD:'2',AMO_DETAILS_FIELD:'3',AMO_EMAIL_FIELD:'4',
       AMO_PIPELINE_ID:'51',AMO_STATUS_ID:'52',BITRIX_WEBHOOK_URL:'https://bitrix.example.test/rest/1/test-token/',
       BITRIX_EXTERNAL_ID_FIELD:'UF_CRM_CLIENT',BITRIX_STATUS_ID:'NEW',BITRIX_ASSIGNED_BY_ID:'53'};
     const previous=Object.fromEntries(Object.keys(config).map(k=>[k,process.env[k]]));
     Object.assign(process.env,config);
     t.after(()=>{for(const [key,value] of Object.entries(previous)){if(value===undefined)delete process.env[key];else process.env[key]=value;}});
     assert.deepEqual(verifyCrmConfiguration(),['amo','bitrix']);
     const {rows:[customer]}=await pool.query('SELECT customer_id FROM office.inquiry WHERE lead_id=$1',[receipt.id]);
     const pending=await pool.query('SELECT crm,status FROM leads_delivery WHERE lead_id=$1 ORDER BY crm',[receipt.id]);
     assert.deepEqual(pending.rows,[{crm:'amo',status:'pending'},{crm:'bitrix',status:'pending'}]);
     const fetchReal=globalThis.fetch;
     let amoAttempts=0,bitrixCreates=0,bitrixUpdates=0;
     t.mock.method(globalThis,'fetch',async (input:string|URL,init?:RequestInit)=>{
       const url=new URL(input);
       if(url.origin===origin)return fetchReal(input,init);
       if(url.hostname==='amo.example.test'){
         assert.equal(new Headers(init?.headers).get('Authorization'),'Bearer test-token');
         if(init?.method==='GET'){
           assert.equal(url.searchParams.get('filter[custom_fields_values][1][]'),customer.customer_id);
           return new Response(null,{status:204});
         }
         assert.equal(init?.method,'POST');assert.equal(url.pathname,'/api/v4/leads');
         const [deal]=JSON.parse(String(init?.body));
         assert.equal(deal.pipeline_id,51);assert.equal(deal.status_id,52);
         assert.equal(deal.custom_fields_values[1].values[0].value,'+79990000009');
         assert.match(deal.custom_fields_values[2].values[0].value,/Получить расчёт/);
         if(++amoAttempts===1)return new Response(null,{status:429,headers:{'Retry-After':'120'}});
         return Response.json({_embedded:{leads:[{id:401}]}});
       }
       assert.equal(url.hostname,'bitrix.example.test');
       const data=JSON.parse(String(init?.body));
       if(url.pathname.endsWith('/crm.lead.list.json')){
         assert.equal(data.filter['=UF_CRM_CLIENT'],customer.customer_id);
         return Response.json({result:bitrixCreates?[{ID:'402',UF_CRM_CLIENT:customer.customer_id}]:[]});
       }
       assert.equal(data.fields.UF_CRM_CLIENT,customer.customer_id);
       assert.deepEqual(data.fields.PHONE,[{VALUE:'+79990000009',VALUE_TYPE:'WORK'}]);
       if(url.pathname.endsWith('/crm.lead.add.json')){
         assert.equal(data.fields.ASSIGNED_BY_ID,53);assert.equal(data.fields.STATUS_ID,'NEW');
         bitrixCreates++;
         throw new Error('Response lost after successful create');
       }
       assert.ok(url.pathname.endsWith('/crm.lead.update.json'));assert.equal(data.id,'402');
       assert.equal(data.fields.STATUS_ID,undefined);bitrixUpdates++;
       return Response.json({result:true});
     });
     assert.ok(await deliverNext());assert.ok(await deliverNext());
     const failed=(await pool.query('SELECT crm,external_id FROM office.crm_card WHERE customer_id=$1',[customer.customer_id])).rows;
     assert.deepEqual(failed,[{crm:'bitrix',external_id:''}]);
     const retry=async()=>pool.query("UPDATE leads_delivery SET next_attempt=now() WHERE lead_id=$1 AND status='pending'",[receipt.id]);
     await retry();assert.ok(await deliverNext());assert.ok(await deliverNext());
     const chat=await fetch(origin+'/api/chat/lead/',{method:'POST',headers:{Cookie:cookie,'Content-Type':'application/json',
       'X-CSRFToken':cookie.slice('csrftoken='.length)},body:JSON.stringify(lead({phone:'79990000009',conversation:'Есть ли в наличии?'}))});
     assert.equal(chat.status,201);assert.ok(await deliverNext());assert.equal(await deliverNext(),false);
     assert.equal(amoAttempts,2);assert.equal(bitrixCreates,1);assert.equal(bitrixUpdates,2);
     const sent=await pool.query('SELECT crm,status,external_id FROM leads_delivery WHERE lead_id=$1 ORDER BY crm',[receipt.id]);
     assert.deepEqual(sent.rows,[{crm:'amo',status:'sent',external_id:'401'},{crm:'bitrix',status:'sent',external_id:'402'}]);
   });
   const {rows:[before]}=await pool.query("SELECT current_id FROM office.resource WHERE path='@tariffs'");
   const change={path:'@tariffs',title:'Проверка опубликованной цены',author:'Тест'};
   const rev=await saveRevision({...change,expected:before.current_id,changes:{'costs.commission':[[null,777777]]}},'operator');
   const pageAfter=await fetch(origin+'/kalkulyator/');const updated=await pageAfter.text();
   assert.equal(pageAfter.status,200);assert.doesNotMatch(updated,/@@MG_CALC_/);assert.ok(total(updated));assert.notEqual(total(updated),total(pageHtml));
   await saveRevision({...change,expected:rev.id,restore:before.current_id},'operator');
   assert.equal(total(await (await fetch(origin+'/kalkulyator/')).text()),total(pageHtml));
   const {rows:[home]}=await pool.query("SELECT r.current_id,l.fields FROM office.resource r JOIN office.revision v ON v.id=r.current_id JOIN office.layout l ON l.hash=v.layout WHERE r.path='/'");
   const key=Object.keys(home.fields).find(k=>home.fields[k].kind==='text')!;
   await saveRevision({path:'/',title:'Обновить оффер',author:'Тест',expected:home.current_id,changes:{[key]:'MAXGROUP_PUBLIC_EDITOR_TEST'}},'operator');
   assert.match(await (await fetch(origin+'/')).text(),/MAXGROUP_PUBLIC_EDITOR_TEST/);
 }finally{app.kill('SIGTERM');await exited;}
});

test('customer period uses Vladivostok calendar days and preserves the full history', async () => {
  const operator = {login:'manager', leads:true, catalog:false, edit:false};
  const search = 'Проверка календарных границ';
  // 14:00 UTC is midnight of the following calendar day in Vladivostok.
  for (const [phone, at] of [
    ['70000000401', '2026-02-01T13:59:59.999Z'],
    ['70000000402', '2026-02-01T14:00:00.000Z'],
    ['70000000402', '2026-02-02T14:00:00.000Z'],
    ['70000000403', '2026-02-02T13:59:59.999Z'],
  ]) {
    const {id} = await recordLead(lead({name:search, phone}));
    await pool.query('UPDATE office.inquiry SET received_at=$1 WHERE lead_id=$2', [at,id]);
  }
  const filters = {tab:'customers', search, dateFrom:'2026-02-02', dateTo:'2026-02-02'};
  const {customers} = await dashboard(filters, operator);
  assert.deepEqual(customers.map(c => c.contacts[0]), ['+70000000403','+70000000402']);
  assert.equal(new Date(customers[1].last_at).toISOString(), '2026-02-01T14:00:00.000Z');
  const card = await dashboard({...filters, id:customers[1].id}, operator);
  assert.equal(card.inquiries.length, 2);
  assert.equal((await dashboard({...filters, dateTo:''}, operator)).customers.length, 2);
  assert.equal((await dashboard({...filters, dateFrom:''}, operator)).customers.length, 3);
  assert.equal((await dashboard({...filters, dateFrom:'2026-02-30'}, operator)).dateFrom, '');
});

test('office catalog combines make, model and year and gives the selected lot its gallery', async () => {
  const operator = {login:'catalog', leads:false, catalog:true, edit:false};
  const {rows:[lot]} = await pool.query(`SELECT external_id,country,brand,model,year FROM catalog_carlot
    WHERE source='snapshot' AND year IS NOT NULL AND attributes->'photos'->>0 IS NOT NULL ORDER BY id LIMIT 1`);
  const filters = {tab:'catalog', source:'snapshot', country:lot.country, brand:lot.brand, model:lot.model,
    search:lot.external_id, 'year-min':String(lot.year), 'year-max':String(lot.year)};
  const result = await dashboard(filters, operator);
  assert.ok(result.cars.every(car => car.brand===lot.brand && car.model===lot.model && car.year===lot.year));
  assert.ok(result.catalogOptions.models.some(o => o.brand===lot.brand && o.value===lot.model));
  const car = result.cars.find(c => c.external_id===lot.external_id && c.thumbnail);
  assert.ok(car?.photo);
  const {car: detail} = await dashboard({tab:'catalog', id:String(car.id)}, operator);
  assert.ok(detail);
  assert.ok(detail.photos.includes(car.photo));
  assert.equal(detail.photoKind, 'lot');
  assert.equal((await dashboard({...filters, 'year-min':String(lot.year+1)}, operator)).cars.length,0);
});

test('manager workflow keeps status history, comments, delivery review and a safe Excel export', async () => {
  const phone='+7 999 000-55-11';
  const {id}=await recordLead(lead({phone,name:'=HYPERLINK("x")',form_tag:'callback',form_id:'contacts.callback',utm_source:'yandex'}));
  const before=await leadList({search:'000-55-11'});
  assert.equal(before.rows.length,1);
  assert.equal(before.rows[0].status,'new');
  assert.ok(before.stats.waiting>=1);
  const moved=await updateLead(id,{status:'work',comment:'Перезвонить после 15:00'},'manager');
  assert.equal(moved?.status,'work');
  assert.deepEqual(moved?.notes.map(n=>[n.kind,n.body]),[['comment','Перезвонить после 15:00'],['status','Новая → В работе']]);
  await updateLead(id,{status:'work'},'manager');
  assert.equal((await leadDetail(id))?.notes.length,2,'repeating the same status adds no history');
  assert.equal((await leadList({status:'work',search:'000-55-11'})).rows.length,1);
  assert.equal((await leadList({status:'new',search:'000-55-11'})).rows.length,0);
  await assert.rejects(()=>updateLead(id,{status:'unknown'},'manager'),/статус/);
  await assert.rejects(()=>updateLead(id,{},'manager'),/Нет изменений/);

  await pool.query("UPDATE leads_delivery SET status='review',attempts=8,error='CRM отклонила запрос (HTTP 401)' WHERE lead_id=$1",[id]);
  assert.equal((await leadList({search:'000-55-11'})).rows[0].problem,true);
  const enabled=process.env.CRM_ENABLED;
  process.env.CRM_ENABLED='0';
  await assert.rejects(()=>retryDelivery(id,'amo','manager'),/выключена/);
  process.env.CRM_ENABLED='1';
  try {
    const crm=(await pool.query('SELECT crm FROM leads_delivery WHERE lead_id=$1 LIMIT 1',[id])).rows[0]?.crm;
    if (crm) {
      const retried=await retryDelivery(id,crm,'manager');
      assert.equal(retried?.deliveries.find(d=>d.crm===crm)?.status,'pending');
      await assert.rejects(()=>retryDelivery(id,crm,'manager'),/уже в очереди/);
    }
  } finally { if (enabled===undefined) delete process.env.CRM_ENABLED; else process.env.CRM_ENABLED=enabled; }

  const csv=await leadsCsv({search:'000-55-11'});
  assert.ok(csv.startsWith('\ufeff"Дата'));
  assert.match(csv,/"8 \(999\) 000-55-11"/);
  assert.match(csv,/"'=HYPERLINK\(""x""\)"/,'a formula in a visitor field stays text');
  assert.match(csv,/"В работе"/);
});
