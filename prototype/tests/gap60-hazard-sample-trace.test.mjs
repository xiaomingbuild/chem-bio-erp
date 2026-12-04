import {prepareExistingMaterialCompliance,selectFixtureCompliance,publishPolicy} from './helpers/compliance-fixture.mjs';
import {previewRegulatoryClassification,compliancePolicyKey} from '../src/domain/compliance-configuration.mjs';
import {configurationFingerprint} from '../src/domain/configuration-rules.mjs';
import {prepareMaterialRevision} from '../src/domain/material-coding.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {seed,users,save,command,create,invariants} from '../src/erp-store.mjs';
import {configAction} from '../src/domain/configuration.mjs';
import {hazardAction,hazardZoneTrial,materialHazardClassification,hazardInboundTasks} from '../src/domain/hazard.mjs';
import {sampleAction,retainedSampleFor} from '../src/domain/sample.mjs';
import {recallScopeFingerprint,recallScopeStatus,recallValueCandidates} from '../src/domain/recall.mjs';
import {transferAction} from '../src/domain/transfers.mjs';
import {warehouseAction} from '../src/domain/warehouse.mjs';
import {salesAction,salesAdjustmentAction} from '../src/domain/sales.mjs';
import {withInspectionEvidence} from './helpers/inspection-fixture.mjs';
import {withCommercialConfigurationPreview} from './helpers/commercial-configuration-fixture.mjs';
import {withReceiptEvidence} from './helpers/receipt-fixture.mjs';
import {withShipmentGateRelease,withShipmentWeighingReview} from './helpers/shipment-weighing-fixture.mjs';

// G-GAP-60 hazard-sample-trace: F-HAZ-N01..N06, F-SAMPLE-N02/N03/N04/N06, F-TRACE-N01/N04/N05/N07.
// Every hazardous class, capacity, threshold and check item below is TEST data entered by the user, not enterprise policy.
const modules=JSON.parse(fs.readFileSync(new URL('../src/modules.json',import.meta.url))),id=c=>c+'-202609-0001',org='示例化工生物 · 一工厂';
const [maker,reviewer,executor,poster,admin]=users;
const cmd=(s,k,t,u=executor,v={})=>command(s,modules,k,t,u,v);
const edit=(s,k,fields={},lines)=>save(s,modules,k,{fields,...(lines?{lines}:{})},maker);
const child=(s,p,c)=>Object.values(s.docs).filter(d=>d.source===p&&d.code===c).at(-1)?.id;
// WP-FIX F7a PUR-11 调用方式调整：先卸后检收货送审时登记 TEST 隔离接收许可，使本文件选择普通库位（原料库 A-01）的收货仍可入库；断言不变。
const unloadIsolation={unloadIsolation:{basis:'TEST-隔离接收许可：普通库位划线隔离',owner:'TEST-质量主管'}};
function approve(s,k){s=withCommercialConfigurationPreview(withInspectionEvidence(withReceiptEvidence(s,modules,k),modules,k),modules,k,maker);let next=cmd(s,k,'submit',maker,s.docs[k].code==='RCV'?unloadIsolation:{});while(next.docs[k].status==='待审核'){const plan=next.docs[k].approvalPlan;next=cmd(next,k,'approve',users.find(u=>u.id===plan.steps[plan.index]));}return next;}
function run(s,k){
  s=approve(s,k);
  if(s.docs[k].code==='PO'&&!s.docs[k].orderDispatch){s=cmd(s,k,'sendPO');s=cmd(s,k,'confirmPO',executor,{confirmedDate:s.docs[k].fields['承诺交期'],quantities:Object.fromEntries(s.docs[k].lines.map(l=>[l.id,Number(l.qty)]))});}
  s=withShipmentWeighingReview(s,modules,k,{prefix:'GAP60'});
  s=cmd(s,k,'execute',s.docs[k].code==='VOUCH'?poster:executor);
  s=withShipmentGateRelease(s,modules,k,{prefix:'GAP60'});
  if(s.docs[k].code==='MRB'&&s.docs[k].status==='待关闭复核')s=cmd(s,k,'closeDisposition',reviewer,{requestId:'GAP60-MRB-CLOSE-'+k,reason:'处置范围与数量已核对',qualityEvidence:'TEST-质量结果',financialEvidence:'TEST-价值影响',environmentEvidence:'TEST-环保交接'});
  return s;
}
const fails=(fn,pattern,message)=>assert.throws(fn,pattern,message);

// ---- F-HAZ helpers -------------------------------------------------------------------------------------------
function classify(s,item,cls,date='2026-09-25'){
  for(const activity of ['采购','销售','出口']){const existing=s.configuration.find(r=>r.type==='compliancePolicy'&&r.org===s.organization&&r.key===compliancePolicyKey('TEST-HAZ',activity)&&r.status==='有效');if(existing){const fp=configurationFingerprint(existing);if(existing.approvedFingerprint!==fp||existing.publishedFingerprint!==fp||existing.effective>date||JSON.stringify(existing.content.requiredTypes)!==JSON.stringify(['TEST许可']))throw Error('TEST危险属性分类的监管前置已失效');}else s=publishPolicy(s,{code:'TEST-HAZ',name:'TEST危险属性场景监管分类',activity,date:'2026-09-01'}).s;}

  const published=s.published.filter(p=>p.code==='MD'&&p.fields['产品']===item).at(-1),draft=create(s,modules,'MD',maker);
  prepareMaterialRevision(draft.s,published.source,draft.s.docs[draft.id]);
  s=save(draft.s,modules,draft.id,{fields:{...published.fields,业务日期:date,危险属性分类:cls,危险分类依据:'TEST-分类依据 '+cls,危险分类生效日期:date,监管类别:'TEST-HAZ',监管活动:['采购','销售','出口'],监管分类依据:'TEST危险属性场景监管前置',监管生效日期:date,生效日期:date},lines:structuredClone(published.lines)},maker);
  s=save(s,modules,draft.id,{regulatoryClassificationPreview:previewRegulatoryClassification(s,s.docs[draft.id])},maker);return run(s,draft.id);
}
const zoneContent=(extra={})=>({allowedClasses:['TEST-易燃液体'],capacity:150,threshold:120,noIncompatibilityBasis:'TEST-本库区不存放禁忌组合（演练声明）',evidence:'TEST-安全评价报告 2026-01',...extra});
function draftZone(s,location,content,effective='2026-09-01'){const r=configAction(s,'draft',{type:'hazardZone',key:location,name:'TEST 受控库区 '+location,content,effective},maker);return {s:r.s,cfg:r.id};}
function publishZone(s,location,content=zoneContent(),effective='2026-09-01'){
  let {s:next,cfg}=draftZone(s,location,content,effective);
  next=configAction(next,'simulate',{id:cfg},maker).s;next=configAction(next,'submit',{id:cfg},maker).s;next=configAction(next,'approve',{id:cfg},reviewer).s;
  return {s:configAction(next,'publish',{id:cfg},admin).s,cfg};
}
function purchaseOrder(s,qty=300){
  const prerequisites=prepareExistingMaterialCompliance(s,{item:'葡萄糖',activity:'采购',date:'2026-09-25',use:'食品配料',market:'国内'});s=selectFixtureCompliance(prerequisites.s,id('PR'),{documents:[prerequisites.id],use:'食品配料',market:'国内'});
  const pr=id('PR');s=edit(s,pr,{},[{...s.docs[pr].lines[0],qty}]);s=run(s,pr);const po=child(s,pr,'PO');
  s=selectFixtureCompliance(s,po,{documents:[prerequisites.id],use:'食品配料',market:'国内'});s=approve(s,po);s=cmd(s,po,'sendPO');s=cmd(s,po,'confirmPO',executor,{confirmedDate:s.docs[po].fields['承诺交期'],quantities:{L1:qty}});return {s,po};
}
function receiptTask(s,po,qty,request,location){
  s=cmd(s,po,'execute',executor,{quantities:{L1:qty},requestId:request});const rc=s.docs[po].transferRequests[request].child;
  if(location)s=save(s,modules,rc,{lines:s.docs[rc].lines.map(l=>({...l,location}))},maker);
  return {s:approve(s,rc),rc};
}
const inspect=(s,document,items,request,extra={},user=executor)=>hazardAction(s,'inboundCheck',{document,location:'待检区 A-02',items,checks:[{name:'TEST-包装与标识完好',basis:'TEST-入库检查规程 V1',pass:true},{name:'TEST-静电接地',basis:'TEST-安全检查表 3.2',pass:true}],qualification:'TEST-危化品仓管上岗证',evidence:'TEST-检查照片',requestId:request,date:'2026-09-25',...extra},user);
const zoneQty=s=>s.batches.filter(b=>b.location==='待检区 A-02'&&!b.transit).reduce((n,b)=>n+b.qty,0);

test('F-HAZ zero impact: without a published classification and zone rule nothing changes; a classification alone or a rule elsewhere does not govern a location',()=>{
  let {s,po}=purchaseOrder(seed(modules));
  assert.deepEqual(hazardZoneTrial(s,{location:'待检区 A-02'}),{governed:false,ok:true,blocks:[],warnings:[],location:'待检区 A-02',org,date:'2026-09-30'});
  let r=receiptTask(s,po,60,'ZERO-1');s=cmd(r.s,r.rc,'execute');
  assert.equal(s.docs[r.rc].status,'已完成');assert.deepEqual(s.hazardChecks,[]);assert.deepEqual(s.hazardWarnings,[]);
  s=classify(s,'葡萄糖','TEST-易燃液体');assert.equal(materialHazardClassification(s,'葡萄糖',org,'2026-09-30').class,'TEST-易燃液体');
  s=publishZone(s,'退货待检区',zoneContent({allowedClasses:['TEST-氧化性'],capacity:1000,threshold:''})).s;
  r=receiptTask(s,po,40,'ZERO-2');s=cmd(r.s,r.rc,'execute');
  assert.equal(s.docs[r.rc].status,'已完成','受管控库位以外的入库不受影响');assert.equal(materialHazardClassification(s,'玉米淀粉',org),null,'未发布分类的物料不是已确认危险物料');
  assert.equal((s.hazardChecks||[]).length,0);assert.equal((s.hazardWarnings||[]).length,0);invariants(s);
});

test('F-HAZ-N01/N02: a zone rule names its location, classes, user-entered capacity and incompatibility basis; submission needs a simulation by its drafter; rejection keeps every round',()=>{
  let s=classify(seed(modules),'葡萄糖','TEST-易燃液体');
  const bad=(content,pattern,location='待检区 A-02')=>{const d=draftZone(s,location,content);fails(()=>configAction(d.s,'simulate',{id:d.cfg},maker),pattern);};
  bad(zoneContent({capacity:''}),/库容上限/);
  bad(zoneContent({noIncompatibilityBasis:''}),/禁忌分类对，或填写无禁忌声明/);
  bad(zoneContent({incompatible:[{a:'TEST-易燃液体',b:'TEST-氧化性',basis:'TEST-禁忌表'}]}),/二者择一/);
  bad(zoneContent({noIncompatibilityBasis:'',incompatible:[{a:'TEST-易燃液体',b:'TEST-易燃液体',basis:'x'}]}),/两个不同的分类/);
  bad(zoneContent({threshold:200}),/临界量须为正数且不大于库容上限/);
  bad(zoneContent({evidence:''}),/规则证据/);
  bad(zoneContent({allowedClasses:[]}),/允许进入的危险属性分类/);
  bad(zoneContent(),/有效仓库配置中的库位/,'TEST-不存在的库位');
  fails(()=>configAction(s,'draft',{type:'hazardZone',key:'待检区 A-02',name:'x',content:zoneContent()},executor),/当前岗位不能起草该配置/);
  let {s:d,cfg}=draftZone(s,'待检区 A-02',zoneContent({capacity:37.5,threshold:30.25}));
  fails(()=>configAction(d,'submit',{id:cfg},maker),/请先对当前配置运行模拟/);
  d=configAction(d,'simulate',{id:cfg},maker).s;assert.match(d.configuration.find(r=>r.id===cfg).simulation.result,/库容上限 37\.5 kg；临界量 30\.25/);
  fails(()=>configAction(d,'submit',{id:cfg},reviewer),/只有起草人可提交/);
  d=configAction(d,'submit',{id:cfg},maker).s;
  const history=d.configuration.find(r=>r.id===cfg).history.length;
  fails(()=>configAction(d,'submit',{id:cfg},maker),/只有起草人可提交/,'重复提交被拒');assert.equal(d.configuration.find(r=>r.id===cfg).history.length,history);
  fails(()=>configAction(d,'approve',{id:cfg},maker),/独立审核岗位/);fails(()=>configAction(d,'approve',{id:cfg},executor),/独立审核岗位/);
  fails(()=>configAction(d,'reject',{id:cfg},reviewer),/驳回原因/);
  d=configAction(d,'reject',{id:cfg,reason:'TEST-禁忌依据待补'},reviewer).s;assert.equal(d.configuration.find(r=>r.id===cfg).status,'已退回');
  d=configAction(d,'save',{id:cfg,content:zoneContent({capacity:37.5,threshold:''})},maker).s;
  fails(()=>configAction(d,'submit',{id:cfg},maker),/请先对当前配置运行模拟/,'退回修改后须重新模拟');
  d=configAction(configAction(d,'simulate',{id:cfg},maker).s,'submit',{id:cfg},maker).s;d=configAction(d,'approve',{id:cfg},reviewer).s;
  const rule=d.configuration.find(r=>r.id===cfg);assert.equal(rule.status,'已批准');assert.equal(rule.content.capacity,37.5);assert.equal(rule.content.threshold,'');
  assert.deepEqual(rule.history.map(h=>h.action),['draft','simulate','submit','reject','save','simulate','submit','approve']);
  assert.equal(hazardZoneTrial(d,{location:'待检区 A-02',date:'2026-09-30'}).governed,false,'批准未发布的规则不生效');
});

test('F-HAZ-N03: the trial adds recovered and returned lots to new material, checks classes and incompatible pairs, and never reads a role or override',()=>{
  let s=classify(classify(seed(modules),'葡萄糖','TEST-易燃液体'),'生物多糖A','TEST-氧化性');
  const rule={id:'TRIAL',version:1,content:zoneContent({allowedClasses:['TEST-易燃液体','TEST-氧化性'],capacity:600,threshold:'',noIncompatibilityBasis:'',incompatible:[{a:'TEST-氧化性',b:'TEST-易燃液体',basis:'TEST-禁忌表 第2条'}]})};
  s.batches.push({id:'HS-TEST-RECOV',item:'葡萄糖',qty:25,location:'原料库 A-01',org,quality:'待检',freeze:0,cost:0},{id:'RET-TEST',item:'葡萄糖',qty:35,location:'原料库 A-01',org,quality:'待检',freeze:0,cost:0});
  let trial=hazardZoneTrial(s,{location:'原料库 A-01',org,date:'2026-09-30',incoming:[{item:'葡萄糖',qty:40}],rule});
  assert.equal(trial.occupied,560,'现存 500 kg + 回收 25 kg + 退货 35 kg');assert.equal(trial.after,600);assert.equal(trial.ok,true);
  trial=hazardZoneTrial(s,{location:'原料库 A-01',org,date:'2026-09-30',incoming:[{item:'葡萄糖',qty:45.5}],rule});
  assert.equal(trial.ok,false);assert.match(trial.blocks[0].detail,/超出 5\.5 kg/);
  trial=hazardZoneTrial(s,{location:'原料库 A-01',org,date:'2026-09-30',incoming:[{item:'生物多糖A',qty:1}],rule});
  assert.deepEqual(trial.blocks.map(b=>b.code),['incompatible','incompatible','incompatible']);assert.deepEqual(trial.blocks.flatMap(b=>b.batches).filter(b=>b!=='').sort(),['HS-TEST-RECOV','RET-TEST','RM20260901']);
  trial=hazardZoneTrial(s,{location:'原料库 A-01',org,date:'2026-09-30',incoming:[{item:'玉米淀粉',qty:1}],rule});assert.equal(trial.blocks[0].code,'unclassified');
  trial=hazardZoneTrial(s,{location:'原料库 A-01',org,date:'2026-09-30',incoming:[{item:'生物多糖A',qty:1}],rule:{...rule,content:{...rule.content,allowedClasses:['TEST-易燃液体']}}});assert.ok(trial.blocks.some(b=>b.code==='class'));
  // Rule mode (no incoming): the stock already in the zone must satisfy a draft before it can be submitted or approved.
  let {s:d,cfg}=draftZone(s,'原料库 A-01',zoneContent({capacity:520,threshold:''}));d=configAction(d,'simulate',{id:cfg},maker).s;
  assert.match(d.configuration.find(r=>r.id===cfg).simulation.result,/阻断：库位 原料库 A-01 现存 560 kg，超过库容上限 520 kg/);
  fails(()=>configAction(d,'submit',{id:cfg},maker),/库区规则试算未通过/);
  d=configAction(configAction(d,'save',{id:cfg,content:zoneContent({capacity:570,threshold:''})},maker).s,'simulate',{id:cfg},maker).s;d=configAction(d,'submit',{id:cfg},maker).s;
  d.batches.push({id:'RET-TEST-2',item:'葡萄糖',qty:15,location:'原料库 A-01',org,quality:'待检',freeze:0,cost:0});
  fails(()=>configAction(d,'approve',{id:cfg},reviewer),/现存 575 kg，超过库容上限 570 kg/,'批准时重跑试算，不能带病批准');
});

test('F-HAZ-N04/N05: after publication a governed receipt needs a passing keeper check; only governed lines are checked; repeated checks are idempotent; a failed trial is recorded and cannot be forced in',()=>{
  let s=classify(seed(modules),'葡萄糖','TEST-易燃液体'),po;({s,po}=purchaseOrder(s));
  const published=publishZone(s,'待检区 A-02');s=published.s;
  // Two receipts: one into the governed location, one returned to an ungoverned one.
  let a=receiptTask(s,po,60,'HAZ-RCV-1');s=a.s;let b=receiptTask(s,po,40,'HAZ-RCV-2','原料库 A-01');s=b.s;
  assert.deepEqual(hazardInboundTasks(s).map(t=>[t.document,t.location,t.qty]),[[a.rc,'待检区 A-02',60]],'只有受管控库位的入库任务进入检查队列');
  fails(()=>cmd(s,a.rc,'execute'),/入库前须由仓管员完成入库安全检查/);
  s=cmd(s,b.rc,'execute');assert.equal(s.docs[b.rc].status,'已完成','普通库位的入库不受影响');
  fails(()=>inspect(s,a.rc,[{item:'葡萄糖',qty:60}],'HC-MAKER',{},maker),/须由仓管员/);fails(()=>inspect(s,a.rc,[{item:'葡萄糖',qty:60}],'HC-REVIEWER',{},reviewer),/须由仓管员/);
  fails(()=>hazardAction(s,'inboundCheck',{document:a.rc,location:'待检区 A-02',items:[{item:'葡萄糖',qty:60}],checks:[],qualification:'q',evidence:'e',requestId:'HC-EMPTY'},executor),/逐项登记检查项及依据/);
  fails(()=>hazardAction(s,'inboundCheck',{document:a.rc,location:'原料库 A-01',items:[{item:'葡萄糖',qty:60}],checks:[{name:'n',basis:'b',pass:true}],qualification:'q',evidence:'e',requestId:'HC-FREE'},executor),/没有生效的库区危险物料限制/);
  s=inspect(s,a.rc,[{item:'葡萄糖',qty:60}],'HC-1');
  assert.equal(inspect(s,a.rc,[{item:'葡萄糖',qty:60}],'HC-1'),s,'同一检查标识重复点击不新增记录');
  fails(()=>inspect(s,a.rc,[{item:'葡萄糖',qty:61}],'HC-1'),/同一入库安全检查标识对应不同内容/);
  assert.equal(s.hazardChecks.length,1);assert.equal(s.hazardChecks[0].result,'通过');assert.equal(s.hazardChecks[0].ruleVersion,1);
  s=cmd(s,a.rc,'execute');assert.deepEqual(s.hazardChecks[0].consumed,{葡萄糖:60});assert.equal(zoneQty(s),60);
  // A third receipt over capacity: the keeper's check records 不通过; execution is refused for every role; choosing another location carries it.
  let c=receiptTask(s,po,95,'HAZ-RCV-3');s=c.s;
  s=inspect(s,c.rc,[{item:'葡萄糖',qty:95}],'HC-3');const failed=s.hazardChecks.at(-1);
  assert.equal(failed.result,'不通过');assert.match(failed.reasons[0],/超出 5 kg/);
  fails(()=>cmd(s,c.rc,'execute'),/拒绝入库（规则硬拦截，任何岗位不可覆盖/);
  fails(()=>cmd(s,c.rc,'execute',admin),/当前用户无执行权限|执行/,'系统管理员同样不能强放');
  s=save(s,modules,c.rc,{lines:s.docs[c.rc].lines.map(l=>({...l,location:'原料库 A-01'}))},executor);
  s=cmd(s,c.rc,'execute');assert.equal(s.docs[c.rc].status,'已完成','返回选址至普通库位后入库');assert.equal(zoneQty(s),60);invariants(s);
});

test('F-HAZ-N05: every stock-in path into a governed zone is gated — transfer receipts consume the check partially, splits and unclassified material are refused, a newer rule version voids the check',()=>{
  let s=classify(seed(modules),'葡萄糖','TEST-易燃液体');s=publishZone(s,'待检区 A-02',zoneContent({capacity:80,threshold:''})).s;
  const mov=id('MOV');s=edit(s,mov,{调出位置:'原料库 A-01',调入位置:'待检区 A-02'},[{...s.docs[mov].lines[0],batch:'RM20260901',item:'葡萄糖',qty:50,actual:50,location:'待检区 A-02'}]);s=run(s,mov);
  const receive=(state,qty,request)=>transferAction(state,'receive',{document:mov,line:state.docs[mov].transfer.lines[0].id,qty,date:'2026-09-25',reason:'TEST-到货签收',requestId:request},executor);
  fails(()=>receive(s,20,'MOV-R0'),/入库前须由仓管员完成入库安全检查/);
  s=hazardAction(s,'inboundCheck',{document:mov,location:'待检区 A-02',items:[{item:'葡萄糖',qty:40}],checks:[{name:'TEST-包装',basis:'TEST-规程',pass:true}],qualification:'TEST-资格',evidence:'TEST-证据',requestId:'MOV-HC',date:'2026-09-25'},executor);
  s=receive(s,20,'MOV-R1');assert.equal(s.hazardChecks[0].consumed.葡萄糖,20);
  fails(()=>receive(s,30,'MOV-R2'),/超过入库安全检查覆盖的剩余数量 20 kg/,'分次接收按检查覆盖的剩余数量控制');
  s=receive(s,20,'MOV-R2');assert.equal(s.hazardChecks[0].consumed.葡萄糖,40);assert.equal(zoneQty(s),40);
  // A newer rule version invalidates the earlier check.
  s=hazardAction(s,'inboundCheck',{document:mov,location:'待检区 A-02',items:[{item:'葡萄糖',qty:10}],checks:[{name:'TEST-包装',basis:'TEST-规程',pass:true}],qualification:'TEST-资格',evidence:'TEST-证据',requestId:'MOV-HC2',date:'2026-09-25'},executor);
  s=publishZone(s,'待检区 A-02',zoneContent({capacity:90,threshold:''}),'2026-09-10').s;
  fails(()=>receive(s,10,'MOV-R3'),/规则已更新为 V2，原检查依据 V1 已失效/);
  // Split and repack into the zone has no keeper task, but the trial still refuses what does not fit.
  s=warehouseAction(s,'request',{requestId:'HAZ-SPLIT',date:'2026-09-30',inputs:[{batch:'RM20260901',qty:60}],outputs:[{batch:'HAZ-SPLIT-1',qty:60,location:'待检区 A-02'}],reason:'TEST-拆包'},maker);
  const job=s.stockTransformations.at(-1).id;s=warehouseAction(s,'approve',{id:job},reviewer);
  fails(()=>warehouseAction(s,'execute',{id:job},executor),/超过库容上限 90 kg/);
  // Unclassified material cannot enter a governed zone through any path.
  let u=classify(seed(modules),'葡萄糖','TEST-易燃液体');u=publishZone(u,'待检区 A-02').s;
  u=edit(u,mov,{调出位置:'成品库 C-02',调入位置:'待检区 A-02'},[{...u.docs[mov].lines[0],batch:'FG20260901',item:'生物多糖A',qty:20,actual:20,location:'待检区 A-02'}]);u=run(u,mov);
  u=hazardAction(u,'inboundCheck',{document:mov,location:'待检区 A-02',items:[{item:'生物多糖A',qty:20}],checks:[{name:'TEST-包装',basis:'TEST-规程',pass:true}],qualification:'TEST-资格',evidence:'TEST-证据',requestId:'MOV-HC-FG',date:'2026-09-25'},executor);
  assert.equal(u.hazardChecks.at(-1).result,'不通过');assert.match(u.hazardChecks.at(-1).reasons[0],/生物多糖A缺少已发布的危险属性分类/);
  fails(()=>receive(u,20,'MOV-FG'),/生物多糖A缺少已发布的危险属性分类/);
});

test('F-HAZ-N06: crossing the user-entered threshold raises one warning; handling, a simulated platform report with failure, unknown result, query and same-event retry; a new crossing after hand-over raises a new warning',()=>{
  let s=classify(seed(modules),'葡萄糖','TEST-易燃液体'),po;({s,po}=purchaseOrder(s));s=publishZone(s,'待检区 A-02').s;
  const receive=(state,qty,n)=>{const r=receiptTask(state,po,qty,'W-RCV-'+n);return cmd(inspect(r.s,r.rc,[{item:'葡萄糖',qty}],'W-HC-'+n),r.rc,'execute');};
  s=receive(s,60,1);assert.equal((s.hazardWarnings||[]).length,0,'未越过临界量不预警');
  s=receive(s,70,2);assert.equal(s.hazardWarnings.length,1);const w=s.hazardWarnings[0];assert.equal(w.status,'待处置');assert.equal(w.occupied,130);assert.equal(w.threshold,120);
  s=receive(s,10,3);assert.equal(s.hazardWarnings.length,1,'仍高于临界量的再次入库不重复预警');assert.equal(s.hazardWarnings[0].occupied,140);assert.equal(s.hazardWarnings[0].crossings.length,2);
  const handle=(state,u,values,request='W-HANDLE')=>hazardAction(state,'handleWarning',{id:w.id,requestId:request,disposition:'TEST-暂停该库位新增入库并安排移库',note:'TEST-已通知仓储负责人',evidence:'TEST-处置记录',report:'需上报',date:'2026-09-26',...values},u);
  fails(()=>handle(s,executor,{}),/安全专员（经办员）/);fails(()=>handle(s,maker,{note:''}),/处置方式与处置说明/);fails(()=>handle(s,maker,{report:''}),/是否向外部安全平台上报/);
  fails(()=>handle(s,maker,{report:'无需上报'}),/无需上报时请填写依据/);
  s=handle(s,maker,{});assert.equal(handle(s,maker,{}),s,'同一处置标识重复点击不变');assert.equal(s.hazardWarnings[0].status,'已处置待上报');
  const report=(state,outcome,eventId='SIM-HAZ-EVENT-1')=>hazardAction(state,'report',{id:w.id,eventId,outcome,date:'2026-09-26'},maker);
  s=report(s,'未知未接收');assert.equal(s.hazardWarnings[0].report.status,'结果未知');
  fails(()=>report(s,'成功'),/结果未知时先查询原事件/);fails(()=>report(s,'成功','SIM-HAZ-EVENT-2'),/请先查询原事件，不能另建事件绕过/);
  s=hazardAction(s,'query',{id:w.id},maker);assert.equal(s.hazardWarnings[0].report.status,'发送失败');
  fails(()=>report(s,'成功','SIM-HAZ-EVENT-2'),/使用同一事件标识重试/);
  s=report(s,'失败');assert.equal(s.hazardWarnings[0].report.status,'发送失败');
  s=report(s,'未知已接收');assert.equal(s.hazardWarnings[0].report.status,'结果未知');assert.equal(s.hazardWarnings[0].status,'已处置待上报');
  s=hazardAction(s,'query',{id:w.id},maker);const done=s.hazardWarnings[0];
  assert.equal(done.report.status,'已接收（模拟）');assert.equal(done.status,'预警已交接');assert.equal(done.report.attempts,3);assert.equal(s.hazardPlatformReceipts.length,1,'平台回执唯一且与处置分开保存');
  assert.equal(report(s,'成功'),s,'已取得回执的同一事件重复发送不变');
  // Stock falls below the threshold (approved count loss), then a new receipt crosses it again: a new warning.
  const count=id('COUNT'),lot=s.batches.find(b=>b.location==='待检区 A-02'&&b.qty===70);
  s=run(edit(s,count,{盘点范围:'待检区',差异原因:'TEST-复盘'},[{...s.docs[count].lines[0],batch:lot.id,location:'待检区 A-02',actual:30,reason:'TEST-复盘少 40 kg'}]),count);assert.equal(zoneQty(s),100);
  s=receive(s,30,4);assert.equal(s.hazardWarnings.length,2);assert.equal(s.hazardWarnings[1].status,'待处置');assert.equal(s.hazardWarnings[1].occupied,130);
  s=hazardAction(s,'handleWarning',{id:s.hazardWarnings[1].id,requestId:'W2',disposition:'TEST-移库',note:'TEST-说明',evidence:'TEST-证据',report:'无需上报',reportBasis:'TEST-未达到上报条件（企业确认）',date:'2026-09-27'},maker);
  assert.equal(s.hazardWarnings[1].status,'预警已交接');assert.equal(s.hazardWarnings[1].report,undefined);
});

// ---- F-SAMPLE helpers ----------------------------------------------------------------------------------------
function registerSample(s,batch,number,extra={}){
  const k=id('SAMPLE');
  s=edit(s,k,{批次:batch,留样编号:number,位置:'TEST-留样柜 3-2',留样数量:1.25,到期日:'2026-12-31',法定留存截止日期:'2027-06-30',法定留存依据:'TEST-客户合同留样条款',...extra});
  return run(s,k);
}
const request=(s,payload,u=maker)=>sampleAction(s,'request',{org,date:'2026-09-26',...payload},u,modules);
const decide=(s,action,payload,u)=>sampleAction(s,action,{date:'2026-09-26',...payload},u,modules);
const requestOf=(s,key)=>s.sampleRequests.find(r=>r.requestId===key);
const retest=(sample,qty,key,extra={})=>({sample,type:'复检调取',qty,originalInspection:'OPENING-QC-RM20260901',objection:'TEST-客户投诉含量偏低',requestId:key,...extra});
function retrieve(s,sample,qty,key,inspection='OPENING-QC-RM20260901'){
  s=request(s,retest(sample,qty,key,{originalInspection:inspection}));const r=requestOf(s,key);
  s=decide(s,'approve',{id:r.id,requestId:key+'-A'},reviewer);s=decide(s,'execute',{id:r.id,requestId:key+'-E',evidence:'TEST-调取交接单'},executor);
  return {s,r:requestOf(s,key)};
}
function runRetest(s,qc,result){s=edit(s,qc,{},s.docs[qc].lines.map(l=>({...l,result})));return run(s,qc);}

test('F-SAMPLE-N02/N03/N04: requests keep the original conclusion, approval reserves the balance, execution derives one re-test QC, repeats are idempotent, cancellation releases the reservation',()=>{
  let s=registerSample(seed(modules),'RM20260901','LY-TEST-RM-1');
  const sample=retainedSampleFor(s,id('SAMPLE'));
  assert.deepEqual([sample.id,sample.qty,sample.balance,sample.reserved,sample.legalRetention.until,sample.status],['LY-TEST-RM-1',1.25,1.25,0,'2027-06-30','在库']);
  const duplicate=create(s,modules,'SAMPLE',maker);
  fails(()=>run(save(duplicate.s,modules,duplicate.id,{fields:{...s.docs[id('SAMPLE')].fields},lines:structuredClone(s.docs[id('SAMPLE')].lines)},maker),duplicate.id),/留样编号已登记：LY-TEST-RM-1/,'留样编号同组织唯一');
  fails(()=>request(s,retest('LY-TEST-RM-1',0.4,'SR-X'),reviewer),/取样员（经办员）/);
  fails(()=>request(s,retest('LY-TEST-RM-1',0.4,'SR-OLD',{originalInspection:'TEST-已被替代的检验单'})),/原检验报告已不是批次当前有效版本/);
  fails(()=>request(s,retest('LY-TEST-RM-1',1.5,'SR-BIG')),/留样余额不足/);
  fails(()=>request(s,{...retest('LY-TEST-RM-1',0.4,'SR-ARB'),type:'仲裁调取'}),/仲裁调取须引用合同/);
  fails(()=>request(s,retest('LY-TEST-RM-1',0.4,'SR-NO',{objection:''})),/异议来源与理由/);
  s=request(s,retest('LY-TEST-RM-1',0.4,'SR-1'));const first=requestOf(s,'SR-1');
  assert.equal(first.status,'待审核');assert.equal(first.round,1);assert.deepEqual([first.snapshot.batchQuality,first.snapshot.batchReportVersion],['已放行',1]);
  const rm=s.batches.find(b=>b.id==='RM20260901');assert.deepEqual([rm.quality,rm.reportVersion,rm.inspection],['已放行',1,'OPENING-QC-RM20260901'],'提交申请保留原结论');
  assert.equal(request(s,retest('LY-TEST-RM-1',0.4,'SR-1')),s,'同一申请标识重复提交不新增');
  fails(()=>request(s,retest('LY-TEST-RM-1',0.45,'SR-1')),/同一留样申请标识对应不同内容/);
  // Reject with reason, then resubmit as a new request; the requester can withdraw a pending one.
  fails(()=>decide(s,'reject',{id:first.id,requestId:'SR-1-R'},reviewer),/驳回原因/);
  fails(()=>decide(s,'approve',{id:first.id,requestId:'SR-1-M'},maker),/不同于申请人的质量负责人/);
  s=decide(s,'reject',{id:first.id,requestId:'SR-1-R',reason:'TEST-异议依据不足'},reviewer);assert.equal(requestOf(s,'SR-1').status,'已退回');
  s=request(s,retest('LY-TEST-RM-1',0.4,'SR-2',{objection:'TEST-补充客户检测报告'}));
  s=request(s,retest('LY-TEST-RM-1',0.35,'SR-3'));s=request(s,retest('LY-TEST-RM-1',0.6,'SR-4'));
  fails(()=>decide(s,'withdraw',{id:requestOf(s,'SR-4').id,reason:'x'},reviewer),/仅申请人/);
  s=decide(s,'approve',{id:requestOf(s,'SR-2').id,requestId:'SR-2-A'},reviewer);s=decide(s,'approve',{id:requestOf(s,'SR-3').id,requestId:'SR-3-A'},reviewer);
  assert.equal(retainedSampleFor(s,id('SAMPLE')).reserved,0.75);
  fails(()=>decide(s,'approve',{id:requestOf(s,'SR-4').id,requestId:'SR-4-A'},reviewer),/留样余额不足：余额 1\.25 kg，其他已批准未执行 0\.75 kg，本次 0\.6 kg/,'先批准者预留后，后者批准被拒');
  s=decide(s,'withdraw',{id:requestOf(s,'SR-4').id,reason:'TEST-改为下次复检'},maker);assert.equal(requestOf(s,'SR-4').status,'已撤回');
  // Execution by an executor who is not the approver: balance, reservation and one re-test QC per request.
  const two=requestOf(s,'SR-2');
  fails(()=>decide(s,'execute',{id:two.id,requestId:'SR-2-E',evidence:'e'},reviewer),/执行员办理/);
  s=decide(s,'execute',{id:two.id,requestId:'SR-2-E',evidence:'TEST-调取交接单'},executor);
  const executed=requestOf(s,'SR-2'),qc=s.docs[executed.qc];
  assert.equal(executed.status,'复检中');assert.equal(qc.code,'QC');assert.equal(qc.sampleRequest,executed.id);assert.equal(qc.originalInspection,'OPENING-QC-RM20260901');assert.equal(qc.fields.检验类型,'复检');assert.equal(qc.fields.报告版本,2);assert.equal(qc.fields.样品编号,'LY-TEST-RM-1');
  assert.equal(decide(s,'execute',{id:two.id,requestId:'SR-2-E',evidence:'TEST-调取交接单'},executor),s,'重复点击执行不重复扣减、不重复生成检验单');
  fails(()=>decide(s,'execute',{id:two.id,requestId:'SR-2-E2',evidence:'TEST-调取交接单'},executor),/尚未批准或已办理/);
  s=decide(s,'execute',{id:requestOf(s,'SR-3').id,requestId:'SR-3-E',evidence:'TEST-调取交接单 2'},executor);
  let ledger=retainedSampleFor(s,id('SAMPLE'));assert.deepEqual([ledger.balance,ledger.reserved],[0.5,0]);
  assert.equal(Object.values(s.docs).filter(d=>d.code==='QC'&&d.sampleRequest).length,2);
  // An approved request no longer needed is cancelled by its requester; the reservation is released.
  s=request(s,retest('LY-TEST-RM-1',0.2,'SR-5'));s=decide(s,'approve',{id:requestOf(s,'SR-5').id,requestId:'SR-5-A'},reviewer);
  assert.equal(retainedSampleFor(s,id('SAMPLE')).reserved,0.2);
  s=decide(s,'cancel',{id:requestOf(s,'SR-5').id,reason:'TEST-客户撤回异议'},maker);
  ledger=retainedSampleFor(s,id('SAMPLE'));assert.deepEqual([ledger.reserved,ledger.balance,requestOf(s,'SR-5').status],[0,0.5,'已撤销']);invariants(s);
});

test('F-SAMPLE-N03: destruction needs expiry, the end of a legal retention, no open re-test and no active recall, and takes the whole balance',()=>{
  let s=registerSample(seed(modules),'FG20260901','LY-TEST-FG-1');
  const destroy=(state,date,key,qty=1.25)=>request(state,{sample:'LY-TEST-FG-1',type:'到期销毁',qty,reason:'TEST-到期销毁依据',date,requestId:key});
  fails(()=>destroy(s,'2026-12-01','D-1'),/留样未到期（到期日 2026-12-31）/);
  fails(()=>destroy(s,'2027-01-05','D-2'),/有法定留存义务不得销毁（留存至 2027-06-30/);
  fails(()=>destroy(s,'2027-07-01','D-3',1),/须一次销毁全部余额 1\.25 kg/);
  s=request(s,retest('LY-TEST-FG-1',0.25,'D-RT',{originalInspection:'OPENING-QC-FG20260901'}));
  fails(()=>destroy(s,'2027-07-01','D-4'),/存在未关闭的复检或仲裁/);
  s=decide(s,'withdraw',{id:requestOf(s,'D-RT').id,reason:'TEST-撤回'},maker);
  const recalled=run(edit(s,id('TRACE'),{批次:'FG20260901',新报告版本:2,改判原因:'TEST-复验异常'}),id('TRACE'));
  fails(()=>destroy(recalled,'2027-07-01','D-5'),/有效召回中，不能销毁留样/);
  s=destroy(s,'2027-07-01','D-6');const r=requestOf(s,'D-6');
  s=decide(s,'approve',{id:r.id,requestId:'D-6-A',date:'2027-07-01'},reviewer);
  fails(()=>decide(s,'execute',{id:r.id,requestId:'D-6-E',date:'2027-07-02'},executor),/销毁证据/);
  s=decide(s,'execute',{id:r.id,requestId:'D-6-E',date:'2027-07-02',evidence:'TEST-销毁记录及照片'},executor);
  const ledger=retainedSampleFor(s,id('SAMPLE'));assert.deepEqual([ledger.balance,ledger.status,requestOf(s,'D-6').status],[0,'已销毁','已销毁']);
  fails(()=>request(s,retest('LY-TEST-FG-1',0.1,'D-7',{originalInspection:'OPENING-QC-FG20260901'})),/留样已销毁或不在库/);
  fails(()=>registerSample(seed(modules),'FG20260901','LY-TEST-FG-2',{法定留存依据:''}),/法定留存义务须同时填写截止日期和依据/);
});

test('F-SAMPLE-N03: a request whose original report was superseded before approval or execution is refused',()=>{
  let s=registerSample(seed(modules),'FG20260901','LY-TEST-FG-3');
  s=request(s,retest('LY-TEST-FG-3',0.3,'V-1',{originalInspection:'OPENING-QC-FG20260901'}));
  const regraded=run(edit(s,id('TRACE'),{批次:'FG20260901',新报告版本:2,改判原因:'TEST-复验异常'}),id('TRACE'));
  fails(()=>decide(regraded,'approve',{id:requestOf(s,'V-1').id,requestId:'V-1-A'},reviewer),/原检验报告已不是批次当前有效版本（当前 TRACE-202609-0001 V2）/);
  s=decide(s,'approve',{id:requestOf(s,'V-1').id,requestId:'V-1-A'},reviewer);
  const later=run(edit(s,id('TRACE'),{批次:'FG20260901',新报告版本:2,改判原因:'TEST-复验异常'}),id('TRACE'));
  fails(()=>decide(later,'execute',{id:requestOf(s,'V-1').id,requestId:'V-1-E',evidence:'e'},executor),/原检验报告已不是批次当前有效版本/);
});

test('F-SAMPLE-N05/N06: a failing re-test of a used batch hands over to TRACE without a second report version; confirmation is independent and idempotent',()=>{
  let s=registerSample(seed(modules),'RM20260901','LY-TEST-RM-2'),r;
  ({s,r}=retrieve(s,'LY-TEST-RM-2',0.4,'N6-1'));
  s=runRetest(s,r.qc,90);r=requestOf(s,'N6-1');
  assert.equal(r.status,'改判影响待确认');assert.deepEqual([r.result.quality,r.result.reportVersion,r.result.previousQuality,r.result.previousVersion],['不合格',2,'已放行',1]);
  const batch=s.batches.find(b=>b.id==='RM20260901');assert.deepEqual([batch.quality,batch.reportVersion,batch.inspection],['不合格',2,r.qc]);
  const mrb=Object.values(s.docs).find(d=>d.code==='MRB'&&d.source===r.qc);assert.ok(mrb,'不合格复检按既有检验流程派生质量处置');
  const confirm=(state,decision,u=reviewer,extra={})=>decide(state,'confirmImpact',{id:r.id,requestId:'N6-C',decision,reason:'TEST-复检含量 90% 低于标准，下游已投产',valueNote:'TEST-价值净差按质量处置单处理，不另生成凭证',valueRefs:[mrb.id],...extra},u);
  fails(()=>confirm(s,'交追溯召回',executor),/质量负责人（审核员）/);
  fails(()=>confirm(s,'归档'),/复检结论不合格且下游已使用，须交追溯召回/);
  fails(()=>confirm(s,'交追溯召回',reviewer,{valueNote:''}),/价值净差处理说明/);
  fails(()=>confirm(s,'交追溯召回',reviewer,{valueRefs:['TEST-无关单据']}),/价值引用须为本批次已有的质量处置或损失单据/);
  const traces=state=>Object.values(state.docs).filter(d=>d.code==='TRACE').length,before=traces(s);
  s=confirm(s,'交追溯召回');r=requestOf(s,'N6-1');
  assert.equal(r.status,'已交追溯');assert.equal(traces(s),before+1);assert.equal(confirm(s,'交追溯召回'),s,'重复确认不再生成追溯单');
  fails(()=>decide(s,'confirmImpact',{id:r.id,requestId:'N6-C2',decision:'交追溯召回',reason:'x',valueNote:'y'},reviewer),/复检结论尚未形成或已确认/);
  const trace=s.docs[r.trace];assert.deepEqual([trace.retestSource,trace.fields.批次,trace.fields.新报告版本,trace.lines.length],[r.qc,'RM20260901',2,0]);
  fails(()=>cmd(edit(s,trace.id,{新报告版本:3}),trace.id,'submit',maker),/复检改判承接须引用批次当前的复检报告/,'承接复检时不另签发新版本');
  s=run(s,trace.id);
  const regraded=s.batches.find(b=>b.id==='RM20260901');
  assert.deepEqual([regraded.reportVersion,regraded.inspection,(regraded.reportHistory||[]).length],[2,r.qc,0],'未签发第二个报告版本');
  assert.equal(s.docs[trace.id].traceSource.mode,'复检改判承接');
  const rc=s.recalls.find(x=>x.source===trace.id);assert.ok(rc.active&&rc.scope.includes('FG20260901'),'召回范围含下游批次');assert.equal(recallScopeStatus(rc),'待批准');
});

test('F-SAMPLE-N06: a passing re-test, or a failing one on an unused batch, is archived; a higher report version before confirmation forces a re-assessment',()=>{
  let s=registerSample(seed(modules),'FG20260901','LY-TEST-FG-4'),r;
  ({s,r}=retrieve(s,'LY-TEST-FG-4',0.3,'N6-P','OPENING-QC-FG20260901'));
  s=runRetest(s,r.qc,98);r=requestOf(s,'N6-P');assert.equal(r.result.quality,'合格待放行');
  const confirm=(state,decision)=>decide(state,'confirmImpact',{id:r.id,requestId:'N6-P-C',decision,reason:'TEST-复检合格',valueNote:'TEST-无价值净差'},reviewer);
  fails(()=>confirm(s,'交追溯召回'),/复检结论合格，无需交追溯召回；请归档/);
  const overridden=run(edit(s,id('TRACE'),{批次:'FG20260901',新报告版本:3,改判原因:'TEST-另案改判'}),id('TRACE'));
  fails(()=>confirm(overridden,'归档'),/批次报告已被更高版本覆盖/);
  s=confirm(s,'归档');assert.equal(requestOf(s,'N6-P').status,'已归档');assert.equal(Object.values(s.docs).filter(d=>d.code==='TRACE'&&d.retestSource).length,0);
  let u=registerSample(seed(modules),'FG20260901','LY-TEST-FG-5');({s:u,r}=retrieve(u,'LY-TEST-FG-5',0.3,'N6-U','OPENING-QC-FG20260901'));u=runRetest(u,r.qc,80);
  fails(()=>decide(u,'confirmImpact',{id:r.id,requestId:'N6-U-C',decision:'交追溯召回',reason:'x',valueNote:'y'},reviewer),/复检不合格但下游未使用/);
  u=decide(u,'confirmImpact',{id:r.id,requestId:'N6-U-C',decision:'归档',reason:'TEST-未发货未投产',valueNote:'TEST-由不合格处置单承接价值'},reviewer);assert.equal(requestOf(u,'N6-U').status,'已归档');
});

// ---- F-TRACE helpers -----------------------------------------------------------------------------------------
function soldToTwoCustomers(){
  const prerequisites=prepareExistingMaterialCompliance(seed(modules),{item:'生物多糖A',activity:'销售',date:'2026-09-25',use:'食品配料',market:'国内'});let s=prerequisites.s;const so=id('SO'),template=structuredClone(s.docs[so]);s=selectFixtureCompliance(s,so,{documents:[prerequisites.id],use:'食品配料',market:'国内'});
  s=edit(s,so,{},[{...s.docs[so].lines[0],qty:40,weight:40,price:20}]);s=run(s,so);const ship1=child(s,so,'SHIP');s=selectFixtureCompliance(s,ship1,{});s=run(s,ship1);
  const second=create(s,modules,'SO',maker);s=save(second.s,modules,second.id,{fields:{...template.fields,客户:'华东生物科技有限公司'},lines:[{...template.lines[0],qty:30,weight:30,price:20}]},maker);
  s=selectFixtureCompliance(s,second.id,{documents:[prerequisites.id],use:'食品配料',market:'国内'});s=run(s,second.id);const ship2=child(s,second.id,'SHIP');s=selectFixtureCompliance(s,ship2,{});s=run(s,ship2);
  return {s,ship1,ship2};
}
const scopeValues=(rc,extra={})=>({requestId:'SCOPE-1',fingerprint:recallScopeFingerprint(rc),level:'TEST-二级（企业分级待确认）',responsibilities:{inventory:'TEST-仓储主管 隔离待处置',transit:'',outside:'',sold:'TEST-销售经理 联系客户追回'},date:'2026-09-26',...extra});

test('F-TRACE-N01: the new report version is checked when the re-grade is submitted and approved; a draft has no recall lines; reject and resubmit',()=>{
  let s=seed(modules);const trace=id('TRACE');
  fails(()=>cmd(edit(s,trace,{批次:'FG20260901',新报告版本:1,改判原因:'TEST-复验异常'}),trace,'submit',maker),/新报告版本须为大于当前有效版本的正整数/);
  s=cmd(edit(s,trace,{批次:'FG20260901',新报告版本:2,改判原因:'TEST-复验异常'}),trace,'submit',maker);
  const other=create(s,modules,'TRACE',maker);assert.deepEqual(other.s.docs[other.id].lines,[],'新建追溯单不带客户明细');
  s=run(save(other.s,modules,other.id,{fields:{批次:'FG20260901',新报告版本:2,改判原因:'TEST-另一复核签发'}},maker),other.id);
  assert.equal(s.batches.find(b=>b.id==='FG20260901').reportVersion,2);
  fails(()=>cmd(s,trace,'approve',reviewer),/新报告版本须为大于当前有效版本的正整数/,'提交后批次被升版，批准被拒');
  s=cmd(s,trace,'reject',reviewer,{reason:'TEST-批次已由他单升版'});s=edit(s,trace,{新报告版本:3});s=run(s,trace);
  const root=s.batches.find(b=>b.id==='FG20260901');assert.deepEqual([root.reportVersion,root.reportHistory.map(h=>h.replacedBy)],[3,[2,3]]);
  assert.equal(s.recalls.filter(r=>r.source===trace).length,1,'执行只创建一次召回');
});

test('F-TRACE-N04: the recall scope is approved by an independent quality lead with a fingerprint; growth during the recall needs re-approval; rejection keeps containment',()=>{
  let {s}=soldToTwoCustomers();const trace=id('TRACE');
  s=run(edit(s,trace,{批次:'FG20260901',新报告版本:2,改判原因:'TEST-复验异常'}),trace);
  let rc=s.recalls[0];assert.equal(rc.executedBy,'u3');assert.equal(recallScopeStatus(rc),'待批准');assert.deepEqual(rc.sold.map(r=>r.customer).sort(),['华东生物科技有限公司','华北食品配料有限公司']);
  const recover=(state,key='REC-1')=>cmd(state,trace,'recoverRecall',executor,{qty:5,reason:'TEST-客户退回交接单',requestId:key});
  fails(()=>recover(s),/召回范围尚待质量负责人批准/);
  fails(()=>cmd(s,trace,'closeRecall',reviewer,{reason:'r',customerEvidence:'c',financialEvidence:'f',capaEvidence:'x'}),/召回范围尚待质量负责人批准/);
  fails(()=>cmd(s,trace,'approveRecallScope',maker,scopeValues(rc)),/质量负责人（审核员）/);
  fails(()=>cmd(s,trace,'approveRecallScope',executor,scopeValues(rc)),/质量负责人（审核员）/);
  const granted=structuredClone(s);granted.configuration.push({id:'TEST-PERM-U3',type:'permission',key:'u3-quality',name:'TEST 授予执行员审核职责',status:'有效',effective:'2026-09-01',version:1,org,content:{user:'u3',role:'审核员',scope:org,operations:['查询','审核','保存','执行']}});
  fails(()=>cmd(granted,trace,'approveRecallScope',executor,scopeValues(rc)),/执行「冻结并创建召回」的人员不能批准或驳回本召回范围/);
  fails(()=>cmd(s,trace,'approveRecallScope',reviewer,scopeValues(rc,{fingerprint:'stale'})),/召回范围在打开页面后已变化/);
  fails(()=>cmd(s,trace,'approveRecallScope',reviewer,scopeValues(rc,{level:''})),/请录入召回等级/);
  fails(()=>cmd(s,trace,'approveRecallScope',reviewer,scopeValues(rc,{responsibilities:{sold:'x'}})),/请填写在库部分的处置责任人/);
  // Rejection: containment stays; then approval.
  const frozen=s.batches.find(b=>b.id==='FG20260901').freeze;
  fails(()=>cmd(s,trace,'rejectRecallScope',reviewer,scopeValues(rc,{requestId:'SCOPE-R'})),/驳回原因/);
  s=cmd(s,trace,'rejectRecallScope',reviewer,scopeValues(rc,{requestId:'SCOPE-R',reason:'TEST-在途清单待核对'}));
  rc=s.recalls[0];assert.equal(recallScopeStatus(rc),'范围被驳回');assert.equal(s.batches.find(b=>b.id==='FG20260901').freeze,frozen,'驳回不解除冻结');fails(()=>recover(s),/召回范围被驳回/);
  s=cmd(s,trace,'approveRecallScope',reviewer,scopeValues(rc));rc=s.recalls[0];
  assert.equal(recallScopeStatus(rc),'已批准');assert.equal(rc.scopeApproval.round,1);assert.deepEqual(rc.notifications.map(n=>[n.customer,n.qty,n.status]),[['华北食品配料有限公司',40,'待通知'],['华东生物科技有限公司',30,'待通知']]);
  assert.deepEqual(cmd(s,trace,'approveRecallScope',reviewer,scopeValues(rc)).recalls,s.recalls,'同一审批标识重复点击不变');
  fails(()=>cmd(s,trace,'approveRecallScope',reviewer,scopeValues(rc,{level:'TEST-一级'})),/同一召回范围审批标识对应不同内容/);
  fails(()=>cmd(s,trace,'approveRecallScope',reviewer,scopeValues(rc,{requestId:'SCOPE-2'})),/已批准且未变化/);
  s=recover(s);assert.equal(s.recalls[0].recovered,5);
  // A count gain on the recalled lot during the recall grows the scope: recovery stops until the scope is approved again.
  const count=id('COUNT'),lot=s.batches.find(b=>b.id==='FG20260901');
  s=run(edit(s,count,{盘点范围:'成品库',差异原因:'TEST-复盘多出'},[{...s.docs[count].lines[0],batch:'FG20260901',location:'成品库 C-02',actual:lot.qty+2.5,reason:'TEST-复盘多出'}]),count);
  rc=s.recalls[0];assert.equal(recallScopeStatus(rc),'范围已扩大待补批');assert.equal(rc.recovered,5,'已执行追回不回滚');fails(()=>recover(s,'REC-2'),/范围已扩大/);
  s=cmd(s,trace,'approveRecallScope',reviewer,scopeValues(rc,{requestId:'SCOPE-3'}));assert.equal(s.recalls[0].scopeApproval.round,2);
  s=recover(s,'REC-2');assert.equal(s.recalls[0].recovered,10);invariants(s);
});

test('F-TRACE-N05/N07/N08: per-customer notices and replies, a value hand-over that references executed records without new vouchers, and closure only on both',()=>{
  let {s,ship1}=soldToTwoCustomers();const trace=id('TRACE');
  s=run(edit(s,trace,{批次:'FG20260901',新报告版本:2,改判原因:'TEST-复验异常'}),trace);
  const notify=(state,customer,key,u=maker,extra={})=>cmd(state,trace,'notifyRecallCustomer',u,{requestId:key,customer,channel:'TEST-电话及邮件',noticeRef:'TEST-通知-'+key,notifiedAt:'2026-09-26',...extra});
  const reply=(state,customer,key,extra={})=>cmd(state,trace,'registerRecallReceipt',maker,{requestId:key,customer,response:'已确认',heldQty:12.5,evidence:'TEST-客户回函',receivedAt:'2026-09-27',...extra});
  fails(()=>notify(s,'华北食品配料有限公司','N-0'),/召回范围尚待/);
  s=cmd(s,trace,'approveRecallScope',reviewer,scopeValues(s.recalls[0]));
  fails(()=>notify(s,'华北食品配料有限公司','N-R',reviewer),/销售员（经办员）/);
  fails(()=>notify(s,'TEST-未发货客户','N-X'),/客户不在已批准的召回已售范围内/);
  fails(()=>reply(s,'华北食品配料有限公司','RC-0'),/请先登记通知，再登记客户回执/);
  s=notify(s,'华北食品配料有限公司','N-A');assert.deepEqual(notify(s,'华北食品配料有限公司','N-A').recalls,s.recalls,'重复点击不重复登记通知');
  fails(()=>notify(s,'华北食品配料有限公司','N-A',maker,{channel:'TEST-短信'}),/同一客户通知或回执标识对应不同内容/);
  fails(()=>reply(s,'华北食品配料有限公司','RC-A',{heldQty:41}),/不能超过该客户的召回已售数量 40 kg/);
  fails(()=>reply(s,'华北食品配料有限公司','RC-A',{receivedAt:'2026-09-25'}),/回执日期不能早于最近一次通知/);
  s=reply(s,'华北食品配料有限公司','RC-A');s=notify(s,'华东生物科技有限公司','N-B');
  fails(()=>cmd(s,trace,'closeRecall',reviewer,{reason:'TEST-核对',customerEvidence:'c',financialEvidence:'f',capaEvidence:'x'}),/客户通知与回执未登记：华东生物科技有限公司/);
  s=reply(s,'华东生物科技有限公司','RC-B',{response:'未响应',heldQty:'',evidence:'TEST-三次电话未接通记录'});
  assert.deepEqual(s.recalls[0].notifications.map(n=>n.status),['已回执','未响应待跟进']);
  fails(()=>cmd(s,trace,'closeRecall',reviewer,{reason:'TEST-核对',customerEvidence:'c',financialEvidence:'f',capaEvidence:'x'}),/财务复核人尚未确认价值交接/);
  // Executed value records of the recall: a scrapped part of the recalled lot and a red-flushed invoice of a recalled shipment.
  const mrb=id('MRB');s=run(edit(s,mrb,{批次:'FG20260901',处置方式:'报废',处置数量:10,风险依据:'TEST-召回批报废'}),mrb);
  s=salesAction(s,'delivery',{shipment:ship1,requestId:'GAP60-DELIVERY',date:'2026-09-25',evidence:'TEST-客户签收',lines:[{sourceLine:s.docs[ship1].lines[0].id,qty:40}]},executor);s=run(s,child(s,ship1,'AR'));
  const ar=s.receivables.find(a=>a.ship===ship1);assert.ok(ar,'召回发货单已确认收入');
  {
    s=salesAction(s,'invoice',{requestId:'GAP60-INV',number:'TEST-INV-1',customer:ar.customer,date:'2026-09-26',lines:[{shipment:ship1,sourceLine:s.docs[ship1].lines[0].id,receivable:ar.id,qty:10,taxRate:13}]},maker);
    const invoice=s.salesInvoices.at(-1);
    s=salesAdjustmentAction(s,'request',{requestId:'GAP60-CREDIT',kind:'发票红冲',invoice:invoice.id,date:'2026-09-28',reason:'TEST-召回折让',lines:[{line:invoice.lines[0].id,qty:5}]},maker);
    const adjust=s.salesAdjustmentRequests.at(-1).id;s=salesAdjustmentAction(s,'approve',{id:adjust},reviewer);s=salesAdjustmentAction(s,'execute',{id:adjust},executor);
  }
  const candidates=recallValueCandidates(s,s.recalls[0]);assert.ok(candidates.some(c=>c.kind==='质量处置'&&c.id===mrb&&c.amount>0&&c.vouchers.length>0));
  assert.ok(candidates.some(c=>c.kind==='销售红冲'&&c.source===ship1&&c.vouchers.length>0),'已执行的销售红冲按召回发货单列为候选');
  const value=(state,u,extra={},key='VAL-1')=>cmd(state,trace,'reviewRecallValue',u,{requestId:key,references:[{kind:'质量处置',id:mrb}],note:'TEST-报废损失已记账',date:'2026-09-29',...extra});
  fails(()=>value(s,reviewer),/财务复核人（记账员）/);
  fails(()=>value(s,poster,{references:[]}),/请勾选已执行的价值记录，或填写无财务影响依据/);
  fails(()=>value(s,poster,{references:[{kind:'销售红冲',id:'TEST-无关红冲'}]}),/不是本召回发货单或批次已执行的价值记录/);
  const vouchers=structuredClone(s.vouchers),references=[{kind:'质量处置',id:mrb},...candidates.filter(c=>c.kind==='销售红冲').map(c=>({kind:c.kind,id:c.id}))];
  s=value(s,poster,{references});
  assert.deepEqual(s.vouchers,vouchers,'价值交接不生成或改写凭证');assert.deepEqual(value(s,poster,{references}).recalls,s.recalls,'重复确认不变');
  const review=s.recalls[0].valueReview;assert.equal(review.version,1);assert.deepEqual(review.references.map(r=>r.kind).sort(),references.map(r=>r.kind).sort());
  s=value(s,poster,{references,note:'TEST-补充对账说明'},'VAL-2');assert.equal(s.recalls[0].valueReviews.length,2,'再次交接形成新版本，旧版本保留');
  // Another recall covering the same lot cannot claim the same original event.
  const other=create(s,modules,'TRACE',maker);let t=run(save(other.s,modules,other.id,{fields:{批次:'RM20260901',新报告版本:2,改判原因:'TEST-原料复验异常'}},maker),other.id);
  const second=t.recalls.find(r=>r.source===other.id);t=cmd(t,other.id,'approveRecallScope',reviewer,{...scopeValues(second),requestId:'SCOPE-OTHER'});
  fails(()=>cmd(t,other.id,'reviewRecallValue',poster,{requestId:'VAL-OTHER',references:[{kind:'质量处置',id:mrb}]}),/已被其他召回引用/);
  s=cmd(s,trace,'closeRecall',reviewer,{reason:'TEST-华东客户未响应，由销售持续跟踪',customerEvidence:'TEST-通知回执见逐客户记录',financialEvidence:'TEST-价值交接第2版',capaEvidence:'TEST-CAPA 已验证'});
  const closure=s.recalls[0].closure;
  assert.deepEqual(closure.unresponsive,['华东生物科技有限公司']);assert.equal(closure.valueReview.version,2);assert.equal(closure.scope.round,1);
  assert.equal(s.recalls[0].notifications[1].status,'未响应待跟进','未响应客户保留待办');invariants(s);
});

test('F-HAZ-N06 D6: a repeated platform send or query with the same request identifier replays the recorded result; other content under that identifier is refused',()=>{
  let s=classify(seed(modules),'葡萄糖','TEST-易燃液体'),po;({s,po}=purchaseOrder(s));s=publishZone(s,'待检区 A-02').s;
  for(const [qty,n] of [[60,1],[70,2]]){const r=receiptTask(s,po,qty,'D6-RCV-'+n);s=cmd(inspect(r.s,r.rc,[{item:'葡萄糖',qty}],'D6-HC-'+n),r.rc,'execute');}
  const w=s.hazardWarnings[0];
  s=hazardAction(s,'handleWarning',{id:w.id,requestId:'D6-HANDLE',disposition:'TEST-移库',note:'TEST-说明',evidence:'TEST-证据',report:'需上报',date:'2026-09-26'},maker);
  const send=(state,outcome,requestId)=>hazardAction(state,'report',{id:w.id,eventId:'D6-EVENT',outcome,requestId,date:'2026-09-26'},maker);
  s=send(s,'失败','D6-SEND-1');assert.equal(s.hazardWarnings[0].report.attempts,1);
  assert.equal(send(s,'失败','D6-SEND-1'),s,'同一发送标识重复点击不重复投递');
  fails(()=>send(s,'成功','D6-SEND-1'),/同一平台办理标识对应不同内容/);
  s=send(s,'未知未接收','D6-SEND-2');assert.equal(s.hazardWarnings[0].report.status,'结果未知');
  const query=(state,requestId,u=maker)=>hazardAction(state,'query',{id:w.id,requestId},u);
  s=query(s,'D6-QUERY-1');assert.equal(s.hazardWarnings[0].report.status,'发送失败');
  assert.equal(query(s,'D6-QUERY-1'),s,'同一查询标识第二次点击返回已记录结果，不报错');
  fails(()=>hazardAction(s,'report',{id:w.id,eventId:'D6-EVENT',outcome:'成功',requestId:'D6-QUERY-1'},maker),/同一平台办理标识对应不同内容/);
  fails(()=>query(s,'D6-QUERY-2'),/只查询结果未知的原上报事件/,'新的查询标识仍按当前状态校验');
  s=send(s,'未知已接收','D6-SEND-3');s=query(s,'D6-QUERY-3');
  assert.equal(s.hazardWarnings[0].status,'预警已交接');assert.equal(query(s,'D6-QUERY-3'),s);assert.equal(s.hazardPlatformReceipts.length,1);
});
