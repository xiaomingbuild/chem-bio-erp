import {withProductionRouteEvidence} from './helpers/production-route-fixture.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {seed,users,create,save,command,createRecipeFromTransfer,createPlanFromDemand,lineDefaults} from '../src/erp-store.mjs';
import {researchAction} from '../src/domain/research.mjs';
import {recipeAction,recipeCountersignBlock,previewRecipeSubmissionImpact,recipeSubmissionImpactForView,captureRecipeSubmissionImpact,countersignItems} from '../src/domain/recipe-change.mjs';
import {productionPhysicalSource} from '../src/domain/production-count.mjs';
import {openSalesDemand,validateDemandAllocations} from '../src/domain/demand.mjs';
import {exportAction,exportControlBasis,exportCollectionSummary} from '../src/domain/export-trade.mjs';
import {salesAction} from '../src/domain/sales.mjs';
import {orderChangeAction} from '../src/domain/order-changes.mjs';
import {recordAllowed,resolveUser} from '../src/domain/authorization.mjs';
import {unifiedWorkbenchTasks} from '../src/workbench.mjs';
import {withShipmentWeighingReview,withShipmentTrip} from './helpers/shipment-weighing-fixture.mjs';
import {withReceiptEvidence} from './helpers/receipt-fixture.mjs';
import {prepareExistingMaterialCompliance,publishPolicy,publishMaterial,publishLicense,selectFixtureCompliance} from './helpers/compliance-fixture.mjs';
import {previewDocumentCompliance} from '../src/domain/compliance-configuration.mjs';
import {previewPartnerTradeScope} from '../src/domain/partner-trade-scope.mjs';
import {withCommercialConfigurationPreview} from './helpers/commercial-configuration-fixture.mjs';
import {withMrpGateReady} from './helpers/mrp-fixture.mjs';

// G-GAP-60 package plan-sales-export: F-REC-N05/N07, F-PLAN-N01, F-EXPORT-N05/N06 and the field findings of
// F-RCV-N01, F-SHIP-N02, F-RET-N04/N05.
const modules=JSON.parse(fs.readFileSync(new URL('../src/modules.json',import.meta.url)));
const [maker,reviewer,executor,poster]=users;
const act=(s,id,type,user,values={})=>command(s,modules,id,type,user,values);
const approve=(s,id)=>{s=withCommercialConfigurationPreview(withProductionRouteEvidence(s,modules,id),modules,id,maker);s=withMrpGateReady(s,modules,id);return act(act(s,id,'submit',maker),id,'approve',reviewer);};
const child=(s,parent,code)=>Object.values(s.docs).filter(d=>d.source===parent&&d.code===code).at(-1)?.id;
function prepareItems(s,{items,activity,market,date='2026-09-25'}){const documents={};for(const [index,item] of [...new Set(items)].entries()){const current=(s.published||[]).filter(row=>row.code==='MD'&&row.fields?.['产品']===item).at(-1),use=current?.fields?.['用途']||'食品配料',prepared=prepareExistingMaterialCompliance(s,{item,activity,date,use,market,code:`TEST-${activity}-${index+1}`});s=prepared.s;documents[item]=prepared.id;}return {s,documents};}
// WP-FIX AUD-1-ui-e2e-2（因规则变更更新夹具）：由请购生成的采购订单不带代码默认供应商，采购员在此选择供应商。
function selectLineCompliance(s,id,documents){const d=s.docs[id];s=save(s,modules,id,{...(d.code==='PO'&&!d.fields['供应商']?{fields:{供应商:'东海原料供应有限公司'}}:{}),lines:d.lines.map(line=>({...line,complianceDocuments:[documents[line.item]],...(d.complianceContractVersion===1?{}:{complianceSource:documents[line.item]})}))},maker);if(s.docs[id].complianceContractVersion===1)s=save(s,modules,id,{compliancePreview:previewDocumentCompliance(s,s.docs[id])},maker);if(['PO','SO'].includes(s.docs[id].code)&&s.docs[id].partnerTradeContractVersion===1)s=save(s,modules,id,{partnerTradePreview:previewPartnerTradeScope(s,s.docs[id])},maker);return s;}
function prepareExportCompliance(s){const d=s.docs['SO-202609-0001'],use=d.fields['用途'],market='东南亚',sales=prepareExistingMaterialCompliance(s,{item:d.lines[0].item,activity:'销售',date:d.date,use,market,code:'TEST-EXPORT'});s=publishPolicy(sales.s,{code:'TEST-EXPORT',name:'TEST既有物料分类',activity:'出口',types:['TEST许可'],date:d.date}).s;const current=(s.published||[]).filter(row=>row.code==='MD'&&row.fields?.['产品']===d.lines[0].item).at(-1);s=publishMaterial(s,{item:d.lines[0].item,code:'TEST-EXPORT',activities:['销售','出口'],date:d.date,revision:current.source,use}).s;const licensed=publishLicense(s,{item:d.lines[0].item,activity:'出口',types:['TEST许可'],date:d.date,use,market,number:'TEST-EXPORT-LICENSE'});return {s:licensed.s,document:licensed.id};}
const sign=(failing={})=>countersignItems.map(item=>({item,decision:failing[item]?'不通过':'通过',basis:failing[item]||'GAP60-'+item+'已核对现场条件'}));
// WP-FIX F7a PUR-11 调用方式调整：先卸后检收货送审时登记 TEST 隔离接收许可（本文件 F-RCV-N01 把收货库位改为原料库 A-01）；断言不变。
const unloadIsolation={unloadIsolation:{basis:'TEST-隔离接收许可：普通库位划线隔离',owner:'TEST-质量主管'}};
function run(s,id){
  s=withReceiptEvidence(s,modules,id);
  s=withCommercialConfigurationPreview(s,modules,id,maker);
  s=withMrpGateReady(s,modules,id);
  s=act(s,id,'submit',maker,s.docs[id].code==='RCV'?unloadIsolation:{});
  while(s.docs[id].status==='待审核'){const plan=s.docs[id].approvalPlan;s=act(s,id,'approve',users.find(user=>user.id===plan.steps[plan.index]));}
  if(s.docs[id].code==='PO'&&!s.docs[id].orderDispatch){s=act(s,id,'sendPO',executor);s=act(s,id,'confirmPO',executor,{confirmedDate:s.docs[id].fields['承诺交期'],quantities:Object.fromEntries(s.docs[id].lines.map(line=>[line.id,Number(line.qty)]))});}
  s=withShipmentWeighingReview(s,modules,id,{prefix:'GAP60'});
  s=act(s,id,'execute',executor);
  return s.docs[id]?.status==='待门岗复核'?act(s,id,'reviewShipmentGate',reviewer,{requestId:'GAP60-GATE-'+id,reason:'TEST-门岗核对车辆、铅封与有效出库指令',sealNumber:'GAP60-SEAL-'+id,releaseNumber:'GAP60-RELEASE-'+id,reviewedAt:`${s.docs[id].date}T10:40`}):s;
}
// A completed shipment of a sales order for the given line quantities.
function ship(s,order,quantities,requestId){
  s=act(s,order,'execute',executor,{requestId,quantities});
  const shipment=child(s,order,'SHIP');
  s=selectFixtureCompliance(s,shipment,{use:s.docs[shipment].fields['用途'],market:s.docs[shipment].fields['适用市场']||s.docs[shipment].fields['目标市场']});
  return {s:run(withShipmentTrip(s,modules,shipment,{prefix:requestId}),shipment),shipment};
}
function transferOf(s,project){
  const transfer=s.researchTransfers.find(row=>row.project===project).id;
  for(const [user,evidence] of [[reviewer,'GAP60 质量规格核对'],[executor,'GAP60 生产资源核对'],[poster,'GAP60 研发费用核对']])s=researchAction(s,'reviewTransfer',{id:transfer,decision:'通过',evidence},user).s;
  return {s,transfer};
}
const recipeContent={fields:{路线模板:'发酵工艺',影响结论:'原料、工序、用途与在制影响已核对',基准产量:250,容差:1.5,回用比例:0.2},lines:[{id:'L1',item:'葡萄糖',qty:120,unit:'kg',phase:'配料',loss:2},{id:'L2',item:'玉米淀粉',qty:0.05,unit:'t',phase:'配料',loss:1}]};
// The seed project's approved transfer turns into a two-line recipe draft (250 kg baseline, one line in tonnes).
function recipeDraft(s){
  s=act(act(act(s,'RD-202609-0001','submit',maker),'RD-202609-0001','approve',reviewer),'RD-202609-0001','execute',executor);
  const {s:reviewed,transfer}=transferOf(s,'RD-202609-0001'),made=createRecipeFromTransfer(reviewed,modules,transfer,maker);
  return {s:withProductionRouteEvidence(save(made.s,modules,made.id,recipeContent,maker),modules,made.id),id:made.id};
}
// A second, independently developed recipe for the same product.
function secondRecipeDraft(s){
  const draft=create(s,modules,'RD',maker);s=draft.s;
  s=save(s,modules,draft.id,{fields:{研发方式:'自主研发',权属协议:'',产品:'生物多糖A',项目:'生物多糖A工艺二期',设备:'发酵罐 T-01',转移包:'二期转移包 V1'},lines:structuredClone(s.docs['RD-202609-0001'].lines)},maker);
  for(const [action,user] of [['submit',maker],['approve',reviewer],['execute',executor]])s=act(s,draft.id,action,user);
  const {s:reviewed,transfer}=transferOf(s,draft.id),made=createRecipeFromTransfer(reviewed,modules,transfer,maker);
  return {s:save(made.s,modules,made.id,{...recipeContent,fields:{...recipeContent.fields,容差:1}},maker),id:made.id};
}
const publish=(s,id,tag)=>act(recipeAction(approve(s,id),'countersign',{id,requestId:'GAP60-SIGN-'+tag,items:sign()},executor),id,'execute',executor);
function planFor(s,recipe,qty=250){
  const made=create(s,modules,'PLAN',maker),baseline=made.s.docs['PLAN-202609-0001'];
  return {s:save(made.s,modules,made.id,{fields:{...baseline.fields,配方版本:recipe,计划数量:qty,路线模板:'发酵工艺',生产路线:'发酵制造'},lines:[{...baseline.lines[0],id:'L1',item:'葡萄糖',unit:'kg',qty:120*qty/250},{...baseline.lines[0],id:'L2',item:'玉米淀粉',unit:'kg',qty:50*qty/250}]},maker),id:made.id};
}

test('GAP-04 draft exposes a read-only pre-submission impact preview without mutating the recipe',()=>{
  const draft=recipeDraft(seed(modules)),before=structuredClone(draft.s.docs[draft.id]),preview=previewRecipeSubmissionImpact(draft.s,draft.s.docs[draft.id],maker);
  assert.equal(preview.conclusion,recipeContent.fields['影响结论']);
  assert.deepEqual(preview.changes.materials.after,recipeContent.lines);
  assert.deepEqual(draft.s.docs[draft.id],before);
});

test('GAP-04 returned recipe preview uses the live edited candidate instead of the previous frozen submission',()=>{
  const draft=recipeDraft(seed(modules)),document=draft.s.docs[draft.id];
  document.status='已退回';document.recipeSubmissionImpact=previewRecipeSubmissionImpact(draft.s,document,maker);
  const candidate=structuredClone(document);candidate.fields['影响结论']='退回后按新用途和配比重新评估';candidate.lines=[...candidate.lines,{...candidate.lines[0],id:'LIVE-NEW',item:'玉米淀粉',qty:12}];
  const view=recipeSubmissionImpactForView(draft.s,document,candidate,maker);
  assert.equal(view.conclusion,'退回后按新用途和配比重新评估');assert.equal(view.changes.materials.after.at(-1).id,'LIVE-NEW');
  assert.notEqual(view.candidate.fingerprint,document.recipeSubmissionImpact.candidate.fingerprint);
});

test('GAP-04 completed output does not hide proven remaining WIP or line-side material',()=>{
  const s=seed(modules),plan=s.docs['PLAN-202609-0001'],id=plan.id;plan.status='已完成';plan.fields['计划数量']=100;
  s.docs['G04-ISS']={id:'G04-ISS',code:'ISS',org:plan.org,date:'2026-09-20',status:'已完成',fields:{工单:id},lines:[],issueReceipt:{status:'已签收'}};
  s.docs['G04-EXEC']={id:'G04-EXEC',code:'EXEC',org:plan.org,date:'2026-09-21',status:'已完成',fields:{工单:id,实投数量:80},lines:[]};
  s.docs['G04-FIN']={id:'G04-FIN',code:'FIN',org:plan.org,date:'2026-09-22',status:'已完成',fields:{工单:id,留样数量:0,损耗数量:0},lines:[{id:'F',batch:'FG',qty:60,unit:'kg'}]};
  for(const [key,row] of Object.entries(s.docs))if(['ISS','EXEC','FIN'].includes(row.code)&&!key.startsWith('G04-'))delete s.docs[key];
  s.workOrders[id]={materialLots:[{id:'ML',source:'G04-ISS',line:'L1',batch:'RAW',item:'葡萄糖',date:'2026-09-20',qty:100,used:80,returned:0,uses:[{source:'G04-EXEC',date:'2026-09-21',qty:80}],returns:[]}]};
  const physical=productionPhysicalSource(s,id,'2026-09-30');assert.deepEqual([physical.wip,physical.lineRows[0].qty],[20,20]);
  const recipe=structuredClone(s.docs['REC-202609-0001']);recipe.id='G04-RECIPE';recipe.fields['产品']=plan.fields['产品'];recipe.fields['影响结论']='保留未清实物影响';
  assert.ok(captureRecipeSubmissionImpact(s,recipe,maker).affectedWip.some(row=>row.object===id));
});

test('F-REC-N05 a recipe is published only after a production countersign of the very version quality reviews, countersigned first',()=>{
  let {s,id}=recipeDraft(seed(modules));
  assert.throws(()=>recipeAction(s,'countersign',{id,requestId:'GAP60-EARLY',items:sign()},executor),/已提交且尚未发布/,'草稿不能会签');
  s=act(s,id,'submit',maker);
  const changed=structuredClone(s);changed.docs[id].fields['影响结论']='送审后改写结论';
  assert.throws(()=>act(changed,id,'approve',reviewer),/失效|重新评估/);
  assert.deepEqual(unifiedWorkbenchTasks(s,executor,'production').filter(row=>row.id===id).map(row=>row.action),['办理生产会签']);
  assert.throws(()=>recipeAction(s,'countersign',{id,requestId:'GAP60-R1',items:sign()},maker),/生产负责人/,'经办人不能会签');
  assert.throws(()=>recipeAction(s,'countersign',{id,requestId:'GAP60-R1',items:sign()},reviewer),/生产负责人/,'质量审核人不代替生产会签');
  assert.throws(()=>recipeAction(s,'countersign',{id,requestId:'GAP60-R1',items:sign().slice(0,2)},executor),/三项/);
  assert.throws(()=>recipeAction(s,'countersign',{id,requestId:'GAP60-R1',items:sign().map(row=>row.item==='设备'?{...row,basis:' '}:row)},executor),/「设备」会签依据/);
  assert.throws(()=>recipeAction(s,'countersign',{id,requestId:'GAP60-R1',version:s.docs[id].version-1,items:sign()},executor),/其他窗口/);
  s=recipeAction(s,'countersign',{id,requestId:'GAP60-SIGN-1',items:sign()},executor);
  const signed=s.docs[id].productionCountersign;
  assert.equal(signed.conclusion,'通过');assert.equal(signed.snapshotVersion,s.docs[id].snapshot.version);assert.equal(s.docs[id].status,'待审核');
  assert.equal(recipeAction(s,'countersign',{id,requestId:'GAP60-SIGN-1',items:sign()},executor).revision,s.revision,'同一标识重复点击不重复登记');
  assert.throws(()=>recipeAction(s,'countersign',{id,requestId:'GAP60-SIGN-1',items:sign({换线:'换线时间不足'})},executor),/不同内容/);
  assert.equal(recipeAction(s,'countersign',{id,requestId:'GAP60-SIGN-1B',items:sign()},executor).docs[id].productionCountersignHistory,undefined,'同版本同结论不新增历史');
  s=act(s,id,'approve',reviewer);
  s=act(s,id,'execute',executor);
  assert.equal(s.docs[id].status,'已完成');
  assert.equal(s.docs[id].releaseBasis.productionCountersign.requestId,'GAP60-SIGN-1');
  assert.equal(s.docs[id].releaseBasis.qualityApprovals[0].user,reviewer.id);
  assert.equal(s.docs[id].impactAssessment.status,'无影响','没有受影响计划时直接闭环');
  assert.throws(()=>recipeAction(s,'countersign',{id,requestId:'GAP60-LATE',items:sign()},executor),/已提交且尚未发布/);
});

test('F-REC-N05 quality approval first; a failing countersign returns the version and the corrected resubmission needs a new countersign',()=>{
  let {s,id}=recipeDraft(seed(modules));
  s=approve(s,id);
  assert.throws(()=>act(s,id,'execute',executor),/缺少生产会签/);
  s=recipeAction(s,'countersign',{id,requestId:'GAP60-FAIL',items:sign({设备:'发酵罐 T-02 待清洗，计量秤量程不足'})},executor);
  const returned=s.docs[id];
  assert.equal(returned.status,'已退回');assert.equal(returned.productionCountersign.conclusion,'不通过');
  assert.equal(returned.approvalHistory.at(-1).kind,'生产会签');assert.equal(returned.approvalHistory.at(-2).result,'已批准','质量批准历史保留');
  assert.throws(()=>act(s,id,'execute',executor),/审核批准后执行/);
  s=save(s,modules,id,{fields:{容差:1}},maker);
  s=act(s,id,'submit',maker);
  assert.match(recipeCountersignBlock(s.docs[id]),/送审版本已变化/,'旧会签对重提版本失效');
  s=act(s,id,'approve',reviewer);
  assert.throws(()=>act(s,id,'execute',executor),/送审版本已变化/);
  s=recipeAction(s,'countersign',{id,requestId:'GAP60-PASS',items:sign()},executor);
  assert.equal(s.docs[id].productionCountersignHistory.length,1);
  s=act(s,id,'execute',executor);
  assert.equal(s.docs[id].status,'已完成');
  assert.equal(s.published.filter(row=>row.code==='REC'&&row.source===id).length,1);
});

test('F-REC-N07 a release lists plans and released work orders on another recipe and records their takeover item by item without rewriting history',()=>{
  let s=run(seed(modules),'PLAN-202609-0001');
  const released='PLAN-202609-0001',workOrder=structuredClone(s.workOrders[released]);
  let first=recipeDraft(s);s=publish(first.s,first.id,'A');
  assert.equal(s.docs[first.id].impactAssessment.status,'待评估');
  assert.deepEqual(s.docs[first.id].impactAssessment.rows.map(row=>[row.object,row.kind]),[[released,'已下达未完工工单']]);
  let p1=planFor(s,first.id);s=act(withMrpGateReady(p1.s,modules,p1.id),p1.id,'submit',maker);
  let p2=planFor(s,first.id,125);s=approve(p2.s,p2.id);
  const second=secondRecipeDraft(s);s=publish(second.s,second.id,'B');
  const recipe=second.id,rows=s.docs[recipe].impactAssessment.rows;
  assert.deepEqual(rows.map(row=>[row.object,row.kind,row.recipe]).sort(),[[released,'已下达未完工工单','期初已核对配方基线'],[p1.id,'待审核计划',first.id],[p2.id,'已批准未下达计划',first.id]].sort());
  assert.deepEqual(unifiedWorkbenchTasks(s,maker,'production').filter(row=>row.id===recipe).map(row=>row.action),['评估已下达批次']);
  const impact=(state,object,decision,reason,requestId,user=maker)=>recipeAction(state,'impact',{id:recipe,object,decision,reason,requestId},user);
  assert.throws(()=>impact(s,released,'维持原版本','依据',`GAP60-IMPACT-R`,reviewer),/计划岗位/);
  assert.throws(()=>impact(s,released,'维持原版本','依据',`GAP60-IMPACT-R`,poster),/计划岗位/);
  assert.throws(()=>impact(s,released,'转变更','客户要求改用新配方','GAP60-IMPACT-0'),/变更控制口径/,'已下达批次不直接切换配方');
  assert.throws(()=>impact(s,released,'维持原版本','','GAP60-IMPACT-0'),/依据/);
  s=impact(s,released,'维持原版本','已投料批次按原批准版本完工','GAP60-IMPACT-1');
  assert.deepEqual(s.workOrders[released],workOrder,'已下达工单的配方快照和领料不变');
  assert.equal(impact(s,released,'维持原版本','已投料批次按原批准版本完工','GAP60-IMPACT-1').revision,s.revision,'重复请求不重复登记');
  assert.throws(()=>impact(s,released,'维持原版本','另一依据','GAP60-IMPACT-1'),/不同内容/);
  // Plan 1 is approved while the assessment is open: its row must be refreshed first.
  s=act(s,p1.id,'approve',reviewer);
  assert.throws(()=>impact(s,p1.id,'维持原版本','订单已排产，按原版本执行','GAP60-IMPACT-2'),/状态已变化/);
  s=recipeAction(s,'refreshImpact',{id:recipe},maker);
  assert.equal(s.docs[recipe].impactAssessment.rows.find(row=>row.object===p1.id).kind,'已批准未下达计划');
  s=impact(s,p1.id,'维持原版本','订单已排产，按原版本执行','GAP60-IMPACT-2');
  s=impact(s,p2.id,'转变更','新配方降低补料损耗，按新版本重建','GAP60-IMPACT-3');
  assert.equal(s.docs[recipe].impactAssessment.status,'已承接');
  assert.throws(()=>impact(s,p1.id,'转变更','订单已排产，按原版本执行','GAP60-IMPACT-4'),/新的依据/);
  s=impact(s,p1.id,'转变更','客户确认可改用新版本','GAP60-IMPACT-4');
  const changed=s.docs[recipe].impactAssessment.rows.find(row=>row.object===p1.id);
  assert.equal(changed.decision,'转变更');assert.equal(changed.history[0].decision,'维持原版本','改判保留历史');
  // The follow-up runs on the existing documents: the original maker cancels, a new plan captures the new version.
  s=act(s,p2.id,'cancel',maker,{reason:'按影响评估转变更，取消后按新配方重建'});
  const rebuilt=planFor(s,recipe,125);s=act(withMrpGateReady(rebuilt.s,modules,rebuilt.id),rebuilt.id,'submit',maker);
  assert.equal(s.docs[rebuilt.id].recipeSnapshot.source,recipe);
  assert.equal(s.docs[p2.id].recipeSnapshot.source,first.id,'取消的计划保留原配方快照');
});

test('GAP-04 F-REC-N02 freezes material, process, use and WIP impact with the submitted candidate',()=>{
  let s=run(seed(modules),'PLAN-202609-0001'),first=recipeDraft(s);s=publish(first.s,first.id,'GAP04-A');
  const pending=planFor(s,first.id);s=act(withMrpGateReady(pending.s,modules,pending.id),pending.id,'submit',maker);
  const workBefore=structuredClone(s.workOrders['PLAN-202609-0001']),second=secondRecipeDraft(s);s=act(withProductionRouteEvidence(second.s,modules,second.id),second.id,'submit',maker);
  const impact=s.docs[second.id].recipeSubmissionImpact;
  assert.equal(impact.previous.document,first.id);
  assert.deepEqual(impact.changes.materials.after.map(row=>row.item),['葡萄糖','玉米淀粉']);
  assert.deepEqual(impact.changes.process.after,['配料']);
  assert.ok(impact.changes.uses.after.every(row=>row.materialVersion&&row.use),'原料用途来自已发布物料版本');
  assert.deepEqual(impact.affectedWip.map(row=>row.object).sort(),['PLAN-202609-0001',pending.id].sort());
  assert.deepEqual(s.docs[second.id].snapshot.recipeSubmissionImpact,impact,'评估随审批版本冻结');
  const changed=structuredClone(s);changed.docs[second.id].lines[0].qty++;
  assert.throws(()=>act(changed,second.id,'approve',reviewer),/原提交前影响分析失效/);
  assert.deepEqual(changed.workOrders['PLAN-202609-0001'],workBefore,'失败的重审不会改写历史实投及工单快照');
});

test('GAP-04 F-REC-N02 requires an explicit impact conclusion before submission',()=>{
  const draft=recipeDraft(seed(modules)),s=save(draft.s,modules,draft.id,{fields:{影响结论:''}},maker);
  assert.throws(()=>act(s,draft.id,'submit',maker),/影响结论/);
  assert.equal(s.docs[draft.id].status,'草稿');
});

function demandScenario(){
  let prepared=prepareItems(seed(modules),{items:['生物多糖A','生物多糖B'],activity:'销售',market:'国内'}),s=prepared.s;const made=create(s,modules,'SO',maker),base=made.s.docs['SO-202609-0001'];s=made.s;
  const line=(id,item,qty,due)=>({...lineDefaults('sales'),id,item,qty,price:20,due});
  s=save(s,modules,made.id,{fields:{...base.fields},lines:[line('L1','生物多糖A',60,'2026-10-05'),line('L2','生物多糖A',30,'2026-10-20'),line('L3','生物多糖B',15,'2026-10-10')]},maker);s=selectLineCompliance(s,made.id,prepared.documents);
  s=approve(s,made.id);
  return {s,order:made.id};
}
const demand=(order,overrides={})=>({requestId:'GAP60-DMD-1',product:'生物多糖A',from:'2026-10-01',to:'2026-10-31',orders:[{order,line:'L1',qty:40},{order,line:'L2',qty:30}],forecasts:[{source:'FC-2026-10-A',qty:50,counted:10,basis:'华东区域预测超出确定订单部分'},{source:'FC-2026-10-B',qty:25,counted:0,basis:'已由确定订单覆盖'}],...overrides});

test('F-PLAN-N01 firm order balances and planner-counted forecasts become one plan draft; repeated or overlapping demand is refused',()=>{
  let {s,order}=demandScenario();
  ({s}=ship(s,order,{L1:20},'GAP60-DMD-SHIP-1'));
  const open=openSalesDemand(s,{org:s.organization,product:'生物多糖A',from:'2026-10-01',to:'2026-10-31'});
  assert.deepEqual(open.map(row=>[row.line,row.ordered,row.shipped,row.open]),[['L1',60,20,40],['L2',30,0,30]],'部分发货后只计未发货余额；种子订单交期不在区间');
  assert.deepEqual(openSalesDemand(s,{org:s.organization,product:'生物多糖B',from:'2026-10-01',to:'2026-10-31'}).map(row=>[row.line,row.open]),[['L3',15]],'不同产品分别汇总');
  assert.throws(()=>createPlanFromDemand(s,modules,demand(order,{from:''}),maker),/有效业务日期/,'区间无默认值');
  assert.throws(()=>createPlanFromDemand(s,modules,demand(order,{forecasts:[{source:'FC-2026-10-A',qty:50,counted:'',basis:'待定'}]}),maker),/预测抵消口径待企业确认/,'预测计入数量须由计划员填写');
  assert.throws(()=>createPlanFromDemand(s,modules,demand(order,{orders:[{order,line:'L1',qty:41}]}),maker),/未计划余额/);
  assert.throws(()=>createPlanFromDemand(s,modules,demand(order),reviewer),/新增权限/);
  const made=createPlanFromDemand(s,modules,demand(order),maker);s=made.s;
  const plan=s.docs[made.id];
  assert.equal(plan.status,'草稿');assert.equal(plan.fields['产品'],'生物多糖A');assert.equal(plan.fields['计划数量'],80);assert.equal(plan.fields['需求来源'],'DMD-'+made.id);
  assert.deepEqual(plan.demandAllocations.map(row=>[row.kind,row.order||row.source,row.line||'',row.qty]),[['销售订单',order,'L1',40],['销售订单',order,'L2',30],['预测','FC-2026-10-A','',10]]);
  assert.equal(plan.demandSnapshot.forecast.find(row=>row.source==='FC-2026-10-B').counted,0,'不计入的预测也保留计划员判断');
  const again=createPlanFromDemand(s,modules,demand(order),maker);
  assert.equal(again.id,made.id);assert.equal(again.s,s,'同一标识重复点击不建第二张草稿');
  assert.throws(()=>createPlanFromDemand(s,modules,demand(order,{orders:[{order,line:'L1',qty:39}]}),maker),/不同内容/);
  assert.throws(()=>createPlanFromDemand(s,modules,demand(order,{requestId:'GAP60-DMD-2',orders:[{order,line:'L2',qty:1}],forecasts:[]}),maker),/不在本区间的未计划需求中/,'已被其他计划覆盖的订单行不能再汇总');
  assert.throws(()=>createPlanFromDemand(s,modules,demand(order,{requestId:'GAP60-DMD-2',orders:[],forecasts:[{source:'FC-2026-10-A',qty:50,counted:5,basis:'重复计入'}]}),maker),/已由计划/);
  validateDemandAllocations(s,s.docs[made.id]);
  // A further partial shipment shrinks the unplanned balance: the draft is refused at submission until summarised again.
  ({s}=ship(s,order,{L1:15},'GAP60-DMD-SHIP-2'));
  assert.throws(()=>act(s,made.id,'submit',maker),/未计划余额不足/);
  const switched=save(s,modules,made.id,{fields:{产品:'生物多糖B'}},maker);
  assert.throws(()=>act(switched,made.id,'submit',maker),/需求汇总产品不一致/);
  s=act(s,made.id,'cancel',maker,{reason:'订单已部分发货，重新汇总'});
  assert.deepEqual(openSalesDemand(s,{org:s.organization,product:'生物多糖A',from:'2026-10-01',to:'2026-10-31'}).map(row=>[row.line,row.open]),[['L1',25],['L2',30]],'取消后占用释放');
  const rebuilt=createPlanFromDemand(s,modules,demand(order,{requestId:'GAP60-DMD-3',orders:[{order,line:'L1',qty:25},{order,line:'L2',qty:30}],forecasts:[{source:'FC-2026-10-A',qty:50,counted:12.5,basis:'复核后计入'}]}),maker);s=rebuilt.s;
  assert.equal(s.docs[rebuilt.id].fields['计划数量'],67.5);
  validateDemandAllocations(s,s.docs[rebuilt.id]);
  // Terminating the order's untransferred quantity closes line L2: the plan's share is no longer available.
  s=orderChangeAction(s,'request',{order,kind:'终止未转数量',date:'2026-09-30',reason:'客户取消十月下旬交货'},maker);const change=s.orderChanges.at(-1).id;
  s=orderChangeAction(orderChangeAction(s,'approve',{id:change},reviewer),'execute',{id:change},executor);
  assert.throws(()=>validateDemandAllocations(s,s.docs[rebuilt.id]),/未计划余额不足/);
  assert.throws(()=>act(s,rebuilt.id,'submit',maker),/未计划余额不足/);
});

// An approved USD export of one sales order shipped in two trucks (25 kg and 15 kg).
function exportScenario(){
  let prepared=prepareExportCompliance(seed(modules)),s=prepared.s;const order='SO-202609-0001';
  s=save(s,modules,order,{fields:{币种:'USD',汇率:7.1,目标市场:'东南亚'},lines:[{...s.docs[order].lines[0],qty:40,price:3,complianceDocuments:[prepared.document]}]},maker);s=selectFixtureCompliance(s,order,{documents:[prepared.document],use:s.docs[order].fields['用途'],market:'东南亚'});s=approve(s,order);
  s.configuration.push({id:'CFG-EXPORT-GAP60',type:'exportMarket',key:'东南亚:生物多糖A:食品配料',name:'TEST-东南亚生物多糖A食品用途准入',content:{market:'东南亚',item:'生物多糖A',use:'食品配料',documents:['装箱单','原产地证'],basis:'TEST-企业批准的市场准入清单'},version:1,status:'有效',effective:'2026-01-01',org:s.organization,maker:'u5',reviewer:'u2',publisher:'u5',evidence:'TEST',history:[]});
  const made=create(s,modules,'EXPORT',maker);s=made.s;
  s=save(s,modules,made.id,{fields:{订单:order,目的市场:'东南亚',币种:'USD',汇率:7.1,贸易条款:'CIF'},lines:[{id:'L1',name:'装箱单',number:'PL-GAP60-01',due:'2026-12-31',received:true},{id:'L2',name:'原产地证',number:'CO-GAP60-01',due:'2026-12-31',received:true}]},maker);s=selectFixtureCompliance(s,made.id,{use:s.docs[made.id].fields['用途'],market:'东南亚'});
  s=approve(s,made.id);
  let first,second;
  ({s,shipment:first}=ship(s,order,{L1:25},'GAP60-EXP-SHIP-1'));
  ({s,shipment:second}=ship(s,order,{L1:15},'GAP60-EXP-SHIP-2'));
  return {s,order,exportId:made.id,first,second};
}
const ex=(s,action,payload,user=executor)=>exportAction(s,action,payload,user);
function released(s,id,number,tag){
  s=ex(s,'declare',{id,eventId:'DECL-'+tag,outcome:'已受理',basis:'报关资料、品名、数量与单证 V1 已核对',date:'2026-09-25'});
  return ex(s,'customsReceipt',{id,eventId:'DECL-'+tag,requestId:'CUSTOMS-'+tag,result:'放行',number,date:'2026-09-26'});
}

test('F-EXPORT-N05 customs and bill receipts are simulated events: unknown results are queried, failures retried on the original event, numbers stay unique',()=>{
  let {s,order,exportId:id,first,second}=exportScenario();
  assert.equal(seed(modules).docs['EXPORT-202609-0001'].fields['报关单'],'','不预置报关单号');
  assert.equal(seed(modules).docs['EXPORT-202609-0001'].fields['提单'],'','不预置提单号');
  const missing=create(s,modules,'EXPORT',maker);
  const missingOrder=save(missing.s,modules,missing.id,{fields:{目的市场:'东南亚',币种:'USD',汇率:7.1,贸易条款:'CIF'},lines:[{id:'L1',name:'装箱单',number:'PL-MISSING',due:'2026-12-31',received:true},{id:'L2',name:'原产地证',number:'CO-MISSING',due:'2026-12-31',received:true}]},maker);
  assert.throws(()=>act(missingOrder,missing.id,'submit',maker),/请填写订单/);
  const draftOrder=create(s,modules,'SO',maker);
  const invalid=create(draftOrder.s,modules,'EXPORT',maker);
  assert.throws(()=>act(save(invalid.s,modules,invalid.id,{fields:{订单:draftOrder.id,目的市场:'东南亚'}},maker),invalid.id,'submit',maker),/已批准的销售订单/);
  assert.throws(()=>act(s,id,'execute',executor),/尚未登记海关放行回执/);
  assert.throws(()=>ex(s,'declare',{id,eventId:'E1',outcome:'已受理',basis:'资料',date:'2026-09-25'},maker),/外贸执行岗位/);
  assert.throws(()=>ex(s,'declare',{id,eventId:'E1',outcome:'已受理',basis:'资料',date:'2026-09-25'},reviewer),/外贸执行岗位/);
  s=ex(s,'declare',{id,eventId:'E1',outcome:'未知未接收',basis:'报关资料 V1',date:'2026-09-25'});
  assert.equal(s.docs[id].exportLogistics.declarations[0].status,'结果未知');
  assert.equal(ex(s,'declare',{id,eventId:'E1',outcome:'未知未接收',basis:'报关资料 V1',date:'2026-09-25'}).revision,s.revision,'同一申报事件重复点击不重复登记');
  assert.throws(()=>ex(s,'declare',{id,eventId:'E1',outcome:'已受理',basis:'报关资料 V1',date:'2026-09-25'}),/内容已改变/);
  assert.throws(()=>ex(s,'declare',{id,eventId:'E2',outcome:'已受理',basis:'另行申报',date:'2026-09-25'}),/先查询原申报/,'结果未知时不能新建申报');
  assert.throws(()=>ex(s,'customsReceipt',{id,eventId:'E1',requestId:'C0',result:'放行',number:'BG-X',date:'2026-09-26'}),/处理中/);
  s=ex(s,'queryDeclaration',{id,eventId:'E1',requestId:'Q1'});
  assert.equal(s.docs[id].exportLogistics.declarations[0].status,'发送失败');
  assert.throws(()=>ex(s,'declare',{id,eventId:'E2',outcome:'已受理',basis:'另行申报',date:'2026-09-25'}),/按原事件重试/);
  s=ex(s,'retryDeclaration',{id,eventId:'E1',requestId:'RT1',outcome:'未知已受理'});
  assert.equal(ex(s,'retryDeclaration',{id,eventId:'E1',requestId:'RT1',outcome:'未知已受理'}).revision,s.revision);
  s=ex(s,'queryDeclaration',{id,eventId:'E1',requestId:'Q2'});
  const e1=s.docs[id].exportLogistics.declarations[0];
  assert.equal(e1.status,'处理中');assert.equal(e1.attempts,2);assert.match(e1.channel,/原型模拟/);
  assert.throws(()=>ex(s,'customsReceipt',{id,eventId:'E1',requestId:'C1',result:'退单',reason:'',date:'2026-09-26'}),/退单原因/);
  s=ex(s,'customsReceipt',{id,eventId:'E1',requestId:'C1',result:'退单',reason:'商品编码与原产地证不符',date:'2026-09-26'});
  assert.throws(()=>ex(s,'billOfLading',{id,requestId:'B0',number:'TD-0',shipment:first,qty:1,date:'2026-09-26',carrier:'中远海运'}),/海关放行后/);
  s=ex(s,'declare',{id,eventId:'E2',outcome:'已受理',basis:'更正商品编码后重报',date:'2026-09-26'});
  s=ex(s,'customsReceipt',{id,eventId:'E2',requestId:'C2',result:'放行',number:'BG-GAP60-0001',date:'2026-09-27'});
  assert.equal(ex(s,'customsReceipt',{id,eventId:'E2',requestId:'C2',result:'放行',number:'BG-GAP60-0001',date:'2026-09-27'}).revision,s.revision);
  assert.throws(()=>ex(s,'declare',{id,eventId:'E3',outcome:'已受理',basis:'重复申报',date:'2026-09-27'}),/已报关放行/);
  // Bills of lading per truck, never above what left the warehouse.
  s=ex(s,'billOfLading',{id,requestId:'B1',number:'TD-GAP60-1',shipment:first,qty:25,date:'2026-09-27',carrier:'中远海运'});
  assert.throws(()=>ex(s,'billOfLading',{id,requestId:'B2',number:'TD-GAP60-2',shipment:second,qty:20,date:'2026-09-27',carrier:'中远海运'}),/超过出库数量/);
  assert.throws(()=>ex(s,'billOfLading',{id,requestId:'B2',number:'TD-GAP60-1',shipment:second,qty:10,date:'2026-09-27',carrier:'中远海运'}),/提单号已被/);
  s=ex(s,'billOfLading',{id,requestId:'B2',number:'TD-GAP60-2',shipment:second,qty:10,date:'2026-09-27',carrier:'中远海运'});
  assert.equal(ex(s,'billOfLading',{id,requestId:'B2',number:'TD-GAP60-2',shipment:second,qty:10,date:'2026-09-27',carrier:'中远海运'}).revision,s.revision);
  assert.throws(()=>save(s,modules,id,{fields:{报关单:'手填报关单'}},executor),/不能手工填写/);
  // A second export of the same order cannot reuse the customs or bill numbers.
  const other=create(s,modules,'EXPORT',maker);let t=save(other.s,modules,other.id,{fields:{订单:order,目的市场:'东南亚',币种:'USD',汇率:7.1,贸易条款:'FOB'},lines:[{id:'L1',name:'装箱单',number:'PL-GAP60-02',due:'2026-12-31',received:true},{id:'L2',name:'原产地证',number:'CO-GAP60-02',due:'2026-12-31',received:true}]},maker);
  t=selectFixtureCompliance(t,other.id,{use:t.docs[other.id].fields['用途'],market:'东南亚'});
  t=approve(t,other.id);
  t=ex(t,'declare',{id:other.id,eventId:'E-OTHER',outcome:'已受理',basis:'第二票报关资料',date:'2026-09-27'});
  assert.throws(()=>ex(t,'customsReceipt',{id:other.id,eventId:'E-OTHER',requestId:'C-OTHER',result:'放行',number:'BG-GAP60-0001',date:'2026-09-28'}),/报关单号已被/);
  s=act(s,id,'execute',executor);
  assert.equal(s.docs[id].status,'已完成');
  assert.equal(s.docs[id].fields['报关单'],'BG-GAP60-0001');assert.equal(s.docs[id].fields['提单'],'TD-GAP60-1、TD-GAP60-2');
  assert.equal(s.docs[id].exportLogistics.confirmed.qty,35,'未装运余额保留在第二票出库');
  assert.throws(()=>ex(s,'billOfLading',{id,requestId:'B3',number:'TD-GAP60-3',shipment:second,qty:5,date:'2026-09-28',carrier:'中远海运'}),/尚未确认出口交付/);
});

function completedExport(){
  let {s,order,exportId:id,first,second}=exportScenario();
  s=released(s,id,'BG-GAP60-0101','N06');
  s=ex(s,'billOfLading',{id,requestId:'B-N06',number:'TD-GAP60-N06',shipment:first,qty:25,date:'2026-09-27',carrier:'中远海运'});
  s=act(s,id,'execute',executor);
  s=salesAction(s,'delivery',{shipment:first,requestId:'GAP60-DELIVERY-1',date:'2026-09-25',evidence:'目的港客户签收回执',lines:[{sourceLine:s.docs[first].lines[0].id,qty:25}]},executor);
  return {s,order,id,first,second,revenue:Object.values(s.docs).find(d=>d.code==='AR'&&d.source===first).id};
}

test('F-EXPORT-N06 finance records the control-transfer assessment that export revenue must cite; FX collections stay simulated without FX entries',()=>{
  let {s,order,id,revenue}=completedExport();
  const delivery=s.deliveries.at(-1).id;
  assert.throws(()=>act(s,revenue,'submit',maker),/缺少财务控制权评估/,'未评估的出口订单收入不能送审');
  const assess=(state,payload,user=poster)=>ex(state,'assessControl',{id,date:'2026-09-28',...payload},user);
  assert.throws(()=>assess(s,{requestId:'A0',evidenceType:'交付签收',evidenceId:delivery,decision:'确认',basis:'签收'},maker),/记账员/);
  assert.throws(()=>assess(s,{requestId:'A0',evidenceType:'交付签收',evidenceId:delivery,decision:'确认',basis:'签收'},executor),/记账员/);
  assert.throws(()=>assess(s,{requestId:'A0',evidenceId:delivery,decision:'确认',basis:'签收'}),/证据类型/,'不预设证据类型');
  assert.throws(()=>assess(s,{requestId:'A0',evidenceType:'交付签收',evidenceId:'DELIVERY-OTHER',decision:'确认',basis:'签收'}),/客户签收事件/);
  assert.throws(()=>assess(s,{requestId:'A0',evidenceType:'提单',evidenceId:'TD-UNKNOWN',decision:'确认',basis:'签收'}),/已登记的提单/);
  s=assess(s,{requestId:'A1',evidenceType:'提单',evidenceId:'TD-GAP60-N06',decision:'暂不确认',basis:'CIF 条款下风险转移与客户验收约定待核对'});
  assert.throws(()=>act(s,revenue,'submit',maker),/暂不确认/);
  s=assess(s,{requestId:'A2',evidenceType:'交付签收',evidenceId:delivery,decision:'确认',basis:'客户签收回执确认控制权转移'});
  assert.equal(s.docs[id].controlAssessment.version,2);assert.equal(s.docs[id].controlAssessmentHistory[0].status,'已被替代');
  assert.equal(assess(s,{requestId:'A2',evidenceType:'交付签收',evidenceId:delivery,decision:'确认',basis:'客户签收回执确认控制权转移'}).revision,s.revision);
  assert.throws(()=>assess(s,{requestId:'A2',evidenceType:'交付签收',evidenceId:delivery,decision:'确认',basis:'改写'}),/不同内容/);
  s=act(s,revenue,'submit',maker);
  assert.deepEqual(s.docs[revenue].revenueApprovalBasis.exportControl,[{export:id,order,version:2,decision:'确认',evidenceType:'交付签收',evidenceId:delivery}]);
  s=assess(s,{requestId:'A3',evidenceType:'提单',evidenceId:'TD-GAP60-N06',decision:'确认',basis:'改按提单签发判断'});
  assert.throws(()=>act(s,revenue,'approve',reviewer),/偏离送审批准版本/,'评估改版后已送审收入须退回重审');
  assert.equal(exportControlBasis(s,['SO-NOT-EXPORTED'],s.organization),null,'非出口订单收入不受影响');
  // Foreign-currency collections: simulated bank facts only.
  const vouchers=s.vouchers.length,collect=(state,payload,user=poster)=>ex(state,'registerCollection',{id,date:'2026-09-30',...payload},user);
  assert.throws(()=>collect(s,{eventId:'FX0',amount:10,bankRef:'BK-0',outcome:'成功'},executor),/记账员/);
  s=collect(s,{eventId:'FX1',amount:45,bankRef:'BK-GAP60-1',outcome:'结果未知（银行已入账）'});
  assert.throws(()=>collect(s,{eventId:'FX2',amount:30,bankRef:'BK-GAP60-2',outcome:'成功'}),/先查询原事件/);
  assert.equal(collect(s,{eventId:'FX1',amount:45,bankRef:'BK-GAP60-1',outcome:'结果未知（银行已入账）'}).revision,s.revision);
  s=ex(s,'queryCollection',{id,eventId:'FX1',requestId:'QF1'},poster);
  assert.equal(s.docs[id].fxCollections[0].status,'成功');
  assert.throws(()=>collect(s,{eventId:'FX2',amount:30,bankRef:'BK-GAP60-1',outcome:'成功'}),/银行回执号已被/);
  s=collect(s,{eventId:'FX2',amount:30,bankRef:'BK-GAP60-2',outcome:'失败'});
  s=collect(s,{eventId:'FX3',amount:30,bankRef:'BK-GAP60-3',outcome:'成功'});
  const summary=exportCollectionSummary(s,s.docs[id]);
  assert.equal(summary.collected,7500);assert.equal(summary.currency,'USD');assert.equal(summary.orderAmount,12000);
  assert.equal(s.vouchers.length,vouchers,'收结汇不生成汇差或其他凭证');
});

test('F-RCV-N01 the receipt location is the line location and the receipt batch is system-generated',()=>{
  assert.ok(!modules.find(m=>m.code==='RCV').fields.includes('库位'));
  let prepared=prepareItems(seed(modules),{items:['葡萄糖','玉米淀粉'],activity:'采购',market:'国内'}),s=prepared.s;const pr='PR-202609-0001';
  s=save(s,modules,pr,{lines:[{...s.docs[pr].lines[0],qty:100},{...s.docs[pr].lines[0],id:'L2',item:'玉米淀粉',qty:50}]},maker);
  s=selectLineCompliance(s,pr,prepared.documents);s=run(s,pr);const po=child(s,pr,'PO');s=selectLineCompliance(s,po,prepared.documents);s=run(s,po);const rc=child(s,po,'RCV');
  const batches=s.docs[rc].lines.map(line=>line.batch);
  assert.equal(new Set(batches).size,2);assert.ok(batches.every(batch=>/^RM20260925-/.test(batch)));
  s=save(s,modules,rc,{lines:s.docs[rc].lines.map(line=>({...line,batch:'MANUAL-'+line.id,location:'原料库 A-01'}))},maker);
  assert.deepEqual(s.docs[rc].lines.map(line=>[line.batch,line.location]),batches.map(batch=>[batch,'原料库 A-01']),'草稿改批号无效，入库库位按明细');
  const extended=save(s,modules,rc,{lines:[...s.docs[rc].lines,{...lineDefaults('receipt'),id:'L9',batch:'MANUAL-NEW'}]},maker);
  // WP-FIX AUD-1-ui-e2e-5 因规则变更更新预期：新增收货行批次号为“RM+收货日期+当日三位序号”（前两行已占 001、002），不再含单据序号与行 ID。
  assert.equal(extended.docs[rc].lines.at(-1).batch,'RM20260925-003');
  assert.ok(recordAllowed(s,resolveUser(s,{...executor,warehouses:['原料库 A-01']}),s.docs[rc]),'原料库人员按明细库位可见');
  assert.ok(!recordAllowed(s,resolveUser(s,{...executor,warehouses:['成品库 C-02']}),s.docs[rc]));
  s=withReceiptEvidence(s,modules,rc);s=act(s,rc,'submit',maker,unloadIsolation);s=act(s,rc,'reject',reviewer,{reason:'供方批号需复核'});
  s=save(s,modules,rc,{lines:s.docs[rc].lines.map(line=>({...line,batch:'MANUAL-AGAIN'}))},maker);
  assert.deepEqual(s.docs[rc].lines.map(line=>line.batch),batches,'驳回重提批号不变');
  s=run(s,rc);
  assert.deepEqual(batches.map(batch=>s.batches.find(row=>row.id===batch)?.location),['原料库 A-01','原料库 A-01']);
});

test('F-SHIP-N02 a generated shipment carries no demo vehicle; the vehicle entered is frozen into the weighing basis and the batch gives the location',()=>{
  assert.equal(seed(modules).docs['SHIP-202609-0001'].fields['车次'],'','演示车牌不再预置');
  assert.ok(!modules.find(m=>m.code==='SHIP').fields.includes('库位'));
  let prepared=prepareItems(seed(modules),{items:['生物多糖A'],activity:'销售',market:'国内'}),s=prepared.s;const order='SO-202609-0001';
  // A sales order line names no batch (the generic line default carries a raw-material placeholder batch).
  s=save(s,modules,order,{lines:[{...s.docs[order].lines[0],qty:40,batch:''}]},maker);s=selectLineCompliance(s,order,prepared.documents);s=approve(s,order);
  s=act(s,order,'execute',executor,{requestId:'GAP60-TRIP',quantities:{L1:40}});const shipment=child(s,order,'SHIP');
  s=selectFixtureCompliance(s,shipment,{use:s.docs[shipment].fields['用途'],market:s.docs[shipment].fields['适用市场']||s.docs[shipment].fields['目标市场']});
  assert.equal(s.docs[shipment].fields['车次'],'');assert.equal(s.docs[shipment].fields['库位'],undefined);
  assert.throws(()=>act(s,shipment,'submit',maker),/请填写车次/);
  s=act(save(s,modules,shipment,{fields:{车次:'陕A·GAP601'}},maker),shipment,'submit',maker);
  s=act(s,shipment,'reject',reviewer,{reason:'车次时效需与承运商核对'});
  assert.equal(s.docs[shipment].fields['车次'],'陕A·GAP601','驳回保留已填车次');
  s=approve(save(s,modules,shipment,{fields:{车次:'陕A·GAP602'}},maker),shipment);
  s=withShipmentWeighingReview(s,modules,shipment,{prefix:'GAP60'});
  assert.equal(s.docs[shipment].shipmentWeighingReview.basis.fields['车次'],'陕A·GAP602');
  assert.ok(recordAllowed(s,resolveUser(s,{...executor,warehouses:['成品库 C-02']}),s.docs[shipment]),'成品库人员可办理成品批发货');
  assert.ok(!recordAllowed(s,resolveUser(s,{...executor,warehouses:['原料库 A-01']}),s.docs[shipment]));
  s=act(s,shipment,'execute',executor);assert.equal(s.docs[shipment].status,'待门岗复核');
  s=act(s,shipment,'reviewShipmentGate',reviewer,{requestId:'GAP60-GATE-N02',reason:'TEST-门岗核对车辆、铅封与有效出库指令',sealNumber:'GAP60-SEAL-N02',releaseNumber:'GAP60-RELEASE-N02',reviewedAt:`${s.docs[shipment].date}T10:40`});
  assert.equal(s.docs[shipment].status,'已完成');
});

test('F-RET-N04/N05 a return is checked against its original shipment from submission; the original price is read from the shipment line',()=>{
  const fields=modules.find(m=>m.code==='RET');
  assert.deepEqual([fields.fields,fields.executionFields],[['原发货单','原因'],[]]);
  let prepared=prepareItems(seed(modules),{items:['生物多糖A'],activity:'销售',market:'国内'}),s=prepared.s;const order='SO-202609-0001',line=s.docs[order].lines[0];
  s=save(s,modules,order,{lines:[{...line,id:'L1',qty:30},{...line,id:'L2',qty:10}]},maker);s=selectLineCompliance(s,order,prepared.documents);s=approve(s,order);
  let shipment;({s,shipment}=ship(s,order,{L1:30,L2:10},'GAP60-RET-SHIP'));
  const draft=create(s,modules,'RET',maker),id=draft.id;s=draft.s;
  assert.throws(()=>act(s,id,'submit',maker),/没有同组织的有效原发货单/);
  s=save(s,modules,id,{fields:{原发货单:shipment,原因:'客户反馈外包装破损'},lines:[{id:'R1',batch:'FG20260901',qty:5,price:99}]},maker);
  assert.equal(s.docs[id].lines[0].price,null);
  assert.throws(()=>act(s,id,'submit',maker),/同批多行须填写来源行/);
  assert.throws(()=>act(save(s,modules,id,{lines:[{id:'R1',batch:'FG20260901',sourceLine:'L1',qty:35}]},maker),id,'submit',maker),/累计退货超过原出库行基本数量/);
  assert.throws(()=>act(save(s,modules,id,{lines:[{id:'R1',batch:'RM20260901',sourceLine:'L1',qty:5}]},maker),id,'submit',maker),/原出库批次须与原出库行一致/);
  s=save(s,modules,id,{lines:[{id:'R1',batch:'FG20260901',sourceLine:'L1',qty:12,price:99},{id:'R2',batch:'FG20260901',sourceLine:'L2',qty:4,price:1}]},maker);
  assert.deepEqual(s.docs[id].lines.map(row=>[row.price,row.priceSource]),[[20,shipment+' / L1'],[20,shipment+' / L2']],'原销售价取原出库行');
  s=act(act(s,id,'submit',maker),id,'reject',reviewer,{reason:'退回数量与客户签认不一致'});
  s=save(s,modules,id,{lines:s.docs[id].lines.map(row=>row.id==='R1'?{...row,qty:10}:row)},maker);
  s=approve(s,id);
  const second=create(s,modules,'RET',maker);s=second.s;
  s=approve(save(s,modules,second.id,{fields:{原发货单:shipment,原因:'第二次退货'},lines:[{id:'R1',batch:'FG20260901',sourceLine:'L1',qty:25}]},maker),second.id);
  s=act(s,id,'execute',executor);
  const returned=s.salesReturnLines.filter(row=>row.source===id);
  assert.deepEqual(returned.map(row=>[row.sourceLine,row.qty]),[['L1',10],['L2',4]]);
  assert.ok(returned.every(row=>s.batches.find(batch=>batch.id===row.batch)?.location==='退货待检区'&&s.batches.find(batch=>batch.id===row.batch).quality==='待检'));
  assert.equal(Object.values(s.docs).filter(d=>d.code==='QC'&&d.source===id&&d.fields['检验类型']==='退货').length,2);
  assert.throws(()=>act(s,second.id,'execute',executor),/累计退货超过原出库行基本数量/,'先后批准的两单，后执行的按最新余额拒绝');
  const third=create(s,modules,'RET',maker);
  assert.throws(()=>act(save(third.s,modules,third.id,{fields:{原发货单:shipment,原因:'第三次退货'},lines:[{id:'R1',batch:'FG20260901',sourceLine:'L1',qty:21}]},maker),third.id,'submit',maker),/累计退货超过原出库行基本数量/,'提交时按已退回量核对');
});
