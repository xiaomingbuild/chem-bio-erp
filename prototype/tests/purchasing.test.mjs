import {accountingPartnerReference,withAccountingPartners} from './accounting-fixtures.mjs';
const seed=(...args)=>withAccountingPartners(accountingBaseseed(...args),[["演练供方", "供应商"]]);
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {seed as accountingBaseseed,users,save,command} from '../src/erp-store.mjs';
import {registerPurchaseInvoice,invoiceMatchAction,purchaseReceiptRows,confirmInvoiceDocument} from '../src/domain/purchasing.mjs';
import {inventoryMove,prepareStock,takeBatchValue} from '../src/domain/inventory.mjs';
import {receiveSalesReturn} from '../src/domain/sales.mjs';
import {withInvoiceTolerance} from './helpers/invoice-tolerance-fixture.mjs';
const modules=JSON.parse(fs.readFileSync(new URL('../src/modules.json',import.meta.url)));
const [maker,,executor]=users;
const tolerantSeed=()=>withInvoiceTolerance(seed(modules),{netCents:1000000,taxCents:1000000,basis:'TEST-采购价税差异演练批准口径'});
function receipt(s,id,qty,price=20,currency='CNY'){
  const partner=accountingPartnerReference(s,'演练供方','供应商');s.docs[id]={id,code:'RCV',status:'已完成',org:s.organization,date:'2026-09-25',fields:{供应商:'演练供方',汇率:1,币种:currency},lines:[{id:'L1',batch:id+'-B',item:'葡萄糖',unit:'kg',qty,price,receiptValue:Math.round(qty*price*100)}],...partner};
  const b={id:id+'-B',item:'葡萄糖',qty,unit:'kg',org:s.organization,quality:'待检',cost:Math.round(qty*price*100)};s.batches.push(b);prepareStock(s,b);
  s.estimates.push({source:id,supplier:'演练供方',org:s.organization,amount:b.cost,open:b.cost,...partner});return b;
}
function invoice(s,id,qty,price=21,tax=0,currency='CNY'){
  const d={id,org:s.organization,date:'2026-09-28',maker:maker.id,fields:{发票号:id,供应商:'演练供方',发票金额:'',汇率:1,币种:currency},lines:[{id:'L1',item:'葡萄糖',unit:'kg',qty,price,tax}]};
  s.docs[id]=d;return registerPurchaseInvoice(s,d);
}
const match=(s,i,id,allocations)=>invoiceMatchAction(s,{invoice:i,requestId:id,allocations:allocations.map(([receipt,qty])=>({invoiceLine:'L1',receipt,receiptLine:'L1',qty}))},executor);
test('T04/T05: invoice before receipt, partial matching and provisional balance are independent of quality release',()=>{
  let s=tolerantSeed();const i=invoice(s,'I1',400);
  assert.equal(i.status,'待匹配');assert.equal(s.payables.length,0);assert.equal(s.batches.length,2);
  receipt(s,'R1',600);s=match(s,i.id,'M1',[['R1',400]]);
  assert.equal(s.batches.at(-1).qty,600);assert.equal(s.batches.at(-1).quality,'待检');
  assert.equal(s.batches.at(-1).cost,1240000);assert.equal(s.estimates[0].open,400000);
  assert.equal(s.payables[0].open,840000);assert.equal(purchaseReceiptRows(s)[0].remaining,200);
  assert.equal(s.vouchers[0].lines[0].debit,8000);assert.equal(s.vouchers[0].lines.at(-1).credit,8400);
  const again=match(s,i.id,'M1',[['R1',400]]);assert.equal(again,s);assert.equal(again.payables[0].open,840000);assert.equal(again.vouchers.length,1);
});
test('T04: many-to-many allocations preserve both line balances and reject overmatching atomically',()=>{
  let s=seed(modules);receipt(s,'R1',600);receipt(s,'R2',300);
  const a=invoice(s,'I1',400,20),b=invoice(s,'I2',100,20),c=invoice(s,'I3',251,20);
  s=match(s,a.id,'M1',[['R1',250],['R2',150]]);s=match(s,b.id,'M2',[['R1',100]]);
  assert.deepEqual(purchaseReceiptRows(s).map(r=>r.remaining),[250,150]);
  const before=JSON.stringify(s);assert.throws(()=>match(s,c.id,'M3',[['R1',251]]),/未开票/);assert.equal(JSON.stringify(s),before);
  assert.throws(()=>match(s,a.id,'M1',[['R1',100]]),/重复请求/);
  assert.equal(s.batches.slice(2).reduce((n,b)=>n+b.qty,0),900);
});
test('T04: a multi-receipt invoice keeps source balances, currency and retry identity',()=>{
  let s=seed(modules);receipt(s,'R1',40);receipt(s,'R2',60);
  const i=invoice(s,'I1',50,20);
  s=match(s,i.id,'T04-MULTI',[['R1',30],['R2',20]]);
  assert.deepEqual(purchaseReceiptRows(s).map(r=>r.remaining),[10,40]);
  assert.equal(s.invoiceMatches.length,2);assert.equal(s.payables[0].amount,100000);
  const accepted=s;
  assert.equal(invoiceMatchAction(s,{invoice:i.id,version:1,requestId:'T04-MULTI',allocations:[{invoiceLine:'L1',receipt:'R1',receiptLine:'L1',qty:30},{invoiceLine:'L1',receipt:'R2',receiptLine:'L1',qty:20}]},executor),accepted);
  assert.throws(()=>invoiceMatchAction(s,{invoice:i.id,version:1,requestId:'T04-MULTI',allocations:[{invoiceLine:'L1',receipt:'R1',receiptLine:'L1',qty:31}]},executor),/重复请求标识/);
  receipt(s,'R3',10,20,'USD');const usd=invoice(s,'I2',10,20,0,'USD');
  assert.throws(()=>match(s,usd.id,'T04-CURRENCY',[['R1',10]]),/币种不一致/);
  assert.equal(purchaseReceiptRows(s).find(r=>r.receipt==='R1').remaining,10);
});
test('T04: nonexistent calendar dates cannot post invoice matches or change balances',()=>{
  const s=seed(modules);receipt(s,'R1',10);const i=invoice(s,'I1',10,20);
  const before=JSON.stringify(s);
  for(const [date,period] of [['2026-09-31','2026-09'],['2027-02-29','2027-02']]){
    assert.throws(()=>invoiceMatchAction(s,{invoice:i.id,date,period,requestId:'BAD-'+date,allocations:[{invoiceLine:'L1',receipt:'R1',receiptLine:'L1',qty:10}]},executor),/日期/);
    assert.equal(JSON.stringify(s),before);
  }
});
test('T04: duplicate or blank invoice line IDs cannot enter the approval or matching chain',()=>{
  const s=seed(modules),id='AP-202609-0001';
  const lines=[{...s.docs[id].lines[0],id:'L1',qty:5},{...s.docs[id].lines[0],id:'L1',qty:5}];
  assert.throws(()=>save(s,modules,id,{lines},maker),/发票行号重复/);
  s.docs[id].lines=lines;
  assert.throws(()=>command(s,modules,id,'submit',maker),/发票行号重复/);
  assert.throws(()=>registerPurchaseInvoice(s,s.docs[id]),/发票行号重复/);
  s.docs[id].lines=[{...lines[0],id:''}];
  assert.throws(()=>registerPurchaseInvoice(s,s.docs[id]),/发票行号不能为空/);
  assert.equal(s.invoices.length,0);
  receipt(s,'R1',10);const registered=invoice(s,'VALID-PI',10,20);
  registered.lines.push({...registered.lines[0]});
  const before=JSON.stringify(s);
  assert.throws(()=>match(s,registered.id,'LEGACY-DUPLICATE',[['R1',5]]),/发票行号重复/);
  assert.equal(JSON.stringify(s),before);
});
test('T06: late invoice price variance follows issued material into WIP and retains stock value',()=>{
  let s=tolerantSeed();const b=receipt(s,'R1',100);b.quality='已放行';
  s.workOrders.W1={material:80000,used:0,issued:40,returned:0};
  const d={id:'ISS1',org:s.organization,date:'2026-09-26',fields:{工单:'W1'}};s.docs.ISS1=d;
  b.cost-=80000;inventoryMove(s,d,b,-40,'生产发料');const i=invoice(s,'I1',100,21);
  s=match(s,i.id,'M1',[['R1',100]]);
  assert.equal(s.batches.at(-1).qty,60);assert.equal(s.batches.at(-1).cost,126000);
  assert.equal(s.workOrders.W1.material,84000);assert.deepEqual(s.valueEvents.map(e=>e.amount),[6000,4000]);
});
test('T06: one late invoice splits variance across remaining stock, issued material and sold cost',()=>{
  let s=tolerantSeed();const b=receipt(s,'R1',100);b.quality='已放行';
  s.workOrders.W1={material:80000,used:0,issued:40,returned:0};
  const issue={id:'T06-ISS',org:s.organization,date:'2026-09-26',fields:{工单:'W1'}};s.docs[issue.id]=issue;
  b.cost-=80000;inventoryMove(s,issue,b,-40,'生产发料');
  const sale={id:'T06-SHIP',org:s.organization,date:'2026-09-27',fields:{}};s.docs[sale.id]=sale;
  b.cost-=40000;inventoryMove(s,sale,b,-20,'销售出库');
  const i=invoice(s,'I1',100,21);s=match(s,i.id,'T06-MATCH',[['R1',100]]);
  assert.equal(b.qty,40);assert.equal(s.batches.at(-1).cost,84000);
  assert.equal(s.workOrders.W1.material,84000);
  const entries=s.valueEvents.filter(e=>e.source===s.invoiceMatches[0].id);
  assert.deepEqual(entries.map(e=>[e.kind,e.destination,e.amount]),[['stock','R1-B',4000],['order','W1',4000],['expense','T06-SHIP',2000]]);
  assert.equal(entries.reduce((n,e)=>n+e.amount,0),s.invoiceMatches[0].delta);
  assert.equal(s.payables[0].amount,210000);assert.equal(s.estimates[0].open,0);
  const voucher=s.vouchers.find(v=>v.source===s.invoiceMatches[0].id);
  assert(voucher);assert.equal(voucher.lines.reduce((n,l)=>n+Math.round(Number(l.debit||0)*100)-Math.round(Number(l.credit||0)*100),0),0);
  assert.deepEqual(voucher.lines.filter(l=>['1403 原材料','5001 生产成本','6401 主营业务成本'].includes(l.account)).map(l=>[l.account,l.debit]),[['1403 原材料',40],['5001 生产成本',40],['6401 主营业务成本',20]]);
  const before=JSON.stringify(s);assert.equal(match(s,i.id,'T06-MATCH',[['R1',100]]),s);assert.equal(JSON.stringify(s),before);
});
test('T06: a normal RCV with a stray opening marker cannot divert price variance to legacy expense',()=>{
  let s=tolerantSeed();const b=receipt(s,'R1',100);
  s.docs.R1.opening=true;s.docs.R1.lines[0].openingStockQty=40;s.docs.R1.lines[0].expenseQty=60;s.docs.R1.lines[0].expenseAccount='6401 主营业务成本';
  assert.equal(purchaseReceiptRows(s).find(r=>r.receipt==='R1').opening,false);
  const i=invoice(s,'I1',100,21);s=match(s,i.id,'T06-STRAY-OPENING',[['R1',100]]);
  assert.equal(s.batches.find(x=>x.id===b.id).cost,210000);
  assert.deepEqual(s.valueEvents.filter(e=>e.source===s.invoiceMatches[0].id).map(e=>[e.kind,e.destination,e.amount]),[['stock',b.id,10000]]);
  assert.equal(s.vouchers.find(v=>v.source===s.invoiceMatches[0].id).lines.some(l=>l.account==='6401 主营业务成本'),false);
});
test('T06: a return received before the late invoice carries its own price variance',()=>{
  let s=tolerantSeed();const b=receipt(s,'R1',100);b.quality='已放行';b.account='1403 原材料';
  const ship={id:'T06-SHIP',code:'SHIP',status:'已完成',org:s.organization,date:'2026-09-26',fields:{客户:'T06客户'},lines:[{id:'L1',item:'葡萄糖',batch:b.id,qty:50,issuedCost:takeBatchValue(b,50)}]};s.docs[ship.id]=ship;
  inventoryMove(s,ship,b,-50,'销售出库');
  const ret={id:'T06-RET',code:'RET',status:'已完成',org:s.organization,date:'2026-09-27',fields:{原发货单:ship.id},lines:[{id:'L1',sourceLine:'L1',batch:b.id,item:'葡萄糖',qty:20}]};s.docs[ret.id]=ret;
  const returned=receiveSalesReturn(s,ret)[0];assert.equal(s.batches.find(x=>x.id===returned.batch).cost,40000);assert.deepEqual(s.vouchers.find(v=>v.source===ret.id).lines.map(l=>[l.account,l.debit,l.credit]),[['1403 原材料',400,0],['6401 主营业务成本',0,400]]);
  const i=invoice(s,'I1',100,21);s=match(s,i.id,'T06-RETURN',[['R1',100]]);
  assert.equal(s.batches.find(x=>x.id===b.id).cost,105000);
  assert.equal(s.batches.find(x=>x.id===returned.batch).cost,42000);
  const events=s.valueEvents.filter(e=>e.source===s.invoiceMatches[0].id);
  assert.deepEqual(events.map(e=>[e.kind,e.destination,e.amount]),[['stock',b.id,5000],['stock',returned.batch,2000],['expense',ship.id,3000]]);
  assert.equal(events.reduce((n,e)=>n+e.amount,0),10000);
  const voucher=s.vouchers.find(v=>v.source===s.invoiceMatches[0].id);
  assert(voucher);assert.equal(voucher.lines.reduce((n,l)=>n+Math.round(Number(l.debit||0)*100)-Math.round(Number(l.credit||0)*100),0),0);
});
test('T06: matching cannot backdate a sold-cost adjustment before the sale',()=>{
  let s=tolerantSeed();const b=receipt(s,'R1',100);b.quality='已放行';
  const ship={id:'T06-SHIP-LATE',code:'SHIP',status:'已完成',org:s.organization,date:'2026-09-29',fields:{客户:'T06客户'},lines:[{id:'L1',item:'葡萄糖',batch:b.id,qty:20,issuedCost:takeBatchValue(b,20)}]};s.docs[ship.id]=ship;
  inventoryMove(s,ship,b,-20,'销售出库');const i=invoice(s,'I1',100,21);
  const before=JSON.stringify(s);
  assert.throws(()=>match(s,i.id,'T06-TOO-EARLY',[['R1',100]]),/价差记账日期不能早于/);
  assert.equal(JSON.stringify(s),before);
  s=invoiceMatchAction(s,{invoice:i.id,date:'2026-09-30',requestId:'T06-AFTER-SALE',allocations:[{invoiceLine:'L1',receipt:'R1',receiptLine:'L1',qty:100}]},executor);
  assert.equal(s.valueEvents.find(e=>e.destination===ship.id)?.amount,2000);
  assert.equal(s.vouchers.find(v=>v.source===s.invoiceMatches[0].id)?.date,'2026-09-30');
});
test('T06: a second partial invoice cannot backdate after a later material price adjustment',()=>{
  let s=tolerantSeed();const b=receipt(s,'R1',100);b.quality='已放行';
  s.workOrders.W1={material:80000,used:0,issued:40,returned:0};
  const issue={id:'T06-ISS',code:'ISS',status:'已完成',org:s.organization,date:'2026-09-26',fields:{工单:'W1'},lines:[]};s.docs[issue.id]=issue;
  b.cost-=80000;inventoryMove(s,issue,b,-40,'生产发料');
  const first=invoice(s,'T06-I1',50,21),second=invoice(s,'T06-I2',50,22);
  s=invoiceMatchAction(s,{invoice:first.id,date:'2026-09-30',requestId:'T06-FIRST',allocations:[{invoiceLine:'L1',receipt:'R1',receiptLine:'L1',qty:50}]},executor);
  const before=JSON.stringify(s);
  assert.throws(()=>invoiceMatchAction(s,{invoice:second.id,date:'2026-09-28',requestId:'T06-BACKDATED-SECOND',allocations:[{invoiceLine:'L1',receipt:'R1',receiptLine:'L1',qty:50}]},executor),/价差记账日期不能早于/);
  assert.equal(JSON.stringify(s),before);
  s=invoiceMatchAction(s,{invoice:second.id,date:'2026-09-30',requestId:'T06-SECOND',allocations:[{invoiceLine:'L1',receipt:'R1',receiptLine:'L1',qty:50}]},executor);
  assert.equal(s.invoiceMatches.length,2);assert.equal(s.payables.reduce((n,p)=>n+p.amount,0),215000);
  assert.equal(s.valueEvents.filter(e=>e.source===s.invoiceMatches[1].id).reduce((n,e)=>n+e.amount,0),10000);
});
test('partial invoice tax and rounding use cumulative shares without losing cents',()=>{
  let s=withInvoiceTolerance(seed(modules),{netCents:10,taxCents:10,basis:'TEST-累计分币演练批准口径'});receipt(s,'R1',3,0.33);const i=invoice(s,'I1',3,0.335,13);
  s=match(s,i.id,'M1',[['R1',1]]);s=match(s,i.id,'M2',[['R1',1]]);s=match(s,i.id,'M3',[['R1',1]]);
  assert.equal(s.payables[0].amount,114);assert.equal(s.estimates[0].open,0);
  assert.equal(s.batches.at(-1).cost,101);assert.equal(s.invoiceMatches.reduce((n,m)=>n+m.tax,0),13);
  assert.deepEqual(s.invoiceMatches.map(m=>m.net),[34,33,34]);
});

test('four-way match cannot invoice more than the linked completed settlement quantity',()=>{
  let s=seed(modules);receipt(s,'R4W',10);
  const set={id:'SET-4W',code:'SET',status:'已完成',org:s.organization,date:'2026-09-25',fields:{收货单:'R4W',供应商:'演练供方',币种:'CNY',汇率:1},lines:[{id:'S1',receiptLine:'L1',item:'葡萄糖',unit:'kg',qty:2,price:20}],settlementResult:{rows:[{receiptLine:'L1',qty:2,price:20,net:4000,tax:0}]}};
  s.docs[set.id]=set;
  const apDoc={id:'AP-4W',code:'AP',status:'草稿',source:set.id,org:s.organization,date:'2026-09-28',maker:maker.id,fields:{发票号:'TEST-4W-OVER',供应商:'演练供方',实收单:'R4W',结算版本:set.id,发票金额:200,汇率:1,币种:'CNY'},lines:[{id:'I1',item:'葡萄糖',unit:'kg',qty:10,price:20,tax:0,discount:0,source:'R4W',receiptLine:'L1'}]};
  s.docs[apDoc.id]=apDoc;const registered=registerPurchaseInvoice(s,apDoc);const before=structuredClone(s);
  assert.throws(()=>invoiceMatchAction(s,{invoice:registered.id,requestId:'TEST-4W-OVER',allocations:[{invoiceLine:'I1',receipt:'R4W',receiptLine:'L1',qty:10}]},executor),/结算版本|结算余额/);
  assert.deepEqual(s,before,'a failed four-way match must not change invoice, payable, estimate, stock or ledger state');
});

test('four-way price variance stays in a review queue while tolerance policy is unset',()=>{
  let s=seed(modules);receipt(s,'R4W-PRICE',10,20);
  const set={id:'SET-4W-PRICE',code:'SET',status:'已完成',org:s.organization,date:'2026-09-25',fields:{收货单:'R4W-PRICE',供应商:'演练供方',币种:'CNY',汇率:1},lines:[{id:'S1',receiptLine:'L1',item:'葡萄糖',unit:'kg',qty:2,price:20}],settlementResult:{rows:[{receiptLine:'L1',qty:2,price:20,net:4000,tax:0}]}};
  s.docs[set.id]=set;
  const apDoc={id:'AP-4W-PRICE',code:'AP',status:'待审核',source:set.id,org:s.organization,date:'2026-09-28',maker:maker.id,fields:{发票号:'TEST-4W-PRICE',供应商:'演练供方',实收单:'R4W-PRICE',结算版本:set.id,发票金额:50,汇率:1,币种:'CNY'},lines:[{id:'I1',item:'葡萄糖',unit:'kg',qty:2,price:25,tax:0,discount:0,source:'R4W-PRICE',receiptLine:'L1'}]};
  s.docs[apDoc.id]=apDoc;const registered=registerPurchaseInvoice(s,apDoc),before={estimate:s.estimates[0].open,vouchers:s.vouchers.length,events:s.valueEvents.length,batches:structuredClone(s.batches)};
  s=invoiceMatchAction(s,{invoice:registered.id,requestId:'TEST-4W-PRICE',allocations:[{invoiceLine:'I1',receipt:'R4W-PRICE',receiptLine:'L1',qty:2}]},executor);
  assert.equal(s.invoiceMatches.length,0);assert.equal(s.payables.length,0);assert.equal(s.estimates[0].open,before.estimate);
  assert.equal(s.vouchers.length,before.vouchers);assert.equal(s.valueEvents.length,before.events);assert.deepEqual(s.batches,before.batches);
  assert.equal(s.docs[apDoc.id].financial,'待差异处理');
  assert.equal(s.purchaseMatchExceptions[0].status,'待差异处理');assert.equal(s.purchaseMatchExceptions[0].settlement,set.id);
  assert.deepEqual(s.purchaseMatchExceptions[0].differences[0],{invoiceLine:'I1',receipt:'R4W-PRICE',receiptLine:'L1',qty:2,invoiceNet:5000,settlementNet:4000,netDifference:1000,invoiceTax:0,settlementTax:0,taxDifference:0});
  assert.equal(invoiceMatchAction(s,{invoice:registered.id,requestId:'TEST-4W-PRICE',allocations:[{invoiceLine:'I1',receipt:'R4W-PRICE',receiptLine:'L1',qty:2}]},executor),s);
  assert.equal(s.purchaseMatchExceptions.length,1,'retrying the same request must not duplicate its exception');
});
test('automatic AP registration preserves the price variance state instead of reporting unpaid',()=>{
  let s=seed(modules);receipt(s,'R4W-AUTO',10,20);
  const settlement={id:'SET-4W-AUTO',code:'SET',status:'已完成',org:s.organization,date:'2026-09-25',fields:{收货单:'R4W-AUTO',供应商:'演练供方',币种:'CNY',汇率:1},lines:[{id:'S1',receiptLine:'L1',item:'葡萄糖',unit:'kg',qty:2,price:20}],settlementResult:{rows:[{receiptLine:'L1',qty:2,price:20,net:4000,tax:0}]}};
  s.docs[settlement.id]=settlement;
  const ap={id:'AP-4W-AUTO',code:'AP',status:'已批准',source:settlement.id,org:s.organization,date:'2026-09-28',maker:maker.id,fields:{发票号:'TEST-4W-AUTO',供应商:'演练供方',实收单:'R4W-AUTO',结算版本:settlement.id,发票金额:50,汇率:1,币种:'CNY'},lines:[{id:'I1',item:'葡萄糖',unit:'kg',qty:2,price:25,tax:0,discount:0,source:'R4W-AUTO',receiptLine:'L1'}]};
  s.docs[ap.id]=ap;
  const invoice=confirmInvoiceDocument(s,ap,executor);
  assert.equal(invoice.status,'差异待处理');
  assert.equal(ap.financial,'待差异处理');
  assert.equal(s.purchaseMatchExceptions?.length,1);
  assert.equal(s.payables.length,0);
  assert.equal(s.invoiceMatches.length,0);
});
test('price variance cannot quarantine an invalid material or over-invoiced allocation',()=>{
  const prepare=(item,invoiceQty)=>{
    const s=seed(modules);receipt(s,'R4W-INVALID',10,20);
    const settlement={id:'SET-4W-INVALID',code:'SET',status:'已完成',org:s.organization,date:'2026-09-25',fields:{收货单:'R4W-INVALID',供应商:'演练供方',币种:'CNY',汇率:1},lines:[{id:'S1',receiptLine:'L1',item:'葡萄糖',unit:'kg',qty:10,price:20}],settlementResult:{rows:[{receiptLine:'L1',qty:10,price:20,net:20000,tax:0}]}};
    s.docs[settlement.id]=settlement;
    const ap={id:'AP-4W-INVALID',code:'AP',status:'待审核',source:settlement.id,org:s.organization,date:'2026-09-28',maker:maker.id,fields:{发票号:'TEST-4W-INVALID',供应商:'演练供方',实收单:'R4W-INVALID',结算版本:settlement.id,发票金额:'',汇率:1,币种:'CNY'},lines:[{id:'I1',item,unit:'kg',qty:invoiceQty,price:25,tax:0,source:'R4W-INVALID',receiptLine:'L1'}]};
    s.docs[ap.id]=ap;const invoice=registerPurchaseInvoice(s,ap);
    return {s,invoice};
  };
  for(const [item,invoiceQty,matchQty,message] of [['尿素',2,2,/物料不一致/],['葡萄糖',2,3,/发票剩余数量/]]){
    const {s,invoice}=prepare(item,invoiceQty),before=JSON.stringify(s);
    assert.throws(()=>invoiceMatchAction(s,{invoice:invoice.id,requestId:'INVALID-VARIANCE',allocations:[{invoiceLine:'I1',receipt:'R4W-INVALID',receiptLine:'L1',qty:matchQty}]},executor),message);
    assert.equal(JSON.stringify(s),before,'an invalid allocation must not create a price difference task or accounting event');
  }
});
