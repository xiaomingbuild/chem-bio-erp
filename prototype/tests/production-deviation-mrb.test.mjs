import {withProductionRouteEvidence} from './helpers/production-route-fixture.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {command,invariants,save,seed,users} from '../src/erp-store.mjs';
import {withInspectionEvidence} from './helpers/inspection-fixture.mjs';
import {withMrpGateReady} from './helpers/mrp-fixture.mjs';
import {withExecutionOutput} from './helpers/business-acceptance-fixture.mjs';

const modules=JSON.parse(fs.readFileSync(new URL('../src/modules.json',import.meta.url)));
const [maker,reviewer,executor,poster]=users;
const cmd=(state,id,type,user=executor,values={})=>command(state,modules,id,type,user,values);
const child=(state,parent,code)=>Object.values(state.docs).find(document=>document.source===parent&&document.code===code)?.id;
function approve(state,id){state=withProductionRouteEvidence(state,modules,id);state=withMrpGateReady(state,modules,id);state=withExecutionOutput(state,modules,id); // 调用方式调整 (WP-FIX UI-04)
  let next=cmd(state,id,'submit',maker);
  while(next.docs[id].status==='待审核'){
    const plan=next.docs[id].approvalPlan;
    next=cmd(next,id,'approve',users.find(user=>user.id===plan.steps[plan.index]));
  }
  return next;
}
function prepareDeviation(){
  let state=seed(modules),plan='PLAN-202609-0001';
  state=approve(state,plan);state=cmd(state,plan,'execute',executor);
  const issue=child(state,plan,'ISS'),execution=child(state,plan,'EXEC');
  state=approve(state,issue);state=cmd(state,issue,'execute',executor);
  state=cmd(state,issue,'confirmIssueReceipt',maker,{requestId:'DEV-ISS-RECEIPT',reason:'仓库实发批次、数量及交接凭证已核对'});
  state=approve(state,execution);
  state=save(state,modules,execution,{fields:{实际用罐开始时间:'2026-10-01T08:00',实际用罐结束时间:'2026-10-01T20:00'}},executor);
  state=cmd(state,execution,'submitWeighing',executor,{requestId:'DEV-WEIGH',reason:'称量数量、批次和批记录已核对'});
  state=cmd(state,execution,'reviewWeighing',reviewer,{requestId:'DEV-WEIGH-REVIEW',reason:'称量事实独立复核一致',reviewedAt:'2026-10-01T08:05'});
  state=cmd(state,execution,'submitProcess',executor,{requestId:'DEV-PROCESS',reason:'投入产出、操作人和批记录已核对'});
  return {state,plan,execution};
}

test('process deviation preserves actual facts and creates one source-locked MRB after isolated reporting',()=>{
  let {state,execution}=prepareDeviation();
  const review={requestId:'DEV-PROCESS-REVIEW',reason:'发酵温度短时超限，影响本次整批产出',qualityEvidence:'已停止转序、标识在制品并隔离本次产出',reviewedAt:'2026-10-01T20:05'};
  assert.throws(()=>cmd(state,execution,'reviewProcessDeviation',reviewer,{...review,qualityEvidence:''}),/遏制/);
  state=cmd(state,execution,'reviewProcessDeviation',reviewer,review);
  assert.equal(state.docs[execution].processReview.status,'偏差已登记');
  const frozenBasis=structuredClone(state.docs[execution].processReview.basis);
  const revision=state.revision,replay=cmd(state,execution,'reviewProcessDeviation',reviewer,review);
  assert.equal(replay.revision,revision);
  assert.throws(()=>cmd(state,execution,'reviewProcessDeviation',reviewer,{...review,qualityEvidence:'改写后的遏制说明'}),/对应不同处理内容/);

  state=cmd(state,execution,'execute',executor);
  const finish=state.docs[execution].processDeviation.output,mrb=state.docs[execution].processDeviation.mrb;
  assert.equal(Object.values(state.docs).filter(document=>document.productionDeviation===execution).length,1);
  assert.equal(state.docs[mrb].source,execution);
  assert.equal(state.docs[mrb].sourceOutput,finish);
  assert.deepEqual(state.docs[mrb].sourceSnapshot.processReview.basis,frozenBasis);
  assert.deepEqual(state.docs[mrb].sourceSnapshot.actualInputs,state.docs[execution].lines);
  assert.equal(state.docs[mrb].fields['批次'],state.docs[finish].lines[0].batch);
  assert.throws(()=>cmd(state,mrb,'submit',maker),/待检产出尚未完成交接/);
  invariants(state);
});

test('production deviation output stays blocked from release until its full-batch MRB is independently closed',()=>{
  let {state,execution}=prepareDeviation();
  state=cmd(state,execution,'reviewProcessDeviation',reviewer,{requestId:'DEV-BLOCK-REVIEW',reason:'过程压力偏离批准范围',qualityEvidence:'已隔离本批在制与后续产出，保留现场记录',reviewedAt:'2026-10-01T20:05'});
  state=cmd(state,execution,'execute',executor);
  const finish=state.docs[execution].processDeviation.output,mrb=state.docs[execution].processDeviation.mrb;
  state=approve(state,finish);state=cmd(state,finish,'execute',executor);
  const batch=state.docs[mrb].fields['批次'];
  assert.equal(state.batches.find(row=>row.id===batch).productionDeviation.mrb,mrb);
  const quality=child(state,finish,'QC');state=withInspectionEvidence(state,modules,quality);state=approve(state,quality);state=cmd(state,quality,'execute',executor);
  const release=child(state,quality,'REL');state=withInspectionEvidence(state,modules,release);
  assert.throws(()=>cmd(state,release,'submit',maker),/生产偏差质量处置尚未独立关闭/);
  assert.throws(()=>save(state,modules,mrb,{fields:{处置数量:1}},maker),/整批隔离处置/);
  assert.throws(()=>save(state,modules,mrb,{fields:{批次:'RM20260901'}},maker),/来源产出锁定/);
  const unsafeConcession=save(state,modules,mrb,{fields:{处置方式:'让步',限定客户:'华北食品配料有限公司'}},maker);
  assert.throws(()=>cmd(unsafeConcession,mrb,'submit',maker),/未完成安全评估/);

  state=save(state,modules,mrb,{fields:{处置方式:'报废'}},maker);
  state=cmd(state,mrb,'submit',maker);state=cmd(state,mrb,'approve',reviewer);state=cmd(state,mrb,'approve',poster);
  assert.equal(state.docs[mrb].status,'已批准');
  state=cmd(state,mrb,'execute',executor);
  state=cmd(state,mrb,'closeDisposition',reviewer,{requestId:'DEV-MRB-CLOSE',reason:'整批报废范围及关闭条件已核对',qualityEvidence:'偏差产出整批报废并保持来源一致',financialEvidence:'报废价值与损失凭证已核对',environmentEvidence:'环保转运及接收记录已核对'});
  assert.equal(state.docs[mrb].status,'已完成');
  assert.equal(state.docs[execution].processDeviation.status,'已关闭');
  assert.equal(state.batches.find(row=>row.id===batch).qty,0);
  invariants(state);
});
