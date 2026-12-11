import type {NextApiRequest, NextApiResponse} from 'next';
import {InputError} from './db.ts';
import {session, type Operator} from './http.ts';

/** Every panel API answer is private. Changing requests also pass Django's CSRF check. */
export async function operator(req: NextApiRequest, res: NextApiResponse, right: 'leads' | 'catalog' | 'edit', methods: string[]): Promise<Operator> {
  res.setHeader('Cache-Control', 'private, no-store');
  res.setHeader('X-Robots-Tag', 'noindex, nofollow, noarchive');
  res.setHeader('Referrer-Policy', 'same-origin');
  if (!methods.includes(req.method || '')) {
    res.setHeader('Allow', methods.join(', '));
    throw new InputError('Метод не поддерживается.', 405);
  }
  const changing = !['GET', 'HEAD'].includes(req.method || '');
  const u = await session(req, changing ? String(req.headers['x-csrftoken'] || '') : undefined);
  if (!u.login) throw new InputError('Войдите в панель заново.', 401);
  if (!u[right]) throw new InputError('Недостаточно прав.', 403);
  return u;
}
