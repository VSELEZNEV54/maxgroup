import type {NextApiRequest, NextApiResponse} from 'next';
import {apiError} from '../../../../../server/http';
import {retryDelivery} from '../../../../../server/office-leads';
import {operator} from '../../../../../server/office-guard';

export const config = {api: {bodyParser: {sizeLimit: '4kb'}}};
export default async function retry(req: NextApiRequest, res: NextApiResponse) {
  try {
    const u = await operator(req, res, 'leads', ['POST']);
    res.json(await retryDelivery(String(req.query.id), String(req.body?.crm || ''), u.login));
  } catch (e) { apiError(res, e); }
}
