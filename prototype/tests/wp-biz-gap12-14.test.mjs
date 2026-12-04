import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {seed,users} from '../src/erp-store.mjs';
import {canIndependentlyAccount,environmentFinancialAction,environmentReceiptAction,environmentReceiptSummary,outsourcingAccountingAction} from '../src/domain/business-acceptance.mjs';
import {workbenchQueues} from '../src/workbench.mjs';

const modules=JSON.parse(fs.readFileSync(new URL('../src/modules.json',import.meta.url)));
const [maker,reviewer,executor,accountant]=users;
const money=value=>Math.round(value*100);
function outFixture(){
  const s=seed(modules),d=s.docs['OUT-202609-0001'];d.status='已完成';d.maker=maker.id;d.fields['加工费']=360;d.lines=[{id:'L1',receivedBatch:'RM-W1',outsideBatch:'RM-OUT1',lossValue:1000}];d.approvalPlan={approvals:[{user:reviewer.id}]};d.outsourcingExecution={by:executor.id,on:d.date,payable:'AP-OUT-'+d.id,fee:money(360),status:'待会计对账'};s.payables.push({id:'AP-OUT-'+d.id,source:d.id,supplier:'江南生物材料有限公司',amount:money(360),open:money(360),org:d.org,date:d.date,type:'委外加工'});s.vouchers.push({id:'V-OUT',source:d.id,status:'待审核',lines:[]});return {s,d};
}
function envFixture(){
  const s=seed(modules),d=s.docs['ENV-202609-0001'];s.accessDate='2026-10-01';d.status='已完成';d.maker=maker.id;d.fields['处理费用']=150;d.lines=[{id:'L1',qty:100,actual:100}];d.approvalPlan={approvals:[{user:reviewer.id}]};d.environmentExecution={by:executor.id,on:d.date,payable:'AP-ENV-'+d.id,fee:money(150)};d.environmentReceipt={total:100,received:0,remaining:100,unit:'kg',status:'待回执',receipts:[]};s.payables.push({id:'AP-ENV-'+d.id,source:d.id,supplier:'示例环保服务有限公司',amount:money(150),open:money(150),org:d.org,date:d.date,type:'环保处理'});s.vouchers.push({id:'V-ENV',source:d.id,status:'待审核',lines:[]});return {s,d};
}

test('GAP-12 confirms the existing outsourcing payable without changing AP, voucher or material facts',()=>{
  const {s,d}=outFixture(),before={payables:structuredClone(s.payables),vouchers:structuredClone(s.vouchers),lines:structuredClone(d.lines)};
  const payload={requestId:'OUT-ACC-1',reason:'合同验收与加工费应付金额一致',at:'2026-09-30'},next=outsourcingAccountingAction(s,d.id,'确认',payload,accountant);
  assert.deepEqual([next.docs[d.id].outsourcingAccounting.status,next.docs[d.id].outsourcingAccounting.payable],['已确认','AP-OUT-'+d.id]);
  assert.deepEqual({payables:next.payables,vouchers:next.vouchers,lines:next.docs[d.id].lines},before);
  assert.equal(outsourcingAccountingAction(next,d.id,'确认',payload,accountant),next,'精确重放不新增对账或应付');
});

test('GAP-12 rejects self reconciliation, duplicate AP and changed replay content',()=>{
  const {s,d}=outFixture(),payload={requestId:'OUT-ACC-2',reason:'核对一致',at:'2026-09-30'};
  assert.throws(()=>outsourcingAccountingAction(s,d.id,'确认',payload,executor),/记账岗位|独立/);
  assert.equal(canIndependentlyAccount(d,{...accountant,id:reviewer.id},[executor.id]),false,'审核人即使切换为记账岗位也不能承接');
  assert.equal(canIndependentlyAccount(d,{...accountant,id:executor.id},[executor.id]),false,'业务执行人即使切换为记账岗位也不能承接');
  const duplicate=structuredClone(s);duplicate.payables.push({...duplicate.payables.at(-1),id:'AP-OUT-DUP'});assert.throws(()=>outsourcingAccountingAction(duplicate,d.id,'确认',payload,accountant),/重复应付/);
  const next=outsourcingAccountingAction(s,d.id,'确认',payload,accountant);assert.throws(()=>outsourcingAccountingAction(next,d.id,'确认',{...payload,reason:'改写意见'},accountant),/不同内容/);
  assert.throws(()=>outsourcingAccountingAction(next,d.id,'确认',{...payload,at:'2026-10-01'},accountant),/不同内容/);
});

test('GAP-12 allows the accountant to return a real amount mismatch without confirming it',()=>{
  const {s,d}=outFixture(),payable=s.payables.find(row=>row.source===d.id);payable.amount+=1;
  const payload={requestId:'OUT-MISMATCH',reason:'既有应付与执行加工费相差0.01，退回核查',at:'2026-09-30'};
  assert.throws(()=>outsourcingAccountingAction(s,d.id,'确认',payload,accountant),/须先退回差异/);
  const next=outsourcingAccountingAction(s,d.id,'退回',payload,accountant);assert.equal(next.docs[d.id].outsourcingAccounting.status,'已退回');
});

test('GAP-13 records partial environmental receipts, preserves balance and closes only at zero',()=>{
  let {s,d}=envFixture();
  s=environmentReceiptAction(s,d.id,{requestId:'ENV-R-1',number:'HW-001',date:'2026-09-30',qty:40,basis:'处置方回执附件 A'},executor);
  assert.deepEqual(environmentReceiptSummary(s.docs[d.id]),{total:100,received:40,remaining:60,status:'部分回执'});
  assert.equal(environmentReceiptAction(s,d.id,{requestId:'ENV-R-1',number:'HW-001',date:'2026-09-30',qty:40,basis:'处置方回执附件 A'},executor),s);
  assert.throws(()=>environmentReceiptAction(s,d.id,{requestId:'ENV-R-FUTURE',number:'HW-FUTURE',date:'2026-10-02',qty:1,basis:'未来回执'},executor),/不能晚于当前业务日期/);
  assert.throws(()=>environmentReceiptAction(s,d.id,{requestId:'ENV-R-X',number:'HW-X',date:'2026-09-30',qty:61,basis:'超额回执'},executor),/超过交接数量/);
  s=environmentReceiptAction(s,d.id,{requestId:'ENV-R-2',number:'HW-002',date:'2026-10-01',qty:60,basis:'处置方结清回执附件 B'},executor);
  assert.deepEqual(environmentReceiptSummary(s.docs[d.id]),{total:100,received:100,remaining:0,status:'已结清'});
});

test('GAP-13 stores the default date and rejects receipts before the handover business date',()=>{
  let {s,d}=envFixture();d.date='2026-09-30';
  assert.throws(()=>environmentReceiptAction(s,d.id,{requestId:'ENV-EARLY',number:'HW-EARLY',date:'2026-09-29',qty:1,basis:'提前日期'},executor),/不能早于实际业务发生日期/);
  s=environmentReceiptAction(s,d.id,{requestId:'ENV-DEFAULT-DATE',number:'HW-NODATE',date:'',qty:1,basis:'当前日回执'},executor);
  assert.equal(s.docs[d.id].environmentReceipt.receipts[0].date,'2026-10-01');
});

test('GAP-14 requires settled receipts and independent finance, and never capitalises or posts twice',()=>{
  let {s,d}=envFixture(),before={payables:structuredClone(s.payables),vouchers:structuredClone(s.vouchers)};
  const payload={requestId:'ENV-F-1',allocation:'2026-09 环保处理期间费用',evidence:'AP-ENV 与转移联单、结清回执一致',reason:'确认期间费用归属',at:'2026-10-01'};
  assert.throws(()=>environmentFinancialAction(s,d.id,'确认',payload,accountant),/回执尚未结清/);
  s=environmentReceiptAction(s,d.id,{requestId:'ENV-R-F',number:'HW-FINAL',date:'2026-10-01',qty:100,basis:'结清回执'},executor);
  assert.throws(()=>environmentFinancialAction(s,d.id,'确认',payload,executor),/记账岗位|独立/);
  assert.throws(()=>environmentFinancialAction(s,d.id,'确认',payload,{...accountant,id:executor.id}),/独立/);
  assert.throws(()=>environmentFinancialAction(s,d.id,'确认',{...payload,compensation:1},accountant),/赔偿收付模型尚未确认/);
  s=environmentFinancialAction(s,d.id,'确认',payload,accountant);
  assert.deepEqual([s.docs[d.id].environmentFinancial.status,s.docs[d.id].environmentFinancial.capitalized],['已确认',false]);
  assert.deepEqual({payables:s.payables,vouchers:s.vouchers},before);assert.equal(environmentFinancialAction(s,d.id,'确认',payload,accountant),s);
  assert.throws(()=>environmentFinancialAction(s,d.id,'确认',{...payload,at:'2026-09-30'},accountant),/不同内容/);
});

test('GAP-14 legacy completed ENV can use its existing AP without an execution marker',()=>{
  let {s,d}=envFixture();delete d.environmentExecution;d.environmentReceipt={total:100,received:100,remaining:0,status:'已结清',receipts:[{requestId:'LEGACY-R',number:'LEGACY',date:'2026-09-30',qty:100,basis:'历史回执',by:executor.id,fingerprint:{requestId:'LEGACY-R',number:'LEGACY',date:'2026-09-30',qty:100,basis:'历史回执'}}]};
  s=environmentFinancialAction(s,d.id,'确认',{requestId:'LEGACY-F',allocation:'2026-09 环保费用',evidence:'历史应付与回执',reason:'补充财务承接',at:'2026-10-01'},accountant);
  assert.equal(s.docs[d.id].environmentFinancial.status,'已确认');
});

test('GAP-12/13/14 tasks are reachable from role workbenches',()=>{
  const out=outFixture(),env=envFixture();Object.assign(out.s.docs,{[env.d.id]:env.d});out.s.payables.push(...env.s.payables.filter(row=>row.source===env.d.id));out.s.vouchers.push(...env.s.vouchers.filter(row=>row.source===env.d.id));
  const finance=workbenchQueues(out.s,accountant,'finance'),warehouse=workbenchQueues(out.s,executor,'warehouse');
  assert.ok(finance.some(queue=>queue.key==='outsourcingAccounting'&&queue.rows.some(row=>row.id===out.d.id)));
  assert.ok(finance.some(queue=>queue.key==='environmentAccounting'&&queue.rows.some(row=>row.id===env.d.id)));
  assert.ok(warehouse.some(queue=>queue.key==='environmentReceipts'&&queue.rows.some(row=>row.id===env.d.id)));
  const conflicted=workbenchQueues(out.s,{...accountant,id:reviewer.id},'finance');
  assert.equal(conflicted.find(queue=>queue.key==='outsourcingAccounting').rows.find(row=>row.id===out.d.id).action,'查看委外应付');
  assert.equal(conflicted.find(queue=>queue.key==='environmentAccounting').rows.find(row=>row.id===env.d.id).action,'查看环保费用依据');
});
