import type {NextApiRequest,NextApiResponse} from 'next';
import {pool} from '../../../../server/db';
export default async function asset(req:NextApiRequest,res:NextApiResponse) {
  if(req.method!=='GET' && req.method!=='HEAD')return res.status(405).end();
  const [hash]=Array.isArray(req.query.file)?req.query.file:[];
  if(!hash||!/^[a-f0-9]{64}$/.test(hash))return res.status(404).end();
  const {rows:[a]}=await pool.query('SELECT body,mime FROM office.asset WHERE hash=$1',[hash]);
  if(!a)return res.status(404).end();
  res.setHeader('Content-Type',a.mime);res.setHeader('X-Content-Type-Options','nosniff');
  res.setHeader('Cache-Control','public,max-age=31536000,immutable');
  return res.send(a.body);
}
