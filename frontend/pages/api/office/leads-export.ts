import type {NextApiRequest, NextApiResponse} from 'next';
import {apiError} from '../../../server/http';
import {leadsCsv} from '../../../server/office-leads';
import {operator} from '../../../server/office-guard';

export default async function exportLeads(req: NextApiRequest, res: NextApiResponse) {
  try {
    await operator(req, res, 'leads', ['GET']);
    const day = new Date().toLocaleDateString('sv-SE', {timeZone: 'Asia/Vladivostok'});
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="maxgroup-leads-${day}.csv"`);
    res.send(await leadsCsv(req.query));
  } catch (e) { apiError(res, e); }
}
