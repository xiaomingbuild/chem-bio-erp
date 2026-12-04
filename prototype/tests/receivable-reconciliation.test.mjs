import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {seed,users} from '../src/erp-store.mjs';
import {receivableStatementAction,receivableStatementBasis} from '../src/domain/receivable-reconciliation.mjs';
import {accountingPartnerReference,withAccountingPartners} from './accounting-fixtures.mjs';

const modules=JSON.parse(fs.readFileSync(new URL('../src/modules.json',import.meta.url)));
const [maker,reviewer,executor]=users;
function state(){
  const customer='对账客户',s=withAccountingPartners(seed(modules),[[customer,'客户']]);
  const partner=accountingPartnerReference(s,customer,'客户');
  s.receivables=[
    {id:'AR-A',source:'SRC-A',customer,org:s.organization,date:'2026-08-20',period:'2026-08',type:'无条件应收',amount:10000,open:7000,version:1,...partner},
    {id:'AR-B',source:'SRC-B',customer,org:s.organization,date:'2026-09-12',period:'2026-09',type:'无条件应收',amount:5000,open:5000,version:1,...partner},
    {id:'CA-C',source:'SRC-C',customer,org:s.organization,date:'2026-09-15',period:'2026-09',type:'附条件合同资产',amount:4000,open:4000,version:1,...partner}
  ];
  s.cashMatches=[{id:'MATCH-A',source:'CLEAR-A',receivable:'AR-A',customer,org:s.organization,date:'2026-09-20',period:'2026-09',amount:3000,reversals:[]}];
  return {s,customer};
}

test('customer statement freezes period balances and keeps contract assets separate by scope',()=>{
  const {s,customer}=state(),unconditional=receivableStatementBasis(s,{customer,period:'2026-09'}),all=receivableStatementBasis(s,{customer,period:'2026-09',scope:'全部收款权'});
  assert.deepEqual([unconditional.opening,unconditional.movement,unconditional.ending],[10000,2000,12000]);
  assert.equal(unconditional.lines.some(row=>row.id==='CA-C'),false);
  assert.deepEqual([all.opening,all.movement,all.ending],[10000,6000,16000]);
  assert.equal(all.lines.find(row=>row.id==='AR-A').movement,-3000);
});

test('customer statement requires independent review and records differences without changing ledger',()=>{
  let {s,customer}=state();
  s=receivableStatementAction(s,'prepare',{requestId:'STMT-1',customer,period:'2026-09',scope:'无条件应收'},maker);
  const id=s.receivableStatements[0].id,before=structuredClone(s.receivables);
  assert.throws(()=>receivableStatementAction(s,'review',{id,version:1,externalBalance:120,note:'余额一致',evidence:'客户邮件回执'},maker),/独立/);
  s=receivableStatementAction(s,'review',{id,version:1,externalBalance:119,note:'客户少列一元，持续跟踪',evidence:'客户邮件回执'},reviewer);
  assert.equal(s.receivableStatements[0].status,'差异待跟踪');assert.equal(s.receivableStatements[0].difference,-100);assert.deepEqual(s.receivables,before);
});

test('stale customer statement and duplicate active statement fail atomically',()=>{
  let {s,customer}=state();
  s=receivableStatementAction(s,'prepare',{requestId:'STMT-1',customer,period:'2026-09',scope:'无条件应收'},maker);
  const id=s.receivableStatements[0].id;
  assert.throws(()=>receivableStatementAction(s,'prepare',{requestId:'STMT-2',customer,period:'2026-09',scope:'无条件应收'},executor),/已有待核对/);
  s.cashMatches.push({id:'MATCH-B',source:'CLEAR-B',receivable:'AR-B',customer,org:s.organization,date:'2026-09-25',period:'2026-09',amount:100,reversals:[]});
  const before=structuredClone(s);
  assert.throws(()=>receivableStatementAction(s,'review',{id,version:1,externalBalance:119,note:'核对',evidence:'客户回执'},reviewer),/余额已变化/);
  assert.deepEqual(s,before);
});
