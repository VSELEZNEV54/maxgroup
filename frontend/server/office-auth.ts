import { request as http } from 'node:http';
import { request as https } from 'node:https';
import type { IncomingMessage, ServerResponse } from 'node:http';
import type { GetServerSideProps, NextApiRequest, NextApiResponse } from 'next';

type LoginProps = { csrf: string; next: string; error: string };
type Access = { csrf: string; authenticated: boolean };
const messages: Record<string, string> = {
  credentials: 'Проверьте логин и пароль. Для входа нужен доступ к управлению сайтом.',
  expired: 'Обновите страницу и попробуйте войти ещё раз.',
  unavailable: 'Сервис входа временно недоступен. Попробуйте ещё раз.',
};

function adminDestination(value: unknown) {
  if (typeof value !== 'string' || !value.startsWith('/admin/') || /[\\\x00-\x1f]|%(?:2f|5c)/i.test(value.split('?')[0])) return '/admin/';
  const target = new URL(value, 'https://local.invalid');
  if (!target.pathname.startsWith('/admin/') || /^\/admin\/(login|logout)\/?$/.test(target.pathname)) return '/admin/';
  return target.pathname + target.search;
}

function privateResponse(res: ServerResponse) {
  res.setHeader('Cache-Control', 'private, no-store');
  res.setHeader('X-Robots-Tag', 'noindex, nofollow');
  res.setHeader('Referrer-Policy', 'same-origin');
}

async function accessRequest(req: IncomingMessage, res: ServerResponse, action: 'access'|'sign-in'|'sign-out', form?: URLSearchParams) {
  const origin = new URL(process.env.CMS_ORIGIN || 'http://web:8000');
  const headers: Record<string, string> = { Host: req.headers.host || origin.host, Cookie: req.headers.cookie || '' };
  if (req.headers['x-forwarded-proto'] === 'https') headers['X-Forwarded-Proto'] = 'https';
  if (form) {
    headers['Content-Type'] = 'application/x-www-form-urlencoded';
    for (const name of ['origin', 'referer']) {
      if (typeof req.headers[name] === 'string') headers[name] = req.headers[name] as string;
    }
  }
  const upstream = await new Promise<IncomingMessage>((resolve, reject) => {
    const transport = origin.protocol === 'https:' ? https : http;
    const request = transport(new URL('/_util/office/' + action + '/', origin),
      { method: form ? 'POST' : 'GET', headers, signal: AbortSignal.timeout(8000) }, resolve);
    request.on('error', reject).end(form?.toString());
  });
  if (upstream.headers['set-cookie']) res.setHeader('Set-Cookie', upstream.headers['set-cookie']);
  const status = upstream.statusCode || 503;
  if (action !== 'access' || status !== 200) {
    upstream.resume();
    return { status, context: null };
  }
  let data = '';
  for await (const part of upstream) data += part;
  return { status, context: JSON.parse(data) as Access };
}

async function accessContext(req: IncomingMessage, res: ServerResponse) {
  const { context } = await accessRequest(req, res, 'access');
  if (!context || typeof context.csrf !== 'string') throw new Error('Office session unavailable');
  return context;
}

export async function officeCsrf(req: IncomingMessage, res: ServerResponse) {
  return (await accessContext(req, res)).csrf;
}

export const loginScreen: GetServerSideProps<LoginProps> = async ({ req, res, query }) => {
  privateResponse(res);
  const next = adminDestination(query.next);
  try {
    const access = await accessContext(req, res);
    if (access.authenticated && !query.error) return { redirect: { destination: next, statusCode: 302 } };
    const error = typeof query.error === 'string' && Object.hasOwn(messages, query.error) ? messages[query.error] : '';
    return { props: { csrf: access.csrf, next, error } };
  } catch {
    res.statusCode = 503;
    return { props: { csrf: '', next, error: messages.unavailable } };
  }
};

export async function submitAccess(req: NextApiRequest, res: NextApiResponse, action: 'sign-in'|'sign-out') {
  privateResponse(res);
  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST');
    return res.status(405).end();
  }
  const next = adminDestination(req.body?.next);
  const form = new URLSearchParams();
  for (const field of action === 'sign-in' ? ['csrfmiddlewaretoken', 'username', 'password', 'remember'] : ['csrfmiddlewaretoken']) {
    if (typeof req.body?.[field] === 'string') form.set(field, req.body[field]);
  }
  let error = 'unavailable';
  try {
    const { status } = await accessRequest(req, res, action, form);
    if (status === 200) return res.redirect(303, action === 'sign-in' ? next : '/admin/login/');
    if (status === 401) error = 'credentials';
    else if (status === 403) error = 'expired';
  } catch { /* No credentials or upstream response bodies are written to logs. */ }
  return res.redirect(303, '/admin/login/?' + new URLSearchParams({ error, next }));
}
