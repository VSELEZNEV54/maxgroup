import {useState} from 'react';
import type {Dashboard} from '../server/dashboard';
import styles from './Office.module.css';

const markets: Record<string,string> = {japan:'Япония', korea:'Корея', china:'Китай'};
const providers: Record<string,string> = {snapshot:'Снимок каталога', 'model-offers':'Предложения моделей', manual:'Вручную'};
export const marketName = (value:string) => markets[value] || value;
export const providerName = (value:string) => providers[value] || value;

type Choice = {value:string; label:string};
function choices(items:string[], label:(s:string)=>string = s=>s):Choice[] {
  return items.map(value=>({value, label:label(value)}));
}
function Select({label,name,value,options}:{label:string;name:string;value:string;options:Choice[]}) {
  return <label>{label}<select name={name} defaultValue={value}><option value="">Все</option>
    {options.map(option=><option key={option.value} value={option.value}>{option.label}</option>)}
  </select></label>;
}
function Range({label,code,min,max,date=false}:{label:string;code:string;min:string;max:string;date?:boolean}) {
  const low=date?undefined:code==='year'?1000:0;
  const high=code==='year'?9999:undefined;
  return <fieldset className={styles.range} data-range><legend>{label}</legend>
    <label>С<input type={date?'date':'number'} name={date?'dateFrom':code+'-min'} defaultValue={min}
      aria-label={label+' с'} min={low} max={high} inputMode={date?undefined:'numeric'}/></label>
    <label>По<input type={date?'date':'number'} name={date?'dateTo':code+'-max'} defaultValue={max}
      aria-label={label+' по'} min={low} max={high} inputMode={date?undefined:'numeric'}/></label>
  </fieldset>;
}
function validateRanges(event:React.FormEvent<HTMLFormElement>) {
  for(const group of event.currentTarget.querySelectorAll('fieldset[data-range]')) {
    const [from,to]=group.querySelectorAll('input');
    if(from.valueAsNumber>to.valueAsNumber){
      event.preventDefault();
      const extra=group.closest('details');
      if(extra)extra.open=true;
      to.setCustomValidity('Конец диапазона должен быть не меньше начала.');
      to.reportValidity();
      to.setCustomValidity('');
      return;
    }
  }
}

function CatalogFilters({data}:{data:Dashboard}) {
  const f=data.catalogFilters, o=data.catalogOptions;
  const [brand,setBrand]=useState(f.brand), [model,setModel]=useState(f.model);
  const modelOptions=o.models.filter(m=>!brand||m.brand===brand);
  const models=new Map(modelOptions.map(m=>[m.value,m.label]));
  const advancedActive=Boolean(f.body||f.fuel||f.drive||f.source||f['mileage-min']||f['mileage-max']||f['price-min']||f['price-max']);
  return <>
    <div className={styles.filterGrid}>
      <Select name="country" label="Страна" value={f.country} options={choices(o.countries,marketName)}/>
      <label>Марка<select name="brand" value={brand} onChange={e=>{
        const selected=e.target.value;
        setBrand(selected);
        if(selected&&!o.models.some(m=>m.value===model&&m.brand===selected))setModel('');
      }}><option value="">Все</option>{o.brands.map(b=><option key={b.value} value={b.value}>{b.label}</option>)}</select></label>
      <label>Модель<select name="model" value={model} onChange={e=>setModel(e.target.value)}><option value="">Все</option>
        {[...models].map(([value,label])=><option key={value} value={value}>{label}</option>)}
      </select></label>
      <Select name="status" label="Статус" value={f.status} options={[
        {value:'active',label:'В каталоге'},{value:'archived',label:'Снят с продажи'},{value:'hidden',label:'Скрыт редактором'}]}/>
    </div>
    <div className={styles.yearRange}><Range label="Год выпуска" code="year" min={f['year-min']} max={f['year-max']}/></div>
    <details className={styles.advanced} open={advancedActive||undefined}>
      <summary>Дополнительные фильтры</summary>
      <div className={styles.filterGrid}>
        <Select name="source" label="Источник" value={f.source} options={choices(o.sources,providerName)}/>
        <Select name="body" label="Кузов" value={f.body} options={choices(o.bodies)}/>
        <Select name="fuel" label="Топливо" value={f.fuel} options={choices(o.fuels)}/>
        <Select name="drive" label="Привод" value={f.drive} options={choices(o.drives)}/>
      </div>
      <div className={styles.rangeGrid}>
        <Range label="Стоимость, ₽" code="price" min={f['price-min']} max={f['price-max']}/>
        <Range label="Пробег, км" code="mileage" min={f['mileage-min']} max={f['mileage-max']}/>
      </div>
    </details>
  </>;
}
export function OfficeFilters({data,active}:{data:Dashboard;active:boolean}) {
  const customers=data.tab==='customers';
  return <form method="get" action="/admin/" onSubmit={validateRanges} role="search" aria-label={customers?'Поиск клиентов':'Поиск автомобилей'} className={styles.filters}>
    <input type="hidden" name="tab" value={data.tab}/>
    <label className={styles.query}>{customers?'Поиск клиента':'Поиск автомобиля'}<input name="search" type="search" defaultValue={data.search}
      placeholder={customers?'Имя, контакт или тег формы':'Название или номер автомобиля'}/></label>
    {customers?<Range label="Дата обращения (Владивосток)" code="date" min={data.dateFrom} max={data.dateTo} date/>:<CatalogFilters data={data}/>}
    <div className={styles.filterActions}><button type="submit" className="primary">Применить</button>
      {active&&<a href={'?tab='+data.tab}>Сбросить фильтры</a>}</div>
  </form>;
}
