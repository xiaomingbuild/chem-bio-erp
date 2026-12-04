import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {seed,users,save,command} from '../src/erp-store.mjs';
import {currentMrpRun,mrpPlanFingerprint,requireMrpGate} from '../src/domain/mrp.mjs';
import {makeBackup,restoreBackup} from '../src/domain/recovery.mjs';

const modules=JSON.parse(fs.readFileSync(new URL('../src/modules.json',import.meta.url)));
const [maker,reviewer,,,admin]=users,id='PLAN-202609-0001';
const act=(s,type,user=maker,values={})=>command(s,modules,id,type,user,values);
const edit=(s,qty)=>save(s,modules,id,{lines:[{...s.docs[id].lines[0],qty}]},maker);
const approvedSupply=(s,qty=100,idSuffix='1')=>{const next=structuredClone(s);next.mrpSupplyApprovals.push({id:'SUP-'+idSuffix,plan:id,org:next.docs[id].org,item:next.docs[id].lines[0].item,qty,status:'已批准',maker:maker.id,approvedBy:reviewer.id,approvalBasis:'已批准到货计划 '+idSuffix,validUntil:'2027-12-31'});return next;};

test('K2 creates append-only immutable runs with frozen plan, supply, occupancy and shortage facts',()=>{
 let s=act(edit(seed(modules),700),'calculateMRP');const first=currentMrpRun(s,s.docs[id]);
 assert.equal(first.shortages[0].uncovered,200);assert.equal(first.planFingerprint,mrpPlanFingerprint(s.docs[id]));
 assert.ok(first.planVersion>0&&first.calculatedAt&&first.businessDate&&first.supplySnapshot.some(row=>row.kind==='inventory'));
 const frozen=structuredClone(first);s=approvedSupply(s,200);s=act(s,'calculateMRP');
 assert.equal(s.mrpRuns.length,2);assert.deepEqual(s.mrpRuns[0],frozen);assert.equal(currentMrpRun(s,s.docs[id]).shortages[0].uncovered,0);
 const tampered=structuredClone(s);tampered.mrpRuns[1].shortages[0].covered=0;
 assert.throws(()=>requireMrpGate(tampered,tampered.docs[id]),/运行记录已被改写/);
});

test('K2 blocks no-run, stale inventory, stale plan and uncovered shortage at submission',()=>{
 let s=seed(modules);assert.throws(()=>act(s,'submit'),/尚未完成物料需求测算/);
 s=act(edit(s,700),'calculateMRP');assert.throws(()=>act(s,'submit'),/未承接缺料/);
 let changed=approvedSupply(s,200);changed=act(changed,'calculateMRP');changed.batches.find(row=>row.id==='RM20260901').qty-=1;
 assert.throws(()=>act(changed,'submit'),/库存、在途供给或已有占用已变化/);
 let changedPlan=act(approvedSupply(s,200,'2'),'calculateMRP');changedPlan=edit(changedPlan,699);
 assert.throws(()=>act(changedPlan,'submit'),/计划或需求来源已变化/);
});

test('K2 reserves one supply once, rejects a competing plan, and releases reservations on cancel',()=>{
 let s=act(seed(modules),'calculateMRP');s=act(s,'submit');
 const active=s.mrpReservations.filter(row=>row.plan===id&&row.active);assert.equal(active.length,1);assert.equal(active[0].qty,100);
 const competing=structuredClone(s),source=competing.docs[id];competing.docs['PLAN-COMPETE']={...structuredClone(source),id:'PLAN-COMPETE',status:'草稿',approval:'未提交',snapshot:null,approvalPlan:null,mrpRunId:null,mrpGate:null,maker:maker.id,owner:maker.name,version:1,events:[]};
 competing.docs['PLAN-COMPETE'].lines=[{...source.lines[0],qty:450}];
 const measured=command(competing,modules,'PLAN-COMPETE','calculateMRP',maker);assert.equal(currentMrpRun(measured,measured.docs['PLAN-COMPETE']).shortages[0].uncovered,50);
 const cancelled=command(s,modules,id,'cancel',maker,{reason:'计划取消释放供给'});assert.equal(cancelled.mrpReservations.filter(row=>row.plan===id&&row.active).length,0);
});

test('K2 keeps submitted allocations stable while another plan uses only the remaining supply',()=>{
 let s=act(seed(modules),'calculateMRP');s=act(s,'submit');const locked=structuredClone(s);
 locked.mrpReservations.push({id:'MRPRES-OTHER',plan:'PLAN-OTHER',run:'MRPRUN-OTHER',line:'L1',item:'葡萄糖',supply:'BATCH:RM20260901',allocationSupply:'BATCH:RM20260901',source:'RM20260901',kind:'inventory',qty:50,demandQty:50,active:true,reservedBy:'u1',reservedOn:'2026-10-01'});
 assert.doesNotThrow(()=>requireMrpGate(locked,locked.docs[id]));
 const changed=structuredClone(locked);changed.batches.find(row=>row.id==='RM20260901').qty-=1;
 assert.throws(()=>requireMrpGate(changed,changed.docs[id]),/已锁定的 MRP 供给失效/);
 const replaced=structuredClone(locked),reservation=replaced.mrpReservations.find(row=>row.plan===id&&row.active);reservation.supply='BATCH:OTHER';
 assert.throws(()=>requireMrpGate(replaced,replaced.docs[id]),/占用已释放、替换或不完整/);
});

test('K2 cancelled linked purchase reopens shortage and requires a new run',()=>{
 let s=act(edit(seed(modules),700),'calculateMRP');s=act(s,'purchaseMRP');const request=Object.values(s.docs).find(row=>row.code==='PR'&&row.source===id);
 request.status='已批准';request.approval='已批准';s=act(s,'calculateMRP');assert.equal(currentMrpRun(s,s.docs[id]).shortages[0].uncovered,0);
 const cancelled=structuredClone(s);cancelled.docs[request.id].status='已取消';
 assert.throws(()=>requireMrpGate(cancelled,cancelled.docs[id]),/供给.*变化|旧 MRP 已失效/);
 const rerun=act(cancelled,'calculateMRP');assert.equal(currentMrpRun(rerun,rerun.docs[id]).shortages[0].uncovered,200);
});

test('K2 rejects shortage purchase handoff after the plan changes',()=>{
 let s=act(edit(seed(modules),700),'calculateMRP');s=edit(s,900);
 assert.throws(()=>act(s,'purchaseMRP'),/旧 MRP 已失效/);
 assert.equal(Object.values(s.docs).filter(row=>row.code==='PR'&&row.source===id).length,0);
 s=act(s,'calculateMRP');s=act(s,'purchaseMRP');const request=Object.values(s.docs).find(row=>row.code==='PR'&&row.source===id);
 assert.equal(request.lines[0].qty,400);
});

test('K2 counts only approved transfers and excludes completed receipt quantity from inbound supply',()=>{
 let s=edit(seed(modules),700),plan=s.docs[id],item=plan.lines[0].item;
 s.docs['MOV-MRP']={...structuredClone(s.docs['MOV-202609-0001']),id:'MOV-MRP',org:plan.org,status:'待审核',mrpPlan:id,fields:{...s.docs['MOV-202609-0001'].fields,'生产计划':id},lines:[{id:'MOV-L1',item,qty:200,unit:'kg',unitFactor:1}]};
 s=act(s,'calculateMRP');assert.equal(currentMrpRun(s,s.docs[id]).shortages[0].uncovered,200,'待审核调拨不能承接缺料');
 s.docs['MOV-MRP'].status='已批准';s=act(s,'calculateMRP');assert.equal(currentMrpRun(s,s.docs[id]).shortages[0].uncovered,0);
 delete s.docs['MOV-MRP'];s=act(s,'calculateMRP');s=act(s,'purchaseMRP');const request=Object.values(s.docs).find(row=>row.code==='PR'&&row.source===id);request.status='已批准';
 const poTemplate=s.docs['PO-202609-0001'];s.docs['PO-MRP']={...structuredClone(poTemplate),id:'PO-MRP',source:request.id,org:plan.org,status:'已批准',lines:[{id:'PO-L1',item,qty:200,unit:'kg',unitFactor:1}]};
 const receiptTemplate=s.docs['RCV-202609-0001'];s.docs['RCV-MRP']={...structuredClone(receiptTemplate),id:'RCV-MRP',source:'PO-MRP',org:plan.org,status:'已完成',fields:{...receiptTemplate.fields,'采购订单':'PO-MRP'},lines:[{id:'RCV-L1',sourceLine:'PO-L1',item,qty:50,unit:'kg',unitFactor:1}]};
 s.moves.push({id:'MOVE-MRP',document:'RCV-MRP',source:'RCV-MRP',type:'入库',qty:50,amount:0,date:plan.date,org:plan.org});s.batches.push({...structuredClone(s.batches[0]),id:'MRP-RECEIVED',item,qty:50,cost:0,rangeEnd:50,ranges:[{start:0,end:50}]});
 s=act(s,'calculateMRP');const run=currentMrpRun(s,s.docs[id]),purchase=run.supplySnapshot.find(row=>row.source==='PO-MRP');
 assert.deepEqual([purchase.ordered,purchase.received,purchase.baseAvailable],[200,50,150]);assert.equal(run.shortages[0].uncovered,0,'实收转库存后不得与订单在途重复计算');
});

test('K2 independently approved named exception keeps scope, expiry, approver and impact',()=>{
 let s=act(edit(seed(modules),700),'calculateMRP'),run=currentMrpRun(s,s.docs[id]);
 s=act(s,'requestMrpException',maker,{requestId:'EX-REQ-1',validUntil:'2026-10-31',reason:'紧急客户交付，采购在途晚一天',impact:'缺料 200kg 可能造成批次缩量，生产经理已评估',lines:[{line:run.shortages[0].line,qty:200}]});
 const exception=s.mrpExceptions[0];assert.equal(exception.status,'待批准');
 const requestRevision=s.revision;s=act(s,'requestMrpException',maker,{requestId:'EX-REQ-1',validUntil:'2026-10-31',reason:'紧急客户交付，采购在途晚一天',impact:'缺料 200kg 可能造成批次缩量，生产经理已评估',lines:[{line:run.shortages[0].line,qty:200}]});assert.equal(s.revision,requestRevision);
 assert.throws(()=>act(s,'approveMrpException',maker,{exception:exception.id,reason:'本人批准'}),/权限|独立批准/);
 s=act(s,'approveMrpException',reviewer,{exception:exception.id,reason:'范围、期限和产量影响已独立复核'});
 assert.deepEqual([s.mrpExceptions[0].status,s.mrpExceptions[0].approvedBy,s.mrpExceptions[0].validUntil,s.mrpExceptions[0].impact],['已批准',reviewer.id,'2026-10-31','缺料 200kg 可能造成批次缩量，生产经理已评估']);
 const approvalRevision=s.revision;s=act(s,'approveMrpException',reviewer,{exception:exception.id,reason:'范围、期限和产量影响已独立复核'});assert.equal(s.revision,approvalRevision);
 s=act(s,'calculateMRP');assert.equal(currentMrpRun(s,s.docs[id]).shortages[0].uncovered,0);
 const expired=structuredClone(s);expired.accessDate='2026-11-01';assert.throws(()=>requireMrpGate(expired,expired.docs[id]),/供给.*变化|失效/);
});

test('K2 only accepts independently approved substitution and reserves its physical batch once',()=>{
 let s=edit(seed(modules),550);s.batches.push({...structuredClone(s.batches[0]),id:'ALT-LOT',item:'替代葡萄糖',qty:100,rangeEnd:undefined,ranges:undefined});
 const substitutionRequest={requestId:'SUB-REQ-1',forItem:'葡萄糖',item:'替代葡萄糖',factor:2,effective:s.accessDate||s.docs[id].date,expires:'2027-12-31',basis:'配方与质量风险评审通过',impact:'按 2:1 实物比例替代，不改变目标产量'};
 s=act(s,'calculateMRP');s=act(s,'requestMrpSubstitution',maker,substitutionRequest);const version=s.mrpSubstitutionVersions[0],requestRevision=s.revision;
 s=act(s,'requestMrpSubstitution',maker,substitutionRequest);assert.equal(s.revision,requestRevision);
 assert.throws(()=>act(s,'approveMrpSubstitution',maker,{substitution:version.id,reason:'本人批准'}),/权限|独立批准/);s=act(s,'approveMrpSubstitution',reviewer,{substitution:version.id,reason:'替代比例、质量影响及有效期已独立复核'});
 s=act(s,'calculateMRP');const run=currentMrpRun(s,s.docs[id]),substitution=run.shortages[0].allocations.find(row=>row.kind==='substitution');assert.equal(run.shortages[0].uncovered,0);assert.deepEqual([substitution.substitution,substitution.qty,substitution.reservedQty],[version.id,50,100]);
 requireMrpGate(s,s.docs[id],{reserve:true});const reserved=s.mrpReservations.find(row=>row.kind==='substitution');assert.deepEqual([reserved.supply,reserved.qty,reserved.demandQty],['BATCH:ALT-LOT',100,50]);
 const source=s.docs[id];s.docs['PLAN-ALT']={...structuredClone(source),id:'PLAN-ALT',status:'草稿',approval:'未提交',snapshot:null,approvalPlan:null,mrpRunId:null,mrpGate:null,version:1,events:[],lines:[{...source.lines[0],item:'替代葡萄糖',qty:1}]};
 s=command(s,modules,'PLAN-ALT','calculateMRP',maker);assert.equal(currentMrpRun(s,s.docs['PLAN-ALT']).shortages[0].uncovered,1);
 const invalid=structuredClone(s);invalid.mrpSubstitutionVersions[0].approvedBy=maker.id;delete invalid.docs[id].mrpRunId;
 assert.throws(()=>act(invalid,'calculateMRP'),/独立批准/);
});

test('K2 backup and restore preserve run, reservations, exceptions and integrity references',async()=>{
 let s=act(edit(seed(modules),700),'calculateMRP'),run=currentMrpRun(s,s.docs[id]);
 s=act(s,'requestMrpException',maker,{requestId:'EX-BACKUP',validUntil:'2026-10-31',reason:'备份恢复范围验证',impact:'恢复后仍限制本计划当前缺料行',lines:[{line:run.shortages[0].line,qty:200}]});
 s=act(s,'approveMrpException',reviewer,{exception:s.mrpExceptions[0].id,reason:'独立确认备份恢复范围'});s=act(s,'calculateMRP');s=act(s,'submit');
 const pack=await makeBackup(s,admin),expected={run:structuredClone(currentMrpRun(s,s.docs[id])),reservations:structuredClone(s.mrpReservations),exceptions:structuredClone(s.mrpExceptions)};
 let current=structuredClone(s);current.mrpRuns=[];current.mrpReservations=[];current.mrpExceptions=[];current.revision++;
 const restored=await restoreBackup(current,pack,admin,{reason:'验证 MRP 运行与占用完整恢复',expectedRevision:current.revision});
 assert.deepEqual(currentMrpRun(restored,restored.docs[id]),expected.run);assert.deepEqual(restored.mrpReservations,expected.reservations);assert.deepEqual(restored.mrpExceptions,expected.exceptions);assert.doesNotThrow(()=>requireMrpGate(restored,restored.docs[id]));
});
