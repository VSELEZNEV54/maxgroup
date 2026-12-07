import type { NextApiRequest, NextApiResponse } from 'next';
import { submitAccess } from '../../../server/office-auth';

export const config = { api: { bodyParser: { sizeLimit: '16kb' } } };
export default function signIn(req: NextApiRequest, res: NextApiResponse) {
  return submitAccess(req, res, 'sign-in');
}
