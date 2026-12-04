import {withCleaningProductClassification,withInitialCleaningRelease} from './helpers/cleaning-prerequisite-fixture.mjs';
import {withBusinessSubmissionEvidence} from './helpers/business-acceptance-fixture.mjs';
import {withProductionRouteEvidence} from './helpers/production-route-fixture.mjs';
import {withAccountingPartners} from './accounting-fixtures.mjs';
const seed=(...args)=>withAccountingPartners(accountingBaseseed(...args),[["示例环保服务有限公司", "供应商"]]);
// G-GAP-60 production package: F-SEED-N01/N05/N06/N07, F-OUT-N01, F-RECOV-N01/N06/N07, F-ENV-N01/N03, F-PLAN-N06 and the
// field-consumption findings of F-OUT-N05/N06, F-ENV-N05, F-RECOV-N05, F-CONT-N02/N05 and F-EQ-N01.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {seed as accountingBaseseed,users,save,command,create,createSeedRequestFromPlan,createRecipeFromTransfer,lineDefaults,recordError} from '../src/erp-store.mjs';
import {withInspectionEvidence} from './helpers/inspection-fixture.mjs';
import {completeDemoReport} from './helpers/production-fixtures.mjs';
import {researchAction} from '../src/domain/research.mjs';
import {residueAction,residueOpen} from '../src/domain/residues.mjs';
import {recoveryBalance,recoveryReconciliationAction,recoveryReconciliationStatus} from '../src/domain/material-recovery.mjs';
import {materialTrace} from '../src/domain/inventory.mjs';
import {productionAction,seedInoculationBlock} from '../src/domain/production.mjs';
import {seedPurpose} from '../src/domain/seed.mjs';

import {withMasterEvidence,withMasterReview} from './helpers/master-review-fixture.mjs';
import {withRecipeCountersign} from './helpers/recipe-countersign-fixture.mjs';
import {withRecoveryReuseBasis} from './helpers/recovery-policy-fixture.mjs';
const modules=JSON.parse(fs.readFileSync(new URL('../src/modules.json',import.meta.url))),id=c=>c+'-202609-0001';
const [maker,reviewer,executor,poster]=users;
const cmd=(s,k,t,u=executor,v={})=>command(s,modules,k,t,u,v);
const edit=(s,k,fields={},lines)=>save(s,modules,k,{fields,...(lines?{lines}:{})},maker);
// Master data reviews and the recipe countersign (other G-GAP-60 steps) are completed by their shared fixtures.
function approve(s,k){s=withCleaningProductClassification(s,modules,k);s=withProductionRouteEvidence(s,modules,k);s=withBusinessSubmissionEvidence(s,modules,k);s=cmd(withMasterEvidence(s,modules,k),k,'submit',maker);while(s.docs[k].status==='待审核'){s=withMasterReview(s,modules,k);const plan=s.docs[k].approvalPlan;s=cmd(s,k,'approve',users.find(u=>u.id===plan.steps[plan.index]));}return s;}
const run=(s,k)=>cmd(withInitialCleaningRelease(withRecipeCountersign(approve(s,k),modules,k),modules,k),k,'execute',executor);
const inspected=(s,k)=>run(withInspectionEvidence(s,modules,k),k);
const docOf=(s,code,test)=>Object.values(s.docs).find(d=>d.code===code&&test(d));
const seedLine=(source,qty,target,output=0,lineId='L1')=>({id:lineId,source,qty,target,output});
function seedRequest(s,lines,fields={}){const made=createSeedRequestFromPlan(s,modules,id('PLAN'),maker);return {s:withProductionRouteEvidence(edit(made.s,made.id,{菌株:'生物多糖A生产菌株',阶段:'摇瓶',代次:2,...fields},lines),modules,made.id),k:made.id};}
// Releases the stage inspection and the stage release of a seed batch.
function releaseStage(s,batch){
  const qc=docOf(s,'QC',d=>d.fields['批次']===batch).id;s=inspected(s,qc);
  const rel=docOf(s,'REL',d=>d.fields['批次']===batch).id;return inspected(s,rel);
}
function reviewAndReport(s,k,prefix){
  s=cmd(s,k,'submitWeighing',executor,{requestId:prefix+'-W',reason:'称量数量、批次与批记录已核对'});
  s=cmd(s,k,'reviewWeighing',reviewer,{requestId:prefix+'-WR',reason:'复核一致',reviewedAt:'2026-10-01T07:55'});
  s=cmd(s,k,'submitProcess',executor,{requestId:prefix+'-P',reason:'过程记录已核对'});
  return cmd(s,k,'reviewProcess',reviewer,{requestId:prefix+'-PR',reason:'同意转序',reviewedAt:'2026-10-01T20:05'});
}

test('F-SEED-N01 a seed withdrawal starts from an approved fermentation plan, keeps its work order and opens once',()=>{
  let s=seed(modules);const plan=id('PLAN');
  assert.throws(()=>createSeedRequestFromPlan(s,modules,plan,maker),/已批准或已下达/);
  s=approve(s,plan);
  assert.throws(()=>createSeedRequestFromPlan(s,modules,plan,reviewer),/新增权限/);
  const compound=structuredClone(s);compound.docs[plan].fields['生产路线']='复配加工';
  assert.throws(()=>createSeedRequestFromPlan(compound,modules,plan,maker),/不启用菌种取用/);
  const first=createSeedRequestFromPlan(s,modules,plan,maker);s=first.s;
  const d=s.docs[first.id];
  assert.deepEqual([d.status,d.fields['工单'],d.source,d.sourceSnapshot.product,d.sourceSnapshot.route,d.fields['菌株'],d.fields['阶段']],['草稿',plan,plan,'生物多糖A','发酵制造','','']);
  const again=createSeedRequestFromPlan(s,modules,plan,maker);assert.equal(again.id,first.id);assert.equal(again.s,s,'重复点击打开原草稿');
  assert.throws(()=>edit(s,first.id,{工单:'PLAN-202609-0009'}),/来源工单不可改写/);
  const manual=create(s,modules,'SEED',maker),unbound=edit(manual.s,manual.id,{菌株:'生物多糖A生产菌株',阶段:'摇瓶',代次:2},[seedLine('JZ001',1,'ZZ-M1')]);
  assert.throws(()=>cmd(unbound,manual.id,'submit',maker),/绑定发酵路线工单/);
  s=cmd(s,first.id,'cancel',maker,{reason:'本工单改由下一保藏管接种'});
  assert.equal(s.docs[first.id].status,'已取消');assert.ok(s.events.some(e=>e.document===first.id&&e.action==='承接发酵工单菌种取用'));
  assert.notEqual(createSeedRequestFromPlan(s,modules,plan,maker).id,first.id,'取消后可重新发起');
});

test('F-SEED-N05 one execution deducts each tube once, creates stage batches with genealogy and one stage inspection each',()=>{
  let {s,k}=seedRequest(approve(seed(modules),id('PLAN')),[seedLine('JZ001',1,'ZZ-A'),seedLine('JZ001',2,'ZZ-B',0,'L2')]);
  assert.throws(()=>cmd(edit(s,k,{代次:3}),k,'submit',maker),/本次产出应为第 2 代/);
  assert.throws(()=>cmd(edit(s,k,{菌株:'生物多糖B生产菌株'}),k,'submit',maker),/菌株为「生物多糖A生产菌株」/);
  assert.throws(()=>cmd(edit(s,k,{代次:9}),k,'submit',maker),/代次超过当前有效规则/);
  const expired=structuredClone(s);expired.seedBank.find(t=>t.id==='JZ001').expires='2026-09-01';assert.throws(()=>cmd(expired,k,'submit',maker),/已于 2026-09-01 过期/);
  const otherUse=structuredClone(s);otherUse.seedBank.find(t=>t.id==='JZ001').allowedProducts=['生物多糖B'];assert.throws(()=>cmd(otherUse,k,'submit',maker),/未登记可用于产品「生物多糖A」/);
  assert.throws(()=>cmd(edit(s,k,{},[seedLine('JZ001',11,'ZZ-A')]),k,'submit',maker),/余量 10/);
  assert.throws(()=>cmd(edit(s,k,{},[seedLine('JZ001',1,'ZZ-A'),seedLine('JZ001',1,'ZZ-A',0,'L2')]),k,'submit',maker),/重复/);
  assert.throws(()=>cmd(edit(s,k,{},[seedLine('FG20260901',1,'ZZ-A')]),k,'submit',maker),/保藏管或种子阶段批/);
  s=cmd(s,k,'submit',maker);s=cmd(s,k,'reject',reviewer,{reason:'第二行按两支取用重新核对'});
  s=cmd(edit(s,k,{},[seedLine('JZ001',1,'ZZ-A'),seedLine('JZ001',2,'ZZ-B',0,'L2')]),k,'submit',maker);
  assert.equal(s.docs[k].seedSnapshot.plan,id('PLAN'));
  s=cmd(s,k,'approve',reviewer);
  assert.throws(()=>cmd(s,k,'execute',reviewer),/执行权限|审批人/);
  assert.throws(()=>cmd(s,k,'execute',executor),/请填写实际产出量/,'未录入产出时整单不执行');
  const failed=recordError(s,k,executor,'第1行：请填写实际产出量','execute');
  assert.equal(failed.docs[k].exception.origin,'操作失败');assert.equal(failed.seedBank.find(t=>t.id==='JZ001').qty,10);assert.ok(!failed.batches.some(b=>b.seed));
  s=save(failed,modules,k,{lines:failed.docs[k].lines.map((line,i)=>({...line,output:[2.5,3][i]}))},executor);
  s=cmd(s,k,'execute',executor);
  const tube=s.seedBank.find(t=>t.id==='JZ001');assert.equal(tube.qty,7);assert.deepEqual(tube.uses.map(u=>[u.line,u.qty]),[['L1',1],['L2',2]]);
  const a=s.batches.find(b=>b.id==='ZZ-A'),b=s.batches.find(b=>b.id==='ZZ-B');
  assert.deepEqual([a.qty,b.qty,a.quality,a.cost],[2.5,3,'待检',0]);
  assert.deepEqual([a.seed.workOrder,a.seed.stage,a.seed.generation,a.seed.parent,a.purpose],[id('PLAN'),'摇瓶',2,'JZ001',seedPurpose(id('PLAN'))]);
  assert.ok(s.genealogy.some(e=>e.from==='JZ001'&&e.to==='ZZ-A'&&e.qty===2.5&&e.source===k));
  const checks=Object.values(s.docs).filter(d=>d.code==='QC'&&d.source===k);
  assert.equal(checks.length,2,'每个阶段批一张检验单');assert.ok(checks.every(d=>d.fields['标准版本']==='摇瓶-V1'&&d.fields['检验类型']==='菌种阶段'&&d.lines[0].item==='活菌数'));
  assert.equal(s.docs[k].exception,null);assert.equal(s.docs[k].status,'已完成');
  const repeated=cmd(s,k,'execute',executor);assert.equal(repeated.seedBank.find(t=>t.id==='JZ001').qty,7);assert.equal(repeated.batches.filter(row=>row.seed).length,2);
  assert.ok(materialTrace(s,'ZZ-A').some(e=>e.from==='JZ001'&&e.to==='ZZ-A'),'追溯从保藏管开始');
  // An approved, unexecuted withdrawal is withdrawn without touching the tube (X5).
  let other=seedRequest(s,[seedLine('JZ001',1,'ZZ-X',1)]);other.s=approve(other.s,other.k);
  const withdrawn=cmd(other.s,other.k,'cancel',maker,{reason:'计划取消接种'});assert.equal(withdrawn.docs[other.k].status,'已取消');assert.equal(withdrawn.seedBank.find(t=>t.id==='JZ001').qty,7);
});

test('F-SEED-N06 each stage is tested against its own stage standard and released only for its work order',()=>{
  let {s,k}=seedRequest(approve(seed(modules),id('PLAN')),[seedLine('JZ001',1,'ZZ-A',2.5),seedLine('JZ001',2,'ZZ-B',3,'L2')]);s=run(s,k);
  const qcA=docOf(s,'QC',d=>d.fields['批次']==='ZZ-A').id;
  const wrong=withInspectionEvidence(edit(s,qcA,{标准版本:'一级种子-V1'}),modules,qcA);
  assert.throws(()=>cmd(wrong,qcA,'submit',maker),/不是种子阶段「摇瓶」的受控标准/);
  s=inspected(s,qcA);assert.equal(s.batches.find(b=>b.id==='ZZ-A').quality,'合格待放行');
  const rel=docOf(s,'REL',d=>d.fields['批次']==='ZZ-A').id;assert.equal(s.docs[rel].fields['用途'],seedPurpose(id('PLAN')));
  const widened=withInspectionEvidence(edit(s,rel,{用途:'种子扩培与接种（限工单 PLAN-202609-0009）'}),modules,rel);
  assert.throws(()=>cmd(widened,rel,'submit',maker),/放行用途不得改写/);
  s=cmd(withInspectionEvidence(s,modules,rel),rel,'submit',maker);s=cmd(s,rel,'reject',reviewer,{reason:'补充阶段批记录'});
  s=inspected(s,rel);assert.equal(s.batches.find(b=>b.id==='ZZ-A').quality,'已放行');
  assert.equal(cmd(s,rel,'execute',executor).revision,s.revision,'重复放行不改变');
  // A failed stage goes to MRB and cannot feed the next stage.
  const qcB=docOf(s,'QC',d=>d.fields['批次']==='ZZ-B').id;
  s=inspected(save(s,modules,qcB,{lines:s.docs[qcB].lines.map(line=>({...line,result:500}))},maker),qcB);
  assert.equal(s.batches.find(b=>b.id==='ZZ-B').quality,'不合格');assert.ok(docOf(s,'MRB',d=>d.fields['批次']==='ZZ-B'));
  let blocked=seedRequest(s,[seedLine('ZZ-B',1,'ZZ-C',1)],{阶段:'一级种子',代次:3});
  assert.throws(()=>cmd(blocked.s,blocked.k,'submit',maker),/未放行或可用量不足/);
  // The second stage takes the released first stage and is tested against the first-seed standard, not the shake flask.
  let second=seedRequest(s,[seedLine('ZZ-A',2,'ZZ-C',4)],{阶段:'一级种子',代次:3});s=run(second.s,second.k);
  assert.equal(s.batches.find(b=>b.id==='ZZ-A').qty,0.5);assert.ok(s.genealogy.some(e=>e.from==='ZZ-A'&&e.to==='ZZ-C'));
  assert.ok(s.moves.some(m=>m.batch==='ZZ-A'&&m.type==='菌种转移'&&m.qty===-2));
  const qcC=docOf(s,'QC',d=>d.fields['批次']==='ZZ-C').id;assert.equal(s.docs[qcC].fields['标准版本'],'一级种子-V1');
  const shakeFlask=withInspectionEvidence(edit(s,qcC,{标准版本:'摇瓶-V1'}),modules,qcC);
  assert.throws(()=>cmd(shakeFlask,qcC,'submit',maker),/不是种子阶段「一级种子」的受控标准/);
  s=releaseStage(s,'ZZ-C');assert.equal(s.batches.find(b=>b.id==='ZZ-C').quality,'已放行');
});

function releasedFermentationOrder(){
  let s=seed(modules);s=run(s,id('RD'));const transfer=s.researchTransfers[0].id;
  for(const [user,evidence] of [[reviewer,'质量核对'],[executor,'生产核对'],[poster,'财务核对']])s=researchAction(s,'reviewTransfer',{id:transfer,decision:'通过',evidence},user).s;
  const recipe=createRecipeFromTransfer(s,modules,transfer,maker);s=recipe.s;
  s=run(edit(s,recipe.id,{路线模板:'发酵工艺',基准产量:100,容差:0.5,回用比例:0.1},[{...lineDefaults('recipe'),phase:'配料'}]),recipe.id);
  const plan=create(s,modules,'PLAN',maker);s=plan.s;
  s=edit(s,plan.id,{...s.docs[id('PLAN')].fields,配方版本:recipe.id},s.docs[id('PLAN')].lines.map(line=>({...line,qty:80})));
  return {s:run(s,plan.id),plan:plan.id};
}
test('F-SEED-N07 a seed batch is issued only to its bound order and the first fermentation report names it as inoculum',()=>{
  let {s,plan}=releasedFermentationOrder();
  assert.equal(s.workOrders[plan].route,'发酵制造');assert.notEqual(s.workOrders[plan].recipe.source,'期初已核对配方基线');
  const made=createSeedRequestFromPlan(s,modules,plan,maker);s=run(edit(made.s,made.id,{菌株:'生物多糖A生产菌株',阶段:'摇瓶',代次:2},[seedLine('JZ001',1,'ZZ-N1',4)]),made.id);
  const issue=docOf(s,'ISS',d=>d.source===plan).id,recipeLine=s.docs[issue].lines[0];
  const withSeed=[{...recipeLine,qty:60},{...lineDefaults('issue',1),id:'L2',item:'',batch:'ZZ-N1',qty:4,price:0,location:'待检区 A-02',returned:0}];
  const early=approve(edit(s,issue,{},withSeed),issue);
  assert.throws(()=>cmd(early,issue,'execute',executor),/领料超过批次可用数量/,'未放行种子不能领用');
  s=releaseStage(s,'ZZ-N1');s=edit(s,issue,{},withSeed);
  assert.equal(s.docs[issue].lines[1].item,'生物多糖A生产菌株','种子行物料由种子批带出');
  s=approve(s,issue);
  const foreign=structuredClone(s);foreign.batches.find(b=>b.id==='ZZ-N1').seed.workOrder='PLAN-202609-0009';
  assert.throws(()=>cmd(foreign,issue,'execute',executor),/已绑定工单 PLAN-202609-0009/);
  s=cmd(s,issue,'execute',executor);s=cmd(s,issue,'confirmIssueReceipt',maker,{requestId:'SEED7-ISS',reason:'仓库实发批次与种子交接单已核对'});
  const report=docOf(s,'EXEC',d=>d.source===plan).id,times={实际用罐开始时间:'2026-10-01T08:00',实际用罐结束时间:'2026-10-01T20:00'};
  const execLine={...s.docs[report].lines[0],qty:60,output:45,planned:60}; // WP-FIX QA-03: planned charge of this report
  // Without an inoculum the first report is refused (and the page shows the same reason).
  let bare=edit(s,report,{...times,实投数量:60,称量数量:60,工序产出量:45},[execLine]);
  assert.match(seedInoculationBlock(bare,bare.docs[report]),/首张报工须登记接种来源/);
  bare=reviewAndReport(approve(bare,report),report,'SEED7-BARE');
  assert.throws(()=>cmd(bare,report,'execute',executor),/首张报工须登记接种来源/);
  s=edit(s,report,{...times,实投数量:63,称量数量:63,工序产出量:47},[execLine,{...execLine,id:'L2',phase:'种子准备',item:'',batch:'ZZ-N1',qty:3,output:2}]);
  assert.equal(seedInoculationBlock(s,s.docs[report]),null);
  s=reviewAndReport(approve(s,report),report,'SEED7');s=cmd(s,report,'execute',executor);
  assert.equal(s.docs[report].status,'已完成');assert.ok(s.genealogy.some(e=>e.from==='ZZ-N1'&&e.to===report&&e.qty===3));
  const chain=materialTrace(s,report);assert.ok(chain.some(e=>e.from==='JZ001'&&e.to==='ZZ-N1')&&chain.some(e=>e.from==='ZZ-N1'&&e.to===report),'保藏管 → 种子批 → 报工');
  const used=s.workOrders[plan].used;assert.equal(cmd(s,report,'execute',executor).workOrders[plan].used,used,'重复报工不重复投料');
  // The unused seed returns as an isolated lot that stays bound to the order.
  const lot=s.workOrders[plan].materialLots.find(row=>row.batch==='ZZ-N1');
  s=productionAction(s,'return',{order:plan,requestId:'SEED7-RETURN',date:'2026-10-02',lines:[{lot:lot.id,qty:1}],reason:'未投完种子退回隔离'},executor);
  const returned=s.batches.find(b=>b.originBatch==='ZZ-N1');assert.deepEqual([returned.quality,returned.seed.workOrder],['待检',plan]);
});

test('F-OUT-N01 an outsourcing task names process and basis and needs a currently qualified trustee at submission, approval and execution',()=>{
  let s=seed(modules);const k=id('OUT');
  const fresh=create(s,modules,'OUT',maker);assert.deepEqual([fresh.s.docs[fresh.id].fields['受托方'],fresh.s.docs[fresh.id].fields['委外工序']],['','']);
  assert.equal(s.docs[k].fields['受托方'],'','演练数据不预设受托方');
  const lines=[{id:'L1',item:'葡萄糖',batch:'RM20260901',sent:50,received:40,remaining:6,loss:4},{id:'L2',item:'葡萄糖',batch:'FG20260901',sent:10,received:8,remaining:1,loss:1}];
  s=edit(s,k,{受托方:'江南生物材料有限公司',委外工序:'干燥',工艺依据:'工艺文件 GY-干燥-V2',加工费:300,批准损耗:6},lines);
  assert.equal(s.docs[k].lines[1].item,'生物多糖A','委外物料由发出批次带出');
  assert.throws(()=>cmd(s,k,'submit',maker),/未覆盖「委外：干燥」/);
  const sup=id('SUP');
  s=run(edit(s,sup,{供应商:'江南生物材料有限公司',信用代码:'91610000MA00123456'},[{id:'L1',name:'SIM-委外加工资格（演练）',number:'SIM-OUT-DRY-01',valid:'2026-10-15',scope:'委外：干燥'}]),sup);
  let routed=approve(s,id('PLAN'));routed=edit(routed,k,{工单:id('PLAN'),委外工序:'精制'});
  assert.throws(()=>cmd(routed,k,'submit',maker),/不属于工单 PLAN-202609-0001 的生产路线「发酵制造」/);
  const inactive=cmd(s,docOf(s,'BP',d=>d.fields['主体名称']==='江南生物材料有限公司'&&d.status==='已完成').id,'deactivate',reviewer,{reason:'客商注销',date:'2026-09-26'});
  assert.throws(()=>cmd(inactive,k,'submit',maker),/客商档案已于 2026-09-26 停用|没有有效的供应商角色资格/);
  s=cmd(s,k,'submit',maker);
  assert.deepEqual([s.docs[k].trusteeSnapshot.qualification,s.docs[k].trusteeSnapshot.valid,s.docs[k].trusteeSnapshot.scope],['SIM-OUT-DRY-01','2026-10-15','委外：干燥']);
  assert.throws(()=>cmd(s,k,'submit',maker),/经办人可以提交/,'重复点击不产生第二次送审');
  s=cmd(s,k,'reject',reviewer,{reason:'加工费须按两批核对'});s=cmd(edit(s,k,{加工费:360}),k,'submit',maker);s=cmd(s,k,'approve',reviewer);
  // The qualification lapses after approval: execution is refused and a later admission cannot silently replace the approved basis.
  let late=structuredClone(s);late.accessDate='2026-10-20';
  assert.throws(()=>cmd(late,k,'execute',executor),/已于 2026-10-15 到期/);
  late=recordError(late,k,executor,'受托方资格已到期','execute');assert.equal(late.docs[k].status,'已批准');assert.equal(late.docs[k].exception.origin,'操作失败');
  const renewal=create(late,modules,'SUP',maker);late=renewal.s;
  late=run(edit(late,renewal.id,{...late.docs[sup].fields},[{id:'L1',name:'SIM-委外加工资格（演练）',number:'SIM-OUT-DRY-02',valid:'2027-10-15',scope:'委外：干燥'}]),renewal.id);
  assert.throws(()=>cmd(late,k,'execute',executor),/送审资格.*到期|重新送审/,'续证不得静默替换已批准资格来源');
  late=cmd(late,k,'cancel',maker,{reason:'受托资格换版，取消原任务后重新送审'});
  assert.deepEqual([late.docs[k].status,late.docs[k].cancelledFromStatus],['已取消','已批准']);
});

test('F-OUT-N05/N06 header duplicates are gone, the material follows the batch, and actual loss and conservation are checked per line',()=>{
  const out=modules.find(m=>m.code==='OUT');
  assert.deepEqual(out.executionFields,['批准损耗','加工费']);assert.ok(!out.fields.includes('发出批次'));
  let s=seed(modules);const k=id('OUT');
  s=edit(s,k,{受托方:'江南生物材料有限公司',委外工序:'干燥',工艺依据:'工艺文件 GY-干燥-V2',批准损耗:5},[{id:'L1',item:'生物多糖A',batch:'RM20260901',sent:20,received:15,remaining:3,loss:2},{id:'L2',item:'葡萄糖',batch:'FG20260901',sent:10,received:9,remaining:0,loss:1}]);
  s.published.filter(p=>p.code==='SUP'&&p.fields['供应商']==='江南生物材料有限公司').at(-1).lines.push({id:'Q',name:'SIM-委外加工资格',number:'SIM-OUT-1',valid:'2027-12-31',scope:'委外：干燥'});
  assert.deepEqual(s.docs[k].lines.map(l=>l.item),['葡萄糖','生物多糖A']);
  s=approve(s,k);
  const broken=save(s,modules,k,{lines:s.docs[k].lines.map(l=>l.id==='L1'?{...l,received:14}:l)},executor);
  assert.throws(()=>cmd(broken,k,'execute',executor),/委外数量不守恒/);
  const over=save(s,modules,k,{lines:s.docs[k].lines.map(l=>l.id==='L1'?{...l,received:12,loss:5}:l)},executor);
  assert.throws(()=>cmd(over,k,'execute',executor),/超过批准损耗/);
  assert.throws(()=>save(s,modules,k,{fields:{批准损耗:9}},executor),/批准损耗已偏离审批版本/);
  s=cmd(s,k,'execute',executor);
  assert.deepEqual(s.docs[k].lines.map(l=>s.batches.find(b=>b.id===l.receivedBatch).qty),[15,9]);
  assert.equal(s.batches.find(b=>b.id===s.docs[k].lines[0].outsideBatch).qty,3);
  assert.deepEqual([s.docs[k].outsourcingExecution.payable,s.docs[k].outsourcingExecution.status],['AP-OUT-'+k,'待会计对账']);
});

test('F-RECOV-N01/N05 a recovery names a completed source, process step, master item and mass fraction; measured values lock at approval',()=>{
  // WP-FIX F5 CST-09: this case exercises the 回收批溶液质量比例 reuse basis of the policy (approved reuse = solution × ratio).
  let {s,report}=completeDemoReport(withRecoveryReuseBasis(seed(modules),'回收批溶液质量比例'),modules,{issueQty:60,reportQty:50,prefix:'R1'});const k=id('RECOV');
  const fresh=create(s,modules,'RECOV',maker);assert.deepEqual([fresh.s.docs[fresh.id].fields['回收物料'],fresh.s.docs[fresh.id].fields['浓度类型'],fresh.s.docs[fresh.id].lines.length],['','',0]);
  assert.throws(()=>cmd(s,k,'submit',maker),/请选择回收来源单/);
  const base={来源单:report,来源工序:'发酵',回收物料:'葡萄糖',浓度类型:'质量分数',目标路线:'发酵制造',溶液质量:40,质量分数:0.6,允许比例:0.5};
  for(const [patch,error] of [[{来源单:id('EXEC')},/已完成的生产报工/],[{来源工序:'精制'},/不属于来源生产路线「发酵制造」/],[{回收物料:'回收溶液'},/物料档案/],[{浓度类型:'体积分数'},/体积分数不能直接折纯/],[{目标路线:'复配加工'},/跨线利用待 Q04\/Q07 确认/]])
    assert.throws(()=>cmd(edit(s,k,{...base,...patch}),k,'submit',maker),error,JSON.stringify(patch));
  const material=docOf(s,'MD',d=>d.fields['产品']==='葡萄糖'&&d.status==='已完成').id;
  const stopped=cmd(edit(s,k,base),material,'deactivate',reviewer,{reason:'物料编码合并',date:'2026-09-27'});
  assert.throws(()=>cmd(stopped,k,'submit',maker),/物料档案已于 2026-09-27 停用/);
  s=edit(s,k,base);assert.deepEqual(s.docs[k].lines,[]);
  s=cmd(s,k,'submit',maker);s=cmd(s,k,'reject',reviewer,{reason:'质量分数按复测值更正'});
  s=cmd(edit(s,k,{质量分数:0.65}),k,'submit',maker);assert.equal(s.docs[k].recoverySnapshot.source,report);s=cmd(s,k,'approve',reviewer);
  for(const field of ['溶液质量','质量分数'])assert.throws(()=>save(s,modules,k,{fields:{[field]:Number(s.docs[k].fields[field])+1}},executor),new RegExp(field+'已偏离审批版本'));
  s=cmd(s,k,'execute',executor);
  const batch=s.batches.find(b=>b.id===s.docs[k].recoveryBatch);
  // 因规则变更更新预期（WP-FIX F5 CST-09）：回收批使用策略批准的独立物料身份「回收母液」，不再记为原料「葡萄糖」；
  // 数量仍为溶液质量 40 kg，折纯 26 kg 另存，批准再投量按本例策略口径仍为 20 kg。
  assert.deepEqual([batch.qty,batch.item,batch.recovery.targetRoute,batch.recovery.approvedReuse,s.docs[k].pure],[40,'回收母液','发酵制造',20,26]);
  assert.deepEqual([batch.recovery.material,batch.recovery.solution,batch.recovery.pure],['葡萄糖',40,26]);
  assert.ok(s.genealogy.some(e=>e.from===report&&e.to===batch.id));
  assert.ok(!modules.find(m=>m.code==='RECOV').executionFields.includes('再投数量'));
});

function recoveredBatch(){
  // WP-FIX F5 CST-09: these cases exercise the 回收批溶液质量比例 reuse basis (cap = solution × ratio across issues).
  let {s,plan,report}=completeDemoReport(withRecoveryReuseBasis(seed(modules),'回收批溶液质量比例'),modules,{issueQty:60,reportQty:50,prefix:'R6'});const k=id('RECOV');
  s=run(edit(s,k,{来源单:report,来源工序:'发酵',回收物料:'葡萄糖',浓度类型:'质量分数',目标路线:'发酵制造',溶液质量:40,质量分数:0.6,允许比例:0.5}),k);
  return {s,plan,report,k,batch:s.docs[k].recoveryBatch};
}
function reuseIssue(s,plan,batch,qty,date='2026-09-28'){
  const made=create(s,modules,'ISS',maker);
  // WP-FIX F5 CST-09: the issue line names the recovered batch's own material identity (call adjusted, result unchanged).
  return {s:edit(made.s,made.id,{工单:plan,领用部门:'发酵车间',库位:'原料库 A-01',业务日期:date},[{...lineDefaults('issue'),item:s.batches.find(b=>b.id===batch).item,batch,qty,returned:0}]),k:made.id};
}
test('F-RECOV-N06 reuse is issued on the approved route within the approved quantity across issues, as a new issue event each period',()=>{
  let {s,plan,report,batch}=recoveredBatch();
  let early=reuseIssue(s,plan,batch,5);assert.throws(()=>cmd(approve(early.s,early.k),early.k,'execute',executor),/领料超过批次可用数量/,'未放行回收批不能再投');
  s=releaseStage(s,batch);
  const material=s.workOrders[plan].material,vouchers=s.vouchers.filter(v=>v.source===report).length;
  let first=reuseIssue(s,plan,batch,15);s=approve(first.s,first.k);
  const crossLine=structuredClone(s);crossLine.batches.find(b=>b.id===batch).recovery.targetRoute='提取与精制';
  assert.throws(()=>cmd(crossLine,first.k,'execute',executor),/跨线利用待 Q04\/Q07 确认/);
  s=cmd(s,first.k,'execute',executor);assert.throws(()=>cmd(s,first.k,'execute',executor),/审核批准后执行/,'重复发料不重复扣减');assert.equal(s.batches.find(b=>b.id===batch).qty,25);
  let second=reuseIssue(s,plan,batch,10);second.s=approve(second.s,second.k);
  const before=second.s.batches.find(b=>b.id===batch).qty;
  assert.throws(()=>cmd(second.s,second.k,'execute',executor),/累计再投 25 kg 超过批准再投量 20 kg/);
  assert.equal(second.s.batches.find(b=>b.id===batch).qty,before);
  let next=reuseIssue(s,plan,batch,5,'2026-10-05');s=cmd(approve(next.s,next.k),next.k,'execute',executor);
  const lots=s.workOrders[plan].materialLots.filter(l=>l.batch===batch);
  assert.deepEqual(lots.map(l=>[l.qty,l.period]),[[15,'2026-09'],[5,'2026-10']]);
  assert.equal(s.workOrders[plan].material,material,'回收批按自身零价值出库，不回冲来源工单成本');
  assert.equal(s.vouchers.filter(v=>v.source===report).length,vouchers);
});

test('F-RECOV-N07 the period recovery balance is confirmed once per input fingerprint and lapses when movements change',()=>{
  let {s,plan,k,batch}=recoveredBatch();s=releaseStage(s,batch);
  let issue=reuseIssue(s,plan,batch,15);s=cmd(approve(issue.s,issue.k),issue.k,'execute',executor);
  const [row]=recoveryBalance(s,'2026-09');
  assert.deepEqual([row.batch,row.opening,row.received,row.issued,row.closing,row.ledgerClosing,row.reused,row.balanced],[batch,0,40,15,25,25,15,true]);
  assert.equal(recoveryReconciliationStatus(s,'2026-09').status,'待核对');
  assert.throws(()=>recoveryReconciliationAction(s,'confirm',{period:'2026-09',requestId:'RR-1',reason:'数量边界已核对'},reviewer),/成本核算执行权限/);
  assert.throws(()=>recoveryReconciliationAction(s,'confirm',{period:'2026-09',requestId:'RR-1',reason:''},executor),/对账依据/);
  const ownWork=structuredClone(s);ownWork.docs[k].maker=executor.id;
  assert.throws(()=>recoveryReconciliationAction(ownWork,'confirm',{period:'2026-09',requestId:'RR-1',reason:'数量边界已核对'},executor),/经办人不能确认/);
  const unclassified=structuredClone(s);unclassified.moves.push({id:'MV-TEST',document:'TEST',batch,item:'葡萄糖',qty:-1,type:'调出',org:s.organization,date:'2026-09-28',period:'2026-09'});
  assert.throws(()=>recoveryReconciliationAction(unclassified,'confirm',{period:'2026-09',requestId:'RR-1',reason:'数量边界已核对'},executor),/不平衡或未归类/);
  s=recoveryReconciliationAction(s,'confirm',{period:'2026-09',requestId:'RR-1',reason:'数量边界已核对'},executor);
  assert.equal(recoveryReconciliationStatus(s,'2026-09').status,'已确认');assert.equal(s.recoveryReconciliations.length,1);
  assert.equal(recoveryReconciliationAction(s,'confirm',{period:'2026-09',requestId:'RR-1',reason:'数量边界已核对'},executor),s,'同一请求返回原结果');
  assert.throws(()=>recoveryReconciliationAction(s,'confirm',{period:'2026-09',requestId:'RR-1',reason:'改写依据'},executor),/对应不同内容/);
  issue=reuseIssue(s,plan,batch,3);s=cmd(approve(issue.s,issue.k),issue.k,'execute',executor);
  assert.equal(recoveryReconciliationStatus(s,'2026-09').status,'已失效');
  s=recoveryReconciliationAction(s,'confirm',{period:'2026-09',requestId:'RR-2',reason:'新增再投后重新核对'},executor);
  assert.deepEqual(s.recoveryReconciliations.map(r=>r.rows[0].issued),[15,18]);assert.match(s.recoveryReconciliations[1].valueBasis,/价值口径待确认/);
});

test('F-ENV-N01 residues are registered once in a controlled staging ledger outside stock, from completed sources, and cancelled only while unused',()=>{
  let {s,report}=completeDemoReport(seed(modules),modules,{issueQty:60,reportQty:50,prefix:'E1'});const batches=s.batches.length;
  const first={requestId:'RES-1',source:report,name:'发酵菌渣',qty:12.5,location:'环保暂存区 B-03',basis:'报工后离心菌渣称重记录',date:'2026-10-01'};
  assert.throws(()=>residueAction(s,'register',first,reviewer),/车间经办岗位/);
  assert.throws(()=>residueAction(s,'register',first,{...maker,scope:'示例化工生物 · 二工厂'}),/授权组织/);
  assert.throws(()=>residueAction(s,'register',{...first,source:id('FIN')},maker),/尚未完成/);
  assert.throws(()=>residueAction(s,'register',{...first,date:'2026-09-20'},maker),/不能早于产生来源日期/);
  s=residueAction(s,'register',first,maker);
  const row=s.residues[0];
  assert.deepEqual([row.status,row.identity,row.storage,row.qty,row.source,row.location],['待处理','待判','受控暂存',12.5,report,'环保暂存区 B-03']);
  assert.equal(s.batches.length,batches,'残余物不进入库存批次');
  assert.equal(residueAction(s,'register',first,maker),s,'同一请求只登记一次');
  assert.throws(()=>residueAction(s,'register',{...first,qty:13},maker),/对应不同内容/);
  s=residueAction(s,'register',{requestId:'RES-2',name:'废滤布',qty:3,location:'环保暂存区 B-04',basis:'压滤机更换记录',date:'2026-10-01'},maker);
  assert.deepEqual(s.residues.map(r=>residueOpen(s,r.id)),[12.5,3]);
  // A residue cannot be issued as material.
  const issue=create(s,modules,'ISS',maker);let wrong=edit(issue.s,issue.id,{工单:id('PLAN'),领用部门:'发酵车间',库位:'原料库 A-01'},[{...lineDefaults('issue'),batch:row.id,qty:1}]);
  assert.throws(()=>cmd(approve(wrong,issue.id),issue.id,'execute',executor),/批次|一致/);
  // A scrap disposition gives rise to at most its scrapped quantity.
  let scrap=edit(s,id('MRB'),{处置方式:'报废',处置数量:10,风险依据:'隔离批复核后按批准数量报废'});scrap=run(scrap,id('MRB'));
  scrap=residueAction(scrap,'register',{...first,requestId:'RES-3',source:id('MRB'),qty:6,date:'2026-09-30'},maker);
  assert.throws(()=>residueAction(scrap,'register',{...first,requestId:'RES-4',source:id('MRB'),qty:5,date:'2026-09-30'},maker),/超过报废数量 10/);
  // Cancellation: an independent environmental reviewer, never while a handover in approval references it.
  const k=id('ENV');let handover=edit(s,k,{去向:'委托处置',接收方:'示例环保服务有限公司',接收资格编号:'SIM-HW-01',接收资格有效期:'2026-12-31'},[{id:'L1',residue:row.id,qty:5,actual:null,receiver:'示例环保服务有限公司'}]);
  handover=cmd(handover,k,'submit',maker);
  assert.throws(()=>residueAction(handover,'cancel',{id:row.id,requestId:'C-1',reason:'误登记'},reviewer),/已被环保交接单 ENV-202609-0001 引用/);
  assert.throws(()=>residueAction(s,'cancel',{id:row.id,requestId:'C-1',reason:'误登记'},maker),/非登记人的环保审核岗位/);
  s=residueAction(s,'cancel',{id:row.id,requestId:'C-1',reason:'重复称重误登记'},reviewer);
  assert.equal(s.residues[0].status,'已撤销');assert.equal(s.residues[0].history.length,2);assert.equal(residueOpen(s,row.id),0);
  assert.equal(residueAction(s,'cancel',{id:row.id,requestId:'C-1',reason:'重复称重误登记'},reviewer),s);
});

test('F-ENV-N03/N05 a handover moves only open registered quantity to a qualified receiver; unconfirmed identity cannot be sold or reused',()=>{
  let s=seed(modules);
  s=residueAction(s,'register',{requestId:'RES-A',name:'废活性炭',qty:10,location:'环保暂存区 A-01',basis:'精制工段更换记录',date:'2026-09-25'},maker);
  s=residueAction(s,'register',{requestId:'RES-B',name:'发酵残渣',qty:4,location:'环保暂存区 A-02',basis:'发酵罐清罐记录',date:'2026-09-25'},maker);
  const [a,b]=s.residues.map(r=>r.id),k=id('ENV');
  assert.deepEqual(modules.find(m=>m.code==='ENV').executionFields,['转运证据','处理费用']);
  const fields={去向:'委托处置',分类依据:'按企业危废名录初判，待环保专员确认',接收方:'示例环保服务有限公司',接收资格编号:'SIM-HW-2026-01',接收资格有效期:'2026-12-31',处理费用:150,转运证据:'SIM-转移联单-001'};
  const line=(residue,qty,lineId='L1')=>({id:lineId,residue,qty,actual:null,receiver:'示例环保服务有限公司'});
  s=edit(s,k,fields,[line(a,6),line(b,4,'L2')]);
  for(const destination of ['回收再用','对外销售'])assert.throws(()=>cmd(edit(s,k,{去向:destination}),k,'submit',maker),new RegExp('身份未确认，禁止'+destination));
  assert.throws(()=>cmd(edit(s,k,{},[line(a,11)]),k,'submit',maker),/超过未清余额 10 kg/);
  assert.throws(()=>cmd(edit(s,k,{接收资格有效期:'2026-09-20'}),k,'submit',maker),/已于 2026-09-20 到期/);
  assert.throws(()=>cmd(edit(s,k,{接收资格编号:''}),k,'submit',maker),/资格证照编号/);
  const customer=docOf(s,'BP',d=>d.fields['主体名称']==='华北食品配料有限公司'&&d.status==='已完成').id;
  const stopped=cmd(edit(s,k,{接收方:'华北食品配料有限公司'}),customer,'deactivate',reviewer,{reason:'客商注销',date:'2026-09-26'});
  assert.throws(()=>cmd(stopped,k,'submit',maker),/客商档案已于 2026-09-26 停用|没有有效的供应商角色资格/);
  s=cmd(s,k,'submit',maker);assert.deepEqual(s.docs[k].residueSnapshot.map(r=>[r.residue,r.qty]),[[a,6],[b,4]]);
  assert.throws(()=>cmd(s,k,'submit',maker),/经办人可以提交/,'重复点击不重复送审');
  // A second handover sees only the open balance; withdrawing the first gives its quantity back.
  const second=create(s,modules,'ENV',maker);let t=edit(second.s,second.id,fields,[line(a,5)]);
  assert.throws(()=>cmd(t,second.id,'submit',maker),/超过未清余额 4 kg/);
  t=cmd(t,k,'reject',reviewer,{reason:'接收方联单待补'});t=cmd(t,second.id,'submit',maker);assert.equal(t.docs[second.id].status,'待审核');
  assert.throws(()=>cmd(t,k,'submit',maker),/超过未清余额 5 kg/);
  // Execution: the receipt quantity is entered on the execution page and must equal the transfer.
  s=cmd(s,k,'approve',reviewer);
  const unequal=save(s,modules,k,{lines:s.docs[k].lines.map(l=>({...l,actual:l.id==='L1'?5:4}))},executor);
  assert.throws(()=>cmd(unequal,k,'execute',executor),/环保交接数量不符/);
  let expired=structuredClone(s);expired.accessDate='2027-01-10';
  expired=save(expired,modules,k,{lines:expired.docs[k].lines.map(l=>({...l,actual:l.qty}))},executor);
  assert.throws(()=>cmd(expired,k,'execute',executor),/接收方资格已于 2026-12-31 到期/);
  assert.ok(!expired.payables.some(p=>p.source===k));
  const withdrawn=cmd(expired,k,'cancel',maker,{reason:'接收方资格到期，改约其他接收方'});assert.equal(residueOpen(withdrawn,a),10);
  s=save(s,modules,k,{lines:s.docs[k].lines.map(l=>({...l,actual:l.qty}))},executor);s=cmd(s,k,'execute',executor);
  assert.deepEqual(s.residues.map(r=>[r.transferred,r.status,residueOpen(s,r.id)]),[[6,'待处理',4],[4,'已处置',0]]);
  assert.equal(s.payables.find(p=>p.source===k).amount,15000);
  assert.deepEqual([s.docs[k].environmentReceipt.total,s.docs[k].environmentReceipt.received,s.docs[k].environmentReceipt.status],[10,0,'待回执']);
  const repeated=cmd(s,k,'execute',executor);assert.equal(repeated.residues[0].transferred,6,'重复执行不重复移交');
});

test('F-CONT-N02/N05 and F-EQ-N01 readings reviewed at approval execute unchanged, header duplicates and the unread repair status are gone',()=>{
  assert.deepEqual(modules.find(m=>m.code==='CONT').executionFields,[]);
  assert.ok(!modules.find(m=>m.code==='EQ').executionFields.includes('维修状态'));
  let s=seed(modules);const k=id('CONT');
  const lines=[{id:'L1',name:'DCS-01',start:100,end:130,inflow:2,outflow:5},{id:'L2',name:'罐差-02',start:50,end:60,inflow:0,outflow:1}];
  s=edit(s,k,{装置:'生物多糖A发酵线',期间:'2026-09',主计量源:'DCS-01'},lines);
  s=cmd(s,k,'submit',maker);s=cmd(s,k,'reject',reviewer,{reason:'DCS-01 期末读数按交接班记录更正'});
  s=edit(s,k,{},[{...lines[0],end:128},lines[1]]);s=approve(s,k);
  assert.throws(()=>save(s,modules,k,{lines:s.docs[k].lines.map(l=>({...l,end:l.end+5}))},executor),/边界读数已送审复核/);
  s=save(s,modules,k,{lines:s.docs[k].lines},executor);
  const before={batches:JSON.stringify(s.batches),costs:s.costs.length,vouchers:s.vouchers.length};
  const exceptional=cmd(s,k,'exception',executor,{reason:'主计量源通讯中断，尚未完成复核'});
  assert.throws(()=>cmd(exceptional,k,'execute',executor),/存在未解决业务异常/);
  s=cmd(s,k,'execute',executor);assert.equal(s.docs[k].output,128-100+5-2);
  assert.equal(JSON.stringify(s.batches),before.batches,'连续生产资料未确认前，报产不改变库存或批次');
  assert.equal(s.costs.length,before.costs);assert.equal(s.vouchers.length,before.vouchers);
});

test('F-PLAN-N06 the workshop receives the released preparation tasks or returns the order to planning, keeping the reservation version',()=>{
  let s=approve(seed(modules),id('PLAN'));const plan=id('PLAN');
  assert.throws(()=>cmd(s,plan,'acceptPreparation',reviewer,{requestId:'P6-0',reason:'核对'}),/只有已下达/);
  s=cmd(s,plan,'execute',executor);
  assert.throws(()=>cmd(s,plan,'acceptPreparation',maker,{requestId:'P6-1',reason:'核对'}),/车间班长/);
  const promoted=structuredClone(s);for(const e of promoted.events.filter(e=>e.document===plan&&e.action==='下达生产计划'))e.user=reviewer.name;
  assert.throws(()=>cmd(promoted,plan,'acceptPreparation',reviewer,{requestId:'P6-1',reason:'核对'}),/下达人不能/);
  assert.throws(()=>cmd(s,plan,'returnPreparation',reviewer,{requestId:'P6-R0',reason:''}),/退回原因/);
  const issue=docOf(s,'ISS',d=>d.source===plan).id,report=docOf(s,'EXEC',d=>d.source===plan).id;
  // Once material is issued the order cannot be returned whole.
  const issued=cmd(approve(s,issue),issue,'execute',executor);
  assert.throws(()=>cmd(issued,plan,'returnPreparation',reviewer,{requestId:'P6-R9',reason:'现场不符'}),/已有领料或报工事实/);
  const reason='发酵罐 T-01 现场清洗记录与预约窗口不符';
  let r=cmd(s,plan,'returnPreparation',reviewer,{requestId:'P6-R1',reason});
  assert.deepEqual([r.docs[plan].status,r.docs[issue].status,r.docs[report].status,r.reservations.find(x=>x.order===plan).status,r.workOrders[plan]],['已退回','已取消','已取消','已失效',undefined]);
  assert.equal(r.docs[plan].workshopDecisions[0].workOrder.route,'发酵制造','原工单记录保留在退回历史');
  assert.equal(cmd(r,plan,'returnPreparation',reviewer,{requestId:'P6-R1',reason}).revision,r.revision,'同一退回请求返回原结果');
  assert.throws(()=>cmd(r,plan,'returnPreparation',reviewer,{requestId:'P6-R1',reason:'改写原因'}),/对应不同内容/);
  r=cmd(approve(r,plan),plan,'execute',executor);
  // 因规则变更更新预期（WP-FIX CLOSE-qa11-config-1，U15）：每次下达另预约换线清洗与检测等待窗口，随所属生产预约版本失效；生产预约版本号不计等待窗口。
  assert.deepEqual(r.reservations.filter(x=>x.order===plan).map(x=>[x.id,x.status]),[['RS-'+plan,'已失效'],['RS-'+plan+'-CLEAN','已失效'],['RS-'+plan+'-TEST','已失效'],['RS-'+plan+'-2','已预约'],['RS-'+plan+'-2-CLEAN','已预约'],['RS-'+plan+'-2-TEST','已预约']]);
  r=cmd(r,plan,'acceptPreparation',reviewer,{requestId:'P6-A2',reason:'领料、报工任务与设备预约已核对'});
  assert.deepEqual(r.docs[plan].workshopDecisions.map(x=>[x.release,x.status]),[[1,'已退回'],[2,'已承接']]);
  assert.equal(r.docs[plan].execution,'车间已接收，生产待执行');
  assert.throws(()=>cmd(r,plan,'returnPreparation',reviewer,{requestId:'P6-R2',reason:'现场再次不符'}),/已由车间接收/);
});
