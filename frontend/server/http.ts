import { request as http } from 'node:http';
import { request as https } from 'node:https';
import type { IncomingMessage } from 'node:http';
import type { NextApiRequest, NextApiResponse } from 'next';
import { InputError } from './db.ts';

export interface Operator { login: string; leads: boolean; catalog: boolean; edit: boolean }
export async function session(req: IncomingMessage, token?: string): Promise<Operator> {
  const base=new URL(process.env.CMS_ORIGIN || 'http://web:8000');
  const headers: Record<string,string> = {Host:req.headers.host || base.host, Cookie:req.headers.cookie || ''};
  if (token!==undefined) {
    if (!token) throw new InputError('Обновите страницу формы.',403);
    headers['X-CSRFToken']=token;
    for (const key of ['origin','referer']) if (typeof req.headers[key]==='string') headers[key]=req.headers[key] as string;
  }
  if(req.headers['x-forwarded-proto']==='https') headers['X-Forwarded-Proto']='https';
  const reply=await new Promise<IncomingMessage>((resolve,reject)=>{
    (base.protocol==='https:'?https:http)(new URL('/_util/office/session/',base),{method:token===undefined?'GET':'POST',headers,signal:AbortSignal.timeout(6500)},resolve).on('error',reject).end();
  });
  if(reply.statusCode!==200) {reply.resume();throw new InputError('Проверьте доступ или обновите страницу.',reply.statusCode===403?403:503);}
  let text='';for await (const chunk of reply) text+=chunk;
  return JSON.parse(text);
}
/** JSON request to an internal Django route on behalf of the signed-in operator. */
export async function cms(req: IncomingMessage, path: string, method = 'GET', body?: unknown): Promise<{status: number; data: Record<string, unknown>}> {
  const base=new URL(process.env.CMS_ORIGIN || 'http://web:8000');
  const headers: Record<string,string> = {Host:req.headers.host || base.host, Cookie:req.headers.cookie || '', Accept:'application/json'};
  const payload = body===undefined ? undefined : Buffer.from(JSON.stringify(body));
  if (payload) {
    headers['Content-Type']='application/json';
    headers['X-CSRFToken']=String(req.headers['x-csrftoken'] || '');
    for (const key of ['origin','referer']) if (typeof req.headers[key]==='string') headers[key]=req.headers[key] as string;
  }
  if(req.headers['x-forwarded-proto']==='https') headers['X-Forwarded-Proto']='https';
  const reply=await new Promise<IncomingMessage>((resolve,reject)=>{
    const call=(base.protocol==='https:'?https:http)(new URL(path,base),{method,headers,signal:AbortSignal.timeout(20000)},resolve);
    call.on('error',reject).end(payload);
  });
  let text='';for await (const chunk of reply) text+=chunk;
  let data: Record<string, unknown> = {};
  try { data=JSON.parse(text); } catch { data={error:'Сервис временно недоступен.'}; }
  return {status: reply.statusCode || 503, data};
}
export async function readPayload(req: NextApiRequest): Promise<Record<string,unknown>> {
  const parts: Buffer[]=[];let bytes=0;
  for await(const part of req) {
    const buf=Buffer.from(part);bytes+=buf.length;
    if(bytes>65536) throw new InputError('Форма слишком большая.',413);
    parts.push(buf);
  }
  const body=Buffer.concat(parts);
  const type=req.headers['content-type']||'';
  try {
    if(type.startsWith('application/json')) {
      const v=JSON.parse(body.toString());
      if(v && typeof v==='object'&&!Array.isArray(v)) return v;
    } else if(type.startsWith('multipart/form-data')||type.startsWith('application/x-www-form-urlencoded')) {
      const form=await new Response(body,{headers:{'Content-Type':type}}).formData();
      if([...form.values()].every(v=>typeof v==='string')) return Object.fromEntries(form);
    }
  } catch { /* Invalid envelopes are rejected below. */ }
  throw new InputError('Некорректная форма.');
}
export function apiError(res: NextApiResponse, error: unknown) {
  if(!(error instanceof InputError)) console.error('office request failed',error instanceof Error?error.name:'Error');
  res.status(error instanceof InputError?error.status:503).json({error:error instanceof InputError?error.message:'Сервис временно недоступен.'});
}
