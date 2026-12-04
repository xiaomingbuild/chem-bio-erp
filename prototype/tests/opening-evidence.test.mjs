import {withAccountingPartners} from './accounting-fixtures.mjs';
const seed=(...args)=>withAccountingPartners(accountingBaseseed(...args),[["演练原料供应方", "供应商"]]);
import test from 'node:test';import assert from 'node:assert/strict';import fs from 'node:fs';
import {seed as accountingBaseseed,users} from '../src/erp-store.mjs';import {openingSample} from '../src/import-samples.mjs';import {importAction} from '../src/domain/imports.mjs';
import {estimateEvidenceAction,needsEstimateEvidence,exportEstimateEvidence} from '../src/domain/opening-evidence.mjs';
import {purchaseReceiptRows,registerPurchaseInvoice,invoiceMatchAction} from '../src/domain/purchasing.mjs';
import {closingChecks,reconcileSubledgers} from '../src/domain/ledger.mjs';import {visibleState} from '../src/domain/authorization.mjs';
import {withInvoiceTolerance} from './helpers/invoice-tolerance-fixture.mjs';
const modules=JSON.parse(fs.readFileSync(new URL('../src/modules.json',import.meta.url))),[maker,reviewer,executor,,admin]=users;
function legacy(){const rows=openingSample();let s=importAction(withInvoiceTolerance(seed(modules),{netCents:1000000,taxCents:1000000,basis:'TEST-期初补证价税差异演练批准口径'}),'create',{number:'OLD-AMOUNT',cutoff:'2026-08-31',period:'2026-09',lines:rows,reference:rows},admin);const id=s.importJobs[0].id;for(const [a,u] of [['validate',admin],['submit',admin],['approve',reviewer],['commit',executor]])s=importAction(s,a,{id},u);
 // Reproduce the documented pre-source v3 data shape: only amount and party
 // were committed; it had no openingReceipts and estimate.source was raw row id.
 const e=s.estimates[0],original=s.importRows.find(r=>r.kind==='暂估');e.source=original.id;s.openingReceipts=[];
 for(const collection of [s.importRows,s.importJobs[0].lines,s.importJobs[0].reference,s.importJobs[0].originalLines,s.importJobs[0].originalReference])for(const r of collection.filter(r=>r.kind==='暂估'))for(const k of ['qty','unit','item','stock','reason','expenseQty','expenseAccount'])delete r[k];return s;
}
const evidence=()=>structuredClone(openingSample().find(r=>r.kind==='暂估'));
const payload=s=>({estimate:s.estimates[0].id,number:'BZ-OLD-1',date:'2026-10-05',reason:'取得原实收未票5kg明细和仓库期初签认',line:evidence(),reference:evidence(),files:[{name:'source.csv',content:'preserved original text'},{name:'control.csv',content:'independent control text'}]});
const econ=s=>({batches:s.batches,moves:s.moves,opening:s.openingLedger,originals:s.importRows,ap:s.payables,vouchers:s.vouchers,amount:s.estimates[0].amount,open:s.estimates[0].open});
function requested(){const s=legacy();return estimateEvidenceAction(s,'request',payload(s),maker);}
const act=(s,a,p={},u=executor)=>estimateEvidenceAction(s,a,{id:s.estimateEvidenceRequests[0].id,...p},u);
test('old amount-only estimate: independent supplementation preserves original economics and enables partial matching',()=>{
 let s=legacy(),p=payload(s);assert.equal(needsEstimateEvidence(s,s.estimates[0]),true);assert.equal(closingChecks(s).find(c=>c.id==='openingSources').ok,false);const before=structuredClone(econ(s));s=estimateEvidenceAction(s,'request',p,maker);assert.deepEqual(econ(s),before);assert.throws(()=>act(s,'approve',{},maker),/独立/);assert.throws(()=>act(s,'execute'),/未独立/);s=act(s,'approve',{},reviewer);s=act(s,'execute');assert.deepEqual(econ(s),before);assert.deepEqual(act(s,'execute'),s);assert.equal(s.estimates[0].previousSource,before.originals.find(r=>r.kind==='暂估').id);assert.equal(purchaseReceiptRows(s)[0].remaining,5);assert.equal(closingChecks(s).find(c=>c.id==='openingSources').ok,true);
 const i=registerPurchaseInvoice(s,{id:'LATE-INVOICE',org:s.organization,date:'2026-10-06',maker:maker.id,fields:{发票号:'BZ-INV',供应商:'演练原料供应方'},lines:[{id:'I1',item:'葡萄糖',unit:'kg',qty:2.3,price:22.13,tax:0}]});s=invoiceMatchAction(s,{invoice:i.id,date:'2026-10-06',requestId:'PART-1',allocations:[{invoiceLine:'I1',receipt:s.estimates[0].source,receiptLine:'OPEN-L1',qty:2.3}]},maker);assert.equal(s.invoiceMatches[0].provisional,4600);assert.equal(s.invoiceMatches[0].net,5090);assert.equal(s.estimates[0].open,5401);assert.equal(s.batches.at(-1).cost,75615);assert.equal(s.batches.at(-1).qty,37.5);for(const period of ['2026-09','2026-10'])assert.deepEqual(reconcileSubledgers(s,{period,includeUnposted:true}).filter(r=>r.difference),[]);
});
test('supplement rejects two matching files that change original supplier, amount, identity or date',()=>{
 for(const [key,value] of [['amount','100.02'],['supplier','其他供应商'],['key','OTHER'],['date','2026-08-25']]){const s=legacy(),p=payload(s);p.line[key]=value;p.reference[key]=value;const before=JSON.stringify(s);assert.throws(()=>estimateEvidenceAction(s,'request',p,maker),/原已入账/);assert.equal(JSON.stringify(s),before);}
 const s=legacy(),p=payload(s);p.reference.qty='4.9';assert.throws(()=>estimateEvidenceAction(s,'request',p,maker),/逐字段/);p.reference=p.line;p.line.qty='37.500001';assert.throws(()=>estimateEvidenceAction(s,'request',p,maker),/累计在库/);
});
test('supplement rechecks original balances, immutable evidence and cutoff configuration after approval',()=>{
 const s=act(requested(),'approve',{},reviewer);
 for(const edit of [s=>s.estimates[0].open--,s=>s.estimateEvidenceRequests[0].originalFiles[0].content='changed',s=>s.estimateEvidenceRequests[0].line.qty='4',s=>s.estimateEvidenceRequests[0].reason='changed']){const changed=structuredClone(s);edit(changed);const before=JSON.stringify(changed);assert.throws(()=>act(changed,'execute'),/变化|改变/);assert.equal(JSON.stringify(changed),before);}
 const changed=structuredClone(s);changed.estimateEvidenceRequests[0].version++;assert.throws(()=>act(changed,'execute',{version:s.estimateEvidenceRequests[0].version}),/版本/);
});
test('supplement supports rejection, withdrawal, repeat protection and does not silently overwrite originals',()=>{
 let s=requested();assert.deepEqual(estimateEvidenceAction(s,'request',payload(legacy()),maker),s);const p=payload(legacy());p.reason='different';assert.throws(()=>estimateEvidenceAction(s,'request',p,maker),/内容不同/);assert.throws(()=>act(s,'reject',{},reviewer),/驳回依据/);s=act(s,'reject',{reason:'缺少原磅单'},reviewer);assert.equal(s.estimateEvidenceRequests[0].status,'已驳回');p.number='BZ-OLD-2';s=estimateEvidenceAction(s,'request',p,maker);s=estimateEvidenceAction(s,'cancel',{id:s.estimateEvidenceRequests[1].id,reason:'更换独立签认资料'},maker);assert.equal(s.estimateEvidenceRequests[1].status,'已撤回');assert.equal(purchaseReceiptRows(s).length,0);
});
test('supplement export and every stage retain source warehouse and current permission boundaries',()=>{
 let s=requested();const narrow={...executor,id:'narrow',warehouses:['成品库']};assert.throws(()=>estimateEvidenceAction(legacy(),'request',payload(legacy()),{...maker,warehouses:['成品库']}),/仓库/);assert.throws(()=>act(s,'approve',{}, {...reviewer,warehouses:['成品库']}),/仓库/);s=act(s,'approve',{},reviewer);assert.throws(()=>act(s,'execute',{},narrow),/仓库/);assert.equal(visibleState(s,narrow).estimateEvidenceRequests.length,0);assert.throws(()=>exportEstimateEvidence(s,s.estimateEvidenceRequests[0].id,narrow),/仓库/);assert.throws(()=>act(s,'execute',{}, {...executor,operations:['查询']}),/不允许执行/);const result=exportEstimateEvidence(s,s.estimateEvidenceRequests[0].id,maker);assert.ok(result.csv.includes('5'));assert.equal(result.state.events.at(-1).action,'导出期初补证资料');
});
test('nonfinancial supplementation may complete after opening period close but cannot fabricate missing import proof',()=>{
 let s=requested();s.periods['2026-09'].closed=true;const before=structuredClone(econ(s));s=act(s,'approve',{},reviewer);s=act(s,'execute');assert.deepEqual(econ(s),before);assert.equal(s.openingReceipts.length,1);
 s=legacy();s.importRows=s.importRows.filter(r=>r.kind!=='暂估');assert.throws(()=>estimateEvidenceAction(s,'request',payload(s),maker),/原件缺失/);
});
