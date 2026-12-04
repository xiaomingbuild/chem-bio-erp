import test from 'node:test';import assert from 'node:assert/strict';import fs from 'node:fs';
import * as access from '../src/ui/access.mjs';import * as authorization from '../src/domain/authorization.mjs';import * as core from '../src/domain/core.mjs';import {seed,users} from '../src/erp-store.mjs';
const policy=p=>Object.entries(p).flatMap(([kind,value])=>kind==='state'?[]:kind==='record'?[[kind,()=>[p.state,value]]]:kind==='roles'?[[kind,()=>value]]:value.map(v=>[kind,()=>v]));
const check=(u,p)=>access.canAccess(u,policy(p));
const modules=JSON.parse(fs.readFileSync(new URL('../src/modules.json',import.meta.url)));
test('U5 shares the original domain predicates and denial text without adding user resolution',()=>{
 for(const name of ['moduleAllowed','operationAllowed','recordAllowed','requireAccess','resolveUser','permissionOperations'])assert.equal(access[name],authorization[name],name);
 for(const name of ['approverBlock','docApprovers'])assert.equal(access[name],core[name],name);
 const s=seed(modules),u={...users[2],expired:true};assert.equal(check(u,{roles:['执行员']}),true,'role-only presentation remains role-only');assert.equal(check(u,{roles:['执行员'],operations:['execute']}),false);
 assert.throws(()=>access.requireAccess(s,u,'execute',null,'STK'),/到期或停用/);assert.equal(access.approverBlock([u.id],u),'审批人不能执行本人批准的单据');
});
test('U5 explicit record scope includes source ownership; an omitted module never adds an editing-module gate',()=>{
 const s=seed(modules),source={id:'U5-SOURCE',code:'RCV',org:s.organization,location:'成品库 C-02'};s.docs[source.id]=source;const row={id:'U5-ROW',org:s.organization,location:'原料库 A-01',source:source.id};
 const u={...users[0],modules:['LEDGER'],operations:['read'],warehouses:['原料库']},before=structuredClone(s);
 assert.equal(check(u,{operations:['read'],state:s,record:row}),false);delete row.source;
 assert.equal(check(u,{operations:['read'],state:s,record:row}),true);assert.equal(check(u,{operations:['read'],modules:['RCV'],state:s,record:row}),false);
 assert.equal(check(u,{state:s,record:undefined}),false);assert.equal(check({...u,scope:'其他法人'},{state:s,record:row}),false);assert.deepEqual(s,before);
});
test('U5 actor equality preserves missing identities and does not invent a blanket maker-execution prohibition',()=>{
 const u=users[2];assert.equal(access.sameActor(undefined,undefined),true);assert.equal(access.sameActor(undefined,null),false);assert.equal(access.sameActor(u.id,u.id),true);
 assert.equal(check(u,{roles:['执行员'],operations:['execute']}),true);assert.equal(check(u,{roles:['执行员'],operations:['execute'],differentFrom:[u.id]}),false);
 assert.equal(check(u,{sameAs:[u.id],differentFrom:['another']}),true);assert.equal(check(u,{sameAs:['another']}),false);
});
test('U5 ordered predicates keep missing-argument short circuits and do not catch original errors',()=>{
 const u=users[0];let reads=0;
 const rules=[['roles',()=>['执行员']],['sameAs',()=>{reads++;return null.maker;}]];
 assert.equal(access.canAccess(u,rules),false);assert.equal(reads,0);
 assert.throws(()=>access.canAccess(u,[rules[1],rules[0]]),TypeError);assert.equal(reads,1);
 assert.throws(()=>access.canAccess(u,[['unknown',()=>true]]),/Unknown UI/);
});
test('U5 resolves real person/permission versions and preserves exact refusal reasons at date boundaries',()=>{
 const base=users[2],date='2026-09-30',s=seed(modules);s.accessDate=date;
 const person={id:'PERSON-U5',key:'E-U5',type:'person',status:'有效',effective:'2026-09-01',version:1,content:{account:base.id,name:base.name,active:true,department:'生产'}};
 const grant={id:'PERMISSION-U5',type:'permission',status:'有效',effective:date,version:1,content:{user:base.id,role:'执行员',scope:s.organization,operations:['执行'],modules:['STK'],until:date}};
 s.configuration=[person,grant];
 for(const operations of [['执行'],['execute'],['全部']])for(const modules of [undefined,[],['STK']]){
  grant.content.operations=operations;grant.content.modules=modules;
  assert.deepEqual(access.resolveUser(s,base),authorization.resolveUser(s,base));assert.equal(access.requireAccess(s,base,'execute',null,'STK').expired,false);
 }
 const denial=(text)=>{let before,after;try{authorization.requireAccess(s,base,'execute',null,'STK');}catch(e){before=e.message;}try{access.requireAccess(s,base,'execute',null,'STK');}catch(e){after=e.message;}assert.equal(before,text);assert.equal(after,before);};
 grant.content.modules=['OTHER'];denial('当前岗位没有该功能授权');grant.content.modules=['STK'];
 s.accessDate='2026-10-01';denial('当前授权不允许执行：授权已到期或停用');s.accessDate=date;
 person.content.active=false;denial('当前授权不允许执行：授权已到期或停用');person.content.active=true;
 grant.ended=date;denial('当前授权不允许执行：授权已到期或停用');delete grant.ended;
 grant.content.operations=['查询'];denial('当前授权不允许执行');
 grant.effective='2026-10-01';assert.equal(access.resolveUser(s,base).permissionVersion,undefined);
});
test('U5 includes every earlier approver and distinguishes maker from executor without changing state',()=>{
 const s=seed(modules),before=structuredClone(s),d={approvalPlan:{approvals:[{user:users[1].id},{user:users[3].id}]}};
 assert.deepEqual(access.docApprovers(d),[users[1].id,users[3].id]);
 for(const u of users)assert.equal(access.approverBlock(access.docApprovers(d),u),[users[1].id,users[3].id].includes(u.id)?'审批人不能执行本人批准的单据':null);
 assert.equal(access.approverBlock(access.docApprovers({}),users[1]),null);assert.deepEqual(s,before);
});
