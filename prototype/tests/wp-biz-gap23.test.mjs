import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {seed,users,command} from '../src/erp-store.mjs';
import {configurationCommand} from '../src/domain/configuration.mjs';
import {approvalMigrationCommand as migrate,previewApprovalMigration,requireApprovalMigration} from '../src/domain/approval-migration.mjs';
const modules=JSON.parse(fs.readFileSync(new URL('../src/modules.json',import.meta.url))),[maker,reviewer,,poster,admin]=users,id='PR-202609-0001';let sequence=0;
function publish(s,type,key,content,{effective='2026-10-01',previous}={}){
 let result=configurationCommand(s,'draft',{id:previous,type,key,name:'GAP23演练配置',content,effective,org:s.organization,requestId:'CFG-G23-'+ ++sequence},admin);s=result.s;
 for(const [action,user]of [['simulate',admin],['submit',admin],['approve',reviewer],['publish',admin]]){const r=s.configuration.find(r=>r.id===result.id);s=configurationCommand(s,action,{id:r.id,org:r.org,editRevision:r.editRevision,requestId:'CFG-G23-'+ ++sequence},user).s;}
 return {s,id:result.id};
}
function pending(){return command(seed(modules),modules,id,'submit',maker);}
function replacement(s){
 s=publish(s,'permission','u4',{user:'u4',role:'审核员',scope:s.organization,operations:['查询','审核'],modules:['PR','AUTH']}).s;
 s=publish(s,'approval','PR',{steps:['u4'],threshold:0,makerCannotReview:true}).s;s.accessDate='2026-10-01';return s;
}
function request(s,requestId='AM-G23'){
 s=migrate(s,'draft',{document:id,requestId,reason:'原岗位交接，保留原节点审核职责'},maker);
 return migrate(s,'submit',{document:id,requestId,revision:1},maker);
}
function approve(s,requestId='AM-G23'){return migrate(s,'approve',{document:id,requestId,revision:1,reason:'已核原节点和新授权'},reviewer);}
function atomic(s,fn,match){const before=structuredClone(s);assert.throws(fn,match);assert.deepEqual(s,before);}
test('GAP23: true approved configuration replacement does not migrate until independent request approval',()=>{
 let s=pending(),old=structuredClone(s.docs[id]);assert.equal(old.approvalAuthority.nodes[0].user.role,'审核员');s=replacement(s);assert.deepEqual(s.docs[id],old);
 const p=previewApprovalMigration(s,s.docs[id]);assert.equal(p.businessDate,old.date);assert.equal(p.date,'2026-10-01');assert.equal(p.to.nodes[0].user.id,'u4');
 s=request(s);assert.deepEqual(s.docs[id].approvalPlan,old.approvalPlan);assert.deepEqual(s.docs[id].snapshot,old.snapshot);
 s=approve(s);assert.deepEqual(s.docs[id].approvalPlan.steps,['u4']);assert.deepEqual(s.docs[id].snapshot,old.snapshot);assert.equal(s.docs[id].date,old.date);
 atomic(s,()=>command(s,modules,id,'approve',reviewer),/指定审核人/);s=command(s,modules,id,'approve',poster);assert.equal(s.docs[id].status,'已批准');assert.equal(s.docs[id].approvalPlan.approvals[0].user,'u4');
 assert.deepEqual(approve(s),s);
});
test('GAP23: historic evidence is not guessed; original route still works',()=>{
 let s=pending();delete s.docs[id].approvalAuthority;delete s.docs[id].snapshot.approvalAuthority;s=replacement(s);atomic(s,()=>request(s),/历史实例缺少/);
 const approved=command(s,modules,id,'approve',reviewer);assert.equal(approved.docs[id].status,'已批准');assert.equal(approved.docs[id].approvalPlan.approvals[0].user,'u2');
});
test('GAP23: self approval, missing reason, foreign scope and no AUTH permission reject atomically',()=>{
 let s=replacement(pending());s=migrate(s,'draft',{document:id,requestId:'AM-G23'},maker);atomic(s,()=>migrate(s,'submit',{document:id,requestId:'AM-G23',revision:1},maker),/迁移理由/);
 s=migrate(s,'save',{document:id,requestId:'AM-G23',revision:1,reason:'正式交接'},maker);s=migrate(s,'submit',{document:id,requestId:'AM-G23',revision:2},maker);
 atomic(s,()=>migrate(s,'approve',{document:id,requestId:'AM-G23',revision:2,reason:'自己批准'},maker),/独立/);
 atomic(s,()=>migrate(s,'approve',{document:id,requestId:'AM-G23',revision:2,reason:'越权'}, {...reviewer,scope:'其他组织'}),/组织/);
 atomic(s,()=>migrate(s,'approve',{document:id,requestId:'AM-G23',revision:2,reason:'无功能'}, {...reviewer,modules:['PR']}),/功能授权/);
});
test('GAP23: changed original progress, pending request content, expired new authority invalidate approval',()=>{
 for(const change of [s=>s.docs[id].fields['用途']='已修改',s=>s.docs[id].approvalMigrations[0].reason='改写送审理由',s=>s.accessDate='2026-10-02']){
  let s=request(replacement(pending()));change(s);atomic(s,()=>approve(s),/已变化/);
 }
 let s=request(replacement(pending()));s=command(s,modules,id,'approve',reviewer);atomic(s,()=>approve(s),/未完成/);
});
test('GAP23: two requests compete and cannot overwrite a previously applied migration',()=>{
 let s=request(replacement(pending()),'ONE');s=request(s,'TWO');s=approve(s,'ONE');atomic(s,()=>approve(s,'TWO'),/未变化|已变化/);assert.deepEqual(s.docs[id].approvalPlan.steps,['u4']);
});
test('GAP23: migrated plan, record, marker and current role cannot be stripped or altered',()=>{
 const approved=approve(request(replacement(pending())));
 for(const change of [d=>delete d.approvalMigrationApplied,d=>delete d.approvalMigrations,d=>d.approvalPlan.steps=['u2'],d=>d.approvalMigrations[0].reason='改写',d=>d.approvalPlan.index=1]){const s=structuredClone(approved);change(s.docs[id]);atomic(s,()=>command(s,modules,id,'approve',poster),/迁移|承接|进度/);}
 requireApprovalMigration(approved.docs[id]);
});
test('GAP23: completed prefix remains exact; replacement of the remaining authorization needs approval',()=>{
 let s=seed(modules),first=publish(s,'approval','PR',{steps:['u2','u4'],threshold:0,makerCannotReview:true},{effective:'2026-09-01'});s=command(first.s,modules,id,'submit',maker);s=command(s,modules,id,'approve',reviewer);const before=structuredClone(s.docs[id]);
 s=publish(s,'approval','PR',{steps:['u2','u4'],threshold:0,makerCannotReview:true},{previous:first.id}).s;s.accessDate='2026-10-01';s=approve(request(s));assert.deepEqual(s.docs[id].approvalPlan.approvals,before.approvalPlan.approvals);assert.equal(s.docs[id].approvalPlan.index,1);assert.deepEqual(s.docs[id].snapshot,before.snapshot);
 s=command(s,modules,id,'approve',poster);assert.deepEqual(s.docs[id].approvalPlan.approvals.map(a=>a.user),['u2','u4']);requireApprovalMigration(s.docs[id]);
});
test('GAP23: same request retries do not write twice and changed identifiers cannot be reused',()=>{
 let s=replacement(pending()),payload={document:id,requestId:'RETRY',reason:'具名迁移'};s=migrate(s,'draft',payload,maker);assert.deepEqual(migrate(s,'draft',payload,maker),s);atomic(s,()=>migrate(s,'draft',{...payload,reason:'改用此号'},maker),/不同申请/);
});
test('GAP23: returned and resubmitted business rounds retain old migration history without inheriting its route',()=>{
 let s=approve(request(replacement(pending())));s=command(s,modules,id,'reject',poster,{reason:'业务内容需重新核对'});const old=structuredClone(s.docs[id].approvalMigrations);
 s=command(s,modules,id,'submit',maker);assert.deepEqual(s.docs[id].approvalMigrations,old);assert.equal(s.docs[id].approvalMigrationApplied,undefined);assert.deepEqual(s.docs[id].approvalPlan.steps,['u2']);s=command(s,modules,id,'approve',reviewer);assert.equal(s.docs[id].status,'已批准');
});
test('GAP23: changed retry payloads, reused IDs across instances and expired current authority reject',()=>{
 let s=request(replacement(pending()));assert.deepEqual(migrate(s,'submit',{document:id,requestId:'AM-G23',revision:1},maker),s);s=approve(s);
 atomic(s,()=>migrate(s,'approve',{document:id,requestId:'AM-G23',revision:1,reason:'改写复核意见'},reviewer),/同内容/);
 const other=Object.values(s.docs).find(d=>d.code==='PO');atomic(s,()=>migrate(s,'draft',{document:other.id,requestId:'AM-G23',reason:'重用编号'},maker),/其他业务实例/);
 const permission=s.configuration.find(r=>r.type==='permission'&&r.key==='u4');s=publish(s,'permission','u4',{...permission.content,until:'2026-10-02'},{previous:permission.id,effective:'2026-10-02'}).s;s.accessDate='2026-10-03';atomic(s,()=>command(s,modules,id,'approve',poster),/到期|授权/);
});
