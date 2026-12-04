import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {seed,users} from '../src/erp-store.mjs';
import {configurationCommand,configurationImpact,initializeDomain,validateConfiguration} from '../src/domain/configuration.mjs';
import {configurationFingerprint} from '../src/domain/configuration-rules.mjs';
import {validateRecoveryRequest} from '../src/domain/material-recovery.mjs';
import {requireRecoveryPolicyForBatch} from '../src/domain/recovery-policy.mjs';
import {jointPlan} from '../src/domain/cost-adjustments.mjs';

const modules=JSON.parse(fs.readFileSync(new URL('../src/modules.json',import.meta.url)));
let sequence=0;
const action=(s,id,op,user=users[4],extra={})=>configurationCommand(s,op,{id,editRevision:s.configuration.find(row=>row.id===id)?.editRevision,requestId:`C4-${++sequence}`,...extra},user);
function publishRevision(s,type){
  const old=s.configuration.find(row=>row.type===type),made=configurationCommand(s,'draft',{id:old.id,org:old.org,effective:'2026-10-01',requestId:`C4-${++sequence}`},users[0]);s=made.s;
  for(const [op,user] of [['simulate',users[0]],['submit',users[0]],['approve',users[1]],['publish',users[4]]])s=action(s,made.id,op,user).s;
  return {s,id:made.id,old:old.id};
}
function recoveryDocument(s,patch={}){
  const source=Object.values(s.docs).find(d=>d.code==='EXEC');Object.assign(source,{status:'已完成',org:s.organization,date:'2026-09-24'});source.fields['生产路线']='发酵制造';
  return {id:'RECOV-C4',code:'RECOV',org:s.organization,date:'2026-09-25',fields:{来源单:source.id,来源工序:'发酵',回收物料:'葡萄糖',浓度类型:'质量分数',目标路线:'发酵制造',溶液质量:40,质量分数:.6,允许比例:.5,...patch},lines:[]};
}
function jointFixture(){
  const s=seed(modules),order='PLAN-C4';
  s.docs[order]={id:order,code:'PLAN',org:s.organization,date:'2026-09-20',status:'已完成',fields:{产品:'生物多糖A','生产路线':'发酵制造'},lines:[]};
  s.workOrders[order]={route:'发酵制造'};
  for(const row of [{id:'C4-XG',item:'生物多糖A',qty:60},{id:'C4-GG',item:'生物多糖B',qty:40}])s.batches.push({...row,cost:0,freeze:0,quality:'已放行',location:'成品库 C-02',org:s.organization});
  s.costRuns.push({id:'C4-RUN',source:'WIP-C4',org:s.organization,order,period:'2026-09',status:'已确认',result:{finished:100000,outputs:[{batch:'C4-XG',qty:60},{batch:'C4-GG',qty:40}]},allocations:[{batch:'C4-XG',amount:60000},{batch:'C4-GG',amount:40000}]});
  const d={id:'JOINT-C4',code:'JOINT',org:s.organization,date:'2026-09-25',fields:{工单:order,联合成本:1000,回收价值:100,分配方法:'相对售价'},lines:[{id:'L1',batch:'C4-XG',item:'生物多糖A',qty:60,price:30,classification:'联产品',recovery:0},{id:'L2',batch:'C4-GG',item:'生物多糖B',qty:40,price:10,classification:'副产品',recovery:100}]};
  return {s,d};
}

test('CFG09/10 configuration revisions complete draft-simulate-submit-approve-publish and expose bounded impact',()=>{
  let s=seed(modules);const recovery=publishRevision(s,'recoveryPolicy');s=recovery.s;const output=publishRevision(s,'outputClassification');s=output.s;
  assert.equal(s.configuration.find(row=>row.id===recovery.id).status,'有效');
  assert.equal(s.configuration.find(row=>row.id===output.id).status,'有效');
  const recoveryImpact=configurationImpact(s,s.configuration.find(row=>row.id===recovery.id));
  const outputImpact=configurationImpact(s,s.configuration.find(row=>row.id===output.id));
  assert.ok(recoveryImpact.open.every(id=>['RECOV','ISS','EXEC'].includes(s.docs[id]?.code)));
  assert.ok(outputImpact.open.every(id=>['FIN','JOINT'].includes(s.docs[id]?.code)));
});

test('CFG09 freezes the supported same-route quantity policy and blocks missing, tampered, over-limit and unsupported modes',()=>{
  const s=seed(modules),d=recoveryDocument(s),basis=validateRecoveryRequest(s,d);
  assert.equal(basis.policy.content.valueMode,'数量控制（不计价）');assert.equal(basis.policy.content.denominator,'溶液质量');
  assert.throws(()=>validateRecoveryRequest(s,recoveryDocument(s,{允许比例:.6})),/策略上限/);
  assert.throws(()=>validateRecoveryRequest(s,recoveryDocument(s,{浓度类型:'体积分数'})),/体积分数不能直接折纯/);
  assert.throws(()=>validateRecoveryRequest(s,recoveryDocument(s,{目标路线:'复配加工'})),/跨线利用/);
  const missing=structuredClone(s);missing.configuration=missing.configuration.filter(row=>row.type!=='recoveryPolicy');assert.throws(()=>validateRecoveryRequest(missing,recoveryDocument(missing)),/缺少配置/);
  const tampered=structuredClone(s),rule=tampered.configuration.find(row=>row.type==='recoveryPolicy');rule.content.maxRatio=.8;assert.throws(()=>validateRecoveryRequest(tampered,recoveryDocument(tampered)),/批准已失效/);
  const unsupported=structuredClone(s),blocked=unsupported.configuration.find(row=>row.type==='recoveryPolicy');blocked.content.supported=false;blocked.approvedFingerprint=configurationFingerprint(blocked);blocked.publishedFingerprint=blocked.approvedFingerprint;assert.throws(()=>validateRecoveryRequest(unsupported,recoveryDocument(unsupported)),/尚未获得企业规则确认/);
});

test('CFG09 approved recovery batches retain their exact policy and a forced stop blocks later reuse',()=>{
  const s=seed(modules),basis=validateRecoveryRequest(s,recoveryDocument(s)),batch={id:'REC-C4',recovery:{policy:basis.policy}};
  assert.equal(requireRecoveryPolicyForBatch(s,batch,'2026-09-26').id,basis.policy.id);
  const forged=structuredClone(batch);forged.recovery.policy.content.maxRatio=.9;assert.throws(()=>requireRecoveryPolicyForBatch(s,forged,'2026-09-26'),/快照已变化/);
  const rebound=structuredClone(batch);rebound.recovery.policy.context.org='其他组织';assert.throws(()=>requireRecoveryPolicyForBatch(s,rebound,'2026-09-26'),/上下文已变化/);
  const revised=publishRevision(s,'recoveryPolicy').s;assert.equal(validateRecoveryRequest(revised,recoveryDocument(revised)).policy.id,basis.policy.id,'后续正常版本不改写原业务日期的策略来源');
  const next=structuredClone(s),rule=next.configuration.find(row=>row.id===basis.policy.id);rule.retiredAt='2026-09-26';
  assert.throws(()=>requireRecoveryPolicyForBatch(next,batch,'2026-09-26'),/强制停用/);
});

test('CFG10 requires explicit output identity classification and approved matching costing policy without name inference',()=>{
  const {s,d}=jointFixture(),plan=jointPlan(s,d);
  assert.equal(plan.lines.reduce((sum,row)=>sum+row.amount,0),plan.total);assert.equal(plan.policy.classification.content.requiredConfirmations.includes('工艺'),true);assert.equal(plan.policy.classification.content.requiredConfirmations.includes('财务'),true);
  const missing=structuredClone(s);missing.configuration=missing.configuration.filter(row=>row.type!=='outputClassification');assert.throws(()=>jointPlan(missing,d),/缺少配置/);
  const wrong=structuredClone(d);wrong.lines[1].classification='联产品';assert.throws(()=>jointPlan(s,wrong),/分类与批准策略不一致/);
  const mismatch=structuredClone(s),costing=mismatch.configuration.find(row=>row.type==='costing'&&row.key==='joint-default');costing.content.joint='按数量';costing.approvedFingerprint=configurationFingerprint(costing);costing.publishedFingerprint=costing.approvedFingerprint;assert.throws(()=>jointPlan(mismatch,d),/分配方法不一致/);
  const revised=publishRevision(s,'outputClassification').s;assert.equal(jointPlan(revised,d,plan.policy).policy.classification.id,plan.policy.classification.id,'已送审联产单继续使用冻结版本');
  const forged=structuredClone(plan.policy);forged.classification.content.outputs[1].classification='联产品';assert.throws(()=>jointPlan(s,d,forged),/快照已变化/);
  const stopped=structuredClone(s),classification=stopped.configuration.find(row=>row.id===plan.policy.classification.id);classification.retiredAt='2026-09-26';assert.throws(()=>jointPlan(stopped,d,plan.policy,'2026-09-26'),/强制停用/);
  const named=structuredClone(d);named.lines[1].item='有机肥料';s.batches.find(row=>row.id==='C4-GG').item='有机肥料';s.costRuns.at(-1).result.outputs[1].item='有机肥料';assert.throws(()=>jointPlan(s,named),/分类与批准策略不一致/,'名称包含肥料不能推断为副产品');
});

test('CFG09/10 configuration validators reject incomplete governance records',()=>{
  const s=seed(modules),recovery=structuredClone(s.configuration.find(row=>row.type==='recoveryPolicy')),output=structuredClone(s.configuration.find(row=>row.type==='outputClassification'));
  recovery.content.denominator='';assert.throws(()=>validateConfiguration(s,recovery),/分母和单位/);
  output.content.requiredConfirmations=['工艺'];assert.throws(()=>validateConfiguration(s,output),/工艺与财务确认/);
});

test('CFG09/10 old saved states stay blocked until policies complete a real lifecycle',()=>{
  const old=seed(modules);old.configuration=old.configuration.filter(row=>!['recoveryPolicy','outputClassification'].includes(row.type)&&!(row.type==='costing'&&row.key==='joint-default'));old.domainVersion=3;initializeDomain(old);
  assert.equal(old.configuration.some(row=>['recoveryPolicy','outputClassification'].includes(row.type)),false);
  assert.throws(()=>validateRecoveryRequest(old,recoveryDocument(old)),/缺少配置/);
});
