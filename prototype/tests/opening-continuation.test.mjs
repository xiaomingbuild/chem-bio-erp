import {withAccountingPartners} from './accounting-fixtures.mjs';
const seed=(...args)=>withAccountingPartners(accountingBaseseed(...args),[["演练原料供应方", "供应商"]]);
import test from 'node:test';import assert from 'node:assert/strict';import fs from 'node:fs';
import {seed as accountingBaseseed,users} from '../src/erp-store.mjs';
import {importAction,inspectImport} from '../src/domain/imports.mjs';
import {openingSample} from '../src/import-samples.mjs';
import {registerPurchaseInvoice,invoiceMatchAction,purchaseReceiptRows} from '../src/domain/purchasing.mjs';
import {purchaseAdjustmentAction} from '../src/domain/purchase-adjustments.mjs';
import {contractAssetAction} from '../src/domain/contract-assets.mjs';
import {treasuryAction} from '../src/domain/treasury.mjs';
import {reconcileSubledgers,receivablesAt,closingChecks} from '../src/domain/ledger.mjs';
import {visibleState} from '../src/domain/authorization.mjs';
import {withInvoiceTolerance} from './helpers/invoice-tolerance-fixture.mjs';
const modules=JSON.parse(fs.readFileSync(new URL('../src/modules.json',import.meta.url))),[maker,reviewer,executor,,admin]=users;
function imported(edit=()=>{}){const rows=openingSample();edit(rows);let s=importAction(withInvoiceTolerance(seed(modules),{netCents:1000000,taxCents:1000000,basis:'TEST-期初暂估价税差异演练批准口径'}),'create',{number:'CONTINUE',period:'2026-09',cutoff:'2026-08-31',lines:rows,reference:structuredClone(rows)},admin);const id=s.importJobs[0].id;for(const [a,u] of [['validate',admin],['submit',admin],['approve',reviewer],['commit',executor]])s=importAction(s,a,{id},u);return s;}
function invoice(s,{qty=5,price=23.17}={}){const d={id:'AP-OPEN-CONTINUE',date:'2026-09-19',org:s.organization,maker:maker.id,fields:{发票号:'OPEN-BILL',供应商:'演练原料供应方',币种:'CNY'},lines:[{id:'I1',item:'葡萄糖',qty,unit:'kg',price,tax:13}]};s.docs[d.id]=d;return registerPurchaseInvoice(s,d);}
function match(s,i,qty,id,date='2026-09-20'){return invoiceMatchAction(s,{invoice:i.id,requestId:id,date,allocations:[{invoiceLine:'I1',receipt:s.openingReceipts[0].id,receiptLine:'OPEN-L1',qty}]},maker);}
function adjust(s,p){s=purchaseAdjustmentAction(s,'request',{date:'2026-09-25',reason:'按原始单据更正',requestId:'ADJ-'+s.revision,...p},maker);const id=s.purchaseAdjustmentRequests.at(-1).id;s=purchaseAdjustmentAction(s,'approve',{id},reviewer);return purchaseAdjustmentAction(s,'execute',{id},executor);}
const balanced=(s,period='2026-09')=>assert.deepEqual(reconcileSubledgers(s,{includeUnposted:true,period}).filter(r=>r.difference),[]);
test('opening estimate: partial matching keeps stock quantity fixed and clears exact cents cumulatively',()=>{
 let s=imported();const i=invoice(s),qty=s.batches.map(b=>b.qty);assert.equal(purchaseReceiptRows(s)[0].remaining,5);
 s=match(s,i,1.7,'M1');assert.equal(s.invoiceMatches[0].provisional,3400);assert.equal(s.invoiceMatches[0].net,3939);assert.equal(s.invoiceMatches[0].tax,512);assert.equal(s.batches.at(-1).cost,75664);assert.equal(s.estimates[0].open,6601);balanced(s);
 const repeat=match(s,i,1.7,'M1');assert.deepEqual(repeat.invoiceMatches,s.invoiceMatches);assert.deepEqual(repeat.batches,s.batches);
 s=match(s,i,3.3,'M2');assert.equal(s.estimates[0].open,0);assert.equal(s.payables.at(-1).open,13091);assert.equal(s.batches.at(-1).cost,76709);assert.deepEqual(s.batches.map(b=>b.qty),qty);assert.equal(purchaseReceiptRows(s)[0].remaining,0);balanced(s);
 const before=JSON.stringify(s);assert.throws(()=>match(s,i,0.01,'EXTRA'),/超过/);assert.equal(JSON.stringify(s),before);
});
test('opening estimate: matched credit restores provisional liability; physical return uses actual current stock value',()=>{
 let s=imported();const i=invoice(s);s=match(s,i,5,'M1');s=adjust(s,{kind:'红冲',invoice:i.id,invoiceLine:'I1',match:s.invoiceMatches[0].id,qty:1});
 assert.equal(s.purchaseCredits[0].net,2317);assert.equal(s.purchaseCredits[0].tax,301);assert.equal(s.estimates[0].open,2000);assert.equal(s.batches.at(-1).qty,37.5);assert.equal(s.batches.at(-1).cost,76392);balanced(s);
 s=adjust(s,{kind:'退货',receipt:s.openingReceipts[0].id,receiptLine:'OPEN-L1',qty:1});assert.equal(s.batches.at(-1).qty,36.5);assert.equal(s.purchaseReturns[0].cost,2037);assert.equal(s.purchaseReturns[0].variance,37);assert.equal(s.estimates[0].open,0);balanced(s);
});
test('opening estimate: declared historic expense and in-stock proportions carry the invoice delta without re-importing costs',()=>{
 let s=imported(rows=>{const e=rows.find(r=>r.kind==='暂估');e.expenseQty='2';e.expenseAccount='6401';e.reason='5kg未票，其中2kg已销售结转，3kg仍在库';});
 const i=invoice(s);s=match(s,i,5,'M1');assert.equal(s.batches.at(-1).cost,76075);assert.deepEqual(s.valueEvents.map(e=>[e.kind,e.amount]),[['stock',950],['expense',634]]);balanced(s);
 s=adjust(s,{kind:'红冲',invoice:i.id,invoiceLine:'I1',match:s.invoiceMatches[0].id,qty:5});assert.equal(s.batches.at(-1).cost,75125);assert.throws(()=>adjust(s,{kind:'退货',receipt:s.openingReceipts[0].id,receiptLine:'OPEN-L1',qty:3.1}),/已结转损益/);
 s=adjust(s,{kind:'退货',receipt:s.openingReceipts[0].id,receiptLine:'OPEN-L1',qty:3});assert.equal(s.estimates[0].open,4000);assert.equal(purchaseReceiptRows(s)[0].remaining,2);balanced(s);
 const second=registerPurchaseInvoice(s,{id:'BILL-2',date:'2026-09-26',org:s.organization,maker:maker.id,fields:{发票号:'AFTER-RETURN',供应商:'演练原料供应方'},lines:[{id:'I1',item:'葡萄糖',qty:2,unit:'kg',price:21,tax:0}]});const cost=s.batches.at(-1).cost;
 s=match(s,second,2,'M2','2026-10-01');assert.equal(s.batches.at(-1).cost,cost);assert.equal(s.valueEvents.at(-1).account,'6401 主营业务成本');assert.equal(s.valueEvents.at(-1).amount,200);balanced(s);balanced(s,'2026-10');
});
test('opening estimate: invalid source material, quantities and scope are blocked',()=>{
 for(const edit of [e=>delete e.stock,e=>e.item='另一物料',e=>e.qty='38',e=>e.expenseQty='6',e=>{e.expenseQty='1';e.expenseAccount='1403';}]){const rows=openingSample();edit(rows.find(r=>r.kind==='暂估'));const s=importAction(seed(modules),'create',{number:'BAD',period:'2026-09',cutoff:'2026-08-31',lines:rows,reference:rows},admin);assert.equal(inspectImport(s,s.importJobs[0]).ok,false);}
 let s=imported(),i=invoice(s);const narrow={id:'narrow',role:'经办员',scope:s.organization,warehouses:['成品库']};assert.throws(()=>invoiceMatchAction(s,{invoice:i.id,requestId:'NARROW',date:'2026-09-20',allocations:[{invoiceLine:'I1',receipt:s.openingReceipts[0].id,receiptLine:'OPEN-L1',qty:1}]},narrow),/仓库范围/);assert.equal(visibleState(s,narrow).openingReceipts.length,0);
});
function request(s,date='2026-10-01'){return contractAssetAction(s,'request',{receivable:s.receivables.find(a=>a.legacyKey==='CA-OPEN-01').id,requestId:'CA-'+s.revision,date,reason:'客户验收单已签署，收款权条件解除'},maker);}
test('contract asset: independent approval, October conversion and clearing preserve September balances',()=>{
 let s=imported();const ar=s.receivables.find(a=>a.legacyKey==='CA-OPEN-01'),fund=s.funds[0];s=request(s);const id=s.contractAssetRequests[0].id;
 assert.equal(closingChecks(s,{period:'2026-10'}).find(c=>c.id==='contractAssets').ok,false);
 assert.throws(()=>contractAssetAction(s,'execute',{id},executor),/未独立审核/);assert.throws(()=>contractAssetAction(s,'approve',{id},maker),/独立/);
 s=contractAssetAction(s,'approve',{id},reviewer);const amounts=s.receivables.map(a=>a.amount);s=contractAssetAction(s,'execute',{id},executor);assert.deepEqual(s.receivables.map(a=>a.amount),amounts);assert.deepEqual(contractAssetAction(s,'execute',{id},executor),s);
 assert.equal(s.receivables.find(a=>a.id===ar.id).type,'无条件应收');assert.equal(s.vouchers.at(-1).lines[0].debit,88.88);assert.equal(s.vouchers.at(-1).lines[1].credit,88.88);assert.equal(receivablesAt(s,'2026-09').find(a=>a.id===ar.id).type,'附条件合同资产');balanced(s);balanced(s,'2026-10');
 assert.throws(()=>treasuryAction(s,'clear',{requestId:'EARLY-CA-CLEAR',date:'2026-09-30',rows:[{fund:fund.id,receivable:ar.id,amount:3333}]},maker),/核销日期/);
 s=treasuryAction(s,'clear',{requestId:'CA-CLEAR',date:'2026-10-02',rows:[{fund:fund.id,receivable:ar.id,amount:3333}]},maker);assert.equal(s.receivables.find(a=>a.id===ar.id).open,5555);assert.equal(receivablesAt(s,'2026-09').find(a=>a.id===ar.id).open,8888);balanced(s);balanced(s,'2026-10');
});
test('contract asset: stale amounts, closed periods, early dates and missing permissions never mutate the source',()=>{
 let s=request(imported()),id=s.contractAssetRequests[0].id;s=contractAssetAction(s,'approve',{id},reviewer);
 for(const [edit,expectedError] of [[s=>s.receivables.find(a=>a.legacyKey==='CA-OPEN-01').open--,/送审后往来余额或版本改变，请撤回并重新申请/],[s=>s.periods['2026-10']={closed:true},/期间已经关闭，请在开放期间办理引用调整/]]){const changed=structuredClone(s);edit(changed);const before=JSON.stringify(changed);assert.throws(()=>contractAssetAction(changed,'execute',{id},executor),expectedError);assert.equal(JSON.stringify(changed),before);}
 assert.throws(()=>request(imported(),'2026-08-31'),/不能早于/);assert.throws(()=>contractAssetAction(s,'execute',{id},{...executor,operations:['查询']}),/不允许执行/);assert.throws(()=>contractAssetAction(s,'execute',{id},{...executor,scope:'另一组织'}),/组织/);
 s=contractAssetAction(s,'cancel',{id,reason:'补充验收证明后重新申请'},maker);assert.equal(s.contractAssetRequests[0].status,'已撤回');s=request(s);id=s.contractAssetRequests.at(-1).id;s=contractAssetAction(s,'reject',{id,reason:'验收附件不完整'},reviewer);assert.equal(s.contractAssetRequests.at(-1).status,'已驳回');assert.equal(s.receivables.find(a=>a.legacyKey==='CA-OPEN-01').type,'附条件合同资产');
});
