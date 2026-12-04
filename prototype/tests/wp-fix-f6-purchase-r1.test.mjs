import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {seed,save,create,command,users} from '../src/erp-store.mjs';
import {configurationCommand} from '../src/domain/configuration.mjs';
import {budgetAction,budgetBalance,reconcilePurchaseBudget,requireAssetProjectBudget} from '../src/domain/budget.mjs';
import {purchaseAdjustmentAction} from '../src/domain/purchase-adjustments.mjs';
import {invoiceMatchAction,settlementReceiptRows} from '../src/domain/purchasing.mjs';
import {assetAction} from '../src/domain/assets.mjs';
import {withInvoiceTolerance} from './helpers/invoice-tolerance-fixture.mjs';
import {budgetRequest,balance,convert,approveOrder,confirmOrder,receive,release,settle,invoice,childOf,approveAll} from './helpers/budget-purchase-fixture.mjs';

// WP-FIX F6 review round 1 — findings PUR-04 (P1, separately entered invoice), PUR-13 (P1, U32 reverse-then-replace
// after a posted invoice) and the untested controls the reviewer's mutations R9, R16, R19, R27, R38 and R43 removed.
const modules=JSON.parse(fs.readFileSync(new URL('../src/modules.json',import.meta.url)));
const [maker,reviewer,executor]=users;
const act=(s,id,type,user=executor,values={})=>command(s,modules,id,type,user,values);
const amounts=b=>({occupied:b.occupied,committed:b.committed,actual:b.actual,available:b.available});
let request=0;
function publishBasis(state,taxBasis){
  const previous=state.configuration.find(r=>r.type==='budgetBasis'&&r.key==='default'&&r.org===state.organization&&r.status==='有效')?.id;
  const made=configurationCommand(state,'draft',{...(previous?{id:previous}:{}),type:'budgetBasis',key:'default',name:'TEST 项目预算口径',org:state.organization,effective:'2026-09-01',evidence:'TEST 企业批准依据',sourceKind:'演示资料',content:{taxBasis,basis:'TEST 企业批准的项目预算口径'},requestId:'F6R1-CFG-'+ ++request},users[0]);let s=made.s;
  for(const [op,user] of [['simulate',users[0]],['submit',users[0]],['approve',users[1]],['publish',users[4]]])s=configurationCommand(s,op,{id:made.id,editRevision:s.configuration.find(r=>r.id===made.id).editRevision,requestId:'F6R1-CFG-'+ ++request},user).s;
  return s;
}
function confirmedOrder(options={},{qty=100,edit}={}){
  let {s,version,compliance}=budgetRequest(modules,options);const converted=convert(s,modules,qty);s=converted.s;
  s=confirmOrder(approveOrder(s,modules,converted.po,compliance,{edit}),modules,converted.po);
  return {s,version,compliance,po:converted.po};
}
function settledOrder(options={},settlement){
  let {s,version,po}=confirmedOrder(options);
  const received=receive(s,modules,po,100);s=release(received.s,modules,received.rcv);
  const settled=settle(s,modules,received.rcv,settlement);
  return {s:settled.s,version,po,rcv:received.rcv,set:settled.set};
}
// The settlement's own invoice draft is withdrawn and the supplier invoice is entered separately, citing the receipt and
// the settlement version (the PUR-05 four-way match the demo AP-202609-0001 uses).
function separateInvoice(s,{rcv,set},{number='F6R1-PI'}={}){
  s=act(s,childOf(s,set,'AP'),'cancel',maker,{reason:'TEST 供方发票单独登记'});
  const made=create(s,modules,'AP',maker);s=made.s;const r=s.docs[rcv];
  s=save(s,modules,made.id,{fields:{供应商:r.fields['供应商'],发票号:number,发票金额:'',实收单:rcv,结算版本:set,到期日:'2026-10-31'},lines:r.lines.map(l=>({id:'L1',item:l.item,unit:l.unit,qty:l.qty,price:l.price,tax:0,discount:0,source:rcv,receiptLine:l.id}))},maker);
  return {s:act(approveAll(act(s,made.id,'submit',maker),modules,made.id),made.id,'execute'),ap:made.id};
}

// ── PUR-04 R1 (P1): an invoice entered separately forms a payable and must record the budget actual ──────────────────
test('WP-FIX PUR-04 R1: 单独登记（非结算派生）的发票形成应付时记预算实际，后续对账不把已花费的承诺释放回可用预算',()=>{
  const settled=settledOrder();const {version,po}=settled;
  const {s,ap}=separateInvoice(settled.s,settled);
  assert.equal(s.docs[ap].budgetContractVersion,undefined,'单独登记的发票未绑定预算（预算随订单链记账）');
  assert.equal(s.payables.find(p=>p.source===ap).amount,200000);
  assert.deepEqual(amounts(balance(s,version)),{occupied:0,committed:0,actual:200000,available:800000},'发票执行即按应付记实际，承诺转实际');
  const next=structuredClone(s);reconcilePurchaseBudget(next,next.docs[po],reviewer);
  assert.deepEqual(amounts(balance(next,version)),{occupied:0,committed:0,actual:200000,available:800000},'下一次链对账不再把 2000 元释放回可用预算');
  assert.ok(!next.budgetEvents.some(e=>e.kind==='订单完成释放剩余承诺'&&e.amount<0&&e.source===po),'没有“订单完成释放剩余承诺”');
  const event=s.budgetEvents.find(e=>e.bucket==='实际'&&e.source===ap);
  assert.deepEqual([event.order,event.document],[po,ap],'实际记在发票上并标明所属订单');
});
test('WP-FIX PUR-04 R1: 单独登记的发票经红冲后冲回实际并恢复订单承诺',()=>{
  const settled=settledOrder();const {version}=settled;let {s}=separateInvoice(settled.s,settled,{number:'F6R1-PI-CR'});
  assert.deepEqual(amounts(balance(s,version)),{occupied:0,committed:0,actual:200000,available:800000});
  const invoiceRow=s.invoices.at(-1),match=s.invoiceMatches.find(m=>m.invoice===invoiceRow.id);
  s=purchaseAdjustmentAction(s,'request',{requestId:'F6R1-CREDIT',kind:'红冲',qty:100,date:'2026-09-30',invoice:invoiceRow.id,invoiceLine:match.invoiceLine,match:match.id,reason:'TEST 发票开错红冲'},maker);
  const id=s.purchaseAdjustmentRequests.at(-1).id;
  s=purchaseAdjustmentAction(purchaseAdjustmentAction(s,'approve',{id},reviewer),'execute',{id},executor);
  assert.deepEqual(amounts(balance(s,version)),{occupied:0,committed:200000,actual:0,available:800000});
});

test('WP-FIX PUR-04 R1: 一张单独登记的发票覆盖同一请购下两个订单的实收时，按订单分别记实际并转出各自承诺',()=>{
  let {s,version,compliance}=budgetRequest(modules);
  const first=convert(s,modules,60);s=first.s;const second=convert(s,modules,40);s=second.s;
  for(const po of [first.po,second.po])s=confirmOrder(approveOrder(s,modules,po,compliance),modules,po);
  const r60=receive(s,modules,first.po,60);s=r60.s;const r40=receive(s,modules,second.po,40);s=structuredClone(r40.s);
  for(const po of [first.po,second.po])s.docs[po].fields['质价条款']=''; // receipt-price path (F-AP-N04) for both orders
  assert.deepEqual(amounts(balance(s,version)),{occupied:0,committed:200000,actual:0,available:800000});
  const made=create(s,modules,'AP',maker);s=made.s;const a=s.docs[r60.rcv],b=s.docs[r40.rcv];
  s=save(s,modules,made.id,{fields:{供应商:a.fields['供应商'],发票号:'F6R1-PI-TWO',发票金额:'',实收单:'',结算版本:'',到期日:'2026-10-31'},lines:[a,b].map((r,i)=>({id:'L'+(i+1),item:r.lines[0].item,unit:r.lines[0].unit,qty:r.lines[0].qty,price:r.lines[0].price,tax:0,discount:0,source:r.id,receiptLine:r.lines[0].id}))},maker);
  s=act(approveAll(act(s,made.id,'submit',maker),modules,made.id),made.id,'execute');
  assert.equal(s.payables.find(p=>p.source===made.id).amount,200000);
  assert.deepEqual(amounts(balance(s,version)),{occupied:0,committed:0,actual:200000,available:800000});
  const actual=po=>s.budgetEvents.filter(e=>e.bucket==='实际'&&e.source===made.id&&e.order===po).reduce((n,e)=>n+e.amount,0);
  assert.deepEqual([actual(first.po),actual(second.po)],[120000,80000]);
});

// ── R19: a later match (invoiceMatchAction) forms the payable and its actual ────────────────────────────────────────
// An order without quality-price terms and without a submitted settlement may still match at the receipt's provisional
// price (F-AP-N04). The invoice is registered without a receipt reference and matched afterwards.
test('WP-FIX PUR-04 R1（变异 R19）: 发票登记时未匹配、之后经发票匹配形成应付时，同步记预算实际',()=>{
  let {s,version,po}=confirmedOrder();const received=receive(s,modules,po,100);s=structuredClone(received.s);const rcv=received.rcv;
  s.docs[po].fields['质价条款']=''; // isolates the receipt-price path (every order form requires the terms)
  const made=create(s,modules,'AP',maker);s=made.s;const r=s.docs[rcv],ap=made.id;
  s=save(s,modules,ap,{fields:{供应商:r.fields['供应商'],发票号:'F6R1-PI-LATE',发票金额:'',实收单:'',结算版本:'',到期日:'2026-10-31'},lines:r.lines.map(l=>({id:'L1',item:l.item,unit:l.unit,qty:l.qty,price:l.price,tax:0,discount:0}))},maker);
  s=act(approveAll(act(s,ap,'submit',maker),modules,ap),ap,'execute');
  const invoiceRow=s.invoices.find(i=>i.source===ap);
  assert.equal(invoiceRow.status,'待匹配');assert.equal(s.payables.filter(p=>p.source===ap).length,0);
  assert.deepEqual(amounts(balance(s,version)),{occupied:0,committed:200000,actual:0,available:800000},'未匹配的发票不记实际');
  s=invoiceMatchAction(s,{invoice:invoiceRow.id,requestId:'F6R1-LATE-MATCH',allocations:[{invoiceLine:'L1',receipt:rcv,receiptLine:r.lines[0].id,qty:100}]},executor);
  assert.equal(s.payables.find(p=>p.source===ap).amount,200000);
  assert.deepEqual(amounts(balance(s,version)),{occupied:0,committed:0,actual:200000,available:800000},'之后的匹配形成应付并记实际');
});

// ── R16: an in-tolerance invoice above the commitment stops when the project budget has no room ─────────────────────
test('WP-FIX PUR-04 R1（变异 R16）: 容差内发票金额高于承诺且项目可用预算不足时拦截过账',()=>{
  let {s,version,set}=settledOrder({amount:2000,state:withInvoiceTolerance(seed(modules),{netCents:100,taxCents:100})});
  assert.equal(balance(s,version).available,0);
  const ap=childOf(s,set,'AP');
  s=save(s,modules,ap,{fields:{发票号:'F6R1-PI-OVER',到期日:'2026-10-31',发票金额:2000.5},lines:s.docs[ap].lines.map(l=>({...l,price:20.005}))},maker);
  s=approveAll(act(s,ap,'submit',maker),modules,ap);
  assert.throws(()=>act(s,ap,'execute'),/发票形成的预算实际超过未结采购承诺，且项目可用预算不足/);
});

// ── R9: an order priced above the request's occupancy stops when the project budget has no room ────────────────────
test('WP-FIX PUR-02 R1（变异 R9）: 订单改价高于请购占用且项目可用预算不足时，批准不能形成承诺',()=>{
  const {s,version,compliance}=budgetRequest(modules,{amount:2000});const {s:converted,po}=convert(s,modules,100);
  assert.equal(balance(converted,version).available,0);
  assert.throws(()=>approveOrder(converted,modules,po,compliance,{edit:lines=>lines.map(l=>({...l,price:22}))}),/采购承诺超过请购剩余预算占用，且项目可用预算不足/);
  const room=budgetRequest(modules,{amount:2200,project:'P-F6-ROOM'});const roomy=convert(room.s,modules,100);
  const approved=approveOrder(roomy.s,modules,roomy.po,room.compliance,{edit:lines=>lines.map(l=>({...l,price:22}))});
  assert.deepEqual(amounts(balance(approved,room.version)),{occupied:0,committed:220000,actual:0,available:0},'可用预算足够时差额 200 元取自项目可用预算');
});

// ── R43: a new budget version keeps the previous version's basis ───────────────────────────────────────────────────
test('WP-FIX PUR-02 R1（变异 R43）: 口径改为含税后建立的新预算版本不能批准，须沿用原版本口径',()=>{
  let s=budgetAction(seed(modules),'createVersion',{project:'P-R43',name:'V1',effective:'2026-09-01',lines:[{id:'MAT',category:'材料',amount:100}],requestId:'F6R1-R43-1'},maker);
  let v1=s.budgetVersions.at(-1);s=budgetAction(s,'approveVersion',{id:v1.id,expectedSequence:1},reviewer);
  assert.equal(v1.basis.taxBasis,'不含税');
  s=publishBasis(s,'含税');
  s=budgetAction(s,'createVersion',{project:'P-R43',name:'V2',effective:'2026-09-02',lines:[{id:'MAT',category:'材料',amount:200}],requestId:'F6R1-R43-2'},maker);
  const v2=s.budgetVersions.at(-1);assert.equal(v2.basis.taxBasis,'含税');
  assert.throws(()=>budgetAction(s,'approveVersion',{id:v2.id,expectedSequence:2},reviewer),/新预算版本须沿用原版本的预算口径/);
});

// ── R38: an asset transferred from a budget-bound construction-in-progress project is not bound again ──────────────
test('WP-FIX PUR-20 R1 U27（变异 R38）: 由已绑定预算的在建项目转固时，转固单不得再绑定项目预算（实际不重复计）',()=>{
  let s=budgetAction(seed(modules),'createVersion',{project:'P-CIP-R1',name:'F6 资产预算',effective:'2026-09-01',lines:[{id:'EQ',category:'设备',amount:50000}],requestId:'F6R1-CIP'},maker);
  const version=s.budgetVersions.at(-1).id;s=budgetAction(s,'approveVersion',{id:version,expectedSequence:1},reviewer);
  s=assetAction(s,'capital',{name:'离心机',supplier:'江南生物材料有限公司',department:'发酵车间',amount:28800,date:'2026-09-25',evidence:'到货签收单',project:'P-CIP-R1',budgetVersion:version,budgetLine:'EQ'},maker);
  const project=s.capitalProjects.at(-1);
  const made=create(s,modules,'FA',maker);s=save(made.s,modules,made.id,{fields:{项目:'P-CIP-R1',在建项目:project.id,资产原值:20000}},maker);
  assert.equal(requireAssetProjectBudget(s,s.docs[made.id]),s.capitalProjects.at(-1).budgetReference,'未单独绑定时沿用在建项目的预算引用');
  s=budgetAction(s,'bindDocument',{document:made.id,budgetVersion:version,line:'EQ',project:'P-CIP-R1',requestId:'F6R1-CIP-BIND'},maker);
  assert.equal(s.docs[made.id].budgetContractVersion,1);
  assert.throws(()=>requireAssetProjectBudget(s,s.docs[made.id]),/已绑定项目预算的在建项目转固.*不能重复绑定/);
  assert.throws(()=>act(s,made.id,'submit',maker),/不能重复绑定/,'提交即拦截');
});

// ── R27: only the settlement's original maker revises it ──────────────────────────────────────────────────────────
test('WP-FIX PUR-13 R1 U32（变异 R27）: 结算修订只能由原结算经办人发起，执行员与审核员不能修订',()=>{
  const {s,set}=settledOrder();
  assert.equal(s.docs[set].maker,maker.id);
  for(const other of [executor,reviewer])assert.throws(()=>act(s,set,'reviseSettlement',other,{requestId:'F6R1-R27-'+other.id,reason:'TEST 替换'}),/原结算经办人|权限/);
  assert.throws(()=>act(s,set,'reviseSettlement',executor,{requestId:'F6R1-R27-EXEC',reason:'TEST 替换'}),/原结算经办人/,'执行员有命令权限时由原经办人限制拦截');
  assert.equal(act(s,set,'reviseSettlement',maker,{requestId:'F6R1-R27-OK',reason:'TEST 替换'}).docs[set].status,'已替代');
});

// ── PUR-13 R1 (P1, U32): reverse first, then replace — the replacement can be submitted after the red credit ─────────
test('WP-FIX PUR-13 R1 U32: 原结算发票已形成应付，红冲后修订，替代结算可送审执行并重新开票，预算不重复计',()=>{
  let {s,version,rcv,set}=settledOrder();const first=invoice(s,modules,set);s=first.s;
  assert.deepEqual(amounts(balance(s,version)),{occupied:0,committed:0,actual:200000,available:800000});
  const invoiceRow=s.invoices.find(i=>i.source===first.ap),match=s.invoiceMatches.find(m=>m.invoice===invoiceRow.id);
  s=purchaseAdjustmentAction(s,'request',{requestId:'F6R1-U32-CREDIT',kind:'红冲',qty:100,date:'2026-09-30',invoice:invoiceRow.id,invoiceLine:match.invoiceLine,match:match.id,reason:'TEST 结算版本替换前红冲'},maker);
  const id=s.purchaseAdjustmentRequests.at(-1).id;s=purchaseAdjustmentAction(purchaseAdjustmentAction(s,'approve',{id},reviewer),'execute',{id},executor);
  s=act(s,set,'reviseSettlement',maker,{requestId:'F6R1-U32-REV',reason:'TEST 先冲后替'});
  const replacement=s.docs[set].revision.replacement;
  assert.equal(s.docs[first.ap].status,'已完成','已红冲的原发票保留');
  assert.deepEqual(settlementReceiptRows(s,s.docs[replacement]).map(r=>[r.line,r.reserved,r.available]),[['L1',0,100]],'已替代版本的已红冲发票不再占用实收数量');
  s=save(s,modules,replacement,{fields:{处置方式:'正常结算'}},maker);
  s=act(approveAll(act(s,replacement,'submit',maker),modules,replacement),replacement,'execute');
  assert.equal(s.docs[replacement].status,'已完成');
  const second=invoice(s,modules,replacement,{number:'F6R1-PI-U32-2'});s=second.s;
  assert.equal(s.payables.find(p=>p.source===second.ap).amount,200000);
  assert.deepEqual(amounts(balance(s,version)),{occupied:0,committed:0,actual:200000,available:800000},'替代版本的发票重新记实际，旧发票实际已冲回');
  assert.equal(s.docs[rcv].status,'已完成');
});
