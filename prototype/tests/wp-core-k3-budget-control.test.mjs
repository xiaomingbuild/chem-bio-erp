import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {seed,users,command} from '../src/erp-store.mjs';
import {budgetAction,budgetBalance,budgetReferenceMatchesSnapshot,copyBudgetReference,commitBudgetOnOrderApproval,actualizeBudgetOnExecute,releaseDocumentBudget} from '../src/domain/budget.mjs';
import {makeBackup,restoreBackup} from '../src/domain/recovery.mjs';

const modules=JSON.parse(fs.readFileSync(new URL('../src/modules.json',import.meta.url)));
const [maker,reviewer,executor,,admin]=users;
function foundation({project='P-K3',amount=10000}={}){
  let s=seed(modules);s=budgetAction(s,'createVersion',{project,name:'2026 批准预算 V1',effective:'2026-09-01',lines:[{id:'MAT',category:'材料及设备',amount}],requestId:`CREATE-${project}`},maker);
  const version=s.budgetVersions.at(-1);s=budgetAction(s,'approveVersion',{id:version.id,expectedSequence:1},reviewer);return {s,version};
}
function bindPr(s,version,{document='PR-202609-0001',amount=10000,requestId='BIND-PR'}={}){s.docs[document].lines=s.docs[document].lines.map((line,index)=>index?line:{...line,qty:amount/20,price:20});return budgetAction(s,'bindDocument',{document,budgetVersion:version.id,line:'MAT',project:version.project,amount,requestId},maker);}
function fakeOrder(s,request,{id='PO-K3',amount=6000}={}){
  const template=structuredClone(s.docs['PO-202609-0001']);Object.assign(template,{id,source:request.id,status:'已批准',org:request.org,maker:maker.id});template.lines=[{...template.lines[0],id:'L1',sourceLine:'L1',qty:amount/20,price:20}];copyBudgetReference(request,template);s.docs[id]=template;return template;
}
function fakeInvoice(s,order,{id='AP-K3',amount=2000}={}){
  const receipt={id:'RCV-'+id,code:'RCV',source:order.id,org:order.org,status:'已完成',budgetContractVersion:1,budgetReference:structuredClone(order.budgetReference)};
  const settlement={id:'SET-'+id,code:'SET',source:receipt.id,org:order.org,status:'已完成',budgetContractVersion:1,budgetReference:structuredClone(order.budgetReference)};
  const invoice={...structuredClone(s.docs['AP-202609-0001']),id,source:settlement.id,org:order.org,status:'已批准',budgetContractVersion:1,budgetReference:structuredClone(order.budgetReference),fields:{...s.docs['AP-202609-0001'].fields,发票金额:amount},lines:[{id:'L1',item:'葡萄糖',qty:amount/20,price:20,tax:0,discount:0}]};
  s.docs[receipt.id]=receipt;s.docs[settlement.id]=settlement;s.docs[id]=invoice;return invoice;
}

test('K3 approved budget versions and independent adjustments keep integer-cent balance',()=>{
 let {s,version}=foundation();let balance=budgetBalance(s,version.id,'MAT');assert.deepEqual([balance.approved,balance.adjustment,balance.available],[1000000,0,1000000]);
 assert.throws(()=>budgetAction(s,'approveVersion',{id:version.id},maker),/独立审核员/);
 s=budgetAction(s,'requestAdjustment',{budgetVersion:version.id,line:'MAT',amount:2500,reason:'批准新增设备范围',expectedRevision:balance.revision,requestId:'ADJ-1'},maker);const adjustment=s.budgetAdjustments.at(-1);
 assert.throws(()=>budgetAction(s,'approveAdjustment',{id:adjustment.id},maker),/独立审核员/);s=budgetAction(s,'approveAdjustment',{id:adjustment.id},reviewer);
 balance=budgetBalance(s,version.id,'MAT');assert.deepEqual([balance.adjustment,balance.available],[250000,1250000]);
 const replay=budgetAction(s,'requestAdjustment',{budgetVersion:version.id,line:'MAT',amount:2500,reason:'批准新增设备范围',expectedRevision:1,requestId:'ADJ-1'},maker);assert.equal(replay,s,'重复请求直接返回原状态');
});

test('K3 PR submission occupies budget, cancel releases it, and stale concurrent binding is rejected',()=>{
 let {s,version}=foundation();const original=s.docs['PR-202609-0001'];s.docs['PR-K3-B']={...structuredClone(original),id:'PR-K3-B',status:'草稿',approval:'未提交',snapshot:null,approvalPlan:null,events:[]};
 s=bindPr(s,version,{amount:6000,requestId:'BIND-A'});s=bindPr(s,version,{document:'PR-K3-B',amount:5000,requestId:'BIND-B'});
 s=command(s,modules,'PR-202609-0001','submit',maker);assert.equal(budgetBalance(s,version.id,'MAT').occupied,600000);
 assert.throws(()=>command(s,modules,'PR-K3-B','submit',maker),/并发变化/);
 s=command(s,modules,'PR-202609-0001','cancel',maker,{reason:'需求撤回'});assert.deepEqual([budgetBalance(s,version.id,'MAT').occupied,budgetBalance(s,version.id,'MAT').available],[0,1000000]);
});

test('K3 partial orders convert occupancy to commitment without double deduction',()=>{
 let {s,version}=foundation();s=bindPr(s,version);s=command(s,modules,'PR-202609-0001','submit',maker);const request=s.docs['PR-202609-0001'];request.status='已批准';
 const order=fakeOrder(s,request,{amount:6000});commitBudgetOnOrderApproval(s,order,reviewer);const balance=budgetBalance(s,version.id,'MAT');assert.deepEqual([balance.occupied,balance.committed,balance.actual,balance.available],[400000,600000,0,0]);
 assert.throws(()=>commitBudgetOnOrderApproval(s,fakeOrder(s,request,{id:'PO-K3-OVER',amount:5000}),reviewer),/超过请购剩余预算占用/);
});

test('K3 PO approval revision advance keeps the frozen business reference valid',()=>{
 let {s,version}=foundation();s=bindPr(s,version);s=command(s,modules,'PR-202609-0001','submit',maker);const request=s.docs['PR-202609-0001'];request.status='已批准';
 const order=fakeOrder(s,request,{amount:10000});order.snapshot={budgetReference:structuredClone(order.budgetReference)};commitBudgetOnOrderApproval(s,order,reviewer);
 assert.notEqual(order.snapshot.budgetReference.expectedRevision,order.budgetReference.expectedRevision);assert.equal(budgetReferenceMatchesSnapshot(order.snapshot.budgetReference,order.budgetReference),true);
 const tampered=structuredClone(order.budgetReference);tampered.amount-=1;assert.equal(budgetReferenceMatchesSnapshot(order.snapshot.budgetReference,tampered),false);
});

test('K3 split invoices convert commitment to actual and duplicate execution stays idempotent',()=>{
 let {s,version}=foundation();s=bindPr(s,version);s=command(s,modules,'PR-202609-0001','submit',maker);const request=s.docs['PR-202609-0001'];request.status='已批准';const order=fakeOrder(s,request,{amount:10000});commitBudgetOnOrderApproval(s,order,reviewer);
 const first=fakeInvoice(s,order,{id:'AP-K3-A',amount:3000});actualizeBudgetOnExecute(s,first,executor);actualizeBudgetOnExecute(s,first,executor);
 const second=fakeInvoice(s,order,{id:'AP-K3-B',amount:7000});actualizeBudgetOnExecute(s,second,executor);const balance=budgetBalance(s,version.id,'MAT');assert.deepEqual([balance.occupied,balance.committed,balance.actual,balance.available],[0,0,1000000,0]);
 assert.throws(()=>actualizeBudgetOnExecute(s,fakeInvoice(s,order,{id:'AP-K3-OVER',amount:1}),executor),/超过未结预算/);
 assert.equal(s.budgetEvents.filter(row=>row.kind==='采购发票实际').length,2);
});

test('K3 full-amount commitment and actual replay without double posting',()=>{
 let {s,version}=foundation();s=bindPr(s,version);s=command(s,modules,'PR-202609-0001','submit',maker);const request=s.docs['PR-202609-0001'];request.status='已批准';const order=fakeOrder(s,request,{amount:10000});commitBudgetOnOrderApproval(s,order,reviewer);commitBudgetOnOrderApproval(s,order,reviewer);
 const invoice=fakeInvoice(s,order,{amount:10000});actualizeBudgetOnExecute(s,invoice,executor);actualizeBudgetOnExecute(s,invoice,executor);const balance=budgetBalance(s,version.id,'MAT');assert.deepEqual([balance.committed,balance.actual,balance.available],[0,1000000,0]);assert.equal(s.budgetEvents.filter(row=>row.kind==='采购订单批准').length,1);assert.equal(s.budgetEvents.filter(row=>row.kind==='采购发票实际').length,1);
});

test('K3 changed request amount after binding is rejected before occupation',()=>{
 let {s,version}=foundation();s=bindPr(s,version,{amount:2000});s.docs['PR-202609-0001'].lines[0].qty=101;
 assert.throws(()=>command(s,modules,'PR-202609-0001','submit',maker),/偏离预算绑定金额/);assert.equal(s.budgetEvents.length,0);
});

test('K3 replacement version carries prior consumption and stale version draft cannot supersede latest',()=>{
 let {s,version}=foundation();s=bindPr(s,version,{amount:4000});s=command(s,modules,'PR-202609-0001','submit',maker);
 s=budgetAction(s,'createVersion',{project:version.project,name:'2026 批准预算 V2',effective:'2026-10-01',lines:[{id:'MAT',category:'材料及设备',amount:12000}],requestId:'CREATE-V2'},maker);const second=s.budgetVersions.at(-1);s=budgetAction(s,'approveVersion',{id:second.id,expectedSequence:2},reviewer);const balance=budgetBalance(s,second.id,'MAT');assert.deepEqual([balance.approved,balance.occupied,balance.available],[1200000,400000,800000]);
 s=budgetAction(s,'createVersion',{project:version.project,name:'并发旧草稿 V3',effective:'2026-11-01',lines:[{id:'MAT',category:'材料及设备',amount:13000}],requestId:'CREATE-V3'},maker);const third=s.budgetVersions.at(-1);s=budgetAction(s,'createVersion',{project:version.project,name:'更新草稿 V4',effective:'2026-12-01',lines:[{id:'MAT',category:'材料及设备',amount:14000}],requestId:'CREATE-V4'},maker);
 assert.throws(()=>budgetAction(s,'approveVersion',{id:third.id,expectedSequence:3},reviewer),/并发变化/);
});

test('K3 partial order cancellation releases only open commitment and restores request occupancy',()=>{
 let {s,version}=foundation();s=bindPr(s,version);s=command(s,modules,'PR-202609-0001','submit',maker);const request=s.docs['PR-202609-0001'];request.status='已批准';const order=fakeOrder(s,request,{amount:6000});commitBudgetOnOrderApproval(s,order,reviewer);
 actualizeBudgetOnExecute(s,fakeInvoice(s,order,{amount:2000}),executor);releaseDocumentBudget(s,order,maker,'采购订单剩余部分取消');const balance=budgetBalance(s,version.id,'MAT');assert.deepEqual([balance.occupied,balance.committed,balance.actual,balance.available],[800000,0,200000,0]);
});

test('K3 direct asset actual consumes its own occupancy and cross-project binding is blocked',()=>{
 let {s,version}=foundation({project:'生物多糖A工艺优化',amount:12000});
 assert.throws(()=>budgetAction(s,'bindDocument',{document:'FA-202609-0001',budgetVersion:version.id,line:'MAT',project:'其他项目',amount:10000,requestId:'BAD-PROJECT'},maker),/预算项目|单据项目/);
 s=budgetAction(s,'bindDocument',{document:'FA-202609-0001',budgetVersion:version.id,line:'MAT',project:'生物多糖A工艺优化',amount:10000,requestId:'BIND-FA'},maker);const asset=s.docs['FA-202609-0001'];
 // The command lifecycle invokes the same transitions; this focused probe isolates the budget invariant.
 asset.status='待审核';asset.snapshot={budgetReference:structuredClone(asset.budgetReference)};asset.status='已批准';
 const occupiedEvent={id:'BUDGETEVENT-FA-OCC',requestId:'FA-OCC',budgetVersion:version.id,project:version.project,line:'MAT',bucket:'占用',amount:1000000,source:asset.id,kind:'送审占用',org:asset.org,by:maker.id,date:asset.date};s.budgetEvents.push(occupiedEvent);
 actualizeBudgetOnExecute(s,asset,executor);const balance=budgetBalance(s,version.id,'MAT');assert.deepEqual([balance.occupied,balance.actual,balance.available],[0,1000000,200000]);
});

test('K3 negative adjustment cannot cut below occupied, committed and actual totals',()=>{
 let {s,version}=foundation();s=bindPr(s,version,{amount:8000});s=command(s,modules,'PR-202609-0001','submit',maker);const balance=budgetBalance(s,version.id,'MAT');
 s=budgetAction(s,'requestAdjustment',{budgetVersion:version.id,line:'MAT',amount:-3000,reason:'缩减未使用范围',expectedRevision:balance.revision,requestId:'ADJ-CUT'},maker);const adjustment=s.budgetAdjustments.at(-1);
 assert.throws(()=>budgetAction(s,'approveAdjustment',{id:adjustment.id},reviewer),/低于已占用/);
});

test('K3 backup and restore preserve versions, ledger, requests and adjustments',async()=>{
 let {s,version}=foundation();s=bindPr(s,version,{amount:2500});s=command(s,modules,'PR-202609-0001','submit',maker);const backup=await makeBackup(s,admin);let current=structuredClone(s);current.budgetVersions=[];current.budgetEvents=[];current.budgetRequests={};current.revision++;const restored=await restoreBackup(current,backup,admin,{reason:'验证项目预算完整恢复',expectedRevision:current.revision});
 assert.deepEqual(restored.budgetVersions,s.budgetVersions);assert.deepEqual(restored.budgetEvents,s.budgetEvents);assert.deepEqual(restored.budgetRequests,s.budgetRequests);assert.deepEqual(budgetBalance(restored,version.id,'MAT'),budgetBalance(s,version.id,'MAT'));
});
