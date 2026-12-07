import type { NextApiRequest, NextApiResponse } from 'next';
import { intake } from '../../../server/intake';
export const config = {api: {bodyParser: false}};
export default function handler(req: NextApiRequest,res: NextApiResponse) {return intake(req,res,true);}
