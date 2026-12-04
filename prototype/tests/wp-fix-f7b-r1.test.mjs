import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import * as store from '../src/erp-store.mjs';
import {demoSeed} from '../src/demo-state.mjs';
import {prepareStock,stockControl} from '../src/domain/inventory.mjs';
import * as assets from '../src/domain/assets.mjs';
import * as processLoss from '../src/domain/process-loss.mjs';
import {costInputs} from '../src/domain/production.mjs';
import * as quality from '../src/domain/quality.mjs';
import * as releaseControls from '../src/domain/stock-release-controls.mjs';
import * as lifecycle from '../src/domain/work-order-lifecycle.mjs';
import {recallQuantityBalance} from '../src/domain/recall.mjs';
import {configurationFingerprint} from '../src/domain/configuration-rules.mjs';
import {salesAction} from '../src/domain/sales.mjs';
import {withBusinessSubmissionEvidence,withJointConfirmation} from './helpers/business-acceptance-fixture.mjs';
import {withProductionRouteEvidence} from './helpers/production-route-fixture.mjs';
import {withInspectionEvidence} from './helpers/inspection-fixture.mjs';
import {withReceiptEvidence} from './helpers/receipt-fixture.mjs';
import {withMrpGateReady} from './helpers/mrp-fixture.mjs';
import {withAssetAcceptance} from './helpers/asset-acceptance-fixture.mjs';
import {withRecallScopeApproval,withRecallClosePrerequisites} from './helpers/recall-fixture.mjs';

const {assetAcceptanceAction,assetAcceptanceBlock,ASSET_ACCEPTANCE_ENTRY}=assets,{processLossAction,processLossBlock,PROCESS_LOSS_ENTRY}=processLoss;
const {qualitativeResults,inspectionResultInput,validateInspection}=quality,{shipmentQualityDocuments,FEFO_REASON_LABEL}=releaseControls;
const {workOrderLifecycleAction,workOrderLifecycleChoices}=lifecycle;
// WP-FIX F7b review round 1: findings of the independent review of F7b. Page entries for the steps F7b made mandatory
// (CST-04 损耗判定, CST-10 直接转固验收, QA-15 工单完工/关闭/中止), shipment FEFO default and the page field for the FEFO
// reason (QA-10), qualitative results on the inspection line editor and the market layer from the work order's sales
// orders (QA-09, U30), and tests for guards that survived mutation (QA-08 R7/R8, SAL-12 R11, QA-10 R9; R6, R12, R15–R17).
const modules=JSON.parse(fs.readFileSync(new URL('../src/modules.json',import.meta.url)));
const {seed,save,create,users}=store,[maker,reviewer,executor]=users,id=c=>c+'-202609-0001';
const cmd=(s,k,a,u=executor,v={})=>store.command(s,modules,k,a,u,v);
const edit=(s,k,fields,lines)=>save(s,modules,k,{fields,...lines?{lines}:{}},maker);
const child=(s,k,c)=>Object.values(s.docs).filter(d=>d.source===k&&d.code===c).at(-1)?.id;
const source=file=>fs.readFileSync(new URL('../src/'+file,import.meta.url),'utf8');
import {pageSource} from './helpers/source-ast.mjs';
function approve(s,k){
  s=withProductionRouteEvidence(s,modules,k);if(s.docs[k]?.code==='EXEC'&&!s.docs[k].fields['实际用罐开始时间'])s=edit(s,k,{实际用罐开始时间:'2026-10-01T08:00',实际用罐结束时间:'2026-10-01T20:00'});
  s=withInspectionEvidence(withReceiptEvidence(s,modules,k),modules,k);s=withBusinessSubmissionEvidence(s,modules,k);s=cmd(s,k,'submit',maker);
  while(s.docs[k].status==='待审核'){const p=s.docs[k].approvalPlan;s=cmd(s,k,'approve',users.find(u=>u.id===p.steps[p.index]));}return s;
}
function run(s,k,{acceptAsset=true}={}){
  s=approve(s,k);
  if(s.docs[k]?.code==='EXEC'){const at=s.docs[k].fields['称量时间'],reviewedAt=new Date(new Date(at+':00Z').getTime()+300000).toISOString().slice(0,16),processAt=new Date(new Date(s.docs[k].fields['实际用罐结束时间']+':00Z').getTime()+300000).toISOString().slice(0,16);
    s=cmd(s,k,'submitWeighing',executor,{requestId:'R1-W-'+k,reason:'称量核对'});s=cmd(s,k,'reviewWeighing',reviewer,{requestId:'R1-WR-'+k,reason:'独立复核',reviewedAt});
    s=cmd(s,k,'submitProcess',executor,{requestId:'R1-P-'+k,reason:'过程核对'});s=cmd(s,k,'reviewProcess',reviewer,{requestId:'R1-PR-'+k,reason:'同意转序',reviewedAt:processAt});}
  if(acceptAsset)s=withAssetAcceptance(s,k);s=cmd(withJointConfirmation(s,k),k,'execute');
  if(s.docs[k]?.code==='ISS'&&s.docs[k].status==='待领料签收')s=cmd(s,k,'confirmIssueReceipt',maker,{requestId:'R1-ISS-'+k,reason:'车间签收'});
  return s;
}
function reported(s=seed(modules)){s=run(s,id('PLAN'));s=run(s,child(s,id('PLAN'),'ISS'));const ex=child(s,id('PLAN'),'EXEC');s=run(s,ex);return {s,report:ex,fin:child(s,ex,'FIN')};}
function produced(){const r=reported();let s=run(r.s,r.fin);s=edit(s,id('ALLOC'),{费用池:700},[{id:'L1',object:id('PLAN'),driver:1,amount:700}]);return {...r,s:run(s,id('ALLOC'))};}

// ---------- CST-04 / CST-10 / QA-15：强制步骤须有页面入口 ----------
test('CST-04 (WP-FIX F7b R1) 完工损耗判定有页面入口：成本拦截提示指向入口，授权审核员可在完工单详情办理',()=>{
  const {s,fin}=produced();
  assert.ok(costInputs(s,id('PLAN'),'2026-09').sourceGap.includes(PROCESS_LOSS_ENTRY),'拦截提示须指明可办理的页面入口');
  assert.equal(processLossBlock(s,s.docs[fin],reviewer),'','授权审核员可以判定');
  assert.match(processLossBlock(s,s.docs[fin],maker),/授权审核员/);assert.match(processLossBlock(s,s.docs[fin],executor),/授权审核员/);
  const judged=processLossAction(s,{finish:fin,normal:20,abnormal:0,reason:'页面判定',requestId:'R1-LOSS'},reviewer);
  assert.match(processLossBlock(judged,judged.docs[fin],reviewer),/已判定/);
  // WP-04 R2: the page is main.jsx and the files split from it (helpers/source-ast.mjs pageTree/pageSource).
  const panel=source('ProductionControlPanel.jsx'),main=pageSource();
  assert.match(panel,/processLossAction\(/);assert.match(panel,/processLossBlock\(/);assert.match(main,/<ProductionControlPanel /,'单据详情页渲染生产控制入口');
});
test('U27 (WP-FIX CST-10 R1) 直接转固验收登记有页面入口：执行拦截提示指向入口，独立执行人可在转固单详情登记',()=>{
  const s=approve(seed(modules),id('FA')),d=s.docs[id('FA')];
  assert.throws(()=>cmd(s,id('FA'),'execute'),new RegExp(ASSET_ACCEPTANCE_ENTRY.replace(/[「」]/g,'.')));
  assert.equal(assetAcceptanceBlock(s,d,executor),'');assert.match(assetAcceptanceBlock(s,d,maker),/执行岗位/);
  const accepted=assetAcceptanceAction(s,{document:id('FA'),date:'2026-09-24',evidence:'开箱验收单 A',readyDate:'2026-09-25',readyEvidence:'试运行记录 B',requestId:'R1-ACC'},executor);
  assert.match(assetAcceptanceBlock(accepted,accepted.docs[id('FA')],executor),/已登记/);
  assert.match(source('ProductionControlPanel.jsx'),/assetAcceptanceAction\(/);
});
test('QA-15 (WP-FIX F7b R1) 工单完工、关闭、异常中止有页面入口，按岗位列示可办理动作',()=>{
  const {s}=produced(),plan=s.docs[id('PLAN')];
  const forExecutor=workOrderLifecycleChoices(s,plan,executor),forReviewer=workOrderLifecycleChoices(s,plan,reviewer);
  assert.deepEqual(forExecutor.map(c=>[c.action,c.block]),[['complete','']]);
  assert.deepEqual(forReviewer.map(c=>c.action),['close','abort']);assert.match(forReviewer.find(c=>c.action==='close').block,/已完工或异常中止/);
  assert.equal(forReviewer.find(c=>c.action==='abort').block,'');
  assert.deepEqual(workOrderLifecycleChoices(s,plan,maker),[]);
  const stopped=workOrderLifecycleAction(s,{order:plan.id,action:'abort',reason:'设备故障',requestId:'R1-AB'},reviewer);
  assert.deepEqual(workOrderLifecycleChoices(stopped,stopped.docs[plan.id],reviewer).map(c=>c.action),['close']);
  assert.match(source('ProductionControlPanel.jsx'),/workOrderLifecycleAction\(/);
});
test('QA-15 (WP-FIX F7b R1, R17) 已关闭的工单不能再办理完工入库',()=>{
  const {s,fin}=reported(),closed=structuredClone(s);closed.workOrders[id('PLAN')].lifecycle={status:'已关闭',history:[]};
  assert.throws(()=>run(closed,fin),/工单已关闭，不能再办理完工入库/);
  const completed=structuredClone(s);completed.workOrders[id('PLAN')].lifecycle={status:'已完工',history:[]};
  assert.equal(run(completed,fin).docs[fin].status,'已完成','已完工的工单仍可完成在途完工入库');
});

// ---------- QA-10 发货默认批次先到期先出；页面可填跳过原因 ----------
function shipmentFefoState(){
  const s=seed(modules),fg=s.batches.find(b=>b.id==='FG20260901');fg.expires='2027-09-30';
  const early={...structuredClone(fg),id:'FG-EARLY',expires:'2027-03-31',ranges:undefined,rangeEnd:undefined};s.batches.push(early);prepareStock(s,early);return s;
}
test('QA-10 (WP-FIX F7b R1) 由订单生成发货时默认批次取同组织最早到期的可用批次，执行时不再要求跳过原因',()=>{
  const s=shipmentFefoState(),so=s.docs[id('SO')];
  assert.equal(store.defaultShipmentBatch(s,so,'生物多糖A',10,'2026-09-25'),'FG-EARLY');
  const other=structuredClone(s);other.batches.find(b=>b.id==='FG-EARLY').org='其他组织';
  assert.equal(store.defaultShipmentBatch(other,other.docs[id('SO')],'生物多糖A',10,'2026-09-25'),'FG20260901','其他组织的批次不参与排序');
});
test('QA-10 (WP-FIX F7b R1) 领料与发货明细行有“跳过先到期原因”栏，拦截提示指明该栏',()=>{
  for(const kind of ['issue','shipping'])assert.ok(store.schema[kind].some(([key,label])=>key==='fefoReason'&&label===FEFO_REASON_LABEL),kind+' 明细行可填写跳过原因');
  let s=seed(modules);const rm=s.batches.find(b=>b.id==='RM20260901');rm.expires='2027-06-30';
  const early={...structuredClone(rm),id:'RM-EARLY',expires:'2026-12-31',ranges:undefined,rangeEnd:undefined};s.batches.push(early);prepareStock(s,early);
  s=run(s,id('PLAN'));const issue=child(s,id('PLAN'),'ISS');s=edit(s,issue,{},[{...s.docs[issue].lines[0],batch:'RM20260901'}]);
  assert.throws(()=>run(s,issue),new RegExp('在明细行「'+FEFO_REASON_LABEL+'」'));
});
test('QA-10 (WP-FIX F7b R1, R9) 先到期先出只比较同组织批次：其他组织更早到期的批次不要求填写原因',()=>{
  let s=seed(modules);const rm=s.batches.find(b=>b.id==='RM20260901');rm.expires='2027-06-30';
  const early={...structuredClone(rm),id:'RM-EARLY',org:'其他组织',expires:'2026-12-31',ranges:undefined,rangeEnd:undefined};s.batches.push(early);prepareStock(s,early);
  s=run(s,id('PLAN'));const issue=child(s,id('PLAN'),'ISS');assert.equal(s.docs[issue].lines[0].batch,'RM20260901');
  const done=run(s,issue);assert.equal(done.docs[issue].status,'已完成');assert.equal(done.docs[issue].fefoChoices,undefined);
});

// ---------- QA-09 定性结果页面录入；市场层来自工单的销售订单 ----------
function byProductQc(){
  let {s,fin}=reported();
  s=edit(s,fin,{},[{...s.docs[fin].lines[0],qty:s.docs[fin].lines[0].qty-10},{id:'L2',item:'生物多糖B',outputClass:'副产品',batch:'BY-R1',qty:10,unit:'kg',location:'成品库 C-02'}]);s=run(s,fin);
  return {s,qc:Object.values(s.docs).find(x=>x.code==='QC'&&x.fields['批次']==='BY-R1').id};
}
test('U30 (WP-FIX QA-09 R1) 定性检验项目在页面按受控结果选择录入，检验单可经业务路径执行',()=>{
  const {s,qc}=byProductQc(),lines=s.docs[qc].lines,qual=lines.find(l=>l.item==='致病菌');
  const filled=edit(s,qc,{},lines.map(l=>({...l,result:l.resultType==='定性'?'未检出':98})));
  const done=run(filled,qc);assert.equal(done.docs[qc].status,'已完成');assert.equal(done.docs[qc].lines.find(l=>l.item==='致病菌').result,'未检出');
  assert.deepEqual(inspectionResultInput(qual,'result'),{type:'qualitative',options:qualitativeResults});
  assert.equal(inspectionResultInput(lines.find(l=>l.item==='含量'),'result'),null,'定量项目仍按数值录入');
  // WP-04 R2: the page is main.jsx and the files split from it (helpers/source-ast.mjs pageTree/pageSource).
  assert.match(pageSource(),/inspectionResultInput\(/,'检验明细编辑器按定性结果选择');
});
test('U30 (WP-FIX QA-09 R1, R16) 定性结果只能取受控结果词表',()=>{
  const {s:base,qc}=byProductQc(),s=withInspectionEvidence(base,modules,qc),d=structuredClone(s.docs[qc]);
  d.lines=d.lines.map(l=>({...l,result:l.resultType==='定性'?'随便':98}));
  assert.throws(()=>validateInspection(s,d),/定性检验结果只能为/);
  assert.throws(()=>validateInspection(s,d,{executing:true}),/请填写有效定性检验结果/);
});
test('QA-09 (WP-FIX F7b R1) 完工批次带工单来源销售订单的目标市场，派生检验单适用市场层项目',()=>{
  let {s,fin}=reported();const so=s.docs[id('SO')];so.fields['目标市场']='欧盟';
  s.docs[id('PLAN')].demandAllocations=[{kind:'销售订单',order:so.id,line:so.lines[0].id,customer:so.fields['客户'],qty:10}];
  const rule=s.configuration.find(r=>r.type==='inspection'&&r.content.item==='生物多糖A'&&r.status==='有效');
  rule.content.layers=[{level:'市场',target:'欧盟',tests:[{item:'重金属',method:'ICP',low:0,high:2,unit:'mg/kg'}]}];
  rule.approvedFingerprint=rule.publishedFingerprint=configurationFingerprint(rule); // TEST：模拟市场层已经评审发布
  s=run(s,fin);const batch=s.docs[fin].lines[0].batch,b=s.batches.find(x=>x.id===batch);
  assert.equal(b.market,'欧盟');
  const qc=Object.values(s.docs).filter(x=>x.code==='QC'&&x.fields['批次']===batch&&x.source===fin).at(-1);
  assert.deepEqual(qc.lines.map(l=>l.item),['含量','重金属']);
});

// ---------- QA-08 守恒与在制 ----------
function recalled(s){s=edit(s,id('TRACE'),{批次:'RM20260901',新报告版本:2,改判原因:'复验异常'});return run(s,id('TRACE'));}
test('QA-08 (WP-FIX F7b R1, R7) 召回关闭时校验数量守恒：在库受控量无移动减少时不能关闭',()=>{
  let s=run(seed(modules),id('PLAN'));s=run(s,child(s,id('PLAN'),'ISS'));s=recalled(s);
  s=withRecallClosePrerequisites(withRecallScopeApproval(s,modules,id('TRACE')),modules,id('TRACE'));
  const lost=structuredClone(s),b=lost.batches.find(x=>x.id==='RM20260901');b.qty-=10;prepareStock(lost,b);
  assert.equal(recallQuantityBalance(lost,lost.recalls[0]).balanced,false);
  assert.throws(()=>cmd(lost,id('TRACE'),'closeRecall',reviewer,{reason:'核对',customerEvidence:'无外发',financialEvidence:'无',capaEvidence:'CAPA'}),/召回数量不守恒/);
});
test('QA-08 (WP-FIX F7b R1, R8) 召回范围纳入在制：已投料未完工的报工计入受影响总量',()=>{
  const {s:base,report}=reported(),s=recalled(base),rc=s.recalls[0];
  assert.ok(rc.wipQty>0,'在制数量进入召回范围');assert.deepEqual(rc.wip.map(r=>r.report),[report]);
  assert.equal(rc.affected,rc.controlled+rc.lineSideQty+rc.wipQty+(rc.transitQty||0)+(rc.outsideQty||0)+rc.shipped);
  const b=recallQuantityBalance(s,rc);assert.equal(b.wip,rc.wipQty);assert.equal(b.balanced,true);
});

// ---------- SAL-12 提单数量上限 ----------
test('SAL-12 (WP-FIX F7b R1, R11) 按提单登记的交付数量以提单装运数量为限（单次与累计）',()=>{
  const s=demoSeed(modules),shipment=s.demoScenarios.sales.partialShipment,order=s.docs[shipment].fields['销售订单']||s.docs[shipment].source,line=s.docs[shipment].lines[0].id;
  s.docs['EXPORT-R1']={id:'EXPORT-R1',code:'EXPORT',org:s.organization,date:'2026-09-25',status:'已完成',fields:{订单:order},exportLogistics:{bills:[{number:'BL-R1',shipment,qty:3,issuedOn:'2026-09-26',carrier:'TEST 承运人'}]},controlAssessment:{version:1,decision:'确认',evidenceType:'提单',evidenceId:'X'}};
  const bill=(state,qty,req)=>salesAction(state,'delivery',{shipment,requestId:req,date:'2026-09-26',evidenceType:'提单',evidence:'BL-R1',billNumber:'BL-R1',lines:[{sourceLine:line,qty}]},executor);
  assert.throws(()=>bill(s,4,'R1-BL-4'),/超过提单装运数量 3 kg/);
  const first=bill(s,2,'R1-BL-2a');assert.throws(()=>bill(first,2,'R1-BL-2b'),/超过提单装运数量 3 kg/);
  assert.equal(bill(first,1,'R1-BL-1').deliveries.filter(e=>e.bill?.number==='BL-R1').length,2);
});

// ---------- 其余存活变异 ----------
const plan='PLAN-202609-0001';
const approveProduction=(s,k)=>approve(withMrpGateReady(s,modules,k),k);
function releasedPlanWithIssue(s){s=cmd(approveProduction(s,plan),plan,'execute');const issue=child(s,plan,'ISS');return cmd(cmd(approveProduction(s,issue),issue,'execute'),issue,'confirmIssueReceipt',maker,{requestId:'R1-U-ISS',reason:'核对'});}
function runReport(s,report,{qty,output,tag,start='2026-10-01T08:00',end='2026-10-01T20:00',weighReviewedAt=start.slice(0,11)+'07:55',processReviewedAt=end.slice(0,11)+'20:05'}){
  s=save(s,modules,report,{fields:{实际用罐开始时间:start,实际用罐结束时间:end,实投数量:qty,称量数量:qty,工序产出量:output},lines:[{...s.docs[report].lines[0],qty,output,planned:qty}]},maker);
  s=approveProduction(s,report);s=cmd(s,report,'submitWeighing',executor,{requestId:tag+'-W',reason:'核对'});s=cmd(s,report,'reviewWeighing',reviewer,{requestId:tag+'-WR',reason:'一致',reviewedAt:weighReviewedAt});
  s=cmd(s,report,'submitProcess',executor,{requestId:tag+'-P',reason:'过程'});s=cmd(s,report,'reviewProcess',reviewer,{requestId:tag+'-PR',reason:'同意',reviewedAt:processReviewedAt});return cmd(s,report,'execute');
}
function twoOrders(){
  let s=releasedPlanWithIssue(seed(modules));const first=Object.values(s.docs).find(d=>d.code==='EXEC'&&d.source===plan).id;s=runReport(s,first,{qty:50,output:40,tag:'R1-1'});
  const made=create(s,modules,'EXEC',maker),second=made.id;s=made.s;const fields={...s.docs[first].fields};delete fields['业务日期'];
  s=save(s,modules,second,{fields:{...fields,设备:'发酵罐 T-01',称量时间:'2026-10-01T20:50'},lines:[{...s.docs[first].lines[0],qty:50,output:35}]},maker);
  const tank=s.equipment.find(e=>e.id==='发酵罐 T-01');tank.clean=true;tank.lastClean={useRevision:tank.useRevision||0,actualStart:'2026-10-01T20:10',actualEnd:'2026-10-01T20:30',reviewedAt:'2026-10-01T20:40'};
  s=runReport(s,second,{qty:50,output:35,tag:'R1-2',start:'2026-10-01T21:00',end:'2026-10-02T07:00',weighReviewedAt:'2026-10-01T21:00',processReviewedAt:'2026-10-02T07:00'});
  const other='PLAN-202609-0999';s.docs[other]={...structuredClone(s.docs[plan]),id:other};s.workOrders[other]=structuredClone(s.workOrders[plan]);s.docs[second].fields['工单']=other;
  return {s,first,second,other};
}
function mergeLines(first,second){return [
  {id:'L1',item:'生物多糖A',outputClass:'主产品',batch:'PK-A',qty:25,unit:'kg',location:'成品库 C-02',sources:[{source:first,sourceQty:35,outputQty:25,sampleQty:1,lossQty:9}]},
  {id:'L2',item:'生物多糖A',outputClass:'主产品',batch:'PK-B',qty:25,unit:'kg',location:'成品库 C-02',sources:[{source:first,sourceQty:15,outputQty:15,lossQty:0},{source:second,sourceQty:15,outputQty:10,lossQty:5}]},
  {id:'L3',item:'生物多糖A',outputClass:'主产品',batch:'PK-C',qty:25,unit:'kg',location:'成品库 C-02',sources:[{source:second,sourceQty:35,outputQty:25,lossQty:10}]}];}
const mergeDraft=(s,first,second)=>{const f=Object.values(s.docs).find(d=>d.code==='FIN'&&d.fields['来源批']===first).id;return {s:save(s,modules,f,{fields:{来源批:first,来源数量:100,留样数量:1,损耗数量:24},lines:mergeLines(first,second)},maker),fin:f};};
test('U12 (WP-FIX QA-04 R1, R6) 跨工单合批的来源工单须为同一产品和生产路线',()=>{
  const {s:base,first,second,other}=twoOrders();
  const product=structuredClone(base);product.docs[other].fields['产品']='生物多糖B';
  const a=mergeDraft(product,first,second);assert.throws(()=>cmd(approveProduction(a.s,a.fin),a.fin,'execute'),/同一产品和生产路线/);
  const route=structuredClone(base);route.workOrders[other].route='其他路线';
  const b=mergeDraft(route,first,second);assert.throws(()=>cmd(approveProduction(b.s,b.fin),b.fin,'execute'),/同一产品和生产路线/);
});
test('SAL-14 (WP-FIX F7b R1, R12) 发货剩余效期要求待企业确认时出库被拦截',()=>{
  const s=seed(modules),d={org:s.organization,date:'2026-09-25',fields:{目标市场:'国内'}},b=structuredClone(s.batches.find(x=>x.id==='FG20260901'));
  const pending=structuredClone(s);pending.configuration.find(r=>r.type==='shipmentShelfLife').status='待企业确认';
  assert.throws(()=>shipmentQualityDocuments(pending,d,{},b),/发货剩余效期要求待企业确认，不能出库/);
});
test('U06 (WP-FIX QA-06 R1, R15) 召回冻结不能作为“所在冻结”放行处置',()=>{
  let s=seed(modules);const lot={id:'LOT-R15',item:'葡萄糖',qty:100,unit:'kg',location:'原料库 A-01',org:s.organization,quality:'已放行',freeze:0,cost:100000,account:'1403 原材料',reportVersion:1,inspection:'U06',inspectionExternalId:'U06'};
  s.batches.push(lot);prepareStock(s,lot);s=stockControl(s,{batch:'LOT-R15',start:0,qty:30,reason:'局部冻结'},executor);const hold=s.holds.at(-1).id;
  const made=create(s,modules,'MRB',maker);s=made.s;s=save(s,modules,made.id,{fields:{批次:'LOT-R15',处置数量:10,处置方式:'报废',原因:'局部污染报废',风险依据:'现场判定'},lines:[{id:'L1',batch:'LOT-R15',qty:10,method:'报废',reason:'局部污染'}]},maker);
  s=approve(s,made.id);assert.deepEqual(s.docs[made.id].containment.withinHolds,[hold]);
  const recallHold=structuredClone(s);recallHold.holds.find(h=>h.id===hold).kind='召回冻结';
  assert.throws(()=>cmd(recallHold,made.id,'execute'),/其他冻结控制/,'登记时的冻结若属召回，仍须沿召回业务处理');
});
