import type { NextApiRequest, NextApiResponse } from 'next';
import { submitAccess } from '../../../server/office-auth';

export const config = { api: { bodyParser: { sizeLimit: '16kb' } } };
export default function signOut(req: NextApiRequest, res: NextApiResponse) {
  return submitAccess(req, res, 'sign-out');
}
