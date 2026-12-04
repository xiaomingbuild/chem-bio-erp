import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {srcTree,hasCode,pageTree} from './helpers/source-ast.mjs';
import {seed,create,save,command,users} from '../src/erp-store.mjs';
import {demoSeed} from '../src/demo-state.mjs';
import {previewMaterialCode,effectiveMaterialChoices,previewMaterialReferences} from '../src/domain/material-coding.mjs';
import {previewRegulatoryClassification,complianceDocumentContexts} from '../src/domain/compliance-configuration.mjs';
import {previewPricePolicy,validatePricePolicy} from '../src/domain/commercial-configuration.mjs';
import {configurationFingerprint} from '../src/domain/configuration-rules.mjs';
import {dashboardModel} from '../src/dashboard.mjs';
import {dashboardKpiView,validateDashboardKpi} from '../src/domain/dashboard-kpi.mjs';
import {withPublishedMaterial} from './material-fixtures.mjs';

// WP-FIX 最终全面复查第 1 轮（主数据、组织与集成）：AUD-1-master-org-integration-1 … -10。与 §14.4 场景对应的用例在名称中注明原始编号。
// -2（MD-02 生产用途）、-5（ORG-01/QA-02 同一业务链互斥）、-6（UI-06 银行结果）复现时已由本轮前序区域修复并有用例，
// 见 review-evidence/wp-fix/audit-r1/master-org-integration-response.md。
const modules=JSON.parse(fs.readFileSync(new URL('../src/modules.json',import.meta.url)));
const [maker,reviewer,executor,,admin]=users;
const codingRule=s=>s.configuration.find(r=>r.type==='materialCoding'&&r.org===s.organization&&r.status==='有效');
// Publishes one material identity through the real MD commands (create, save, preview, submit, approve, execute).
function publishIdentity(s,fields){
  const base=s.docs['MD-202609-0001'],made=create(s,modules,'MD',maker);s=made.s;
  s=save(s,modules,made.id,{fields:{...base.fields,编码规则:codingRule(s).id,物料编码:'',业务日期:'2026-09-25',生效日期:'2026-09-25',监管类别:'TEST-NEW-MATERIAL',监管活动:['采购','销售','出口'],监管分类依据:'TEST',监管生效日期:'2026-09-25',...fields},lines:structuredClone(base.lines)},maker);
  s=save(s,modules,made.id,{codingPreview:previewMaterialCode(s,s.docs[made.id]),regulatoryClassificationPreview:previewRegulatoryClassification(s,s.docs[made.id])},maker);
  for(const [action,user] of [['submit',maker],['approve',reviewer],['execute',executor]])s=command(s,modules,made.id,action,user);
  return s;
}
const identities=(s,product)=>effectiveMaterialChoices(s,{org:s.organization,date:'2026-09-30'}).filter(r=>r.name===product);

// ---------------------------------------------------------------- AUD-1-master-org-integration-1（U2SRC-R3-01，U14）
const published=(org,row)=>{const next={version:1,status:'有效',effective:'2026-01-01',org,maker:'u5',reviewer:'u2',publisher:'u5',history:[],contractVersion:1,scope:{},attachments:[],sourceKind:'演示资料',sourceConfirmed:false,evidence:'TEST批准依据',...row};next.approvedFingerprint=configurationFingerprint(next);next.publishedFingerprint=next.approvedFingerprint;return next;};
test('AUD-1-master-org-integration-1 U14 (U2SRC-R3-01) 发布通用“*:袋”换算后，价格政策以袋计价仍在校验与业务试算中被拒',()=>{
  const org='企业甲',route=published(org,{id:'CFG-PE',type:'approval',key:'PRICE-EXCEPTION',name:'价格例外',content:{steps:['u2','u4'],threshold:0,makerCannotReview:true}});
  const content={scenario:'采购',comparisonSources:['报价','合同','价目'],sameCurrency:true,sameTaxBasis:true,costSource:'批准采购基准价',costVersion:'PV1',referencePrice:500,referenceCost:0,maxDeviationPercent:10,minimumMarginPercent:0,exceptionReasonRequired:true,approvalRoute:'PRICE-EXCEPTION',basis:'采购偏离控制',priceUnit:'袋'};
  const units=[['kg',1],['t',1000],['g',0.001]].map(([unit,factor],i)=>published(org,{id:'CFG-U'+i,type:'unit',key:'*:'+unit,name:unit,content:{item:'*',unit,base:'kg',factor,precision:6}}));
  const bag=published(org,{id:'CFG-BAG-ALL',type:'unit',key:'*:袋',name:'通用 25kg/袋',content:{item:'*',unit:'袋',packageSpec:'25kg/袋',base:'kg',factor:25,precision:6}});
  const s={organization:org,accessDate:'2026-09-30',configuration:[route,published(org,{id:'CFG-PRICE-P',type:'pricePolicy',key:'采购',name:'采购价格政策',content}),...units,bag],docs:{},contracts:[],contractStops:[],published:[],events:[],batches:[],revision:0,sequences:{}};
  assert.throws(()=>validatePricePolicy(s,s.configuration.find(r=>r.type==='pricePolicy')),/价格政策计价单位不能是袋/);
  const order={id:'PO-1',code:'PO',org,date:'2026-09-30',status:'草稿',commercialConfigurationContractVersion:1,fields:{币种:'CNY'},lines:[{id:'L1',item:'物料甲',unit:'kg',qty:25,price:20,priceBasis:'不含税'}],events:[]};
  assert.throws(()=>previewPricePolicy(s,order),/价格政策计价单位不能是袋/);
});

// ---------------------------------------------------------------- AUD-1-master-org-integration-3（MD-02 PLAN，§1.3/§3.1）
function twoSpecVersions(product){
  let s=withPublishedMaterial(demoSeed(modules),modules,'F8A前置物料');
  s=publishIdentity(s,{产品:product,用途:'食品配料',规格版本:'V1'});
  s=publishIdentity(s,{产品:product,用途:'食品配料',规格版本:'V2'});
  return s;
}
test('AUD-1-master-org-integration-3 MD-02 生产计划有“物料身份”字段：只按规格版本区分的两个身份，计划选定后按所选身份冻结来源',()=>{
  const P='AUD3双规格胶';let s=twoSpecVersions(P);
  const [v1,v2]=identities(s,P);assert.ok(v1&&v2&&v1.fields['规格版本']==='V1'&&v2.fields['规格版本']==='V2','前置：两个只差规格版本的身份');
  assert.ok(modules.find(m=>m.code==='PLAN').fields.includes('物料身份'),'生产计划表单没有物料身份字段');
  const made=create(s,modules,'PLAN',maker);s=made.s;const id=made.id;
  s=save(s,modules,id,{fields:{...s.docs[id].fields,业务日期:'2026-09-30',产品:P}},maker);
  assert.match(s.docs[id].materialPreviewError,/请在“物料身份”中选择/,'未选择时提示计划自己的物料身份字段');
  s=save(s,modules,id,{fields:{...s.docs[id].fields,物料身份:v2.id}},maker);
  assert.equal(s.docs[id].materialPreviewError,undefined);
  assert.deepEqual(s.docs[id].materialPreview.references.map(r=>[r.line,r.id]),[['product',v2.id]],'计划未按所选身份冻结物料来源');
  s=save(s,modules,id,{fields:{...s.docs[id].fields,物料身份:v1.id}},maker);
  assert.deepEqual(s.docs[id].materialPreview.references.map(r=>r.id),[v1.id]);
  // 另一产品的身份不能被选用
  const other=identities(s,'F8A前置物料')[0];
  s=save(s,modules,id,{fields:{...s.docs[id].fields,物料身份:other.id}},maker);
  assert.match(s.docs[id].materialPreviewError,/不是产品「AUD3双规格胶」.*有效的身份/);
});
test('AUD-1-master-org-integration-3 MD-02 生产计划页面按产品列出物料身份供选择，改产品时清空已选身份；页面带预览保存后不再残留身份阻断',()=>{
  const P='AUD3页面双规格胶';let s=twoSpecVersions(P);const [,v2]=identities(s,P);
  const made=create(s,modules,'PLAN',maker);s=made.s;const id=made.id;
  s=save(s,modules,id,{fields:{...s.docs[id].fields,业务日期:'2026-09-30',产品:P}},maker);assert.ok(s.docs[id].materialPreviewError,'前置：未选身份时阻断');
  // 页面保存：表单字段与页面自动预览（MaterialCodingPanel）一并提交
  const fields={...s.docs[id].fields,物料身份:v2.id},preview=previewMaterialReferences(s,{...s.docs[id],fields});
  s=save(s,modules,id,{fields,materialPreview:preview},maker);
  assert.equal(s.docs[id].materialPreviewError,undefined,'页面预览已按所选身份通过，仍残留旧的身份阻断');assert.deepEqual(s.docs[id].materialPreview.references.map(r=>r.id),[v2.id]);
  // WP-04 R1-pre: the page facts below are checked on the syntax tree (tests/helpers/source-ast.mjs), not the text.
  const panel=srcTree('MaterialCodingPanel.jsx');
  assert.ok(hasCode(panel,"({...$$,identity:candidate.fields['物料身份'],...$$})"),'选择物料身份后页面不重新预览');
  // WP-04 R2: the page is main.jsx and the files split from it (helpers/source-ast.mjs pageTree/pageSource).
  const page=pageTree();
  assert.ok(hasCode(page,"if(c==='PLAN'&&k==='物料身份'){const choices=planMaterialIdentityChoices(...$$);$$}"),
    '计划表单没有物料身份选择');
  assert.ok(hasCode(page,"if(c==='PLAN'&&Object.hasOwn(changed,'产品'))form.setFieldsValue({物料身份:undefined});"),
    '改产品未清空物料身份');
});

// ---------------------------------------------------------------- AUD-1-master-org-integration-4（MD-02 R1 A3，§1.3/§3.1）
function frozenSource(code){
  const P='A3双规格胶';let s=withPublishedMaterial(demoSeed(modules),modules,'F8A前置物料');
  s=publishIdentity(s,{产品:P,用途:'食品配料',规格版本:'V1'});
  const v1=identities(s,P)[0],market=v1.fields['目标市场'];
  const source=code==='SO'
    ?{id:'SO-A3',code:'SO',org:s.organization,date:'2026-09-30',status:'已批准',complianceContractVersion:1,fields:{用途:'食品配料',目标市场:market},lines:[{id:'L1',item:P,qty:1,unit:'kg',price:10}],materialReferences:[{line:'L1',item:P,...v1}]}
    :{id:'PR-A3',code:'PR',org:s.organization,date:'2026-09-30',status:'已批准',complianceContractVersion:1,fields:{用途:'食品配料',适用市场:market},lines:[{id:'L1',item:P,qty:1,unit:'kg'}],materialReferences:[{line:'L1',item:P,...v1}]};
  s.docs[source.id]=source;
  s=publishIdentity(s,{产品:P,用途:'食品配料',规格版本:'V2'}); // 来源批准后才发布的同用途、同市场新规格版本
  assert.equal(identities(s,P).length,2,'前置：来源批准后又发布了第二个身份');
  const derived=code==='SO'
    ?{id:'SHIP-A3',code:'SHIP',org:s.organization,date:'2026-09-30',status:'草稿',complianceContractVersion:1,source:source.id,fields:{销售订单:source.id},lines:[{id:'L1',sourceLine:'L1',item:P,qty:1,unit:'kg'}]}
    :{id:'PO-A3',code:'PO',org:s.organization,date:'2026-09-30',status:'草稿',complianceContractVersion:1,source:source.id,fields:{用途:'食品配料',适用市场:market},lines:[{id:'L1',sourceLine:'L1',item:P,qty:1,unit:'kg'}]};
  s.docs[derived.id]=derived;
  return {s,derived,v1};
}
test('AUD-1-master-org-integration-4 MD-02 R1 (U05) 销售订单批准时冻结的物料身份决定发货身份；之后发布的新规格版本不改变也不阻断发货',()=>{
  const {s,derived,v1}=frozenSource('SO');
  assert.deepEqual(complianceDocumentContexts(s,derived).map(row=>row.context.productIdentity),[v1.id]);
});
test('AUD-1-master-org-integration-4 MD-02 R1 (U01) 请购单批准时冻结的物料身份决定采购订单身份；之后发布的新规格版本不改变也不阻断',()=>{
  const {s,derived,v1}=frozenSource('PR');
  assert.deepEqual(complianceDocumentContexts(s,derived).map(row=>row.context.productIdentity),[v1.id]);
});

// ---------------------------------------------------------------- AUD-1-master-org-integration-7（DSH-01，§13.4）
const viewer=users.find(u=>u.id==='u4');
const kpiRow=(s,key)=>dashboardKpiView(s,dashboardModel(s,viewer,{period:'2026-09',includeUnposted:true})).find(r=>r.key===key);
function confirmUnitCost(s,content={}){
  const sim=s.configuration.find(r=>r.type==='dashboardKpi'&&r.key==='unitCostMargin'&&r.status==='有效');sim.status='已替代';sim.ended='2026-09-01';
  s.configuration.push({...structuredClone(sim),id:'CFG-AUD7-KPI',version:2,status:'有效',effective:'2026-09-01',ended:undefined,name:'单位成本及毛利（企业确认）',sourceKind:'企业资料',sourceConfirmed:true,evidence:'TEST 企业口径确认',content:{label:'单位成本及毛利',definition:'按产品族、规格、客户、市场计算实际单位成本与毛利率；暂估与标准分列',cutoff:'月结关账',owner:'成本会计',basis:'TEST 企业 Q11 确认',...content}});
  return s;
}
test('AUD-1-master-org-integration-7 DSH-01 §13.4 指标口径只对真正按产品拆分的计算说“按产品分别计算”；毛利与冻结库存为合计值',()=>{
  const s=demoSeed(modules);
  const gross=kpiRow(s,'unitCostMargin'),frozen=kpiRow(s,'wipRestricted'),yieldRow=kpiRow(s,'stageYield');
  assert.equal(gross.status,'SIM 演练口径');
  assert.doesNotMatch(gross.message,/gross（按产品分别计算/,'毛利试算没有按产品拆分');assert.match(gross.message,/gross（合计值，未按产品拆分）/);
  assert.doesNotMatch(frozen.message,/frozen（按产品分别计算/,'冻结库存没有按产品拆分');assert.match(frozen.message,/frozen（合计值，未按产品拆分）/);
  assert.match(yieldRow.message,/yield（按产品分别计算，不合并）/,'产出率按产品与工段拆分');
});
test('AUD-1-master-org-integration-7 DSH-01 (§7.1) 企业确认的口径不同于看板现有计算时显示“计算未实现”，不把 SIM 计算列为已按配置口径',()=>{
  const row=kpiRow(confirmUnitCost(demoSeed(modules)),'unitCostMargin');
  assert.equal(row.status,'计算未实现','确认口径被现有 6001−6401 试算顶替');assert.equal(row.value,null);assert.deepEqual(row.metrics,[]);
  assert.match(row.message,/CFG-AUD7-KPI V2.*计算尚未实现.*gross.*不是该口径/);
  // 企业确认现有计算即为其口径（配置 computation）时才按配置口径列示
  const adopted=kpiRow(confirmUnitCost(demoSeed(modules),{definition:'同期间 6001 主营收入减 6401 主营成本（企业确认采用）',computation:'gross'}),'unitCostMargin');
  assert.equal(adopted.status,'已按配置口径列示');assert.deepEqual(adopted.metrics,['gross']);assert.match(adopted.message,/CFG-AUD7-KPI V2/);
  const record={key:'unitCostMargin',content:{label:'x',definition:'x',cutoff:'x',owner:'x',basis:'x',computation:'yield'}};
  assert.throws(()=>validateDashboardKpi(record),/只能采用看板已有计算 gross/);
  assert.equal(validateDashboardKpi({...record,content:{...record.content,computation:'gross'}}),true);
});

// ---------------------------------------------------------------- AUD-1-master-org-integration-10（MD-03，§3.3 MD01，§7.1）
test('AUD-1-master-org-integration-10 MD-03 新建物料档案与生产计划不预置产品“生物多糖A”',()=>{
  const s=seed(modules);
  for(const code of ['MD','PLAN']){const made=create(s,modules,code,maker);assert.equal(made.s.docs[made.id].fields['产品'],'',code+' 新建即预置产品');}
});

// ---------------------------------------------------------------- AUD-1-master-org-integration-9（MD-01，§2.3，§13.4）
test('AUD-1-master-org-integration-9 MD-01 驾驶舱库存按物料基本单位列示：基本单位 L 的物料不计入 kg 合计，另列 L 指标',()=>{
  let s=withPublishedMaterial(demoSeed(modules),modules,'F8A前置物料');
  s=publishIdentity(s,{产品:'AUD9液体发酵液',基本单位:'L',分类覆盖依据:'TEST 液体按体积'});
  assert.equal(s.published.find(p=>p.fields?.['产品']==='AUD9液体发酵液')?.fields['基本单位'],'L','前置：已发布 L 物料');
  const stockViewer=users[2],metrics=state=>dashboardModel(state,stockViewer,{period:'2026-09'}).groups.flatMap(g=>g.metrics);
  const before=metrics(s).find(m=>m.key==='available');
  const template=s.batches.find(b=>before.rows.some(r=>r.batch?.id===b.id));
  s.batches.push({...structuredClone(template),id:'AUD9-L-1',item:'AUD9液体发酵液',qty:500,unit:'L'});
  const after=metrics(s),kg=after.find(m=>m.key==='available'),litre=after.find(m=>m.key==='available:L');
  assert.equal(kg.value,before.value,'L 物料库存被加进 kg 合计');assert.equal(kg.unit,'kg');
  assert.ok(!kg.rows.some(r=>r.batch?.id==='AUD9-L-1'));
  assert.ok(litre,'L 物料没有单列指标');assert.equal(litre.unit,'L');assert.equal(litre.value,500);assert.deepEqual(litre.rows.map(r=>[r.batch.id,r.unit]),[['AUD9-L-1','L']]);
  assert.match(kg.formula,/非 kg 基本单位的物料按单位单列/);
});
