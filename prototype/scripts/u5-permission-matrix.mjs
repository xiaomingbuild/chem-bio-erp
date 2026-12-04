import fs from 'node:fs';import {execFileSync} from 'node:child_process';import path from 'node:path';import {fileURLToPath,pathToFileURL} from 'node:url';import crypto from 'node:crypto';import assert from 'node:assert/strict';import {parseAst} from 'rollup/parseAst';
import * as domain from '../src/domain/authorization.mjs';import * as core from '../src/domain/core.mjs';import {seed,users,effectiveUser} from '../src/erp-store.mjs';
const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'../..'),dir=path.join(root,'prototype/review-evidence/unfinished/U5'),args=process.argv.slice(2),option=n=>args.includes(n)?args[args.indexOf(n)+1]:undefined;
const adapter=await import(option('--adapter')?pathToFileURL(path.resolve(option('--adapter'))):new URL('../src/ui/access.mjs',import.meta.url));
const baseline=JSON.parse(fs.readFileSync(path.join(dir,'permission-baseline.json'))),mapping=JSON.parse(fs.readFileSync(option('--mapping')||path.join(dir,'permission-map.json'))),modules=JSON.parse(fs.readFileSync(path.join(root,'prototype/src/modules.json')));
function refs(source){const found=new Set();function visit(n,parent,key){if(!n||typeof n!=='object')return;if(n.type==='Identifier'){if(parent?.type==='MemberExpression'&&key==='property'&&!parent.computed||parent?.type==='Property'&&key==='key'&&!parent.computed)return;found.add(n.name);return;}for(const[k,v]of Object.entries(n))if(Array.isArray(v))v.forEach(x=>visit(x,n,k));else if(v&&typeof v==='object')visit(v,n,k);}visit(parseAst('('+source+')'),null,'');return [...found];}
const beforeConstants={...domain,...core},afterConstants={...domain,...core,...adapter};
const modes=['unrestricted','deny_operation','allow_read','deny_module','expired','scope_same','scope_other','warehouse_same','warehouse_other','restricted_source','grant_valid','grant_expired','step_owner_opposite','empty_modules','cn_operations','all_operations','nested_scope_other','ownership_other','data_scope_other','missing_reference','grant_future'];
const fixtures=[],template=seed(modules),seen=new WeakSet();
function freeze(value){if(!value||typeof value!=='object'||seen.has(value))return;seen.add(value);for(const child of Object.values(value))freeze(child);Object.freeze(value);}
 for(const base of users)for(const self of [true,false])for(const mode of modes)for(const status of ['草稿','待审核','已批准','已完成']){
  const s={...template,docs:{...template.docs},published:[...template.published]},u={...base};s.accessDate='2026-09-30';const owner=self?u.id:'another-actor';
  const record={id:'U5-RECORD',code:'RCV',route:'LEDGER',org:s.organization,location:'原料库 A-01',status,maker:owner,owner,reviewer:owner,executor:owner,executedBy:owner,resultRecordedBy:owner,registeredBy:owner,result:{executedBy:owner},submittedBy:owner,user:owner,approvedBy:owner,claim:{by:owner},source:'',originReceipt:'U5-RECORD',approvalPlan:{steps:[owner],index:0,approvals:[{user:owner}]},shipmentGate:{reviewedBy:owner},cleaningAttempts:[{user:owner}],shipmentWeighingReview:{submittedBy:owner},weighingReview:{submittedBy:owner},processReview:{submittedBy:owner}};
  s.docs[record.id]=record;
  if(mode==='deny_operation')u.operations=[];if(mode==='allow_read')u.operations=['read'];if(mode==='deny_module')u.modules=['NO-MODULE'];if(mode==='expired')u.expired=true;
  if(mode==='scope_same')u.scope=s.organization;if(mode==='scope_other')u.scope='其他法人';if(mode==='warehouse_same')u.warehouses=['原料库'];if(mode==='warehouse_other')u.warehouses=['成品库'];
  if(mode==='restricted_source'){u.warehouses=['原料库'];record.source='U5-FOREIGN';s.docs['U5-FOREIGN']={id:'U5-FOREIGN',org:s.organization,location:'成品库 C-02',code:'RCV'};}
  if(mode==='empty_modules')u.modules=[];if(mode==='cn_operations')u.operations=['查询','执行','审核','记账'];if(mode==='all_operations')u.operations=['全部'];
  if(mode==='nested_scope_other'){u.warehouses=['原料库'];record.lines=[{location:'成品库 C-02'}];}
  if(mode==='ownership_other'){u.scope=s.organization;record.ownershipEvidence={organizations:['其他法人'],warehouses:[]};}
  if(mode==='data_scope_other'){u.warehouses=['原料库'];record.dataScope={warehouses:['成品库 C-02']};}
  if(mode==='missing_reference')record.source='U5-NO-RECORD';
  let actor=u;if(mode.startsWith('grant_')){s.published.push({code:'AUTH',source:'U5-GRANT',status:'有效',fields:{代理起止:mode==='grant_valid'?'2026-09-01~2026-09-30':mode==='grant_future'?'2026-10-01~2026-10-31':'2026-08-01~2026-08-31'},lines:[{user:u.name,role:'执行员',scope:'',operation:'异常处理'}]});actor=effectiveUser(s,u);}
  freeze(s);freeze(actor);fixtures.push({s,actor,owner,mode,self,status,record});
 }
const actorPaths=['maker','owner','reviewer','executor','executedBy','resultRecordedBy','registeredBy','submittedBy','user','approvedBy','claim.by','result.executedBy','shipmentGate.reviewedBy','shipmentWeighingReview.submittedBy','weighingReview.submittedBy','processReview.submittedBy'];
const bases=fixtures.filter(f=>f.mode==='unrestricted'&&f.status==='草稿');
for(const base of bases)for(const field of actorPaths){
 const record=structuredClone(base.record),parts=field.split('.');let target=record;for(const p of parts.slice(0,-1))target=target[p];target[parts.at(-1)]=base.self?'another-actor':base.actor.id;
 const s={...base.s,docs:{...base.s.docs,[record.id]:record}};freeze(s);fixtures.push({...base,s,record,mode:'identity:'+field,dimension:'independent identity'});
}
for(const base of bases)for(const field of ['claim','result','shipmentGate','shipmentWeighingReview','weighingReview','processReview'])for(const missing of [null,undefined]){
 const record={...base.record,[field]:missing},s={...base.s,docs:{...base.s.docs,[record.id]:record}};freeze(s);fixtures.push({...base,s,record,mode:'missing:'+field+':'+String(missing),mayBeInvalid:true});
}
const sha=value=>crypto.createHash('sha256').update(value).digest('hex');
const domainFiles=execFileSync('git',['ls-tree','-r','--name-only',mapping.baseline,'prototype/src'],{cwd:root,encoding:'utf8'}).trim().split('\n').filter(f=>/\.mjs$/.test(f));
const domainStructure=domainFiles.map(file=>{const expected=sha(execFileSync('git',['show',mapping.baseline+':'+file],{cwd:root})),actual=sha(fs.readFileSync(path.join(root,file)));return{file,expected,actual,passed:expected===actual};});
const results=[],failures=[];

for(const change of mapping.transformations){let cases=0,validCases=0,invalidCases=0;const outcomes=new Set(),dimensions=new Set();
 const names=[...new Set([...refs(change.before),...refs(change.after)])];
 const beforeFn=Function(...names,'return ('+change.before+');'),afterFn=Function(...names,'return ('+change.after+');');
 const run=(fn,context,constants)=>{try{return {value:fn(...names.map(n=>Object.hasOwn(constants,n)?constants[n]:context[n]))}}catch(e){return {error:e.message}}};
 for(const {s,actor,owner,mode,self,status,record,mayBeInvalid} of fixtures){
  const context={};for(const n of names)context[n]=record;
  Object.assign(context,{user:actor,actor,currentUser:actor,state:s,s,code:'RCV',c:'RCV',module:'RCV',child:'RCV',action:'execute',role:'执行员',id:owner,step:owner,currentReviewer:owner});
  for(const p of change.primitives||[])if(p.kind==='modules'&&/^[A-Za-z_$][\w$]*$/.test(p.value))context[p.value]='RCV';
  if(mode==='step_owner_opposite'){context.step=actor.id;context.currentReviewer=actor.id;}
  if(names.includes('result')){context.result={s};context.target=record.id;}
  const contexts=[{context,variant:mode}];
  // Distinct business objects must not alias: a receipt owner is not an order owner.
  if(mode==='unrestricted'&&status==='草稿')for(const name of names.filter(n=>!Object.hasOwn(beforeConstants,n)&&context[n]===record))for(const field of actorPaths){
    const isolated=structuredClone(record),parts=field.split('.');let target=isolated;for(const p of parts.slice(0,-1))target=target[p];target[parts.at(-1)]=self?'another-actor':actor.id;freeze(isolated);
    contexts.push({context:{...context,[name]:isolated},variant:'object:'+name+'.'+field});
  }
  for(const entry of contexts){
   const before=run(beforeFn,entry.context,beforeConstants),after=run(afterFn,entry.context,afterConstants);cases++;if(!before.error)validCases++;else if(mayBeInvalid)invalidCases++;else failures.push({id:change.id,mode:entry.variant,error:'Unexpected error in valid context',before});outcomes.add(JSON.stringify(before));dimensions.add(entry.variant);
   if(JSON.stringify(before)!==JSON.stringify(after))failures.push({id:change.id,mode:entry.variant,role:actor.role,self,status,before,after,stateImmutable:Object.isFrozen(s)});
  }
 }
 if(!outcomes.has('{"value":true}')||!outcomes.has('{"value":false}'))failures.push({id:change.id,error:'Missing allow or reject outcome'});
 if(!validCases)failures.push({id:change.id,error:'No valid context evaluated'});
 results.push({validCases,invalidCases,applicability:{role:/\.role/.test(change.before),operation:/operationAllowed/.test(change.before),module:/moduleAllowed/.test(change.before),recordScope:/recordAllowed/.test(change.before),identity:change.dutyIds.length>0,status:'N/A for extracted predicate; original surrounding guards retained by whole-file hash',delegation:'raw primitives consume effective user; resolution sites checked separately'},id:change.id,file:change.file,line:change.line,kind:change.kind,cases,dimensions:[...dimensions],outcomes:[...outcomes],passed:!failures.some(f=>f.id===change.id)});
}
const probes=[];
const probe=(id,before,after)=>{const passed=JSON.stringify(before)===JSON.stringify(after);probes.push({id,before,after,passed});if(!passed)failures.push({id,error:'Original exported behavior changed',before,after});};
for(const actor of users)for(const ids of [[],[users[1].id,users[3].id],[actor.id,'other'],['other',actor.id]])probe('approver:'+actor.id+':'+ids.join(','),core.approverBlock(ids,actor),adapter.approverBlock(ids,actor));
for(const ids of [[],['u2','u4'],['u4','u2']]){const d={approvalPlan:{approvals:ids.map(user=>({user}))}};probe('docApprovers:'+ids.join(','),core.docApprovers(d),adapter.docApprovers(d));}
const denial=(fn,...args)=>{try{return{value:fn(...args)}}catch(e){return{error:e.message}}};
for(const actor of users)for(const action of ['read','execute','approve','post']){
 const s=seed(modules);s.configuration=[{id:'U5-CONFIG',type:'permission',status:'有效',effective:'2026-09-01',version:1,content:{user:actor.id,role:actor.role,operations:['查询'],modules:['LEDGER'],until:'2026-09-30'}}];
 for(const on of ['2026-09-30','2026-10-01']){const current={...s,accessDate:on};freeze(current);probe('resolve:'+actor.id+':'+action+':'+on,domain.resolveUser(current,actor),adapter.resolveUser(current,actor));probe('require:'+actor.id+':'+action+':'+on,denial(domain.requireAccess,current,actor,action,null,'STK'),denial(adapter.requireAccess,current,actor,action,null,'STK'));}
}
const structure=[];if(args.includes('--structure'))for(const row of mapping.expectedFiles){const actual=crypto.createHash('sha256').update(fs.readFileSync(path.join(root,row.file))).digest('hex');structure.push({file:row.file,expected:row.sha256,actual,passed:row.sha256===actual});}
const report={passed:results.length>0&&results.length===mapping.transformations.length&&!failures.length&&domainStructure.every(x=>x.passed)&&structure.every(x=>x.passed),baseline:mapping.baseline,counts:{calls:baseline.calls.length,identities:baseline.duties.length,transformations:results.length,cases:results.reduce((n,r)=>n+r.cases,0),failed:failures.length,structuralFiles:structure.length},results,failures,probes,structure,domainStructure,invalidContextPolicy:'Only intentionally null/absent nested objects that throw in baseline are classified invalid and excluded from valid cases; equivalent errors retained for evaluation-order proof. All normal fixture errors fail.',boundary:'Real domain predicates evaluate every frozen before/after expression over actual seeded state, five original users, owner/other, four document statuses, operation/module/expiry/organization/warehouse/reference scope and original delegation windows. Surrounding state predicates and reason strings are preserved by frozen whole-file reconstruction; mutation enforcement remains in unchanged domains.'};
fs.writeFileSync(option('--out')||path.join(dir,'permission-matrix.json'),JSON.stringify(report,null,2)+'\n');console.log(JSON.stringify({passed:report.passed,...report.counts,firstFailures:failures.slice(0,3)}));if(!report.passed)process.exitCode=1;
