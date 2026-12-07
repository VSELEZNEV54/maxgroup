import pg from 'pg';
import type { PoolClient } from 'pg';

export const pool = new pg.Pool({max: 8, connectionTimeoutMillis: 5000, idleTimeoutMillis: 30000});
export async function transaction<T>(action: (c: PoolClient) => Promise<T>): Promise<T> {
  const c = await pool.connect();
  try {
    await c.query('BEGIN');
    const result = await action(c);
    await c.query('COMMIT');
    return result;
  } catch (error) {
    await c.query('ROLLBACK');
    throw error;
  } finally { c.release(); }
}

export class InputError extends Error {
  status: number;
  constructor(message: string, status = 400) { super(message); this.status = status; }
}
export function field(v: unknown, max: number, label: string, required = false): string {
  if (v == null && !required) return '';
  if (typeof v !== 'string' || v.length > max || (required && !v.trim())) throw new InputError('Проверьте поле «' + label + '».');
  return v.trim();
}
export function localPath(value: unknown): string {
  const path = field(value, 512, 'Страница', true);
  if (!/^\/(?!\/)/.test(path) || /[\\\r\n]/.test(path)) throw new InputError('Некорректный адрес страницы.');
  return new URL(path, 'https://local.invalid').pathname;
}
