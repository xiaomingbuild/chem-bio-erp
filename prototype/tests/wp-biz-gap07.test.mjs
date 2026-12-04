import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {seed,create,save,command,users} from '../src/erp-store.mjs';
import {visibleState} from '../src/domain/authorization.mjs';
import {countSelectionDraft,countScopeVisibleCandidates} from '../src/domain/count-scope.mjs';
import {unifiedWorkbenchTasks} from '../src/workbench.mjs';
const modules=JSON.parse(fs.readFileSync(new URL('../src/modules.json',import.meta.url)));
function fixture(){let s=seed(modules),made=create(s,modules,'COUNT',users[0]);s=made.s;const id=made.id;s=save(s,modules,id,{fields:{盘点范围:'原料库 A-01',盘点方式:'快照',差异原因:'SECRET-BOOK-500'},lines:[{id:'L1',batch:'RM20260901',location:'原料库 A-01',actual:'',reason:''}],count:countSelectionDraft(s,s.docs[id],['stock:RM20260901'])},users[0]);return {s,id};}
const act=(s,id,type,user,values={})=>command(s,modules,id,type,user,{requestId:type+'-'+s.docs[id].version,...values},s.docs[id].version);
function start(){let {s,id}=fixture();s=act(s,id,'startCount',users[0],{counter:'u3',reviewer:'u2'});return {s,id};}
function recorded(){let {s,id}=start();s=act(s,id,'recordCount',users[2],{entries:[{object:'stock:RM20260901',actual:490,unit:'kg',note:'SIM-逐件实际称量'}],measurements:[]});return {s,id};}
function reviewed(){let {s,id}=recorded();s=act(s,id,'handoffCount',users[2]);s=act(s,id,'reviewCount',users[1],{reason:'SIM-独立复核10kg差异与证据'});return {s,id};}
test('GAP07 new COUNT saves no actual, starts one frozen scope and posts only after independent handoff/review/approval',()=>{
 let {s,id}=fixture();const before=structuredClone(s.batches);assert.equal(s.docs[id].countBlind.stage,'范围准备');assert.equal(s.docs[id].countScope,null);assert.throws(()=>act(s,id,'submit',users[0]),/盘点/);assert.deepEqual(s.batches,before);
 ({s,id}=reviewed());const scope=structuredClone(s.docs[id].countScope);s=act(s,id,'submit',users[0]);assert.deepEqual(s.docs[id].countScope,scope);s=act(s,id,'approve',users[1]);s=act(s,id,'execute',users[2]);assert.equal(s.batches.find(b=>b.id==='RM20260901').qty,490);const done=structuredClone(s);s=act(s,id,'execute',users[2]);assert.deepEqual(s,done);
});
test('GAP07 assignment, missing values and blank numeric values fail atomically',()=>{
 let {s,id}=start(),before=structuredClone(s);assert.throws(()=>act(s,id,'recordCount',users[0],{entries:[]}),/指定盘点者/);assert.throws(()=>act(s,id,'handoffCount',users[2]),/每个盘点对象/);assert.throws(()=>act(s,id,'recordCount',users[2],{entries:[{object:'stock:RM20260901',actual:' ',unit:'kg'}]}),/明确的非负/);assert.deepEqual(s,before);
});
test('GAP07 zero is explicit, repeated request is stable and changed replay rejects',()=>{
 let {s,id}=start();const values={requestId:'SIM-ZERO',entries:[{object:'stock:RM20260901',actual:0,unit:'kg'}],measurements:[]};s=command(s,modules,id,'recordCount',users[2],values,s.docs[id].version);const before=structuredClone(s);assert.deepEqual(command(s,modules,id,'recordCount',users[2],values,0),before);assert.throws(()=>command(s,modules,id,'recordCount',users[2],{...values,entries:[{...values.entries[0],actual:1}]}),/不同内容/);
});
test('GAP07 counter read/query/workbench projection hides book and derived snapshots',()=>{
 const {s,id}=start(),view=visibleState(s,users[2]),doc=view.docs[id],text=JSON.stringify(doc);for(const key of ['countSnapshot','countScope','sourceVersion','countSelectionVersions','SECRET-BOOK-500','"book"','"cost"'])assert.ok(!text.includes(key),key);assert.equal(doc.blindProjection,true);assert.ok(countScopeVisibleCandidates(s,s.organization,s.docs[id].date,users[2]).every(r=>!('qty'in r)&&!('sourceVersion'in r)));assert.equal(unifiedWorkbenchTasks(s,users[2],'warehouse',{search:'SECRET-BOOK-500'}).some(t=>t.id===id),false);assert.ok(unifiedWorkbenchTasks(view,users[2],'warehouse').some(t=>t.id===id&&t.action==='办理本人盲盘'));assert.equal(visibleState(s,users[1]).docs[id].countScope.rows[0].qty,500);
});
test('GAP07 return correction retains old actual version, reopen retains closed round and cannot reuse old scope',()=>{
 let {s,id}=recorded();s=act(s,id,'handoffCount',users[2]);s=act(s,id,'returnCount',users[1],{reason:'SIM-补充实测依据'});s=act(s,id,'recordCount',users[2],{entries:[{object:'stock:RM20260901',actual:491,unit:'kg',note:'SIM重盘'}]});assert.equal(s.docs[id].countBlind.revisions[0].entries[0].actual,490);s=act(s,id,'reopenCount',users[0],{reason:'SIM-变更范围'});assert.equal(s.docs[id].countBlind.history.at(-1).entries[0].actual,491);assert.equal(s.docs[id].countScope,null);assert.equal(s.docs[id].lines[0].actual,'');
});
test('GAP07 deleted markers cannot turn a new document into historical COUNT',()=>{
 const {s,id}=fixture();delete s.docs[id].countContractVersion;delete s.docs[id].countBlind;assert.throws(()=>act(s,id,'submit',users[0]),/盲盘契约/);assert.throws(()=>save(s,modules,id,{lines:[]},users[0]),/盲盘契约/);
});
test('GAP07 approved actual and measurement contract cannot change through normal save',()=>{
 let {s,id}=reviewed();s=act(s,id,'submit',users[0]);s=act(s,id,'approve',users[1]);assert.throws(()=>save(s,modules,id,{lines:[{...s.docs[id].lines[0],actual:499}]},users[2]),/已送审/);const corrupted=structuredClone(s);corrupted.docs[id].countBlind.entries[0].actual=499;assert.throws(()=>act(corrupted,id,'execute',users[2]),/复核版本/);
});
