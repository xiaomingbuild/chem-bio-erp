import {inspectionPlanPreview} from '../src/domain/inspection-plan.mjs';
import {withProductionRouteEvidence} from './helpers/production-route-fixture.mjs';
import {withPublishedMaterial} from './material-fixtures.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {seed,users,create,createRecipeFromTransfer,createEquipmentPreparationFromPlan,save,command} from '../src/erp-store.mjs';
import {researchAction,validateResearchReferences} from '../src/domain/research.mjs';
import {configAction} from '../src/domain/configuration.mjs';
import {otherStockAction} from '../src/domain/other-stock.mjs';
import {inspectionDefinition} from '../src/domain/quality.mjs';
import {unifiedWorkbenchTasks} from '../src/workbench.mjs';
import {withRecipeCountersign} from './helpers/recipe-countersign-fixture.mjs';
import {withExecutionOutput} from './helpers/business-acceptance-fixture.mjs';
const modules=JSON.parse(fs.readFileSync(new URL('../src/modules.json',import.meta.url))),[maker,reviewer,executor,accountant,admin]=users;
const project='RD-202609-0001';
const run=state=>command(command(command(state,modules,project,'submit',maker),modules,project,'approve',reviewer),modules,project,'execute',executor);
const confirmProcess=(state,id,prefix='RESEARCH')=>{
 const processEnd=state.docs[id].fields['实际用罐结束时间'];
 const processReviewedAt=new Date(`${processEnd}:00Z`);processReviewedAt.setUTCMinutes(processReviewedAt.getUTCMinutes()+5);
 let s=command(withExecutionOutput(state,modules,id),modules,id,'submitProcess',executor,{requestId:`${prefix}-PROCESS-${id}`,reason:'过程投入产出和批记录已核对'}); // 调用方式调整 (WP-FIX UI-04)
 return command(s,modules,id,'reviewProcess',reviewer,{requestId:`${prefix}-PROCESS-REVIEW-${id}`,reason:'过程记录完整，同意转序',reviewedAt:processReviewedAt.toISOString().slice(0,16)});
};
const reviewWeighing=(state,id,prefix='RESEARCH')=>{
 if(!state.docs[id].fields['实际用罐开始时间'])state=save(state,modules,id,{fields:{实际用罐开始时间:'2026-10-01T08:00',实际用罐结束时间:'2026-10-01T20:00'}},executor);
 const weighingTime=state.docs[id].fields['称量时间'];
 const reviewedAt=new Date(`${weighingTime}:00Z`);reviewedAt.setUTCMinutes(reviewedAt.getUTCMinutes()+5);
 let s=command(state,modules,id,'submitWeighing',executor,{requestId:`${prefix}-WEIGH-${id}`,reason:'称量记录与批记录已核对'});
 s=command(s,modules,id,'reviewWeighing',reviewer,{requestId:`${prefix}-WEIGH-REVIEW-${id}`,reason:'独立复核称量依据一致',reviewedAt:reviewedAt.toISOString().slice(0,16)});
 return confirmProcess(s,id,prefix);
};
const confirmIssue=(state,id,prefix='RESEARCH')=>command(state,modules,id,'confirmIssueReceipt',maker,{requestId:`${prefix}-ISS-RECEIPT-${id}`,reason:'仓库实发批次、数量及车间交接记录已核对'});

test('research references are versioned records and completed experiment opens review without publishing a commercial recipe',()=>{
 let s=seed(modules),d=s.docs[project];
 assert.equal(d.fields['权属协议'],'RAGR-2026-0001');
 assert.equal(d.fields['试验版本'],`RPLAN-${project}-V1`);
 assert.equal(d.researchStage.code,'trial');
 s=command(s,modules,project,'submit',maker);
 assert.equal(s.researchPlans[0].status,'待审核');
 assert.equal(s.docs[project].researchSnapshot.agreement.version,1);
 s=command(s,modules,project,'approve',reviewer);
 assert.equal(s.researchPlans[0].status,'已批准');
 s=command(s,modules,project,'execute',executor);
 assert.equal(s.researchTransfers.length,1);
 assert.equal(s.researchTransfers[0].status,'待质量评审');
 assert.equal(s.researchTransfers[0].plan,`RPLAN-${project}-V1`);
 assert.equal(Object.values(s.docs).filter(x=>x.code==='REC'&&x.source===project).length,0);
 assert.equal(command(s,modules,project,'execute',executor).researchTransfers.length,1);
});

test('arbitrary stage, foreign project plan and irrelevant agreement are refused while independent research can omit an agreement',()=>{
 let s=seed(modules),newProject=create(s,modules,'RD',maker);s=newProject.s;
 const otherPlan=s.docs[project].fields['试验版本'];
 assert.throws(()=>save(s,modules,newProject.id,{fields:{试验版本:otherPlan}},maker),/当前项目/);
 assert.throws(()=>save(s,modules,newProject.id,{fields:{阶段:'技术转移评审'}},maker),/阶段推进/);
 assert.throws(()=>save(s,modules,newProject.id,{fields:{项目:'其他项目',产品:'生物多糖B',权属协议:'RAGR-2026-0001'}},maker),/权属协议/);
 s=save(s,modules,project,{fields:{研发方式:'自主研发',权属协议:''}},maker);
 assert.equal(validateResearchReferences(s,s.docs[project]).agreement,null);
 s=run(s);
 assert.equal(s.researchTransfers[0].agreement,null);
});

test('agreement revision and transfer reviews preserve snapshots and enforce distinct responsibilities',()=>{
 let s=run(seed(modules));const original=structuredClone(s.docs[project].researchSnapshot.agreement);
 const draft=researchAction(s,'agreementDraft',{previous:'RAGR-2026-0001',name:'技术合作协议2026-01修订',party:'江南生物材料有限公司',project:'生物多糖A工艺优化',product:'生物多糖A',effective:'2026-10-01',evidence:'SIM-补充协议原件'},maker);s=draft.s;
 assert.equal(s.researchAgreements.find(r=>r.id===draft.id).version,2);
 s=researchAction(s,'agreementSubmit',{id:draft.id},maker).s;
 assert.throws(()=>researchAction(s,'agreementApprove',{id:draft.id},maker),/审核|授权|岗位/);
 s=researchAction(s,'agreementApprove',{id:draft.id},reviewer).s;
 assert.deepEqual(s.docs[project].researchSnapshot.agreement,original);
 const transfer=s.researchTransfers[0].id;
 assert.throws(()=>researchAction(s,'reviewTransfer',{id:transfer,decision:'通过',evidence:'SIM-越权'},accountant),/岗位/);
 for(const [user,evidence] of [[reviewer,'质量方法及规格已核对'],[executor,'设备适配与放大依据已核对'],[accountant,'研发费用与商业成本界限已核对']])s=researchAction(s,'reviewTransfer',{id:transfer,decision:'通过',evidence},user).s;
 assert.equal(s.researchTransfers[0].status,'已批准');
 assert.equal(s.researchTransfers[0].reviews.length,3);
 assert.throws(()=>researchAction(s,'reviewTransfer',{id:transfer,decision:'通过',evidence:'重试'},accountant),/结束/);
 s=researchAction(s,'advanceStage',{project,target:'verification',evidence:'试验完成，放大验证资料齐备'},executor).s;
 s=researchAction(s,'advanceStage',{project,target:'transfer',evidence:'三方评审已通过'},executor).s;
 assert.equal(s.docs[project].fields['阶段'],'技术转移评审');
 assert.equal(s.docs[project].researchStage.history.length,2);
});

test('stage rule draft rejects cycles before publication',()=>{
 let s=seed(modules),rule=s.configuration.find(r=>r.type==='researchStage');
 const stages=structuredClone(rule.content.stages);stages[2].next='trial';
 const draft=configAction(s,'draft',{id:rule.id,effective:'2026-10-01',content:{stages}},admin);s=draft.s;
 assert.throws(()=>configAction(s,'simulate',{id:draft.id},admin),/循环/);
});
test('approved trial plan remains fixed while actual experiment result requires deviation evidence',()=>{
 let s=seed(modules);s=command(s,modules,project,'submit',maker);s=command(s,modules,project,'approve',reviewer);
 const fixed=structuredClone(s.researchPlans[0].snapshot);
 let actual={...s.docs[project].lines[0],output:61,result:'实测产出率变化，已复核',deviation:''};
 s=save(s,modules,project,{lines:[actual]},executor);
 assert.throws(()=>command(s,modules,project,'execute',executor),/偏差与处理依据/);
 actual={...actual,deviation:'称量复核记录 SIM-RD-DEV-001，已确认差异'};
 s=save(s,modules,project,{lines:[actual]},executor);
 s=command(s,modules,project,'execute',executor);
 assert.deepEqual(s.researchPlans[0].snapshot,fixed);
 assert.equal(s.researchTransfers[0].planSnapshot.lines[0].output,60);
 assert.equal(s.researchTransfers[0].trialSnapshot.lines[0].output,61);
 assert.equal(s.docs[project].lines[0].output,61);
});

test('project plan revision has editable draft, independent review, and immutable approved predecessor',()=>{
 let s=run(seed(modules));
 const v1=structuredClone(s.researchPlans.find(r=>r.project===project));
 const created=researchAction(s,'planRevise',{project,previous:v1.id,reason:'小试结果需增加放大验证方案'},maker);s=created.s;
 const v2=s.researchPlans.find(r=>r.id===created.id);
 assert.equal(v2.number,'V2');assert.equal(v2.previous,v1.id);assert.equal(v2.snapshot.lines[0].result,'待分析');
 assert.throws(()=>researchAction(s,'planSave',{id:v1.id,lines:[{id:'x',name:'违规',input:1,output:1}]},maker),/草稿/);
 s=researchAction(s,'planSave',{id:v2.id,editRevision:0,reason:'放大验证投入调整',lines:v2.snapshot.lines.map((l,i)=>({...l,output:i===0?65:l.output}))},maker).s;
 assert.throws(()=>researchAction(s,'planSave',{id:v2.id,editRevision:0,lines:v2.snapshot.lines},maker),/其他窗口/);
 s=researchAction(s,'planSubmit',{id:v2.id},maker).s;
 assert.throws(()=>researchAction(s,'planApprove',{id:v2.id},maker),/审核|授权|岗位/);
 s=researchAction(s,'planApprove',{id:v2.id},reviewer).s;
 assert.equal(s.researchPlans.find(r=>r.id===v2.id).status,'已批准');
 assert.equal(s.researchPlans.find(r=>r.id===v2.id).snapshot.lines[0].output,65);
 assert.deepEqual(s.researchPlans.find(r=>r.id===v1.id),v1);
 assert.equal(s.researchTransfers[0].plan,v1.id);
});

test('agreement draft refuses malformed and reversed effective dates',()=>{
 const s=seed(modules),base={number:'RAGR-DATE',name:'日期验证协议',party:'验证主体',evidence:'SIM-协议原件',effective:'2026-02-30'};
 assert.throws(()=>researchAction(s,'agreementDraft',base,maker),/有效的/);
 assert.throws(()=>researchAction(s,'agreementDraft',{...base,effective:'2026-10-01',expires:'2026-09-30'},maker),/不得早于/);
 assert.throws(()=>researchAction(s,'agreementDraft',{...base,number:'TECH-2026-01',effective:'2026-10-01'},maker),/创建修订/);
});

test('a plan revision follows the latest approved version and cannot fork from an older version',()=>{
 let s=run(seed(modules));
 const v1=s.researchPlans.find(r=>r.project===project);
 const v2=researchAction(s,'planRevise',{project,previous:v1.id,reason:'增加验证批次'},maker);s=v2.s;
 assert.throws(()=>researchAction(s,'planRevise',{project,previous:v1.id,reason:'并行修订'},maker),/最新方案版本/);
 s=researchAction(s,'planSubmit',{id:v2.id},maker).s;
 s=researchAction(s,'planApprove',{id:v2.id},reviewer).s;
 const v3=researchAction(s,'planRevise',{project,previous:v2.id,reason:'第三版验证'},maker);
 assert.equal(v3.s.researchPlans.find(r=>r.id===v3.id).number,'V3');
});

test('a rejected agreement is corrected by its maker and an unrelated agreement cannot be its predecessor',()=>{
 let s=seed(modules);
 assert.throws(()=>researchAction(s,'agreementDraft',{previous:'RAGR-2026-0001',number:'OTHER',name:'错误编号',party:'合作方',evidence:'SIM-原件',effective:'2026-09-01'},maker),/同编号/);
 const created=researchAction(s,'agreementDraft',{number:'TECH-NEW',name:'新合作协议',party:'合作方',evidence:'SIM-原件',effective:'2026-09-01'},maker);s=created.s;
 s=researchAction(s,'agreementSubmit',{id:created.id},maker).s;
 s=researchAction(s,'agreementReject',{id:created.id,reason:'缺补充页'},reviewer).s;
 assert.equal(s.researchAgreements.find(r=>r.id===created.id).status,'已退回');
 assert.throws(()=>researchAction(s,'agreementSave',{id:created.id,name:'越权',party:'合作方',evidence:'SIM-原件',effective:'2026-09-01'},reviewer),/登记人|授权/);
 s=researchAction(s,'agreementSave',{id:created.id,name:'新合作协议（补正）',party:'合作方',evidence:'SIM-完整原件',effective:'2026-09-01'},maker).s;
 s=researchAction(s,'agreementSubmit',{id:created.id},maker).s;
 s=researchAction(s,'agreementApprove',{id:created.id},reviewer).s;
 assert.equal(s.researchAgreements.find(r=>r.id===created.id).status,'有效');
 assert.deepEqual(s.researchAgreements.find(r=>r.id===created.id).history.map(h=>h.action),['登记','agreementSubmit','agreementReject','agreementSave','agreementSubmit','agreementApprove']);
});

test('retiring an agreement preserves an earlier valid project snapshot and blocks later use',()=>{
 let s=seed(modules);s.accessDate='2026-10-01';
 s=researchAction(s,'agreementRetire',{id:'RAGR-2026-0001',date:'2026-10-01',reason:'更换协议'},admin).s;
 s=run(s);
 assert.equal(s.docs[project].researchSnapshot.agreement.id,'RAGR-2026-0001');
 const newer=create(s,modules,'RD',maker);s=newer.s;
 assert.throws(()=>save(s,modules,newer.id,{fields:{业务日期:'2026-10-02',项目:'生物多糖A工艺优化',产品:'生物多糖A',研发方式:'合作研发',权属协议:'RAGR-2026-0001'}},maker),/权属协议/);
});

test('a returned transfer packet is amended and resubmitted for the full three-role review',()=>{
 let s=run(seed(modules));const id=s.researchTransfers[0].id,original=structuredClone(s.researchTransfers[0].trialSnapshot);
 s=researchAction(s,'reviewTransfer',{id,decision:'退回',evidence:'缺设备放大依据'},reviewer).s;
 assert.equal(s.researchTransfers[0].status,'已退回');
 assert.throws(()=>researchAction(s,'resubmitTransfer',{id,packet:'SIM-补正包',reason:'补正'},reviewer),/编制人|授权/);
 s=researchAction(s,'resubmitTransfer',{id,packet:'SIM-补正包',reason:'已补设备资料'},maker).s;
 assert.equal(s.researchTransfers[0].status,'待质量评审');
 assert.equal(s.researchTransfers[0].packet,'SIM-补正包');
 assert.throws(()=>researchAction(s,'resubmitTransfer',{id,packet:'重复',reason:'重复'},maker),/只能补正/);
 for(const [user,evidence] of [[reviewer,'质量资料已核'],[executor,'放大设备已核'],[accountant,'费用依据已核']])s=researchAction(s,'reviewTransfer',{id,decision:'通过',evidence},user).s;
 assert.equal(s.researchTransfers[0].status,'已批准');
 assert.deepEqual(s.researchTransfers[0].trialSnapshot,original);
 assert.equal(s.researchTransfers[0].reviews.length,5);
});

test('an approved V2 plan executes as a separate same-project trial with immutable V1 evidence',()=>{
 let s=run(seed(modules));const initial=structuredClone(s.researchTransfers[0]);
 const v1=s.researchPlans.find(r=>r.project===project);
 const revision=researchAction(s,'planRevise',{project,previous:v1.id,reason:'放大验证需提高目标产出'},maker);s=revision.s;
 s=researchAction(s,'planSave',{id:revision.id,editRevision:0,reason:'V2 目标产出',lines:s.researchPlans.find(r=>r.id===revision.id).snapshot.lines.map(r=>({...r,output:65}))},maker).s;
 s=researchAction(s,'planSubmit',{id:revision.id},maker).s;
 s=researchAction(s,'planApprove',{id:revision.id},reviewer).s;
 assert.throws(()=>researchAction(s,'startTrialRun',{project,plan:revision.id,date:'2026-09-30'},maker),/权属协议/);
 const started=researchAction(s,'startTrialRun',{project,plan:revision.id,date:'2026-09-30',agreement:'RAGR-2026-0001'},maker);s=started.s;
 assert.throws(()=>researchAction(s,'startTrialRun',{project,plan:revision.id,date:'2026-09-30',agreement:'RAGR-2026-0001'},maker),/已有试验/);
 const trial=s.researchTrials.find(r=>r.id===started.id);assert.equal(trial.status,'待执行');
 assert.throws(()=>researchAction(s,'saveTrialRun',{id:trial.id,revision:0,lines:trial.actualLines,packet:'SIM-转移包'},maker),/执行岗位|授权/);
 const lines=trial.actualLines.map(r=>({...r,input:r.input+1,output:r.output+1,result:'放大验证完成',deviation:'投料称量复核后按实际记录'}));
 s=researchAction(s,'saveTrialRun',{id:trial.id,revision:0,lines,packet:'SIM-V2-技术转移包'},executor).s;
 assert.throws(()=>researchAction(s,'saveTrialRun',{id:trial.id,revision:0,lines,packet:'旧窗口'},executor),/其他窗口/);
 s=researchAction(s,'executeTrialRun',{id:trial.id},executor).s;
 const v2Transfer=s.researchTransfers.find(r=>r.plan===revision.id);
 assert.equal(v2Transfer.trial,trial.id);assert.equal(v2Transfer.status,'待质量评审');
 assert.equal(s.researchTrials.find(r=>r.id===trial.id).status,'已完成');
 assert.deepEqual(s.researchTransfers.find(r=>r.id===initial.id),initial);
 assert.equal(s.researchTransfers.length,2);
 assert.equal(researchAction(s,'executeTrialRun',{id:trial.id},executor).s.researchTransfers.length,2);
});

test('transfer stage waits for the latest approved trial plan instead of an older transfer',()=>{
 let s=run(seed(modules)),v1=s.researchPlans.find(r=>r.project===project);
 for(const [user,evidence] of [[reviewer,'质量已核'],[executor,'生产已核'],[accountant,'财务已核']])s=researchAction(s,'reviewTransfer',{id:s.researchTransfers[0].id,decision:'通过',evidence},user).s;
 s=researchAction(s,'advanceStage',{project,target:'verification',evidence:'已准备放大验证'},executor).s;
 const revision=researchAction(s,'planRevise',{project,previous:v1.id,reason:'放大试验'},maker);s=revision.s;
 s=researchAction(s,'planSubmit',{id:revision.id},maker).s;
 s=researchAction(s,'planApprove',{id:revision.id},reviewer).s;
 assert.throws(()=>researchAction(s,'advanceStage',{project,target:'transfer',evidence:'仅 V1 已批准'},executor),/最新方案/);
});

test('commercial recipe draft and release require approved transfer and retain plan and trial evidence',()=>{
 let s=seed(modules);
 assert.throws(()=>command(s,modules,'REC-202609-0001','submit',maker),/技术转移/);
 s=run(s);const transferId=s.researchTransfers[0].id;
 assert.throws(()=>createRecipeFromTransfer(s,modules,transferId,maker),/未全部通过/);
 for(const [user,evidence] of [[reviewer,'质量规格通过'],[executor,'生产资源通过'],[accountant,'费用边界通过']])s=researchAction(s,'reviewTransfer',{id:transferId,decision:'通过',evidence},user).s;
 const created=createRecipeFromTransfer(s,modules,transferId,maker);s=created.s;
 const recipe=s.docs[created.id];assert.equal(recipe.sourceTransfer,transferId);assert.equal(recipe.sourcePlan,s.researchTransfers[0].plan);assert.equal(recipe.sourceTrial,s.researchTransfers[0].trial);
 assert.equal(createRecipeFromTransfer(s,modules,transferId,maker).id,recipe.id);
 for(const [fields,line,error] of [
  [{基准产量:0},null,/基准产量/],
  [{容差:-1},null,/容差/],
  [{回用比例:99},null,/回用比例/],
  [{}, {qty:0},/组成用量/],
  [{}, {loss:500},/损耗率/],
  [{}, {unit:''},/计量单位/]
 ]){
  const invalid=save(withProductionRouteEvidence(s,modules,recipe.id),modules,recipe.id,{fields:{路线模板:'发酵工艺',影响结论:'原料、工序、用途与在制影响已核对',基准产量:100,容差:0.5,回用比例:0.1,...fields},lines:[{id:'L1',item:'葡萄糖',qty:80,unit:'kg',phase:'配料',loss:1,...line}]},maker);
  assert.throws(()=>command(invalid,modules,recipe.id,'submit',maker),error);
 }
 s=save(s,modules,recipe.id,{fields:{路线模板:'发酵工艺',影响结论:'原料、工序、用途与在制影响已核对',基准产量:100,容差:0.5,回用比例:0.1},lines:[{id:'L1',item:'葡萄糖',qty:80,unit:'kg',phase:'配料',loss:1}]},maker);
 s=withProductionRouteEvidence(s,modules,recipe.id);s=command(s,modules,recipe.id,'submit',maker);
 s=command(s,modules,recipe.id,'approve',reviewer);
 s=command(withRecipeCountersign(s,modules,recipe.id),modules,recipe.id,'execute',executor);
 assert.equal(s.docs[recipe.id].status,'已完成');assert.equal(s.researchTransfers[0].recipePublished,recipe.id);
 assert.equal(s.published.filter(r=>r.code==='REC'&&r.source===recipe.id).length,1);
 assert.equal(command(s,modules,recipe.id,'execute',executor).published.filter(r=>r.code==='REC'&&r.source===recipe.id).length,1);
});

test('a new production plan captures the released recipe version and passes it to issue and report',()=>{
 let s=run(seed(modules));const transfer=s.researchTransfers[0].id;
 for(const [user,evidence] of [[reviewer,'质量核对'],[executor,'生产核对'],[accountant,'财务核对']])s=researchAction(s,'reviewTransfer',{id:transfer,decision:'通过',evidence},user).s;
 const recipe=createRecipeFromTransfer(s,modules,transfer,maker);s=recipe.s;
 s=save(s,modules,recipe.id,{fields:{路线模板:'发酵工艺',影响结论:'原料、工序、用途与在制影响已核对',基准产量:100,容差:0.5,回用比例:0.1},lines:[{id:'L1',item:'葡萄糖',qty:80,unit:'kg',phase:'配料',loss:1}]},maker);
 s=command(withRecipeCountersign(command(command(withProductionRouteEvidence(s,modules,recipe.id),modules,recipe.id,'submit',maker),modules,recipe.id,'approve',reviewer),modules,recipe.id),modules,recipe.id,'execute',executor);
 const created=create(s,modules,'PLAN',maker);s=created.s;delete s.docs[created.id].cleaningContractVersion; // This case verifies recipe propagation on a pre-CFG07 plan fixture.
 const baseline=s.docs['PLAN-202609-0001'];s=save(s,modules,created.id,{fields:{...baseline.fields,配方版本:''},lines:baseline.lines},maker);
 s=withProductionRouteEvidence(s,modules,created.id);assert.throws(()=>command(s,modules,created.id,'submit',maker),/已发布配方/);
 s=save(s,modules,created.id,{fields:{...baseline.fields,配方版本:recipe.id},lines:baseline.lines},maker);
 s=withProductionRouteEvidence(s,modules,created.id);assert.throws(()=>command(s,modules,created.id,'submit',maker),/按已发布配方基准产量/);
 s=save(s,modules,created.id,{lines:baseline.lines.map(line=>({...line,qty:80}))},maker);s=withProductionRouteEvidence(s,modules,created.id);
 s=command(command(s,modules,created.id,'submit',maker),modules,created.id,'approve',reviewer);
 const approvedQty=s.docs[created.id].fields['计划数量'];
 assert.throws(()=>save(s,modules,created.id,{fields:{计划数量:10000}},executor),/业务依据已偏离送审批准版本/);
 assert.equal(s.docs[created.id].fields['计划数量'],approvedQty);
 s=command(s,modules,created.id,'execute',executor);
 assert.equal(s.workOrders[created.id].recipe.source,recipe.id);
 assert.equal(s.workOrders[created.id].recipe.transfer,transfer);
 assert.deepEqual(s.workOrders[created.id].recipe.lines,s.published.find(r=>r.source===recipe.id&&r.code==='REC').lines);
 const issue=Object.values(s.docs).find(d=>d.source===created.id&&d.code==='ISS');
 let excessive=save(s,modules,issue.id,{lines:[{...issue.lines[0],qty:400}]},maker);
 excessive=command(command(excessive,modules,issue.id,'submit',maker),modules,issue.id,'approve',reviewer);
 assert.throws(()=>command(excessive,modules,issue.id,'execute',executor),/累计净领料超过已批准计划用量/);
 s=command(command(command(s,modules,issue.id,'submit',maker),modules,issue.id,'approve',reviewer),modules,issue.id,'execute',executor);s=confirmIssue(s,issue.id,'RECIPE');
 assert.equal(s.workOrders[created.id].issued,80);
});

test('a nonfermentation product follows its approved route without seed or guessed inspection limits',()=>{
 let s=withPublishedMaterial(seed(modules),modules,'生物有机肥料'),projectDraft=create(s,modules,'RD',maker);s=projectDraft.s;
 s=save(s,modules,projectDraft.id,{fields:{研发方式:'自主研发',权属协议:'',产品:'生物有机肥料',项目:'生物有机肥料复配工艺',设备:'混合机 M-01',转移包:'试验转移包 V1'},lines:structuredClone(s.docs[project].lines)},maker);
 for(const [action,user] of [['submit',maker],['approve',reviewer],['execute',executor]])s=command(s,modules,projectDraft.id,action,user);
 const transfer=s.researchTransfers.find(row=>row.project===projectDraft.id).id;
 for(const [user,evidence] of [[reviewer,'质量方法已核对'],[executor,'复配资源已核对'],[accountant,'费用边界已核对']])s=researchAction(s,'reviewTransfer',{id:transfer,decision:'通过',evidence},user).s;
 const recipe=createRecipeFromTransfer(s,modules,transfer,maker);s=recipe.s;
 s=save(s,modules,recipe.id,{fields:{路线模板:'复配加工',影响结论:'原料、工序、用途与在制影响已核对',基准产量:100,容差:0.5,回用比例:0},lines:[{id:'L1',item:'葡萄糖',qty:80,unit:'kg',phase:'混合',loss:1}]},maker);
 s=withProductionRouteEvidence(s,modules,recipe.id);for(const [action,user] of [['submit',maker],['approve',reviewer],['execute',executor]])s=command(withRecipeCountersign(s,modules,recipe.id),modules,recipe.id,action,user);
 const plan=create(s,modules,'PLAN',maker);s=plan.s;
 const base={fields:{产品:'生物有机肥料',生产路线:'复配加工',路线模板:'复配加工',配方版本:recipe.id,计划数量:100,交期:'2026-10-08'},lines:[{...s.docs['PLAN-202609-0001'].lines[0],qty:80}]};
 const wrongRoute=save(s,modules,plan.id,{...base,fields:{...base.fields,生产路线:'发酵制造'}},maker);
 assert.throws(()=>command(withProductionRouteEvidence(wrongRoute,modules,plan.id),modules,plan.id,'submit',maker),/生产路线与已发布配方路线不一致/);
 const wrongTemplate=save(s,modules,plan.id,{...base,fields:{...base.fields,路线模板:'发酵工艺'}},maker);
 assert.throws(()=>command(withProductionRouteEvidence(wrongTemplate,modules,plan.id),modules,plan.id,'submit',maker),/计划路线模板须承接已发布配方版本/);
 const wrongEquipment=save(s,modules,plan.id,{...base,fields:{...base.fields,设备:'发酵罐 T-01'}},maker);
 assert.throws(()=>command(withProductionRouteEvidence(wrongEquipment,modules,plan.id),modules,plan.id,'submit',maker),/无需设备预约/);
 s=save(s,modules,plan.id,base,maker);s=withProductionRouteEvidence(s,modules,plan.id);
 for(const [action,user] of [['submit',maker],['approve',reviewer],['execute',executor]])s=command(s,modules,plan.id,action,user);
 assert.equal(s.workOrders[plan.id].route,'复配加工');
 assert.equal(s.reservations.some(row=>row.order===plan.id),false);
 assert.equal(s.workOrders[plan.id].recipe.fields['路线模板'],'复配加工');
 const issue=Object.values(s.docs).find(d=>d.code==='ISS'&&d.source===plan.id),report=Object.values(s.docs).find(d=>d.code==='EXEC'&&d.source===plan.id);
 assert.equal(report.fields['产品'],'生物有机肥料');assert.equal(report.fields['设备'],'');
 for(const [action,user] of [['submit',maker],['approve',reviewer],['execute',executor]])s=command(s,modules,issue.id,action,user);s=confirmIssue(s,issue.id,'NONFERMENT');
 for(const fields of [{产品:'生物多糖A'},{生产路线:'发酵制造',设备:'发酵罐 T-01'}]){
  const changed=save(s,modules,report.id,{fields},maker);
  assert.throws(()=>command(changed,modules,report.id,'submit',maker),/报工产品|报工路线/);
 }
 for(const [action,user] of [['submit',maker],['approve',reviewer]])s=command(s,modules,report.id,action,user);
 s=reviewWeighing(s,report.id,'NONFERMENT');
 s=command(s,modules,report.id,'execute',executor);
 const finish=Object.values(s.docs).find(d=>d.code==='FIN'&&d.source===report.id);
 assert.equal(finish.lines[0].item,'生物有机肥料');
 const wrongFinished=save(s,modules,finish.id,{lines:[{...finish.lines[0],item:'生物多糖A'}]},maker);
 let blocked=command(command(wrongFinished,modules,finish.id,'submit',maker),modules,finish.id,'approve',reviewer);
 assert.throws(()=>command(blocked,modules,finish.id,'execute',executor),/主产品须与已下达工单一致/);
 for(const [action,user] of [['submit',maker],['approve',reviewer],['execute',executor]])s=command(s,modules,finish.id,action,user);
 const qc=Object.values(s.docs).find(d=>d.code==='QC'&&d.source===finish.id),batch=s.batches.find(b=>b.id===qc.fields['批次']);
 assert.equal(batch.item,'生物有机肥料');assert.equal(batch.quality,'待检');
 assert.throws(()=>command(s,modules,qc.id,'submit',maker),/请先独立确认取样方案/);
 assert.throws(()=>inspectionPlanPreview(s,qc.id,maker),/没有有效检验规则/);
 const wrongQC=save(s,modules,qc.id,{fields:{批次:'FG20260901'}},maker);
 assert.throws(()=>inspectionPlanPreview(wrongQC,qc.id,maker),/来源检验单只能检验来源业务生成的原批次/);
 assert.throws(()=>command(wrongQC,modules,qc.id,'submit',maker),/请先独立确认取样方案/);
 assert.throws(()=>inspectionDefinition(s,qc),/没有有效检验规则/);
});

test('research samples can be issued during an approved trial and carry project cost dimensions',()=>{
 let s=seed(modules);s=command(command(s,modules,project,'submit',maker),modules,project,'approve',reviewer);
 const trial=s.researchTrials.find(r=>r.project===project);assert.equal(s.docs[project].status,'已批准');assert.equal(trial.status,'待执行');
 assert.throws(()=>otherStockAction(s,'request',{purpose:'研发样品领用',source:project,trial:trial.id,trialLine:'UNKNOWN',batch:'RM20260901',qty:2,date:'2026-09-25',reason:'小试投料'},maker,modules),/试验行/);
 const requested=otherStockAction(s,'request',{purpose:'研发样品领用',source:project,trial:trial.id,trialLine:trial.planSnapshot.lines[0].id,batch:'RM20260901',qty:2,date:'2026-09-25',reason:'小试投料'},maker,modules);s=requested;
 const id=s.otherStock.at(-1).id,before=s.batches.find(r=>r.id==='RM20260901').qty;
 s=otherStockAction(s,'approve',{id},reviewer,modules);s=otherStockAction(s,'execute',{id},executor,modules);
 const cost=s.researchCostEvents.at(-1),voucher=s.vouchers.find(v=>v.source===id);
 assert.equal(s.docs[project].status,'已批准');assert.equal(s.researchTransfers.length,0);
 assert.equal(s.batches.find(r=>r.id==='RM20260901').qty,before-2);
 assert.equal(cost.project,project);assert.equal(cost.plan,trial.plan);assert.equal(cost.trial,trial.id);assert.equal(cost.trialLine,trial.planSnapshot.lines[0].id);
 assert.ok(voucher.lines.some(l=>l.project===project&&l.account==='6602 管理费用'));
 assert.equal(otherStockAction(s,'execute',{id},executor,modules).researchCostEvents.length,1);
});

test('approved production plan creates a linked equipment cleaning task and resumes after execution',()=>{
 let s=seed(modules),plan='PLAN-202609-0001';
 const impossible=save(s,modules,plan,{fields:{开始时间:'2026-02-30T08:00',结束时间:'2026-02-30T10:00'}},maker);
 assert.throws(()=>command(withProductionRouteEvidence(impossible,modules,plan),modules,plan,'submit',maker),/业务日期不存在/);
 const beforeOrder=save(s,modules,plan,{fields:{开始时间:'2026-09-24T08:00',结束时间:'2026-09-24T10:00'}},maker);
 assert.throws(()=>command(withProductionRouteEvidence(beforeOrder,modules,plan),modules,plan,'submit',maker),/不能早于业务日期/);
 s=withProductionRouteEvidence(s,modules,plan);s=command(command(s,modules,plan,'submit',maker),modules,plan,'approve',reviewer);
 s.equipment.find(row=>row.id===s.docs[plan].fields['设备']).clean=false;
 const made=createEquipmentPreparationFromPlan(s,modules,plan,maker);s=made.s;
 const eq=s.docs[made.id];assert.equal(eq.source,plan);assert.equal(eq.fields['设备'],s.docs[plan].fields['设备']);assert.equal(eq.lines[0].pass,false);
 assert.equal(createEquipmentPreparationFromPlan(s,modules,plan,maker).id,eq.id);
 assert.throws(()=>createEquipmentPreparationFromPlan(s,modules,plan,{...maker,modules:['PLAN'],operations:['read','create']}),/功能授权/);
 assert.throws(()=>save(s,modules,eq.id,{fields:{设备:'发酵罐 T-02'}},maker),/来源设备/);
 s=save(s,modules,eq.id,{fields:{开始时间:'2026-09-25T08:00',结束时间:'2026-09-25T10:00',清洗方案:'CIP清洗规程 V1'}},maker);
 s=command(command(s,modules,eq.id,'submit',maker),modules,eq.id,'approve',reviewer);
 assert.throws(()=>command(s,modules,eq.id,'execute',executor),/验收项/);
 const unchecked=save(s,modules,eq.id,{fields:{清洗证据:'SIM-设备清洗记录'},lines:[{...s.docs[eq.id].lines[0],pass:true}]},executor);
 assert.throws(()=>command(unchecked,modules,eq.id,'execute',executor),/实际结果和操作人/);
 const late=save(s,modules,eq.id,{fields:{实际清洗开始时间:'2026-10-01T09:00',实际清洗完成时间:'2026-10-01T10:00',清洗证据:'SIM-设备清洗记录'},lines:[{...s.docs[eq.id].lines[0],pass:true,result:'验收合格',operator:'李涛'}]},executor);
 assert.throws(()=>command(late,modules,eq.id,'execute',executor),/晚于计划开始时间/);
 const invalidDay=save(s,modules,eq.id,{fields:{实际清洗开始时间:'2026-02-30T08:00',实际清洗完成时间:'2026-02-30T10:00',清洗证据:'SIM-设备清洗记录'},lines:[{...s.docs[eq.id].lines[0],pass:true,result:'验收合格',operator:'李涛'}]},executor);
 assert.throws(()=>command(invalidDay,modules,eq.id,'execute',executor),/业务日期不存在/);
 s=save(s,modules,eq.id,{fields:{实际清洗开始时间:'2026-09-25T08:00',实际清洗完成时间:'2026-09-25T10:00',清洗证据:'SIM-设备清洗记录',维修状态:'已完工',复核依据:'SIM-复核记录'},lines:[{...s.docs[eq.id].lines[0],pass:true,result:'验收合格',operator:'李涛'}]},executor);
 s=command(s,modules,eq.id,'execute',executor);
 assert.equal(s.docs[eq.id].status,'待质量复核');
 assert.equal(s.equipment.find(row=>row.id===eq.fields['设备']).clean,false);
 assert.equal(unifiedWorkbenchTasks(s,reviewer,'production').find(task=>task.id===eq.id)?.action,'质量复核实际记录');
 assert.throws(()=>command(s,modules,plan,'execute',executor),/尚未清洗放行/);
 assert.throws(()=>command(s,modules,eq.id,'verifyEquipment',executor,{reason:'越权放行',reviewedAt:'2026-09-25T12:00'}),/质量复核|审核/);
 s=command(s,modules,eq.id,'returnEquipment',reviewer,{reason:'清洗复核依据不完整',reviewedAt:'2026-09-25T12:00'});
 assert.equal(s.docs[eq.id].status,'已批准');
 assert.throws(()=>command(s,modules,eq.id,'execute',executor),/补正/);
 s=save(s,modules,eq.id,{fields:{复核依据:'SIM-补齐复核记录'}},executor);
 s=command(s,modules,eq.id,'execute',executor);
 assert.equal(s.docs[eq.id].cleaningAttempts.length,2);
 assert.throws(()=>command(s,modules,eq.id,'verifyEquipment',reviewer,{reason:'倒填二次复核',reviewedAt:'2026-09-25T11:00'}),/前次复核记录/);
 const tooLate=structuredClone(s);tooLate.accessDate='2026-10-03';
 assert.throws(()=>command(tooLate,modules,eq.id,'verifyEquipment',reviewer,{reason:'试图倒填复核',reviewedAt:'2026-09-25T12:00'}),/当前演示日期/);
 assert.throws(()=>command(tooLate,modules,eq.id,'verifyEquipment',reviewer,{reason:'计划开工后才复核',reviewedAt:'2026-10-03T12:00'}),/晚于计划开始时间/);
 s=command(s,modules,eq.id,'verifyEquipment',reviewer,{reason:'现场清洗记录与复核依据一致',reviewedAt:'2026-09-25T13:00'});
 assert.equal(s.equipment.find(row=>row.id===eq.fields['设备']).clean,true);
 assert.equal(s.docs[eq.id].qualityReviews.length,2);
 s=command(s,modules,plan,'execute',executor);
 assert.equal(s.docs[plan].status,'已完成');
 const issue=Object.values(s.docs).find(row=>row.code==='ISS'&&row.source===plan);
 s=command(command(command(s,modules,issue.id,'submit',maker),modules,issue.id,'approve',reviewer),modules,issue.id,'execute',executor);s=confirmIssue(s,issue.id,'WINDOW');
 const report=Object.values(s.docs).find(row=>row.code==='EXEC'&&row.source===plan);
 s=command(command(withProductionRouteEvidence(s,modules,report.id),modules,report.id,'submit',maker),modules,report.id,'approve',reviewer);
 s=reviewWeighing(s,report.id,'WINDOW');
 const beforeCleaning=confirmProcess(save(s,modules,report.id,{fields:{实际用罐开始时间:'2026-09-25T05:00',实际用罐结束时间:'2026-09-25T05:30'}},executor),report.id,'WINDOW-BEFORE');
 assert.throws(()=>command(beforeCleaning,modules,report.id,'execute',executor),/预约窗口/);
 const afterReservation=confirmProcess(save(s,modules,report.id,{fields:{实际用罐开始时间:'2026-10-02T08:00',实际用罐结束时间:'2026-10-02T09:00'}},executor),report.id,'WINDOW-AFTER');
 assert.throws(()=>command(afterReservation,modules,report.id,'execute',executor),/预约窗口/);
 const valid=confirmProcess(save(s,modules,report.id,{fields:{实际用罐开始时间:'2026-10-01T08:00',实际用罐结束时间:'2026-10-01T09:00'}},executor),report.id,'WINDOW-VALID');
 s=command(valid,modules,report.id,'execute',executor);
 assert.equal(s.equipment.find(row=>row.id===s.docs[plan].fields['设备']).lastUse.actualEnd,'2026-10-01T09:00');
});

test('a cleaning record from an earlier equipment use cannot release the tank after production',()=>{
 let s=withProductionRouteEvidence(seed(modules),modules,'PLAN-202609-0001'),plan='PLAN-202609-0001';
 s=command(command(s,modules,plan,'submit',maker),modules,plan,'approve',reviewer);
 const tank=s.equipment.find(row=>row.id===s.docs[plan].fields['设备']);tank.clean=false;tank.state='待清洗';
 const first=createEquipmentPreparationFromPlan(s,modules,plan,maker);s=first.s;
 s=save(s,modules,first.id,{fields:{开始时间:'2026-09-25T06:00',结束时间:'2026-09-25T08:00',清洗方案:'CIP清洗规程 V1'}},maker);
 const second=create(s,modules,'EQ',maker);s=second.s;delete s.docs[second.id].cleaningContractVersion;
 s=save(s,modules,second.id,{fields:{设备:tank.id,工单:plan,开始时间:'2026-09-25T06:00',结束时间:'2026-09-25T08:00',清洗方案:'CIP清洗规程 V1'},lines:[{...s.docs[first.id].lines[0]}]},maker);
 for(const id of [first.id,second.id]){
  s=command(command(s,modules,id,'submit',maker),modules,id,'approve',reviewer);
  s=save(s,modules,id,{fields:{实际清洗开始时间:'2026-09-25T06:00',实际清洗完成时间:'2026-09-25T08:00',清洗证据:'SIM-实际清洗签字',复核依据:'SIM-现场验收'},lines:[{...s.docs[id].lines[0],pass:true,result:'验收合格',operator:'李涛'}]},executor);
  s=command(s,modules,id,'execute',executor);
 }
 s=command(s,modules,first.id,'verifyEquipment',reviewer,{reason:'独立核对实际清洗记录',reviewedAt:'2026-09-25T12:00'});
 s=command(s,modules,plan,'execute',executor);
 const issue=Object.values(s.docs).find(row=>row.code==='ISS'&&row.source===plan);
 s=command(command(command(s,modules,issue.id,'submit',maker),modules,issue.id,'approve',reviewer),modules,issue.id,'execute',executor);s=confirmIssue(s,issue.id,'POST-USE');
 const report=Object.values(s.docs).find(row=>row.code==='EXEC'&&row.source===plan);
 s=command(command(withProductionRouteEvidence(s,modules,report.id),modules,report.id,'submit',maker),modules,report.id,'approve',reviewer);
 s=reviewWeighing(s,report.id,'POST-USE');
 s=command(s,modules,report.id,'execute',executor);
 assert.equal(s.equipment.find(row=>row.id===tank.id).clean,false);
 assert.equal(s.docs[second.id].status,'已失效');
 assert.throws(()=>command(s,modules,second.id,'verifyEquipment',reviewer,{reason:'错误复用旧清洗',reviewedAt:'2026-10-01T12:00'}),/尚未提交|复核/);
 assert.equal(s.equipment.find(row=>row.id===tank.id).clean,false);
 const backdated=create(s,modules,'EQ',maker);s=backdated.s;delete s.docs[backdated.id].cleaningContractVersion;
 s=save(s,modules,backdated.id,{fields:{设备:tank.id,工单:plan,开始时间:'2026-09-25T05:00',结束时间:'2026-09-25T07:00',清洗方案:'CIP清洗规程 V1'},lines:[{...s.docs[first.id].lines[0]}]},maker);
 s=command(command(s,modules,backdated.id,'submit',maker),modules,backdated.id,'approve',reviewer);
 s=save(s,modules,backdated.id,{fields:{实际清洗开始时间:'2026-09-25T05:00',实际清洗完成时间:'2026-09-25T07:00',清洗证据:'SIM-旧清洗记录',复核依据:'SIM-旧复核'},lines:[{...s.docs[backdated.id].lines[0],pass:true,result:'验收合格',operator:'李涛'}]},executor);
 assert.throws(()=>command(s,modules,backdated.id,'execute',executor),/最近一次使用后/);
});

test('a manually cleaned tank cannot satisfy an earlier approved production window',()=>{
 let s=withProductionRouteEvidence(seed(modules),modules,'PLAN-202609-0001'),plan='PLAN-202609-0001';s=command(command(s,modules,plan,'submit',maker),modules,plan,'approve',reviewer);
 const tank=s.equipment.find(row=>row.id===s.docs[plan].fields['设备']);tank.clean=false;tank.state='待清洗';
 const made=create(s,modules,'EQ',maker);s=made.s;delete s.docs[made.id].cleaningContractVersion;
 s=save(s,modules,made.id,{fields:{设备:tank.id,工单:plan,开始时间:'2026-10-03T06:00',结束时间:'2026-10-03T08:00',清洗方案:'CIP清洗规程 V1'},lines:[{...s.docs['EQ-202609-0001'].lines[0]}]},maker);
 s=command(command(s,modules,made.id,'submit',maker),modules,made.id,'approve',reviewer);
 s=save(s,modules,made.id,{fields:{实际清洗开始时间:'2026-10-03T06:00',实际清洗完成时间:'2026-10-03T08:00',清洗证据:'SIM-晚于计划的清洗',复核依据:'SIM-现场复核'},lines:[{...s.docs[made.id].lines[0],pass:true,result:'验收合格',operator:'李涛'}]},executor);
 s=command(s,modules,made.id,'execute',executor);s=command(s,modules,made.id,'verifyEquipment',reviewer,{reason:'记录真实但时间晚于计划',reviewedAt:'2026-10-03T12:00'});
 assert.equal(tank.id,s.equipment.find(row=>row.id===tank.id).id);
 assert.throws(()=>command(s,modules,plan,'execute',executor),/计划开始前完成/);
});

test('a legacy equipment release without review time opens a fresh controlled cleaning task',()=>{
 let s=withProductionRouteEvidence(seed(modules),modules,'PLAN-202609-0001'),plan='PLAN-202609-0001';s=command(command(s,modules,plan,'submit',maker),modules,plan,'approve',reviewer);
 const tank=s.equipment.find(row=>row.id===s.docs[plan].fields['设备']);tank.lastClean={document:'EQ-OLD',actualEnd:'2026-09-25T10:00',useRevision:0};tank.clean=true;
 assert.throws(()=>command(s,modules,plan,'execute',executor),/质量放行须在本计划开始前完成/);
 const created=createEquipmentPreparationFromPlan(s,modules,plan,maker);s=created.s;
 assert.equal(s.docs[created.id].source,plan);
 assert.equal(s.equipment.find(row=>row.id===tank.id).clean,false);
 s=save(s,modules,created.id,{fields:{开始时间:'2026-09-25T11:00',结束时间:'2026-09-25T12:00',清洗方案:'CIP清洗规程 V1'}},maker);
 s=command(s,modules,created.id,'submit',maker);
 assert.equal(s.docs[created.id].status,'待审核');
});
