// WP-FIX final audit round 1 (tokens-and-tests): AUD-1-tokens-and-tests-n regression tests.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {seed,users,save,command,defaultShipmentBatch} from '../src/erp-store.mjs';
import {inventoryStatus,prepareStock} from '../src/domain/inventory.mjs';
import {requireFefoChoice} from '../src/domain/stock-release-controls.mjs';
import {prepareExistingMaterialCompliance,selectFixtureCompliance} from './helpers/compliance-fixture.mjs';
const modules=JSON.parse(fs.readFileSync(new URL('../src/modules.json',import.meta.url)));
const [maker,reviewer,executor]=users;

function approvedSalesOrder(){
  const prerequisites=prepareExistingMaterialCompliance(seed(modules),{item:'生物多糖A',activity:'销售',date:'2026-09-25',use:'食品配料',market:'国内'});
  let s=prerequisites.s;const id='SO-202609-0001';
  s=selectFixtureCompliance(s,id,{documents:[prerequisites.id],use:'食品配料',market:'国内'});
  s=save(s,modules,id,{lines:[{...s.docs[id].lines[0],qty:40}]},maker);
  s=command(s,modules,id,'submit',maker);s=command(s,modules,id,'approve',reviewer);
  const qualified=s.batches.find(b=>b.item==='生物多糖A'&&b.quality==='已放行'&&b.purpose==='食品配料');
  return {s,id,qualified};
}

test('U05 (WP-FIX QA-10) AUD-1-tokens-and-tests-3 发货单默认批次按发货单自身业务日期判定，执行时无需 FEFO 原因',()=>{
  let {s,id,qualified}=approvedSalesOrder();
  qualified.expires='2027-09-30';
  // An earlier-expiring lot that is usable on the shipment date (the order date) but already expired on the business date.
  const early={...structuredClone(qualified),id:'FG-EARLY',expires:'2026-09-27',ranges:undefined,rangeEnd:undefined};s.batches.push(early);prepareStock(s,early);
  s.accessDate='2026-09-29';
  s=command(s,modules,id,'execute',executor,{requestId:'AUD-TT-3',quantities:{L1:40}});
  const ship=Object.values(s.docs).find(d=>d.code==='SHIP'&&d.source===id);
  assert.notEqual(ship.date,s.accessDate,'发货单日期与业务日不同（同一期间内取订单交接日期）');
  assert.equal(ship.lines[0].batch,defaultShipmentBatch(s,s.docs[id],'生物多糖A',40,ship.date),'建议批次按发货单日期取 FEFO 首选');
  assert.equal(ship.lines[0].batch,'FG-EARLY');
  const customer={name:s.docs[id].fields['客户'],partnerId:s.docs[id].partnerId};
  assert.ok(inventoryStatus(s,s.batches.find(b=>b.id===ship.lines[0].batch),customer,ship.date).available>=40,'建议批次在发货单日期可用');
  // Execution applies FEFO on the shipment date with the same eligibility: the system's own proposal needs no reason.
  const so=s.docs[id],l=ship.lines[0],b=s.batches.find(x=>x.id===l.batch);
  assert.doesNotThrow(()=>requireFefoChoice(s,{line:l,batch:b,item:l.item,org:ship.org,need:40,label:'发货',eligible:z=>(!so.fields?.['用途']||z.purpose===so.fields['用途'])&&(!z.owner||z.owner==='本法人'),usable:z=>inventoryStatus(s,z,customer,ship.date).available}));
});

// AUD-1-tokens-and-tests-4 (K8-P1-01 / PUR-02): the budget commitment and actual role gates, exercised directly.
import {budgetAction,copyBudgetReference,commitBudgetOnOrderApproval,actualizeBudgetOnExecute} from '../src/domain/budget.mjs';
const bookkeeper=users[3];
function budgetFoundation(){
  let s=seed(modules);s=budgetAction(s,'createVersion',{project:'P-AUD',name:'2026 批准预算 V1',effective:'2026-09-01',lines:[{id:'MAT',category:'材料及设备',amount:10000}],requestId:'CREATE-P-AUD'},maker);
  const version=s.budgetVersions.at(-1);s=budgetAction(s,'approveVersion',{id:version.id,expectedSequence:1},reviewer);
  s.docs['PR-202609-0001'].lines=s.docs['PR-202609-0001'].lines.map((line,index)=>index?line:{...line,qty:500,price:20});
  s=budgetAction(s,'bindDocument',{document:'PR-202609-0001',budgetVersion:version.id,line:'MAT',project:version.project,amount:10000,requestId:'BIND-PR'},maker);
  s=command(s,modules,'PR-202609-0001','submit',maker);const request=s.docs['PR-202609-0001'];request.status='已批准';
  const order=structuredClone(s.docs['PO-202609-0001']);Object.assign(order,{id:'PO-AUD',source:request.id,status:'已批准',org:request.org,maker:maker.id});order.lines=[{...order.lines[0],id:'L1',sourceLine:'L1',qty:500,price:20}];copyBudgetReference(request,order);s.docs[order.id]=order;
  return {s,order};
}
function budgetInvoice(s,order){
  const receipt={id:'RCV-AUD',code:'RCV',source:order.id,org:order.org,status:'已完成',budgetContractVersion:1,budgetReference:structuredClone(order.budgetReference)};
  const settlement={id:'SET-AUD',code:'SET',source:receipt.id,org:order.org,status:'已完成',budgetContractVersion:1,budgetReference:structuredClone(order.budgetReference)};
  const invoice={...structuredClone(s.docs['AP-202609-0001']),id:'AP-AUD',source:settlement.id,org:order.org,status:'已批准',budgetContractVersion:1,budgetReference:structuredClone(order.budgetReference),fields:{...s.docs['AP-202609-0001'].fields,发票金额:2000},lines:[{id:'L1',item:'葡萄糖',qty:100,price:20,tax:0,discount:0}]};
  s.docs[receipt.id]=receipt;s.docs[settlement.id]=settlement;s.docs[invoice.id]=invoice;return invoice;
}
test('U27 (WP-FIX PUR-02) AUD-1-tokens-and-tests-4 采购预算承诺只由真实审批路径的最终审核人形成',()=>{
  const {s,order}=budgetFoundation();
  order.approvalPlan={approvals:[{user:bookkeeper.id}]};
  assert.throws(()=>commitBudgetOnOrderApproval(s,order,reviewer),/采购预算承诺须由实际岗位审核员形成/,'不是路线最终审批人');
  order.approvalPlan={approvals:[{user:reviewer.id}]};order.maker=reviewer.id;
  assert.throws(()=>commitBudgetOnOrderApproval(s,order,reviewer),/采购预算承诺须由实际岗位审核员形成/,'制单人不能自审形成承诺');
  order.maker=maker.id;
  assert.equal(commitBudgetOnOrderApproval(s,order,reviewer).kind,'采购订单批准','真实最终审核人可形成承诺');
});
test('U27 (WP-FIX PUR-20) AUD-1-tokens-and-tests-4 预算实际只由执行岗位形成（发票与转固）',()=>{
  const {s,order}=budgetFoundation();order.approvalPlan={approvals:[{user:reviewer.id}]};commitBudgetOnOrderApproval(s,order,reviewer);
  const invoice=budgetInvoice(s,order);
  for(const user of [bookkeeper,reviewer])assert.throws(()=>actualizeBudgetOnExecute(s,invoice,user),/预算实际须由实际执行岗位形成/,user.role+' 不能形成发票预算实际');
  assert.equal(actualizeBudgetOnExecute(s,invoice,executor).kind,'采购发票实际');
  let f=seed(modules);f=budgetAction(f,'createVersion',{project:'生物多糖A工艺优化',name:'2026 批准预算 V1',effective:'2026-09-01',lines:[{id:'MAT',category:'材料及设备',amount:12000}],requestId:'CREATE-FA'},maker);
  const version=f.budgetVersions.at(-1);f=budgetAction(f,'approveVersion',{id:version.id,expectedSequence:1},reviewer);
  f=budgetAction(f,'bindDocument',{document:'FA-202609-0001',budgetVersion:version.id,line:'MAT',project:'生物多糖A工艺优化',amount:10000,requestId:'BIND-FA'},maker);
  const asset=f.docs['FA-202609-0001'];asset.status='已批准';
  for(const user of [bookkeeper,reviewer])assert.throws(()=>actualizeBudgetOnExecute(f,asset,user),/预算实际须由实际执行岗位形成/,user.role+' 不能形成转固预算实际');
});

// AUD-1-tokens-and-tests-10 (MD-02 R1): the identity frozen on an approved source document wins over the context use and market.
// Fixture copied from tests/wp-fix-f8a-r1.test.mjs (two identities of one product: 国内 and 欧盟).
import {create} from '../src/erp-store.mjs';
import {demoSeed} from '../src/demo-state.mjs';
import {previewMaterialCode,effectiveMaterialChoices} from '../src/domain/material-coding.mjs';
import {previewRegulatoryClassification,complianceDocumentContexts} from '../src/domain/compliance-configuration.mjs';
import {withPublishedMaterial} from './material-fixtures.mjs';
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

test('WP-FIX MD-02 R1 AUD-1-tokens-and-tests-10 由已批准请购或销售订单派生的单据按来源冻结的物料身份取合规上下文',()=>{
  const {s:base,eu,domestic}=twoMarkets();assert.ok(eu&&domestic&&eu.id!==domestic.id);
  // PO from an approved PR whose line froze the domestic identity; the PO context (欧盟) alone would pick the EU identity.
  {
    const pr=business(base,'PR','欧盟'),s=pr.s;const request={...pr.d,id:'PR-AUD-MD',status:'已批准',materialReferences:[{line:'L1',item:'F8A双用途胶',id:domestic.id}]};s.docs[request.id]=request;
    const {d}=business(s,'PO','欧盟',{sourceLine:'L1'});d.source=request.id;
    assert.equal(complianceDocumentContexts(s,d)[0].context.productIdentity,domestic.id,'PO 取请购冻结的身份');
    request.materialReferences=[];
    assert.equal(complianceDocumentContexts(s,d)[0].context.productIdentity,eu.id,'没有冻结身份时按市场取');
  }
  // SHIP from an approved SO whose line froze the domestic identity.
  {
    const so=business(base,'SO','欧盟'),s=so.s;const order={...so.d,id:'SO-AUD-MD',status:'已批准',org:org(s),materialReferences:[{line:'L1',item:'F8A双用途胶',id:domestic.id}]};s.docs[order.id]=order;
    const made=create(s,modules,'SHIP',maker),ship=structuredClone(made.s.docs[made.id]);made.s.docs[order.id]=order;
    ship.date='2026-09-30';ship.fields={...ship.fields,销售订单:order.id};ship.source=order.id;ship.lines=[{id:'L1',item:'F8A双用途胶',qty:1,unit:'kg',sourceLine:'L1'}];
    assert.equal(complianceDocumentContexts(made.s,ship)[0].context.productIdentity,domestic.id,'SHIP 取销售订单冻结的身份');
  }
});

// AUD-1-tokens-and-tests-13 (GOV-07): a matcher that accepts any message (/./, /.+/, /.*/) does not name the business guard.
import os from 'node:os';
import path from 'node:path';
import {unmatchedThrows} from './helpers/assert-throws-audit.mjs';
test('WP-FIX GOV-07 AUD-1-tokens-and-tests-13 断言异常的匹配式不能是任意消息（/./、/.+/、/.*/）',()=>{
  const a='assert',dir=fs.mkdtempSync(path.join(os.tmpdir(),'gov07-'));
  try{
    fs.writeFileSync(path.join(dir,'sample.test.mjs'),[`${a}.throws(()=>f(),/./,'a');`,`${a}.throws(()=>f(),/.+/);`,`${a}.rejects(()=>f(),/.*/u,'c');`,`${a}.throws(()=>f(),/称量须由/,'d');`,''].join('\n'));
    assert.deepEqual(unmatchedThrows(dir).map(row=>row.line),[1,2,3]);
  }finally{fs.rmSync(dir,{recursive:true,force:true});}
  assert.deepEqual(unmatchedThrows(),[],'仓库测试中没有任意消息匹配式');
});
