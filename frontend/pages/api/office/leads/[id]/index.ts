import type {NextApiRequest, NextApiResponse} from 'next';
import {apiError} from '../../../../../server/http';
import {InputError} from '../../../../../server/db';
import {leadDetail, updateLead} from '../../../../../server/office-leads';
import {operator} from '../../../../../server/office-guard';

export const config = {api: {bodyParser: {sizeLimit: '16kb'}}};
export default async function lead(req: NextApiRequest, res: NextApiResponse) {
  try {
    const u = await operator(req, res, 'leads', ['GET', 'PATCH']);
    const id = String(req.query.id);
    const result = req.method === 'PATCH' ? await updateLead(id, req.body || {}, u.login) : await leadDetail(id);
    if (!result) throw new InputError('Заявка не найдена.', 404);
    res.json(result);
  } catch (e) { apiError(res, e); }
}
