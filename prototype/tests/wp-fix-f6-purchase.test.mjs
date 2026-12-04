import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {seed,save,create,command,users} from '../src/erp-store.mjs';
import {demoSeed} from '../src/demo-state.mjs';
import {configurationCommand} from '../src/domain/configuration.mjs';
import {budgetAction,budgetBalance} from '../src/domain/budget.mjs';
import {orderChangeAction} from '../src/domain/order-changes.mjs';
import {purchaseAdjustmentAction} from '../src/domain/purchase-adjustments.mjs';
import {purchaseExceptionAction,settlementPricing} from '../src/domain/purchasing.mjs';
import {copyCustomerRestriction} from '../src/domain/partner-identity.mjs';
import {inventoryStatus} from '../src/domain/inventory.mjs';
import {assetAction} from '../src/domain/assets.mjs';
import {withOutsourcingTrustee} from './helpers/production-fixtures.mjs';
import {withInvoiceTolerance} from './helpers/invoice-tolerance-fixture.mjs';
import {configSectionFor} from '../src/navigation.mjs';
import {commitBudgetOnOrderApproval,actualizeBudgetOnExecute,copyBudgetReference} from '../src/domain/budget.mjs';
import {budgetRequest,balance,convert,approveOrder,confirmOrder,receive,release,settle,invoice,childOf,approveAll} from './helpers/budget-purchase-fixture.mjs';

// WP-FIX F6 — 采购、预算与结算（PUR-01、PUR-02、PUR-13、PUR-14、PUR-03、PUR-04、PUR-05、PUR-20）。
// The §14.4 scenarios U26, U27 and U32 run their original numbers in u-scenarios-*.test.mjs; this file reproduces each
// issue through the real commands (request → order → receipt → inspection → release → settlement → invoice) and covers
// the configurable budget basis (§7.1, Q11): the basis comes only from a published configuration record.
const modules=JSON.parse(fs.readFileSync(new URL('../src/modules.json',import.meta.url)));
const [maker,reviewer,executor]=users;
const finance=users.find(u=>u.role==='记账员');
const act=(s,id,type,user=executor,values={})=>command(s,modules,id,type,user,values);
let request=0;
function publishConfiguration(state,{type,key,name,content,effective='2026-09-01'}){
  // A new version of the SIM record supersedes it (same scope, linked to the previous version).
  const previous=state.configuration.find(r=>r.type===type&&r.key===key&&r.org===state.organization&&r.status==='有效')?.id;
  const made=configurationCommand(state,'draft',{...(previous?{id:previous}:{}),type,key,name,org:state.organization,effective,evidence:'TEST 企业批准依据',sourceKind:'演示资料',content,requestId:'F6-CFG-'+ ++request},users[0]);let s=made.s;
  for(const [op,user] of [['simulate',users[0]],['submit',users[0]],['approve',users[1]],['publish',users[4]]])s=configurationCommand(s,op,{id:made.id,editRevision:s.configuration.find(r=>r.id===made.id).editRevision,requestId:'F6-CFG-'+ ++request},user).s;
  return s;
}
const basisRecord=(state,taxBasis)=>publishConfiguration(state,{type:'budgetBasis',key:'default',name:'TEST 项目预算口径',content:{taxBasis,basis:'TEST 企业批准的项目预算口径'}});
const amounts=b=>({occupied:b.occupied,committed:b.committed,actual:b.actual,available:b.available});
// A fully converted request and its approved, supplier-confirmed order.
function confirmedOrder(options={},{qty=100,edit}={}){
  let {s,version,compliance}=budgetRequest(modules,options);const converted=convert(s,modules,qty);s=converted.s;
  s=confirmOrder(approveOrder(s,modules,converted.po,compliance,{edit}),modules,converted.po);
  return {s,version,compliance,po:converted.po};
}
// …received, inspected, released and settled; the settlement's invoice is still a draft.
function settledOrder(options={},{qty=100,edit,settlement}={}){
  let {s,version,compliance,po}=confirmedOrder(options,{qty,edit});
  const received=receive(s,modules,po,qty);s=release(received.s,modules,received.rcv);
  const settled=settle(s,modules,received.rcv,settlement);
  return {s:settled.s,version,compliance,po,rcv:received.rcv,set:settled.set};
}
const deductionLine=(adjust)=>lines=>lines.map(l=>({...l,adjust,deductionIndicator:'含量',deductionStart:0,deductionQty:Number(l.qty),termsVersion:'TEST-QP-V1',deductionReason:'TEST 含量偏低质价扣减'}));

// ── PUR-01 ──────────────────────────────────────────────────────────────────────────────────────────────────────
test('WP-FIX PUR-01: 预算请购部分转单 60/100 后，订单批准、发出、供方确认后可以建立并完成收货',()=>{
  const {s,version,po}=confirmedOrder({}, {qty:60});
  assert.deepEqual(amounts(balance(s,version)),{occupied:80000,committed:120000,actual:0,available:800000},'承诺按订单金额，请购剩余 40 kg 仍占用');
  const {s:done,rcv}=receive(s,modules,po,60);
  assert.equal(done.docs[rcv].status,'已完成','部分转单的预算订单须能收货');
  assert.equal(done.docs[po].budgetReference.amount,s.docs[po].snapshot.budgetReference.amount,'送审冻结的预算引用金额不被批准动作改写');
});
test('WP-FIX PUR-01: 订单改价 20→18 后可以收货；请购全部转单且订单已承诺后释放请购剩余占用',()=>{
  const {s,version,po}=confirmedOrder({}, {edit:lines=>lines.map(l=>({...l,price:18}))});
  assert.deepEqual(amounts(balance(s,version)),{occupied:0,committed:180000,actual:0,available:820000},'请购完成后剩余占用 200 元释放');
  assert.equal(receive(s,modules,po,100).s.docs[po].status,'已完成');
});
test('WP-FIX PUR-01: 请购全部转单但订单尚未批准时保留请购占用（批准时仍可转为承诺）',()=>{
  let {s,version,compliance}=budgetRequest(modules);const {s:converted,po}=convert(s,modules,100);
  assert.deepEqual(amounts(balance(converted,version)),{occupied:200000,committed:0,actual:0,available:800000});
  assert.equal(approveOrder(converted,modules,po,compliance).docs[po].status,'已批准');
});

// ── PUR-02 ──────────────────────────────────────────────────────────────────────────────────────────────────────
const taxed=lines=>lines.map(l=>({...l,tax:13}));
test('WP-FIX PUR-02: 预算口径为含税（已发布配置）时，含税采购占用、承诺与实际同口径，应付过账后承诺清零',()=>{
  let {s,version,set}=settledOrder({state:basisRecord(seed(modules),'含税'),lines:taxed});
  assert.equal(balance(s,version).committed,226000,'承诺按含税 2260 元');
  const {s:done,ap}=invoice(s,modules,set);
  assert.equal(done.docs[ap].status,'已完成','含税应付须能过账');
  assert.deepEqual(amounts(balance(done,version)),{occupied:0,committed:0,actual:226000,available:774000});
});
test('WP-FIX PUR-02: 预算口径为不含税（演示 SIM 配置）时，含税发票按不含税金额记实际',()=>{
  const s0=seed(modules);const sim=s0.configuration.find(r=>r.type==='budgetBasis'&&r.status==='有效');
  assert.ok(sim&&sim.content.taxBasis==='不含税'&&/SIM/.test(sim.name+sim.evidence),'演示数据由带 SIM 标记的配置记录提供口径');
  let {s,version,set}=settledOrder({state:s0,lines:taxed});
  const {s:done,ap}=invoice(s,modules,set);
  assert.equal(done.docs[ap].status,'已完成');
  assert.deepEqual(amounts(balance(done,version)),{occupied:0,committed:0,actual:200000,available:800000});
});
test('WP-FIX PUR-02: 外币订单按汇率折人民币形成承诺，与人民币应付同口径',()=>{
  const usd=Object.assign(lines=>lines.map(l=>({...l,price:2.5})),{fields:{币种:'USD',汇率:8}});
  let {s,version,set}=settledOrder({}, {edit:usd});
  assert.equal(balance(s,version).committed,200000,'100 kg × 2.5 USD × 8 = 2000 元');
  const {s:done}=invoice(s,modules,set);
  assert.deepEqual(amounts(balance(done,version)),{occupied:0,committed:0,actual:200000,available:800000});
});
test('WP-FIX PUR-02: 项目预算口径是“业务规则”中的配置记录，须选择含税、不含税或待企业确认并填写依据',()=>{
  assert.equal(configSectionFor('budgetBasis'),'rules');
  assert.throws(()=>basisRecord(seed(modules),'按合同'),/含税、不含税或待企业确认/);
  assert.throws(()=>publishConfiguration(seed(modules),{type:'budgetBasis',key:'default',name:'TEST',content:{taxBasis:'含税',basis:''}}),/批准依据/);
});
test('WP-FIX PUR-02: 直接登记的发票实际（actualizeBudgetOnExecute）同样按版本口径计量：不含税口径不计税额',()=>{
  let {s,version}=budgetRequest(modules,{lines:taxed});const request=s.docs['PR-202609-0001'];request.status='已批准';
  const order=structuredClone(s.docs['PO-202609-0001']);Object.assign(order,{id:'PO-F6-DIRECT',source:request.id,status:'已批准',org:request.org,maker:maker.id,approvalPlan:null});order.lines=[{...order.lines[0],id:'L1',sourceLine:'L1',qty:100,price:20,tax:13}];copyBudgetReference(request,order);s.docs[order.id]=order;
  commitBudgetOnOrderApproval(s,order,reviewer);
  const invoiceDocument={...structuredClone(s.docs['AP-202609-0001']),id:'AP-F6-DIRECT',source:order.id,org:order.org,status:'已批准',budgetContractVersion:1,budgetReference:structuredClone(order.budgetReference),fields:{...s.docs['AP-202609-0001'].fields,发票金额:2260},lines:[{id:'L1',item:'葡萄糖',qty:100,price:20,tax:13,discount:0}]};s.docs[invoiceDocument.id]=invoiceDocument;
  actualizeBudgetOnExecute(s,invoiceDocument,executor);
  assert.deepEqual(amounts(balance(s,version)),{occupied:0,committed:0,actual:200000,available:800000});
});
test('WP-FIX PUR-02: 预算口径待企业确认时，新建预算版本与绑定被拦截并提示（Q11）',()=>{
  const pending=basisRecord(seed(modules),'待企业确认');
  assert.throws(()=>budgetAction(pending,'createVersion',{project:'P-Q11',name:'V1',effective:'2026-09-02',lines:[{id:'MAT',category:'材料',amount:100}],requestId:'Q11-1'},maker),/项目预算口径.*待企业确认.*Q11/);
  const missing=structuredClone(seed(modules));missing.configuration=missing.configuration.filter(r=>r.type!=='budgetBasis');
  assert.throws(()=>budgetAction(missing,'createVersion',{project:'P-Q11',name:'V1',effective:'2026-09-02',lines:[{id:'MAT',category:'材料',amount:100}],requestId:'Q11-2'},maker),/项目预算口径.*Q11/);
});
test('WP-FIX PUR-02: 预算口径在版本批准后变更不影响已建版本（口径随版本冻结）',()=>{
  let {s,version,set}=settledOrder({lines:taxed});
  s=basisRecord(s,'含税');
  const {s:done}=invoice(s,modules,set);
  assert.equal(balance(done,version).actual,200000,'沿用建版时的不含税口径');
  assert.equal(done.budgetVersions.find(v=>v.id===version).basis.taxBasis,'不含税');
});

// ── PUR-13 (§14.4 U32) ──────────────────────────────────────────────────────────────────────────────────────────
function completedConcession(settlementQty){
  let s=demoSeed(modules);const qc=s.docs['QC-202609-0003'],settlement=s.docs['SET-202609-0003'];
  delete qc.inspectionPlanContractVersion;qc.legacyQualityFlow='兼容';
  const quality=users.find(u=>u.role==='审核员');
  const evidence={样品编号:`SAMPLE-${qc.id}`,检验结果来源:'LIMS结果引用（原型记录）',LIMS检验单号:`LIMS-${qc.id}`,取样人:maker.name,取样时间:'2026-09-25T10:00',检验人:'李涛',检验完成时间:'2026-09-25T14:00',报告附件:`${qc.id}-report.pdf`,报告版本:1,原始证据:`${qc.id}-raw-record`};
  s=save(s,modules,qc.id,{fields:evidence,lines:qc.lines.map(l=>({...l,result:90}))},maker);
  s=act(act(act(s,qc.id,'submit',maker),qc.id,'approve',quality),qc.id,'execute');
  const mrb=Object.values(s.docs).find(d=>d.code==='MRB'&&d.source===qc.id);
  s=save(s,modules,mrb.id,{fields:{处置数量:180,处置方式:'让步',原因:'TEST',限定客户:'华北食品配料有限公司',风险依据:'TEST',让步安全结论:'不涉及禁售安全问题'},lines:mrb.lines.map(l=>({...l,qty:180}))},maker);
  s=act(act(act(act(s,mrb.id,'submit',maker),mrb.id,'approve',quality),mrb.id,'approve',finance),mrb.id,'execute');
  s=act(s,mrb.id,'closeDisposition',quality,{requestId:'CLOSE-'+mrb.id,reason:'F6',qualityEvidence:'F6',financialEvidence:'F6',environmentEvidence:'F6'});
  const disposition=s.docs[mrb.id],set=s.docs[settlement.id];
  set.fields['处置方式']='让步';set.fields['限定客户']=disposition.fields['限定客户'];copyCustomerRestriction(disposition,set);
  Object.assign(set.lines[0],{qualityDisposition:disposition.id,qty:settlementQty,price:10,deductionIndicator:'含量',deductionStart:0,deductionQty:settlementQty,termsVersion:'TEST-QP-V1',deductionReason:'TEST'});
  return {s,set,disposition};
}
test('WP-FIX PUR-13 U32: 行级质价扣款与让步共用同一指标互斥键：让步只补未补偿净差',()=>{
  const {s,set}=completedConcession(100);
  set.lines[0].adjust=60;Object.assign(set.fields,{合同扣减:0,让步扣减:100,让步扣减依据:'U32'});
  assert.equal(settlementPricing(s,set).net,90000,'行级已扣 60，让步 100 只再扣 40');
  set.lines[0].adjust=150;
  assert.equal(settlementPricing(s,set).net,85000,'行级扣款已超过让步金额时让步不再扣');
});
test('WP-FIX PUR-13 U32: 行级扣款指标与让步的不合格指标不同，是两项缺陷，仍分别计扣',()=>{
  const {s,set}=completedConcession(100);
  const other=s.docs['QC-202609-0003'].lines.find(l=>l.item!=='含量'&&l.id!=='含量');
  if(!other)return;
  Object.assign(set.lines[0],{adjust:100,deductionIndicator:other.item});Object.assign(set.fields,{合同扣减:0,让步扣减:100,让步扣减依据:'U32'});
  assert.equal(settlementPricing(s,set).net,80000);
});
function executedSettlement(){
  const {s:base,set}=completedConcession(100);
  Object.assign(set.fields,{合同扣减:100,让步扣减:0});
  return {s:act(act(act(base,set.id,'submit',maker),set.id,'approve',finance),set.id,'execute'),id:set.id};
}
test('WP-FIX PUR-13 U32: 结算修订先冲后替：原发票未过账时作废原发票草稿，原结算标记已替代，替代草稿承接同一实收行',()=>{
  let {s,id}=executedSettlement();const ap=childOf(s,id,'AP');assert.ok(ap);
  assert.throws(()=>act(s,id,'reviseSettlement',maker,{requestId:'F6-REV'}),/修订原因/);
  s=act(s,id,'reviseSettlement',maker,{requestId:'F6-REV',reason:'让步批准后替换结算版本'});
  const old=s.docs[id],replacement=s.docs[old.revision.replacement];
  assert.equal(old.status,'已替代');assert.equal(s.docs[ap].status,'已取消','原结算的发票草稿作废');
  assert.equal(replacement.code,'SET');assert.equal(replacement.status,'草稿');assert.equal(replacement.revisionOf,id);
  assert.equal(replacement.fields['收货单'],old.fields['收货单']);
  const again=act(s,id,'reviseSettlement',maker,{requestId:'F6-REV',reason:'让步批准后替换结算版本'});
  assert.equal(Object.values(again.docs).filter(d=>d.revisionOf===id).length,1,'同一修订请求只生成一个替代版本');
  // The superseded version no longer reserves the receipt quantity or its deduction range.
  const next=again.docs[replacement.id];Object.assign(next.fields,{合同扣减:0,让步扣减:100,让步扣减依据:'U32 替换'});
  assert.equal(settlementPricing(again,next).net,90000);
});
test('WP-FIX PUR-13 U32: 原结算已形成应付时，须先红冲原发票才能修订',()=>{
  let {s,id}=executedSettlement();const ap=childOf(s,id,'AP');
  s=save(s,modules,ap,{fields:{发票号:'F6-PI-U32',到期日:'2026-10-31'}},maker);
  s=act(approveAll(act(s,ap,'submit',maker),modules,ap),ap,'execute');
  assert.ok(s.payables.some(p=>p.source===ap&&p.amount>0));
  assert.throws(()=>act(s,id,'reviseSettlement',maker,{requestId:'F6-REV2',reason:'替换'}),/先.*红冲/);
});

// ── PUR-14 (§14.4 U26) ──────────────────────────────────────────────────────────────────────────────────────────
function outsourcing(){
  let s=withOutsourcingTrustee(seed(modules),modules);const k='OUT-202609-0001',line=s.docs[k].lines[0];
  s=save(s,modules,k,{fields:{加工费:600,批准损耗:10},lines:[{...line,sent:100,received:60,remaining:30,loss:10}]},maker);
  s=act(approveAll(act(s,k,'submit',maker),modules,k),k,'execute');
  return {s,k,outside:s.docs[k].lines[0].outsideBatch};
}
test('WP-FIX PUR-14 U26: 余料分次收回：收回 20 后任务仍在外，再收回 10 后完成；收回批承接在外成本并待检',()=>{
  let {s,k,outside}=outsourcing();
  assert.equal(s.docs[k].status,'委外在外');
  const cost=s.batches.find(b=>b.id===outside).cost;
  s=act(s,k,'receiveOutsourcing',executor,{requestId:'F6-BACK-1',batch:outside,qty:20});
  assert.equal(s.docs[k].status,'委外在外');assert.equal(s.batches.find(b=>b.id===outside).qty,10);
  const first=s.docs[k].outsourcingEvents.find(e=>e.requestId==='F6-BACK-1');
  const back=s.batches.find(b=>b.id===first.outputBatch);
  assert.deepEqual([back.qty,back.quality,back.item],[20,'待检','葡萄糖']);
  assert.ok(Object.values(s.docs).some(d=>d.code==='QC'&&d.fields['批次']===back.id),'收回批须检验');
  s=act(s,k,'receiveOutsourcing',executor,{requestId:'F6-BACK-2',batch:outside,qty:10});
  assert.equal(s.docs[k].status,'已完成');assert.equal(inventoryStatus(s,s.batches.find(b=>b.id===outside)).qty,0);
  const total=s.docs[k].outsourcingEvents.filter(e=>e.kind==='收回').reduce((n,e)=>n+e.value,0);
  assert.equal(total,cost,'两次收回合计承接全部在外成本');
});
test('WP-FIX PUR-14 U26: 加工成其他产品时余料记为已耗用，产出批使用产出物料并承接成本',()=>{
  let {s,k,outside}=outsourcing();const cost=s.batches.find(b=>b.id===outside).cost;
  assert.throws(()=>act(s,k,'receiveOutsourcing',executor,{requestId:'F6-OTHER-0',batch:outside,qty:30,outputItem:'生物多糖A'}),/产出数量/);
  s=act(s,k,'receiveOutsourcing',executor,{requestId:'F6-OTHER',batch:outside,qty:30,outputItem:'生物多糖A',outputQty:12});
  const event=s.docs[k].outsourcingEvents.find(e=>e.requestId==='F6-OTHER'),out=s.batches.find(b=>b.id===event.outputBatch);
  assert.deepEqual([event.consumed,out.item,out.qty,out.cost],[30,'生物多糖A',12,cost]);
  assert.equal(s.docs[k].status,'已完成');
});
test('WP-FIX PUR-14 U26: 全部发出加工、后续以其他产品收回：加工费随收回形成受托方应付并计入产出批',()=>{
  let s=withOutsourcingTrustee(seed(modules),modules);const k='OUT-202609-0001',line=s.docs[k].lines[0];
  s=save(s,modules,k,{fields:{加工费:0,批准损耗:10},lines:[{...line,sent:100,received:0,remaining:90,loss:10}]},maker);
  s=act(approveAll(act(s,k,'submit',maker),modules,k),k,'execute');
  assert.equal(s.docs[k].status,'委外在外');
  const outside=s.docs[k].lines[0].outsideBatch,cost=s.batches.find(b=>b.id===outside).cost;
  s=act(s,k,'receiveOutsourcing',executor,{requestId:'F6-FEE',batch:outside,qty:90,outputItem:'生物多糖A',outputQty:40,fee:600});
  const event=s.docs[k].outsourcingEvents.find(e=>e.requestId==='F6-FEE'),out=s.batches.find(b=>b.id===event.outputBatch);
  assert.deepEqual([out.item,out.qty,out.cost,event.consumed,event.fee],['生物多糖A',40,cost+60000,90,60000]);
  const payable=s.payables.find(p=>p.id===event.payable);assert.deepEqual([payable.source,payable.amount,payable.supplier],[k,60000,s.docs[k].fields['受托方']]);
  assert.ok(s.vouchers.some(v=>v.source===k&&v.type==='委外费用'&&v.sourceEvent===event.id+':FEE'));
  assert.equal(s.docs[k].status,'已完成');
});
test('WP-FIX PUR-14 U26: 收回数量超过在外余料或不是本单在外批次时被拒；同一请求只记一次',()=>{
  let {s,k,outside}=outsourcing();
  assert.throws(()=>act(s,k,'receiveOutsourcing',executor,{requestId:'F6-OVER',batch:outside,qty:31}),/超过在外余料/);
  assert.throws(()=>act(s,k,'receiveOutsourcing',executor,{requestId:'F6-WRONG',batch:'RM20260901',qty:1}),/不是本委外单的在外余料/);
  assert.throws(()=>act(s,k,'receiveOutsourcing',maker,{requestId:'F6-ROLE',batch:outside,qty:1}),/执行/);
  s=act(s,k,'receiveOutsourcing',executor,{requestId:'F6-ONCE',batch:outside,qty:5});
  const again=act(s,k,'receiveOutsourcing',executor,{requestId:'F6-ONCE',batch:outside,qty:5});
  assert.equal(again.batches.find(b=>b.id===outside).qty,25);
  assert.throws(()=>act(s,k,'receiveOutsourcing',executor,{requestId:'F6-ONCE',batch:outside,qty:6}),/同一收回请求/);
});
test('WP-FIX PUR-14 U26: 损耗随收回登记，累计不超过批准损耗',()=>{
  let {s,k,outside}=outsourcing();
  assert.throws(()=>act(s,k,'receiveOutsourcing',executor,{requestId:'F6-LOSS-X',batch:outside,qty:29,loss:1}),/批准损耗/,'发出时已用满批准损耗 10');
  const wider=structuredClone(s);wider.docs[k].fields['批准损耗']=12; // a wider approved allowance (state edited for the probe)
  const done=act(wider,k,'receiveOutsourcing',executor,{requestId:'F6-LOSS',batch:outside,qty:28,loss:2});
  const event=done.docs[k].outsourcingEvents.find(e=>e.requestId==='F6-LOSS');
  assert.deepEqual([event.qty,event.loss,done.docs[k].status],[28,2,'已完成']);
  assert.ok(done.vouchers.some(v=>v.source===k&&v.type==='委外批准损耗'&&v.sourceEvent===event.id),'收回时的损耗单独入账');
});

// ── PUR-03 ──────────────────────────────────────────────────────────────────────────────────────────────────────
test('WP-FIX PUR-03: 供方拒绝订单后，承诺释放并恢复请购占用',()=>{
  let {s,version,compliance}=budgetRequest(modules);const {s:converted,po}=convert(s,modules,100);
  s=confirmOrder(approveOrder(converted,modules,po,compliance),modules,po,{L1:0});
  assert.equal(s.docs[po].status,'已取消');
  assert.deepEqual(amounts(balance(s,version)),{occupied:200000,committed:0,actual:0,available:800000});
});
function changeOrder(s,payload){
  s=orderChangeAction(s,'request',{date:'2026-09-30',reason:'TEST 变更依据',...payload},maker);const id=s.orderChanges.at(-1).id;
  return orderChangeAction(orderChangeAction(s,'approve',{id},reviewer),'execute',{id},executor);
}
test('WP-FIX PUR-03: 订单数量变更 100→60 后，减少部分的承诺退回请购占用',()=>{
  let {s,version,po}=confirmedOrder();
  s=changeOrder(s,{order:po,kind:'数量与交期变更',quantities:{L1:60},due:'2026-10-08'});
  assert.deepEqual(amounts(balance(s,version)),{occupied:80000,committed:120000,actual:0,available:800000});
});
test('WP-FIX PUR-03: 终止订单未转数量并完成收票后，释放剩余承诺；请购剩余恢复占用',()=>{
  let {s,version,po}=confirmedOrder();
  const received=receive(s,modules,po,60);s=release(received.s,modules,received.rcv);
  s=changeOrder(s,{order:po,kind:'终止未转数量'});
  assert.deepEqual(amounts(balance(s,version)),{occupied:80000,committed:120000,actual:0,available:800000});
  const settled=settle(s,modules,received.rcv);s=invoice(settled.s,modules,settled.set).s;
  assert.deepEqual(amounts(balance(s,version)),{occupied:80000,committed:0,actual:120000,available:800000});
});
test('WP-FIX PUR-03: 请购剩余经独立审批终止后释放剩余占用，终止后不能再扩大订单',()=>{
  let {s,version,compliance}=budgetRequest(modules);const {s:converted,po}=convert(s,modules,60);
  s=approveOrder(converted,modules,po,compliance);
  s=changeOrder(s,{order:'PR-202609-0001',kind:'终止未转数量'});
  assert.equal(s.docs['PR-202609-0001'].status,'已完成');assert.equal(s.docs['PR-202609-0001'].execution,'未转数量已终止');
  assert.deepEqual(amounts(balance(s,version)),{occupied:0,committed:120000,actual:0,available:880000});
  s=confirmOrder(s,modules,po);
  assert.throws(()=>changeOrder(s,{order:po,kind:'数量与交期变更',quantities:{L1:80},due:'2026-10-08'}),/请购/);
});
test('WP-FIX PUR-03: 结算质价扣款后，订单收票完成时释放扣款部分承诺',()=>{
  let {s,version,set}=settledOrder({}, {settlement:{fields:{让步扣减依据:'TEST 扣款计算'},lines:deductionLine(100)}});
  s=invoice(s,modules,set).s;
  assert.deepEqual(amounts(balance(s,version)),{occupied:0,committed:0,actual:190000,available:810000});
});

// ── PUR-04 ──────────────────────────────────────────────────────────────────────────────────────────────────────
test('WP-FIX PUR-04: 价税差异挂起的发票不记预算实际，退回补正作废后预算不变',()=>{
  let {s,version,set}=settledOrder();const ap=childOf(s,set,'AP');
  s=save(s,modules,ap,{fields:{发票号:'F6-PI-HOLD',到期日:'2026-10-31',发票金额:1900},lines:s.docs[ap].lines.map(l=>({...l,price:19}))},maker);
  s=act(approveAll(act(s,ap,'submit',maker),modules,ap),ap,'execute');
  assert.equal(s.invoices.find(i=>i.source===ap).status,'差异待处理');
  assert.deepEqual(amounts(balance(s,version)),{occupied:0,committed:200000,actual:0,available:800000},'挂起发票未形成应付，不记实际');
  const exception=s.purchaseMatchExceptions.find(r=>r.source===ap);
  s=purchaseExceptionAction(s,'return',{exception:exception.id,reason:'TEST 退回供方补正'},reviewer);
  assert.deepEqual(amounts(balance(s,version)),{occupied:0,committed:200000,actual:0,available:800000});
});
test('WP-FIX PUR-04: 容差内的发票金额高于承诺时，差额占用项目可用预算，应付照常过账',()=>{
  let {s,version,set}=settledOrder({state:withInvoiceTolerance(seed(modules),{netCents:100,taxCents:100})});const ap=childOf(s,set,'AP');
  s=save(s,modules,ap,{fields:{发票号:'F6-PI-TOL',到期日:'2026-10-31',发票金额:2000.5},lines:s.docs[ap].lines.map(l=>({...l,price:20.005}))},maker);
  s=act(approveAll(act(s,ap,'submit',maker),modules,ap),ap,'execute');
  assert.equal(s.payables.find(p=>p.source===ap).amount,200050);
  assert.deepEqual(amounts(balance(s,version)),{occupied:0,committed:0,actual:200050,available:799950});
});
test('WP-FIX PUR-04: 已过账发票红冲后冲回预算实际并恢复承诺',()=>{
  let {s,version,set}=settledOrder();s=invoice(s,modules,set).s;
  assert.equal(balance(s,version).actual,200000);
  const invoiceRow=s.invoices.at(-1),match=s.invoiceMatches.find(m=>m.invoice===invoiceRow.id);
  s=purchaseAdjustmentAction(s,'request',{requestId:'F6-CREDIT',kind:'红冲',qty:100,date:'2026-09-30',invoice:invoiceRow.id,invoiceLine:match.invoiceLine,match:match.id,reason:'TEST 发票开错红冲'},maker);
  const id=s.purchaseAdjustmentRequests.at(-1).id;
  s=purchaseAdjustmentAction(purchaseAdjustmentAction(s,'approve',{id},reviewer),'execute',{id},executor);
  assert.deepEqual(amounts(balance(s,version)),{occupied:0,committed:200000,actual:0,available:800000});
});

// ── PUR-05 ──────────────────────────────────────────────────────────────────────────────────────────────────────
function manualInvoice(s,rcv,number){
  const made=create(s,modules,'AP',maker);s=made.s;const r=s.docs[rcv];
  s=save(s,modules,made.id,{fields:{供应商:r.fields['供应商'],发票号:number,发票金额:'',实收单:rcv,结算版本:'',到期日:'2026-10-31'},lines:r.lines.map(l=>({id:'L1',item:l.item,unit:l.unit,qty:l.qty,price:l.price,tax:0,discount:0,source:rcv,receiptLine:l.id}))},maker);
  return {s:approveAll(act(s,made.id,'submit',maker),modules,made.id),ap:made.id};
}
// WP-FIX AUD-1-ui-e2e-3（因规则变更更新夹具）：质价条款不再是采购订单必填项，也不取代码默认值；本组用例的订单由采购员录入质价条款。
const qualityTerms=Object.assign(lines=>lines,{fields:{质价条款:'TEST 按检验含量折算结算价'}});
function receivedOrder(){
  let {s,po}=confirmedOrder({},{edit:qualityTerms});
  const received=receive(s,modules,po,100);return {s:received.s,rcv:received.rcv,po};
}
// These orders carry quality-price terms (entered above). Blanking them in a copy isolates the second condition.
const withoutQualityTerms=(s,po)=>{const t=structuredClone(s);t.docs[po].fields['质价条款']='';return t;};
test('WP-FIX PUR-05: 订单带质价条款时，发票不能按收货价匹配，须先办理采购结算',()=>{
  const {s,rcv}=receivedOrder();
  assert.ok(String(s.docs[s.docs[rcv].source].fields['质价条款']).trim());
  const {s:ready,ap}=manualInvoice(s,rcv,'F6-PI-QP');
  assert.throws(()=>act(ready,ap,'execute'),/质价条款.*采购结算/);
  assert.equal(ready.payables.filter(p=>p.source===ap).length,0);
});
test('WP-FIX PUR-05: 实收行已有送审中的采购结算时，不能另按收货价匹配发票',()=>{
  let {s,rcv,po}=receivedOrder();s=release(s,modules,rcv);
  const set=childOf(s,rcv,'SET');s=save(s,modules,set,{fields:{处置方式:'正常结算'}},maker);s=act(s,set,'submit',maker);
  assert.equal(s.docs[set].status,'待审核');
  const {s:ready,ap}=manualInvoice(withoutQualityTerms(s,po),rcv,'F6-PI-SET');
  assert.throws(()=>act(ready,ap,'execute'),/采购结算/);
});
test('WP-FIX PUR-05: 无质价条款且只有系统生成的结算草稿时，仍可按收货暂估价匹配（F-AP-N04 守护）',()=>{
  const {s,rcv,po}=receivedOrder();
  const {s:ready,ap}=manualInvoice(withoutQualityTerms(s,po),rcv,'F6-PI-OK');
  const done=act(ready,ap,'execute');
  assert.equal(done.payables.find(p=>p.source===ap).amount,200000);
});

// ── PUR-20 (§14.4 U27) ──────────────────────────────────────────────────────────────────────────────────────────
function budgetVersion(s,project,amount=50000){
  s=budgetAction(s,'createVersion',{project,name:'F6 资产预算',effective:'2026-09-01',lines:[{id:'EQ',category:'设备',amount}],requestId:'F6-ASSET-'+project},maker);
  const version=s.budgetVersions.at(-1).id;return {s:budgetAction(s,'approveVersion',{id:version,expectedSequence:1},reviewer),version};
}
test('WP-FIX PUR-20 U27: 填写项目的转固单未绑定项目预算时，提交被拦截',()=>{
  const fa='FA-202609-0001',s=seed(modules);assert.ok(s.docs[fa].fields['项目']);
  assert.throws(()=>act(s,fa,'submit',maker),/项目.*绑定项目预算/);
});
test('WP-FIX PUR-20 U27: 直接转固单绑定项目预算后，执行记入实际，并与 1601 固定资产核对一致',async()=>{
  const {projectBudgetReconciliation}=await import('../src/domain/budget.mjs');
  const fa='FA-202609-0001';let {s,version}=budgetVersion(seed(modules),'生物多糖A工艺优化');
  s=budgetAction(s,'bindDocument',{document:fa,budgetVersion:version,line:'EQ',project:'生物多糖A工艺优化',requestId:'F6-BIND-FA'},maker);
  const {withBusinessSubmissionEvidence}=await import('./helpers/business-acceptance-fixture.mjs');
  s=withBusinessSubmissionEvidence(s,modules,fa);
  // WP-FIX F7b CST-10 调用方式调整：直接转固须先由独立执行人登记验收和可使用依据（断言不变）。
  const {withAssetAcceptance}=await import('./helpers/asset-acceptance-fixture.mjs');
  s=act(withAssetAcceptance(approveAll(act(s,fa,'submit',maker),modules,fa),fa),fa,'execute');
  const row=budgetBalance(s,version,'EQ');assert.deepEqual([row.occupied,row.actual],[0,1000000]);
  assert.ok(s.budgetEvents.some(e=>e.document===fa&&e.bucket==='实际'));
  const check=projectBudgetReconciliation(s,{project:'生物多糖A工艺优化'});
  assert.deepEqual([check.budgetActual,check.ledger,check.difference],[1000000,1000000,0]);
});
test('WP-FIX PUR-20 U27: 填写项目的在建项目须绑定项目预算：登记即占用，验收记入实际，与 1604 在建工程核对一致',async()=>{
  const {projectBudgetReconciliation}=await import('../src/domain/budget.mjs');
  let {s,version}=budgetVersion(seed(modules),'P-CIP');
  const payload={name:'离心机',supplier:'江南生物材料有限公司',department:'发酵车间',amount:28800,date:'2026-09-25',evidence:'到货签收单',project:'P-CIP'};
  assert.throws(()=>assetAction(s,'capital',payload,maker),/项目.*绑定项目预算/);
  s=assetAction(s,'capital',{...payload,budgetVersion:version,budgetLine:'EQ'},maker);const project=s.capitalProjects.at(-1).id;
  assert.equal(budgetBalance(s,version,'EQ').occupied,2880000,'在建项目登记形成占用');
  s=assetAction(assetAction(s,'approveCapital',{project},reviewer),'executeCapital',{project,amount:20000,date:'2026-09-26',evidence:'第一批到货验收',requestId:'F6-CIP-1'},executor);
  const row=budgetBalance(s,version,'EQ');assert.deepEqual([row.occupied,row.actual,row.available],[880000,2000000,2120000]);
  assert.ok(s.budgetEvents.some(e=>e.document===project&&e.bucket==='实际'));
  const check=projectBudgetReconciliation(s,{project:'P-CIP'});
  assert.deepEqual([check.budgetActual,check.ledger,check.difference],[2000000,2000000,0]);
  const replay=assetAction(s,'executeCapital',{project,amount:20000,date:'2026-09-26',evidence:'第一批到货验收',requestId:'F6-CIP-1'},executor);
  assert.equal(budgetBalance(replay,version,'EQ').actual,2000000,'同一验收请求不重复记实际');
});
