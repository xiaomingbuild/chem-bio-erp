import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {srcTree,hasCode} from './helpers/source-ast.mjs';
import {create,save,command,users} from '../src/erp-store.mjs';
import {demoSeed} from '../src/demo-state.mjs';
import {validateConfiguration} from '../src/domain/configuration.mjs';
import {previewMaterialCode,effectiveMaterialChoices,captureMaterialReferences,prepareMaterialRevision} from '../src/domain/material-coding.mjs';
import {previewRegulatoryClassification,complianceDocumentContexts,previewDocumentCompliance} from '../src/domain/compliance-configuration.mjs';
import {previewPricePolicy} from '../src/domain/commercial-configuration.mjs';
import {validateOrderPriceReference} from '../src/domain/price-terms.mjs';
import {productionRouteChoices} from '../src/domain/production-route.mjs';
import {withPublishedMaterial} from './material-fixtures.mjs';
import {publishFixtureRoute} from './helpers/production-route-fixture.mjs';

// WP-FIX F8a 独立复核第 1 轮（MD-01、MD-02、U2SRC-02）：多物料身份在合规提交路径与 PR/PO 市场字段上的取数、
// 物料修订不能改变身份四项、价格计价单位按物料自身基本单位折算（§14.4 U14 错单位）、通用规则不能跨质量与体积、
// 生产路线按计划引用的物料身份取产品、SO 价目引用带计价单位。
const modules=JSON.parse(fs.readFileSync(new URL('../src/modules.json',import.meta.url)));
const [maker,reviewer,executor]=users;
const org=s=>s.organization;
const setup=()=>withPublishedMaterial(demoSeed(modules),modules,'F8A前置物料');
const codingRule=s=>s.configuration.find(r=>r.type==='materialCoding'&&r.org===s.organization&&r.status==='有效');
function material(s,fields,{stop}={}){
  const base=s.docs['MD-202609-0001'],made=create(s,modules,'MD',maker);s=made.s;
  s=save(s,modules,made.id,{fields:{...base.fields,编码规则:codingRule(s).id,物料编码:'',业务日期:'2026-09-25',生效日期:'2026-09-25',监管类别:'TEST-NEW-MATERIAL',监管活动:['采购','销售','出口'],监管分类依据:'TEST F8a 物料分类',监管生效日期:'2026-09-25',...fields},lines:structuredClone(base.lines)},maker);
  s=save(s,modules,made.id,{codingPreview:previewMaterialCode(s,s.docs[made.id]),regulatoryClassificationPreview:previewRegulatoryClassification(s,s.docs[made.id])},maker);
  for(const [action,user] of [['submit',maker],['approve',reviewer],['execute',executor]]){s=command(s,modules,made.id,action,user);if(stop===action)break;}
  return {s,id:made.id};
}
const addUnit=(s,item,unit,base,factor,extra={})=>{s.configuration.push({id:'CFG-F8AR1-'+item+'-'+unit,type:'unit',key:`${item}:${unit}`,name:`${item} ${unit} → ${base}`,content:{item,unit,base,factor,precision:6,...extra},version:1,status:'有效',effective:'2026-01-01',org:s.organization,maker:'u5',reviewer:'u2',publisher:'u5',evidence:'TEST F8a R1 换算',history:[]});return s;};
// Two identities of one product: 国内 and 欧盟 (same use and spec version).
function twoMarkets(){
  let s=setup();
  s=material(s,{产品:'F8A双用途胶',用途:'食品配料',规格版本:'V1'}).s;
  const cls=s.configuration.find(r=>r.type==='materialClass'&&r.key==='FOOD');cls.content={...cls.content,markets:[...new Set([...(cls.content.markets||[cls.content.market]),'欧盟'])]};
  s=material(s,{产品:'F8A双用途胶',用途:'食品配料',目标市场:'欧盟',规格版本:'V1',分类覆盖依据:'TEST 欧盟市场规格'}).s;
  const rows=effectiveMaterialChoices(s,{org:org(s),date:'2026-09-30'}).filter(r=>r.name==='F8A双用途胶');
  return {s,eu:rows.find(r=>r.fields['目标市场']==='欧盟'),domestic:rows.find(r=>r.fields['目标市场']!=='欧盟')};
}
const marketField={SO:'目标市场',PO:'适用市场',PR:'适用市场'};
function business(s,code,market,line={}){
  const made=create(s,modules,code,maker),d=structuredClone(made.s.docs[made.id]);
  d.date='2026-09-30';d.fields={...d.fields,用途:'食品配料',[marketField[code]]:market};d.lines=[{id:'L1',item:'F8A双用途胶',qty:1,unit:'kg',price:10,tax:13,...line}];
  return {s:made.s,d};
}

// ---------------- MD-02 合规提交路径按明细物料身份取数 ----------------
test('WP-FIX MD-02 R1 合规上下文按明细选定身份或表头用途与市场取物料身份：同一产品有两个身份时 SO、PO、PR 的合规预览不再判为身份不唯一',()=>{
  const {s:base,eu,domestic}=twoMarkets();assert.ok(eu&&domestic&&eu.id!==domestic.id);
  for(const code of ['SO','PO','PR']){
    const {s,d}=business(base,code,'欧盟');
    assert.equal(d.complianceContractVersion,1,code+' 新单带合规契约');
    assert.equal(complianceDocumentContexts(s,d)[0].context.productIdentity,eu.id,code+' 按表头市场取欧盟身份');
    // the submission path (requireDocumentCompliance → previewDocumentCompliance) gets past the identity and reaches the
    // ordinary licence gate of that identity (no TEST许可 licence is on file in this fixture).
    assert.throws(()=>previewDocumentCompliance(s,d),error=>!/唯一引用/.test(error.message)&&/缺少覆盖当前产品、用途、市场和活动的实际证照/.test(error.message),code+' 合规预览不再因同名身份拦截');
    const picked=business(base,code,'欧盟',{materialIdentity:domestic.id});
    assert.equal(complianceDocumentContexts(picked.s,picked.d)[0].context.productIdentity,domestic.id,code+' 明细选定的身份优先');
    const unknown=business(base,code,'美国');
    assert.throws(()=>complianceDocumentContexts(unknown.s,unknown.d),/物料须唯一引用本组织有效身份/,code+' 无匹配身份仍拦截');
  }
});
test('WP-FIX MD-02 R1 物料来源取数读取 PR、PO 的“适用市场”：按市场可区分的两个身份不再被判为无法区分',()=>{
  const {s:base,eu,domestic}=twoMarkets();
  for(const code of ['SO','PO','PR']){
    const {s,d}=business(base,code,'欧盟');assert.equal(captureMaterialReferences(s,d)[0].id,eu.id,code);
    const home=business(base,code,domestic.fields['目标市场']);assert.equal(captureMaterialReferences(home.s,home.d)[0].id,domestic.id,code);
  }
  const blank=business(base,'PO','');assert.throws(()=>captureMaterialReferences(blank.s,blank.d),/存在多个不同物料身份/);
});

// ---------------- MD-02 物料修订不能改变用途、目标市场或规格版本 ----------------
test('WP-FIX MD-02 R1 物料修订不能改变用途、目标市场或规格版本（不同市场规格须新建身份）；只改其他字段的修订可提交',()=>{
  let s=setup();
  const cls=s.configuration.find(r=>r.type==='materialClass'&&r.key==='FOOD');cls.content={...cls.content,markets:[...new Set([...(cls.content.markets||[cls.content.market]),'欧盟'])]};
  const first=material(s,{产品:'F8A修订胶',用途:'食品配料',规格版本:'V1'});s=first.s;
  const revise=fields=>{const made=create(s,modules,'MD',maker);let t=made.s;prepareMaterialRevision(t,first.id,t.docs[made.id]);t=save(t,modules,made.id,{fields:{业务日期:'2026-09-30',...fields}},maker);t=save(t,modules,made.id,{regulatoryClassificationPreview:previewRegulatoryClassification(t,t.docs[made.id])},maker);return command(t,modules,made.id,'submit',maker).docs[made.id];};
  for(const fields of [{目标市场:'欧盟',分类覆盖依据:'TEST 欧盟'},{规格版本:'V2'}])assert.throws(()=>revise(fields),/不能通过物料修订改变用途、目标市场或规格版本/,JSON.stringify(fields));
  assert.equal(revise({储存条件:'阴凉干燥'}).status,'待审核');
});

// ---------------- MD-01 / U2SRC-02 价格计价单位按物料自身基本单位（U14） ----------------
test('WP-FIX MD-01 / U2SRC-02 R1 (U14) L 基本单位物料：每 L 价目不能当作每 kg 与 kg 价格政策比较，须有 L→kg 物料换算',()=>{
  let s=setup();s=addUnit(s,'F8A液体料','mL','L',0.001);
  s=material(s,{产品:'F8A液体料',基本单位:'L',分类覆盖依据:'TEST 液体物料按体积计量'}).s;
  const price=fields=>({id:'PRC-F8AR1',code:'PRC',org:s.organization,date:'2026-09-30',status:'草稿',fields:{产品:'F8A液体料',币种:'CNY',价税口径:'不含税',...fields},lines:[]});
  assert.throws(()=>previewPricePolicy(s,price({基础单价:20,计价单位:'L'})),/价格政策计价单位 kg 没有有效的计量换算规则/);
  s=addUnit(s,'F8A液体料','kg','L',0.8,{conversionBasis:'TEST 密度 1.25 kg/L（20℃）'});
  const evaluation=previewPricePolicy(s,price({基础单价:20,计价单位:'L'})).evaluation;
  assert.equal(evaluation.priceUnit,'kg');assert.equal(evaluation.selected,16,'每 L 20 元 = 每 kg 16 元（1 kg = 0.8 L）');
});

// ---------------- MD-01 通用规则不能跨质量与体积 ----------------
test('WP-FIX MD-01 R1 通用（*）换算规则即使写明换算依据也不能跨质量与体积，须按物料维护',()=>{
  const s=setup(),row=(content)=>({id:'CFG-X',type:'unit',key:`${content.item}:${content.unit}`,name:'TEST',content:{precision:6,...content},version:1,status:'草稿',effective:'2026-10-01',org:s.organization,history:[]});
  assert.throws(()=>validateConfiguration(s,row({item:'*',unit:'L',base:'kg',factor:1.2,conversionBasis:'TEST 密度 1.2 kg/L'})),/须按物料维护（例如按密度），不能使用通用规则/);
  assert.doesNotThrow(()=>validateConfiguration(s,row({item:'F8A糖浆',unit:'L',base:'kg',factor:1.2,conversionBasis:'TEST 密度 1.2 kg/L'})));
});

// ---------------- MD-02 生产路线按计划引用的物料身份取产品 ----------------
test('WP-FIX MD-02 R1 生产路线候选：产品有多个身份时按计划已引用的物料身份取产品，未引用时不猜测',()=>{
  let s=setup();const plan=()=>s.docs['PLAN-202609-0001'];
  const route=publishFixtureRoute(s,plan());s=route.s;
  const original=effectiveMaterialChoices(s,{org:org(s),date:plan().date}).find(r=>r.name==='生物多糖A');
  assert.deepEqual(productionRouteChoices(s,plan()).map(r=>r.id),[route.id],'单一身份时路线可选');
  s=material(s,{产品:'生物多糖A',用途:'食品配料',规格版本:'F8A-R1-25KG',包装单位:'袋'}).s;
  const other=effectiveMaterialChoices(s,{org:org(s),date:plan().date}).find(r=>r.name==='生物多糖A'&&r.id!==original.id);assert.ok(other,'第二个身份');
  const withRef=id=>({...structuredClone(plan()),materialReferences:[{line:'product',item:'生物多糖A',id}]});
  assert.deepEqual(productionRouteChoices(s,{...structuredClone(plan()),materialReferences:[]}),[],'未引用身份时不猜测');
  assert.deepEqual(productionRouteChoices(s,withRef(original.id)).map(r=>r.id),[route.id],'按引用身份取产品');
  assert.deepEqual(productionRouteChoices(s,withRef(other.id)),[],'路线不适用于另一身份');
});

// ---------------- U2SRC-02 SO 价目引用带计价单位 ----------------
test('WP-FIX U2SRC-02 R1 销售订单的价目引用冻结并显示价目单计价单位；未声明计价单位的历史价目引用不变',()=>{
  const record=unit=>({code:'PRC',source:'PRC-F8AR1',version:1,status:'有效',org:'ORG',effectiveFrom:'2026-09-01',fields:{产品:'F8A价目胶',适用客户:'TEST客户',币种:'CNY',基础单价:20000,条款版本:'V1',...(unit?{计价单位:unit}:{})},priceBasis:{contract:{id:'CTR-F8AR1'},currency:'CNY',exchange:1,taxRate:13},lines:[]});
  const order={code:'SO',org:'ORG',date:'2026-09-30',fields:{价目版本:'PRC-F8AR1',客户:'TEST客户',币种:'CNY',汇率:1,合同版本:'CTR-F8AR1'},lines:[{id:'L1',item:'F8A价目胶',tax:13}]};
  const frozen=validateOrderPriceReference({published:[record('t')]},structuredClone(order),{capture:true});
  assert.equal(frozen.basePrice,20000);assert.equal(frozen.priceUnit,'t','引用冻结价目单计价单位');
  const legacy=structuredClone(order);validateOrderPriceReference({published:[record('')]},legacy,{capture:true});
  assert.ok(!Object.hasOwn(legacy.priceReference,'priceUnit'),'历史价目未声明计价单位时引用结构不变');
  const submitted=structuredClone(order);validateOrderPriceReference({published:[record('t')]},submitted,{capture:true});
  assert.throws(()=>validateOrderPriceReference({published:[record('kg')]},submitted),/偏离送审版本/,'计价单位随送审冻结');
  // WP-04 R1-pre: the page facts below are checked on the syntax tree (tests/helpers/source-ast.mjs), not the text.
  const panel=srcTree('MasterChecksPanel.jsx');
  assert.ok(hasCode(panel,"({...$$,label:'计价单位',children:reference.priceUnit||'未声明',...$$})"),'价目引用显示计价单位');
  assert.ok(hasCode(panel,"row.fields['计价单位']"),'有效价目列表显示计价单位');
});
