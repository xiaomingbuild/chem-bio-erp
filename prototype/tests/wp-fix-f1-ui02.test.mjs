import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {srcTree,hasCode,jsxAttributes} from './helpers/source-ast.mjs';
import {createRequire} from 'node:module';
import {command,users} from '../src/erp-store.mjs';
import {demoSeed} from '../src/demo-state.mjs';
import {inspectionPlanPreview} from '../src/domain/inspection-plan.mjs';
import {nodeProgress} from '../src/flow-progress.mjs';
import {unifiedWorkbenchTasks,workbenchQueues} from '../src/workbench.mjs';

// WP-FIX F1 UI-02 (§14.4 U02/U03: incoming material is inspected before it can be released, settled and paid).
// The named confirmer of a sampling plan must see the pending step and role in the status fields, find the task in
// the workbench and see who must confirm; the confirm and return buttons themselves were fixed by U2SRC-03.
const modules=JSON.parse(fs.readFileSync(new URL('../src/modules.json',import.meta.url)));
const [maker,confirmer,executor,accountant]=users;
const qc=modules.find(row=>row.code==='QC');
const require=createRequire(import.meta.url);

function requested(){
  let s=demoSeed(modules);
  const d=Object.values(s.docs).find(row=>row.code==='QC'&&row.status==='草稿'&&row.inspectionPlanContractVersion===1);
  assert.ok(d,'全新演示数据须有严格取样方案流程的请验草稿');
  const preview=inspectionPlanPreview(s,d.id,maker);
  s=command(s,modules,d.id,'requestInspectionPlan',maker,{requestId:'F1-UI02-REQ',expectedVersion:d.version,at:d.date+'T10:00',basis:'F1 按受控标准取样',confirmer:confirmer.id,attachments:[{id:'F1-FILE',name:'F1-取样依据.txt',version:1,size:3,data:'data:text/plain;base64,U0lN'}],preview},d.version);
  assert.equal(s.docs[d.id].inspectionPlan.stage,'待确认');
  return {s,id:d.id};
}

test('WP-FIX UI-02 (U02/U03): while a sampling plan waits for its named confirmer the status fields name that confirmer, not the 质量员 who prepared it',()=>{
  const {s,id}=requested(),progress=nodeProgress(qc,s.docs[id],s);
  assert.ok(progress,'待确认取样方案须有当前环节');
  assert.equal(progress.stage,'取样方案待确认');
  assert.match(progress.assignee,new RegExp(confirmer.name),'办理岗位须显示具名方案确认人');
  assert.doesNotMatch(progress.assignee,/质量员/);
  assert.equal(progress.button,null,'状态字段之外不显示流程按钮文案');
  // Before the request and after confirmation the plan stage no longer points at the confirmer.
  const draft=demoSeed(modules),before=Object.values(draft.docs).find(row=>row.code==='QC'&&row.status==='草稿'&&row.inspectionPlanContractVersion===1);
  assert.equal(nodeProgress(qc,before,draft).assignee,undefined);
  const confirmed=command(s,modules,id,'confirmInspectionPlan',confirmer,{requestId:'F1-UI02-OK',expectedVersion:s.docs[id].version,at:s.docs[id].date+'T11:00',reason:'F1 核对批次、方法和检验项目'},s.docs[id].version);
  const next=nodeProgress(qc,confirmed.docs[id],confirmed);
  assert.equal(next.step,'N04','方案确认后转样品交接');assert.equal(next.assignee,undefined);
});

test('WP-FIX UI-02 (U02/U03): the named confirmer finds the plan confirmation in the workbench; nobody else is asked to confirm it',()=>{
  const {s,id}=requested();
  for(const profile of ['quality','all']){
    const row=unifiedWorkbenchTasks(s,confirmer,profile).find(task=>task.code==='QC'&&task.id===id);
    assert.ok(row,profile+' 工作台缺少确认人的取样方案确认任务');
    assert.equal(row.action,'确认取样方案');assert.equal(row.actionable,true);assert.equal(row.view,'D');
  }
  assert.ok(workbenchQueues(s,confirmer,'quality').some(queue=>queue.key==='inspectionPlans'&&queue.rows.some(row=>row.id===id)));
  for(const other of [maker,executor,accountant]){
    const row=unifiedWorkbenchTasks(s,other,'all').find(task=>task.code==='QC'&&task.id===id);
    assert.ok(!row||!row.actionable,other.name+' 不得被列为方案确认办理人');
  }
  // A reviewer who is not the named confirmer of this round only sees the plan.
  const other=structuredClone(s);other.docs[id].inspectionPlan.request.confirmer='u9';
  assert.ok(!unifiedWorkbenchTasks(other,confirmer,'all').some(task=>task.code==='QC'&&task.id===id&&task.actionable),'非本轮具名确认人不得被列为办理人');
  const confirmed=command(s,modules,id,'confirmInspectionPlan',confirmer,{requestId:'F1-UI02-OK2',expectedVersion:s.docs[id].version,at:s.docs[id].date+'T11:00',reason:'F1 核对'},s.docs[id].version);
  assert.ok(!unifiedWorkbenchTasks(confirmed,confirmer,'all').some(task=>task.code==='QC'&&task.id===id&&task.action==='确认取样方案'),'确认后任务关闭');
});

test('WP-FIX UI-02 (U02/U03): the plan shows the named confirmer by name, not the account id',()=>{
  const {transformSync}=require('esbuild'),React=require('react'),{renderToStaticMarkup}=require('react-dom/server');
  const {code}=transformSync(fs.readFileSync(new URL('../src/InspectionPlanPanel.jsx',import.meta.url),'utf8'),{loader:'jsx',format:'cjs',jsx:'automatic'});
  const panel={exports:{}};new Function('require','module','exports',code)(require,panel,panel.exports);
  // The QC page passes the confirmer choices it offers (QualityChainPanel); the stored plan holds the account id.
  // WP-04 R1-pre: checked on the syntax tree (tests/helpers/source-ast.mjs), not the text.
  assert.ok(hasCode(srcTree('QualityChainPanel.jsx'),
    jsxAttributes("confirmers={users.filter(row=>row.role==='审核员'&&row.id!==document.maker)"
      +".map(row=>({value:row.id,label:`${row.name} · ${row.role}`}))}")),
    '确认人选项为审核员且不含制单人，按姓名显示');
  const confirmers=users.filter(row=>row.role==='审核员').map(row=>({value:row.id,label:`${row.name} · ${row.role}`}));
  const html=renderToStaticMarkup(React.createElement(panel.exports.default,{plan:{stage:'待确认',request:{basis:'TEST',confirmer:'u2',attachments:[],at:'2026-09-30T10:00'}},confirmers,readOnly:true}));
  assert.match(html,/王宁/,'具名确认人须显示姓名');
  assert.doesNotMatch(html,/>u2</,'不得只显示内部账号');
});
