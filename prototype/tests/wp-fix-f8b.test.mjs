import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {srcTree,hasCode,pageTree,pageSource,domainPanelsSource} from './helpers/source-ast.mjs';
import * as store from '../src/erp-store.mjs';
import {demoSeed} from '../src/demo-state.mjs';
import {configAction,configurationTypes} from '../src/domain/configuration.mjs';
import {amount} from '../src/domain/context.mjs';
import {treasuryAction} from '../src/domain/treasury.mjs';
import {nodeProgress} from '../src/flow-progress.mjs';
import {configSections} from '../src/navigation.mjs';

// WP-FIX F8b（可配置机制：岗位、授权与审批；§13.1、§2.5，企业确认项 Q13）：ORG-01、ORG-02、PUR-19、QA-02（岗位部分）、
// UI-14（岗位部分）。具名岗位、职责互斥矩阵和按岗位的审批路由都是配置记录；新演示数据只带 SIM 岗位（映射五个演示账号）
// 和“待企业确认”的互斥规则（§7.1）。这些问题在 §14.4 U01–U36 中没有对应的原始编号。新模块在用例内动态导入，基线上逐项失败。
const modules=JSON.parse(fs.readFileSync(new URL('../src/modules.json',import.meta.url)));
const {seed,save,command,users}=store,[maker,reviewer,executor,poster,admin]=users;
const cmd=(s,k,a,u=executor,v={})=>command(s,modules,k,a,u,v);
const pa=()=>import('../src/domain/post-authorization.mjs');
const source=file=>fs.readFileSync(new URL('../src/'+file,import.meta.url),'utf8');
function publish(s,type,key,content,{name='F8B 测试配置',effective='2026-09-01'}={}){
  const draft=configAction(s,'draft',{type,key,name,content,effective,evidence:'TEST F8B 授权矩阵'},admin);s=draft.s;
  s=configAction(s,'simulate',{id:draft.id},admin).s;s=configAction(s,'submit',{id:draft.id},admin).s;
  s=configAction(s,'approve',{id:draft.id},reviewer).s;return configAction(s,'publish',{id:draft.id},admin).s;
}
const rejects=(s,type,key,content,pattern)=>{const draft=configAction(s,'draft',{type,key,name:'F8B 无效配置',content,effective:'2026-09-01'},admin);assert.throws(()=>configAction(draft.s,'simulate',{id:draft.id},admin),pattern);};
const post=(s,key)=>s.configuration.filter(r=>r.type==='post'&&r.key===key&&r.status==='有效').sort((a,b)=>b.version-a.version)[0];
const qcEvidence=(id,inspector)=>({样品编号:`SAMPLE-${id}`,检验结果来源:'LIMS结果引用（原型记录）',LIMS检验单号:`LIMS-F8B-${id}`,取样人:maker.name,取样时间:'2026-09-25T10:00',检验人:inspector,检验完成时间:'2026-09-25T14:00',报告附件:`${id}-report.pdf`,报告版本:1,原始证据:`${id}-raw-record`});

// ---------------------------------------------------------------- ORG-01 具名岗位与授权矩阵
test('ORG-01 (WP-FIX F8b) 新演示数据带 SIM 具名岗位：按 §13.1 职责范围设置，绑定五个演示账号，职责互斥规则为“待企业确认”配置',async()=>{
  const {postAreas}=await pa(),s=seed(modules);
  assert.ok(configurationTypes.some(t=>t.key==='post')&&configurationTypes.some(t=>t.key==='dutySeparation'),'具名岗位与职责互斥规则是配置类型');
  assert.deepEqual(configSections.access.types.filter(t=>['post','dutySeparation'].includes(t)),['post','dutySeparation'],'审批与权限设置页列出具名岗位与职责互斥规则');
  const posts=s.configuration.filter(r=>r.type==='post');
  assert.ok(posts.length>=5);
  for(const r of posts){assert.match(r.name,/SIM/);assert.equal(r.sourceConfirmed,false);assert.ok(r.content.areas.every(a=>postAreas.includes(a)));assert.match(r.content.basis,/Q13/);}
  assert.deepEqual([...new Set(posts.flatMap(r=>r.content.accounts))].sort(),['u1','u2','u3','u4','u5'],'SIM 岗位映射五个演示账号');
  const holder=duty=>posts.filter(r=>r.content.duties.includes(duty)).flatMap(r=>r.content.accounts);
  assert.deepEqual(holder('检验录入'),['u3']);assert.deepEqual(holder('质量放行'),['u2']);assert.deepEqual(holder('付款执行'),['u3']);
  assert.deepEqual(posts.filter(r=>r.content.accounts.includes('u5')).flatMap(r=>r.content.duties),['配置维护'],'系统管理员只担任配置维护');
  const rules=s.configuration.filter(r=>r.type==='dutySeparation');
  assert.deepEqual(rules.map(r=>[r.key,r.status,r.content.enforcement,r.content.duties.join('/')]).sort(),[['QC-REL','待企业确认','待企业确认','检验录入/质量放行'],['RCV-PAY','待企业确认','待企业确认','采购收货/付款执行']]);
  assert.doesNotMatch(source('domain/organization.mjs')+source('domain/configuration.mjs'),/具名岗位.*u[1-5]/,'岗位与账号的对应只在 SIM 配置记录中');
});
test('ORG-01 (WP-FIX F8b) 具名岗位校验：账号须存在、职责取自系统清单、系统管理员不得取得业务职责、须写明依据',async()=>{
  const s=seed(modules),ok={areas:['检验／质量放行'],accounts:['u3'],duties:['检验录入'],nodeRoles:['检验员'],basis:'TEST 岗位依据'};
  rejects(s,'post','TEST-QC',{...ok,accounts:['u9']},/账号不存在/);
  rejects(s,'post','TEST-QC',{...ok,duties:['全部权限']},/系统职责清单/);
  rejects(s,'post','TEST-QC',{...ok,areas:['随意部门']},/职责范围/);
  rejects(s,'post','TEST-ADMIN',{...ok,accounts:['u5'],duties:['付款执行']},/系统管理员账号 u5 只能担任配置维护职责/);
  rejects(s,'post','TEST-QC',{...ok,basis:''},/岗位设置依据/);
  const published=publish(s,'post','TEST-QC',ok);
  assert.equal(post(published,'TEST-QC').content.accounts[0],'u3');
});
test('ORG-01 (WP-FIX F8b) “同一人员”互斥规则：已有人员同时担任两项职责时不能发布；发布后新岗位设置不能让一人兼任',async()=>{
  const s=seed(modules),rule={duties:['采购收货','付款执行'],scope:'同一人员',enforcement:'拦截',basis:'TEST 授权矩阵'};
  rejects(s,'dutySeparation','TEST-SOD',rule,/账号 u3 现同时担任采购收货与付款执行/);
  // The cashier post moves to the bookkeeper first; then the rule can be published and stops the old combination.
  let t=publish(s,'post','SIM-CASHIER',{...post(s,'SIM-CASHIER').content,accounts:['u4']});
  t=publish(t,'dutySeparation','TEST-SOD',rule);
  rejects(t,'post','SIM-CASHIER',{...post(s,'SIM-CASHIER').content,accounts:['u3']},/职责互斥规则「F8B 测试配置」：账号 u3 不能同时担任采购收货与付款执行/);
});
test('ORG-01 (WP-FIX F8b) 检验人绑定检验岗位在岗人员：自由文本被拦截，执行记录保存检验人账号与岗位',async()=>{
  let s=demoSeed(modules);const qc=s.docs['QC-202609-0003'];
  delete qc.inspectionPlanContractVersion;qc.legacyQualityFlow='测试历史兼容：严格取样方案契约启用前完成';
  const run=inspector=>{let t=save(s,modules,qc.id,{fields:qcEvidence(qc.id,inspector),lines:qc.lines.map(line=>({...line,result:90}))},maker);t=cmd(cmd(t,qc.id,'submit',maker),qc.id,'approve',reviewer);return cmd(t,qc.id,'execute',executor);};
  assert.throws(()=>run('TEST-检验员'),/检验人「TEST-检验员」不是检验岗位（检验岗（SIM）（SIM-QC））的在岗人员：请选择 李涛/);
  const done=run('李涛'),result=done.docs[qc.id].inspectionResult.inspection;
  assert.equal(result.account,'u3');assert.equal(result.post,post(done,'SIM-QC').id);
  // A pending inspection post stops the result instead of accepting any name.
  const pending=structuredClone(s);for(const r of pending.configuration.filter(r=>r.type==='post'&&r.key==='SIM-QC'))r.status='待企业确认';
  s=pending;assert.throws(()=>run('李涛'),/检验岗位待企业确认（Q13/);
});

// ---------------------------------------------------------------- ORG-02 审批路由按岗位与阈值
test('ORG-02 (WP-FIX F8b) 审批路由按岗位配置：演示路由不含用户账号，代码不写死审批人',async()=>{
  const s=seed(modules),routes=s.configuration.filter(r=>r.type==='approval');
  assert.ok(routes.length>=4);
  for(const r of routes){assert.equal(r.content.steps,undefined,r.key+' 不按账号配置');assert.ok(r.content.stepPosts.length);assert.ok(['B','C'].includes(r.content.category));assert.equal(r.content.reviewer,undefined);}
  assert.deepEqual(routes.find(r=>r.key==='SET').content.stepPosts,['SIM-FIN']);
  assert.deepEqual(routes.find(r=>r.key==='REL').content.stepPosts,['SIM-QA'],'QA-02：质量放行由质量放行岗审批');
  for(const file of ['command/lifecycle.mjs','domain/approval-migration.mjs','workbench.mjs','main.jsx','DomainPanels.jsx'])assert.doesNotMatch(file==='main.jsx'?pageSource():file==='DomainPanels.jsx'?domainPanelsSource():source(file),/\['u2'\]|\|\|\s*'u2'|\['u2','u4'\]\.includes/,file+' 不写死审批人');
  assert.doesNotMatch(source('domain/configuration.mjs'),/\['u2','u4'\]\.includes|includes\('u4'\)/);
});
test('ORG-02 (WP-FIX F8b) 提交时按岗位确定审批人；岗位换人后新提交由新任办理，已不担任该岗位的人不能批准',async()=>{
  let s=seed(modules);const id='PR-202609-0001';
  const submitted=cmd(s,id,'submit',maker),plan=submitted.docs[id].approvalPlan;
  assert.deepEqual([plan.steps,plan.stepPosts,plan.category],[['u2'],['SIM-REVIEW'],'B']);
  const moved=publish(submitted,'post','SIM-REVIEW',{...post(s,'SIM-REVIEW').content,accounts:['u4']},{name:'业务审核岗（SIM）'});
  assert.throws(()=>cmd(moved,id,'approve',reviewer),/当前审批环节的岗位 业务审核岗（SIM）（SIM-REVIEW） 已不由你担任/);
  const fresh=cmd(publish(s,'post','SIM-REVIEW',{...post(s,'SIM-REVIEW').content,accounts:['u4']}),id,'submit',maker);
  assert.deepEqual(fresh.docs[id].approvalPlan.steps,['u4'],'新任岗位人员办理');
  const approved=cmd(fresh,id,'approve',poster);assert.equal(approved.docs[id].status,'已批准');
  assert.equal(approved.docs[id].approvalPlan.approvals[0].post.key,'SIM-REVIEW');
});
test('ORG-02 (WP-FIX F8b) 金额阈值区分 B／C 类：低于阈值由 B 类岗位审批，达到阈值增加财务岗位',async()=>{
  const s=seed(modules),id='PR-202609-0001',value=amount(s.docs[id])/100;
  const route=threshold=>publish(s,'approval','default',{category:'C',stepPosts:['SIM-REVIEW','SIM-FIN'],threshold,belowThresholdCategory:'B',belowThresholdPosts:['SIM-REVIEW'],makerCannotReview:true});
  const low=cmd(route(value+1),id,'submit',maker).docs[id].approvalPlan,high=cmd(route(value),id,'submit',maker).docs[id].approvalPlan;
  assert.deepEqual([low.category,low.steps],['B',['u2']]);
  assert.deepEqual([high.category,high.steps,high.stepPosts],['C',['u2','u4'],['SIM-REVIEW','SIM-FIN']]);
});
test('ORG-02 (WP-FIX F8b) 审批路由校验：岗位须有审批职责，凭证路由不含记账岗位，设阈值须配置低于阈值的岗位，须选择 B／C 类',async()=>{
  const s=seed(modules),base={category:'B',stepPosts:['SIM-REVIEW'],threshold:0,makerCannotReview:true};
  rejects(s,'approval','PR',{...base,stepPosts:['SIM-EXEC']},/没有审批职责/);
  rejects(s,'approval','PR',{...base,stepPosts:['NOPE']},/审批岗位 NOPE 不存在/);
  rejects(s,'approval','VOUCH',{...base,stepPosts:['SIM-FIN']},/审核与记账必须分离/);
  rejects(s,'approval','PR',{...base,threshold:100},/低于阈值的审批岗位/);
  rejects(s,'approval','PR',{...base,category:'A'},/A 类由已批准规则判定/);
  rejects(s,'approval','REL',{...base,stepPosts:['SIM-REVIEW']},/REL 审批须由担任质量放行职责的岗位办理/);
  rejects(s,'approval','PR',{...base,stepPosts:['SIM-REVIEW','SIM-REVIEW']},/重复或循环/);
});
test('ORG-02 (WP-FIX F8b) 审批岗位待企业确认时提交被拦截并提示，不回落到固定账号',async()=>{
  const s=seed(modules);for(const r of s.configuration.filter(r=>r.type==='post'&&r.key==='SIM-REVIEW'))r.status='待企业确认';
  assert.throws(()=>cmd(s,'PR-202609-0001','submit',maker),/审批岗位 业务审核岗（SIM）（SIM-REVIEW） 待企业确认（Q13）：不能确定审批人/);
  const {currentApprover}=await pa(),legacy={id:'X',code:'PR',org:s.organization,date:'2026-09-25',maker:'u1',status:'待审核'};
  assert.equal(currentApprover(s,legacy),null,'没有审批计划的历史单据按当前路由确定审批人，岗位未确认时无人可审');
  assert.equal(currentApprover(seed(modules),legacy),'u2');
});

// ---------------------------------------------------------------- PUR-19 收货与付款执行互斥
test('PUR-19 (WP-FIX F8b) 同一人既收货又执行付款：互斥规则待企业确认时付款记录列示冲突，发布（拦截）后被拦截',async()=>{
  const s=demoSeed(modules),unknown=s.paymentInstructions.find(i=>i.status==='结果未知');
  const result=(state,eventId)=>treasuryAction(state,'result',{instruction:unknown.id,result:'成功',sequence:unknown.bankVersion+1,eventId,date:'2026-09-30'},executor);
  assert.ok(['RCV-202609-0002','RCV-202609-0003'].every(id=>s.docs[id].receivedBy==='u3'),'收货记录保存收货人');
  const pending=result(s,'F8B-PUR19-1').paymentInstructions.find(i=>i.id===unknown.id);
  assert.equal(pending.executedBy,'u3');
  const check=pending.dutySeparation.find(r=>r.status==='待企业确认');assert.equal(check.question,'Q13');
  assert.deepEqual(check.conflicts.map(c=>[c.duty,c.user,c.record]),[['采购收货','u3','RCV-202609-0002'],['采购收货','u3','RCV-202609-0003']]);
  const enforced=publish(s,'dutySeparation','RCV-PAY',{duties:['采购收货','付款执行'],scope:'同一业务链',enforcement:'拦截',basis:'TEST 授权矩阵：收货与付款分岗'},{name:'收货与付款执行互斥'});
  assert.throws(()=>result(enforced,'F8B-PUR19-2'),/职责互斥：收货与付款执行互斥（配置 CFG-\d+ V2）——u3 已办理 RCV-202609-0002 的采购收货、RCV-202609-0003 的采购收货，不能再执行本笔付款/);
});
test('PUR-19 (WP-FIX F8b) 付款单执行与先付后收同样受收货—付款互斥规则约束',async()=>{
  let s=demoSeed(modules);const unknown=s.paymentInstructions.find(i=>i.status==='结果未知');
  s=treasuryAction(s,'result',{instruction:unknown.id,result:'失败',sequence:unknown.bankVersion+1,eventId:'F8B-PUR19-FAIL',date:'2026-09-30'},executor);
  const pay=Object.values(s.docs).find(d=>d.code==='PAY'&&d.status==='草稿');
  s=save(s,modules,pay.id,{fields:{...pay.fields,银行指令:'F8B-PUR19-PAY'}},maker);s=cmd(cmd(s,pay.id,'submit',maker),pay.id,'approve',reviewer);s=save(s,modules,pay.id,{fields:{银行结果:'成功'}},executor);
  const paid=cmd(s,pay.id,'execute');
  assert.equal(paid.docs[pay.id].paidBy,'u3');assert.deepEqual(paid.docs[pay.id].dutySeparation[0].conflicts.map(c=>c.record),['RCV-202609-0002','RCV-202609-0003']);
  const rule={duties:['采购收货','付款执行'],scope:'同一业务链',enforcement:'拦截',basis:'TEST 授权矩阵'};
  assert.throws(()=>cmd(publish(s,'dutySeparation','RCV-PAY',rule),pay.id,'execute'),/职责互斥.*不能再执行本笔付款/);
  // Reverse order: the executor who paid for PO-202609-0001 cannot receive its remaining goods once the rule is enforced.
  const {receiptSeparationCheck}=await pa(),blocked=publish(paid,'dutySeparation','RCV-PAY',rule),rcv=blocked.docs['RCV-202609-0004'];
  assert.throws(()=>receiptSeparationCheck(blocked,rcv,executor),new RegExp(`u3 已办理 ${pay.id} 的付款执行`));
  assert.deepEqual(receiptSeparationCheck(blocked,rcv,poster).map(r=>r.status),['已校验'],'其他人员可以收货');
});

// ---------------------------------------------------------------- QA-02 质量放行（岗位部分）
test('QA-02 (WP-FIX F8b) 质量放行由质量放行岗审批；检验录入人与放行人互斥：待企业确认时列示，发布后拦截',async()=>{
  const {releaseSeparationCheck}=await pa(),s=demoSeed(modules),rel=s.docs['REL-202609-0002'];
  assert.deepEqual(rel.approvalPlan.stepPosts,['SIM-QA']);assert.equal(rel.approvalPlan.approvals[0].post.key,'SIM-QA');
  const listed=rel.dutySeparation.find(r=>r.status==='待企业确认');
  assert.deepEqual(listed.conflicts.map(c=>[c.duty,c.user]),[['检验录入','u3']],'李涛录入检验结果又执行放行');
  const batch=s.batches.find(b=>b.id===rel.fields['批次'])||{id:rel.fields['批次'],inspection:rel.fields['检验版本']};
  const enforced=structuredClone(s),record=enforced.configuration.find(r=>r.type==='dutySeparation'&&r.key==='QC-REL');record.status='有效';record.content.enforcement='拦截';
  assert.throws(()=>releaseSeparationCheck(enforced,rel,batch,executor),/职责互斥：检验录入与质量放行互斥.*u3 已办理 QC-202609-0002 的检验录入，不能再办理质量放行/);
  assert.deepEqual(releaseSeparationCheck(enforced,{...rel,approvalPlan:{approvals:[{user:'u2'}]}},batch,poster).map(r=>r.status),['已校验']);
});

// ---------------------------------------------------------------- UI-14 具名岗位状态字段
test('UI-14 (WP-FIX F8b) 详情状态字段显示当前环节对应的具名岗位；未映射的流程岗位标明待企业确认',async()=>{
  const {progressPost}=await import('../src/progress-handlers.mjs'),s=demoSeed(modules);
  const at=docId=>{const d=s.docs[docId],m=modules.find(x=>x.code===d.code);return progressPost(s,d,nodeProgress(m,d,s));};
  assert.equal(at('ISS-202609-0001'),'业务审核岗（SIM）（SIM-REVIEW）','待审核单据显示当前审批环节的岗位');
  const pr=s.docs['PR-202609-0001'],progress=nodeProgress(modules.find(m=>m.code==='PR'),pr,s);
  assert.equal(progress.node.role,'需求员');assert.equal(at('PR-202609-0001'),'业务经办岗（SIM）（SIM-MAKER）');
  assert.equal(progressPost(s,pr,{...progress,view:'E',node:{...progress.node,role:'内审员'}}),'「内审员」尚未对应具名岗位（待企业确认 Q13）');
  const legacy=structuredClone(s);legacy.configuration=legacy.configuration.filter(r=>r.type!=='post');
  assert.equal(progressPost(legacy,pr,progress),'尚未配置具名岗位（待企业确认 Q13）');
  // WP-04 R1-pre: checked on the syntax tree (tests/helpers/source-ast.mjs), not the text.
  // WP-04 R2: the page is main.jsx and the files split from it (helpers/source-ast.mjs pageTree/pageSource).
  assert.ok(hasCode(pageTree(),
    '({ key: "flowPost", label: "具名岗位", children: progressPost(rawState, d, progress) })'),
    '详情显示具名岗位');
});
