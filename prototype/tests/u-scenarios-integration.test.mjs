import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {seed,users} from '../src/erp-store.mjs';
import {demoSeed} from '../src/demo-state.mjs';
import {treasuryAction} from '../src/domain/treasury.mjs';
import {integrationAction} from '../src/domain/integration.mjs';
import {externalEventStatuses} from '../src/domain/external-interface-contract.mjs';

// WP-FIX GOV-01：§14.4 U29 银行／LIMS／库存接口重复推送。§3 原判定只做了代码判定，本文件按原型现有接口实际执行。
// 约定同 u-scenarios-purchase.test.mjs：当前不满足的结果是真实断言，用 todo 标注负责整改的 WP-FIX 问题号。
const modules=JSON.parse(fs.readFileSync(new URL('../src/modules.json',import.meta.url)));
const [maker,,executor,,admin]=users;
const customer='华北食品配料有限公司';

test('U29 (WP-FIX GOV-01) 银行到账重复推送：同一事件仅一笔有效到账和一张凭证',()=>{
  const push=s=>treasuryAction(s,'incoming',{number:'U29-BANK',customer,amount:10000,currency:'CNY',date:'2026-09-25',requestId:'U29-IN'},maker);
  const once=push(seed(modules));let twice;
  try{twice=push(once);}catch(error){assert.match(error.message,/已|重复|U29-BANK/);twice=once;}
  assert.equal(twice.funds.filter(f=>f.id==='U29-BANK').length,1);
  assert.equal(twice.vouchers.filter(v=>v.type==='客户到账').length,once.vouchers.filter(v=>v.type==='客户到账').length,'重复推送不重复记账');
});
test('U29 (WP-FIX GOV-01) 银行付款回执重复推送：同一回执仅一笔现金事件',()=>{
  const s=demoSeed(modules),unknown=s.paymentInstructions.find(i=>i.status==='结果未知');
  const result=state=>treasuryAction(state,'result',{instruction:unknown.id,result:'成功',sequence:unknown.bankVersion+1,eventId:'U29-PAY-1',date:'2026-09-30'},executor);
  const once=result(s),twice=result(once);
  assert.equal(twice.cashEvents.filter(e=>e.source===unknown.id).length,1);
  assert.equal(twice.paymentMatches.filter(m=>m.payment===unknown.id).length,once.paymentMatches.filter(m=>m.payment===unknown.id).length);
});
const document='PO-202609-0001';
const enqueue=(s,id)=>integrationAction(s,'enqueue',{document,eventId:id},admin);
const send=(s,id,outcome='成功')=>integrationAction(s,'send',{id,outcome},admin);
test('U29 (WP-FIX GOV-01) 库存／财务（U8 模拟）接口重复推送：同事件只有一个对象和一张回执',()=>{
  let s=enqueue(seed(modules),'U29-SYNC');s=enqueue(s,'U29-SYNC');s=send(send(s,'U29-SYNC'),'U29-SYNC');
  assert.equal(s.interfaceEvents.length,1);assert.equal(s.externalObjects.length,1);assert.equal(s.externalReceipts.length,1);
});
// WP-FIX F8d：运行记录另存 §13.2 执行状态（executionStatus）、业务受理状态与凭证状态；status 字段仍是投递结果（已同步／已忽略／
// 发送失败，既有断言与查证流程依赖它），下面的 todo 断言 status 本身属于 §13.2 状态集，仍未满足。
test('U29 (WP-FIX INT-01) 重复推送只有一笔有效结果，运行记录按 §13.2 分列业务受理、执行与凭证状态',()=>{
  const interfaceExecutionStatuses=['已受理','业务执行中','业务成功','业务失败','结果未知']; // §13.2 执行状态
  let s=enqueue(seed(modules),'U29-STATE-F8D');s=send(send(s,'U29-STATE-F8D'),'U29-STATE-F8D');const event=s.interfaceEvents[0];
  assert.equal(s.externalReceipts.length,1);
  assert.ok(interfaceExecutionStatuses.includes(event.executionStatus),'执行状态“'+event.executionStatus+'”不在 §13.2 五态内');
  assert.deepEqual([event.acceptanceStatus,event.executionStatus,event.postingStatus],['已受理','业务成功','未生成'],'业务成功与凭证记账分开');
});
test('U29 (WP-FIX INT-01) 接口状态采用 §13.2 五态，业务受理与记账状态分开',{todo:'INT-01：运行记录 status 字段仍为投递结果，§13.2 五态另存于 executionStatus（F8d）；status 与目录状态集统一待 Q12 接口范围确认后改造'},()=>{
  const s=send(enqueue(seed(modules),'U29-STATE'),'U29-STATE'),event=s.interfaceEvents[0];
  assert.ok(externalEventStatuses.includes(event.status),'U8 事件状态“'+event.status+'”不在 §13.2 五态内');
  assert.ok(event.acceptanceStatus&&event.postingStatus,'业务受理与记账状态没有分开');
});
test('U29 (WP-FIX INT-01) LIMS 检验结果重复推送：同一结果只回写一次',{todo:'INT-01：LIMS 接入（依 Q12 分期）'},()=>{
  const push=s=>integrationAction(s,'receiveLims',{eventId:'U29-LIMS-1',inspection:'QC-202609-0001',reportVersion:1,results:[{item:'含量',result:98}]},admin);
  const once=push(seed(modules)),twice=push(once);
  assert.equal(twice.externalReceipts.filter(r=>r.event==='U29-LIMS-1').length,1);
});
