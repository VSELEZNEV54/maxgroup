import type {NextApiRequest, NextApiResponse} from 'next';
import {apiError, cms} from '../../../../server/http';
import {InputError} from '../../../../server/db';
import {operator} from '../../../../server/office-guard';
import {discardDraft, publishAll, publishDraft, saveDraft, storeImage, uploadLimit} from '../../../../server/office-pages';

export const config = {api: {bodyParser: false}};

async function read(req: NextApiRequest, limit: number) {
  const parts: Buffer[] = [];
  let size = 0;
  for await (const part of req) {
    size += part.length;
    if (size > limit) throw new InputError('Файл больше 4 МБ. Уменьшите его и загрузите снова.', 413);
    parts.push(Buffer.from(part));
  }
  return Buffer.concat(parts);
}
async function json(req: NextApiRequest): Promise<Record<string, unknown>> {
  const body = await read(req, 256 * 1024);
  try {
    const value = JSON.parse(body.toString() || '{}');
    if (value && typeof value === 'object' && !Array.isArray(value)) return value;
  } catch { /* rejected below */ }
  throw new InputError('Некорректный запрос.');
}

/** Page editor operations: draft, publish, discard, photo upload and search settings. */
export default async function pages(req: NextApiRequest, res: NextApiResponse) {
  try {
    const action = String(req.query.action);
    if (action === 'seo') {
      await operator(req, res, 'edit', ['GET', 'POST']);
      const path = typeof req.query.path === 'string' ? req.query.path : '';
      const reply = await cms(req, '/_util/office/page-seo/?path=' + encodeURIComponent(path), req.method, req.method === 'POST' ? await json(req) : undefined);
      return res.status(reply.status).json(reply.data);
    }
    const u = await operator(req, res, 'edit', ['POST']);
    if (action === 'upload') return res.json(await storeImage(await read(req, uploadLimit)));
    const body = await json(req);
    if (action === 'draft') return res.json(await saveDraft(body, u.login));
    if (action === 'publish') return res.json(body.all === true ? await publishAll(u.login) : await publishDraft(body, u.login));
    if (action === 'discard') return res.json(await discardDraft(body));
    throw new InputError('Действие не найдено.', 404);
  } catch (e) { apiError(res, e); }
}
