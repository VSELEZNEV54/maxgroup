import type {NextApiRequest,NextApiResponse} from 'next';
import {apiError,session} from '../../../server/http';
import {InputError} from '../../../server/db';
import {saveRevision} from '../../../server/revisions';
export const config={api:{bodyParser:{sizeLimit:'120kb'}}};
export default async function action(req:NextApiRequest,res:NextApiResponse) {
  res.setHeader('Cache-Control','private, no-store');
  if(req.method!=='POST')return res.status(405).setHeader('Allow','POST').end();
  try {
    const u=await session(req,String(req.headers['x-csrftoken']||''));
    if(!u.login||!u.edit)throw new InputError('Недостаточно прав.',403);
    res.json(await saveRevision(req.body||{},u.login));
  }catch(e){apiError(res,e);}
}
