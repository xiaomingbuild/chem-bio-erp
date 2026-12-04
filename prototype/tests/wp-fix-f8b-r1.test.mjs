import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import * as store from '../src/erp-store.mjs';
import {demoSeed} from '../src/demo-state.mjs';
import {configAction} from '../src/domain/configuration.mjs';
import {treasuryAction} from '../src/domain/treasury.mjs';
import {nodeProgress} from '../src/flow-progress.mjs';
import {progressPost} from '../src/progress-handlers.mjs';
import {unifiedWorkbenchTasks} from '../src/workbench.mjs';
import {approvalRouteSteps,resolveApprovalKeys} from '../src/domain/post-authorization.mjs';

// WP-FIX F8b review round 1（§13.1、§2.5，企业确认项 Q13）：ORG-01、ORG-02、PUR-19、UI-14 的复核问题。
// 这些问题在 §14.4 U01–U36 中没有对应的原始编号。
const modules=JSON.parse(fs.readFileSync(new URL('../src/modules.json',import.meta.url)));
const {seed,save,command,users}=store,[maker,reviewer,executor,poster,admin]=users;
const cmd=(s,k,a,u=executor,v={})=>command(s,modules,k,a,u,v);
const source=file=>fs.readFileSync(new URL('../src/'+file,import.meta.url),'utf8');
import {pageSource} from './helpers/source-ast.mjs';
function publish(s,type,key,content,{name='F8B-R1 测试配置',effective='2026-09-01'}={}){
  const draft=configAction(s,'draft',{type,key,name,content,effective,evidence:'TEST F8B-R1 授权矩阵'},admin);s=draft.s;
  s=configAction(s,'simulate',{id:draft.id},admin).s;s=configAction(s,'submit',{id:draft.id},admin).s;
  s=configAction(s,'approve',{id:draft.id},reviewer).s;return configAction(s,'publish',{id:draft.id},admin).s;
}
const rejects=(s,type,key,content,pattern)=>{const draft=configAction(s,'draft',{type,key,name:'F8B-R1 无效配置',content,effective:'2026-09-01'},admin);assert.throws(()=>configAction(draft.s,'simulate',{id:draft.id},admin),pattern);};
const post=(s,key)=>s.configuration.filter(r=>r.type==='post'&&r.key===key&&r.status==='有效').sort((a,b)=>b.version-a.version)[0];
const qcEvidence=(id,inspector)=>({样品编号:`SAMPLE-${id}`,检验结果来源:'LIMS结果引用（原型记录）',LIMS检验单号:`LIMS-F8B-R1-${id}`,取样人:maker.name,取样时间:'2026-09-25T10:00',检验人:inspector,检验完成时间:'2026-09-25T14:00',报告附件:`${id}-report.pdf`,报告版本:1,原始证据:`${id}-raw-record`});

// ---------------------------------------------------------------- ORG-02 / QA-02 账号路由在已配置岗位时
test('ORG-02 / QA-02 (WP-FIX F8b R1) 已配置具名岗位时，按账号配置的路由也须由担任相应岗位的人员审批：REL 账号路由须担任质量放行岗',()=>{
  const s=seed(modules),base={threshold:0,makerCannotReview:true};
  rejects(s,'approval','REL',{...base,steps:['u4']},/REL 审批须由担任质量放行职责的岗位办理，审批人 u4 未担任该职责的具名岗位/);
  const t=structuredClone(s);for(const r of t.configuration.filter(r=>r.type==='post'&&r.key==='SIM-FIN'))r.content.duties=['凭证记账'];
  rejects(t,'approval','PR',{...base,steps:['u4']},/审批人 u4 未担任有审批职责的具名岗位/);
  assert.equal(post(publish(s,'approval','REL',{...base,steps:['u2']}),'SIM-QA').key,'SIM-QA','担任质量放行岗的账号可以配置');
});
test('ORG-02 (WP-FIX F8b R1) 账号路由提交时绑定该账号担任的审批岗位；岗位换人后原账号不能批准',()=>{
  const id='PR-202609-0001',s=publish(seed(modules),'approval','default',{steps:['u4'],threshold:0,makerCannotReview:true});
  const submitted=cmd(s,id,'submit',maker),plan=submitted.docs[id].approvalPlan;
  assert.deepEqual([plan.steps,plan.stepPosts],[['u4'],['SIM-FIN']]);
  const moved=publish(submitted,'post','SIM-FIN',{...post(s,'SIM-FIN').content,accounts:['u2']},{name:'财务复核与记账岗（SIM）'});
  assert.throws(()=>cmd(moved,id,'approve',poster),/当前审批环节的岗位 财务复核与记账岗（SIM）（SIM-FIN） 已不由你担任/);
  const approved=cmd(submitted,id,'approve',poster);
  assert.equal(approved.docs[id].approvalPlan.approvals[0].post.key,'SIM-FIN');
  // QA-02: an account route for release binds the post that carries 质量放行 (u2 also holds the general review post).
  const rel=approvalRouteSteps(seed(modules),{key:'REL',name:'TEST',content:{steps:['u2'],threshold:0,makerCannotReview:true}},{amount:0,maker:'u1',eligible:()=>true});
  assert.deepEqual([rel.steps,rel.stepPosts],[['u2'],['SIM-QA']]);
});
test('ORG-02 (WP-FIX F8b R1) 按岗位确定审批人时排除经办人：经办人也在岗时由其他在岗人员审批，只有经办人在岗时提交即提示',()=>{
  const s=publish(seed(modules),'post','SIM-REVIEW',{...post(seed(modules),'SIM-REVIEW').content,accounts:['u2','u4']});
  assert.deepEqual(resolveApprovalKeys(s,['SIM-REVIEW'],{maker:'u2',eligible:()=>true}).steps,['u4']);
  const only=seed(modules);
  assert.throws(()=>resolveApprovalKeys(only,['SIM-REVIEW'],{maker:'u2',eligible:()=>true}),/审批岗位 业务审核岗（SIM）（SIM-REVIEW） 没有经办人以外的在岗人员/);
});

// ---------------------------------------------------------------- ORG-02 列表与工作台审核入口
test('ORG-02 (WP-FIX F8b R1) 没有审批计划的历史待审核单据：列表与设备工作台按当前路由给出审核入口',()=>{
  const s=demoSeed(modules),eq=s.docs['EQ-202609-0001'];eq.status='待审核';delete eq.approvalPlan;
  const row=unifiedWorkbenchTasks(s,reviewer,'production').find(r=>r.id===eq.id);
  assert.equal(row?.action,'审核设备作业');
  // WP-04 R2: the page is main.jsx and the files split from it (helpers/source-ast.mjs pageTree/pageSource).
  for(const file of ['main.jsx','workbench.mjs'])for(const call of (file==='main.jsx'?pageSource():source(file)).match(/canReview\([^)]*\)/g)||[])assert.equal(call.split(',').length,3,`${file} ${call} 须传入状态`);
});

// ---------------------------------------------------------------- ORG-01 检验人在提交与审核时校验
test('ORG-01 (WP-FIX F8b R1) 检验人不是检验岗位在岗人员时提交即被拦截，不等到执行',()=>{
  const s=demoSeed(modules),qc=s.docs['QC-202609-0003'];
  delete qc.inspectionPlanContractVersion;qc.legacyQualityFlow='测试历史兼容：严格取样方案契约启用前完成';
  const saved=save(s,modules,qc.id,{fields:qcEvidence(qc.id,'TEST-检验员'),lines:qc.lines.map(line=>({...line,result:90}))},maker);
  assert.throws(()=>cmd(saved,qc.id,'submit',maker),/检验人「TEST-检验员」不是检验岗位（检验岗（SIM）（SIM-QC））的在岗人员/);
  const ok=cmd(save(s,modules,qc.id,{fields:qcEvidence(qc.id,'李涛'),lines:qc.lines.map(line=>({...line,result:90}))},maker),qc.id,'submit',maker);
  const moved=publish(ok,'post','SIM-QC',{...post(s,'SIM-QC').content,accounts:['u1']},{name:'检验岗（SIM）'});
  assert.throws(()=>cmd(moved,qc.id,'approve',reviewer),/检验人「李涛」不是检验岗位/,'审核时检验人已不在岗同样拦截');
});

// ---------------------------------------------------------------- PUR-19 先付后收（收货执行命令路径）
test('PUR-19 (WP-FIX F8b R1) 先付后收：已执行付款的人员办理同一采购链收货时，收货执行命令被互斥规则拦截',()=>{
  let s=demoSeed(modules);const unknown=s.paymentInstructions.find(i=>i.status==='结果未知');
  s=treasuryAction(s,'result',{instruction:unknown.id,result:'失败',sequence:unknown.bankVersion+1,eventId:'F8B-R1-PUR19-FAIL',date:'2026-09-30'},executor);
  const pay=Object.values(s.docs).find(d=>d.code==='PAY'&&d.status==='草稿');
  s=save(s,modules,pay.id,{fields:{...pay.fields,银行指令:'F8B-R1-PUR19-PAY'}},maker);s=cmd(cmd(s,pay.id,'submit',maker),pay.id,'approve',reviewer);s=save(s,modules,pay.id,{fields:{银行结果:'成功'}},executor);
  s=cmd(s,pay.id,'execute');
  const rcv='RCV-202609-0004';
  let t=publish(s,'dutySeparation','RCV-PAY',{duties:['采购收货','付款执行'],scope:'同一业务链',enforcement:'拦截',basis:'TEST 授权矩阵'});
  t=cmd(t,rcv,'approve',reviewer);assert.equal(t.docs[rcv].status,'已批准');
  assert.throws(()=>cmd(t,rcv,'execute',executor),new RegExp(`职责互斥：.*u3 已办理 ${pay.id} 的付款执行.*不能再办理本次收货`));
  const pending=cmd(cmd(s,rcv,'approve',reviewer),rcv,'execute',executor).docs[rcv];
  assert.equal(pending.receivedBy,'u3');assert.ok(pending.dutySeparation.some(r=>r.status==='待企业确认'&&r.conflicts.some(c=>c.record===pay.id)),'规则待企业确认时收货记录列示冲突');
});

// ---------------------------------------------------------------- UI-14 审批环节岗位与流程岗位不同
test('UI-14 (WP-FIX F8b R1) 待审核单据的具名岗位取当前审批环节的岗位，而不是流程节点岗位的映射',()=>{
  const s=demoSeed(modules),pr=structuredClone(s.docs['PR-202609-0001']),m=modules.find(x=>x.code==='PR');
  const progress=nodeProgress(m,pr,s);assert.equal(progressPost(s,pr,progress),'业务经办岗（SIM）（SIM-MAKER）');
  const waiting={...pr,status:'待审核',approvalPlan:{steps:['u2','u4'],stepPosts:['SIM-QA','SIM-FIN'],index:1,approvals:[{user:'u2'}]}};
  assert.equal(progressPost(s,waiting,{...progress,view:'A'}),'财务复核与记账岗（SIM）（SIM-FIN）','第二审批环节显示财务岗位');
  assert.equal(progressPost(s,{...waiting,approvalPlan:{...waiting.approvalPlan,stepPosts:['SIM-QA','NO-SUCH']}},{...progress,view:'A'}),'NO-SUCH（岗位在 2026-09-30 无有效配置）');
});
