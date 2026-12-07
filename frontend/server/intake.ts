import { randomUUID } from 'node:crypto';
import type { NextApiRequest, NextApiResponse } from 'next';
import { recordLead } from './leads';
import { readPayload, session, apiError } from './http';
export async function intake(req: NextApiRequest,res: NextApiResponse,chat=false) {
  res.setHeader('Cache-Control','private, no-store');
  res.setHeader('X-Robots-Tag','noindex');
  if(req.method!=='POST') {res.setHeader('Allow','POST');return res.status(405).end();}
  try {
    const input=await readPayload(req);
    await session(req,String(req.headers['x-csrftoken'] || input.csrfmiddlewaretoken || ''));
    const result=await recordLead(input,chat);
    if(!req.headers.accept?.includes('application/json') && !req.headers['content-type']?.startsWith('application/json'))
      return res.status(200).send('<!doctype html><html lang="ru"><meta charset="utf-8"><title>Заявка принята</title><main><h1>Заявка принята</h1><a href="/">На главную</a></main></html>');
    res.status(result.created?201:200).json({id:result.id,accepted:true,next_submission_id:randomUUID()});
  } catch(error){apiError(res,error);}
}
