import {command,users} from '../../src/erp-store.mjs';
import {costInputs,calculateCost} from '../../src/domain/production.mjs';
// G-GAP-60 (F-VAR-N01): a variance analysis reads confirmed cost versions and each work order's recipe snapshot.
// costedOrder books one work order the way the production chain leaves it — material lots used in the period, finished
// output, a processing-cost source (a zero amount is a declared zero) — and confirms a cost version computed by the real
// costInputs/calculateCost, so the version is current for costObjectStatus.
export function costedOrder(s,{order,product='生物多糖A',period='2026-09',date=period+'-20',baseline=100,recipe=[{item:'葡萄糖',qty:100}],uses=[{item:'葡萄糖',qty:100,amount:100000}],completed=100,wip=0,expense=0,org=s.organization,confirm=true,outputBatch=false}){
  s.docs[order]={id:order,code:'PLAN',org,date,status:'已完成',approval:'已批准',execution:'已执行',maker:'u1',owner:'陈敏',version:1,fields:{产品:product,计划数量:baseline},lines:[],attachments:[],events:[],sourceLines:[]};
  const lots=uses.map((u,i)=>({id:order+'-ML'+(i+1),source:order+'-ISS',line:'L'+(i+1),batch:u.batch||'RM20260901',item:u.item,qty:u.qty,used:u.qty,returned:0,amount:u.amount,initialAmount:u.amount,returnedValue:0,usedValue:u.amount,period:u.period||period,date,uses:[{source:order+'-EXEC',qty:u.qty,amount:u.amount,period:u.period||period,date}],returns:[],adjustments:[]}));
  const qty=lots.reduce((n,l)=>n+l.qty,0),value=lots.reduce((n,l)=>n+l.amount,0);
  s.workOrders[order]={route:'复配加工',recipe:{source:'REC-'+order,version:'V1',fields:{产品:product,...baseline===null?{}:{基准产量:baseline}},lines:recipe.map(l=>({unit:'kg',phase:'投料',loss:1,...l}))},approvedMaterials:[],issued:qty,used:qty,output:completed,material:value,expense:0,returned:0,materialLots:lots};
  if(completed&&outputBatch)s.batches.push({id:'FG-'+order,item:product,qty:completed,unit:'kg',location:'成品库 C-02',org,quality:'已放行',freeze:0,cost:0});
  if(completed)s.docs[order+'-FIN']={id:order+'-FIN',code:'FIN',org,date,status:'已完成',maker:'u1',version:1,fields:{工单:order},lines:[{id:'L1',item:product,batch:'FG-'+order,qty:completed,unit:'kg'}],attachments:[],events:[],sourceLines:[]};
  s.costs.push({id:order+'-EXP',source:order+'-ALLOC',order,period,type:'费用分配',amount:expense,org,...expense===0?{zeroDeclared:true,basis:'测试声明：本期无加工费用'}:{}});
  if(confirm){
    const input=costInputs(s,order,period,{wip}),fingerprint=JSON.stringify(input);
    (s.costRuns||=[]).push({id:'COST-'+order,source:order+'-WIP',order,period,org,version:(s.costRuns||[]).filter(r=>r.order===order).length+1,status:'已确认',parameters:{wip},fingerprint,result:calculateCost(input),review:{reviewer:'u2',fingerprint}});
  }
  return s;
}
// Tests written for the earlier hand-typed analysis keep their figures: one costed order whose confirmed material cost
// is the draft's 实际成本, valued by an entered standard price at the draft's 标准成本 (no processing cost, standard 0).
export function withVarianceScope(s,modules,id){
  const d=s.docs[id];if(d?.code!=='VAR'||d.analysisScope||!['草稿','已退回'].includes(d.status))return s;
  const next=structuredClone(s),actual=Math.round(Number(d.fields['实际成本'])*100),standard=Number(d.fields['标准成本']),order='PLAN-VAR-'+id;
  costedOrder(next,{order,period:d.fields['期间'],uses:[{item:'葡萄糖',qty:100,amount:actual}]});
  return command(next,modules,id,'buildVarianceScope',users.find(u=>u.id===d.maker),{products:['生物多糖A'],prices:{葡萄糖:standard/100},processingRate:0});
}
