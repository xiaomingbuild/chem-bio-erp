import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import * as store from '../src/erp-store.mjs';
import {registerPurchaseInvoice,invoiceMatchAction,purchaseExceptionAction,settlementPricing,settlementReceiptRows,purchaseReceiptRows} from '../src/domain/purchasing.mjs';
import {continuousComparisons} from '../src/domain/continuous-measurement.mjs';
import {treasuryAction} from '../src/domain/treasury.mjs';
import {prepareStock,inventoryStatus,holdStock} from '../src/domain/inventory.mjs';
import * as controls from '../src/domain/inventory-controls.mjs';
import {reconcileSubledgers} from '../src/domain/ledger.mjs';
import * as measurement from '../src/domain/receipt-measurement.mjs';
const reviewReceiptMeasurement=(...args)=>measurement.reviewReceiptMeasurement(...args);
import {demoSeed} from '../src/demo-state.mjs';
import {copyCustomerRestriction} from '../src/domain/partner-identity.mjs';
import {accountingPartnerReference,withAccountingPartners} from './accounting-fixtures.mjs';
import {withReceiptEvidence} from './helpers/receipt-fixture.mjs';
import {withInspectionPlanAndSample} from './helpers/inspection-fixture.mjs';
import {saveCountForReview} from './helpers/blind-count-fixture.mjs';
import {withProductionRouteEvidence} from './helpers/production-route-fixture.mjs';
import {withMrpGateReady} from './helpers/mrp-fixture.mjs';

// WP-FIX F7a（P2 业务规则：采购与仓储）：PUR-06、PUR-07、PUR-08、PUR-09、PUR-11、PUR-12、PUR-16、PUR-17、PUR-18。
// §14.4 U03、U18、U19、U34 的验收断言在 u-scenarios-purchase / u-scenarios-quality-production；本文件覆盖其余规则。
// 计量口径、收货容差、质价扣款规则属企业确认项 Q08：按 §7.1 为配置记录，演示为 SIM 记录，未确认时拦截并提示。
const modules=JSON.parse(fs.readFileSync(new URL('../src/modules.json',import.meta.url)));
const {seed,save,create,users}=store;
const [maker,reviewer,executor]=users;
const act=(s,id,type,user=executor,values={})=>store.command(s,modules,id,type,user,values);
const order='PO-202609-0001';
const approveAll=(s,k)=>{for(let n=0;s.docs[k].status==='待审核'&&n<6;n++){const p=s.docs[k].approvalPlan;s=act(s,k,'approve',users.find(u=>u.id===p.steps[p.index]),{reason:'通过'});}return s;};
const balance=(s,account)=>s.vouchers.filter(v=>v.status!=='已作废').flatMap(v=>v.lines).filter(l=>String(l.account).startsWith(account)).reduce((n,l)=>n+Math.round(l.debit*100)-Math.round(l.credit*100),0);
const withConfig=(state,type,key,content,status='有效')=>{const s=structuredClone(state);s.configuration=s.configuration.filter(r=>!(r.type===type&&r.key===key));s.configuration.push({id:'TEST-'+type+'-'+key,type,key,name:'F7a 测试配置',content,version:1,status,effective:'2026-01-01',org:s.organization,sourceKind:'演示资料',sourceConfirmed:false,evidence:'F7a 测试'});return s;};
function supplierConfirmed(s,id){const d=s.docs[id];s=act(s,id,'sendPO',executor);return act(s,id,'confirmPO',executor,{confirmedDate:d.fields['承诺交期'],quantities:Object.fromEntries(d.lines.map(l=>[l.id,Number(l.qty)]))});}
function receiptTask(state,qty,requestId){
  let s=supplierConfirmed(act(act(withReceiptEvidence(state,modules,order),order,'submit',maker),order,'approve',reviewer),order);
  s=act(s,order,'execute',executor,{requestId,quantities:{L1:qty}});
  const rcv=s.docs[s.docs[order].transferRequests[requestId].child].id;
  return {s:withReceiptEvidence(s,modules,rcv),rcv};
}
const receiveAll=(s,rcv,values={})=>act(act(act(s,rcv,'submit',maker,values),rcv,'approve',reviewer),rcv,'execute');

// ---------- PUR-06 收货四量 ----------
test('PUR-06 (WP-FIX F7a) 实收与毛皮净不一致时不拒收：四量分别保存，按 SIM 口径取结算量，差异进入计量复核',()=>{
  let {s,rcv}=receiptTask(seed(modules),10,'F7-RCV-1');
  s=save(s,modules,rcv,{fields:{毛重:35.2,皮重:25,发货量:10.3}},maker);
  s=receiveAll(s,rcv);const d=s.docs[rcv];
  assert.equal(d.status,'已完成');
  assert.deepEqual([d.measurementResult.发货量,d.measurementResult.净重,d.measurementResult.实收量,d.measurementResult.结算量],[10.3,10.2,10,10]);
  assert.equal(d.measurementReview?.status,'待计量复核');
  assert.deepEqual(d.measurementReview.differences.map(row=>row.quantity).sort(),['净重','发货量'].sort());
  assert.ok(d.measurementResult.basis?.rule,'结算量口径引用配置记录');
  // 计量差异待复核期间不能结算；独立复核确定结算量后才可结算。
  const set=Object.values(s.docs).find(x=>x.code==='SET'&&x.fields['收货单']===rcv);assert.ok(set,'实收生成结算草稿');
  assert.throws(()=>settlementPricing(s,set),/计量差异待复核/);
  assert.throws(()=>reviewReceiptMeasurement(s,{receipt:rcv,settlementQuantity:'净重',reason:'按地磅净重结算'},maker),/独立复核/);
  const reviewed=reviewReceiptMeasurement(s,{receipt:rcv,settlementQuantity:'净重',reason:'供方装车计量偏差，按地磅净重结算'},reviewer);
  assert.deepEqual([reviewed.docs[rcv].measurementReview.status,reviewed.docs[rcv].measurementResult.结算量],['已复核',10.2]);
  assert.doesNotThrow(()=>{try{settlementPricing(reviewed,reviewed.docs[set.id]);}catch(error){if(/计量差异/.test(error.message))throw error;}});
});
test('PUR-06 (WP-FIX F7a) 收货结算量口径待企业确认时，四量有差异的收货被拦截并提示（Q08）',()=>{
  let {s,rcv}=receiptTask(seed(modules),10,'F7-RCV-2');
  s=withConfig(s,'receiptMeasurementBasis','*',{settlementQuantity:'待企业确认',tolerancePercent:'待企业确认',basis:'待企业确认'});
  s=save(s,modules,rcv,{fields:{毛重:35.2,皮重:25}},maker);
  assert.throws(()=>receiveAll(s,rcv),/收货计量与结算量口径待企业确认（Q08）/);
});

// ---------- PUR-07 收货容差 ----------
function overReceipt(state,{percent,status}){
  let {s,rcv}=receiptTask(state,10,'F7-RCV-OVER');const total=s.docs[order].lines[0].qty;
  s=act(s,order,'execute',executor,{requestId:'F7-RCV-REST',quantities:{L1:Number(total)-10}});const rest=s.docs[s.docs[order].transferRequests['F7-RCV-REST'].child].id;
  s=withReceiptEvidence(s,modules,rest);s=receiveAll(s,rest);
  s=save(s,modules,rcv,{lines:s.docs[rcv].lines.map(l=>({...l,qty:10.4})),fields:{毛重:35.4,皮重:25}},maker);
  if(percent!==undefined)s=withConfig(s,'overShipmentTolerance','采购',{percent,basis:'F7a 收货容差'},status);
  return {s,rcv};
}
test('PUR-07 (WP-FIX F7a) 已批准收货容差内累计收货可超订单数量；超出容差仍拦截',()=>{
  const ok=overReceipt(seed(modules),{percent:5,status:'有效'});
  assert.equal(receiveAll(ok.s,ok.rcv).docs[ok.rcv].status,'已完成','容差5%内超收0.4');
  const tight=overReceipt(seed(modules),{percent:0.1,status:'有效'});
  assert.throws(()=>receiveAll(tight.s,tight.rcv),/累计收货超过订单基本数量.*已批准容差 0.1%/);
});
test('PUR-07 (WP-FIX F7a) 收货容差待企业确认（演示默认）时超订单收货被拦截并提示',()=>{
  const {s,rcv}=overReceipt(seed(modules),{});
  assert.ok(s.configuration.some(r=>r.type==='overShipmentTolerance'&&r.key==='采购'&&r.status==='待企业确认'),'演示数据须有待企业确认的收货容差记录');
  assert.throws(()=>receiveAll(s,rcv),/采购收发数量容差待企业确认（Q08/);
});

// ---------- PUR-08 只挂起争议行 ----------
const partnerSeed=()=>withAccountingPartners(seed(modules),[['演练供方','供应商']]);
function receipt(s,id,qty,price=20){
  const partner=accountingPartnerReference(s,'演练供方','供应商');s.docs[id]={id,code:'RCV',status:'已完成',org:s.organization,date:'2026-09-25',fields:{供应商:'演练供方',汇率:1,币种:'CNY'},lines:[{id:'L1',batch:id+'-B',item:'葡萄糖',unit:'kg',qty,price,receiptValue:Math.round(qty*price*100)}],...partner};
  const b={id:id+'-B',item:'葡萄糖',qty,unit:'kg',org:s.organization,quality:'待检',cost:Math.round(qty*price*100)};s.batches.push(b);prepareStock(s,b);
  s.estimates.push({source:id,supplier:'演练供方',org:s.organization,amount:b.cost,open:b.cost,...partner});
}
function twoLineInvoice(s){
  const d={id:'F7-INV',org:s.organization,date:'2026-09-28',maker:maker.id,fields:{发票号:'F7-INV',供应商:'演练供方',发票金额:'',汇率:1,币种:'CNY'},lines:[{id:'L1',item:'葡萄糖',unit:'kg',qty:100,price:20,tax:0},{id:'L2',item:'葡萄糖',unit:'kg',qty:100,price:21,tax:0}]};
  s.docs[d.id]=d;return registerPurchaseInvoice(s,d);
}
test('PUR-08 (WP-FIX F7a) 发票一行价差超容差：只挂起争议行，其余行照常匹配形成应付',()=>{
  let s=partnerSeed();receipt(s,'R1',100);receipt(s,'R2',100);const i=twoLineInvoice(s);
  s=invoiceMatchAction(s,{invoice:i.id,requestId:'F7-M',allocations:[{invoiceLine:'L1',receipt:'R1',receiptLine:'L1',qty:100},{invoiceLine:'L2',receipt:'R2',receiptLine:'L1',qty:100}]},executor);
  const invoice=s.invoices.find(x=>x.id===i.id),exception=s.purchaseMatchExceptions.at(-1);
  assert.deepEqual(exception.lines,['L2'],'差异记录只含争议行');assert.deepEqual(exception.allocations.map(a=>a.invoiceLine),['L2']);
  assert.equal(invoice.lines.find(l=>l.id==='L1').matched,100,'无争议行须照常匹配');assert.equal(invoice.lines.find(l=>l.id==='L2').matched,0);
  assert.equal(s.payables.find(p=>p.invoiceId===i.id)?.amount,200000,'无争议行形成应付');
  assert.equal(invoice.status,'部分匹配');assert.equal(invoice.disputeStatus,'争议行挂起');
  // 争议行可单独退回补正，不作废已匹配的整张发票。
  s=purchaseExceptionAction(s,'return',{exception:exception.id,reason:'第2行单价与暂估不符，退供方补正',date:'2026-09-29'},reviewer);
  const after=s.invoices.find(x=>x.id===i.id);
  assert.notEqual(after.status,'已作废');assert.equal(after.lines.find(l=>l.id==='L2').disputeReturned,true);assert.equal(after.lines.find(l=>l.id==='L1').matched,100);
});

// ---------- PUR-09 付款要求已核验账户 ----------
test('PUR-09 (WP-FIX F7a) 供应商没有已核验的账户版本时不能建立付款指令',()=>{
  let s=partnerSeed();const partner=accountingPartnerReference(s,'演练供方','供应商');
  s.published.find(p=>p.code==='BP'&&p.fields['主体名称']==='演练供方').fields['账户版本']='';
  s.payables.push({id:'AP-F7',source:'AP-F7-SRC',invoiceId:'INV-F7',supplier:'演练供方',amount:10000,open:10000,currency:'CNY',org:s.organization,date:'2026-09-25',...partner});
  const pay=state=>treasuryAction(state,'createPayment',{number:'F7-PAY',party:'演练供方',amount:10000,allocations:[{payable:'AP-F7',amount:10000}],date:'2026-09-28'},maker);
  assert.throws(()=>pay(s),/已核验的收款账户版本/);
  const verified=structuredClone(s);verified.published.find(p=>p.code==='BP'&&p.fields['主体名称']==='演练供方').fields['账户版本']='V1';
  assert.equal(pay(verified).paymentInstructions.at(-1).accountVersion,'V1');
});
test('PUR-09 (WP-FIX F7a) 付款单送审同样要求供应商存在已核验账户版本',()=>{
  let s=seed(modules);const pay=Object.values(s.docs).find(d=>d.code==='PAY');assert.ok(pay,'演示付款单');
  const supplier=pay.fields['供应商'];
  for(const p of s.published.filter(p=>p.code==='BP'&&p.fields['主体名称']===supplier))p.fields['账户版本']='';
  s=save(s,modules,pay.id,{fields:{账户版本:''}},maker);
  assert.throws(()=>act(s,pay.id,'submit',maker),/已核验的收款账户版本/);
});

// ---------- PUR-11 先卸后检隔离许可 ----------
test('PUR-11 (WP-FIX F7a) 先卸后检入正常库位须在送审时登记隔离接收许可；执行后货物按许可受控隔离',()=>{
  let {s,rcv}=receiptTask(seed(modules),10,'F7-RCV-ISO');
  s=save(s,modules,rcv,{lines:s.docs[rcv].lines.map(l=>({...l,location:'原料库 A-01'}))},maker);
  assert.throws(()=>receiveAll(s,rcv),/先卸后检.*隔离/);
  s=receiveAll(s,rcv,{unloadIsolation:{basis:'待检区满仓，经质量批准在 A-01 划线隔离',owner:'质量主管'}});
  const batch=s.batches.find(b=>b.originReceipt===rcv);
  assert.equal(s.docs[rcv].unloadIsolation.basis,'待检区满仓，经质量批准在 A-01 划线隔离');
  assert.ok(s.holds.some(h=>h.batch===batch.id&&h.active&&h.kind==='先卸后检隔离'),'正常库位的先卸后检货物须受控隔离');
  assert.equal(inventoryStatus(s,batch).available,0);
});
test('PUR-11 (WP-FIX F7a) 先卸后检入隔离库位（待检区）不需要另登许可',()=>{
  let {s,rcv}=receiptTask(seed(modules),10,'F7-RCV-QA');
  assert.equal(s.docs[rcv].lines[0].location,'待检区 A-02');
  assert.equal(receiveAll(s,rcv).docs[rcv].status,'已完成');
});

// ---------- PUR-12 让步按用途、产品或工单限定 ----------
const plan='PLAN-202609-0001';
function concession(scope,target){
  let s=seed(modules);const made=create(s,modules,'MRB',maker);s=made.s;const k=made.id;
  s=save(s,modules,k,{fields:{批次:'RM20260901',处置数量:100,处置方式:'让步',让步范围:scope,限定对象:target,限定客户:'',原因:'F7a 含量偏低',风险依据:'F7a 风险评估',让步安全结论:'不涉及禁售安全问题'},lines:[{id:'L1',batch:'RM20260901',qty:100,method:'让步',reason:'F7a'}]},maker);
  s=act(approveAll(act(withReceiptEvidence(s,modules,k),k,'submit',maker),k),k,'execute');
  s=act(s,k,'closeDisposition',reviewer,{requestId:'CLOSE-'+k,reason:'F7a 让步结案',qualityEvidence:'F7a',financialEvidence:'F7a',environmentEvidence:'F7a'});
  return {s,batch:s.batches.find(b=>b.parent==='RM20260901'||b.id.startsWith('RM20260901-R')&&b.quality==='让步放行'),mrb:k};
}
const approveProduction=(s,k)=>approveAll(act(withMrpGateReady(withProductionRouteEvidence(s,modules,k),modules,k),k,'submit',maker),k);
function issueFrom(s,batch){
  s=act(approveProduction(s,plan),plan,'execute');const issue=Object.values(s.docs).find(d=>d.code==='ISS'&&d.source===plan).id;
  s=save(s,modules,issue,{lines:s.docs[issue].lines.map(l=>({...l,batch:batch.id,qty:Math.min(Number(l.qty),batch.qty)}))},maker);
  return act(approveProduction(s,issue),issue,'execute');
}
test('PUR-12 (WP-FIX F7a) 原料让步可限定到工单：限定工单可领用投产，销售与其他用途不可用',()=>{
  const {s,batch}=concession('工单',plan);
  assert.deepEqual(batch.concession,{kind:'工单',target:plan,mrb:batch.concession.mrb});assert.equal(batch.customer,undefined);
  assert.equal(inventoryStatus(s,batch,{name:'华北食品配料有限公司'}).available,0,'限定工单的让步料不能销售');
  assert.equal(inventoryStatus(s,batch,{use:{workOrder:'PLAN-OTHER',product:'生物多糖A'}}).available,0);
  assert.equal(inventoryStatus(s,batch,{use:{workOrder:plan,product:'生物多糖A'}}).available,100);
  const issued=issueFrom(s,batch);assert.ok(issued.workOrders[plan].materialLots.some(l=>l.batch===batch.id),'限定工单的让步原料须能领用');
});
test('PUR-12 (WP-FIX F7a) 让步限定产品时按工单产品判断；仍可限定客户（原规则）',()=>{
  const product=concession('产品','生物多糖B');
  assert.equal(inventoryStatus(product.s,product.batch,{use:{workOrder:plan,product:'生物多糖A'}}).available,0);
  assert.match(inventoryStatus(product.s,product.batch,{use:{workOrder:plan,product:'生物多糖A'}}).reasons.join(''),/让步限定产品：生物多糖B/);
  assert.equal(inventoryStatus(product.s,product.batch,{use:{workOrder:plan,product:'生物多糖B'}}).available,100);
  assert.throws(()=>concession('工单',''),/让步须指定限定对象/);
});

// ---------- PUR-16 质价扣款按规则计算；许可按剩余量消费 ----------
const qcEvidence=(id,extra={})=>({样品编号:`SAMPLE-${id}`,检验结果来源:'LIMS结果引用（原型记录）',LIMS检验单号:`LIMS-${id}`,取样人:maker.name,取样时间:'2026-09-25T10:00',检验人:'李涛',检验完成时间:'2026-09-25T14:00',报告附件:`${id}-report.pdf`,报告版本:1,原始证据:`${id}-raw-record`,...extra});
function completedConcession(qty){
  let s=demoSeed(modules);const qc=s.docs['QC-202609-0003'],settlement=s.docs['SET-202609-0003'];
  delete qc.inspectionPlanContractVersion;qc.legacyQualityFlow='兼容';
  const quality=users.find(u=>u.role==='审核员'),finance=users.find(u=>u.role==='记账员');
  s=save(s,modules,qc.id,{fields:qcEvidence(qc.id),lines:qc.lines.map(l=>({...l,result:90}))},maker);
  s=act(act(act(s,qc.id,'submit',maker),qc.id,'approve',quality),qc.id,'execute',executor);
  const mrb=Object.values(s.docs).find(d=>d.code==='MRB'&&d.source===qc.id);
  s=save(s,modules,mrb.id,{fields:{处置数量:180,处置方式:'让步',原因:'TEST',限定客户:'华北食品配料有限公司',风险依据:'TEST',让步安全结论:'不涉及禁售安全问题'},lines:mrb.lines.map(l=>({...l,qty:180}))},maker);
  s=act(act(act(act(s,mrb.id,'submit',maker),mrb.id,'approve',quality),mrb.id,'approve',finance),mrb.id,'execute',executor);
  s=act(s,mrb.id,'closeDisposition',quality,{requestId:'CLOSE-'+mrb.id,reason:'F7a',qualityEvidence:'F7a',financialEvidence:'F7a',environmentEvidence:'F7a'});
  const disposition=s.docs[mrb.id],set=s.docs[settlement.id];
  set.fields['处置方式']='让步';set.fields['限定客户']=disposition.fields['限定客户'];copyCustomerRestriction(disposition,set);
  Object.assign(set.lines[0],{qualityDisposition:disposition.id,qty,price:10,deductionIndicator:'含量',deductionStart:0,deductionQty:qty,termsVersion:'TEST-QP-V1',deductionReason:'TEST'});
  return {s,set};
}
test('PUR-16 (WP-FIX F7a) 已发布质价扣款规则时，扣款金额按检验值命中的区间和受影响数量计算',()=>{
  const base=completedConcession(100);const item=base.set.lines[0].item;
  const s=withConfig(base.s,'qualityPriceTerms',`${item}:含量`,{item,indicator:'含量',tiers:[{low:85,high:95,boundary:'含下限不含上限',deduction:1},{low:95,high:100,boundary:'含下限不含上限',deduction:0}],basis:'F7a 质价条款：含量85%–95%每kg扣1元'});
  const set=structuredClone(s.docs[base.set.id]);Object.assign(set.fields,{合同扣减:0,让步扣减:0});
  set.lines[0].adjust=50;assert.throws(()=>settlementPricing(s,set),/质价扣款须按检验值与规则计算：应扣 100/);
  set.lines[0].adjust=100;assert.equal(settlementPricing(s,set).net,90000,'检验值90命中85–95区间，100kg×1元＝100元');
  const pending=withConfig(base.s,'qualityPriceTerms',`${item}:含量`,{item,indicator:'含量',tiers:[{low:85,high:95,boundary:'含下限不含上限',deduction:'待企业确认'}],basis:'待企业确认'});
  assert.throws(()=>settlementPricing(pending,set),/质价扣款规则待企业确认（Q08）/);
});
test('PUR-16 (WP-FIX F7a) 先检后卸部分卸货只消费许可的已收数量，剩余许可量保留',()=>{
  let s=seed(modules);
  s=save(s,modules,order,{fields:{收货模式:'先检后卸'}},maker);
  s=supplierConfirmed(act(act(withReceiptEvidence(s,modules,order),order,'submit',maker),order,'approve',reviewer),order);
  s=act(s,order,'execute',executor,{requestId:'F7-PRE',quantities:{L1:6.375}});
  const receipt=s.docs[s.docs[order].transferRequests['F7-PRE'].child];
  s=withReceiptEvidence(s,modules,receipt.id);s=save(s,modules,receipt.id,{fields:{卸货检验:'合格'}},maker);
  s=act(act(s,receipt.id,'submit',maker),receipt.id,'approve',reviewer);
  const arrival=s.arrivals.find(row=>row.receipt===receipt.id),qc=s.docs[arrival.inspection];
  s=withInspectionPlanAndSample(s,modules,qc.id,{prefix:'F7-PRE'});
  s=save(s,modules,qc.id,{fields:qcEvidence(qc.id),lines:s.docs[qc.id].lines.map(line=>({...line,result:97.625}))},maker);
  s=act(act(act(s,qc.id,'submit',maker),qc.id,'approve',reviewer),qc.id,'execute',executor);
  s=act(s,qc.id,'permitUnload',reviewer,{requestId:'F7-PERMIT',qty:5,reason:'F7a 允许卸货5kg'});
  s=save(s,modules,receipt.id,{fields:{皮重:28.375},lines:[{...s.docs[receipt.id].lines[0],qty:3}]},executor);
  s=act(s,receipt.id,'execute',executor);
  const permit=s.arrivals.find(row=>row.id===arrival.id).permit;
  assert.deepEqual([permit.usedQty,permit.remainingQty,permit.status],[3,2,'部分消费'],'部分卸货后许可被整份消费');
});

// ---------- PUR-17 超定额损耗转损失审批 ----------
function countWithQuota(quota){
  let s=seed(modules);const base=s.batches.find(b=>b.id==='RM20260901'),lot={...structuredClone(base),id:'F7-LOT',qty:100,cost:200000};delete lot.ranges;delete lot.rangeEnd;s.batches.push(lot);prepareStock(s,lot);
  const made=create(s,modules,'COUNT',maker),k=made.id;s=made.s;
  s=saveCountForReview(s,modules,k,{fields:{盘点范围:'F7',差异原因:'F7',定额损耗:quota},lines:[{id:'L1',batch:'F7-LOT',location:lot.location,actual:98,reason:'短少'}]},maker);
  return {s:act(act(act(s,k,'submit',maker),k,'approve',reviewer),k,'execute'),k};
}
test('PUR-17 (WP-FIX F7a) 盘亏2、定额1：定额内1进管理费用，超定额1转待处理财产损溢并待损失审批',()=>{
  const {s,k}=countWithQuota(1);
  assert.deepEqual([s.docs[k].excessLoss.qty,s.docs[k].excessLoss.value,s.docs[k].excessLoss.status],[1,2000,'待损失审批']);
  assert.equal(balance(s,'1901'),2000);assert.equal(balance(s,'6602'),2000);
});
test('PUR-17 (WP-FIX F7a) 超定额损失经独立审批后转入损失；经办人不能自批',()=>{
  const {s,k}=countWithQuota(1);
  assert.equal(typeof controls.countLossAction,'function');
  assert.throws(()=>controls.countLossAction(s,'approve',{count:k,classification:'非正常损失',reason:'F7a'},maker),/独立/);
  const done=controls.countLossAction(s,'approve',{count:k,classification:'非正常损失',reason:'盘点超定额，经调查为计量误差以外的非正常损失'},reviewer);
  assert.equal(done.docs[k].excessLoss.status,'已批准损失');assert.equal(balance(done,'1901'),0);assert.equal(balance(done,'6602'),4000);
});
test('PUR-17 (WP-FIX F7a) 未登记定额时不臆造定额：不计算超定额，盘亏按原规则入管理费用',()=>{
  const {s,k}=countWithQuota('');
  assert.equal(s.docs[k].excessLoss,undefined);assert.equal(balance(s,'1901'),0);assert.equal(balance(s,'6602'),4000);
  const summary=controls.countDifferenceSummary(s.docs[k].snapshot.lines,s.docs[k].snapshot.fields);assert.deepEqual([summary.quotaRegistered,summary.excess],[false,null]);
});

// ---------- WP-FIX F7a 独立复核第 1 轮 ----------
// R1-1 (PUR-16, U03)：部分卸货把许可记为“部分消费”后，放行校验仍只接受“已消费”，部分卸货的批次永远不能放行。
function preUnloadReceipt(unloadQty,tare){
  let s=seed(modules);
  s=save(s,modules,order,{fields:{收货模式:'先检后卸'}},maker);
  s=supplierConfirmed(act(act(withReceiptEvidence(s,modules,order),order,'submit',maker),order,'approve',reviewer),order);
  s=act(s,order,'execute',executor,{requestId:'F7-PRE',quantities:{L1:6.375}});
  const receipt=s.docs[s.docs[order].transferRequests['F7-PRE'].child];
  s=withReceiptEvidence(s,modules,receipt.id);s=save(s,modules,receipt.id,{fields:{卸货检验:'合格'}},maker);
  s=act(act(s,receipt.id,'submit',maker),receipt.id,'approve',reviewer);
  const arrival=s.arrivals.find(row=>row.receipt===receipt.id),qc=s.docs[arrival.inspection];
  s=withInspectionPlanAndSample(s,modules,qc.id,{prefix:'F7-PRE'});
  s=save(s,modules,qc.id,{fields:qcEvidence(qc.id),lines:s.docs[qc.id].lines.map(line=>({...line,result:97.625}))},maker);
  s=act(act(act(s,qc.id,'submit',maker),qc.id,'approve',reviewer),qc.id,'execute',executor);
  s=act(s,qc.id,'permitUnload',reviewer,{requestId:'F7-PERMIT',qty:5,reason:'F7a 允许卸货5kg'});
  s=save(s,modules,receipt.id,{fields:{皮重:tare},lines:[{...s.docs[receipt.id].lines[0],qty:unloadQty}]},executor);
  s=act(s,receipt.id,'execute',executor);
  return {s,receipt:receipt.id,arrival:arrival.id,qc:qc.id};
}
function releaseBatch(s,qc){
  const rel=Object.values(s.docs).find(doc=>doc.source===qc&&doc.code==='REL');assert.ok(rel,'检验合格后生成放行单');
  s=save(s,modules,rel.id,{fields:{批记录:'TEST-本批来料结果与收货核对',偏差结案:'TEST-无未结偏差'},lines:rel.lines.map(line=>({...line,pass:true,evidence:'TEST-许可与实收复核记录'}))},maker);
  return {s:act(act(act(s,rel.id,'submit',maker),rel.id,'approve',reviewer),rel.id,'execute',executor),rel:rel.id};
}
test('PUR-16 R1 U03 (WP-FIX F7a 复核第1轮) 先检后卸部分卸货（许可部分消费）后，实收批次仍可按原检验质量放行',()=>{
  const {s,arrival,qc}=preUnloadReceipt(3,28.375);
  assert.equal(s.arrivals.find(row=>row.id===arrival).permit.status,'部分消费');
  const stock=s.batches.find(b=>b.arrival===arrival);assert.equal(stock.quality,'合格待放行');
  const released=releaseBatch(s,qc).s;
  assert.equal(released.batches.find(b=>b.id===stock.id).quality,'已放行','部分卸货的批次须能放行');
});
test('PUR-16 R1 U03 (WP-FIX F7a 复核第1轮) 先检后卸整份许可消费后照常放行（对照）',()=>{
  const {s,arrival,qc}=preUnloadReceipt(5,26.375);
  assert.equal(s.arrivals.find(row=>row.id===arrival).permit.status,'已消费');
  const stock=s.batches.find(b=>b.arrival===arrival);
  assert.equal(releaseBatch(s,qc).s.batches.find(b=>b.id===stock.id).quality,'已放行');
});

// R1-2 (PUR-06, U18)：复核确定的结算量须被结算、发票匹配和结算草稿使用，而不是仍以实收量为上限。
test('PUR-06 R1 (WP-FIX F7a 复核第1轮) 复核按净重 10.2 结算：结算草稿、可结算余额与发票匹配余额均为 10.2，库存仍为实收 10',()=>{
  let {s,rcv}=receiptTask(seed(modules),10,'F7-RCV-R1');
  s=save(s,modules,rcv,{fields:{毛重:35.2,皮重:25,发货量:10.3}},maker);
  s=receiveAll(s,rcv);
  const set=Object.values(s.docs).find(x=>x.code==='SET'&&x.fields['收货单']===rcv).id;
  s=reviewReceiptMeasurement(s,{receipt:rcv,settlementQuantity:'净重',reason:'供方装车计量偏差，按地磅净重结算'},reviewer);
  const price=Number(s.docs[rcv].lines[0].price);
  assert.equal(s.batches.find(b=>b.originReceipt===rcv).qty,10,'库存按实物实收量');
  assert.deepEqual(s.docs[set].lines.map(l=>Number(l.qty)),[10.2],'结算草稿按复核结算量');
  assert.equal(settlementReceiptRows(s,s.docs[set])[0].available,10.2);
  assert.equal(purchaseReceiptRows(s).find(r=>r.receipt===rcv).remaining,10.2,'发票匹配余额按结算量');
  const pricing=settlementPricing(s,s.docs[set]);
  assert.deepEqual([pricing.rows[0].qty,pricing.net],[10.2,Math.round(10.2*price*100)]);
  // 按结算量 10.2 开票匹配（去掉订单质价条款，使发票可按收货匹配，F-AP-N04）：暂估（实收 10 的价值）全部核销，形成 10.2 的应付，差额进入入库价值调整。
  const r=s.docs[rcv],line=r.lines[0],invoice={id:'F7-INV-R1',org:r.org,date:'2026-09-30',maker:maker.id,fields:{发票号:'F7-INV-R1',供应商:r.fields['供应商'],发票金额:'',汇率:1,币种:'CNY'},lines:[{id:'L1',item:line.item,unit:'kg',qty:10.2,price,tax:0}]};
  s=structuredClone(s);s.docs[order].fields['质价条款']='';s.docs[invoice.id]=invoice;const registered=registerPurchaseInvoice(s,invoice);
  s=invoiceMatchAction(s,{invoice:registered.id,requestId:'F7-M-R1',allocations:[{invoiceLine:'L1',receipt:rcv,receiptLine:line.id,qty:10.2}]},executor);
  assert.equal(s.estimates.find(e=>e.source===rcv).open,0,'暂估全部核销');
  assert.equal(s.payables.find(p=>p.invoiceId===registered.id).amount,Math.round(10.2*price*100));
  assert.equal(purchaseReceiptRows(s).find(row=>row.receipt===rcv).remaining,0);
});
test('PUR-06 R1 U18 (WP-FIX F7a 复核第1轮) 罐液位净增 8 被登记为实收：复核按入罐量（罐增量＋同期出罐）10 结算',()=>{
  let {s,rcv}=receiptTask(seed(modules),8,'F7-RCV-U18');
  s=save(s,modules,rcv,{fields:{毛重:35,皮重:25,罐增量:8,同期出罐:2}},maker);
  s=receiveAll(s,rcv);
  assert.equal(s.docs[rcv].measurementReview.status,'待计量复核');
  s=reviewReceiptMeasurement(s,{receipt:rcv,settlementQuantity:'入罐量',reason:'本车入罐量为罐增量加同期出罐'},reviewer);
  const set=Object.values(s.docs).find(x=>x.code==='SET'&&x.fields['收货单']===rcv);
  assert.equal(s.docs[rcv].measurementResult.结算量,10);
  assert.deepEqual(set.lines.map(l=>Number(l.qty)),[10]);
  assert.equal(settlementPricing(s,set).rows[0].qty,10);
});
test('PUR-06 R1 (WP-FIX F7a 复核第1轮) 已发布口径为净重且差异在容差内：执行时直接按净重生成结算草稿，无需复核',()=>{
  let {s,rcv}=receiptTask(seed(modules),10,'F7-RCV-NET');
  s=withConfig(s,'receiptMeasurementBasis','*',{settlementQuantity:'净重',tolerancePercent:5,basis:'F7a 测试：按地磅净重结算，容差5%'});
  s=save(s,modules,rcv,{fields:{毛重:35.2,皮重:25}},maker);
  s=receiveAll(s,rcv);
  assert.equal(s.docs[rcv].measurementReview,undefined);assert.equal(s.docs[rcv].measurementResult.结算量,10.2);
  const set=Object.values(s.docs).find(x=>x.code==='SET'&&x.fields['收货单']===rcv);
  assert.deepEqual(set.lines.map(l=>Number(l.qty)),[10.2]);
  assert.equal(settlementPricing(s,set).rows[0].qty,10.2);
});

// R1-3 (PUR-11, U03)：许可下入正常库位的先卸后检隔离，在质量放行时随放行解除。
test('PUR-11 R1 U03 (WP-FIX F7a 复核第1轮) 先卸后检隔离冻结在质量放行时解除，批次可用',()=>{
  let {s,rcv}=receiptTask(seed(modules),10,'F7-RCV-ISO-R1');
  s=save(s,modules,rcv,{lines:s.docs[rcv].lines.map(l=>({...l,location:'原料库 A-01'}))},maker);
  s=receiveAll(s,rcv,{unloadIsolation:{basis:'待检区满仓，经质量批准在 A-01 划线隔离',owner:'质量主管'}});
  const batch=s.batches.find(b=>b.originReceipt===rcv),qc=Object.values(s.docs).find(d=>d.code==='QC'&&d.source===rcv);
  s=withInspectionPlanAndSample(s,modules,qc.id,{prefix:'F7-ISO'});
  s=save(s,modules,qc.id,{fields:qcEvidence(qc.id),lines:s.docs[qc.id].lines.map(line=>({...line,result:(Number(line.low)+Number(line.high))/2}))},maker);
  s=act(act(act(s,qc.id,'submit',maker),qc.id,'approve',reviewer),qc.id,'execute',executor);
  assert.equal(s.batches.find(b=>b.id===batch.id).quality,'合格待放行');
  // 放行只解除先卸后检隔离；批次另有的人工冻结仍拦截放行。
  const manual=structuredClone(s);holdStock(manual,manual.batches.find(b=>b.id===batch.id),'F7-MANUAL',{qty:2,reason:'F7a 质量另行冻结',kind:'人工冻结'});
  assert.throws(()=>releaseBatch(manual,qc.id),/批次存在冻结，不能放行/);
  const released=releaseBatch(s,qc.id).s;
  assert.equal(released.batches.find(b=>b.id===batch.id).quality,'已放行');
  const hold=released.holds.find(h=>h.batch===batch.id&&h.kind==='先卸后检隔离');
  assert.equal(hold.active,false,'质量放行解除先卸后检隔离');assert.match(hold.releaseReason,/放行/);
  assert.equal(inventoryStatus(released,released.batches.find(b=>b.id===batch.id)).available,10);
});
// R1-7 (PUR-11)：送审、批准两个环节的提前拦截（preflight）单独覆盖。
test('PUR-11 R1 (WP-FIX F7a 复核第1轮) 先卸后检入正常库位而无隔离许可：送审即被拦截；许可缺失时批准也被拦截',()=>{
  let {s,rcv}=receiptTask(seed(modules),10,'F7-RCV-PRE');
  s=save(s,modules,rcv,{lines:s.docs[rcv].lines.map(l=>({...l,location:'原料库 A-01'}))},maker);
  assert.throws(()=>act(s,rcv,'submit',maker),/先卸后检的货物须入隔离库位/);
  const submitted=act(s,rcv,'submit',maker,{unloadIsolation:{basis:'待检区满仓，划线隔离',owner:'质量主管'}});
  assert.equal(submitted.docs[rcv].status,'待审核');
  const stripped=structuredClone(submitted);delete stripped.docs[rcv].unloadIsolation;
  assert.throws(()=>act(stripped,rcv,'approve',reviewer),/先卸后检的货物须入隔离库位/);
});

// R1-8 (PUR-17)：超定额损失审批人不得是盘点经办人或执行人（即使其具有审核员岗位）。
test('PUR-17 R1 (WP-FIX F7a 复核第1轮) 超定额损失审批人是盘点经办人或执行人时拒绝，即使其岗位为审核员',()=>{
  const {s,k}=countWithQuota(1);
  const asMaker=structuredClone(s);asMaker.docs[k].maker=reviewer.id;
  assert.throws(()=>controls.countLossAction(asMaker,'approve',{count:k,classification:'非正常损失',reason:'F7a'},reviewer),/独立/);
  const asExecutor=structuredClone(s);asExecutor.docs[k].excessLoss.executedBy=reviewer.id;
  assert.throws(()=>controls.countLossAction(asExecutor,'approve',{count:k,classification:'非正常损失',reason:'F7a'},reviewer),/独立/);
  assert.equal(controls.countLossAction(s,'approve',{count:k,classification:'非正常损失',reason:'独立审批'},reviewer).docs[k].excessLoss.status,'已批准损失');
});

// R1-4 (PUR-18, U34)：罐差对照只抵减同一罐组的罐间转移；其他罐组的转移只列示、不抵减。
test('PUR-18 R1 U34 (WP-FIX F7a 复核第1轮) 罐差对照只抵减本罐组的同期罐间转移，其他罐组的转移不抵减边界流入',()=>{
  const s={docs:{
    'TANK-1':{id:'TANK-1',code:'TANK',org:'ORG',status:'已完成',date:'2026-09-20',fields:{罐组:'连续装置罐组1',来源罐:'储罐 A',目标罐:'储罐 B'},tankCheck:{confirmedQty:20},lines:[]},
    'TANK-2':{id:'TANK-2',code:'TANK',org:'ORG',status:'已完成',date:'2026-09-21',fields:{罐组:'连续装置罐组2',来源罐:'储罐 C',目标罐:'储罐 D'},tankCheck:{confirmedQty:7},lines:[]}}};
  const primary={id:'L1',name:'DCS-01',start:100,end:130,inflow:0,outflow:5};
  const cont={org:'ORG',fields:{期间:'2026-09'},lines:[primary,{id:'L2',name:'罐差-连续装置罐组1',start:50,end:70,inflow:20,outflow:0},{id:'L3',name:'罐差',group:'连续装置罐组2',start:0,end:7,inflow:7,outflow:0},{id:'L4',name:'罐差-未注明罐组',start:0,end:1,inflow:1,outflow:0}]};
  const [own,explicit,unknown]=continuousComparisons(s,cont,primary,35);
  assert.deepEqual(own.tankTransfers.map(t=>t.document),['TANK-1']);assert.deepEqual([own.internalTransferQty,own.boundaryInflow],[20,0]);
  assert.deepEqual(explicit.tankTransfers.map(t=>t.document),['TANK-2']);assert.deepEqual([explicit.internalTransferQty,explicit.boundaryInflow],[7,0]);
  assert.deepEqual(unknown.tankTransfers,[]);assert.deepEqual([unknown.internalTransferQty,unknown.boundaryInflow],[0,1],'未注明罐组的罐差行不得抵减其他罐组的转移');
  assert.deepEqual(unknown.unmatchedTankTransfers.map(t=>t.document),['TANK-1','TANK-2'],'未对应罐组的同期转移列示待复核');
});
