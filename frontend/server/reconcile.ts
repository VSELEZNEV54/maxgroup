import {pool,transaction} from './db.ts';
const [id,choice]=process.argv.slice(2);
if(!/^[1-9]\d*$/.test(id||'')||!(choice==='--confirmed-absent'||/^--external-id=[1-9]\d*$/.test(choice||'')))throw Error('Укажите ID доставки и результат сверки');
try{
  await transaction(async c=>{
    const {rows:[d]}=await c.query(`SELECT d.id,d.crm,i.customer_id FROM leads_delivery d JOIN office.inquiry i ON i.lead_id=d.lead_id
      JOIN leads_lead l ON l.id=i.lead_id WHERE d.id=$1 AND d.status='review' AND l.details ? 'office_v1' FOR UPDATE OF d`,[id]);
    if(!d)throw Error('Ожидается доставка со статусом «Нужна сверка»');
    await c.query('SELECT pg_advisory_xact_lock(hashtext($1))',['crm:'+d.crm+':'+d.customer_id]);
    if(choice==='--confirmed-absent')await c.query("DELETE FROM office.crm_card WHERE customer_id=$1 AND crm=$2 AND external_id='' ",[d.customer_id,d.crm]);
    else await c.query(`INSERT INTO office.crm_card VALUES($1,$2,$3) ON CONFLICT(customer_id,crm) DO UPDATE SET external_id=excluded.external_id`,[d.customer_id,d.crm,choice.split('=')[1]]);
    await c.query("UPDATE leads_delivery SET status='pending',next_attempt=now(),error='',attempts=0 WHERE id=$1",[id]);
  });
}finally{await pool.end();}
