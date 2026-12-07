import {createRequire} from 'node:module';
import type {ContentBlock,PageContent} from '../lib/content';

interface Calculator {state:Record<string,unknown>;mini:boolean;links:Record<string,unknown>}
interface Calculation{rules:Record<string,unknown>;widgets:Calculator[]}
const requireSource=createRequire(process.cwd()+'/package.json');
// Only release-owned code is loaded, never JavaScript stored in an editable field.
export function fillCalculator(content:PageContent & {calculation?:Calculation}){
  const data=content.calculation;if(!data)return;
  const core=requireSource(process.env.OFFICE_CALCULATOR_PATH||process.cwd()+'/core/calc-core.cjs');
  requireSource(process.env.OFFICE_CALCULATOR_VIEW||process.cwd()+'/core/calc-view.cjs');
  const view=core.view;
  const results=data.widgets.map(({state,links,mini})=>{
    const r=core.calc(state,data.rules),mode=r.delivery.city?'city':'vl';
    const outputs:Record<string,string>={
      total:(mini&&r.ok?'≈ ':'')+view.total(r,mode),caption:view.caption(r,mode),legend:view.legend(r,mode),breakdown:view.breakdown(r,mode),
      status:view.status(r),insights:view.insights(r,links),note:r.ok?r.age.name+(r.age.cat==='3to5'?', проходной':'')+' · '+(r.util.pref?'льготный утильсбор ':'утильсбор ')+core.fmt.rub(r.util.rub):view.need(r),
    };
    for(const group of ['age','engine','price'])outputs['warn-'+group]=view.warnings(r,group);
    return outputs;
  });
  function fill(block:ContentBlock){
    if(block.type==='markup'&&block.html.includes('@@MG_CALC_'))
      block.html=block.html.replace(/@@MG_CALC_(\d+)_([a-z-]+)@@/g,(all,id,name)=>results[Number(id)]?.[name]??all);
    if(block.type==='group'||block.type==='main')block.blocks.forEach(fill);
  }
  content.body.forEach(fill);delete content.calculation;
}
