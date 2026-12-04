import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {seed,save,command,create,users} from '../src/erp-store.mjs';
import {issueMaterials,consumeMaterials} from '../src/domain/production.mjs';
import {recoveryPolicySnapshot} from '../src/domain/recovery-policy.mjs';
import {prepareStock} from '../src/domain/inventory.mjs';
import {inventoryImpairmentAction,inventoryProvisionAt} from '../src/domain/inventory-impairment.mjs';
import {reconcileSubledgers} from '../src/domain/ledger.mjs';
import {hasCommercialConfigurationContract,previewPricePolicy} from '../src/domain/commercial-configuration.mjs';
import {prepareExistingMaterialCompliance,selectFixtureCompliance} from './helpers/compliance-fixture.mjs';
import {withShipmentTrip,withShipmentWeighingReview,withShipmentGateRelease} from './helpers/shipment-weighing-fixture.mjs';
import {demoSeed} from '../src/demo-state.mjs';
import {otherStockAction} from '../src/domain/other-stock.mjs';
import {withReceiptEvidence} from './helpers/receipt-fixture.mjs';
import {withProductionRouteEvidence} from './helpers/production-route-fixture.mjs';
import {completeDemoReport} from './helpers/production-fixtures.mjs';
import {withCleaningProductClassification,withInitialCleaningRelease} from './helpers/cleaning-prerequisite-fixture.mjs';
import {withBusinessSubmissionEvidence} from './helpers/business-acceptance-fixture.mjs';
import {withMasterEvidence,withMasterReview} from './helpers/master-review-fixture.mjs';
import {withRecipeCountersign} from './helpers/recipe-countersign-fixture.mjs';
import {withInspectionEvidence} from './helpers/inspection-fixture.mjs';
import {withAccountingPartners} from './accounting-fixtures.mjs';
import {configurationFingerprint} from '../src/domain/configuration-rules.mjs';
import {lineDefaults} from '../src/erp-store.mjs';

// WP-FIX F5（成本与回收数量）第二部分：CST-03 存货跌价准备随领用、销售、报废按比例转出；CST-09 回收料独立身份、
// 溶液／折纯／标准当量分别保存（§14.4 U17）、再投比例口径与计价口径来自配置（Q07，§7.1）。
const modules=JSON.parse(fs.readFileSync(new URL('../src/modules.json',import.meta.url)));
const [maker,reviewer,executor]=users;
const act=(s,id,type,user=executor,values={})=>command(s,modules,id,type,user,values);
const gap=(s,period='2026-09')=>reconcileSubledgers(s,{period,org:s.organization,includeUnposted:true}).find(r=>r.id==='1409').difference;
function provide(s,batchId,provision,{period='2026-09',date=period+'-30',requestId='F5-IMP-'+batchId+'-'+period}={}){
  const batch=s.batches.find(b=>b.id===batchId),price=(batch.cost-provision)/100;
  s=inventoryImpairmentAction(s,'create',{period,date,reason:'期末可变现净值评估',requestId,rows:[{batch:batchId,expectedSellingPrice:price,completionCost:0,sellingExpense:0,priceSource:'期末有效销售报价',costBasis:'批次库存账面成本',expenseBasis:'销售费用测算表'}]},maker);
  const id=s.inventoryImpairmentAssessments.at(-1).id;s=inventoryImpairmentAction(s,'approve',{id},reviewer);return inventoryImpairmentAction(s,'execute',{id},executor);
}
function workOrder(s){
  const base={org:s.organization,date:'2026-09-25',maker:'u1',fields:{},lines:[]};
  s.docs.W1={...base,id:'W1',code:'PLAN',status:'已批准',fields:{产品:'生物多糖A'}};
  s.workOrders.W1={route:'复配加工',recipe:{source:'TEST-RECIPE',lines:[{item:'葡萄糖',unit:'kg'}]},issued:0,used:0,returned:0,material:0,output:0,materialLots:[]};
  return (id,qty,date='2026-09-26')=>{const issue={...base,id,date,fields:{工单:'W1'},lines:[{id:'L1',item:'葡萄糖',batch:'RM20260901',qty,unit:'kg'}]};s.docs[id]=issue;issueMaterials(s,issue);return issue;};
}

test('CST-03 领用一半：跌价准备按数量转出一半，工单按账面价值（成本减准备）承接，1409 子账与总账一致',()=>{
  let s=provide(seed(modules),'RM20260901',10000);const batch=s.batches.find(b=>b.id==='RM20260901'),gross=batch.cost,qty=batch.qty;
  assert.equal(inventoryProvisionAt(s,'RM20260901'),10000);assert.equal(gap(s),0,'前置：计提后 1409 一致');
  const issue=workOrder(s);issue('ISS-F5-1',qty/2);
  assert.equal(inventoryProvisionAt(s,'RM20260901'),5000,'领用一半后准备余额应为一半');
  const lot=s.workOrders.W1.materialLots[0];assert.equal(lot.amount,gross/2-5000,'工单承接账面价值');assert.equal(lot.provisionReleased,5000);
  assert.equal(gap(s),0,'领用后 1409 子账与总账一致');
  const voucher=s.vouchers.find(v=>v.source==='ISS-F5-1');assert.ok(voucher.lines.some(l=>l.account.startsWith('1409')&&Math.round(l.debit*100)===5000),'领料凭证借记 1409 转出准备');
});
test('CST-03 整批领用后准备全部转出，不再挂在零库存批次上；剩余库存的准备可由后续评估转回',()=>{
  let s=provide(seed(modules),'RM20260901',10000);const qty=s.batches.find(b=>b.id==='RM20260901').qty;
  const issue=workOrder(s);issue('ISS-F5-A',qty/2);
  // The remaining half is reassessed in October at full value: the remaining provision (50 元) is reversed.
  s=provide(s,'RM20260901',0,{period:'2026-10',date:'2026-10-31'});assert.equal(inventoryProvisionAt(s,'RM20260901'),0,'剩余准备可转回');assert.equal(gap(s,'2026-10'),0);
  let t=provide(seed(modules),'RM20260901',10000);const all=workOrder(t);all('ISS-F5-B',qty);
  assert.equal(t.batches.find(b=>b.id==='RM20260901').qty,0);assert.equal(inventoryProvisionAt(t,'RM20260901'),0,'整批领用后仍挂账');assert.equal(gap(t),0);
});

function salesBase(){const p=prepareExistingMaterialCompliance(seed(modules),{item:'生物多糖A',activity:'销售',date:'2026-09-25',use:'食品配料',market:'国内'});for(const k of Object.keys(p.s.creditLimitsByPartner))p.s.creditLimitsByPartner[k]=100000;return {s:p.s,doc:p.id};}
function newOrder(s,doc,qty){const made=create(s,modules,'SO',maker);s=made.s;const t=s.docs['SO-202609-0001'];s=save(s,modules,made.id,{fields:{...t.fields},lines:[{...t.lines[0],qty,price:20}]},maker);return {s:selectFixtureCompliance(s,made.id,{documents:[doc],use:'食品配料',market:'国内'}),id:made.id};}
function approveOrder(s,id){
  if(hasCommercialConfigurationContract(s.docs[id])){const preview=previewPricePolicy(s,s.docs[id]);s=save(s,modules,id,{pricePolicyPreview:preview,...(preview.evaluation.exceptionRequired?{commercialExceptionReason:'F5 场景价格例外依据'}:{})},maker);}
  return act(act(s,id,'submit',maker),id,'approve',reviewer);
}
const shipmentOf=(s,so)=>Object.values(s.docs).filter(d=>d.source===so&&d.code==='SHIP').at(-1);
test('CST-03 销售出库：已售部分的跌价准备转出并冲减主营业务成本（借 1409、贷 6401）',()=>{
  let {s,doc}=salesBase();const fg=s.batches.find(b=>b.id==='FG20260901');s=provide(s,fg.id,2000);
  const before=s.batches.find(b=>b.id===fg.id).qty,o=newOrder(s,doc,4);s=act(approveOrder(o.s,o.id),o.id,'execute',executor);
  const id=shipmentOf(s,o.id).id;s=act(withShipmentTrip(selectFixtureCompliance(s,id,{}),modules,id,{prefix:'F5'}),id,'submit',maker);s=act(s,id,'approve',reviewer);s=act(withShipmentWeighingReview(s,modules,id,{prefix:'F5'}),id,'execute');
  const shipped=before-s.batches.find(b=>b.id===fg.id).qty,expected=Math.round(2000*shipped/before);
  assert.ok(shipped>0,'前置：已出库');assert.equal(2000-inventoryProvisionAt(s,fg.id),expected,'已售部分准备须转出');
  const lines=s.vouchers.filter(v=>v.source===id&&v.type==='存货跌价准备转出').flatMap(v=>v.lines);
  assert.deepEqual(lines.map(l=>[l.account.slice(0,4),Math.round((l.debit-l.credit)*100)]),[['1409',expected],['6401',-expected]]);
  assert.equal(gap(s),0);
});
test('CST-03 质量报废：报废部分的跌价准备转出至报废损失科目',()=>{
  let s=provide(seed(modules),'RM20260901',10000);const id='MRB-202609-0001',batch=s.batches.find(b=>b.id==='RM20260901'),qty=batch.qty;
  s=save(s,modules,id,{fields:{批次:'RM20260901',处置数量:qty/5,处置方式:'报废',风险依据:'TEST 报废风险评估'}},maker);
  s=act(withReceiptEvidence(s,modules,id),id,'submit',maker);while(s.docs[id].status==='待审核'){const p=s.docs[id].approvalPlan;s=act(s,id,'approve',users.find(u=>u.id===p.steps[p.index]));}
  s=act(s,id,'execute');
  assert.equal(inventoryProvisionAt(s,'RM20260901'),8000,'报废五分之一后准备余额为 80 元');
  const lines=s.vouchers.filter(v=>v.source===id&&v.type==='存货跌价准备转出').flatMap(v=>v.lines);
  assert.deepEqual(lines.map(l=>[l.account.slice(0,4),Math.round((l.debit-l.credit)*100)]),[['1409',2000],['6602',-2000]]);assert.equal(gap(s),0);
});

// ---------- CST-09（§14.4 U17、U22）：回收料身份、数量口径与再投比例口径 ----------
const docOf=(s,code,f)=>Object.values(s.docs).find(d=>d.code===code&&f(d));
function approveFull(s,k){s=withBusinessSubmissionEvidence(withProductionRouteEvidence(withCleaningProductClassification(s,modules,k),modules,k),modules,k);s=act(withMasterEvidence(s,modules,k),k,'submit',maker);while(s.docs[k].status==='待审核'){s=withMasterReview(s,modules,k);const p=s.docs[k].approvalPlan;s=act(s,k,'approve',users.find(u=>u.id===p.steps[p.index]));}return s;}
const runFull=(s,k)=>act(withInitialCleaningRelease(withRecipeCountersign(approveFull(s,k),modules,k),modules,k),k,'execute');
const plan='PLAN-202609-0001',recovery='RECOV-202609-0001';
const policyPatch=(s,patch)=>{const rule=s.configuration.find(r=>r.type==='recoveryPolicy');Object.assign(rule.content,patch);rule.approvedFingerprint=configurationFingerprint(rule);rule.publishedFingerprint=rule.approvedFingerprint;return s;};
function recovered({mass=100,fraction=0.8,base,ratio=0.5,patch}={}){
  let s=withAccountingPartners(seed(modules),[['示例环保服务有限公司','供应商']]);if(patch)s=policyPatch(s,patch);
  // WP-FIX AUD-1-quality-production-14: 回收折纯量不得超过来源报工实投量（§10.3 RE06）；折纯超过 50 kg 的用例改由“领 100、报工 80”的报工回收（前置调整，断言不变）。
  const made=completeDemoReport(s,modules,mass*fraction>50?{issueQty:100,reportQty:80,prefix:'F5R'}:{issueQty:60,reportQty:50,prefix:'F5R'});s=made.s;
  return {s:save(s,modules,recovery,{fields:{来源单:made.report,来源工序:'发酵',回收物料:'葡萄糖',浓度类型:'质量分数',目标路线:'发酵制造',溶液质量:mass,质量分数:fraction,允许比例:ratio,...(base!==undefined?{基准浓度:base}:{})}},maker)};
}
test('CST-09 U17 回收100 kg、80%、基准95%：回收批为独立物料身份，溶液100、折纯80、标准当量84.210526 分别保存',()=>{
  let {s}=recovered({base:0.95});s=runFull(s,recovery);const d=s.docs[recovery],batch=s.batches.find(b=>b.id===d.recoveryBatch);
  assert.equal(batch.item,'回收母液','回收批使用策略批准的回收料身份（SIM）');assert.notEqual(batch.item,'葡萄糖');
  assert.equal(batch.qty,100,'库存数量为实际溶液质量');assert.deepEqual([batch.recovery.material,batch.recovery.solution,batch.recovery.pure,batch.recovery.baseConcentration,batch.recovery.standardEquivalent],['葡萄糖',100,80,0.95,84.210526]);
  assert.deepEqual([d.pure,d.standardEquivalent,d.recoveredItem],[80,84.210526,'回收母液']);
  assert.equal(batch.recovery.valuation.policy.id,batch.recovery.policy.id,'回收计价口径引用批准策略记录');assert.equal(batch.recovery.valuation.amount,0);
  const noBase=runFull(recovered({mass:100,fraction:0.8,base:''}).s,recovery);assert.equal(noBase.docs[recovery].standardEquivalent,null,'未指定基准浓度时不计算标准当量');
});
test('CST-09 回收策略的回收料身份、再投比例口径未确认（待企业确认）或计价口径未支持时，回收单在提交时被拦截',()=>{
  for(const [patch,pattern] of [[{recoveredItem:'待企业确认'},/待企业确认（Q07）：回收料物料身份/],[{recoveredItem:''},/待企业确认（Q07）：回收料物料身份/],[{recoveredItem:'葡萄糖'},/独立物料身份/],[{reuseBasis:'待企业确认'},/待企业确认（Q07）：再投比例口径/],[{valueMode:'来源成本冲减'},/价值处理模式尚未支持.*Q07\/Q11/]]){
    const {s}=recovered({patch});assert.throws(()=>act(s,recovery,'submit',maker),pattern,JSON.stringify(patch));
  }
});
function released({ratio=0.2}={}){
  let {s}=recovered({mass:20,fraction:1,ratio});s=runFull(s,recovery);const batch=s.docs[recovery].recoveryBatch;
  const qc=docOf(s,'QC',d=>d.fields['批次']===batch).id;s=runFull(withInspectionEvidence(s,modules,qc),qc);
  const rel=docOf(s,'REL',d=>d.fields['批次']===batch).id;s=runFull(withInspectionEvidence(s,modules,rel),rel);
  return {s,batch};
}
function issue(s,batch,qty){const made=create(s,modules,'ISS',maker);return {s:save(made.s,modules,made.id,{fields:{工单:plan,领用部门:'发酵车间',库位:'原料库 A-01',业务日期:'2026-10-05'},lines:[{...lineDefaults('issue'),item:s.batches.find(b=>b.id===batch).item,batch,qty,returned:0}]},maker),id:made.id};}
test('CST-09 U22 再投上限按批准口径（接收工单投料比例）：允许比例0.2时，已领原料60的工单最多再投回收料15',()=>{
  const {s,batch}=released({ratio:0.2});
  const over=issue(s,batch,20);assert.throws(()=>runFull(over.s,over.id),/超过批准比例 0.2（口径：接收工单投料比例）/);
  const fits=issue(s,batch,15);const done=runFull(fits.s,fits.id);
  assert.equal(done.batches.find(b=>b.id===batch).qty,5);assert.equal(done.workOrders[plan].materialLots.filter(l=>l.batch===batch).reduce((n,l)=>n+l.qty,0),15);
});
test('CST-09 回收批（独立身份）按来源物料对照配方领料与投料报工，配方上限按折纯量计入',()=>{
  const s=seed(modules),issue=workOrder(s),policy=recoveryPolicySnapshot(s,{item:'葡萄糖',sourceRoute:'发酵制造',targetRoute:'发酵制造',date:'2026-09-25',org:s.organization});
  const b={id:'HS-F5',item:'回收母液',qty:10,unit:'kg',location:'原料库 A-01',org:s.organization,quality:'已放行',freeze:0,cost:0,account:'1403 原材料',recovery:{document:'RECOV-F5',source:'EX-F5',targetRoute:'复配加工',approvedReuse:10,ratio:0.5,reuseBasis:'接收工单投料比例',policy,material:'葡萄糖',solution:10,fraction:0.6,pure:6,baseConcentration:null,standardEquivalent:null,unit:'kg'}};
  s.batches.push(b);prepareStock(s,b);
  // Approved plan quantity 26 kg 葡萄糖: 20 kg fresh + 10 kg recovered solution at 60% (6 kg pure) fits; by solution mass it would not.
  s.workOrders.W1.approvedMaterials=[{item:'葡萄糖',qty:26,unit:'kg'}];issue('ISS-F5-RM',20);
  const base={org:s.organization,date:'2026-09-26',maker:'u1',fields:{工单:'W1'}};
  const reuse={...base,id:'ISS-F5-HS',lines:[{id:'L1',item:'回收母液',batch:'HS-F5',qty:10,unit:'kg'}]};s.docs[reuse.id]=reuse;issueMaterials(s,reuse);
  assert.equal(s.workOrders.W1.materialLots.at(-1).batch,'HS-F5','回收批按来源物料「葡萄糖」对照配方领用');
  for(const id of ['ISS-F5-RM','ISS-F5-HS'])s.docs[id].issueReceipt={status:'已签收',confirmedBy:'u1'};
  const report={...base,id:'EX-F5-HS',code:'EXEC',date:'2026-09-27',fields:{工单:'W1',产品:'生物多糖A',生产路线:'复配加工',实投数量:10,称量数量:10,工序产出量:8},lines:[{id:'L1',item:'回收母液',batch:'HS-F5',qty:10,output:8,phase:'混合'}]};
  s.docs[report.id]=report;consumeMaterials(s,report);
  assert.equal(s.workOrders.W1.materialLots.find(l=>l.batch==='HS-F5').used,10,'回收批可按配方投料报工');
});

// ---------- 复核第 1 轮（R1） ----------
// CST-09 R1（§14.4 U22）：界面录入领料／报工明细时，物料选项只有已发布物料，明细物料默认是配方用料「葡萄糖」，再选回收批。
// 保存时明细物料取回收批自身的物料身份（与种子批、委外发料同一做法），执行时与批次物料一致，并按来源物料对照配方。
function uiIssue(s,batch,qty){const made=create(s,modules,'ISS',maker);return {s:save(made.s,modules,made.id,{fields:{工单:plan,领用部门:'发酵车间',库位:'原料库 A-01',业务日期:'2026-10-05'},lines:[{...lineDefaults('issue'),item:'葡萄糖',batch,qty,returned:0}]},maker),id:made.id};}
test('CST-09 R1 U22 再投领料按界面方式录入（明细物料为配方用料「葡萄糖」、批次为回收批）：保存后取回收批身份，领料执行成功',()=>{
  const {s,batch}=released({ratio:0.2});
  const fits=uiIssue(s,batch,15);
  assert.equal(fits.s.docs[fits.id].lines[0].item,'回收母液','保存后明细物料取回收批身份');
  const done=runFull(fits.s,fits.id);
  assert.equal(done.batches.find(b=>b.id===batch).qty,5);
  const lot=done.workOrders[plan].materialLots.find(l=>l.batch===batch);assert.deepEqual([lot.item,lot.qty],['回收母液',15]);
  const over=uiIssue(s,batch,20);assert.throws(()=>runFull(over.s,over.id),/超过批准比例 0.2（口径：接收工单投料比例）/,'比例上限仍然有效');
});
test('CST-09 R1 U22 报工投料明细按界面方式引用回收批：保存后物料取回收批身份，与领料形成的材料批一致',()=>{
  const {s,batch}=released({ratio:0.2});
  const made=create(s,modules,'EXEC',maker);
  const saved=save(made.s,modules,made.id,{fields:{工单:plan},lines:[{...lineDefaults('execution'),item:'葡萄糖',batch,qty:10,output:8}]},maker);
  assert.equal(saved.docs[made.id].lines[0].item,'回收母液','报工明细物料取回收批身份，consumeMaterials 按同一身份找到领料材料批');
  const plain=save(made.s,modules,made.id,{fields:{工单:plan},lines:[{...lineDefaults('execution'),item:'葡萄糖',batch:'RM20260901',qty:10,output:8}]},maker);
  assert.equal(plain.docs[made.id].lines[0].item,'葡萄糖','普通原料批的明细物料不变');
});

// CST-03 R1：出库转出的跌价准备在出库未发生（门岗拒绝卸回）或货物退回（销售退回、未用余料退库）时随货物恢复。
const provisionLines=(s,source)=>s.vouchers.filter(v=>v.source===source&&/跌价准备/.test(v.type)).flatMap(v=>v.lines);
const net=(lines,prefix)=>lines.filter(l=>l.account.startsWith(prefix)).reduce((n,l)=>n+Math.round((l.debit||0)*100)-Math.round((l.credit||0)*100),0);
function shippedToGate(qty){
  let {s,doc}=salesBase();for(const k of Object.keys(s.creditLimitsByPartner))s.creditLimitsByPartner[k]=100000000;s=provide(s,'FG20260901',2000);const o=newOrder(s,doc,qty);s=act(approveOrder(o.s,o.id),o.id,'execute',executor);
  const id=shipmentOf(s,o.id).id;s=act(withShipmentTrip(selectFixtureCompliance(s,id,{}),modules,id,{prefix:'F5R1'}),id,'submit',maker);s=act(s,id,'approve',reviewer);
  return {s:act(withShipmentWeighingReview(s,modules,id,{prefix:'F5R1'}),id,'execute'),id};
}
test('CST-03 R1 门岗拒绝后卸回：出库时转出的跌价准备恢复到原批次（借 6401、贷 1409），6401 不留贷方',()=>{
  let {s,id}=shippedToGate(4);const before=s.batches.find(b=>b.id==='FG20260901');
  assert.ok(inventoryProvisionAt(s,'FG20260901')<2000,'前置：出库转出部分准备');
  s=act(s,id,'returnShipmentGate',reviewer,{requestId:'F5R1-GATE-'+id,reason:'铅封号与出厂指令不一致',sealNumber:'F5R1-SEAL',reviewedAt:s.docs[id].date+'T10:40'});
  s=act(s,id,'confirmShipmentUnloadReturn',executor,{requestId:'F5R1-UNLOAD-'+id,reason:'按原批次、原数量卸回并复核交接'});
  assert.equal(s.docs[id].status,'已取消');assert.ok(s.batches.find(b=>b.id==='FG20260901').qty>before.qty,'前置：已卸回');
  assert.equal(inventoryProvisionAt(s,'FG20260901'),2000,'卸回后原批次准备恢复为出库前余额');
  const lines=provisionLines(s,id);assert.equal(net(lines,'6401'),0,'未发生的销售不得在 6401 留下准备转出贷方');assert.equal(net(lines,'1409'),0);
  assert.equal(gap(s),0,'1409 子账与总账一致');
  const events=s.inventoryImpairmentEvents.filter(e=>e.source===id),release=events.find(e=>e.kind==='转出'),restore=events.find(e=>e.kind==='恢复');
  assert.deepEqual([release.restoredBy,restore.reverses,restore.amount],[restore.id,release.id,-release.amount],'恢复事件与出库转出事件互相追溯');
  const again=act(s,id,'confirmShipmentUnloadReturn',executor,{requestId:'F5R1-UNLOAD-'+id,reason:'按原批次、原数量卸回并复核交接'});
  assert.equal(inventoryProvisionAt(again,'FG20260901'),2000,'重复卸回不重复恢复');
});
test('CST-03 R1 整批出库后门岗拒绝卸回：全部准备恢复，主营业务成本不被准备冲减',()=>{
  const qty=salesBase().s.batches.find(b=>b.id==='FG20260901').qty;let {s,id}=shippedToGate(qty);
  assert.equal(inventoryProvisionAt(s,'FG20260901'),0,'前置：整批出库转出全部准备');
  s=act(s,id,'returnShipmentGate',reviewer,{requestId:'F5R1-GATE-'+id,reason:'铅封号与出厂指令不一致',sealNumber:'F5R1-SEAL',reviewedAt:s.docs[id].date+'T10:40'});
  s=act(s,id,'confirmShipmentUnloadReturn',executor,{requestId:'F5R1-UNLOAD-'+id,reason:'按原批次、原数量卸回并复核交接'});
  assert.equal(inventoryProvisionAt(s,'FG20260901'),2000);assert.equal(net(provisionLines(s,id),'6401'),0);assert.equal(gap(s),0);
});
test('CST-03 R1 销售退回：退回部分的跌价准备随退货批恢复（借 6401、贷 1409），已售部分的转出保留',()=>{
  let {s,id}=shippedToGate(4);s=withShipmentGateRelease(s,modules,id,{prefix:'F5R1'});
  const ship=s.docs[id],line=ship.lines[0],released=line.provisionReleased;assert.ok(released>0,'前置：出库转出准备');
  const made=create(s,modules,'RET',maker);s=made.s;
  s=save(s,modules,made.id,{fields:{原发货单:id,批次:line.batch,原因:'客户部分退回',处理方式:'退货复检',退款金额:0},lines:[{id:'L1',batch:line.batch,sourceLine:line.id,qty:2,price:20}]},maker);
  s=act(act(act(s,made.id,'submit',maker),made.id,'approve',reviewer),made.id,'execute');
  const row=s.salesReturnLines.find(r=>r.source===made.id),restored=Math.round(released*2/4);
  assert.equal(inventoryProvisionAt(s,row.batch),restored,'退货批承接退回部分的准备');assert.equal(row.provisionRestored,restored);
  assert.equal(net(provisionLines(s,made.id),'6401'),restored,'退回部分的准备转出冲回 6401');assert.equal(net(provisionLines(s,made.id),'1409'),-restored);
  assert.equal(gap(s),0,'1409 子账与总账一致');
});
function researchIssue(s,qty,{date='2026-09-30'}={}){
  const origin=s.otherStock.find(r=>r.id===s.demoScenarios.other);
  s=otherStockAction(s,'request',{purpose:origin.purpose,source:origin.source,trial:origin.trial,trialLine:origin.trialLine,batch:'RM20260901',qty,date,reason:'F5R1 小试取样'},maker,modules);const id=s.otherStock.at(-1).id;
  s=otherStockAction(otherStockAction(s,'approve',{id},reviewer,modules),'execute',{id},executor,modules);return {s,id};
}
test('CST-03 R1 研发样品领用：跌价准备按比例转出，转出凭证带研发项目，研发成本按账面价值（成本减准备）记录',()=>{
  let s=provide(demoSeed(modules),'RM20260901',1000,{requestId:'F5R1-IMP-RD'});const b=s.batches.find(x=>x.id==='RM20260901'),expected=Math.round(1000*1/b.qty),gross=Math.round(b.cost/b.qty);
  const issued=researchIssue(s,1);s=issued.s;const r=s.otherStock.find(x=>x.id===issued.id);
  assert.equal(r.provisionReleased,expected,'其他领用转出准备');assert.equal(inventoryProvisionAt(s,'RM20260901'),1000-expected);assert.equal(gap(s),0);
  const lines=provisionLines(s,r.id);assert.deepEqual(lines.map(l=>[l.account.slice(0,4),Math.round((l.debit-l.credit)*100)]),[['1409',expected],['6602',-expected]]);
  assert.ok(lines.find(l=>l.account.startsWith('6602')).project===r.source,'准备转出的管理费用贷方计入同一研发项目');
  const event=s.researchCostEvents.find(e=>e.source===r.id);assert.equal(event.cost,r.cost-expected,'研发项目成本为账面价值');assert.equal(event.provisionReleased,expected);
  assert.ok(Math.abs(r.cost-gross)<=1,'前置：领用成本为批次毛成本');
});
test('CST-03 R1 未用余料退库：原领用转出的准备按退回比例恢复到退库批，退库批按原账面价值回到库存',()=>{
  let s=provide(demoSeed(modules),'RM20260901',1000,{requestId:'F5R1-IMP-RET'});const issued=researchIssue(s,2);s=issued.s;const origin=s.otherStock.find(x=>x.id===issued.id),released=origin.provisionReleased;
  assert.ok(released>0,'前置：领用转出准备');
  s=otherStockAction(s,'request',{purpose:'未用余料退库',origin:origin.id,source:origin.source,batch:origin.batch,qty:1,date:'2026-09-30',reason:'F5R1 未用样品退回'},maker,modules);const id=s.otherStock.at(-1).id;
  s=otherStockAction(otherStockAction(s,'approve',{id},reviewer,modules),'execute',{id},executor,modules);const r=s.otherStock.find(x=>x.id===id),restored=Math.round(released/2);
  assert.equal(r.provisionRestored,restored);assert.equal(inventoryProvisionAt(s,r.returnBatch),restored,'退库批承接退回部分的准备');
  const lines=provisionLines(s,id);assert.deepEqual(lines.map(l=>[l.account.slice(0,4),Math.round((l.debit-l.credit)*100)]),[['6602',restored],['1409',-restored]]);
  assert.equal(s.researchCostEvents.find(e=>e.source===id).cost,-(r.cost-restored),'研发项目按账面价值冲回');assert.equal(gap(s),0);
});
