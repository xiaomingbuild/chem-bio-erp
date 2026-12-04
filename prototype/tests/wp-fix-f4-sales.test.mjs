import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {seed,save,command,create,users} from '../src/erp-store.mjs';
import {salesAction,salesAdjustmentAction} from '../src/domain/sales.mjs';
import {treasuryAction} from '../src/domain/treasury.mjs';
import {orderChangeAction} from '../src/domain/order-changes.mjs';
import {closingChecks} from '../src/domain/ledger.mjs';
import {stockControl,holdStock} from '../src/domain/inventory.mjs';
import {refreshOrderGuarantee} from '../src/domain/order-state.mjs';
import {remaining} from '../src/domain/order-state.mjs';
import {hasCommercialConfigurationContract,previewPricePolicy} from '../src/domain/commercial-configuration.mjs';
import {prepareExistingMaterialCompliance,selectFixtureCompliance} from './helpers/compliance-fixture.mjs';
import {withShipmentTrip,withShipmentWeighingReview,withShipmentGateRelease} from './helpers/shipment-weighing-fixture.mjs';
import {withBusinessSubmissionEvidence} from './helpers/business-acceptance-fixture.mjs';
import {withProductionRouteEvidence} from './helpers/production-route-fixture.mjs';
import {withCleaningProductClassification,withInitialCleaningRelease} from './helpers/cleaning-prerequisite-fixture.mjs';
import {withMasterEvidence,withMasterReview} from './helpers/master-review-fixture.mjs';
import {withRecipeCountersign} from './helpers/recipe-countersign-fixture.mjs';

// WP-FIX F4（销售发运、信用与收入）：SAL-01、SAL-02、SAL-03、SAL-04、SAL-15。§14.4 原始数字：演示单价 20 元/kg，
// “订单120／回收60”“交付4、退回1、收入80”按元直接取值，系统内部以分记账。办理路径同 u-scenarios-sales-finance。
const modules=JSON.parse(fs.readFileSync(new URL('../src/modules.json',import.meta.url)));
const [maker,reviewer,executor]=users;
const act=(s,id,type,user=executor,values={})=>command(s,modules,id,type,user,values);
const customer='华北食品配料有限公司';
const shipmentOf=(s,so)=>Object.values(s.docs).filter(d=>d.source===so&&d.code==='SHIP').at(-1);
function salesBase(){const p=prepareExistingMaterialCompliance(seed(modules),{item:'生物多糖A',activity:'销售',date:'2026-09-25',use:'食品配料',market:'国内'});for(const k of Object.keys(p.s.creditLimitsByPartner))p.s.creditLimitsByPartner[k]=100000;return {s:p.s,doc:p.id};}
function newOrder(s,doc,qty){const made=create(s,modules,'SO',maker);s=made.s;const t=s.docs['SO-202609-0001'];s=save(s,modules,made.id,{fields:{...t.fields},lines:[{...t.lines[0],qty,price:20}]},maker);return {s:selectFixtureCompliance(s,made.id,{documents:[doc],use:'食品配料',market:'国内'}),id:made.id};}
function approveOrder(s,id){
  if(hasCommercialConfigurationContract(s.docs[id])){const preview=previewPricePolicy(s,s.docs[id]);s=save(s,modules,id,{pricePolicyPreview:preview,...(preview.evaluation.exceptionRequired?{commercialExceptionReason:'F4 场景价格例外依据'}:{})},maker);}
  return act(act(s,id,'submit',maker),id,'approve',reviewer);
}
function order(qty,values){let {s,doc}=salesBase();const o=newOrder(s,doc,qty);s=act(approveOrder(o.s,o.id),o.id,'execute',executor,values);return {s,so:o.id,doc};}
// 出库执行到“待门岗复核”。
function toGate(s,id){s=act(withShipmentTrip(selectFixtureCompliance(s,id,{}),modules,id,{prefix:'F4'}),id,'submit',maker);s=act(s,id,'approve',reviewer);return act(withShipmentWeighingReview(s,modules,id,{prefix:'F4'}),id,'execute');}
const gateValues=(s,id,suffix='')=>({requestId:'F4-GATE-'+id+suffix,reason:'门岗核对车辆、铅封与出厂指令',sealNumber:'F4-SEAL-'+id,releaseNumber:'F4-REL-'+id+suffix,reviewedAt:s.docs[id].date+'T10:40'});
const refuseAtGate=(s,id)=>act(s,id,'returnShipmentGate',reviewer,{...gateValues(s,id),releaseNumber:''});
const unload=(s,id)=>act(s,id,'confirmShipmentUnloadReturn',executor,{requestId:'F4-UNLOAD-'+id,reason:'原批次、数量交接核对一致'});
function shipAndDeliver(s,so,qty){const id=shipmentOf(s,so).id;s=withShipmentGateRelease(toGate(s,id),modules,id,{prefix:'F4'});const d=s.docs[id];s=salesAction(s,'delivery',{shipment:id,requestId:'DLV-'+id,date:d.date,evidence:'签收',lines:[{sourceLine:d.lines[0].id,qty:qty??d.lines[0].qty}]},executor);return {s,ship:id};}
function recognize(s,shipment,fields={}){const ar=Object.values(s.docs).find(d=>d.source===shipment&&d.code==='AR');s=save(s,modules,ar.id,{fields},maker);return {s:act(act(act(s,ar.id,'submit',maker),ar.id,'approve',reviewer),ar.id,'execute'),ar:ar.id};}

// SAL-01：§9.3“同一金额不并计”。订单 120 已确认收入、尚未收款；回收 60 后，未收的 60 仍须占用额度。
function recognizedOrder(){const {s:base,so}=order(6);const delivered=shipAndDeliver(base,so);const {s,ar}=recognize(delivered.s,delivered.ship);return {s,so,ar,ship:delivered.ship};}
test('SAL-01 (WP-FIX F4) 订单120已确认收入，经回款单回收60后未收的60仍占用信用',()=>{
  const {s,so,ar}=recognizedOrder();assert.equal(s.docs[so].credit,12000,'前置：订单信用占用120');
  const cash=Object.values(s.docs).find(d=>d.code==='CASH'&&d.fields['来源单']===ar);
  let paid=save(s,modules,cash.id,{fields:{银行流水:'SAL01-BANK',到账金额:60,核销金额:60}},maker);
  paid=act(act(act(paid,cash.id,'submit',maker),cash.id,'approve',reviewer),cash.id,'execute');
  assert.equal(paid.receivables.find(r=>r.source===ar).open,6000);
  assert.equal(paid.docs[so].credit,6000,'回收60后信用被释放两次，未收的60不再占用额度');
  assert.equal(paid.cashMatches.at(-1).creditReleased,6000,'核销记录的信用释放额只记一次');
});
test('SAL-01 (WP-FIX F4) 资金工作台直接核销：自动分配与核销只释放一次信用；冲回只恢复这一次',()=>{
  const {s:start,so}=recognizedOrder(),ar=start.receivables.at(-1);
  let s=treasuryAction(start,'incoming',{number:'SAL01-IN',customer,amount:6000,currency:'CNY',date:'2026-09-26',requestId:'SAL01-IN'},maker);
  s=treasuryAction(s,'clear',{requestId:'SAL01-CLR',date:'2026-09-26',rows:[{receivable:ar.id,fund:'SAL01-IN',amount:6000}]},executor);
  assert.equal(s.docs[so].credit,6000,'自动分配释放一次后核销又释放一次');
  const match=s.cashMatches.at(-1);
  s=treasuryAction(s,'requestUnclear',{match:match.id,amount:6000,date:'2026-09-27',reason:'核销有误'},maker);const r=s.clearingReversals.at(-1).id;
  s=treasuryAction(treasuryAction(s,'approveUnclear',{reversal:r},reviewer),'executeUnclear',{reversal:r},executor);
  // 因规则变更更新预期（WP-FIX F4 复核第 1 轮 SAL-01）：原预期 12000 把冲回后仍留在订单上的 60 预收保障又计入信用占用
  // （保障 60 + 信用 120 = 180，超过订单 120），违反 §9.3 三部分互斥；正确值为 120 − 60 = 6000。
  assert.equal(s.docs[so].credit,6000,'冲回后仍作保障的自动分配资金又计入信用占用');
});
test('SAL-01 (WP-FIX F4) 先分配预收60再核销该预收：分配时已释放的信用，核销不再释放',()=>{
  const {s:start,so}=recognizedOrder(),ar=start.receivables.at(-1);
  let s=treasuryAction(start,'incoming',{number:'SAL01-PRE',customer,amount:6000,currency:'CNY',date:'2026-09-26',requestId:'SAL01-PRE'},maker);
  s=treasuryAction(s,'allocate',{fund:'SAL01-PRE',order:so,amount:6000,source:'SAL01-A',requestId:'SAL01-A'},executor);
  assert.equal(s.docs[so].credit,6000,'前置：分配预收后信用占用60');
  s=treasuryAction(s,'clear',{requestId:'SAL01-CLR2',date:'2026-09-26',rows:[{receivable:ar.id,fund:'SAL01-PRE',amount:6000}]},executor);
  assert.equal(s.docs[so].credit,6000,'核销已分配预收再次释放信用');assert.equal(s.cashMatches.at(-1).creditReleased,0);
  const match=s.cashMatches.at(-1);
  s=treasuryAction(s,'requestUnclear',{match:match.id,amount:6000,date:'2026-09-27',reason:'核销有误'},maker);const r=s.clearingReversals.at(-1).id;
  s=treasuryAction(treasuryAction(s,'approveUnclear',{reversal:r},reviewer),'executeUnclear',{reversal:r},executor);
  assert.equal(s.docs[so].credit,6000,'冲回不恢复核销未释放的信用');
});

// WP-FIX F4 复核第 1 轮 SAL-01（v1.1 §9.3 保障金额 = 有效预收保障 + 经批准信用保障 + 待保障缺口，三部分按同一订单行互斥；
// §14.4 U08“同额信用预占释放，发货不再双占”）：核销冲回后自动分配的资金仍留在订单上作保障，信用只恢复到待保障缺口。
const guarantee=(s,so)=>({credit:s.docs[so].credit,pre:s.allocations.filter(a=>a.order===so).reduce((n,a)=>n+a.amount,0)});
function clearAndReverse(start,amount=6000,reversals=[6000]){
  const ar=start.receivables.at(-1);
  let s=treasuryAction(start,'incoming',{number:'SAL01R1-IN',customer,amount:6000,currency:'CNY',date:'2026-09-26',requestId:'SAL01R1-IN'},maker);
  s=treasuryAction(s,'clear',{requestId:'SAL01R1-CLR',date:'2026-09-26',rows:[{receivable:ar.id,fund:'SAL01R1-IN',amount}]},executor);
  const match=s.cashMatches.at(-1);
  for(const [i,n] of reversals.entries()){
    s=treasuryAction(s,'requestUnclear',{match:match.id,amount:n,date:'2026-09-27',reason:'核销有误 '+i},maker);const r=s.clearingReversals.at(-1).id;
    s=treasuryAction(treasuryAction(s,'approveUnclear',{reversal:r},reviewer),'executeUnclear',{reversal:r},executor);
  }
  return {s,match:s.cashMatches.find(m=>m.id===match.id)};
}
test('SAL-01 R1 (WP-FIX F4, U08) 订单120核销60后冲回：保障60与信用60互斥，合计不超过订单金额，与重算一致',()=>{
  const {s:start,so}=recognizedOrder();const {s}=clearAndReverse(start);
  const after=guarantee(s,so);assert.equal(after.pre,6000,'前置：自动分配的60仍作订单保障');
  assert.equal(after.credit+after.pre,12000,'冲回后同一金额同时计入预收保障和信用占用');
  const recomputed=structuredClone(s);refreshOrderGuarantee(recomputed,recomputed.docs[so]);
  assert.equal(s.docs[so].credit,recomputed.docs[so].credit,'冲回后的信用占用与按订单保障重算的结果不一致');
});
test('SAL-01 R1 (WP-FIX F4, U08) 分两次冲回（20、40）：每次都不把仍作保障的资金计入信用',()=>{
  const {s:start,so}=recognizedOrder();const {s,match}=clearAndReverse(start,6000,[2000,4000]);
  assert.equal(match.reversed,6000,'前置：两次冲回合计60');
  assert.equal(s.docs[so].credit,6000,'分次冲回累计恢复的信用超过待保障缺口');
});
test('SAL-01 R1 (WP-FIX F4, U08) 旧核销记录（无 creditReleased、当时已双重释放）：冲回只补回待保障缺口',()=>{
  const {s:start,so}=recognizedOrder();const ar=start.receivables.at(-1);
  let s=treasuryAction(start,'incoming',{number:'SAL01R1-OLD',customer,amount:6000,currency:'CNY',date:'2026-09-26',requestId:'SAL01R1-OLD'},maker);
  s=treasuryAction(s,'clear',{requestId:'SAL01R1-OLDCLR',date:'2026-09-26',rows:[{receivable:ar.id,fund:'SAL01R1-OLD',amount:6000}]},executor);
  // 模拟修复前的数据：核销记录没有 creditReleased，订单信用已被释放两次（0）。
  s=structuredClone(s);const match=s.cashMatches.at(-1);delete match.creditReleased;s.docs[so].credit=0;
  s=treasuryAction(s,'requestUnclear',{match:match.id,amount:6000,date:'2026-09-27',reason:'核销有误'},maker);const r=s.clearingReversals.at(-1).id;
  s=treasuryAction(treasuryAction(s,'approveUnclear',{reversal:r},reviewer),'executeUnclear',{reversal:r},executor);
  assert.equal(s.docs[so].credit,6000,'旧记录冲回后未收的60没有恢复占用，或多恢复了仍作保障的60');
});

// SAL-02：F-SHIP-X5“未执行释放占用”。门岗拒放并卸回后，订单剩余量恢复为可发，信用按订单保障重算。
test('SAL-02 (WP-FIX F4) 门岗拒放并卸回后，订单恢复为已批准，剩余量可再次发货',()=>{
  let {s,so}=order(4);const id=shipmentOf(s,so).id;assert.equal(s.docs[so].status,'已完成','前置：全部转单');
  s=unload(refuseAtGate(toGate(s,id),id),id);
  assert.equal(s.docs[id].status,'已取消');
  assert.equal(s.docs[so].status,'已批准','卸回后订单停在“已完成”');
  assert.equal(remaining(s,s.docs[so])[0].remaining,4,'卸回数量恢复为可发');
  assert.equal(s.docs[so].credit,8000,'未终止订单仍按订单金额占用信用');
  const again=act(s,so,'execute',executor,{requestId:'F4-RESHIP'});
  const next=shipmentOf(again,so);assert.notEqual(next.id,id,'卸回后不能再发货');assert.equal(next.lines[0].qty,4);
});
test('SAL-02 (WP-FIX F4) 已终止剩余量的订单：唯一发货被卸回后释放信用占用',()=>{
  let {s,so}=order(4,{quantities:{L1:3},requestId:'F4-PART'});const id=shipmentOf(s,so).id;
  s=orderChangeAction(s,'request',{order:so,kind:'终止未转数量',date:'2026-09-25',reason:'客户取消余量'},maker);const change=s.orderChanges.at(-1).id;
  s=orderChangeAction(orderChangeAction(s,'approve',{id:change},reviewer),'execute',{id:change},executor);
  assert.equal(s.docs[so].credit,6000,'前置：终止后按已转3 kg占用60');
  s=unload(refuseAtGate(toGate(s,id),id),id);
  assert.equal(s.docs[so].credit,0,'卸回后信用一直占用');
  assert.equal(s.docs[so].status,'已完成');
});

// SAL-03：v1.1 放行判定“出厂前再次校验”、F-SHIP-N08。门岗放行时重查批次的质量、冻结与召回状态。
const shippedBatch=(s,id)=>s.batches.find(b=>b.id===s.docs[id].lines[0].batch);
test('SAL-03 (WP-FIX F4) 待门岗复核期间批次改判不合格：门岗不能放行，须转待卸回',()=>{
  let {s,so}=order(4);const id=shipmentOf(s,so).id;s=toGate(s,id);
  shippedBatch(s,id).quality='不合格';
  assert.throws(()=>act(s,id,'reviewShipmentGate',reviewer,gateValues(s,id)),/不合格[\s\S]*待卸回|待卸回[\s\S]*不合格/,'已改判不合格的货仍放行出厂');
  const refused=refuseAtGate(s,id);assert.equal(refused.docs[id].status,'待卸回','拒绝放行转待卸回仍可办理');
});
test('SAL-03 (WP-FIX F4) 待门岗复核期间批次被冻结：门岗不能放行；未冻结时可放行',()=>{
  let {s,so}=order(4);const id=shipmentOf(s,so).id;s=toGate(s,id);const b=shippedBatch(s,id);
  assert.ok(b.qty>0,'前置：原批次仍有在库量');
  const frozen=stockControl(s,{batch:b.id,action:'freeze',ranges:structuredClone(b.ranges),reason:'疑似污染整批冻结'},executor);
  assert.throws(()=>act(frozen,id,'reviewShipmentGate',reviewer,gateValues(frozen,id)),/冻结/,'冻结批次的货仍放行出厂');
  const released=act(s,id,'reviewShipmentGate',reviewer,gateValues(s,id));assert.equal(released.docs[id].status,'已完成','对照：未冻结时正常放行');
});
// WP-FIX F4 复核第 1 轮 SAL-03（§14.4 U06“局部冻结30……其他70按原条件判定”）：出厂前复核只拦截针对整批的冻结。
// 车上的货已在出库时离开在库范围；仍在库的局部冻结、盘点冻结、外仓冻结、在管待复核只约束在库那部分，不阻断放行。
test('SAL-03 R1 (WP-FIX F4, U06) 待门岗复核期间在库余量局部冻结30 kg：车上的货照常放行',()=>{
  let {s,so}=order(4);const id=shipmentOf(s,so).id;s=toGate(s,id);const b=shippedBatch(s,id);
  assert.ok(b.qty>30,'前置：原批次在库量大于30');const start=b.ranges[0].start;
  const partial=stockControl(s,{batch:b.id,action:'freeze',ranges:[{start,end:start+30}],reason:'库位渗漏局部冻结'},executor);
  assert.equal(act(partial,id,'reviewShipmentGate',reviewer,gateValues(partial,id)).docs[id].status,'已完成','在库局部冻结拦截了车上的货');
  const one=stockControl(s,{batch:b.id,action:'freeze',ranges:[{start,end:start+1}],reason:'人工局部冻结1kg'},executor);
  assert.equal(act(one,id,'reviewShipmentGate',reviewer,gateValues(one,id)).docs[id].status,'已完成','1 kg 局部冻结拦截了车上的货');
});
test('SAL-03 R1 (WP-FIX F4, U06) 在库余量的盘点冻结、外仓冻结、在管待复核不阻断放行；效期冻结整批阻断',()=>{
  let {s,so}=order(4);const id=shipmentOf(s,so).id;s=toGate(s,id);
  for(const kind of ['盘点冻结','外仓冻结','在管待复核']){
    const t=structuredClone(s),b=shippedBatch(t,id);holdStock(t,b,'R1-'+kind,{ranges:structuredClone(b.ranges),reason:kind+' 在库余量',kind});
    assert.equal(act(t,id,'reviewShipmentGate',reviewer,gateValues(t,id)).docs[id].status,'已完成',kind+'只约束在库余量，却拦截了车上的货');
  }
  const t=structuredClone(s),b=shippedBatch(t,id);holdStock(t,b,'R1-EXP',{ranges:structuredClone(b.ranges),reason:'到期冻结整批',kind:'效期冻结'});
  assert.throws(()=>act(t,id,'reviewShipmentGate',reviewer,gateValues(t,id)),/冻结/,'整批效期冻结的货仍放行出厂');
});
function approveFull(s,k){s=withBusinessSubmissionEvidence(withProductionRouteEvidence(withCleaningProductClassification(s,modules,k),modules,k),modules,k);s=act(withMasterEvidence(s,modules,k),k,'submit',maker);while(s.docs[k].status==='待审核'){s=withMasterReview(s,modules,k);const p=s.docs[k].approvalPlan;s=act(s,k,'approve',users.find(u=>u.id===p.steps[p.index]));}return s;}
const runFull=(s,k)=>act(withInitialCleaningRelease(withRecipeCountersign(approveFull(s,k),modules,k),modules,k),k,'execute');
test('SAL-03 (WP-FIX F4) 待门岗复核期间批次进入召回：发货被标记，门岗不能放行，卸回的货进入召回冻结',()=>{
  let {s,so}=order(4);const id=shipmentOf(s,so).id;s=toGate(s,id);const batch=shippedBatch(s,id).id;
  const trace=create(s,modules,'TRACE',maker);s=save(trace.s,modules,trace.id,{fields:{批次:batch,新报告版本:Number(shippedBatch(trace.s,id).reportVersion||1)+1,改判原因:'F4 复验不合格'}},maker);
  s=runFull(s,trace.id);const recall=s.recalls.find(r=>r.source===trace.id);assert.ok(recall,'前置：召回已建立');
  assert.equal(s.docs[id].shipmentGate.recallHold?.recall,recall.id,'召回没有标记待门岗的发货');
  assert.throws(()=>act(s,id,'reviewShipmentGate',reviewer,gateValues(s,id)),/召回/,'进入召回的货仍放行出厂');
  s=unload(refuseAtGate(s,id),id);
  assert.equal(shippedBatch(s,id).freeze,shippedBatch(s,id).qty,'卸回的货进入召回冻结');
});

// SAL-04：F-CLOSE-N01。待门岗复核、待卸回的发货阻断数量截止。
function closeReady(s){const close='CLOSE-202609-0001';return {close,s:act(act(s,close,'submit',maker),close,'approve',reviewer)};}
test('SAL-04 (WP-FIX F4) 待门岗复核、待卸回的发货阻断数量截止与关账检查',()=>{
  let {s:base,so}=order(4);const id=shipmentOf(base,so).id;base=toGate(base,id);
  for(const s0 of [base,refuseAtGate(base,id)]){
    const {s,close}=closeReady(s0);
    assert.ok(!closingChecks(s,{period:'2026-09',org:s.docs[id].org}).find(r=>r.id==='physical').ok,'关账检查未列出'+s0.docs[id].status+'的发货');
    assert.throws(()=>act(s,close,'cutoff'),new RegExp(id),s0.docs[id].status+'的发货未阻断数量截止');
  }
  const released=closeReady(withShipmentGateRelease(base,modules,id,{prefix:'F4'}));
  assert.equal(act(released.s,released.close,'cutoff').periods['2026-09'].quantity,true,'对照：放行后可截止');
});

// SAL-15：§11.4、§14.4 U25。交付4 kg、退回1 kg后，可确认收入扣除已交付后退回的部分。
function returnAfterDelivery(){
  const {s:base,so}=order(4);const delivered=shipAndDeliver(base,so,4);let s=delivered.s;const shipment=s.docs[delivered.ship];
  const made=create(s,modules,'RET',maker);s=save(made.s,modules,made.id,{fields:{原发货单:shipment.id,批次:shipment.lines[0].batch,原因:'客户退回',处理方式:'退货复检'},lines:[{id:'L1',batch:shipment.lines[0].batch,sourceLine:shipment.lines[0].id,qty:1,price:20}]},maker);
  const before=s;s=act(withShipmentTrip(s,modules,made.id,{prefix:'F4'}),made.id,'submit',maker);s=act(act(s,made.id,'approve',reviewer),made.id,'execute');
  return {s,before,shipment:shipment.id,ret:made.id};
}
test('SAL-15 (WP-FIX F4) U25 交付4、退回1后不能再按80全额确认收入，按60可确认',()=>{
  const {s,shipment}=returnAfterDelivery();
  assert.throws(()=>recognize(s,shipment),/收入|退回/,'已退回的货仍可全额确认收入');
  assert.throws(()=>recognize(s,shipment,{收入金额:61}),/收入|退回/);
  assert.equal(recognize(s,shipment,{收入金额:60}).s.receivables.at(-1).amount,6000);
});
test('SAL-15 (WP-FIX F4) U25 收入送审批准后发生退回：原审批依据失效，须退回重审',()=>{
  const {before,shipment,ret}=returnAfterDelivery();
  const ar=Object.values(before.docs).find(d=>d.source===shipment&&d.code==='AR').id;
  let s=act(act(before,ar,'submit',maker),ar,'approve',reviewer);
  s=act(withShipmentTrip(s,modules,ret,{prefix:'F4'}),ret,'submit',maker);s=act(act(s,ret,'approve',reviewer),ret,'execute');
  assert.throws(()=>act(s,ar,'execute'),/退回重审/,'退回后仍按原批准的80确认收入');
});
test('SAL-15 (WP-FIX F4) U25 收入部分确认后退回：可确认额扣除退回与已确认部分，不能超额',()=>{
  const {s:base,so}=order(4);const delivered=shipAndDeliver(base,so,4);let {s,ar}=recognize(delivered.s,delivered.ship,{收入金额:40});
  const shipment=s.docs[delivered.ship];
  const made=create(s,modules,'RET',maker);s=save(made.s,modules,made.id,{fields:{原发货单:shipment.id,批次:shipment.lines[0].batch,原因:'客户退回',处理方式:'退货复检'},lines:[{id:'L1',batch:shipment.lines[0].batch,sourceLine:shipment.lines[0].id,qty:1,price:20}]},maker);
  s=act(withShipmentTrip(s,modules,made.id,{prefix:'F4'}),made.id,'submit',maker);s=act(act(s,made.id,'approve',reviewer),made.id,'execute');
  // 已确认40、退回20：剩余可确认 = 80 − 20（退回）− 40（已确认）= 20。
  const second=create(s,modules,'AR',maker);let next=save(second.s,modules,second.id,{fields:{销售订单:so,交付证据:shipment.id,收款权:'无条件应收',收入金额:40},lines:[{id:'L1',source:shipment.id,amount:40,right:'无条件应收'}]},maker);
  assert.throws(()=>act(act(next,second.id,'submit',maker),second.id,'approve',reviewer),/收入|退回/,'退回后仍可确认超过剩余的收入');
  next=save(next,modules,second.id,{fields:{收入金额:20}},maker);
  assert.equal(act(act(act(next,second.id,'submit',maker),second.id,'approve',reviewer),second.id,'execute').receivables.at(-1).amount,2000);
  assert.ok(ar);
});
test('SAL-15 (WP-FIX F4) U25 批准金额仍在可确认额内，批准后发生退回同样使审批依据失效',()=>{
  const {before,shipment,ret}=returnAfterDelivery();
  const ar=Object.values(before.docs).find(d=>d.source===shipment&&d.code==='AR').id;
  let s=act(act(save(before,modules,ar,{fields:{收入金额:20}},maker),ar,'submit',maker),ar,'approve',reviewer);
  s=act(withShipmentTrip(s,modules,ret,{prefix:'F4'}),ret,'submit',maker);s=act(act(s,ret,'approve',reviewer),ret,'execute');
  assert.throws(()=>act(s,ar,'execute'),/退回重审/,'退回未进入收入审批依据');
});
test('SAL-15 (WP-FIX F4) U25 全额确认后退回并办理未开票退货结算：可确认额为零，冲回部分不能再确认',()=>{
  const {s:base,so}=order(4);const delivered=shipAndDeliver(base,so,4);let {s,ar}=recognize(delivered.s,delivered.ship);const shipment=s.docs[delivered.ship];
  const made=create(s,modules,'RET',maker);s=save(made.s,modules,made.id,{fields:{原发货单:shipment.id,批次:shipment.lines[0].batch,原因:'客户退回',处理方式:'退货复检'},lines:[{id:'L1',batch:shipment.lines[0].batch,sourceLine:shipment.lines[0].id,qty:1,price:20}]},maker);
  s=act(withShipmentTrip(s,modules,made.id,{prefix:'F4'}),made.id,'submit',maker);s=act(act(s,made.id,'approve',reviewer),made.id,'execute');
  const receivable=s.receivables.find(r=>r.source===ar).id,payload={kind:'未开票退货结算',requestId:'F4-SETTLE',return:made.id,receivable,amount:20,date:'2026-09-28',reason:'退回1 kg 冲减收入'};
  s=salesAdjustmentAction(s,'request',payload,maker);const request=s.salesAdjustmentRequests.at(-1).id;
  s=salesAdjustmentAction(salesAdjustmentAction(s,'approve',{id:request},reviewer),'execute',{id:request},executor);
  assert.equal(s.receivables.find(r=>r.source===ar).netAmount-s.receivables.find(r=>r.source===ar).reversedNet,6000,'前置：净收入60');
  const second=create(s,modules,'AR',maker);const next=save(second.s,modules,second.id,{fields:{销售订单:so,交付证据:shipment.id,收款权:'无条件应收',收入金额:20},lines:[{id:'L1',source:shipment.id,amount:20,right:'无条件应收'}]},maker);
  assert.throws(()=>act(next,second.id,'submit',maker),/收入超过/,'退回冲减的收入被再次确认');
});
test('SAL-15 (WP-FIX F4) U25 确认40后退回3 kg、按退回结算冲回40：客户留下的1 kg（20）仍可确认，超出不可',()=>{
  const {s:base,so}=order(4);const delivered=shipAndDeliver(base,so,4);let {s,ar}=recognize(delivered.s,delivered.ship,{收入金额:40});const shipment=s.docs[delivered.ship];
  const made=create(s,modules,'RET',maker);s=save(made.s,modules,made.id,{fields:{原发货单:shipment.id,批次:shipment.lines[0].batch,原因:'客户退回',处理方式:'退货复检'},lines:[{id:'L1',batch:shipment.lines[0].batch,sourceLine:shipment.lines[0].id,qty:3,price:20}]},maker);
  s=act(withShipmentTrip(s,modules,made.id,{prefix:'F4'}),made.id,'submit',maker);s=act(act(s,made.id,'approve',reviewer),made.id,'execute');
  const receivable=s.receivables.find(r=>r.source===ar).id;
  s=salesAdjustmentAction(s,'request',{kind:'未开票退货结算',requestId:'F4-SETTLE3',return:made.id,receivable,amount:40,date:'2026-09-28',reason:'退回3 kg 冲减已确认收入'},maker);const request=s.salesAdjustmentRequests.at(-1).id;
  s=salesAdjustmentAction(salesAdjustmentAction(s,'approve',{id:request},reviewer),'execute',{id:request},executor);
  const second=create(s,modules,'AR',maker),draft=amount=>save(second.s,modules,second.id,{fields:{销售订单:so,交付证据:shipment.id,收款权:'无条件应收',收入金额:amount},lines:[{id:'L1',source:shipment.id,amount,right:'无条件应收'}]},maker);
  assert.throws(()=>act(draft(21),second.id,'submit',maker),/收入超过/);
  assert.equal(act(act(act(draft(20),second.id,'submit',maker),second.id,'approve',reviewer),second.id,'execute').receivables.at(-1).amount,2000,'按退回结算冲回的收入没有恢复为可确认');
});
test('SAL-15 (WP-FIX F4) U25 对照：退回的是未签收部分（交付3、退回1）时，已签收的60照常全额确认',()=>{
  const {s:base,so}=order(4);const delivered=shipAndDeliver(base,so,3);let s=delivered.s;const shipment=s.docs[delivered.ship];
  const made=create(s,modules,'RET',maker);s=save(made.s,modules,made.id,{fields:{原发货单:shipment.id,批次:shipment.lines[0].batch,原因:'客户拒收',处理方式:'退货复检'},lines:[{id:'L1',batch:shipment.lines[0].batch,sourceLine:shipment.lines[0].id,qty:1,price:20}]},maker);
  s=act(withShipmentTrip(s,modules,made.id,{prefix:'F4'}),made.id,'submit',maker);s=act(act(s,made.id,'approve',reviewer),made.id,'execute');
  assert.equal(s.salesReturnLines.at(-1).undeliveredQty,1,'前置：退回的是未签收部分');
  assert.equal(recognize(s,shipment.id,{收入金额:60}).s.receivables.at(-1).amount,6000,'未签收部分的退回被当作已交付退回扣减');
});
