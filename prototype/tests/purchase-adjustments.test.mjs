import {accountingPartnerReference,withAccountingPartners} from './accounting-fixtures.mjs';
const seed=(...args)=>withAccountingPartners(accountingBaseseed(...args),[["尾差供方", "供应商"], ["测试供方", "供应商"]]);
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {seed as accountingBaseseed,users} from '../src/erp-store.mjs';
import {registerPurchaseInvoice,invoiceMatchAction,purchaseReceiptRows,settlementReceiptRows} from '../src/domain/purchasing.mjs';
import {purchaseAdjustmentAction} from '../src/domain/purchase-adjustments.mjs';
import {treasuryAction} from '../src/domain/treasury.mjs';
import {journal} from '../src/domain/core.mjs';
import {reconcileSubledgers} from '../src/domain/ledger.mjs';
import {warehouseAction} from '../src/domain/warehouse.mjs';
import {withInvoiceTolerance} from './helpers/invoice-tolerance-fixture.mjs';
const modules=JSON.parse(fs.readFileSync(new URL('../src/modules.json',import.meta.url))),[maker,reviewer,executor]=users;
function setup({qty=100,receiptNet=200000,price=21,tax=13,autoMatch=true}={}){
  let s=withInvoiceTolerance(seed(modules),{netCents:1000000,taxCents:1000000,basis:'TEST-采购更正价税差异演练批准口径'});s.batches=[];s.openingLedger=[];s.genealogy=[];
  const supplierReference=accountingPartnerReference(s,'测试供方','供应商');
  s.docs.R={id:'R',code:'RCV',org:s.organization,date:'2026-09-25',status:'已完成',fields:{供应商:'测试供方'},lines:[{id:'L1',item:'葡萄糖',unit:'kg',qty,price:receiptNet/100/qty,receiptValue:receiptNet,batch:'B'}],...supplierReference};
  s.batches.push({id:'B',item:'葡萄糖',unit:'kg',qty,cost:receiptNet,quality:'已放行',location:'原料库 A-01',org:s.organization,originReceipt:'R',originLine:'L1'});
  s.docs['REL-R']={id:'REL-R',code:'REL',org:s.organization,date:'2026-09-25',status:'已完成',quality:'已放行',fields:{批次:'B'},lines:[]};
  s.estimates.push({id:'E',source:'R',supplier:'测试供方',amount:receiptNet,open:receiptNet,org:s.organization,date:'2026-09-25',...supplierReference});
  journal(s,{source:'R',type:'采购暂估',date:'2026-09-25',org:s.organization,period:'2026-09',lines:[{account:'1403 原材料',debit:receiptNet/100},{account:'220201 应付暂估',credit:receiptNet/100}]});
  const d={id:'PI-DOC',code:'AP',date:'2026-09-26',org:s.organization,fields:{发票号:'TEST-PI',供应商:'测试供方'},lines:[{id:'L1',item:'葡萄糖',unit:'kg',qty,price,tax}],...supplierReference};s.docs[d.id]=d;const i=registerPurchaseInvoice(s,d);
  if(autoMatch)s=invoiceMatchAction(s,{invoice:i.id,requestId:'MATCH',allocations:[{invoiceLine:'L1',receipt:'R',receiptLine:'L1',qty}]},maker);return s;
}
function request(s,kind,qty,date='2026-09-30') {return purchaseAdjustmentAction(s,'request',{requestId:kind+'-'+date+'-'+s.revision,kind,qty,date,invoice:s.invoices[0].id,invoiceLine:'L1',match:kind==='红冲'?s.invoiceMatches[0].id:undefined,receipt:'R',receiptLine:'L1',reason:'独立计算采购更正'},maker);}
function finish(s){const id=s.purchaseAdjustmentRequests.at(-1).id;s=purchaseAdjustmentAction(s,'approve',{id},reviewer);return purchaseAdjustmentAction(s,'execute',{id},executor);}
function balanced(s,period='2026-09'){assert.deepEqual(reconcileSubledgers(s,{period,includeUnposted:true}).filter(r=>r.difference),[]);}
test('T05/T12: partial purchase credit restores provisional quantity, reverses tax and value, and can be reinvoiced',()=>{
  let s=setup();const before=JSON.stringify(s.batches);s=request(s,'红冲',20);assert.equal(JSON.stringify(s.batches),before);assert.equal(s.payables[0].open,237300);
  s=finish(s);assert.equal(s.batches[0].qty,100);assert.equal(s.batches[0].cost,208000);assert.equal(s.payables[0].open,189840);assert.equal(s.estimates[0].open,40000);assert.equal(purchaseReceiptRows(s)[0].remaining,20);balanced(s);
  const id=s.purchaseAdjustmentRequests.at(-1).id,again=purchaseAdjustmentAction(s,'execute',{id},executor);assert.equal(again.vouchers.length,s.vouchers.length);
  const next={...s.docs['PI-DOC'],id:'NEW-PI',date:'2026-09-30',fields:{发票号:'CORRECTED-PI',供应商:'测试供方'},lines:[{id:'L1',item:'葡萄糖',unit:'kg',qty:20,price:20,tax:13}]};s.docs[next.id]=next;const i=registerPurchaseInvoice(s,next);
  s=invoiceMatchAction(s,{invoice:i.id,requestId:'REMATCH',allocations:[{invoiceLine:'L1',receipt:'R',receiptLine:'L1',qty:20}]},maker);assert.equal(s.estimates[0].open,0);assert.equal(s.payables[1].open,45200);assert.equal(s.batches[0].qty,100);balanced(s);
});
test('a credited four-way match restores only its original settlement version allowance',()=>{
  let s=setup({autoMatch:false});
  const set={id:'SET-R',code:'SET',status:'已完成',org:s.organization,date:'2026-09-25',fields:{收货单:'R',供应商:'测试供方',币种:'CNY',汇率:1},lines:[{id:'S1',receiptLine:'L1',item:'葡萄糖',unit:'kg',qty:100,price:21}],settlementResult:{rows:[{receiptLine:'L1',qty:100,price:21,net:210000,tax:27300}]}};
  s.docs[set.id]=set;
  Object.assign(s.docs['PI-DOC'],{source:set.id});
  Object.assign(s.docs['PI-DOC'].fields,{实收单:'R',结算版本:set.id});
  s=invoiceMatchAction(s,{invoice:s.invoices[0].id,date:'2026-09-26',requestId:'ORIGINAL-SET-MATCH',allocations:[{invoiceLine:'L1',receipt:'R',receiptLine:'L1',qty:100}]},maker);
  s=finish(request(s,'红冲',20));
  assert.equal(purchaseReceiptRows(s)[0].remaining,20);
  assert.equal(settlementReceiptRows(s,{id:'NEXT-SET',fields:{收货单:'R'}})[0].available,0,'the still-effective SET keeps the credited portion reserved');
  const replacement={...s.docs['PI-DOC'],id:'REPLACEMENT-PI',date:'2026-09-30',fields:{...s.docs['PI-DOC'].fields,发票号:'REPLACEMENT-PI'},lines:[{id:'L1',item:'葡萄糖',unit:'kg',qty:20,price:21,tax:13}]};
  s.docs[replacement.id]=replacement;const invoice=registerPurchaseInvoice(s,replacement);
  s=invoiceMatchAction(s,{invoice:invoice.id,date:'2026-09-30',requestId:'REPLACEMENT-SET-MATCH',allocations:[{invoiceLine:'L1',receipt:'R',receiptLine:'L1',qty:20}]},maker);
  assert.equal(s.invoiceMatches.at(-1).qty,20);
  assert.equal(purchaseReceiptRows(s)[0].remaining,0);
  assert.equal(s.estimates[0].open,0);
  const before=JSON.stringify(s);
  assert.throws(()=>invoiceMatchAction(s,{invoice:invoice.id,date:'2026-09-30',requestId:'DUPLICATE-SET-MATCH',allocations:[{invoiceLine:'L1',receipt:'R',receiptLine:'L1',qty:1}]},maker),/结算版本的批准余额|发票剩余数量/);
  assert.equal(JSON.stringify(s),before);
});
test('paid credit retains bank fact, creates supplier credit, and historical subledgers stay at their cutoff',()=>{
  let s=setup();const ap=s.payables[0];s=treasuryAction(s,'createPayment',{number:'PAY-ALL',party:ap.supplier,amount:237300,date:'2026-09-28',allocations:[{payable:ap.id,amount:237300}]},maker);const id=s.paymentInstructions.at(-1).id;
  s=treasuryAction(s,'approve',{instruction:id},reviewer);s=treasuryAction(s,'result',{instruction:id,eventId:'BANK-OK',result:'成功',date:'2026-09-28',sequence:1},executor);balanced(s);
  s=request(s,'红冲',20,'2026-10-01');s=finish(s);assert.equal(s.payables[0].amount,189840);assert.equal(s.payables[0].open,0);assert.equal(s.prepayments.at(-1).open,47460);assert.equal(s.cashEvents.length,1);assert.equal(s.paymentMatches[0].reversals[0].amount,47460);
  balanced(s,'2026-09');balanced(s,'2026-10');assert.equal(reconcileSubledgers(s,{period:'2026-09',includeUnposted:true}).find(r=>r.id==='1403').subledger,210000);
});
test('purchase return requires invoice credit first, executes once, and retains a separate valuation variance',()=>{
  let s=setup();assert.throws(()=>request(s,'退货',20),/先办理原发票红冲/);s=finish(request(s,'红冲',20));s=finish(request(s,'退货',20));
  assert.equal(s.batches[0].qty,80);assert.equal(s.batches[0].cost,166400);assert.equal(s.purchaseReturns[0].cost,41600);assert.equal(s.purchaseReturns[0].variance,1600);assert.equal(s.estimates[0].open,0);assert.equal(purchaseReceiptRows(s)[0].returned,20);assert.equal(purchaseReceiptRows(s)[0].remaining,0);balanced(s);
  assert.throws(()=>request(s,'红冲',81),/超过原匹配剩余数量/);
});
test('unmatched invoice cancellation has no inventory or accounting impact and cannot later be matched',()=>{
  let s=seed(modules);const d={id:'BEFORE-RECEIPT',code:'AP',date:'2026-09-26',org:s.organization,fields:{发票号:'NO-RECEIPT',供应商:'测试供方'},lines:[{id:'L1',item:'葡萄糖',qty:3,unit:'kg',price:0.335,tax:13}]};s.docs[d.id]=d;const i=registerPurchaseInvoice(s,d),stock=JSON.stringify(s.batches);
  s=purchaseAdjustmentAction(s,'request',{kind:'红冲',invoice:i.id,invoiceLine:'L1',qty:3,requestId:'CANCEL',reason:'原票作废重新开票',date:'2026-09-30'},maker);s=finish(s);assert.equal(s.invoices[0].status,'已红冲');assert.equal(s.purchaseCredits[0].gross,114);assert.equal(s.vouchers.length,0);assert.equal(JSON.stringify(s.batches),stock);
});
test('unknown bank results and cross-warehouse requests cannot be bypassed by credit notes',()=>{
  let s=setup();const ap=s.payables[0];s=treasuryAction(s,'createPayment',{number:'UNKNOWN',party:ap.supplier,amount:10000,date:'2026-09-28',allocations:[{payable:ap.id,amount:10000}]},maker);
  assert.throws(()=>request(s,'红冲',20),/请先查证/);
  assert.throws(()=>purchaseAdjustmentAction(s,'request',{kind:'红冲',invoice:s.invoices[0].id,invoiceLine:'L1',match:s.invoiceMatches[0].id,qty:1,requestId:'FORBIDDEN',reason:'越权'}, {...maker,warehouses:['B库']}),/组织或仓库范围/);
});
test('mixed unmatched credit and matching consume the same cumulative cent sequence',()=>{
  let s=withInvoiceTolerance(seed(modules),{netCents:10,taxCents:10,basis:'TEST-累计分币演练批准口径'});const supplierReference=accountingPartnerReference(s,'尾差供方','供应商'),r={id:'CENT-R',code:'RCV',org:s.organization,date:'2026-09-25',status:'已完成',fields:{供应商:'尾差供方'},lines:[{id:'L1',item:'葡萄糖',unit:'kg',qty:3,price:0.33,receiptValue:99,batch:'CENT-B'}],...supplierReference};s.docs[r.id]=r;
  s.batches.push({id:'CENT-B',item:'葡萄糖',unit:'kg',qty:3,cost:99,quality:'待检',org:s.organization});s.estimates.push({source:r.id,amount:99,open:99,org:s.organization,date:r.date,supplier:'尾差供方',...supplierReference});
  const d={id:'CENT-I',code:'AP',date:'2026-09-26',org:s.organization,fields:{发票号:'CENT-I',供应商:'尾差供方'},lines:[{id:'L1',item:'葡萄糖',qty:3,unit:'kg',price:0.335,tax:13}],...supplierReference};s.docs[d.id]=d;const i=registerPurchaseInvoice(s,d);
  const payload={kind:'红冲',invoice:i.id,invoiceLine:'L1',qty:1,date:'2026-09-30',reason:'逐步部分更正'};
  s=finish(purchaseAdjustmentAction(s,'request',{...payload,requestId:'CENT-C1'},maker));s=invoiceMatchAction(s,{invoice:i.id,date:'2026-09-30',requestId:'CENT-M1',allocations:[{invoiceLine:'L1',receipt:r.id,receiptLine:'L1',qty:1}]},maker);s=finish(purchaseAdjustmentAction(s,'request',{...payload,requestId:'CENT-C2'},maker));
  assert.deepEqual(s.purchaseCredits.map(c=>[c.net,c.tax]),[[34,4],[34,4]]);assert.equal(s.invoiceMatches[0].net,33);assert.equal(s.invoiceMatches[0].tax,5);assert.equal(s.invoices[0].lines[0].matched,1);assert.equal(s.invoices[0].lines[0].unmatchedCredited,2);
  assert.throws(()=>invoiceMatchAction(s,{invoice:i.id,date:'2026-09-30',requestId:'CENT-OVER',allocations:[{invoiceLine:'L1',receipt:r.id,receiptLine:'L1',qty:1}]},maker),/超过发票剩余/);
});
test('a released middle allocation retains its one-cent provisional difference when reinvoiced',()=>{
  let s=setup({qty:3,receiptNet:100,price:0.5,tax:0,autoMatch:false});const i=s.invoices[0];
  for(let n=0;n<3;n++)s=invoiceMatchAction(s,{invoice:i.id,requestId:'THIRD-'+n,allocations:[{invoiceLine:'L1',receipt:'R',receiptLine:'L1',qty:1}]},maker);
  assert.deepEqual(s.invoiceMatches.map(m=>m.provisional),[33,34,33]);
  s=finish(purchaseAdjustmentAction(s,'request',{kind:'红冲',requestId:'MIDDLE',invoice:i.id,invoiceLine:'L1',match:s.invoiceMatches[1].id,qty:1,date:'2026-09-30',reason:'中间分配更正'},maker));
  const d={...s.docs['PI-DOC'],id:'REISSUE',date:'2026-09-30',fields:{供应商:'测试供方',发票号:'REISSUE'},lines:[{id:'L1',item:'葡萄糖',qty:1,unit:'kg',price:0.5,tax:0}]};s.docs[d.id]=d;const next=registerPurchaseInvoice(s,d);
  s=invoiceMatchAction(s,{invoice:next.id,requestId:'REISSUE-MATCH',allocations:[{invoiceLine:'L1',receipt:'R',receiptLine:'L1',qty:1}]},maker);
  assert.equal(s.invoiceMatches.at(-1).provisional,34);assert.equal(s.estimates[0].open,0);assert.equal(purchaseReceiptRows(s)[0].remaining,0);assert.equal(s.batches[0].cost,150);balanced(s);
});
test('late invoice value applies to the remaining six kilograms after four have been returned',()=>{
  let s=setup({qty:10,receiptNet:100000,price:120,tax:0,autoMatch:false});s=finish(request(s,'退货',4));
  s=invoiceMatchAction(s,{invoice:s.invoices[0].id,date:'2026-09-30',requestId:'AFTER-RETURN',allocations:[{invoiceLine:'L1',receipt:'R',receiptLine:'L1',qty:6}]},maker);
  assert.equal(s.batches[0].qty,6);assert.equal(s.batches[0].cost,72000);assert.equal(s.valueEvents.filter(e=>e.account==='6602 管理费用').length,0);assert.equal(s.estimates[0].open,0);balanced(s);
});
test('unreleased original receipt batch cannot bypass quality before ordinary supplier return',()=>{
  const s=setup({autoMatch:false});s.batches[0].quality='待检';
  assert.throws(()=>request(s,'退货',4),/在库量不足/);
  assert.equal(s.purchaseAdjustmentRequests?.length||0,0);
});
test('T05: supplier return cannot be dated before the source batch quality release',()=>{
  let s=setup({autoMatch:false});s.batches[0].originReceipt='R';s.batches[0].originLine='L1';
  const payload={kind:'退货',receipt:'R',receiptLine:'L1',preferredBatch:'B',qty:20,reason:'质量放行后普通退货',requestId:'LATE-QUALITY-RETURN'};
  delete s.docs['REL-R'];
  const before=JSON.stringify(s);
  assert.throws(()=>purchaseAdjustmentAction(s,'request',{...payload,date:'2026-09-30'},maker),/缺少可追溯的质量放行依据/);
  assert.equal(JSON.stringify(s),before);
  delete s.batches[0].originReceipt;
  assert.throws(()=>purchaseAdjustmentAction(s,'request',{...payload,date:'2026-09-30'},maker),/缺少可追溯的质量放行依据/);
  s.docs.R.opening=true;
  assert.equal(purchaseReceiptRows(s).find(row=>row.receipt==='R').opening,false);
  assert.throws(()=>purchaseAdjustmentAction(s,'request',{...payload,date:'2026-09-30'},maker),/缺少可追溯的质量放行依据/);
  delete s.docs.R.opening;
  s.batches[0].originReceipt='R';
  s.docs['LATE-REL']={id:'LATE-REL',code:'REL',org:s.organization,date:'2026-10-01',status:'已完成',quality:'已放行',fields:{批次:'B'}};
  const withRelease=JSON.stringify(s);
  assert.throws(()=>purchaseAdjustmentAction(s,'request',{...payload,date:'2026-09-30'},maker),/不能早于来源批质量放行日期/);
  assert.equal(JSON.stringify(s),withRelease);
  s.periods['2026-10']={quantity:false,cost:false,closed:false};
  s=purchaseAdjustmentAction(s,'request',{...payload,date:'2026-10-01'},maker);
  assert.equal(s.purchaseAdjustmentRequests.at(-1).status,'待审核');
});
test('credit permissions follow the actual cost destination after a warehouse transformation',()=>{
  let s=setup();s.batches[0].quality='已放行';s=warehouseAction(s,'request',{requestId:'TRANSFER',date:'2026-09-30',inputs:[{batch:'B',qty:100}],outputs:[{batch:'B-CHILD',qty:100,location:'成品库 C-02'}],reason:'移库后追踪权限'},maker);
  const id=s.stockTransformations.at(-1).id;s=warehouseAction(s,'approve',{id},reviewer);s=warehouseAction(s,'execute',{id},executor);
  const payload={kind:'红冲',requestId:'SCOPED',invoice:s.invoices[0].id,invoiceLine:'L1',match:s.invoiceMatches[0].id,qty:1,date:'2026-09-30',reason:'只持有来源仓权限'};
  assert.throws(()=>purchaseAdjustmentAction(s,'request',payload,{...maker,warehouses:['原料库']}),/组织或仓库范围/);
  s=purchaseAdjustmentAction(s,'request',payload,maker);const requestId=s.purchaseAdjustmentRequests.at(-1).id;
  assert.throws(()=>purchaseAdjustmentAction(s,'approve',{id:requestId},{...reviewer,warehouses:['原料库']}),/组织或仓库范围/);assert.equal(s.batches.at(-1).cost,210000);
});
