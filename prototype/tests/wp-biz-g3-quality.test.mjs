import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {seed,create,save,command,users} from '../src/erp-store.mjs';
import {configurationCommand} from '../src/domain/configuration.mjs';
import {inspectionPlanPreview} from '../src/domain/inspection-plan.mjs';

const modules=JSON.parse(fs.readFileSync(new URL('../src/modules.json',import.meta.url)));
const file=(id='G3-FILE')=>({id,name:'G3-取样方案依据.txt',version:1,size:3,data:'data:text/plain;base64,U0lN'});
function publishInspection(s,{item='葡萄糖',standard='G3-S1',method='G3-M1'}={}){
  const payload={type:'inspection',key:`${item}:${standard}:${method}`,name:`${item} G3受控检验标准`,org:s.organization,effective:'2026-10-01',evidence:'G3演练受控标准批准依据',sourceKind:'演示资料',sourceConfirmed:false,scope:{},attachments:[file('G3-STANDARD')],content:{item,standard,methodVersion:method,tests:[{item:'含量',method:'受控滴定法',unit:'%',low:95,high:100}]}};
  let result=configurationCommand(s,'draft',{...payload,requestId:'G3-CFG-DRAFT'},users[4]);s=result.s;const id=result.id;
  for(const [action,user,extra] of [['simulate',users[4],{}],['submit',users[4],{}],['approve',users[1],{}],['publish',users[4],{}]]){const rule=s.configuration.find(row=>row.id===id);result=configurationCommand(s,action,{id,version:rule.version,editRevision:rule.editRevision,requestId:`G3-CFG-${action.toUpperCase()}`,...extra},user);s=result.s;}
  assert.equal(s.configuration.find(row=>row.id===id).status,'有效');return {s,id,standard,method};
}
function draftInspection(){
  let s=seed(modules);s.accessDate='2026-10-16';const published=publishInspection(s);s=published.s;
  const batch=s.batches.find(row=>row.id==='RM20260901');assert.equal(batch.qty,500);const made=create(s,modules,'QC',users[0],'2026-10-01');s=made.s;
  s=save(s,modules,made.id,{fields:{业务日期:'2026-10-01',检验类型:'原料',批次:batch.id,标准版本:published.standard,方法版本:published.method}},users[0]);
  return {s,id:made.id,batchId:batch.id,qty:batch.qty,cost:batch.cost};
}
function plan(s,id){
  let d=s.docs[id],values={requestId:'G3-PLAN-REQUEST',expectedVersion:d.version,at:'2026-10-01T08:00',basis:'G3按本批受控标准取样',confirmer:'u2',attachments:[file()],preview:inspectionPlanPreview(s,id,users[0])};s=command(s,modules,id,'requestInspectionPlan',users[0],values,d.version);
  d=s.docs[id];s=command(s,modules,id,'confirmInspectionPlan',users[1],{requestId:'G3-PLAN-CONFIRM',expectedVersion:d.version,at:'2026-10-01T08:30',reason:'G3独立核对批次、方法和检验项目'},d.version);return s;
}
function handoff(s,id,{qty=10}={}){
  let d=s.docs[id];s=command(s,modules,id,'handoffInspectionSample',users[0],{requestId:'G3-HANDOFF',expectedVersion:d.version,sampleId:'G3-SAMPLE-001',sampledQty:qty,handedQty:qty,unit:'g',sampledAt:'2026-10-01T09:00',handedAt:'2026-10-01T09:10',receiver:'u3',evidence:'G3样品封签与交出记录'},d.version);return s;
}
function receive(s,id,qty,requestId){const d=s.docs[id],handoff=d.sampleHandoffs[0];return command(s,modules,id,'receiveInspectionSample',users[2],{requestId,expectedVersion:d.version,handoffId:handoff.id,qty,unit:'g',receivedAt:'2026-10-01T09:20',evidence:`G3实际接收 ${qty}g 并核对封签`},d.version);}
function results(s,id,result=98){const d=s.docs[id],handoff=d.sampleHandoffs[0],batch=s.batches.find(row=>row.id===d.fields['批次']);return save(s,modules,id,{fields:{样品编号:handoff.sampleId,检验结果来源:'LIMS结果引用（原型记录）',LIMS检验单号:`G3-LIMS-${id}`,取样人:handoff.handedByName,取样时间:handoff.sampledAt,检验人:'李涛',检验完成时间:'2026-10-01T13:00',报告附件:`G3-${id}-REPORT.pdf`,报告版本:Number(batch?.reportVersion||0)+1,原始证据:'G3原始检验记录'},lines:d.lines.map(line=>({...line,result}))},users[0],d.version);}
function finishInspection(s,id){s=command(s,modules,id,'submit',users[0],{},s.docs[id].version);while(s.docs[id].status==='待审核'){const p=s.docs[id].approvalPlan;s=command(s,modules,id,'approve',users.find(row=>row.id===p.steps[p.index]),{},s.docs[id].version);}return command(s,modules,id,'execute',users[2],{},s.docs[id].version);}
function finishRelease(s,qcId){const rel=Object.values(s.docs).find(row=>row.code==='REL'&&row.source===qcId);assert.ok(rel);s=save(s,modules,rel.id,{fields:{批记录:'G3批记录复核',偏差结案:'G3无未结偏差'},lines:rel.lines.map(line=>({...line,evidence:'G3逐项放行检查',pass:true}))},users[0]);s=command(s,modules,rel.id,'submit',users[0],{},s.docs[rel.id].version);while(s.docs[rel.id].status==='待审核'){const p=s.docs[rel.id].approvalPlan;s=command(s,modules,rel.id,'approve',users.find(row=>row.id===p.steps[p.index]),{},s.docs[rel.id].version);}s=command(s,modules,rel.id,'execute',users[2],{},s.docs[rel.id].version);return {s,relId:rel.id};}

test('G3 actual five-stage inspection configuration publishes with precise impact tracking',()=>{
  const base=seed(modules);base.accessDate='2026-10-16';const {s,id}=publishInspection(base),rule=s.configuration.find(row=>row.id===id);
  assert.equal(rule.contractVersion,1);assert.equal(rule.history.map(row=>row.action).join(','),'draft,simulate,submit,approve,publish');assert.ok(rule.approvedFingerprint);assert.equal(rule.approvedFingerprint,rule.publishedFingerprint);assert.deepEqual(Object.keys(rule.publishedImpact).sort(),['approved','balances','draft','historical','partial']);
});

test('GAP08 plan request and independent confirmation contain no result and do not release stock',()=>{
  const start=draftInspection(),before=structuredClone(start.s.batches.find(row=>row.id===start.batchId));const s=plan(start.s,start.id),d=s.docs[start.id];assert.equal(d.status,'草稿');assert.equal(d.inspectionPlan.stage,'已确认');assert.equal(d.lines[0].result,null);assert.deepEqual(s.batches.find(row=>row.id===start.batchId),before);assert.equal(Object.values(s.docs).filter(row=>row.code==='REL'&&row.source===start.id).length,0);
});

test('GAP08 invalid or absent confirmed plan cannot submit results',()=>{
  const start=draftInspection();assert.throws(()=>command(start.s,modules,start.id,'submit',users[0],{},start.s.docs[start.id].version),/确认取样方案/);
  let s=plan(start.s,start.id);s.configuration.find(row=>row.id===s.docs[start.id].inspectionPlan.request.preview.source.id).retiredAt='2026-10-16';assert.throws(()=>command(s,modules,start.id,'handoffInspectionSample',users[0],{requestId:'BAD',expectedVersion:s.docs[start.id].version},s.docs[start.id].version),/停用|失效/);
});

test('GAP09 100kg/500kg batch and explicit 10g sample remain separate through partial receipt',()=>{
  const start=draftInspection(),original=structuredClone(start.s.batches.find(row=>row.id===start.batchId));let s=handoff(plan(start.s,start.id),start.id);s=receive(s,start.id,4,'G3-RECEIVE-1');assert.equal(s.docs[start.id].sampleHandoffs[0].balance,6);assert.throws(()=>results(s,start.id)&&command(s,modules,start.id,'submit',users[0],{},s.docs[start.id].version),/未清交接余额/);s=receive(s,start.id,6,'G3-RECEIVE-2');const row=s.docs[start.id].sampleHandoffs[0];assert.equal(row.receivedQty,10);assert.equal(row.balance,0);assert.equal(row.status,'已接收');assert.deepEqual(s.batches.find(batch=>batch.id===start.batchId),original);
  const tampered=structuredClone(s),changed=tampered.docs[start.id].sampleHandoffs[0];changed.sampledQty=20;changed.handedQty=20;changed.receivedQty=20;changed.receipts[0].qty=8;changed.receipts[1].qty=12;changed.balance=0;const withResults=results(tampered,start.id);assert.throws(()=>command(withResults,modules,start.id,'submit',users[0],{},withResults.docs[start.id].version),/偏离原登记事实/);
});

test('GAP09 over-receipt, wrong unit, self receipt and replay conflict reject atomically',()=>{
  const start=draftInspection();let s=handoff(plan(start.s,start.id),start.id),before=structuredClone(s);assert.throws(()=>receive(s,start.id,11,'OVER'),/不超过交接余额/);assert.deepEqual(s,before);
  let d=s.docs[start.id];assert.throws(()=>command(s,modules,start.id,'receiveInspectionSample',users[2],{requestId:'UNIT',expectedVersion:d.version,handoffId:d.sampleHandoffs[0].id,qty:1,unit:'kg',receivedAt:'2026-10-01T09:20',evidence:'错误单位'},d.version),/单位一致/);assert.deepEqual(s,before);
  s=receive(s,start.id,10,'REPLAY');assert.deepEqual(command(s,modules,start.id,'receiveInspectionSample',users[2],{requestId:'REPLAY',expectedVersion:before.docs[start.id].version,handoffId:before.docs[start.id].sampleHandoffs[0].id,qty:10,unit:'g',receivedAt:'2026-10-01T09:20',evidence:'G3实际接收 10g 并核对封签'},before.docs[start.id].version),s);assert.throws(()=>command(s,modules,start.id,'receiveInspectionSample',users[2],{requestId:'REPLAY',expectedVersion:before.docs[start.id].version,handoffId:before.docs[start.id].sampleHandoffs[0].id,qty:9,unit:'g',receivedAt:'2026-10-01T09:20',evidence:'G3实际接收 10g 并核对封签'},before.docs[start.id].version),/同一办理请求/);
});

test('GAP08/09 confirmed plan, received sample and actual results complete one QC without altering batch quantity',()=>{
  const start=draftInspection();let s=receive(handoff(plan(start.s,start.id),start.id),start.id,10,'G3-RECEIVE');s=results(s,start.id);s=finishInspection(s,start.id);const d=s.docs[start.id];assert.equal(d.status,'已完成');assert.equal(d.inspectionResult.sample.number,'G3-SAMPLE-001');assert.equal(s.batches.find(row=>row.id===start.batchId).qty,start.qty);assert.equal(s.batches.find(row=>row.id===start.batchId).cost,start.cost);assert.ok(Object.values(s.docs).some(row=>row.code==='REL'&&row.source===start.id));
});

test('GAP08/09 submitted plan and handoff snapshot cannot be changed before approval or execution',()=>{
  const start=draftInspection();let s=receive(handoff(plan(start.s,start.id),start.id),start.id,10,'G3-RECEIVE');s=results(s,start.id);s=command(s,modules,start.id,'submit',users[0],{},s.docs[start.id].version);const bad=structuredClone(s);bad.docs[start.id].sampleHandoffs[0].receivedQty=9;assert.throws(()=>command(bad,modules,start.id,'approve',users[1],{},bad.docs[start.id].version),/偏离送审版本/);
});

test('GAP10 released lot issues immutable scoped COA and sales receives the exact version',()=>{
  const start=draftInspection();let s=finishInspection(results(receive(handoff(plan(start.s,start.id),start.id),start.id,10,'G3-RECEIVE'),start.id),start.id);const release=finishRelease(s,start.id);s=release.s;let rel=s.docs[release.relId];s=command(s,modules,rel.id,'issueCoa',users[1],{requestId:'G3-COA-ISSUE-1',expectedVersion:rel.version,issuedAt:'2026-10-01T15:00',reason:'G3按已批准放行与检验报告签发'},rel.version);rel=s.docs[rel.id];const coa=structuredClone(rel.coas[0]),tampered=structuredClone(s);tampered.docs[rel.id].coas[0].scope.purpose='篡改用途';tampered.docs[rel.id].coas[0].inspection.reportVersion=99;assert.throws(()=>command(tampered,modules,rel.id,'receiveCoa',users[0],{requestId:'G3-COA-TAMPER',expectedVersion:rel.version,coaId:coa.id,receivedAt:'2026-10-01T15:30',reason:'尝试接收篡改版本'},rel.version),/偏离受控版本/);s=command(s,modules,rel.id,'receiveCoa',users[0],{requestId:'G3-COA-RECEIVE-1',expectedVersion:rel.version,coaId:coa.id,receivedAt:'2026-10-01T15:30',reason:'G3销售核对客户用途后接收'},rel.version);rel=s.docs[rel.id];assert.equal(rel.coas[0].status,'已接收');assert.equal(rel.coas[0].scope.purpose,rel.releaseScope.purpose);assert.equal(rel.coas[0].scope.customer,rel.releaseScope.customer||'');assert.equal(rel.coas[0].receipt.user,'u1');assert.deepEqual({...rel.coas[0],status:coa.status,receipt:coa.receipt},coa);
});

test('GAP10 un-released issue rejects; later report version never overwrites delivered COA and unfreeze does not widen scope',()=>{
  const start=draftInspection(),dummy=Object.values(start.s.docs).find(row=>row.code==='REL'&&row.status!=='已完成');assert.ok(dummy);assert.throws(()=>command(start.s,modules,dummy.id,'issueCoa',users[1],{requestId:'NO-REL',expectedVersion:dummy.version,issuedAt:'2026-10-01T15:00',reason:'不可签发'},dummy.version),/已完成|已放行/);
  let s=finishInspection(results(receive(handoff(plan(start.s,start.id),start.id),start.id,10,'G3-RECEIVE'),start.id),start.id);const release=finishRelease(s,start.id);s=release.s;let rel=s.docs[release.relId];s=command(s,modules,rel.id,'issueCoa',users[1],{requestId:'G3-COA-OLD',expectedVersion:rel.version,issuedAt:'2026-10-01T15:00',reason:'G3第一版'},rel.version);const old=structuredClone(s.docs[rel.id].coas[0]),qc=s.docs[start.id],batch=s.batches.find(row=>row.id===start.batchId);qc.inspectionResult.reportVersion=2;batch.freeze=0;delete batch.customer;delete batch.purpose;rel=s.docs[rel.id];s=command(s,modules,rel.id,'issueCoa',users[1],{requestId:'G3-COA-NEW',expectedVersion:rel.version,issuedAt:'2026-10-01T16:00',reason:'G3报告修订后显式签发新版本'},rel.version);assert.deepEqual(s.docs[rel.id].coas[0],old);assert.equal(s.docs[rel.id].coas[1].version,2);assert.equal(s.docs[rel.id].coas[1].inspection.reportVersion,2);assert.deepEqual(s.docs[rel.id].coas[1].scope,old.scope);
});
