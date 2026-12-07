import {createRequire} from 'node:module';
import {gunzipSync} from 'node:zlib';
import type {PoolClient} from 'pg';

type Line={key:string;name:string;rub:number;note?:string;bullets?:string[]};
type Rules=Record<string,any>;
type Calculate = (input: Rules, rules: Rules) => Rules;
type QuoteLine = Omit<Line, 'rub'> & { rub: number | null };

const requireCore=createRequire(process.cwd()+'/package.json');
function engine(){return requireCore(process.env.OFFICE_CALCULATOR_PATH||process.cwd()+'/core/calc-core.cjs');}
function rule(r:Rules,key:string){return key.split('.').reduce((o,k)=>o?.[k],r);}
function put(r:Rules,key:string,value:unknown){const p=key.split('.');const tail=p.pop()!;p.reduce((o,k)=>o[k],r)[tail]=value;}

const currencies: Record<string, string> = { japan: 'JPY', korea: 'KRW', china: 'CNY' };
const foreignNames: Record<string, string> = { japan: 'Расходы по Японии', korea: 'Расходы в Корее и фрахт до Владивостока', china: 'Расходы в Китае и доставка до границы' };
const dayInVladivostok = () => new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Vladivostok' }).format(new Date());
const positive = (value: unknown) => typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : 0;
const validRub = (amount: number) => Number.isSafeInteger(amount) && amount >= 0 ? amount : null;

let lastRates: { date: string; rates: Record<string, number> } | undefined;
let nextRatesCheck = 0;
async function exchangeRates() {
  if (Date.now() < nextRatesCheck) return lastRates;
  nextRatesCheck = Date.now() + 300_000;
  try {
    const reply = await fetch('https://www.cbr.ru/scripts/XML_daily.asp', { signal: AbortSignal.timeout(4000) });
    if (!reply.ok) return lastRates;
    const document = new TextDecoder('windows-1251').decode(await reply.arrayBuffer());
    const date = document.match(/<ValCurs\b[^>]*\bDate="(\d{2})\.(\d{2})\.(\d{4})"/)?.slice(1).reverse().join('-');
    const rates = Object.fromEntries([...document.matchAll(/<Valute\b[^>]*>([\s\S]*?)<\/Valute>/g)].map(([, row]) => {
      const code = row.match(/<CharCode>([^<]+)<\/CharCode>/)?.[1] || '';
      const nominal = Number(row.match(/<Nominal>([^<]+)<\/Nominal>/)?.[1]);
      const value = Number(row.match(/<Value>([^<]+)<\/Value>/)?.[1].replace(',', '.'));
      return [code, value / nominal];
    }));
    const codes = ['JPY', 'KRW', 'CNY', 'USD', 'EUR'];
    if (date && codes.every(code => positive(rates[code]))) {
      lastRates = { date, rates: Object.fromEntries(codes.map(code => [code, rates[code]])) };
      nextRatesCheck = Date.now() + 3_600_000;
    }
  } catch {
    // Keep using the last successful rate sheet, or the dated rates in the release.
  }
  return lastRates;
}

function existingInputs(a:Rules,country:string){
  if(a.calculator && typeof a.calculator==='object')return {...a.calculator,country};
  if(!a.priceInCountry?.amount||!a.year||!a.engine)return null;
  const fuel=a.isElectric?'ev':a.isSeriesHybrid||a.isHybrid&&a.isEvTariff?'series':a.isHybrid?'parallel':'ice';
  return {country,price:a.priceInCountry.amount,year:a.year,month:a.month||0,cc:a.engine.volumeCc||0,
    [fuel==='ev'||fuel==='series'?'ehp':'hp']:a.engine.powerHp||0,fuel};
}

export function calculateVehicleQuote(a: Rules, country: string, rules: Rules, calculate: Calculate, date = dayInVladivostok()) {
  const raw = a.calculator || {};
  const purchase = a.priceInCountry || {};
  const price = positive(raw.price ?? purchase.amount);
  const currency = raw.currency ?? purchase.currency ?? currencies[country];
  if (!currencies[country] || !price || ![currencies[country], 'RUB'].includes(currency)) return null;

  const basis = purchase.basis ?? raw.basis ?? 'vehicle';
  const fob = country === 'japan' && basis === 'fob';
  const basisKnown = basis === 'vehicle' || fob;
  const inferred = a.isElectric ? 'ev' : a.isSeriesHybrid || a.isHybrid && a.isEvTariff ? 'series'
    : a.isHybrid ? 'parallel' : /бензин|дизель|gasoline|diesel|lpg/i.test(a.engine?.type || '') ? 'ice' : null;
  const fuel = ['ice', 'mild', 'parallel', 'series', 'ev'].includes(raw.fuel) ? raw.fuel : inferred;
  const input = {
    country, price, currency, date, fuel: fuel || (raw.hybrid ? 'parallel' : 'ice'),
    year: positive(raw.year ?? a.year), month: positive(raw.month),
    cc: positive(raw.cc ?? a.engine?.volumeCc), hp: positive(raw.hp ?? a.engine?.powerHp), e30: positive(raw.e30),
  };
  let calc = calculate(input, rules);
  const japan = country === 'japan';
  const freightJpy = positive(rules.costs.japan.freightJpy);
  const standardFreight = fob ? freightJpy : Math.min(freightJpy, rules.costs.japan.fixed);
  if (fob || japan && !calc.sanctioned && standardFreight) {
    calc = calculate({
      ...input,
      abroadFixed: fob ? 0 : rules.costs.japan.fixed - standardFreight,
      freightUsd: calc.sanctioned ? rules.costs.japan.sanFreightUsd : standardFreight * rules.rates.JPY / rules.rates.USD,
    }, rules);
  }
  const motorOnly = fuel === 'ev' || fuel === 'series';
  const vehicleAgeKnown = !calc.missing.includes('year');
  const customsKnown = basisKnown && vehicleAgeKnown && fuel && (motorOnly ? input.e30 : input.cc);
  const utilKnown = customsKnown && (motorOnly || input.hp && (fuel !== 'parallel' || input.e30));
  const dateLabel = String(rules.date).split('-').reverse().join('.');
  const amount = new Intl.NumberFormat('ru-RU', { maximumFractionDigits: 2 }).format(price);
  const lines: QuoteLine[] = [
    { key: 'listing', name: fob ? 'Цена объявления FOB' : 'Цена покупки автомобиля', rub: validRub(calc.carRub),
      note: `${amount} ${currency}${currency === 'RUB' ? '' : ` по курсу ЦБ на ${dateLabel}`}` },
    { key: country + '_local', name: foreignNames[country], rub: basisKnown ? validRub(calc.abroad.fixedRub + calc.abroad.extraRub) : null,
      note: fob ? 'Включены в цену FOB до порта отправления' : undefined },
  ];
  if (japan) {
    lines.push({ key: 'freight', name: 'Фрахт до Владивостока', rub: basisKnown && calc.abroad.freightRub > 0 ? validRub(calc.abroad.freightRub) : null,
      note: 'Ориентир по маршруту доставки' });
  }
  lines.push(
    { key: 'russia_processing', name: country === 'china' ? 'Оформление в России' : 'Оформление во Владивостоке', rub: validRub(calc.vladivostokRub) },
    { key: 'local_logistics', name: 'Локальная логистика', rub: validRub(calc.logisticsRub) },
    { key: 'service_fee', name: 'Комиссия Макс Групп', rub: validRub(calc.commissionRub),
      note: calc.warnings.find((warning: { code: string }) => warning.code === 'commission-estimate')?.text },
    { key: 'customs_payments', name: 'Таможенные платежи', rub: customsKnown ? validRub(calc.customsTotalRub - calc.util.rub) : null,
      note: customsKnown ? `Тариф: ${calc.age.name}${calc.age.ambiguous ? '. Месяц выпуска уточняется' : ''}` : undefined },
    { key: 'recycling_fee', name: 'Утилизационный сбор', rub: utilKnown ? validRub(calc.util.rub) : null,
      note: utilKnown ? `${rules.util.base.toLocaleString('ru-RU')} ₽ × ${calc.util.coef.toLocaleString('ru-RU')}` : undefined },
  );
  const partial = lines.some(line => line.rub === null);
  const total = lines.reduce((sum, line) => sum + (line.rub ?? 0), 0);
  if (!validRub(total)) return null;
  return {
    price: total,
    lines: {
      lines, partial, ratesDate: rules.date,
      passing: vehicleAgeKnown && calc.age.cat === '3to5' && !calc.age.ambiguous,
      lowFee: Boolean(utilKnown && calc.util.pref),
    },
  };
}

export function quote(a:Rules,rawPrice:number|null,country:string,effective:Rules,keys:string[],calculate:Calculate){
  if(rawPrice==null || !Array.isArray(a.priceBreakdown)||!keys.length)return null;
  const lines:Line[]=a.priceBreakdown;
  const input=existingInputs(a,country);
  const calc=input?calculate(input,effective):null;
  const changed=(prefix:string)=>keys.some(k=>k===prefix||k.startsWith(prefix+'.'));
  let delta=0,applied=false;
  const details=lines.map(line=>{
    if(!Number.isSafeInteger(line.rub)||line.rub<0)return line;
    let price:number|undefined;
    if(line.key==='service_fee'&&(changed('costs.commission')||changed('costs.commissionStep'))){
      const rub=lines.find(x=>x.key==='listing')?.rub;
      if(rub!=null&&rub>0)price=engine().commissionForPurchase(rub,effective);
    }
    if(line.key==='russia_processing'&&changed('costs.vladivostok'))price=effective.costs.vladivostok;
    if(line.key==='local_logistics'&&changed('costs.logistics'))price=effective.costs.logistics;
    if(calc?.ok) {
      if(line.key===country+'_local'&&changed('costs.'+country))
        price=lines.some(x=>x.key==='freight') ? calc.abroad.fixedRub + calc.abroad.extraRub : calc.abroad.rub;
      if(line.key==='customs_payments'&&(changed('fee')||changed('ets')||changed('stp')||changed('costs.'+country)))
        price=calc.duty.rub+(calc.excise?.rub||0)+(calc.vat?.rub||0)+calc.fee.rub;
      if(line.key==='recycling_fee'&&changed('util')&&!a.powerDoubt)price=calc.util.rub;
    }
    if(price===undefined||!Number.isFinite(price))return line;
    price=Math.round(price);delta+=price-line.rub;applied=true;
    return {...line,rub:price,note:'По тарифам Макс Групп',bullets:[]};
  });
  return applied?{price:rawPrice+delta,lines:details}:null;
}
export async function applyPrices(c:PoolClient,source?:string) {
  const {rows:[v]}=await c.query(`SELECT v.changes,b.html baseline,l.html selected,r.current_id FROM office.resource r JOIN office.revision v ON v.id=r.current_id
    JOIN office.layout l ON l.hash=v.layout JOIN office.layout b ON b.hash=r.latest_source WHERE r.path='@tariffs' FOR SHARE OF r`);
  if(!v?.baseline||!v?.selected)return;
  const base:Rules=JSON.parse(gunzipSync(v.baseline).toString()), effective:Rules=JSON.parse(gunzipSync(v.selected).toString());
  for(const [k,value] of Object.entries(v.changes))put(effective,k,value);
  const {rows:[layout]}=await c.query('SELECT fields FROM office.layout WHERE hash=(SELECT latest_source FROM office.resource WHERE path=$1)',['@tariffs']);
  const keys=Object.keys(layout.fields).filter(k=>JSON.stringify(rule(base,k))!==JSON.stringify(rule(effective,k)));
  const hasNewQuotes = await c.query(`SELECT 1 FROM catalog_carlot WHERE source_present AND source<>'snapshot'
    AND ($1::text IS NULL OR source=$1) AND (attributes ? 'calculator' OR attributes ? 'priceInCountry') LIMIT 1`, [source || null]);
  const rates = hasNewQuotes.rowCount ? await exchangeRates() : undefined;
  const liveRules = rates && rates.date >= effective.date ? { ...effective, ...rates } : effective;
  const calculate = engine().calc as Calculate;
  let after='0';
  for(;;){
    const batch=await c.query(`SELECT id,price,attributes,country,source FROM catalog_carlot WHERE id>$1 AND source_present AND
      ($2::text IS NULL OR source=$2) AND (attributes ? 'priceBreakdown' OR attributes ? 'calculator' OR attributes ? 'priceInCountry'
      OR rule_price IS NOT NULL) ORDER BY id LIMIT 250 FOR UPDATE`,[after,source||null]);
    if(!batch.rowCount)break;
    const values=batch.rows.map(l=>{const q=(l.source !== 'snapshot' && calculateVehicleQuote(l.attributes,l.country,liveRules,calculate)) ||
        quote(l.attributes,l.price==null?null:Number(l.price),l.country,effective,keys,calculate);
      return {id:l.id,price:q?.price??null,lines:q?.lines??null};});
    await c.query(`UPDATE catalog_carlot l SET rule_price=q.price,rule_breakdown=q.lines FROM jsonb_to_recordset($1) q(id bigint,price bigint,lines jsonb)
      WHERE l.id=q.id AND (l.rule_price,l.rule_breakdown) IS DISTINCT FROM (q.price,q.lines)`,[JSON.stringify(values)]);
    after=batch.rows[batch.rows.length-1].id;
  }
}
