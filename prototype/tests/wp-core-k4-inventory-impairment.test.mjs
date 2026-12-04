import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {seed,users} from '../src/erp-store.mjs';
import {inventoryImpairmentAction,inventoryProvisionAt} from '../src/domain/inventory-impairment.mjs';
import {closingChecks,reconcileSubledgers} from '../src/domain/ledger.mjs';
import {makeBackup,restoreBackup} from '../src/domain/recovery.mjs';

const modules=JSON.parse(fs.readFileSync(new URL('../src/modules.json',import.meta.url)));
const [maker,reviewer,executor]=users;
function create(state,{period='2026-09',date=period+'-30',target=10000,requestId='IMP-1',batch=state.batches.find(row=>row.qty>0)}={}){
  const price=(batch.cost-target)/100;
  return inventoryImpairmentAction(state,'create',{period,date,reason:'期末可变现净值评估',requestId,rows:[{batch:batch.id,expectedSellingPrice:price,completionCost:0,sellingExpense:0,priceSource:'期末有效销售报价',costBasis:'批次库存账面成本',expenseBasis:'销售费用测算表'}]},maker);
}
function execute(state,id){state=inventoryImpairmentAction(state,'approve',{id},reviewer);return inventoryImpairmentAction(state,'execute',{id},executor);}

test('K4 NRV assessment freezes scope and posts provision without changing quantity or gross cost',()=>{
 let s=seed(modules),batch=s.batches.find(row=>row.qty>0),before={qty:batch.qty,cost:batch.cost};s=create(s);const assessment=s.inventoryImpairmentAssessments.at(-1);
 assert.deepEqual([assessment.rows[0].bookCost,assessment.rows[0].nrv,assessment.rows[0].delta],[before.cost,before.cost-10000,10000]);assert.equal(closingChecks(s).find(row=>row.id==='inventoryImpairment').ok,false);
 s=execute(s,assessment.id);batch=s.batches.find(row=>row.id===batch.id);assert.deepEqual({qty:batch.qty,cost:batch.cost},before);assert.equal(inventoryProvisionAt(s,batch.id,'2026-09'),10000);
 const voucher=s.vouchers.find(row=>row.source===assessment.id);assert.equal(voucher.amount,10000);assert.equal(voucher.lines.reduce((n,row)=>n+row.debit-row.credit,0),0);assert.equal(closingChecks(s).find(row=>row.id==='inventoryImpairment').ok,true);
 assert.equal(reconcileSubledgers(s,{period:'2026-09',includeUnposted:true}).find(row=>row.id==='1409').difference,0);
});

test('K4 later assessment reverses only the historical provision and never above gross book cost',()=>{
 let s=seed(modules),batch=s.batches.find(row=>row.qty>0);s=create(s);s=execute(s,s.inventoryImpairmentAssessments.at(-1).id);
 s=create(s,{period:'2026-10',date:'2026-10-31',target:3000,requestId:'IMP-2',batch});const reversal=s.inventoryImpairmentAssessments.at(-1);assert.equal(reversal.rows[0].delta,-7000);s=execute(s,reversal.id);
 assert.equal(inventoryProvisionAt(s,batch.id,'2026-10'),3000);assert.equal(s.inventoryImpairmentEvents.filter(row=>row.batch===batch.id).reduce((n,row)=>n+row.amount,0),3000);assert.equal(reconcileSubledgers(s,{period:'2026-10',includeUnposted:true}).find(row=>row.id==='1409').difference,0);
});

test('K4 rejects negative NRV inputs and stale quantity or valuation facts',()=>{
 let s=seed(modules),batch=s.batches.find(row=>row.qty>0);
 assert.throws(()=>inventoryImpairmentAction(s,'create',{period:'2026-09',date:'2026-09-30',reason:'错误输入',requestId:'NEG',rows:[{batch:batch.id,expectedSellingPrice:1,completionCost:2,sellingExpense:0,priceSource:'报价',costBasis:'账面',expenseBasis:'测算'}]},maker),/可变现净值不能为负数/);
 s=create(s);const id=s.inventoryImpairmentAssessments.at(-1).id;s.batches.find(row=>row.id===batch.id).qty-=1;assert.throws(()=>inventoryImpairmentAction(s,'approve',{id},reviewer),/范围、数量、账面成本或已有准备已变化/);
});

test('K4 independent review, closed period and execution replay are controlled',()=>{
 let s=seed(modules);s=create(s);const id=s.inventoryImpairmentAssessments.at(-1).id;assert.throws(()=>inventoryImpairmentAction(s,'approve',{id},maker),/独立审核员/);
 const closed=structuredClone(s);closed.periods['2026-09']={closed:true};assert.throws(()=>inventoryImpairmentAction(closed,'approve',{id},reviewer),/期间已经关闭/);
 s=execute(s,id);const events=s.inventoryImpairmentEvents.length,vouchers=s.vouchers.length,replay=inventoryImpairmentAction(s,'execute',{id},executor);assert.equal(replay,s);assert.deepEqual([s.inventoryImpairmentEvents.length,s.vouchers.length],[events,vouchers]);
});

test('K4 same request id cannot silently change assessment facts',()=>{
 let s=seed(modules);s=create(s);const batch=s.batches.find(row=>row.qty>0);assert.throws(()=>create(s,{target:20000,requestId:'IMP-1',batch}),/相同评估请求标识对应不同内容/);
});

test('K4 backup and restore preserve assessment, events and request idempotency',async()=>{
 let s=seed(modules);s=create(s);s=execute(s,s.inventoryImpairmentAssessments.at(-1).id);const pack=await makeBackup(s,users[4]),changed=structuredClone(s);changed.inventoryImpairmentAssessments=[];changed.inventoryImpairmentEvents=[];changed.inventoryImpairmentRequests={};changed.revision++;
 const restored=await restoreBackup(changed,pack,users[4],{reason:'验证跌价台账完整恢复',expectedRevision:changed.revision});assert.deepEqual(restored.inventoryImpairmentAssessments,s.inventoryImpairmentAssessments);assert.deepEqual(restored.inventoryImpairmentEvents,s.inventoryImpairmentEvents);assert.deepEqual(restored.inventoryImpairmentRequests,s.inventoryImpairmentRequests);
});
