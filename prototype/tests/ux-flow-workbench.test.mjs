import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {srcTree,hasCode,pageTree} from './helpers/source-ast.mjs';
import {users} from '../src/erp-store.mjs';
import {demoSeed} from '../src/demo-state.mjs';
import {unifiedWorkbenchTasks,defaultProfile,canReview,canExecute,workbenchEmptyMessage} from '../src/workbench.mjs';
const modules=JSON.parse(fs.readFileSync(new URL('../src/modules.json',import.meta.url)));
const [maker,reviewer,executor,bookkeeper,admin]=users;

test('UX-FLOW-01 #8: each role opens on a view that lists its own work',()=>{
  assert.equal(defaultProfile(maker),'all','经办员 drafts purchase, sales and production documents');
  assert.equal(defaultProfile(reviewer),'finance');
  assert.equal(defaultProfile(executor),'warehouse');
  assert.equal(defaultProfile(admin),'configuration');
});

test('UX-FLOW-01 #4: every workbench row says whether the user can act on it, without changing its label',()=>{
  const state=demoSeed(modules);
  for(const user of users){
    const rows=unifiedWorkbenchTasks(state,user,defaultProfile(user),{period:'2026-09'});
    assert.ok(rows.every(row=>typeof row.actionable==='boolean'),user.role+' rows carry actionable');
    assert.ok(rows.filter(row=>/^(查看|等待)/.test(row.action)&&row.action!=='查看交接或撤回').every(row=>!row.actionable||['CFG','MIG','OPS','CLOSE'].includes(row.code)),user.role+' look-only labels are not counted as own work outside the explicitly classified queues');
  }
  const mine=unifiedWorkbenchTasks(state,maker,'all',{period:'2026-09'});
  assert.ok(mine.some(row=>row.actionable)&&mine.some(row=>!row.actionable),'the mine-only switch actually narrows the list');
  const estimates=user=>unifiedWorkbenchTasks(state,user,'finance',{period:'2026-09'}).filter(row=>row.action==='核对未票来源');
  assert.ok(estimates(maker).every(row=>row.actionable)&&estimates(reviewer).every(row=>!row.actionable),'unconditional labels follow who can match receipts');
  assert.match(workbenchEmptyMessage({baseCount:3,population:3,hidden:3}),/只看我能办/);
});

test('UX-FLOW-01 #7: list actions use the same reviewer and executor rules as the workbench',()=>{
  const state=demoSeed(modules),pending=Object.values(state.docs).find(d=>d.status==='待审核'&&d.maker===maker.id);
  assert.ok(pending,'seed has a pending document made by 经办员');
  assert.equal(canReview(pending,maker),false,'the maker never sees 审核');
  assert.equal(canReview(pending,executor),false,'an executor never sees 审核');
  assert.equal(canReview(pending,reviewer),(pending.approvalPlan?.steps[pending.approvalPlan.index]||'u2')===reviewer.id);
  const approved=Object.values(state.docs).find(d=>d.status==='已批准'&&d.code!=='VOUCH');
  assert.equal(canExecute(approved,maker),false);assert.equal(canExecute(approved,executor),!(approved.approvalPlan?.approvals||[]).some(a=>a.user===executor.id));
  // WP-04 R1-pre: the page facts below are checked on the syntax tree (tests/helpers/source-ast.mjs), not the text.
  // WP-04 R2: the page is main.jsx and the files split from it (helpers/source-ast.mjs pageTree/pageSource).
  const source=pageTree();
  assert.ok(hasCode(source,
    `canReview(x, user, rawState)
      ? <Button type="link" onClick={() => go(x.code, "A", x.id)}>审核</Button> : $_`),
    '列表审核入口按 canReview');
  assert.ok(hasCode(source,
    'canExecute(x, user) ? <Button type="link" onClick={() => go(x.code, "E", x.id)}>办理</Button> : $_'),
    '列表办理入口按 canExecute');
});

test('UX-FLOW-01 #4: explicitly classified queues follow the domain owner of each status',()=>{
  const state=demoSeed(modules),source=Object.values(state.docs).find(d=>d.code==='RCV'),invoice=state.invoices[0];
  state.purchaseMatchExceptions=[{id:'EXC-1',status:'待差异处理',source:source.id,invoice:invoice.id,supplier:invoice.supplier,differences:[],tolerance:0,maker:maker.id}];
  const row=user=>unifiedWorkbenchTasks(state,user,'finance',{period:'2026-09'}).find(r=>r.id==='EXC-1');
  assert.equal(row(reviewer)?.actionable,true,'价税差异 is returned by an independent 审核员');
  assert.equal(row(maker)?.actionable,false);
  state.recoveryQueue=[{id:'RQ-1',number:'RQ-1',status:'待审核',type:'付款',preparer:maker.id},{id:'RQ-2',number:'RQ-2',status:'已批准',type:'付款',reviewer:reviewer.id}];
  const recovery=(user,id)=>unifiedWorkbenchTasks(state,user,'configuration',{period:'2026-09'}).find(r=>r.id===id)?.actionable;
  assert.equal(recovery(reviewer,'RQ-1'),true);assert.equal(recovery(maker,'RQ-1'),false);
  assert.equal(recovery(executor,'RQ-2'),true);assert.equal(recovery(bookkeeper,'RQ-2'),false);
});

test('UX-FLOW-01 #4: month-end check rows are the bookkeeper\'s own work',()=>{
  const state=demoSeed(modules);
  const closing=user=>unifiedWorkbenchTasks(state,user,'finance',{period:'2026-09'}).filter(row=>row.action==='查看月结检查');
  assert.ok(closing(bookkeeper).length,'seed has open month-end checks');
  assert.ok(closing(bookkeeper).every(row=>row.actionable));
  assert.ok([maker,reviewer,executor].every(user=>closing(user).every(row=>!row.actionable)));
});
