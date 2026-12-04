import {withAllocationOriginal} from './helpers/business-acceptance-fixture.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {demoSeed} from '../src/demo-state.mjs';
import {create,save,command,users,createInitialState} from '../src/erp-store.mjs';
import {calculateCost,costAction,trialCost,costObjectStatus} from '../src/domain/production.mjs';
import {countScopeCandidates} from '../src/domain/count-scope.mjs';
import {countDocumentView} from '../src/domain/count-read-model.mjs';
import {requireProductionCountSource,productionPhysicalSource,productionCountEvidence} from '../src/domain/production-count.mjs';
const modules=JSON.parse(readFileSync(new URL('../src/modules.json',import.meta.url))),[maker,reviewer,executor]=users;
const setup=()=>{const s=demoSeed(modules),count=Object.values(s.docs).find(d=>d.productionHandoff?.stage==='已接收'),wip=s.docs[count.productionHandoff.receipt.wip];return {s,count:count.id,wip:wip.id,order:wip.fields.工单};};
function addExpense(s,order,amount){let x=create(s,modules,'ALLOC',maker,'2026-09-30');s=save(x.s,modules,x.id,{fields:{业务日期:'2026-09-30',期间:'2026-09',成本对象:order,费用来源类型:'批准预估',来源事件:'SIM-G18明确追加费用来源',费用池:amount},lines:[{id:'L1',object:order,driver:1,amount}]},maker);s=withAllocationOriginal(s,x.id);for(const [type,user] of [['submit',maker],['approve',reviewer],['execute',executor]])s=command(s,modules,x.id,type,user);return s;}
function revise(s,id,requestId='G18-REVISION'){return command(s,modules,id,'reviseProductionCost',maker,{date:'2026-09-30',reason:'SIM独立费用调整须建立新批准版本',requestId},s.docs[id].version);}
test('G18 real demo commands receive explicit zero WIP and preserve 15kg line-side value',()=>{
 const {s,count,wip,order}=setup(),d=s.docs[wip],c=s.docs[count],r=s.costRuns.find(r=>r.source===wip);
 assert.equal(c.status,'已完成');assert.equal(c.productionHandoff.stage,'已接收');assert.equal(c.countBlind.counter,executor.id);assert.equal(c.countBlind.review.by,reviewer.id);assert.equal(c.productionHandoff.receipt.by,maker.id);
 assert.equal(r.result.used,80);assert.equal(r.result.completed,60);assert.equal(r.result.wip,0);assert.equal(r.result.finished,230000);assert.equal(r.result.inProcess,0);assert.equal(r.result.lineValue,30000);assert.equal(r.result.total,260000);
 assert.equal(d.source,s.docs[d.source].id);assert.equal(requireProductionCountSource(s,d).order,order);assert.deepEqual(c.snapshot.productionCountEvidence,productionCountEvidence(c));
 assert.equal(countScopeCandidates(s,d.org,c.date).some(o=>o.id==='wip:'+order),false);assert.equal(countScopeCandidates(s,d.org,c.date,{includeZeroProduction:true}).find(o=>o.id==='wip:'+order).qty,0);
});
test('G18 cost pools allocate exact separate component equivalents and preserve cents',()=>{
 const r=calculateCost({material:160000,expense:40000,completed:60,wip:20,lineValue:30000,materialEquivalent:15,processingEquivalent:10,components:[{id:'A',actual:10,materialCompletion:1,processingCompletion:.25},{id:'B',actual:10,materialCompletion:.5,processingCompletion:.75}]});
 assert.deepEqual([r.materialFinished,r.materialWip,r.processingFinished,r.processingWip,r.total],[128000,32000,34286,5714,230000]);assert.deepEqual(r.componentValues.map(c=>[c.materialAmount,c.processingAmount]),[[21333,1429],[10667,4285]]);
 assert.throws(()=>calculateCost({material:1,expense:0,completed:0,wip:0,materialCompletion:1,processingCompletion:0,lineValue:0}),/没有有效约当/);
});
test('G18 historical WIP cannot acquire new cost facts through marker omission',()=>{
 const s=createInitialState(modules),d=Object.values(s.docs).find(d=>d.code==='WIP'),before=structuredClone(s);
 assert.throws(()=>trialCost(s,d),/历史成本单/);assert.deepEqual(s,before);
});
test('G18 value-only change preserves physical count but requires a new cost document and same-version approval',()=>{
 let {s,count,wip,order}=setup();const old=structuredClone(s.docs[wip]),physical=productionPhysicalSource(s,order,'2026-09-30').fingerprint,receipt=structuredClone(s.docs[count]);
 s=addExpense(s,order,70);assert.equal(productionPhysicalSource(s,order,'2026-09-30').fingerprint,physical);assert.equal(costObjectStatus(s,'2026-09').find(x=>x.id===order).ready,false);
 assert.throws(()=>costAction(s,'trial',{document:wip},maker),/已完成成本单/);
 s=revise(s,wip);const next=Object.values(s.docs).find(d=>d.previousCostDocument===wip);assert.ok(next);assert.equal(next.approval,'未提交');assert.equal(next.snapshot,undefined);assert.deepEqual(next.productionCountSource,old.productionCountSource);assert.deepEqual(s.docs[count],receipt);
 assert.deepEqual(s.docs[wip].calculation,old.calculation);assert.deepEqual(s.docs[wip].snapshot,old.snapshot);
 const replay=revise(s,wip);assert.deepEqual(replay,s);assert.throws(()=>revise(s,wip,'G18-COMPETING'),/已有有效成本修订/);
 s=costAction(s,'trial',{document:next.id},maker);const run=s.costRuns.filter(r=>r.source===next.id).at(-1);assert.equal(run.result.finished,237000);assert.equal(run.result.inProcess,0);
 s=costAction(s,'review',{document:next.id,run:run.id,reason:'SIM核对新增70元及原实盘无数量变更'},reviewer);assert.throws(()=>costAction(s,'confirm',{document:next.id,run:run.id},executor),/已批准计算单/);
 for(const [type,user] of [['submit',maker],['approve',reviewer],['execute',executor]])s=command(s,modules,next.id,type,user);
 assert.equal(s.docs[next.id].status,'已完成');assert.equal(s.costRuns.find(r=>r.id===run.id).status,'已确认');assert.deepEqual(s.docs[wip].calculation,old.calculation);assert.equal(s.costRuns.filter(r=>r.status==='已确认').length,2);
});
test('G18 physical changes, altered receipt, source marker and submitted components fail closed',()=>{
 const {s,wip,count,order}=setup();for(const [mutate,expectedError] of [[x=>x.workOrders[order].materialLots[0].qty++,/盘点截止内实物来源已变化，须更正原业务并重新实盘/],[x=>delete x.docs[wip].productionCostContractVersion,/历史成本单须从生产实盘接收新版本，不能在原历史单补造来源/],[x=>x.docs[wip].costRevision.revisionOrdinal++,/成本版本身份或创建审计已变化/],[x=>x.docs[count].countBlind.entries[0].components[0].materialBasis+=' forged',/实盘或计量证据已偏离复核版本/],[x=>x.docs[wip].productionCountSource.receipt='forged',/成本实盘来源缺少明确绑定审计/]]){
  const x=structuredClone(s);mutate(x);const before=structuredClone(x);assert.throws(()=>requireProductionCountSource(x,x.docs[wip]),expectedError);assert.deepEqual(x,before);
 }
});
test('G18 accepted count request replay is unique and conflicting replay has no writes',()=>{
 const {s,count}=setup(),d=s.docs[count],key=count+'-receiveProductionCount',values={requestId:key,reason:'SIM-月末现场盘点记录，数量由演练事实明确指定',targetWip:d.productionHandoff.receipt.wip,targetExpectedVersion:s.events.find(e=>e.document===d.productionHandoff.receipt.wip&&e.productionCostContract===1).costRevision.creationVersion+1};
 // Read the exact recorded real request, retaining its original target revision.
 const record=JSON.parse(d.productionCountRequests[key].fingerprint);const replay=command(s,modules,count,'receiveProductionCount',maker,record.values,0);assert.deepEqual(replay,s);
 assert.throws(()=>command(s,modules,count,'receiveProductionCount',maker,{...record.values,reason:'changed'},d.version),/同一生产成本请求/);
});
test('G18 blind projection exposes only safe route and component identities',()=>{
 const {s,count}=setup(),d=s.docs[count];d.countBlind.objects[0].materialLots[0].cost=999;d.countBlind.objects[0].materialLots[0].qty=123;d.countBlind.entries[0].components[0].book=15;d.countBlind.entries[0].components[0].materialAmount=999;
 const projected=countDocumentView(s,d,executor),serialized=JSON.stringify(projected);for(const forbidden of ['physicalFingerprint','productionBasis','productionCountSource','materialAmount','book','cost','sourceVersion'])assert.equal(serialized.includes('"'+forbidden+'"'),false,forbidden);
 assert.ok(projected.countBlind.objects[0].processes.length);assert.ok(projected.countBlind.entries[0].components[0].attachments.length);
});
