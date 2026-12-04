import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {srcTree,hasCode,findCode,countCode,callsTo,pattern,matches,block,inFunction,listOf,jsxAttributes,jsxChildren,
  jsxOpening,pageTree,domainPanelsTree} from './helpers/source-ast.mjs';
// WP-04 R2: page facts are read from the page: main.jsx and the files split from it (helpers/source-ast.mjs pageTree).
import {createRequire} from 'node:module';
import * as store from '../src/erp-store.mjs';
import {demoSeed} from '../src/demo-state.mjs';
import {inventoryStatus,prepareStock} from '../src/domain/inventory.mjs';
import {captureContainment,closeContainment,containmentPreview} from '../src/domain/quality-containment.mjs';
import {nodeProgress,submitLabel,approveLabel} from '../src/flow-progress.mjs';
import {withProductionRouteEvidence} from './helpers/production-route-fixture.mjs';
import {withInspectionEvidence} from './helpers/inspection-fixture.mjs';
import {withReceiptEvidence} from './helpers/receipt-fixture.mjs';
import {withMrpGateReady} from './helpers/mrp-fixture.mjs';
import {loadComponent,renderComponent} from './helpers/render-jsx.mjs';

// WP-FIX F7c（§4.8 页面业务校验与呈现）：UI-03、UI-04、UI-06、UI-09–UI-18。每项先复现页面问题，再验证修复。
// 与 §14.4 场景对应的用例在名称中注明原始编号（U05、U06、U07、U10、U15）。新模块在用例内动态导入，基线上逐项失败。
const modules=JSON.parse(fs.readFileSync(new URL('../src/modules.json',import.meta.url)));
const {seed,save,create,users}=store,[maker,reviewer,executor]=users,id=c=>c+'-202609-0001';
const cmd=(s,k,a,u=executor,v={})=>store.command(s,modules,k,a,u,v);
const edit=(s,k,fields,lines)=>save(s,modules,k,{fields,...lines?{lines}:{}},maker);
const child=(s,k,c)=>Object.values(s.docs).filter(d=>d.source===k&&d.code===c).at(-1)?.id;
const source=file=>fs.readFileSync(new URL('../src/'+file,import.meta.url),'utf8');
const rules=()=>import('../src/domain/page-business-rules.mjs');
const display=()=>import('../src/ui/display-format.mjs');
const require=createRequire(import.meta.url);
function submitted(s,k){
  s=withProductionRouteEvidence(s,modules,k);s=withMrpGateReady(s,modules,k);s=withInspectionEvidence(withReceiptEvidence(s,modules,k),modules,k);
  if(s.docs[k]?.code==='EXEC'&&!s.docs[k].fields['实际用罐开始时间'])s=edit(s,k,{实际用罐开始时间:'2026-10-01T08:00',实际用罐结束时间:'2026-10-01T20:00'});
  return cmd(s,k,'submit',maker);
}
function approved(s,k){s=submitted(s,k);while(s.docs[k].status==='待审核'){const p=s.docs[k].approvalPlan;s=cmd(s,k,'approve',users.find(u=>u.id===p.steps[p.index]));}return s;}
const released=()=>{const s=approved(seed(modules),id('PLAN'));return cmd(s,id('PLAN'),'execute');};
function newIssue(s,line,fields={}){
  const made=create(s,modules,'ISS',maker);s=made.s;
  const b=s.batches.find(x=>x.id===line.batch);
  s=edit(s,made.id,{工单:id('PLAN'),领用部门:'发酵车间',库位:b?.location||'',...fields},[{id:'L1',item:'葡萄糖',unit:'kg',qty:10,price:20,location:b?.location||'',returned:0,fefoReason:'',...line}]);
  return {s,id:made.id};
}

// ---------------------------------------------------------------- UI-03 领料批次
test('WP-FIX UI-03 (U05): 领料单选择待检批次在提交时即被拦截，提示真实原因（冻结待检禁止常规领料），不再到确认发料才报“超过可用数量”',()=>{
  const demo=demoSeed(modules),pending=demo.batches.find(b=>b.item==='葡萄糖'&&b.quality==='待检'&&b.qty>=10);
  assert.ok(pending,'演示数据须有待检葡萄糖批次');
  const {s,id:issue}=newIssue(demo,{batch:pending.id});
  assert.throws(()=>cmd(s,issue,'submit',maker),error=>/质量状态为「待检」：冻结待检批次禁止常规领料/.test(error.message)&&!/超过批次可用数量/.test(error.message));
});
test('WP-FIX UI-03: 领料批次下拉只列同物料、同组织批次，显示质量状态、可用量与效期；不可领用的批次带原因且不可选',async()=>{
  const {issueBatchChoices}=await rules();const s=demoSeed(modules),d=s.docs[id('ISS')];
  const rows=issueBatchChoices(s,d,{item:'葡萄糖'},d.date);
  assert.ok(rows.length>=2);
  for(const row of rows){const b=s.batches.find(x=>x.id===row.value);assert.equal(b.item,'葡萄糖');assert.equal(b.org,d.org);assert.match(row.label,/可用 [\d.]+ kg · 效期 /);assert.match(row.label,new RegExp(b.quality));}
  assert.ok(!rows.some(row=>s.batches.find(x=>x.id===row.value).item==='生物多糖A'),'不得列出其他物料批次');
  const pending=rows.find(row=>s.batches.find(x=>x.id===row.value).quality==='待检');
  assert.ok(pending?.disabled&&/不可领用：质量状态「待检」/.test(pending.label));
  assert.ok(rows.some(row=>!row.disabled));
  // WP-04 R1-pre: checked on the syntax tree (tests/helpers/source-ast.mjs), not the text.
  assert.ok(hasCode(pageTree(),'if(c==="ISS"&&type==="batch")opts=issueBatchChoices(...$$);'),
    '领料页面明细批次使用按物料过滤的选项');
});
test('WP-FIX UI-03: 提交时按先到期先出校验，跳过更早到期的可用批次须填写原因',()=>{
  let s=demoSeed(modules);const late=s.batches.find(b=>b.id==='RM20260901'),early=s.batches.find(b=>b.item==='葡萄糖'&&b.quality==='已放行'&&b.id!==late.id&&b.qty>=10&&!b.transit);
  late.expires='2027-06-30';early.expires='2026-12-31';
  const draft=newIssue(s,{batch:late.id});
  assert.throws(()=>cmd(draft.s,draft.id,'submit',maker),/先到期先出/);
  const reasoned=newIssue(s,{batch:late.id,fefoReason:'SIM 早到期批次已预留给另一工单'});
  assert.equal(cmd(reasoned.s,reasoned.id,'submit',maker).docs[reasoned.id].status,'待审核');
});

// ---------------------------------------------------------------- UI-04 生产执行
test('WP-FIX UI-04 (U10): 没有领料（已领未投为 0）的生产执行单在提交时被拦截',async()=>{
  const s=released(),ex=child(s,id('PLAN'),'EXEC');
  assert.throws(()=>submitted(s,ex),/尚未领料/);
  const {executionSubmissionIssues}=await rules();
  assert.ok(executionSubmissionIssues(s,s.docs[ex]).some(text=>/尚未领料/.test(text)));
});
test('WP-FIX UI-04 (U15): 设备待清洗或投入批次待检时，生产执行单在提交时被拦截并说明原因',()=>{
  let s=released();s=approved(s,child(s,id('PLAN'),'ISS'));s=cmd(s,child(s,id('PLAN'),'ISS'),'execute');
  const ex=child(s,id('PLAN'),'EXEC'),equipment=s.docs[ex].fields['设备'];
  const dirty=structuredClone(s);const e=dirty.equipment.find(row=>row.id===equipment);e.clean=false;e.state='待清洗';
  assert.throws(()=>submitted(dirty,ex),/设备「.*」当前待清洗，须完成清洗并经质量复核后再提交生产执行/);
  const quarantined=structuredClone(s);quarantined.batches.find(b=>b.id===s.docs[ex].lines[0].batch).quality='待检';
  assert.throws(()=>submitted(quarantined,ex),/投入批次 .* 质量状态为「待检」，不能投入生产/);
  assert.equal(submitted(s,ex).docs[ex].status,'待审核','已领料、批次放行、设备已清洗时可提交');
});
test('WP-FIX UI-04: 下达生成的生产执行单不预置工序产量；提交时不要求产量，报工时才登记',()=>{
  const s=released(),ex=s.docs[child(s,id('PLAN'),'EXEC')];
  assert.equal(String(ex.fields['工序产出量']),'','表头工序产出量不预置 60');
  assert.ok(ex.lines.every(line=>String(line.output)===''),'明细工序产量不预置 60');
});
test('WP-FIX UI-04: “确认工序报工”不可用时给出原因与下一步',async()=>{
  const {executionReportBlock}=await rules();
  assert.match(executionReportBlock({}),/称量记录尚未提交复核：.*提交称量复核/);
  assert.match(executionReportBlock({weighingReview:{status:'待复核'}}),/待审核员独立复核/);
  assert.match(executionReportBlock({weighingReview:{status:'已通过'}}),/过程记录尚未提交确认：.*提交过程确认/);
  assert.match(executionReportBlock({weighingReview:{status:'已通过'},processReview:{status:'待复核'}}),/过程记录待审核员确认/);
  assert.equal(executionReportBlock({weighingReview:{status:'已通过'},processReview:{status:'已通过'}}),'');
  // WP-04 R1-pre: the page facts below are checked on the syntax tree (tests/helpers/source-ast.mjs), not the text.
  const main=pageTree();
  assert.ok(hasCode(main,
    inFunction('if (c === "EXEC") { const report = executionReportBlock(d); if (report) return report; }')),
    '执行页按报工阻断给出原因');
  assert.ok(hasCode(main,
    jsxOpening('<Button type="primary" title={executeBlock()||undefined} disabled={!!executeBlock()} {...$$}/>')),
    '禁用的执行按钮带原因提示');
});

// ---------------------------------------------------------------- UI-06 付款银行结果
test('WP-FIX UI-06 (U07): 付款单草稿不预填银行结果，经办人不能在草稿中选择银行结果',async()=>{
  const made=create(seed(modules),modules,'PAY',maker);
  assert.equal(made.s.docs[made.id].fields['银行结果'],'','草稿不预填“成功”');
  assert.throws(()=>save(made.s,modules,made.id,{fields:{银行结果:'成功'}},maker),/付款单草稿不能填写银行结果/);
  const {requireDraftWithoutBankResult,bankResultEditable}=await rules();
  assert.throws(()=>requireDraftWithoutBankResult({code:'PAY',fields:{银行结果:'成功'}}),/草稿不能填写银行结果/);
  assert.equal(bankResultEditable({code:'PAY',status:'草稿'},maker),false);
  assert.equal(bankResultEditable({code:'PAY',status:'已批准'},executor),true,'出纳在执行原银行指令时按回执登记');
  // WP-04 R1-pre: checked on the syntax tree (tests/helpers/source-ast.mjs), not the text.
  assert.ok(hasCode(pageTree(),"c==='PAY'&&k==='银行结果'&&!bankResultEditable(d,user)"),'页面银行结果只读');
});
test('WP-FIX UI-06 (U07): 由应付生成的付款单（非空白新建）同样不带银行结果',async()=>{
  const {makeDoc}=await import('../src/domain/document-model.mjs');
  assert.equal(makeDoc(seed(modules),modules.find(m=>m.code==='PAY'),maker).fields['银行结果'],'');
  const demo=demoSeed(modules),derived=Object.values(demo.docs).find(d=>d.code==='PAY'&&d.status==='草稿'&&d.source);
  assert.ok(derived,'演示数据有由应付生成的付款草稿');assert.equal(derived.fields['银行结果'],'');
});
test('WP-FIX UI-06 (U07): 旧草稿中预置的银行结果在保存时清空，不能带入送审与执行',()=>{
  const made=create(seed(modules),modules,'PAY',maker);const old=structuredClone(made.s);old.docs[made.id].fields['银行结果']='成功';
  const saved=save(old,modules,made.id,{fields:{...old.docs[made.id].fields}},maker);
  assert.equal(saved.docs[made.id].fields['银行结果'],'');
});

// ---------------------------------------------------------------- UI-09 内部 ID
test('WP-FIX UI-09: 设备选项只列生产设备并显示名称，地磅等计量器具不混入；计量器具不能作为计划设备送审',async()=>{
  const {productionEquipmentChoices}=await rules();const s=demoSeed(modules);
  const rows=productionEquipmentChoices(s,s.organization);
  assert.ok(rows.length>0&&rows.every(e=>e.resourceType!=='器具'));
  assert.ok(!rows.some(e=>/SCALE/.test(e.id)),'地磅不得出现在设备选项');
  // WP-04 R1-pre: the page facts below are checked on the syntax tree (tests/helpers/source-ast.mjs), not the text.
  const main=pageTree();
  assert.ok(hasCode(main,
    jsxAttributes('options={productionEquipmentChoices(state,d.org).map(e=>{const reason=$_;$$},...$$)}')),
    '设备选项只列生产设备并给出不可用原因');
  assert.ok(hasCode(main,jsxAttributes(`options={productionEquipmentChoices(state,d.org).map((e) => ({ value: e.id,
    label: (e.name||e.id) + " · " + e.state
      + (c==="PLAN"&&equipmentResourceBlock(state,e)?" · "+equipmentResourceBlock(state,e):""),
    ...$$ }),...$$)}`)),'旧资源契约的设备选项按名称显示');
  let p=seed(modules);const scale=demoSeed(modules).equipment.find(e=>e.resourceType==='器具');p.equipment.push(structuredClone(scale));
  p=edit(p,id('PLAN'),{设备:scale.id});
  assert.throws(()=>submitted(p,id('PLAN')),/是计量器具，不能作为生产设备/);
});
test('WP-FIX UI-09: 页面显示人员姓名、物料名称与业务化的引用位置，而不是 u2、物料身份 UUID 或 plan.recipeSnapshot.lines[0]',async()=>{
  const {userLabel,referencePathLabel,materialIdentityLabel}=await display();
  assert.equal(userLabel('u2'),'王宁（审核员）');
  assert.equal(referencePathLabel('plan.recipeSnapshot.lines[0]'),'计划配方快照第 1 行');
  assert.equal(referencePathLabel('workOrder.materialLots[1].ISS→RCV→PO.materialReferences'),'工单领料批次第 2 项（领料、收货至采购订单物料引用）');
  const s=demoSeed(modules),md=(s.published||[]).find(r=>r.code==='MD'&&r.status==='有效'&&r.materialIdentity);
  assert.ok(md);const label=materialIdentityLabel(s,md.materialIdentity);
  assert.notEqual(label,md.materialIdentity);assert.match(label,new RegExp(md.fields['产品']));
  // WP-04 R1-pre: the page facts below are checked on the syntax tree (tests/helpers/source-ast.mjs), not the text.
  const panel=srcTree('MaterialImpactPanel.jsx');
  assert.ok(hasCode(panel,'materialIdentityLabel(state,assessment.publication.identity)'),'物料身份按名称显示');
  assert.ok(hasCode(panel,'({...$$,render:value=>referencePathLabel(value),...$$})'),'引用位置按业务名称显示');
  assert.ok(hasCode(panel,'userLabel(item.receipt.by)'),'接收人按姓名显示');
  assert.ok(hasCode(srcTree('SupplierRenewalPanel.jsx'),'userLabel(task.received.by)'),'续证接收人按姓名显示');
  assert.ok(hasCode(srcTree('QualityChainPanel.jsx'),jsxAttributes('nameOf={userLabel}')),'取样方案按姓名显示');
});

// ---------------------------------------------------------------- UI-10 销售订单表头
test('WP-FIX UI-10: 销售订单用途、目标市场、付款条件、质价条款改为下拉，选项来自已发布配置与签署合同',async()=>{
  const {salesHeaderOptions}=await import('../src/header-options.mjs');const s=demoSeed(modules),so=s.docs[id('SO')],context={org:so.org,date:so.date,customer:so.fields['客户']};
  assert.ok(salesHeaderOptions(s,'付款条件',context).includes('月结30日'),'付款条件来自已发布 paymentTerm 配置');
  assert.ok(salesHeaderOptions(s,'用途',context).length>0&&salesHeaderOptions(s,'目标市场',context).length>0);
  assert.ok(salesHeaderOptions(s,'质价条款',context).length>0,'质价条款来自本客户签署的销售合同');
  // WP-04 R1-pre: checked on the syntax tree (tests/helpers/source-ast.mjs), not the text.
  assert.ok(findCode(pageTree(),"if(c==='SO'&&['用途','目标市场','付款条件','质价条款'].includes(k)){$$}")
    .some(hit=>hasCode(hit.node.consequent,'salesHeaderOptions(state,k,...$$)')),'销售订单表头选项来自 salesHeaderOptions');
});

// ---------------------------------------------------------------- UI-11 请购明细需求日期
test('WP-FIX UI-11: 新建请购的明细需求日期继承表头需求日期；表头改日期时未单独改过的明细随之变化',async()=>{
  const {makeDoc}=await import('../src/domain/document-model.mjs');
  const d=makeDoc(seed(modules),modules.find(m=>m.code==='PR'),maker);
  assert.ok(d.fields['需求日期']);assert.equal(d.lines[0].due,d.fields['需求日期'],'明细需求日期 = 表头需求日期，不取固定业务日期');
  const {inheritHeaderDueDate}=await rules();
  const next=inheritHeaderDueDate([{id:'L1',due:'2026-10-01'},{id:'L2',due:''},{id:'L3',due:'2026-11-15'}],'2026-10-01','2026-10-20');
  assert.deepEqual(next.map(l=>l.due),['2026-10-20','2026-10-20','2026-11-15']);
  // WP-04 R1-pre: the page facts below are checked on the syntax tree (tests/helpers/source-ast.mjs), not the text.
  const main=pageTree();
  assert.ok(hasCode(main,"if(c==='PR'&&Object.hasOwn(changed,'需求日期')){const next=inheritHeaderDueDate(...$$);$$}"),
    '表头改日期时明细随之变化');
  assert.ok(hasCode(main,listOf("...(c==='PR'?{due:form.getFieldValue('需求日期')||''}:{})")),'新增明细行取表头需求日期');
});

// ---------------------------------------------------------------- UI-12 请购编辑页
test('WP-FIX UI-12: 空白请购提交时先列出全部必填缺失，而不是只提示合规预览',()=>{
  let s=seed(modules);const made=create(s,modules,'PR',maker);s=made.s;
  s=save(s,modules,made.id,{fields:Object.fromEntries(Object.keys(s.docs[made.id].fields).map(k=>[k,''])),lines:[{id:'L1',item:'',spec:'',unit:'',packageSpec:'',qty:'',price:'',due:'',location:''}]},maker);
  let error;try{cmd(s,made.id,'submit',maker);}catch(e){error=e;}
  assert.ok(error,'空白请购不能提交');
  assert.equal(error.code,'FORM_VALIDATION');assert.ok(error.issues.length>=3,'列出全部缺失项');
  assert.match(error.message,/请填写需求日期/);assert.match(error.message,/请填写用途/);
  assert.doesNotMatch(error.message,/合规|预览/);
});
test('WP-FIX UI-12: 请购编辑页基本资料在前，来源预览与合规确认排在表单之后',()=>{
  // WP-04 R1-pre: the page facts below are checked on the syntax tree (tests/helpers/source-ast.mjs), not the text.
  const main=pageTree();
  assert.ok(hasCode(main,
    `const previews=<>{routePanel(!editable(d))}{materialPanel(!editable(d))}{compliancePanel(!editable(d))}{$$}</>,
      previewsAfterForm=c==='PR';`),
    '来源预览与合规确认组成 previews，请购时排在表单之后');
  assert.ok(hasCode(main,inFunction('return <>{!previewsAfterForm&&previews}{$$}</>;')),'其他单据的预览在表单之前');
  assert.ok(hasCode(main,jsxChildren('<Form {...$$}>{$$}</Form>{previewsAfterForm&&previews}')),'请购的预览紧随表单之后');
});

// ---------------------------------------------------------------- UI-13 按钮文案
test('WP-FIX UI-13: 所有模块的提交与批准按钮显示“提交”“批准”，流程节点文字只在当前环节与办理岗位中显示',()=>{
  for(const m of modules)for(const status of ['草稿','已退回','待审核'])for(const index of [0,1]){
    let p=null;try{p=nodeProgress(m,{code:m.code,status,approvalPlan:{index},fields:{}},{workOrders:{},recalls:[],arrivals:[]});}catch{}
    assert.equal(submitLabel(p),'提交',m.code+' 提交按钮');assert.equal(approveLabel(p),'批准',m.code+' 批准按钮');
  }
  // WP-04 R1-pre: the page facts below are checked on the syntax tree (tests/helpers/source-ast.mjs), not the text.
  const main=pageTree();
  assert.ok(hasCode(main,
    `<Button {...$$} data-flow-button="submit" title={progress?.button?.role} onClick={() => perform("submit")}
      loading={busy}>{submitLabel(progress)}</Button>`),
    '提交按钮显示 submitLabel');
  const oldLabel=pattern('submitLabel(progress, "提交审核")').node.arguments;
  assert.ok(!callsTo(main,name=>name.endsWith('submitLabel')).some(call=>matches(oldLabel,call.arguments)),
    '提交按钮不再传入“提交审核”');
  assert.ok(hasCode(main,
    `({...$$,label: "当前环节", children: <span data-flow-step={progress.step}>{progressStep(progress)}</span>,
      ...$$})`),
    '流程节点文字在当前环节中显示');
  const desktop=fs.readFileSync(new URL('../scripts/ux-flow-01-desktop.mjs',import.meta.url),'utf8');
  assert.match(desktop,/check\('PR submit label is 提交',[^\n]*'提交'\)/,'桌面脚本按新文案校验（因规则变更更新预期）');
  assert.match(desktop,/check\('ISS approve label is 批准',[^\n]*'批准'\)/);
});

// ---------------------------------------------------------------- UI-14 办理岗位
test('WP-FIX UI-14: 状态字段同时显示可办理的系统岗位或具名用户',async()=>{
  const {progressHandlers}=await import('../src/progress-handlers.mjs');const s=demoSeed(modules);
  const at=docId=>{const d=s.docs[docId],m=modules.find(x=>x.code===d.code);return progressHandlers(s,d,nodeProgress(m,d,s));};
  assert.equal(at('ISS-202609-0001'),'王宁（审核员）','待审核的领料单由当前审核人办理');
  assert.equal(at('PR-202609-0001'),'陈敏（经办员）','退回的请购由经办人办理');
  assert.match(at('MOV-202609-0001'),/李涛（执行员）/,'调拨差异由执行员办理');
  // WP-04 R1-pre: checked on the syntax tree (tests/helpers/source-ast.mjs), not the text.
  assert.ok(hasCode(pageTree(),
    '({ key: "flowHandlers", label: "可办理人员", children: progressHandlers(rawState, d, progress) })'),
    '详情显示可办理人员');
});

// ---------------------------------------------------------------- UI-15 库位一致
test('WP-FIX UI-15: 下达生成的领料单明细库位取批次实际库位，表头库位与明细一致',()=>{
  const s=released(),iss=s.docs[child(s,id('PLAN'),'ISS')];
  for(const line of iss.lines){const b=s.batches.find(x=>x.id===line.batch);assert.equal(line.location,b.location);assert.equal(iss.fields['库位'],b.location);}
});
test('WP-FIX UI-15: 表头库位与明细批次库位不一致的领料单不能提交',()=>{
  const s=demoSeed(modules),b=s.batches.find(x=>x.id==='RM20260901');
  const draft=newIssue(s,{batch:b.id},{库位:'待检区 A-02'});
  assert.throws(()=>cmd(draft.s,draft.id,'submit',maker),/表头库位「待检区 A-02」与第1行批次 RM20260901 实际库位「原料库 A-01」不一致/);
});
test('WP-FIX UI-15: 已放行但仍在待检库位的批次在批次台账与放行单上提示调拨',async()=>{
  const {releasedInQuarantine}=await rules();const s=demoSeed(modules);
  const lot=s.batches.find(b=>b.quality==='已放行'&&b.location==='待检区 A-02');assert.ok(lot,'演示数据有已放行仍在待检区的批次');
  assert.match(releasedInQuarantine(s,lot),/已放行，但仍在待检库位「待检区 A-02」；请办理调拨/);
  assert.equal(releasedInQuarantine(s,s.batches.find(b=>b.id==='RM20260901')),'');
  // WP-04 R1-pre: the page facts below are checked on the syntax tree (tests/helpers/source-ast.mjs), not the text.
  assert.ok(hasCode(srcTree('StockPanel.jsx'),
    "({...$$,restrictions:[...status.reasons,releasedInQuarantine(state,b)].filter(Boolean).join('；'),...$$})"),
    '批次台账提示调拨');
  assert.ok(hasCode(pageTree(),jsxChildren("{c==='REL'&&releaseLocationNotice()}")),'放行单提示调拨');
});

// ---------------------------------------------------------------- UI-16 日期时间格式
test('WP-FIX UI-16: 详情页日期时间按 YYYY-MM-DD HH:mm 显示，不显示 ISO 原始格式',async()=>{
  const {formatDisplayValue}=await display();
  assert.equal(formatDisplayValue('2026-09-25T12:00'),'2026-09-25 12:00');
  assert.equal(formatDisplayValue('2026-09-25T12:00:30'),'2026-09-25 12:00');
  assert.equal(formatDisplayValue('2026-09-25'),'2026-09-25');assert.equal(formatDisplayValue('RM20260901'),'RM20260901');
  assert.match(formatDisplayValue('2026-09-25T04:00:00.000Z'),/^2026-09-2\d \d{2}:\d{2}$/);
  // WP-04 R1-pre: the page facts below are checked on the syntax tree (tests/helpers/source-ast.mjs), not the text.
  const main=pageTree();
  assert.ok(hasCode(main,block("$$; return raw?'期初'+raw.kind+' · '+raw.key:formatDisplayValue(value);")),
    '详情字段经 referenceLabel 统一格式化');
  const reviewedAt=countCode(main,'formatDisplayValue(review.reviewedAt)')
    +countCode(main,'formatDisplayValue(facts.reviewedAt)');
  assert.equal(reviewedAt,4,
    '称量、装车、门岗、过程复核时间格式化');
  const {transformSync}=require('esbuild'),React=require('react'),{renderToStaticMarkup}=require('react-dom/server');
  const {code}=transformSync(source('InspectionPlanPanel.jsx'),{loader:'jsx',format:'cjs',jsx:'automatic'});
  const panel={exports:{}};new Function('require','module','exports',code)(require,panel,panel.exports);
  const {formatDisplayValue:fmt,userLabel}=await display();
  const html=renderToStaticMarkup(React.createElement(panel.exports.default,{plan:{stage:'已确认',request:{basis:'TEST',confirmer:'u9',attachments:[],at:'2026-09-30T10:00'},confirmation:{by:'u2',at:'2026-09-30T11:00',reason:'ok'}},confirmers:[],formatTime:fmt,nameOf:userLabel,readOnly:true}));
  assert.match(html,/2026-09-30 10:00/);assert.doesNotMatch(html,/2026-09-30T10:00/);
});

// ---------------------------------------------------------------- UI-17 遏制范围
function containmentFixture(scope){
  const s=seed(modules),lot={id:'LOT-UI17',item:'葡萄糖',qty:100,unit:'kg',location:'原料库 A-01',org:s.organization,quality:'已放行',freeze:0,cost:100000,account:'1403 原材料'};
  s.batches.push(lot);prepareStock(s,lot);
  const rule=(s.configuration||[]).find(r=>r.type==='containmentScope'&&r.key==='MRB');
  if(rule&&scope==='待企业确认'){rule.status='待企业确认';rule.content={...rule.content,scope:'待企业确认'};}else if(rule&&scope)rule.content={...rule.content,scope};
  const d={id:'SIM-UI17-MRB',code:'MRB',containmentContractVersion:1,org:s.organization,maker:'u1',status:'草稿',date:'2026-09-30',fields:{批次:lot.id,处置数量:10,原因:'UI-17 局部污染',处置方式:'报废'},lines:[]};
  s.docs[d.id]=d;return {s,d,lot,rule};
}
test('WP-FIX UI-17 (U06): 遏制范围为可配置规则（Q06），演示为 SIM 处置数量，同批其余部分按原条件判定',()=>{
  const {s,d,lot,rule}=containmentFixture();
  assert.ok(rule,'新演示数据有遏制范围配置记录');assert.equal(rule.content.scope,'处置数量');assert.match(rule.name+rule.evidence,/SIM/);assert.match(rule.content.basis,/Q06/);
  captureContainment(s,d,users[0]);
  assert.equal(inventoryStatus(s,lot).frozen,10);assert.equal(inventoryStatus(s,lot).available,90);
});
test('WP-FIX UI-17 (U06): 发布“整批”时同批其余部分一并冻结，处置关闭复核后解除',()=>{
  const {s,d,lot}=containmentFixture('整批');
  const c=captureContainment(s,d,users[0]);
  assert.equal(inventoryStatus(s,lot).available,0,'整批冻结，其余部分不能发货或领用');
  assert.ok(c.batchHold&&c.scopeRule?.scope==='整批');
  d.dispositionExecution={method:'报废'};closeContainment(s,d,users[1]);
  assert.equal(inventoryStatus(s,lot).available,100,'关闭后解除整批冻结');
});
test('WP-FIX UI-17 (U06): 遏制范围待企业确认时，局部遏制被拦截并提示 Q06；整批数量的遏制可登记',()=>{
  const {s,d}=containmentFixture('待企业确认');
  assert.throws(()=>captureContainment(s,d,users[0]),/偏差遏制范围（整批或处置数量）待企业确认（Q06/);
  const whole=containmentFixture('待企业确认');whole.d.fields['处置数量']=100;
  assert.equal(captureContainment(whole.s,whole.d,users[0]).qty,100);
});
test('WP-FIX UI-17: 遏制范围规则在“业务规则”配置页维护',async()=>{
  const {configSections}=await import('../src/navigation.mjs');
  assert.ok(configSections.rules.types.includes('containmentScope'));
  // WP-04 R1-pre: checked on the syntax tree (tests/helpers/source-ast.mjs), not the text.
  // WP-04 R3: DomainPanels.jsx and the files split from it (helpers/source-ast.mjs domainPanelsTree).
  assert.ok(hasCode(domainPanelsTree(),
    "({...$$,containmentScope:[['scope','遏制冻结范围','select',['整批','处置数量','待企业确认']],...$$],...$$})"),
    '遏制范围为下拉选择');
});
test('WP-FIX UI-17: 遏制范围配置类型须选择整批、处置数量或待企业确认',async()=>{
  const {validateConfiguration,configurationTypes}=await import('../src/domain/configuration.mjs');
  assert.ok(configurationTypes.some(t=>t.key==='containmentScope'));
  const s=seed(modules),r={type:'containmentScope',key:'MRB',name:'x',org:s.organization,effective:'2026-01-01',content:{scope:'部分',basis:'b'}};
  assert.throws(()=>validateConfiguration(s,r),/整批、处置数量或待企业确认/);
});

// ---------------------------------------------------------------- UI-18 其他页面问题
test('WP-FIX UI-18: 看板渲染没有 React key 控制台错误',()=>{
  const {html,errors}=renderComponent(loadComponent('DashboardPanel.jsx').default,{state:demoSeed(modules),user:users[0],navigate:()=>{}});
  assert.ok(html.length>0);
  assert.deepEqual(errors.filter(e=>/key/.test(e)),[],'不得有 key 警告');
});
test('WP-FIX UI-18: 新建处置单未输入时不报错；遏制提示使用表单字段名“处置数量”“原因”',()=>{
  const s=seed(modules),made=create(s,modules,'MRB',maker),d={...made.s.docs[made.id],containmentContractVersion:1,fields:{...made.s.docs[made.id].fields,批次:'',处置数量:'',原因:''}};
  const {html}=renderComponent(loadComponent('QualityContainmentPanel.jsx').QualityContainmentPanel,{state:made.s,document:d,fields:{},onOpen:()=>{}});
  assert.match(html,/填写批次、处置数量和原因后显示遏制范围/);assert.doesNotMatch(html,/不存在|遏制数量须/);
  assert.throws(()=>containmentPreview(s,{...d,fields:{批次:'RM20260901',处置数量:0,原因:'x'}}),/处置数量须大于零且不超过批次当前在库数量/);
  assert.throws(()=>containmentPreview(s,{...d,fields:{批次:'RM20260901',处置数量:1,原因:''}}),/请填写原因/);
});
test('WP-FIX UI-18: 应付详情不出现“新建预算版本”；禁用的新建按钮显示原因',()=>{
  // WP-04 R1-pre: the page facts below are checked on the syntax tree (tests/helpers/source-ast.mjs), not the text.
  const panel=srcTree('BudgetControlPanel.jsx');
  assert.ok(hasCode(panel,"const budgetCreatingCodes=['PR','PO','FA'];"),'只有请购、采购与资产页可新建预算版本');
  assert.ok(hasCode(panel,
    "user.role==='经办员'&&budgetCreatingCodes.includes(document.code)&&<Button {...$$}>{$$}</Button>"),
    '新建预算版本按单据类型显示');
  assert.ok(hasCode(pageTree(),jsxChildren(`<Tooltip {...$$}>{$$}<span {...$$}>{$$}
      <Button {...$$} disabled>新建{m.name}</Button></span></Tooltip>
    <Text type="secondary" data-create-block>{createDisabledReason}</Text>`)),'禁用的新建按钮显示原因');
});
