import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {srcTree,hasCode,callsTo,calleeName,functionNamed,inFunction,pattern,matches,pageTree} from './helpers/source-ast.mjs';
import zlib from 'node:zlib';
import {command,users,save,create} from '../src/erp-store.mjs';
import {demoSeed} from '../src/demo-state.mjs';
import {storedState,pageView} from '../src/state/page-load.mjs';
import {hydrateDocuments} from '../src/state/hydrate-documents.mjs';
import {configurationCommand} from '../src/domain/configuration.mjs';
import {pricePolicyUnitPending} from '../src/domain/commercial-configuration.mjs';
import {inspectionPlanPreview} from '../src/domain/inspection-plan.mjs';
import {nodeProgress,progressStep,progressRole} from '../src/flow-progress.mjs';
import {unifiedWorkbenchTasks,workbenchQueues} from '../src/workbench.mjs';
import {prepareDemoComplianceConsumer} from '../src/demo-compliance.mjs';
import {previewPartnerTradeScope} from '../src/domain/partner-trade-scope.mjs';
import {withCommercialConfigurationPreview} from './helpers/commercial-configuration-fixture.mjs';

// WP-FIX F1 independent review round 2. UI-01 maps to §14.4 U01/U08 (purchase and sales entry); UI-02 maps to
// U02/U03 (incoming material is inspected before release); STATE-01 has no U number of its own.
const modules=JSON.parse(fs.readFileSync(new URL('../src/modules.json',import.meta.url)));
const [maker,reviewer,executor,,admin]=users;
const J=value=>JSON.stringify(value);
const frozen=d=>!['草稿','已退回'].includes(d.status);

// A real browser save written by the pre-U2SRC page load (main.jsx hydrate() at 2354b82, run twice on its own demo
// seed). Generator: review-evidence/wp-fix/F1/review-r2/make-old-save.mjs. Unlike a save modelled from today's seed,
// its configuration is the configuration of that time: the SIM price policies have no priceUnit yet.
const realOldSave=()=>JSON.parse(zlib.gunzipSync(fs.readFileSync(new URL('./fixtures/pre-u2src-browser-save.json.gz',import.meta.url))));

function submitNew(loaded,code){
  const template=Object.values(loaded.docs).find(d=>d.code===code&&d.lines?.length),made=create(loaded,modules,code,maker,'2026-09-30'),id=made.id;
  let s=save(made.s,modules,id,{fields:{...template.fields,业务日期:'2026-09-30',合同版本:''},lines:[{...template.lines[0],id:'L1'}]},maker);
  s=prepareDemoComplianceConsumer(s,modules,id);
  if(['PO','SO'].includes(code)&&s.docs[id].partnerTradeContractVersion===1)s=save(s,modules,id,{partnerTradePreview:previewPartnerTradeScope(s,s.docs[id])},maker);
  s=withCommercialConfigurationPreview(s,modules,id,maker);
  s=command(s,modules,id,'submit',maker);
  return s.docs[id].status;
}
// The configuration path the message names: a new version of the price policy with a confirmed unit, through
// draft, simulation, submission, independent approval and publication.
function maintainPriceUnit(s,key,unit){
  let n=0;const req=()=>`F1R2-CFG-${key}-${++n}`;
  const old=s.configuration.find(r=>r.type==='pricePolicy'&&r.key===key&&r.status==='有效');
  const made=configurationCommand(s,'draft',{id:old.id,org:old.org,effective:'2026-09-01',content:{...old.content,priceUnit:unit},requestId:req()},maker);s=made.s;
  for(const [op,user] of [['simulate',maker],['submit',maker],['approve',reviewer],['publish',admin]])s=configurationCommand(s,op,{id:made.id,editRevision:s.configuration.find(r=>r.id===made.id).editRevision,requestId:req(),reason:'F1R2 核对基准价计价单位'},user).s;
  assert.equal(s.configuration.find(r=>r.id===made.id).status,'有效');
  return s;
}

test('WP-FIX F1 R2 UI-01 (U01, U08): a real pre-U2SRC browser save is restored on load; PR submits, PO and SO stop at the Q08 price-unit gate until the policy unit is maintained',()=>{
  const old=realOldSave();
  // Precondition of a real old save: the SIM price policies predate priceUnit.
  const policies=old.configuration.filter(r=>r.type==='pricePolicy');
  assert.ok(policies.length===2&&policies.every(r=>r.content.priceUnit===undefined),'旧存档价格政策尚无计价单位');
  const events=old.events.length,stored=storedState(structuredClone(old),modules),loaded=pageView(structuredClone(old),modules);
  const audit=loaded.events.slice(events).filter(e=>e.migration==='STATE-01-load-default-drift');
  assert.ok(audit.some(e=>e.code==='CMP')&&audit.some(e=>e.code==='PO')&&audit.some(e=>e.code==='SO'),'旧版加载默认值须由审计迁移恢复');
  for(const e of audit)assert.equal(e.version,old.docs[e.document].version,'迁移不改版本');
  for(const d of Object.values(loaded.docs).filter(d=>d.code==='CMP'&&d.licenseContentSnapshot?.checkLines))assert.equal(J(d.lines),J(d.licenseContentSnapshot.checkLines),d.id+' 证照检查义务仍偏离批准正文');
  // Loading does not upgrade the old SIM price policies: their unit is an enterprise parameter (§7, Q08).
  for(const r of stored.configuration.filter(r=>r.type==='pricePolicy'))assert.equal(J(r),J(policies.find(p=>p.id===r.id)),r.id+' 加载不得改写价格政策');
  // Restored documents waiting for approval can be approved.
  for(const id of ['ISS-202609-0001','RCV-202609-0004']){
    assert.ok(audit.some(e=>e.document===id),id+' 须在恢复清单中');
    assert.equal(command(stored,modules,id,'approve',reviewer).docs[id].status,'已批准',id+' 恢复后须可批准');
  }
  assert.equal(submitNew(loaded,'PR'),'待审核','旧存档下请购须可提交');
  // PO and SO are refused by the price-unit gate, with a message that names the configuration to maintain.
  for(const code of ['PO','SO'])assert.throws(()=>submitNew(loaded,code),new RegExp(`计价单位${pricePolicyUnitPending}.*请先在价格政策中维护已确认的计价单位`),code+' 须由计价单位门禁拦截');
  // Following that message through the configuration path lets them submit.
  const maintained=pageView(maintainPriceUnit(maintainPriceUnit(stored,'采购','kg'),'销售','kg'),modules);
  for(const code of ['PO','SO'])assert.equal(submitNew(maintained,code),'待审核',code+' 维护计价单位后须可提交');
});

// UI-02 R2: the status fields count only the current round's handoffs (reopenInspectionPlan does not void earlier ones).
const qc=modules.find(row=>row.code==='QC');
const status=(s,id)=>{const p=nodeProgress(qc,s.docs[id],s);return {round:s.docs[id].inspectionPlan?.round,step:p.step,text:progressStep(p),role:progressRole(p)};};
let seq=0;
const req=()=>'F1R2-QC-'+(++seq);
function request(s,id,at){const preview=inspectionPlanPreview(s,id,maker);return command(s,modules,id,'requestInspectionPlan',maker,{requestId:req(),expectedVersion:s.docs[id].version,at,basis:'F1R2 按受控标准取样',confirmer:reviewer.id,attachments:[{id:'F1R2-FILE-'+seq,name:'F1R2-取样依据.txt',version:1,size:3,data:'data:text/plain;base64,U0lN'}],preview},s.docs[id].version);}
const confirm=(s,id,at)=>command(s,modules,id,'confirmInspectionPlan',reviewer,{requestId:req(),expectedVersion:s.docs[id].version,at,reason:'F1R2 核对批次、方法和检验项目'},s.docs[id].version);
const handoff=(s,id,at,sampleId)=>command(s,modules,id,'handoffInspectionSample',maker,{requestId:req(),expectedVersion:s.docs[id].version,sampleId,sampledQty:20,handedQty:20,unit:'g',sampledAt:at,handedAt:at,receiver:executor.id,evidence:'F1R2 样品封签与交出记录'},s.docs[id].version);
const receive=(s,id,at,handoffId)=>command(s,modules,id,'receiveInspectionSample',executor,{requestId:req(),expectedVersion:s.docs[id].version,handoffId,qty:20,unit:'g',receivedAt:at,evidence:'F1R2 实际接收 20g 并核对封签'},s.docs[id].version);
const reopen=(s,id,at)=>command(s,modules,id,'reopenInspectionPlan',maker,{requestId:req(),expectedVersion:s.docs[id].version,at,reason:'F1R2 检验项目调整'},s.docs[id].version);

test('WP-FIX F1 R2 UI-02 (U02/U03): after a plan is reopened and confirmed again, a sample received in round 1 does not move round 2 to N05',()=>{
  let s=demoSeed(modules);
  const d=Object.values(s.docs).find(row=>row.code==='QC'&&row.status==='草稿'&&row.inspectionPlanContractVersion===1),id=d.id,day=d.date;
  s=handoff(confirm(request(s,id,day+'T09:00'),id,day+'T09:10'),id,day+'T09:20','F1R2-SAMPLE-1');
  s=receive(s,id,day+'T09:30',s.docs[id].sampleHandoffs[0].id);
  assert.equal(status(s,id).step,'N05','第 1 轮样品接收后为 N05');
  s=confirm(request(reopen(s,id,day+'T10:00'),id,day+'T10:10'),id,day+'T10:20');
  const n04=qc.nodes.find(node=>node.id.endsWith('-N04'));
  const round2=status(s,id);
  assert.equal(round2.round,2);
  assert.equal(s.docs[id].sampleHandoffs.find(row=>row.planRound===1).status,'已接收','第 1 轮交接单仍为已接收（重开不作废）');
  assert.deepEqual({step:round2.step,text:round2.text,role:round2.role},{step:'N04',text:n04.action,role:n04.role},'第 2 轮确认后尚未交接样品，须为 N04');
  s=handoff(s,id,day+'T10:30','F1R2-SAMPLE-2');
  const waiting=status(s,id);
  assert.equal(waiting.step,'N04');assert.equal(waiting.text,n04.action+'（样品待接收）');assert.match(waiting.role,new RegExp(executor.name+'.*具名接样人'));
  s=receive(s,id,day+'T10:40',s.docs[id].sampleHandoffs.find(row=>row.planRound===2).id);
  assert.equal(status(s,id).step,'N05','第 2 轮样品接收后为 N05');
});

// Review R2 finding on UI-02: the status names the named receiver, so the receiver's workbench must offer the receipt.
test('WP-FIX F1 R2 UI-02 (U02/U03): the named receiver of a handed-over sample finds the receipt task in the workbench; nobody else is asked to receive it',()=>{
  let s=demoSeed(modules);
  const d=Object.values(s.docs).find(row=>row.code==='QC'&&row.status==='草稿'&&row.inspectionPlanContractVersion===1),id=d.id,day=d.date;
  s=confirm(request(s,id,day+'T09:00'),id,day+'T09:10');
  const task=(state,user,profile='all')=>unifiedWorkbenchTasks(state,user,profile).find(row=>row.code==='QC'&&row.id===id);
  assert.ok(!task(s,executor)?.actionable,'交出样品前接样人没有待办');
  s=handoff(s,id,day+'T09:20','F1R2-SAMPLE-W');
  for(const profile of ['quality','all']){
    const row=task(s,executor,profile);
    assert.ok(row,profile+' 工作台缺少具名接样人的样品接收任务');
    assert.equal(row.action,'登记样品接收');assert.equal(row.actionable,true);assert.equal(row.view,'D');
    assert.match(row.detail,/F1R2-SAMPLE-W/);assert.match(row.detail,new RegExp('具名接样人 '+executor.name));
  }
  assert.ok(workbenchQueues(s,executor,'quality').some(queue=>queue.key==='sampleReceipts'&&queue.rows.some(row=>row.id===id)));
  for(const other of [maker,reviewer])assert.ok(!task(s,other)||!task(s,other).actionable||task(s,other).action!=='登记样品接收',other.name+' 不得被列为接样办理人');
  const elsewhere=structuredClone(s);elsewhere.docs[id].sampleHandoffs[0].receiver='u9';
  assert.ok(!task(elsewhere,executor)?.actionable,'非本轮具名接样人不得被列为办理人');
  // A partial receipt keeps the task open with the balance; the full receipt closes it.
  const handoffId=s.docs[id].sampleHandoffs[0].id;
  s=command(s,modules,id,'receiveInspectionSample',executor,{requestId:req(),expectedVersion:s.docs[id].version,handoffId,qty:5,unit:'g',receivedAt:day+'T09:30',evidence:'F1R2 部分接收'},s.docs[id].version);
  assert.equal(task(s,executor).action,'登记样品接收');assert.match(task(s,executor).detail,/待接收 15g/);
  s=command(s,modules,id,'receiveInspectionSample',executor,{requestId:req(),expectedVersion:s.docs[id].version,handoffId,qty:15,unit:'g',receivedAt:day+'T09:40',evidence:'F1R2 余量接收'},s.docs[id].version);
  assert.equal(s.docs[id].sampleHandoffs[0].status,'已接收');
  assert.ok(!workbenchQueues(s,executor,'quality').some(queue=>queue.key==='sampleReceipts'&&queue.rows.some(row=>row.id===id)),'全部接收后任务关闭');
});

test('WP-FIX F1 R2 STATE-01: hydrateDocuments does not change the state it is given',()=>{
  const s=demoSeed(modules);
  const src=Object.values(s.docs).find(d=>d.code==='SRC');
  s.docs['SRC-F1R2']={...structuredClone(src),id:'SRC-F1R2',status:'草稿',fields:{},lines:[{id:'L1'}]};
  const pr=Object.values(s.docs).find(d=>d.code==='PR'&&!frozen(d));
  s.docs['PR-F1R2']={...structuredClone(pr),id:'PR-F1R2',fields:{},lines:[{}]};
  const before=J(s),view=hydrateDocuments(s,modules);
  assert.equal(J(s),before,'hydrateDocuments 改动了入参');
  assert.equal(view.docs['PR-F1R2'].fields['用途'],'','页面视图补空白显示字段');
  assert.equal(view.docs['PR-F1R2'].lines[0].id,'L1');
  for(const id of ['SRC-F1R2','PR-F1R2'])assert.notEqual(view.docs[id],s.docs[id],id+' 页面视图须是新对象');
  // Deep-frozen input: any write to it throws in this strict-mode module.
  const freeze=value=>{if(value&&typeof value==='object'){Object.freeze(value);for(const v of Object.values(value))freeze(v);}return value;};
  assert.doesNotThrow(()=>hydrateDocuments(freeze(structuredClone(s)),modules));
});

test('WP-FIX F1 R2 STATE-01: the page view after every stored write is built by hydrateDocuments',()=>{
  const source=fs.readFileSync(new URL('../src/main.jsx',import.meta.url),'utf8');
  // WP-04 R1-pre: the page facts below are checked on the syntax tree (tests/helpers/source-ast.mjs), not the text.
  // WP-04 R2: the page is main.jsx and the files split from it (helpers/source-ast.mjs pageTree/pageSource).
  const tree=srcTree('main.jsx'),calls=callsTo(pageTree(),'setState');
  const pageView=pattern('setState(hydrateDocuments($_,modules))').node;
  assert.ok(calls.length>=2,'main.jsx setState() calls not found');
  for(const call of calls)assert.ok(matches(pageView,call)&&/^[a-zA-Z]+$/.test(call.arguments[0].arguments[0].name||''),
    '写入后页面状态须经 hydrateDocuments：setState('+(calleeName(call.arguments[0]||{})||'…')+'(…))');
  const transact=functionNamed(tree,'transact');
  const signature=pattern('function f(fn, operation) {}').node.params;
  assert.ok(transact?.type==='FunctionDeclaration'&&transact.async&&matches(signature,transact.params),
    'main.jsx transact() not found');
  assert.ok(hasCode(transact,
    inFunction('const {state:next}=await runTransaction(...$$); setState(hydrateDocuments(next,modules));')),
    '事务后的页面视图须由 hydrateDocuments 生成');
});

test('WP-FIX F1 R2 STATE-01: the load migration leaves draft and returned research projects to initializeResearch',()=>{
  const s=demoSeed(modules),rd=Object.values(s.docs).find(d=>d.code==='RD');
  const ids=['草稿','已退回'].map(status=>{const id='RD-F1R2-'+status;s.docs[id]={...structuredClone(rd),id,status,snapshot:undefined};return id;});
  s.researchPlans=s.researchPlans.filter(row=>!ids.includes(row.project));
  const events=s.events.length;
  for(const load of [storedState,pageView]){
    const loaded=load(structuredClone(s),modules);
    for(const id of ids)assert.ok(!loaded.researchPlans.some(row=>row.project===id),id+' 加载不得补登方案记录');
    assert.ok(!loaded.events.slice(events).some(e=>e.migration==='STATE-01-research-links'),'草稿研发项目不得产生研发迁移审计');
  }
});
