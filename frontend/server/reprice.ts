import {pool,transaction} from './db.ts';
import {applyPrices} from './pricing.ts';
try{await transaction(c=>applyPrices(c));}finally{await pool.end();}
