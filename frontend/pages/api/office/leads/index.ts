import type {NextApiRequest, NextApiResponse} from 'next';
import {apiError} from '../../../../server/http';
import {leadList} from '../../../../server/office-leads';
import {operator} from '../../../../server/office-guard';

export default async function list(req: NextApiRequest, res: NextApiResponse) {
  try {
    await operator(req, res, 'leads', ['GET']);
    res.json(await leadList(req.query, req.query.board === '1'));
  } catch (e) { apiError(res, e); }
}
