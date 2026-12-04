import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {srcTree,hasCode,inFunction,pageTree,pageSource} from './helpers/source-ast.mjs';
import {command,users} from '../src/erp-store.mjs';
import {demoSeed} from '../src/demo-state.mjs';
import {migrateState} from '../src/state/migration.mjs';
import {headers,lineDefaults} from '../src/domain/document-model.mjs';
import {hydrateSourcing} from '../src/domain/sourcing.mjs';
import {inspectionPlanPreview} from '../src/domain/inspection-plan.mjs';
import {nodeProgress,progressStep,progressRole,submitLabel} from '../src/flow-progress.mjs';

// WP-FIX F1 independent review round 1. UI-02 maps to §14.4 U02/U03 (incoming material is inspected before it is
// released, settled and paid); STATE-01 has no U number of its own (it blocks the U01/U08 purchase and sales entry).
const modules=JSON.parse(fs.readFileSync(new URL('../src/modules.json',import.meta.url)));
const [maker,confirmer,executor]=users;
const qc=modules.find(row=>row.code==='QC');
const J=value=>JSON.stringify(value);
const frozen=d=>!['草稿','已退回'].includes(d.status);
const status=(s,id)=>{const p=nodeProgress(qc,s.docs[id],s);assert.ok(p,id+' 须有当前环节');return {p,step:p.step,text:progressStep(p),role:progressRole(p)};};

function requested(){
  let s=demoSeed(modules);
  const d=Object.values(s.docs).find(row=>row.code==='QC'&&row.status==='草稿'&&row.inspectionPlanContractVersion===1);
  assert.ok(d,'全新演示数据须有严格取样方案流程的请验草稿');
  const preview=inspectionPlanPreview(s,d.id,maker);
  s=command(s,modules,d.id,'requestInspectionPlan',maker,{requestId:'F1R1-REQ',expectedVersion:d.version,at:d.date+'T10:00',basis:'F1R1 按受控标准取样',confirmer:confirmer.id,attachments:[{id:'F1R1-FILE',name:'F1R1-取样依据.txt',version:1,size:3,data:'data:text/plain;base64,U0lN'}],preview},d.version);
  return {s,id:d.id,date:d.date,before:demoSeed(modules)};
}
const confirm=(s,id,date)=>command(s,modules,id,'confirmInspectionPlan',confirmer,{requestId:'F1R1-OK',expectedVersion:s.docs[id].version,at:date+'T11:00',reason:'F1R1 核对批次、方法和检验项目'},s.docs[id].version);
const handoff=(s,id,date)=>command(s,modules,id,'handoffInspectionSample',maker,{requestId:'F1R1-HANDOFF',expectedVersion:s.docs[id].version,sampleId:'F1R1-SAMPLE-001',sampledQty:20,handedQty:20,unit:'g',sampledAt:date+'T12:00',handedAt:date+'T12:10',receiver:executor.id,evidence:'F1R1 样品封签与交出记录'},s.docs[id].version);
const receive=(s,id,date,qty,requestId)=>command(s,modules,id,'receiveInspectionSample',executor,{requestId,expectedVersion:s.docs[id].version,handoffId:s.docs[id].sampleHandoffs[0].id,qty,unit:'g',receivedAt:date+'T12:20',evidence:`F1R1 实际接收 ${qty}g 并核对封签`},s.docs[id].version);

test('WP-FIX F1 R1 UI-02 (U02/U03): the status fields move forward along the whole QC chain; after the sample is received they name N05 and the 检验员, never N02 again',()=>{
  const {s:pending,id,date,before}=requested();
  const draft=Object.values(before.docs).find(row=>row.id===id);
  const trail=[];
  const p0=nodeProgress(qc,draft,before);trail.push({step:p0.step,text:progressStep(p0),role:progressRole(p0)});
  trail.push(status(pending,id));
  const confirmed=confirm(pending,id,date);trail.push(status(confirmed,id));
  const handed=handoff(confirmed,id,date);trail.push(status(handed,id));
  const partly=receive(handed,id,date,5,'F1R1-RCV-1');trail.push(status(partly,id));
  const received=receive(partly,id,date,15,'F1R1-RCV-2');trail.push(status(received,id));
  assert.equal(received.docs[id].sampleHandoffs[0].status,'已接收');
  const indexes=trail.map(row=>qc.nodes.findIndex(node=>node.id.endsWith('-'+row.step)));
  for(let i=1;i<indexes.length;i++)assert.ok(indexes[i]>=indexes[i-1],`当前环节倒退：${trail.map(row=>row.step).join(' → ')}`);
  // Sample handed over but not yet (fully) received: N04 waits for the named receiver.
  for(const row of [trail[3],trail[4]]){
    assert.equal(row.step,'N04');assert.equal(row.text,'登记取样与样品交接（样品待接收）');
    assert.match(row.role,new RegExp(executor.name+'.*具名接样人'));
  }
  // Sample received: the results are entered against the confirmed plan by the 检验员.
  const last=trail[5];
  assert.equal(last.step,'N05','样品接收后当前环节须为 N05');
  assert.equal(last.text,qc.nodes.find(node=>node.id.endsWith('-N05')).action);
  assert.equal(last.role,'检验员');
  assert.doesNotMatch(last.text,/提交取样计划/);
  // §7.1: the node action never becomes the submit button text (因规则变更更新预期, WP-FIX UI-13: the button reads 提交).
  assert.equal(submitLabel(trail[5].p,'提交审核'),'提交');
});

test('WP-FIX F1 R1 UI-02 (U02/U03): a returned or reopened sampling plan shows its stage in 当前环节 and goes back to the 质量员 who prepares it',()=>{
  const {s:pending,id,date}=requested();
  const returned=command(pending,modules,id,'rejectInspectionPlan',confirmer,{requestId:'F1R1-BACK',expectedVersion:pending.docs[id].version,at:date+'T11:00',reason:'F1R1 方法版本不符'},pending.docs[id].version);
  assert.equal(returned.docs[id].inspectionPlan.stage,'已退回');
  const back=status(returned,id);
  assert.equal(back.step,'N02');assert.equal(back.text,'提交取样计划（取样方案已退回）');assert.equal(back.role,'质量员');
  const confirmed=confirm(pending,id,date);
  const reopened=command(confirmed,modules,id,'reopenInspectionPlan',maker,{requestId:'F1R1-REOPEN',expectedVersion:confirmed.docs[id].version,at:date+'T12:00',reason:'F1R1 检验项目调整'},confirmed.docs[id].version);
  assert.equal(reopened.docs[id].inspectionPlan.stage,'已重开');
  const again=status(reopened,id);
  assert.equal(again.step,'N02');assert.equal(again.text,'提交取样计划（取样方案已重开）');assert.equal(again.role,'质量员');
});

test('WP-FIX F1 R1 UI-02 (U02/U03): the 当前环节/办理岗位 text of a plan waiting for its confirmer is built from stage and assignee',()=>{
  const {s,id}=requested(),{text,role}=status(s,id);
  assert.equal(text,'提交取样计划（取样方案待确认）','当前环节须带出待确认阶段');
  assert.equal(role,`${confirmer.name}（${confirmer.role}） · 具名方案确认人`,'办理岗位须为具名方案确认人');
  // The page renders exactly these helpers in the two status fields.
  // WP-04 R1-pre: the page facts below are checked on the syntax tree (tests/helpers/source-ast.mjs), not the text.
  // WP-04 R2: the page is main.jsx and the files split from it (helpers/source-ast.mjs pageTree/pageSource).
  const page=pageTree();
  assert.ok(hasCode(page,
    `({...$$,label: "当前环节", children: <span data-flow-step={progress.step}>{progressStep(progress)}</span>,
      ...$$})`),
    '当前环节由 progressStep 生成');
  assert.ok(hasCode(page,'({...$$,label: "办理岗位", children: progressRole(progress),...$$})'),'办理岗位由 progressRole 生成');
});

// A model of a save written by the load code before U2SRC-01 (today's demo data through its page defaults); the real
// pre-U2SRC browser save is tested in wp-fix-f1-r2.
function oldCodeSave(stored){
  const s=migrateState(structuredClone(stored),{hydrate:false});
  for(const d of Object.values(s.docs)){
    const m=modules.find(row=>row.code===d.code);if(!m)continue;
    if(d.code==='SRC'){hydrateSourcing(d);continue;}
    for(const [k,v] of Object.entries(headers(m)))if(d.fields[k]===undefined)d.fields[k]=v;
    d.lines=d.lines.map((l,i)=>({...lineDefaults(m.kind,i),...l}));
  }
  return s;
}
const pageLoad=async stored=>(await import('../src/state/page-load.mjs')).pageView(structuredClone(stored),modules);

test('WP-FIX F1 R1 STATE-01: a header field the old load code added to an approved document that predates it is removed by the audited migration',async()=>{
  const fresh=demoSeed(modules);
  const d=Object.values(fresh.docs).find(row=>row.code==='PO'&&frozen(row)&&row.snapshot&&J(row.fields)===J(row.snapshot.fields)&&J(row.lines)===J(row.snapshot.lines));
  assert.ok(d,'演示数据须有与送审快照一致的已批准采购订单');
  const m=modules.find(row=>row.code==='PO'),key='付款条件';
  assert.ok(headers(m)[key]&&!m.executionFields.includes(key)&&Object.hasOwn(d.fields,key),'付款条件须是带页面默认值的送审表头');
  // The document was approved before this header field existed.
  delete d.fields[key];delete d.snapshot.fields[key];
  const old=oldCodeSave(fresh);
  assert.equal(old.docs[d.id].fields[key],headers(m)[key],'旧代码加载会补入该表头默认值');
  const events=old.events.length,loaded=await pageLoad(old);
  assert.ok(!Object.hasOwn(loaded.docs[d.id].fields,key),`旧代码补入的表头 ${key} 须由迁移移除`);
  assert.equal(J(loaded.docs[d.id].fields),J(fresh.docs[d.id].fields));
  const audit=loaded.events.slice(events).filter(e=>e.migration==='STATE-01-load-default-drift'&&e.document===d.id);
  assert.equal(audit.length,1,'表头恢复须留一条审计');assert.match(audit[0].detail,new RegExp(key));
});

test('WP-FIX F1 R1 STATE-01: the domain migration on load audits in-place upgrades of existing configuration and added organization tables',async()=>{
  const stored=demoSeed(modules);
  const rule=stored.configuration.find(row=>row.type==='inspection'&&row.contractVersion===1);
  assert.ok(rule,'演示数据须有检验标准');
  // A save made before the strict inspection contract: the row has none of the contract fields yet.
  for(const k of ['contractVersion','scope','attachments','sourceKind','sourceConfirmed','approvedFingerprint','publishedFingerprint'])delete rule[k];
  rule.history=(rule.history||[]).filter(event=>event.action!=='publish');
  stored.organizationUnits=[];
  const events=stored.events.length,loaded=await pageLoad(stored);
  const upgraded=loaded.configuration.find(row=>row.id===rule.id);
  assert.equal(upgraded.contractVersion,1,'旧检验标准仍按原规则升级');
  assert.ok(loaded.organizationUnits.length>0,'旧存档缺少的组织单元仍按原规则补登');
  const audit=loaded.events.slice(events).filter(e=>e.migration==='STATE-01-domain-configuration');
  assert.equal(audit.length,1,'加载时改写既有配置须留一条迁移审计');
  assert.match(audit[0].detail,new RegExp(rule.id),'审计须列出被升级的配置');
  assert.match(audit[0].detail,/organizationUnits/,'审计须列出补登的数据表');
  // A save that lacks only the organization tables is audited too.
  const units=demoSeed(modules);units.organizationUnits=[];
  const unitsLoaded=await pageLoad(units),unitsAudit=unitsLoaded.events.slice(units.events.length).filter(e=>e.migration==='STATE-01-domain-configuration');
  assert.ok(unitsLoaded.organizationUnits.length>0);
  assert.equal(unitsAudit.length,1,'只补登组织单元时也须留迁移审计');assert.match(unitsAudit[0].detail,/organizationUnits/);
  // Running it again changes nothing and adds no audit; a fresh demo state is not touched.
  const again=await pageLoad(loaded);
  assert.equal(again.events.length,loaded.events.length,'迁移须幂等');
  const seed=demoSeed(modules);
  assert.equal((await pageLoad(seed)).events.length,seed.events.length,'全新演示数据加载不得产生迁移审计');
});

test('WP-FIX F1 R1 STATE-01: the page load path is one module the tests run; main.jsx only delegates to it',async()=>{
  const {storedState,pageView}=await import('../src/state/page-load.mjs');
  const fresh=demoSeed(modules),rd=Object.values(fresh.docs).find(d=>d.code==='RD'&&frozen(d));
  rd.fields['权属协议']='技术合作协议2026-01';fresh.researchAgreements=[];
  const before=J({fields:rd.fields,lines:rd.lines});
  for(const load of [storedState,pageView]){
    const loaded=load(structuredClone(fresh),modules);
    assert.equal(J({fields:loaded.docs[rd.id].fields,lines:loaded.docs[rd.id].lines}),before,'页面加载不得改写已完成研发项目');
    assert.deepEqual(loaded.researchAgreements,[],'页面加载不得补入演示研发协议');
  }
  assert.ok(storedState(undefined,modules).docs,'没有存档时使用演示数据');
  assert.throws(()=>storedState({...fresh,schema:1},modules),/本地数据版本不兼容/);
  // Stored state for commands has no display fields; the page view adds blank fields to drafts only.
  const draft=Object.values(fresh.docs).find(d=>d.code==='PR'&&!frozen(d));delete draft.fields['紧急原因'];
  assert.equal(storedState(structuredClone(fresh),modules).docs[draft.id].fields['紧急原因'],undefined);
  assert.equal(pageView(structuredClone(fresh),modules).docs[draft.id].fields['紧急原因'],'');
  const source=fs.readFileSync(new URL('../src/main.jsx',import.meta.url),'utf8');
  // WP-04 R1-pre: the page facts below are checked on the syntax tree (tests/helpers/source-ast.mjs), not the text.
  const tree=srcTree('main.jsx');
  assert.ok(hasCode(tree,'function migrated(s) {return storedState(s,modules);}',{topLevel:true}),
    'main.jsx migrated() 只委托 storedState');
  // hydrate() keeps the form U2SRC-01 checks; its whole body must be exactly the pageView composition.
  assert.ok(hasCode(tree,'function hydrate(s) {s=migrated(s); return hydrateDocuments(s,modules);}',{topLevel:true}),
    'main.jsx hydrate() 须与 pageView 相同：storedState 后 hydrateDocuments');
  assert.ok(hasCode(srcTree('state/page-load.mjs'),
    inFunction('return hydrateDocuments(storedState(s,modules),modules);')),
    'pageView 为 storedState 后 hydrateDocuments');
  // WP-04 R2: the page is main.jsx and the files split from it (helpers/source-ast.mjs pageTree/pageSource).
  assert.doesNotMatch(pageSource(),/initializeDomain|initializeResearch|applyLoadMigrations/,'main.jsx 不得另行改写加载状态');
});
