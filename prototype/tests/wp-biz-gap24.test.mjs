import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {seed,users} from '../src/erp-store.mjs';
import {integrationAction} from '../src/domain/integration.mjs';
import {investigationAction as act,investigationCandidates,investigationReceipt} from '../src/domain/interface-investigation.mjs';
import {configurationCommand} from '../src/domain/configuration.mjs';
const modules=JSON.parse(fs.readFileSync(new URL('../src/modules.json',import.meta.url))),[maker,reviewer,executor,,admin]=users,id='TEST-G24-ORIGINAL',document='PO-202609-0001';let sequence=0;
const event=s=>s.interfaceEvents.find(e=>e.id===id);
function unknown(outcome='未知已接收',state=seed(modules)){let s=integrationAction(state,'enqueue',{document,eventId:id},admin);return integrationAction(s,'send',{id,outcome},admin);}
const payload=(s,values={})=>({id,requestId:'TEST-G24-'+(++sequence),expectedRevision:event(s).investigation?.revision||0,...values});
const run=(s,action,values={},actor=admin)=>act(s,action,payload(s,values),actor);
function assign(s,owner=executor.id){return run(run(s,'draft',{owner,reason:'SIM-原事件具名查证'}),'assign');}
const accept=(s,actor=executor)=>run(s,'accept',{},actor);
const query=(s,actor=executor)=>integrationAction(s,'query',payload(s,{finding:investigationReceipt(s,event(s)).finding,evidence:'SIM-逐项核对原事件回执'}),actor);
function atomic(s,fn,pattern){const before=structuredClone(s);assert.throws(fn,pattern);assert.deepEqual(s,before);}
function permission(s,content){let r=configurationCommand(s,'draft',{type:'permission',key:'u3',name:'SIM-查证权限',content,effective:'2026-09-30',org:s.organization,requestId:'CFG-G24-'+(++sequence)},admin);s=r.s;for(const [action,user]of [['simulate',admin],['submit',admin],['approve',reviewer],['publish',admin]]){const row=s.configuration.find(x=>x.id===r.id);s=configurationCommand(s,action,{id:r.id,org:row.org,editRevision:row.editRevision,requestId:'CFG-G24-'+(++sequence)},user).s;}return s;}
test('GAP24: saved candidate does not assign, accept or change original external facts',()=>{
 let s=unknown();const e=structuredClone(event(s)),objects=structuredClone(s.externalObjects);s=run(s,'draft',{owner:executor.id,reason:''});assert.equal(event(s).investigation.owner,undefined);assert.equal(event(s).status,'结果未知');assert.deepEqual(s.externalObjects,objects);atomic(s,()=>run(s,'assign'),/理由/);atomic(s,()=>accept(s),/具名责任人/);
 s=run(s,'save',{owner:executor.id,reason:'SIM-责任交接'});s=run(s,'assign');assert.equal(event(s).investigation.status,'待接收');assert.equal(event(s).attempts,e.attempts);assert.deepEqual(event(s).payload,e.payload);assert.deepEqual(s.externalObjects,objects);
});
test('GAP24: received original event is checked by named acceptor without duplicate business processing',()=>{
 let s=unknown();const objects=structuredClone(s.externalObjects),receipts=structuredClone(s.externalReceipts);s=assign(s);atomic(s,()=>query(s),/先由具名/);s=accept(s);s=query(s);assert.equal(event(s).status,'已同步');assert.equal(event(s).investigation.status,'已查证');assert.equal(event(s).investigation.checks[0].user,executor.id);assert.deepEqual(s.externalObjects,objects);assert.deepEqual(s.externalReceipts,receipts);assert.equal(event(s).attempts,1);
});
test('GAP24: no original receipt permits retry under same identity, unknown never replays',()=>{
 let s=unknown('未知未接收');atomic(s,()=>integrationAction(s,'send',{id},admin),/先查/);s=query(accept(assign(s)));assert.equal(event(s).status,'发送失败');assert.equal(s.externalObjects.length,0);s=integrationAction(s,'send',{id,outcome:'成功'},admin);assert.equal(event(s).status,'已同步');assert.equal(s.interfaceEvents.length,1);assert.equal(s.externalObjects.length,1);assert.equal(event(s).attempts,2);
});
test('GAP24: transport acknowledgment remains unknown and cannot be used as business success',()=>{
 let s=unknown('未知未接收'),e=event(s);s.externalReceipts.push({id:'SIM-TRANSPORT',event:id,object:e.object,org:e.org,version:e.objectVersion,fingerprint:e.fingerprint,result:'传输成功'});s=accept(assign(s));atomic(s,()=>run(s,'query',{finding:'已找到业务回执',evidence:'只见HTTP ACK'},executor),/不符/);s=query(s);assert.equal(event(s).status,'结果未知');assert.equal(event(s).investigation.status,'已接收');assert.equal(s.externalObjects.length,0);atomic(s,()=>integrationAction(s,'send',{id},admin),/先查/);
});
test('GAP24: wrong, duplicated or illegal business receipts refuse atomically',()=>{
 const start=accept(assign(unknown()));for(const field of ['object','org','version','fingerprint','result']){const s=structuredClone(start);s.externalReceipts[0][field]='BAD';atomic(s,()=>query(s),/不一致|合法/);}const duplicate=structuredClone(start);duplicate.externalReceipts.push({...duplicate.externalReceipts[0],id:'DUP'});atomic(duplicate,()=>query(duplicate),/多份回执/);
});
test('GAP24: actual operator scope, current permissions and named owner gate actions',()=>{
 let s=unknown();atomic(s,()=>run(s,'draft',{owner:maker.id,reason:'无执行权限'}),/真实责任人/);atomic(s,()=>run(s,'draft',{owner:executor.id},maker),/运行维护/);atomic(s,()=>run(s,'draft',{owner:executor.id},{...admin,modules:['PO']}),/功能授权/);
 s=accept(assign(s));atomic(s,()=>query(s,admin),/具名责任人/);s=permission(s,{user:'u3',role:'执行员',scope:s.organization,operations:['查询'],modules:['OPS']});atomic(s,()=>query(s),/不允许/);assert.ok(!investigationCandidates(s,event(s)).some(u=>u.id==='u3'));
});
test('GAP24: warehouse and organization of immutable original event restrict assignment and handling',()=>{
 let base=seed(modules);base.docs[document].fields['库位']='B库 01';let s=unknown('未知未接收',base);atomic(s,()=>run(s,'draft',{owner:executor.id},{...admin,warehouses:['A库']}),/仓库/);atomic(s,()=>run(s,'draft',{owner:executor.id},{...admin,scope:'其他组织'}),/组织/);
});
test('GAP24: saving replacement candidate retains prior acceptor; explicit assignment revokes them',()=>{
 let s=accept(assign(unknown())),task=structuredClone(event(s).investigation);s=run(s,'save',{owner:admin.id,reason:'SIM-移交第二人'});assert.equal(event(s).investigation.owner,executor.id);assert.deepEqual(event(s).investigation.accepted,task.accepted);assert.equal(event(s).investigation.status,'已接收');assert.equal(query(s).interfaceEvents[0].status,'已同步');s=run(s,'assign');assert.equal(event(s).investigation.owner,admin.id);assert.equal(event(s).investigation.accepted,undefined);atomic(s,()=>query(s),/具名责任人/);s=query(accept(s,admin),admin);assert.equal(event(s).investigation.history.filter(r=>r.action==='assign').length,2);assert.equal(event(s).investigation.checks[0].user,admin.id);
});
test('GAP24: revisions, global request identity and same payload retries avoid duplicate facts',()=>{
 let s=unknown();const p=payload(s,{owner:executor.id,reason:'具名交接'});s=act(s,'draft',p,admin);assert.deepEqual(act(s,'draft',p,admin),s);atomic(s,()=>act(s,'draft',{...p,reason:'改写'},admin),/同一请求编号/);atomic(s,()=>act(s,'assign',{...payload(s),expectedRevision:0},admin),/版本已变化/);s=run(s,'assign');s=accept(s);const q=payload(s,{finding:'已找到业务回执',evidence:'SIM-已核原回执'});s=integrationAction(s,'query',q,executor);assert.deepEqual(integrationAction(s,'query',q,executor),s);assert.equal(event(s).investigation.checks.length,1);
});
test('GAP24: business source revisions never replace the frozen original query version',()=>{
 let s=accept(assign(unknown()));const frozen=structuredClone(event(s).payload);s.docs[document].version++;s.docs[document].lines[0].qty+=10;s=query(s);assert.equal(event(s).objectVersion,1);assert.equal(event(s).investigation.checks[0].objectVersion,1);assert.deepEqual(event(s).payload,frozen);assert.equal(s.docs[document].version,2);assert.equal(s.externalObjects[0].version,1);
});
test('GAP24: event changes, direct unassigned query and missing evidence cannot bypass responsibility',()=>{
 let s=unknown();atomic(s,()=>integrationAction(s,'query',{id},admin),/操作编号/);s=accept(assign(s));atomic(s,()=>run(s,'query',{finding:'已找到业务回执',evidence:''},executor),/查证证据/);
 for(const modify of [e=>e.attempts++,e=>e.objectVersion++,e=>e.payload.lines[0].qty++,e=>e.source='OTHER']){const other=structuredClone(s);modify(event(other));atomic(other,()=>query(other),/变化|版本|不一致/);}
});
