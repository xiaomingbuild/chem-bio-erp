import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {seed,save,create,command,users} from '../src/erp-store.mjs';
import {headers} from '../src/domain/document-model.mjs';
import {derived} from '../src/domain/document-create.mjs';
import {configurationCommand,configurationImpact,configurationTypes} from '../src/domain/configuration.mjs';
import {configSectionFor} from '../src/navigation.mjs';
import {complianceFilingTasks,complianceFilingAction} from '../src/domain/purchase-compliance.mjs';
import {withReceiptEvidence} from './helpers/receipt-fixture.mjs';
import {prepareExistingMaterialCompliance,selectFixtureCompliance,publishPolicy} from './helpers/compliance-fixture.mjs';
import {withCommercialConfigurationPreview} from './helpers/commercial-configuration-fixture.mjs';
import {completeDemoReport} from './helpers/production-fixtures.mjs';
import {withProductionRouteEvidence} from './helpers/production-route-fixture.mjs';
import {withMrpGateReady} from './helpers/mrp-fixture.mjs';
import {withInspectionEvidence} from './helpers/inspection-fixture.mjs';

// WP-FIX F2 — 法规、安全与数量硬约束（PUR-10、PUR-10b、PUR-15、QA-01、UI-05、QA-03、QA-12）。
// The §14.4 scenario tests (u-scenarios-*.test.mjs U04/U11/U14/U35) run the original numbers; this file covers the
// configurable mechanisms (§7.1) and the paths the scenarios do not reach. Enterprise parameters come only from
// published configuration records; a missing or 待企业确认 record blocks with a message.
const modules=JSON.parse(fs.readFileSync(new URL('../src/modules.json',import.meta.url)));
const [maker,reviewer,executor]=users;
const act=(s,id,type,user=executor,values={})=>command(s,modules,id,type,user,values);
const approveAll=(s,id)=>{for(let n=0;s.docs[id].status==='待审核'&&n<6;n++){const plan=s.docs[id].approvalPlan;s=act(s,id,'approve',users.find(u=>u.id===plan.steps[plan.index]),{reason:'通过'});}return s;};
const order='PO-202609-0001';
let request=0;
function publishConfiguration(state,{type,key,name,content}){
  const made=configurationCommand(state,'draft',{type,key,name,org:state.organization,effective:'2026-09-01',evidence:'TEST 企业批准依据',sourceKind:'演示资料',content,requestId:'F2-CFG-'+ ++request},users[0]);let s=made.s;
  for(const [op,user] of [['simulate',users[0]],['submit',users[0]],['approve',users[1]],['publish',users[4]]])s=configurationCommand(s,op,{id:made.id,editRevision:s.configuration.find(r=>r.id===made.id).editRevision,requestId:'F2-CFG-'+ ++request},user).s;
  return s;
}
const matrix=(s,content)=>publishConfiguration(s,{type:'qualificationEventMatrix',key:'收货',name:'TEST 证照—事件矩阵',content:{basis:'TEST 企业批准的证照—事件矩阵',...content}});

// ── PUR-10 / PUR-10b (§14.4 U04) ─────────────────────────────────────────────────────────────────────────────────
function supplierConfirmed(s,id){const d=s.docs[id];s=act(s,id,'sendPO');return act(s,id,'confirmPO',executor,{confirmedDate:d.fields['承诺交期'],quantities:Object.fromEntries(d.lines.map(l=>[l.id,Number(l.qty)]))});}
function receiptTask(state,qty,requestId){
  let s=supplierConfirmed(act(act(withReceiptEvidence(state,modules,order),order,'submit',maker),order,'approve',reviewer),order);
  s=act(s,order,'execute',executor,{requestId,quantities:{L1:qty}});
  const rcv=s.docs[s.docs[order].transferRequests[requestId].child].id;
  return {s:withReceiptEvidence(s,modules,rcv),rcv};
}
function expireSupplierLicence(state,on='2026-09-20'){
  const s=structuredClone(state);
  for(const p of s.published.filter(p=>p.code==='SUP'&&p.fields['供应商']==='东海原料供应有限公司')){p.fields['证照有效期']=on;p.lines.forEach(l=>l.valid=on);const d=s.docs[p.source];if(d){d.fields['证照有效期']=on;d.lines.forEach(l=>l.valid=on);}}
  return s;
}
const receiptBatches=(s,rcv)=>s.batches.filter(b=>b.originReceipt===rcv);
function controlledReceipt(prefix,{filings=[{id:'POST-3D',name:'购后三日备案',days:3,basis:'TEST 购后三日备案规定'}],checks}={}){
  const prId='PR-202609-0001',base=seed(modules),src=base.docs[prId];
  const prep=prepareExistingMaterialCompliance(base,{item:src.lines[0].item,activity:'采购',date:src.date,use:src.fields['用途'],market:src.fields['适用市场'],code:'TEST-F2-'+prefix,validTo:'2026-10-31',checks:checks||[{id:'CHECK1',stage:'购前',name:'购前备案',evidence:'TEST 回执',pass:true},{id:'CHECK2',stage:'购后',name:'购后备案',evidence:'TEST',days:30,pass:false}],filings:filings||undefined});
  let s=selectFixtureCompliance(prep.s,prId,{documents:[prep.id],use:src.fields['用途'],market:src.fields['适用市场']});
  s=act(approveAll(act(s,prId,'submit',maker),prId),prId,'execute',executor,{quantities:{L1:20}});
  const po=Object.values(s.docs).find(d=>d.code==='PO'&&d.source===prId).id;
  s=selectFixtureCompliance(s,po,{documents:[prep.id],use:s.docs[po].fields['用途'],market:s.docs[po].fields['适用市场']});
  s=withCommercialConfigurationPreview(s,modules,po,maker);
  s=supplierConfirmed(approveAll(act(withReceiptEvidence(s,modules,po),po,'submit',maker),po),po);
  s=act(s,po,'execute',executor,{requestId:prefix,quantities:{[s.docs[po].lines[0].id]:20}});
  const rcv=s.docs[s.docs[po].transferRequests[prefix].child].id;
  return {s:withReceiptEvidence(s,modules,rcv),rcv,po,cmp:prep.id};
}

test('WP-FIX PUR-10b U04: 收货已批准后供应商证照过期，执行时按收货日复核并拦截，不形成库存和暂估',()=>{
  let {s,rcv}=receiptTask(seed(modules),10,'F2-SUP');
  s=approveAll(act(s,rcv,'submit',maker),rcv);assert.equal(s.docs[rcv].status,'已批准');
  // 证照在订单日（2026-09-25）有效、2026-09-28 到期，货在 2026-09-30（业务控制日）到厂：须按收货日复核。
  s=structuredClone(s);s.accessDate='2026-09-30';assert.ok(s.docs[order].date<'2026-09-28');
  const expired=expireSupplierLicence(s,'2026-09-28');
  assert.throws(()=>act(expired,rcv,'execute'),/资格复核未通过.*供应商资格.*已在途的货不能因此放行.*证照—事件矩阵未发布（待企业确认，Q09）/s);
  assert.equal(receiptBatches(expired,rcv).length,0);
  assert.equal(act(s,rcv,'execute').docs[rcv].status,'已完成','对照：资格有效时正常收货');
});
test('WP-FIX PUR-10 U04: 物料合规证照在途过期，收货提交即拦截，不能自动豁免',()=>{
  const {s,rcv}=controlledReceipt('LIC');
  const late=structuredClone(s);late.accessDate='2026-11-01';
  assert.throws(()=>act(late,rcv,'submit',maker),/资格复核未通过.*物料合规证照.*证照尚未生效或已过期/s);
  assert.equal(act(s,rcv,'submit',maker).docs[rcv].status,'待审核','对照：证照有效时可提交');
});
test('WP-FIX PUR-10b U04: 已发布证照—事件矩阵允许隔离接收时，须明确依据和异常责任人，执行后批次冻结并留待处理异常',()=>{
  let {s,rcv}=receiptTask(matrix(seed(modules),{supplierQualification:'隔离接收',materialLicense:'拦截'}),10,'F2-ISO');
  s=expireSupplierLicence(s);
  assert.throws(()=>act(s,rcv,'submit',maker),/按证照—事件矩阵可隔离接收，须提交明确依据并指定异常责任人/);
  assert.throws(()=>act(s,rcv,'submit',maker,{qualificationIsolation:{basis:'TEST 依据',owner:''}}),/明确依据并指定异常责任人/);
  s=act(s,rcv,'submit',maker,{qualificationIsolation:{basis:'TEST 供方证照续期在办，质量部隔离待判',owner:'陈敏'}});
  s=act(approveAll(s,rcv),rcv,'execute');
  const d=s.docs[rcv],[batch]=receiptBatches(s,rcv);
  assert.equal(d.status,'已完成');assert.ok(batch);
  const hold=s.holds.find(h=>h.batch===batch.id&&h.active&&h.kind==='资格失效隔离');
  assert.ok(hold,'隔离接收的批次须冻结');assert.equal(hold.qty,batch.qty);
  assert.deepEqual([d.exception.owner,d.exception.status,d.exception.origin],['陈敏','待处理','资格失效隔离']);
  assert.deepEqual(d.qualificationIsolation.kinds,['供应商资格']);assert.deepEqual(d.qualificationIsolation.holds,[hold.id]);
  assert.ok(d.qualificationIsolation.failures[0].rule?.id,'隔离依据须引用矩阵版本');
});
test('WP-FIX PUR-10 U04: 矩阵把物料合规证照标为拦截或待企业确认时，过期证照的在途货不能隔离接收',()=>{
  for(const action of ['拦截','待企业确认']){
    const prepared=controlledReceipt('MX'+(action==='拦截'?'B':'P'));
    const s=structuredClone(matrix(prepared.s,{supplierQualification:'隔离接收',materialLicense:action}));s.accessDate='2026-11-01';
    assert.throws(()=>act(s,prepared.rcv,'submit',maker,{qualificationIsolation:{basis:'TEST',owner:'陈敏'}}),action==='拦截'?/物料合规证照失效拦截/:/对「物料合规证照」失效的处理待企业确认（Q09），只能拦截/);
  }
});
test('WP-FIX PUR-10 U04: 证照—事件矩阵须逐项明确处理方式和依据才能发布',()=>{
  assert.throws(()=>matrix(seed(modules),{supplierQualification:'放行'}),/请为「供应商资格」失效选择处理方式/);
  assert.throws(()=>publishConfiguration(seed(modules),{type:'qualificationEventMatrix',key:'发货',name:'TEST',content:{supplierQualification:'拦截',materialLicense:'拦截',basis:'TEST'}}),/只适用于收货事件/);
});

// ── PUR-15 (§14.4 U35) ───────────────────────────────────────────────────────────────────────────────────────────
test('WP-FIX PUR-15 U35: 合规政策的事后备案时限待企业确认时，采购订单提交被拦截并提示',()=>{
  const prId='PR-202609-0001',base=seed(modules),src=base.docs[prId];
  const prep=prepareExistingMaterialCompliance(base,{item:src.lines[0].item,activity:'采购',date:src.date,use:src.fields['用途'],market:src.fields['适用市场'],code:'TEST-F2-PENDING',checks:[{id:'C1',stage:'购前',name:'购前备案',evidence:'TEST',pass:true}],filings:'待企业确认'});
  let s=selectFixtureCompliance(prep.s,prId,{documents:[prep.id],use:src.fields['用途'],market:src.fields['适用市场']});
  s=act(approveAll(act(s,prId,'submit',maker),prId),prId,'execute',executor,{quantities:{L1:20}});
  const po=Object.values(s.docs).find(d=>d.code==='PO'&&d.source===prId).id;
  s=withCommercialConfigurationPreview(selectFixtureCompliance(s,po,{documents:[prep.id],use:s.docs[po].fields['用途'],market:s.docs[po].fields['适用市场']}),modules,po,maker);
  assert.throws(()=>act(withReceiptEvidence(s,modules,po),po,'submit',maker),/采购后备案时限待企业确认，不能办理/);
});
test('WP-FIX PUR-15 U35: 政策未声明事后备案时限时，购后检查项生成无期限任务且不能登记，用户填写的 30 天不被采用',()=>{
  let {s,rcv,cmp}=controlledReceipt('NODEF',{filings:null});
  s=act(approveAll(act(s,rcv,'submit',maker),rcv),rcv,'execute');
  const [task]=complianceFilingTasks(s).filter(t=>t.receipt===rcv);
  assert.ok(task,'购后检查项仍须生成任务');
  assert.deepEqual([task.days,task.due,task.direction,task.compliance],[null,null,'采购',cmp]);
  assert.match(task.deadlineSource,/待企业确认/);
  assert.throws(()=>complianceFilingAction(s,'submit',{task:task.id,eventId:'F2-E1',outcome:'已受理',date:'2026-09-26'},maker),/时限未在已发布合规政策中定义（待企业确认）/);
});
test('WP-FIX PUR-15 U35: 政策声明的事后备案项须有标识、名称、正整数时限和依据',()=>{
  for(const filings of [[{id:'X',name:'备案',days:0,basis:'TEST'}],[{id:'X',name:'',days:3,basis:'TEST'}],[{id:'X',name:'备案',days:3,basis:'TEST'},{id:'X',name:'重复',days:5,basis:'TEST'}],'三日'])
    assert.throws(()=>publishPolicy(seed(modules),{code:'TEST-F2-BAD',filings}),/事后备案/,JSON.stringify(filings));
});

// ── QA-01 / UI-05 ───────────────────────────────────────────────────────────────────────────────────────────────
function failedFinishedGoods(){
  let {s,report}=completeDemoReport(seed(modules),modules,{prefix:'F2-QA01'});
  const fin=Object.values(s.docs).find(d=>d.code==='FIN'&&d.fields['来源批']===report).id;
  s=act(approveAll(act(withMrpGateReady(withProductionRouteEvidence(s,modules,fin),modules,fin),fin,'submit',maker),fin),fin,'execute');
  const qc=Object.values(s.docs).find(d=>d.code==='QC'&&d.source===fin).id;
  s=withInspectionEvidence(s,modules,qc);
  s=save(s,modules,qc,{lines:s.docs[qc].lines.map(l=>({...l,result:Number(l.high)+1000}))},maker);
  s=act(approveAll(act(s,qc,'submit',maker),qc),qc,'execute');
  return {s,qc,mrb:Object.values(s.docs).find(d=>d.code==='MRB'&&d.source===qc).id,batch:s.docs[qc].fields['批次']};
}
test('WP-FIX QA-01: 成品检验不合格派生的处置单不预设让步、启用遏制契约；让步缺安全结论在提交时拦截',()=>{
  let {s,mrb,batch}=failedFinishedGoods();const d=s.docs[mrb],b=s.batches.find(x=>x.id===batch);
  assert.deepEqual([d.fields['处置方式'],d.fields['让步安全结论'],d.fields['风险依据'],d.fields['原因'],d.fields['处置数量']],['','','','',b.qty]);
  assert.equal(d.fields['放行数量'],undefined);assert.equal(d.containmentContractVersion,1);
  const concession={处置方式:'让步',原因:'TEST 粘度偏低',限定客户:'华北食品配料有限公司',风险依据:'TEST 风险评估'};
  s=withReceiptEvidence(save(s,modules,mrb,{fields:concession},maker),modules,mrb);
  assert.throws(()=>act(s,mrb,'submit',maker),/未完成安全评估或涉及禁售安全问题，不能让步/);
  assert.throws(()=>act(save(s,modules,mrb,{fields:{让步安全结论:'涉及禁售安全问题'}},maker),mrb,'submit',maker),/不能让步/);
  s=save(s,modules,mrb,{fields:{让步安全结论:'不涉及禁售安全问题'}},maker);
  s=act(s,mrb,'submit',maker);
  assert.ok(s.holds.some(h=>h.source===mrb&&h.batch===batch&&h.active&&h.kind==='质量偏差遏制'),'派生处置单送审时冻结遏制范围');
  s=act(approveAll(s,mrb),mrb,'execute');
  assert.deepEqual([s.batches.find(x=>x.id===batch).quality,s.batches.find(x=>x.id===batch).customer],['让步放行','华北食品配料有限公司']);
});
test('WP-FIX QA-01: 已送审的让步在批准和执行时仍复核安全结论、限定客户和风险依据',()=>{
  let s=seed(modules);const id='MRB-202609-0001';
  s=save(s,modules,id,{fields:{限定客户:'华北食品配料有限公司',让步安全结论:'不涉及禁售安全问题'}},maker);
  s=act(withReceiptEvidence(s,modules,id),id,'submit',maker);
  for(const [key,pattern] of [['让步安全结论',/安全结论/],['限定客户',/限定客户/],['风险依据',/风险评估依据/]]){
    const tampered=structuredClone(s);tampered.docs[id].fields[key]='';
    assert.throws(()=>act(tampered,id,'approve',reviewer),pattern,key);
  }
});
test('WP-FIX UI-05: 演示处置单让步但限定客户和安全结论为空，提交即被拦截，不再两级审批后才由执行员报错',()=>{
  const s=seed(modules),id='MRB-202609-0001',d=s.docs[id];
  assert.deepEqual([d.fields['处置方式'],d.fields['限定客户'],d.fields['让步安全结论']],['让步','','']);
  assert.match(d.fields['原因'],/^SIM-/);assert.match(d.fields['风险依据'],/^SIM-/,'演示依据带 SIM 标记，不冒充业务证据');
  assert.throws(()=>act(s,id,'submit',maker),/安全结论/);
  assert.throws(()=>act(save(s,modules,id,{fields:{让步安全结论:'不涉及禁售安全问题'}},maker),id,'submit',maker),/让步须明确限定客户/);
});
test('WP-FIX UI-05: 新建处置单不默认处置方式，原因与风险依据不预填',()=>{
  const made=create(seed(modules),modules,'MRB',maker),d=made.s.docs[made.id];
  assert.deepEqual([d.fields['处置方式'],d.fields['原因'],d.fields['风险依据'],d.fields['让步安全结论']],['','','','']);
});

// ── QA-03 / QA-12 (§14.4 U11、U14) ───────────────────────────────────────────────────────────────────────────────
const plan='PLAN-202609-0001';
function weighed(state,{qty,unit,planned,scale,lines}={}){
  let s=act(approveAll(act(withMrpGateReady(withProductionRouteEvidence(state,modules,plan),modules,plan),plan,'submit',maker),plan),plan,'execute');
  const issue=Object.values(s.docs).find(d=>d.code==='ISS'&&d.source===plan).id;
  s=act(approveAll(act(withProductionRouteEvidence(s,modules,issue),issue,'submit',maker),issue),issue,'execute');
  s=act(s,issue,'confirmIssueReceipt',maker,{requestId:'F2-ISS-'+ ++request,reason:'核对'});
  const report=Object.values(s.docs).find(d=>d.code==='EXEC'&&d.source===plan).id,line=s.docs[report].lines[0];
  const rows=lines||[{...line,qty,output:qty*0.75,...(unit?{unit}:{}),...(planned!==undefined?{planned}:{})}];
  const total=rows.reduce((n,row)=>n+row.qty,0);
  s=save(s,modules,report,{fields:{实际用罐开始时间:'2026-10-01T08:00',实际用罐结束时间:'2026-10-01T20:00',实投数量:total,称量数量:total,工序产出量:total*0.75,...(scale?{秤号:scale}:{})},lines:rows},maker);
  s=approveAll(act(withProductionRouteEvidence(s,modules,report),report,'submit',maker),report);
  return {s,report};
}
const submitWeighing=(s,report)=>act(s,report,'submitWeighing',executor,{requestId:'F2-W-'+ ++request,reason:'称量已核对'});
const withoutTolerance=s=>{s=structuredClone(s);s.configuration=s.configuration.filter(r=>r.type!=='weighingTolerance');return s;};
test('WP-FIX QA-03 U11: 没有已发布称量容差（旧存档未配置）时投前称量拦截并提示待企业确认',()=>{
  const {s,report}=weighed(withoutTolerance(seed(modules)),{qty:80});
  assert.throws(()=>submitWeighing(s,report),/没有已发布的称量容差（待企业确认，Q08）/);
});
test('WP-FIX QA-03 U11: 称量容差标记待企业确认时拦截；按 SIM 容差配置可走通且称量依据记录计划量与容差',()=>{
  const pending=seed(modules);pending.configuration.find(r=>r.type==='weighingTolerance').content.tolerancePercent='待企业确认';
  const blocked=weighed(pending,{qty:80});
  assert.throws(()=>submitWeighing(blocked.s,blocked.report),/容差或分度比例待企业确认（Q08）/);
  const ok=weighed(seed(modules),{qty:80}),basis=submitWeighing(ok.s,ok.report).docs[ok.report].weighingReview.basis;
  assert.deepEqual(basis.items.map(row=>[row.item,row.planned,row.weighed,row.tolerance]),[['葡萄糖',80,80,1.6]]);
  assert.match(basis.items[0].source,/配方快照/);assert.equal(basis.scale.id,'SC-01');
});
test('WP-FIX QA-03 U11: 超差判定用本次计划投料量；计划量超过工单批准用量被拦截',()=>{
  const short=weighed(seed(modules),{qty:70,planned:80});
  assert.throws(()=>submitWeighing(short.s,short.report),/称量超差：物料 葡萄糖 计划量 80 kg（本次报工批准计划量），容差 ±1.6 kg，实称 70 kg/);
  const over=weighed(seed(modules),{qty:100,planned:150});
  assert.throws(()=>submitWeighing(over.s,over.report),/本次计划投料量 150 kg 加已投 0 kg 超过工单批准用量 100 kg/);
});
test('WP-FIX QA-03 U14: 秤量程不覆盖称量值，或秤分度与称量容差不适配，均不能作为投料依据',()=>{
  const range=weighed(seed(modules),{qty:0.05,planned:0.05});
  assert.throws(()=>submitWeighing(range.s,range.report),/称量 0.05 kg 超出秤 SC-01 的量程 0.2–300 kg/);
  const fine=weighed(seed(modules),{qty:0.005,planned:0.005,scale:'SC-MICRO-01'});
  assert.throws(()=>submitWeighing(fine.s,fine.report),/秤 SC-MICRO-01 分度 0.0001 kg 与称量容差 0.0001 kg 不适配/);
  const unknown=weighed(seed(modules),{qty:80,scale:'SC-UNKNOWN'});
  assert.throws(()=>submitWeighing(unknown.s,unknown.report),/秤 SC-UNKNOWN 没有已发布的量程与分度（待企业确认，Q08）/);
});
test('WP-FIX QA-12 U14: 以 t 计量的投料行按计量规则换算，换算快照随送审冻结，过账 80 kg',()=>{
  let {s,report}=weighed(seed(modules),{qty:0.08,unit:'t',planned:0.08});
  const line=s.docs[report].lines[0];
  assert.deepEqual([line.unit,line.unitFactor],['t',1000]);assert.ok(line.unitRule&&line.unitVersion,'换算规则版本快照');
  assert.deepEqual(s.docs[report].snapshot.lines[0].unitRule,line.unitRule,'换算快照随送审冻结');
  s=submitWeighing(s,report);
  s=act(s,report,'reviewWeighing',reviewer,{requestId:'F2-WR',reason:'一致',reviewedAt:'2026-10-01T07:55'});
  s=act(s,report,'submitProcess',executor,{requestId:'F2-P',reason:'过程'});
  s=act(s,report,'reviewProcess',reviewer,{requestId:'F2-PR',reason:'同意',reviewedAt:'2026-10-01T20:05'});
  s=act(s,report,'execute');
  assert.equal(s.workOrders[plan].used,80);
  assert.equal(s.genealogy.find(e=>e.to===report).qty,80,'追溯边按 kg 记录');
});
test('WP-FIX QA-12 U14: 同一报工混用计量单位被拒，表头数量须与明细同单位',()=>{
  const base=seed(modules),line=base.docs[Object.keys(base.docs).find(k=>k.startsWith('EXEC-'))].lines[0];
  const {s,report}=weighed(base,{lines:[{...line,id:'L1',qty:40,output:30,planned:40},{...line,id:'L2',qty:40,output:30,unit:'g',planned:40}]});
  assert.throws(()=>submitWeighing(s,report),/同一报工的投料明细须使用同一计量单位/);
});

// ── Configuration plumbing shared by PUR-10/PUR-10b and QA-03 ───────────────────────────────────────────────────
test('WP-FIX PUR-10b/QA-03: 三类企业参数配置可在业务规则分区维护，发布前列出受影响的收货或报工单',()=>{
  for(const type of ['qualificationEventMatrix','weighingTolerance','weighingScale']){
    assert.ok(configurationTypes.some(row=>row.key===type),type);assert.equal(configSectionFor(type),'rules',type);
  }
  const s=seed(modules),tolerance=s.configuration.find(r=>r.type==='weighingTolerance');
  assert.match(tolerance.evidence,/SIM/);assert.equal(tolerance.sourceConfirmed,false,'演示称量参数标注未经企业确认');
  const impact=configurationImpact(s,tolerance);
  assert.ok(impact.open.some(id=>s.docs[id]?.code==='EXEC'),'称量容差发布前须列出未完成的报工单');
  assert.ok(impact.open.every(id=>s.docs[id]?.code==='EXEC'));
});
test('WP-FIX PUR-15 U35: 严格合规记录的购后检查项不再要求填写时限，时限以已发布政策为准',()=>{
  const prId='PR-202609-0001',base=seed(modules),src=base.docs[prId];
  const prep=prepareExistingMaterialCompliance(base,{item:src.lines[0].item,activity:'采购',date:src.date,use:src.fields['用途'],market:src.fields['适用市场'],code:'TEST-F2-NODAYS',checks:[{id:'C1',stage:'购前',name:'购前备案',evidence:'TEST',pass:true},{id:'C2',stage:'购后',name:'购后备案',evidence:'TEST',pass:false}],filings:[{id:'POST-3D',name:'购后三日备案',days:3,basis:'TEST'}]});
  assert.equal(prep.s.docs[prep.id].status,'已完成');
  assert.deepEqual(prep.s.docs[prep.id].ruleCheck.post.map(row=>[row.line,row.deadline]),[['C2','按已发布合规政策']]);
});

// ── 独立复核第 1 轮（WP-FIX F2 review r1）─────────────────────────────────────────────────────────────────────────
// QA-03：本次计划投料量留空时，计划值取工单配方快照按工单计划数量折算（配方基准产量已知）；工单批准用量是发料上限（U10：
// 发料 100、实投 80、线边 20 是正常情形）。系统不知道的比例不按 1:1 默认（§7.1）：配方快照缺基准产量时拦截，要求填写
// 经批准的本次计划投料量。
test('WP-FIX QA-03 U11 r1: 本次计划投料量留空时按配方基准产量折算计划值，不按 1:1 默认',()=>{
  const base=seed(modules);assert.equal(base.docs[plan].recipeSnapshot.fields['基准产量'],100,'前置：演示期初配方基线声明基准产量（SIM）');
  const ok=weighed(base,{qty:80}),basis=submitWeighing(ok.s,ok.report).docs[ok.report].weighingReview.basis;
  assert.deepEqual(basis.items.map(row=>[row.item,row.planned,row.weighed,row.source]),[['葡萄糖',80,80,'配方快照按工单计划数量折算（扣除本工单已投）']]);
  // 配方快照基准产量 200、工单计划 100：计划值 80×100/200 = 40 kg，称 80 kg 超差。
  const scaled=weighed(base,{qty:80});scaled.s.workOrders[plan].recipe.fields['基准产量']=200;
  assert.throws(()=>submitWeighing(scaled.s,scaled.report),/计划量 40 kg（配方快照按工单计划数量折算（扣除本工单已投）），容差 ±0.8 kg，实称 80 kg/);
});
test('WP-FIX QA-03 U11 r1: 配方快照缺基准产量时不按 1:1 取配方行，拦截并要求填写本次计划投料量；填写后按该值判定',()=>{
  const {s,report}=weighed(seed(modules),{qty:80});
  const unknown=structuredClone(s);delete unknown.workOrders[plan].recipe.fields['基准产量'];
  assert.throws(()=>submitWeighing(unknown,report),/工单配方快照缺少基准产量（或工单计划数量），不能按比例确定物料 葡萄糖 的计划投料量（不按 1:1 默认）；请在报工明细填写经批准的本次计划投料量/);
  const stated=weighed(seed(modules),{qty:80,planned:80});delete stated.s.workOrders[plan].recipe.fields['基准产量'];
  assert.equal(submitWeighing(stated.s,stated.report).docs[stated.report].weighingReview.basis.items[0].source,'本次报工批准计划量','填写本次计划投料量后以工单批准用量为上限判定');
  const neither=weighed(seed(modules),{qty:80,planned:80});delete neither.s.workOrders[plan].recipe.fields['基准产量'];neither.s.workOrders[plan].approvedMaterials=[];
  assert.throws(()=>submitWeighing(neither.s,neither.report),/也没有该物料的工单批准用量，无法核对本次计划投料量的上限/);
});
// PUR-10：物料合规证照按收货单自己的业务日期复核，而不是订单日；不依赖系统控制日（accessDate 未设置）。
test('WP-FIX PUR-10 U04 r1: 证照在订单日有效、收货业务日已过期（未设控制日）时，按收货日复核并拦截',()=>{
  let {s,rcv,po}=controlledReceipt('RDATE');
  assert.equal(s.accessDate,undefined,'前置：未设置系统控制日');assert.equal(s.docs[po].date,'2026-09-25');
  const late=save(s,modules,rcv,{fields:{业务日期:'2026-11-05'}},maker);assert.equal(late.docs[rcv].date,'2026-11-05');
  assert.throws(()=>act(late,rcv,'submit',maker),/收货日 2026-11-05 资格复核未通过（物料合规证照：证照尚未生效或已过期/);
  assert.equal(act(save(s,modules,rcv,{fields:{业务日期:'2026-10-30'}},maker),rcv,'submit',maker).docs[rcv].status,'待审核','对照：收货日证照仍有效时可提交');
});
// PUR-15：事后备案期限从本事件（收货）日期计时，不从订单日计时。
test('WP-FIX PUR-15 U35 r1: 收货业务日晚于订单日时，购后三日备案从收货日起算',()=>{
  let {s,rcv,po}=controlledReceipt('FDATE');
  s=save(s,modules,rcv,{fields:{业务日期:'2026-09-28'}},maker);assert.equal(s.docs[po].date,'2026-09-25');
  s=act(approveAll(act(s,rcv,'submit',maker),rcv),rcv,'execute');
  const tasks=complianceFilingTasks(s).filter(t=>t.receipt===rcv);
  assert.deepEqual(tasks.map(t=>[t.receivedOn,t.days,t.due]),[['2026-09-28',3,'2026-10-01']]);
});
// PUR-15：政策未声明事后备案要求、购后检查项也没有时，管制物料的收货仍须留下无期限、标注待企业确认的任务，不得静默无任务。
test('WP-FIX PUR-15 U35 r1: 政策未声明事后备案、合规记录也无购后检查项时，收货生成待企业确认的无期限任务',()=>{
  let {s,rcv}=controlledReceipt('NOCHK',{filings:null,checks:[{id:'CHECK1',stage:'购前',name:'购前备案',evidence:'TEST 回执',pass:true}]});
  s=act(approveAll(act(s,rcv,'submit',maker),rcv),rcv,'execute');
  const tasks=complianceFilingTasks(s).filter(t=>t.receipt===rcv);
  assert.equal(tasks.length,1,'未声明备案要求的管制物料收货须留下待企业确认任务');
  assert.deepEqual([tasks[0].direction,tasks[0].days,tasks[0].due],['采购',null,null]);assert.match(tasks[0].deadlineSource,/待企业确认/);
  assert.match(tasks[0].name,/未声明/);
});
// PUR-15 兼容：严格契约下政策未声明备案时，任务标识仍为 收货|行|合规记录|检查项（与 F2 前相同），旧存档的备案登记仍能挂上任务。
test('WP-FIX PUR-15 U35 r1: 政策未声明备案时任务标识沿用 F2 前格式，旧存档的备案登记仍对应原任务',()=>{
  let {s,rcv,cmp}=controlledReceipt('LEGACYID',{filings:null});
  s=act(approveAll(act(s,rcv,'submit',maker),rcv),rcv,'execute');
  const [task]=complianceFilingTasks(s).filter(t=>t.receipt===rcv),line=s.docs[rcv].lines[0];
  assert.equal(task.id,[rcv,line.id,cmp,'CHECK2'].join('|'));
});
// UI-05：派生（makeDoc 非空模板）或旧存档补字段得到的处置单，原因与风险依据也不预填“业务记录已核对”。
test('WP-FIX UI-05 r1: 派生处置单与旧存档补字段的处置单模板，原因与风险依据不预填',()=>{
  const m=modules.find(row=>row.code==='MRB'),fields=headers(m);
  assert.deepEqual([fields['原因'],fields['风险依据'],fields['处置方式']],['','','']);
  const s=seed(modules),child=derived(s,modules,s.docs['QC-202609-0001']||Object.values(s.docs).find(d=>d.code==='QC'),'MRB');
  assert.deepEqual([child.fields['原因'],child.fields['风险依据']],['','']);
});
// QA-12：投料行单位在送审时按计量规则换算并冻结；没有规则的单位在送审时即被拒绝，不等到称量或执行。
test('WP-FIX QA-12 U14 r1: 投料行使用没有计量规则的单位时，报工送审即被拒绝',()=>{
  let s=act(approveAll(act(withMrpGateReady(withProductionRouteEvidence(seed(modules),modules,plan),modules,plan),plan,'submit',maker),plan),plan,'execute');
  const report=Object.values(s.docs).find(d=>d.code==='EXEC'&&d.source===plan).id,line=s.docs[report].lines[0];
  s=save(s,modules,report,{fields:{实际用罐开始时间:'2026-10-01T08:00',实际用罐结束时间:'2026-10-01T20:00',实投数量:50,称量数量:50,工序产出量:40},lines:[{...line,qty:50,output:40,unit:'L'}]},maker);
  assert.throws(()=>act(withProductionRouteEvidence(s,modules,report),report,'submit',maker),/投料物料 葡萄糖 的单位「L」没有有效计量换算规则/);
});
// PUR-10b：隔离接收请求缺依据或责任人时给出该请求本身的提示（与“须提交依据”的提示区分）。
test('WP-FIX PUR-10b U04 r1: 提交的隔离接收请求缺责任人时，提示请求须填写明确依据并指定异常责任人',()=>{
  let {s,rcv}=receiptTask(matrix(seed(modules),{supplierQualification:'隔离接收',materialLicense:'拦截'}),10,'F2-ISO-R1');
  s=expireSupplierLicence(s);
  assert.throws(()=>act(s,rcv,'submit',maker,{qualificationIsolation:{basis:'TEST 依据',owner:''}}),/^\w*Error: 资格失效隔离接收须填写明确依据并指定异常责任人$/);
});
