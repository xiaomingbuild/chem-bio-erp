import test from 'node:test';import assert from 'node:assert/strict';import fs from 'node:fs';
import {seed,users,create,save,command,remaining} from '../src/erp-store.mjs';
import {demoSeed} from '../src/demo-state.mjs';
import {configAction,documentTemplate} from '../src/domain/configuration.mjs';
import {orderChangeAction} from '../src/domain/order-changes.mjs';
import {contractBalances} from '../src/domain/contracts.mjs';
import {otherStockAction} from '../src/domain/other-stock.mjs';
import {validateOrderFulfilment} from '../src/domain/order-fulfilment.mjs';
import {projectBudgetBasisAction} from '../src/domain/cost-accounting-acceptance.mjs';
import {withProjectBudget} from './helpers/project-budget-fixture.mjs';
const modules=JSON.parse(fs.readFileSync(new URL('../src/modules.json',import.meta.url))),[maker,reviewer,executor,,admin]=users;
// WP-FIX PUR-20: an asset naming a project is bound to that project's budget before submission (调用方式调整).
const run=(s,id)=>{if(s.docs[id].code==='FA')s=withProjectBudget(s,id);if(s.docs[id].code==='FA'&&(s.docs[id].fields['项目']||Number(s.docs[id].fields['预算']||0)>0))s=projectBudgetBasisAction(s,id,{milestone:'测试项目到货验收',capitalizationBasis:'达到预定可使用状态后按既有验收转固',evidence:'TEST-项目批复与验收依据',attachment:{id:'TEST-FA-EVIDENCE-'+id,version:1,name:'TEST-项目依据.txt',size:3,data:'data:text/plain;base64,U0lN'},requestId:'TEST-PROJECT-BASIS-'+id},maker);return command(command(command(s,modules,id,'submit',maker),modules,id,'approve',reviewer),modules,id,'execute',executor);};

test('Published form template adds a required field while prior document keeps its template',()=>{
  let s=seed(modules),old='RD-202609-0001';s=command(s,modules,old,'submit',maker);const oldTemplate=structuredClone(documentTemplate(s,s.docs[old]));
  const rule=s.configuration.find(r=>r.type==='template');let draft=configAction(s,'draft',{id:rule.id,effective:'2026-09-26',content:{...rule.content,title:'试验项目单',customFields:[{name:'试验用途',type:'文本',required:true}]}},admin);s=draft.s;const id=draft.id;
  for(const [action,user] of [['simulate',admin],['submit',admin],['approve',reviewer],['publish',admin]])s=configAction(s,action,{id},user).s;
  const made=create(s,modules,'RD',maker);s=made.s;s=save(s,modules,made.id,{fields:{...s.docs[old].fields,试验版本:s.docs[made.id].fields['试验版本'],业务日期:'2026-09-30'},lines:structuredClone(s.docs[old].lines)},maker);
  assert.throws(()=>command(s,modules,made.id,'submit',maker),/试验用途/);
  s=save(s,modules,made.id,{fields:{'扩展：试验用途':'验证回收液可用范围'}},maker);s=command(s,modules,made.id,'submit',maker);
  assert.equal(documentTemplate(s,s.docs[made.id]).title,'试验项目单');assert.equal(s.docs[made.id].snapshot.fields['扩展：试验用途'],'验证回收液可用范围');assert.deepEqual(documentTemplate(s,s.docs[old]),oldTemplate);
});
test('Order change preserves fulfilled rows; closure releases only unallocated contract quantity',()=>{
  let s=demoSeed(modules),order=s.demoScenarios.purchase.order;const receipt=s.demoScenarios.purchase.receipts[0],original=structuredClone(s.docs[receipt]);
  s=orderChangeAction(s,'request',{order,kind:'数量与交期变更',date:'2026-09-30',due:'2026-10-08',quantities:{L1:800.125},reason:'调整后续需求'},maker);let id=s.orderChanges.at(-1).id;
  s=orderChangeAction(s,'approve',{id},reviewer);s=orderChangeAction(s,'execute',{id},executor);
  assert.equal(s.docs[order].lines[0].qty,800.125);assert.equal(remaining(s,s.docs[order])[0].remaining,162.625);assert.deepEqual(s.docs[receipt],original);assert.equal(s.orderChanges[0].before.lines[0].qty,1000);
  s=orderChangeAction(s,'request',{order,kind:'终止未转数量',date:'2026-09-30',reason:'剩余需求取消'},maker);id=s.orderChanges.at(-1).id;s=orderChangeAction(s,'approve',{id},reviewer);s=orderChangeAction(s,'execute',{id},executor);
  assert.equal(remaining(s,s.docs[order])[0].remaining,0);assert.equal(remaining(s,s.docs[order])[0].closed,162.625);assert.equal(contractBalances(s,s.demoScenarios.contracts.purchase)[0].orderedQty,637.5);assert.deepEqual(orderChangeAction(s,'execute',{id},executor),s);
  const made=create(s,modules,'RCV',maker);let blocked=save(made.s,modules,made.id,{fields:{...original.fields},lines:original.lines.map(l=>({...l,qty:1,batch:'UNAPPROVED-EXTRA'}))},maker);assert.throws(()=>command(blocked,modules,made.id,'submit',maker),/未转数量已终止/);
});
test('Purchase amendment requires fresh supplier confirmation while preserving existing receipts and replies',()=>{
  let s=demoSeed(modules),order=s.demoScenarios.purchase.order;
  const prior=structuredClone(s.docs[order].orderDispatch),receipts=Object.values(s.docs).filter(d=>d.code==='RCV'&&d.source===order).map(d=>structuredClone(d));
  assert.equal(prior.status,'供方已确认');
  s=orderChangeAction(s,'request',{order,kind:'数量与交期变更',date:'2026-09-30',due:'2026-10-09',quantities:{L1:800.125},reason:'需求变更，重新向供方确认'},maker);
  const id=s.orderChanges.at(-1).id;
  s=orderChangeAction(s,'approve',{id},reviewer);s=orderChangeAction(s,'execute',{id},executor);
  assert.throws(()=>command(s,modules,order,'execute',executor,{quantities:{L1:12.625}}),/先发送批准版本并登记供方一致确认/);
  assert.deepEqual(s.docs[order].orderDispatchHistory.at(-1).dispatch,prior);
  assert.equal(s.docs[order].orderDispatchHistory.at(-1).change,id);
  assert.deepEqual(receipts.map(d=>s.docs[d.id]),receipts);
  assert.deepEqual(orderChangeAction(s,'execute',{id},executor),s);
  s=command(s,modules,order,'sendPO',executor,{});
  assert.throws(()=>command(s,modules,order,'execute',executor,{quantities:{L1:12.625}}),/先发送批准版本并登记供方一致确认/);
  s=command(s,modules,order,'confirmPO',executor,{confirmedDate:'2026-10-09',quantities:{L1:800.125}});
  s=command(s,modules,order,'execute',executor,{quantities:{L1:12.625}});
  assert.equal(remaining(s,s.docs[order])[0].remaining,150);
});
test('Date-only amendment also invalidates a pending supplier reply; rejection leaves the old reply intact',()=>{
  let s=demoSeed(modules),order=s.demoScenarios.purchase.order;
  const prior=structuredClone(s.docs[order].orderDispatch);
  s=orderChangeAction(s,'request',{order,kind:'数量与交期变更',date:'2026-09-30',due:'2026-10-09',quantities:{L1:1000},reason:'仅调整交期'},maker);
  let id=s.orderChanges.at(-1).id;
  s=orderChangeAction(s,'reject',{id,reason:'交期依据不足'},reviewer);
  assert.deepEqual(s.docs[order].orderDispatch,prior);
  s=orderChangeAction(s,'request',{order,kind:'数量与交期变更',date:'2026-09-30',due:'2026-10-09',quantities:{L1:1000},reason:'补充交期依据'},maker);
  id=s.orderChanges.at(-1).id;s=orderChangeAction(s,'approve',{id},reviewer);s=orderChangeAction(s,'execute',{id},executor);
  s=command(s,modules,order,'sendPO',executor,{});
  s=orderChangeAction(s,'request',{order,kind:'数量与交期变更',date:'2026-09-30',due:'2026-10-10',quantities:{L1:1000},reason:'等待回复期间再次变更'},maker);
  id=s.orderChanges.at(-1).id;s=orderChangeAction(s,'approve',{id},reviewer);s=orderChangeAction(s,'execute',{id},executor);
  assert.equal(s.docs[order].orderDispatchHistory.length,2);
  assert.equal(s.docs[order].orderDispatchHistory.at(-1).dispatch.status,'待供方确认');
  assert.throws(()=>command(s,modules,order,'confirmPO',executor,{confirmedDate:'2026-10-10',quantities:{L1:1000}}),/请先发送批准版本/);
});
for(const qty of [0,700.125])test(`Partial PO supplier reply ${qty} preserves obligations and supports controlled resolution`,()=>{
  let s=demoSeed(modules),order=s.demoScenarios.purchase.order;
  s=orderChangeAction(s,'request',{order,kind:'数量与交期变更',date:'2026-09-30',due:'2026-10-09',quantities:{L1:800.125},reason:'调整后续需求'},maker);
  const change=s.orderChanges.at(-1).id;s=orderChangeAction(s,'approve',{id:change},reviewer);s=orderChangeAction(s,'execute',{id:change},executor);
  s=command(s,modules,order,'sendPO',executor,{});
  const children=Object.values(s.docs).filter(d=>d.source===order).map(d=>structuredClone(d)),count=Object.keys(s.docs).length;
  const balance=contractBalances(s,s.demoScenarios.contracts.purchase);
  s=command(s,modules,order,'confirmPO',executor,{confirmedDate:'2026-10-09',quantities:{L1:qty},reason:'供方无法按变更内容交付'});
  assert.equal(s.docs[order].status,'已批准');assert.equal(s.docs[order].orderDispatch.status,'供方差异待处理');
  assert.equal(Object.keys(s.docs).length,count);assert.deepEqual(contractBalances(s,s.demoScenarios.contracts.purchase),balance);
  assert.deepEqual(children.map(d=>s.docs[d.id]),children);
  assert.throws(()=>command(s,modules,order,'execute',executor,{quantities:{L1:1}}),/先发送批准版本/);
  if(qty===0){
    s=orderChangeAction(s,'request',{order,kind:'终止未转数量',date:'2026-09-30',reason:'供方停止供应，保留已交付结算'},maker);
    const id=s.orderChanges.at(-1).id;s=orderChangeAction(s,'approve',{id},reviewer);s=orderChangeAction(s,'execute',{id},executor);
    assert.equal(remaining(s,s.docs[order])[0].remaining,0);assert.equal(contractBalances(s,s.demoScenarios.contracts.purchase)[0].orderedQty,637.5);
  }else{
    assert.throws(()=>command(s,modules,order,'confirmPO',executor,{confirmedDate:'2026-10-09',quantities:{L1:800.125}}),/更正依据/);
    s=command(s,modules,order,'confirmPO',executor,{confirmedDate:'2026-10-09',quantities:{L1:800.125},reason:'供方补充书面更正，同意原批准条件'});
    assert.equal(s.docs[order].orderDispatch.previousReplies[0].quantities.L1,qty);
    assert.equal(s.docs[order].orderDispatch.status,'供方已确认');
  }
});
test('Amended order handoff dates bind only new tasks and prevent backdating',()=>{
  let s=demoSeed(modules),order=s.demoScenarios.purchase.order;
  const oldReceipt=structuredClone(s.docs[s.demoScenarios.purchase.receipts[0]]);
  s=orderChangeAction(s,'request',{order,kind:'数量与交期变更',date:'2026-09-30',due:'2026-10-09',quantities:{L1:800.125},reason:'核对日期交接'},maker);
  const id=s.orderChanges.at(-1).id;s=orderChangeAction(s,'approve',{id},reviewer);s=orderChangeAction(s,'execute',{id},executor);
  assert.throws(()=>command(s,modules,order,'sendPO',executor,{handoffDate:'2026-09-29'}),/交接日期不能早于/);
  s=command(s,modules,order,'sendPO',executor,{handoffDate:'2026-10-01'});
  assert.throws(()=>command(s,modules,order,'confirmPO',executor,{handoffDate:'2026-09-30',confirmedDate:'2026-10-09',quantities:{L1:800.125}}),/交接日期不能早于/);
  s=command(s,modules,order,'confirmPO',executor,{handoffDate:'2026-10-02',confirmedDate:'2026-10-09',quantities:{L1:800.125}});
  s=command(s,modules,order,'execute',executor,{quantities:{L1:12.625},requestId:'date-case'});
  const child=s.docs[s.docs[order].transferRequests['date-case'].child];assert.equal(child.date,'2026-10-02');
  assert.equal(child.transferAllocation.notBefore,'2026-10-02');validateOrderFulfilment(s,child);
  assert.throws(()=>validateOrderFulfilment(s,{...child,date:'2026-10-01'}),/不能早于本次订单交接/);
  const legacy=structuredClone(child);delete legacy.transferAllocation;
  assert.throws(()=>validateOrderFulfilment(s,{...legacy,date:'2026-09-30'}),/不能早于本次订单交接/);
  assert.deepEqual(s.docs[oldReceipt.id],oldReceipt);validateOrderFulfilment(s,oldReceipt);
  assert.throws(()=>orderChangeAction(s,'request',{order,kind:'数量与交期变更',date:'2026-09-29',due:'2026-10-10',quantities:{L1:790},reason:'倒填'},maker),/变更日期不能早于/);
});
test('CIP acceptance transfers to an asset once without recreating its supplier payable',()=>{
  let s=demoSeed(modules),project=s.capitalProjects.find(r=>r.id===s.demoScenarios.capital),payables=s.payables.length;
  const acceptance=s.capitalProjectEvents.find(r=>r.project===project.id&&r.type==='到货验收');const made=create(s,modules,'FA',maker);s=save(made.s,modules,made.id,{fields:{业务日期:'2026-09-30',项目:project.name,采购来源:project.id,在建项目:project.id,采购验收批次:acceptance.id,供应商:project.supplier,使用部门:project.department,设备:project.name,预算:28800,可使用日期:'2026-09-30',折旧方法:'直线法',资产原值:28800,验收依据:acceptance.evidence,可使用依据:'设备已可使用'},lines:[{id:'L1',name:project.name,value:28800,life:10,residual:5}]},maker);s=run(s,made.id);
  assert.equal(s.capitalProjects.find(r=>r.id===project.id).open,0);assert.equal(s.payables.length,payables);assert.equal(s.assetCards.find(r=>r.source===made.id).original,2880000);assert.equal(s.capitalProjectEvents.filter(r=>r.project===project.id).reduce((n,r)=>n+r.amount,0),0);
});
test('Other receipt is tied to original issue, restores value and creates pending quality inspection',()=>{
  let s=demoSeed(modules),origin=s.otherStock.find(r=>r.id===s.demoScenarios.other);assert.equal(origin.qty,3.75);assert.equal(origin.cost,7500);
  assert.throws(()=>otherStockAction(s,'request',{purpose:'研发样品领用',source:s.demoScenarios.purchase.order,batch:'RM20260901',qty:1,date:'2026-09-30',reason:'错误使用采购来源'},maker,modules),/研发或设备/);
  s=otherStockAction(s,'request',{purpose:'未用余料退库',origin:origin.id,source:origin.source,batch:origin.batch,qty:1.25,date:'2026-09-30',reason:'密封未用样品退回'},maker,modules);const id=s.otherStock.at(-1).id;
  s=otherStockAction(s,'approve',{id},reviewer,modules);s=otherStockAction(s,'execute',{id},executor,modules);const r=s.otherStock.find(r=>r.id===id),b=s.batches.find(b=>b.id===r.returnBatch);
  assert.equal(r.cost,2500);assert.equal(b.qty,1.25);assert.equal(b.cost,2500);assert.equal(b.quality,'待检');assert.equal(s.docs[r.inspection].fields.批次,b.id);assert.equal(s.otherStock.find(r=>r.id===origin.id).returned,1.25);assert.deepEqual(otherStockAction(s,'execute',{id},executor,modules),s);
});
