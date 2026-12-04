// WP-FIX F6: a budget-bound purchase run through the real commands — request → order → receipt → inspection → release →
// settlement → supplier invoice. Each step is a separate function so tests can stop, change or replay any stage.
import {seed,users,command,save} from '../../src/erp-store.mjs';
import {budgetAction,budgetBalance} from '../../src/domain/budget.mjs';
import {withReceiptEvidence} from './receipt-fixture.mjs';
import {withInspectionEvidence} from './inspection-fixture.mjs';
import {withCommercialConfigurationPreview} from './commercial-configuration-fixture.mjs';
import {prepareExistingMaterialCompliance,selectFixtureCompliance} from './compliance-fixture.mjs';

const [maker,reviewer,executor,finance]=users;
export const request='PR-202609-0001';
export const budgetUsers={maker,reviewer,executor,finance:users.find(u=>u.role==='记账员')};
export function approveAll(s,modules,id){for(let n=0;s.docs[id].status==='待审核'&&n<6;n++){const plan=s.docs[id].approvalPlan;s=command(s,modules,id,'approve',users.find(u=>u.id===plan.steps[plan.index]),{reason:'通过'});}return s;}
// Budget P-F6 (default 10000 yuan) bound to PR-202609-0001 (100 kg × 20 yuan unless lines are given).
export function budgetRequest(modules,{amount=10000,lines,project='P-F6',state}={}){
  let s=state||seed(modules);const src=s.docs[request];
  const prep=prepareExistingMaterialCompliance(s,{item:src.lines[0].item,activity:'采购',date:src.date,use:src.fields['用途'],market:src.fields['适用市场'],code:'TEST-F6-BUDGET',validTo:'2026-12-31',checks:[{id:'CHECK1',stage:'购前',name:'购前备案',evidence:'TEST 回执',pass:true}]});
  s=selectFixtureCompliance(prep.s,request,{documents:[prep.id],use:src.fields['用途'],market:src.fields['适用市场']});
  if(lines)s=save(s,modules,request,{lines:lines(s.docs[request].lines)},maker);
  s=budgetAction(s,'createVersion',{project,name:'F6 批准预算 V1',effective:'2026-09-01',lines:[{id:'MAT',category:'材料及设备',amount}],requestId:'F6-CREATE-'+project},maker);
  const version=s.budgetVersions.at(-1);s=budgetAction(s,'approveVersion',{id:version.id,expectedSequence:version.sequence},reviewer);
  s=budgetAction(s,'bindDocument',{document:request,budgetVersion:version.id,line:'MAT',project,requestId:'F6-BIND-'+project},maker);
  s=approveAll(command(s,modules,request,'submit',maker),modules,request);
  return {s,version:version.id,compliance:prep.id};
}
export const balance=(s,version)=>budgetBalance(s,version,'MAT');
export function convert(s,modules,qty,requestId='F6-PR-'+qty){
  s=command(s,modules,request,'execute',executor,{requestId,quantities:{L1:qty}});
  return {s,po:s.docs[request].transferRequests[requestId].child};
}
export function approveOrder(s,modules,po,compliance,{edit}={}){
  if(edit)s=save(s,modules,po,{lines:edit(s.docs[po].lines),...(edit.fields?{fields:edit.fields}:{})},maker);
  s=selectFixtureCompliance(s,po,{documents:[compliance],use:s.docs[po].fields['用途'],market:s.docs[po].fields['适用市场']});
  s=withCommercialConfigurationPreview(s,modules,po,maker);
  return approveAll(command(withReceiptEvidence(s,modules,po),modules,po,'submit',maker),modules,po);
}
export function confirmOrder(s,modules,po,quantities){
  const d=s.docs[po];s=command(s,modules,po,'sendPO',executor);
  return command(s,modules,po,'confirmPO',executor,{confirmedDate:d.fields['承诺交期'],quantities:quantities||Object.fromEntries(d.lines.map(l=>[l.id,Number(l.qty)])),...(quantities?{reason:'TEST 供方回复'}:{})});
}
export function receive(s,modules,po,qty,requestId='F6-RCV-'+qty){
  s=command(s,modules,po,'execute',executor,{requestId,quantities:{[s.docs[po].lines[0].id]:qty}});
  const rcv=s.docs[po].transferRequests[requestId].child;
  s=withReceiptEvidence(s,modules,rcv);
  s=approveAll(command(s,modules,rcv,'submit',maker),modules,rcv);
  return {s:command(s,modules,rcv,'execute',executor),rcv};
}
export const childOf=(s,source,code)=>Object.values(s.docs).filter(d=>d.source===source&&d.code===code&&d.status!=='已取消').at(-1)?.id;
export function release(s,modules,rcv){
  const qc=childOf(s,rcv,'QC');s=withInspectionEvidence(s,modules,qc);
  s=command(approveAll(command(s,modules,qc,'submit',maker),modules,qc),modules,qc,'execute',executor);
  const rel=childOf(s,qc,'REL');s=withInspectionEvidence(s,modules,rel);
  return command(approveAll(command(s,modules,rel,'submit',maker),modules,rel),modules,rel,'execute',executor);
}
export function settle(s,modules,rcv,{fields={},lines}={}){
  const set=childOf(s,rcv,'SET');
  s=save(s,modules,set,{fields:{处置方式:'正常结算',...fields},...(lines?{lines:lines(s.docs[set].lines)}:{})},maker);
  s=command(approveAll(command(s,modules,set,'submit',maker),modules,set),modules,set,'execute',executor);
  return {s,set};
}
export function invoice(s,modules,set,{number='F6-PI-'+set,fields={}}={}){
  const ap=childOf(s,set,'AP');
  s=save(s,modules,ap,{fields:{发票号:number,到期日:'2026-10-31',...fields}},maker);
  s=command(approveAll(command(s,modules,ap,'submit',maker),modules,ap),modules,ap,'execute',executor);
  return {s,ap};
}
