import {withCommercialConfigurationPreview} from './helpers/commercial-configuration-fixture.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {seed,users,save,command} from '../src/erp-store.mjs';
import {materialRegulatoryClassification,validatePurchaseCompliance} from '../src/domain/purchase-compliance.mjs';
import {withMasterEvidence} from './helpers/master-review-fixture.mjs';
import {prepareExistingMaterialCompliance,selectFixtureCompliance} from './helpers/compliance-fixture.mjs';

const modules=JSON.parse(fs.readFileSync(new URL('../src/modules.json',import.meta.url)));
const [maker,reviewer,executor]=users;
const prId='PR-202609-0001',cmpId='CMP-202609-0001';

function classifiedMaterial(state,item='葡萄糖',category='易制毒二类'){
  const next=structuredClone(state),published=next.published.filter(row=>row.code==='MD'&&row.fields['产品']===item).at(-1);
  assert.ok(published,'seed has an effective material version');
  const fields={监管类别:category,监管分类依据:'TEST：经复核的物料监管分类依据',监管生效日期:'2026-09-25'};
  Object.assign(published.fields,fields);Object.assign(next.docs[published.source].fields,fields);
  return next;
}

function controlledRequest(state,source='',lines){
  state=classifiedMaterial(state);
  const request=state.docs[prId];
  return save(state,modules,prId,{fields:{...request.fields,管制类别:'易制毒二类',适用市场:'国内',购前凭证:'ARBITRARY-TEXT'},lines:lines||request.lines.map(row=>({...row,complianceSource:source}))},maker);
}
function approvedCompliance(state,overrides={}){
  state=classifiedMaterial(state,overrides.物料||'葡萄糖',overrides.监管类别||'易制毒二类');
  const record=state.docs[cmpId];
  let next=save(state,modules,cmpId,{fields:{...record.fields,监管类别:'易制毒二类',业务方向:'采购',物料:'葡萄糖',许可编号:'CMP-EVIDENCE-001',截止日期:'2026-10-31',...overrides}},maker);
  next=command(withMasterEvidence(next,modules,cmpId),modules,cmpId,'submit',maker);
  next=command(next,modules,cmpId,'approve',reviewer);
  return command(next,modules,cmpId,'execute',executor);
}

test('declared controlled request rejects arbitrary text, draft and wrong-scope compliance records',()=>{
  const initial=seed(modules);
  const missing=controlledRequest(initial);
  assert.throws(()=>command(missing,modules,prId,'submit',maker),/请选择已批准的购前合规记录/);
  const draft=controlledRequest(initial,cmpId);
  assert.throws(()=>command(draft,modules,prId,'submit',maker),/尚未批准生效/);
  for(const fields of [{物料:'生物多糖A'},{业务方向:'销售'},{监管类别:'易制毒一类'},{适用市场:'境外'}]){
    const wrong=controlledRequest(approvedCompliance(seed(modules),fields),cmpId);
    assert.throws(()=>command(wrong,modules,prId,'submit',maker),/物料、类别、方向、组织或市场不符/);
  }
});

test('declared controlled request checks every line and rechecks evidence before PO handoff',()=>{
  let state=classifiedMaterial(approvedCompliance(seed(modules)),'生物多糖A');
  const request=state.docs[prId];
  state=controlledRequest(state,cmpId,[{...request.lines[0],id:'L1',complianceSource:cmpId},{...request.lines[0],id:'L2',item:'生物多糖A',complianceSource:cmpId}]);
  assert.throws(()=>command(state,modules,prId,'submit',maker),/第2行：购前合规记录与物料/);
  const base=seed(modules),requestSource=base.docs[prId],prepared=prepareExistingMaterialCompliance(base,{item:requestSource.lines[0].item,activity:'采购',date:requestSource.date,use:requestSource.fields['用途'],market:requestSource.fields['适用市场'],code:'TEST-PC-EXPIRY',validTo:'2026-10-31'});state=selectFixtureCompliance(prepared.s,prId,{documents:[prepared.id],use:requestSource.fields['用途'],market:requestSource.fields['适用市场']});
  state=command(state,modules,prId,'submit',maker);
  state=command(state,modules,prId,'approve',reviewer);
  state=command(state,modules,prId,'execute',executor,{quantities:{L1:20}});
  const po=Object.values(state.docs).find(row=>row.code==='PO'&&row.source===prId);
  state=selectFixtureCompliance(state,po.id,{documents:[prepared.id],use:po.fields['用途'],market:po.fields['适用市场']});
  assert.deepEqual(state.docs[po.id].complianceReferences?.rows?.[0]?.context?.complianceDocuments||state.docs[po.id].lines[0].complianceDocuments,[prepared.id]);
  state=withCommercialConfigurationPreview(state,modules,po.id,maker);const expired=structuredClone(state);
  expired.accessDate='2026-11-01';
  assert.throws(()=>command(expired,modules,po.id,'submit',maker),/已过期/);
  assert.equal(state.docs[po.id].status,'草稿');
  const submitted=command(state,modules,po.id,'submit',maker);
  assert.equal(submitted.docs[po.id].status,'待审核');
});

test('sourcing cannot bypass an expired controlled purchase record when it creates an order',()=>{
  let state=controlledRequest(approvedCompliance(seed(modules)),cmpId);
  state=command(state,modules,prId,'submit',maker);
  state=command(state,modules,prId,'approve',reviewer);
  const srcId='SRC-202609-0001';
  state=save(state,modules,srcId,{fields:{请购来源:prId}},maker);
  state=command(state,modules,srcId,'submit',maker);
  state=command(state,modules,srcId,'reviewSourcing',reviewer,{lines:state.docs[srcId].lines.map(line=>({line:line.id,decision:'适配',evidence:'样品与规格复核记录'}))});
  state=command(state,modules,srcId,'approve',reviewer);
  const expired=structuredClone(state);
  expired.accessDate='2026-11-01';
  assert.throws(()=>command(expired,modules,srcId,'execute',executor,{target:'PO',quantities:{L1:10}}),/已过期/);
  assert.equal(Object.values(expired.docs).filter(row=>row.code==='PO').length,1);
});

test('approved compliance evidence cannot be changed before publication',()=>{
  let state=classifiedMaterial(seed(modules));
  const record=state.docs[cmpId];
  state=save(state,modules,cmpId,{fields:{...record.fields,监管类别:'易制毒二类',业务方向:'采购',物料:'葡萄糖',许可编号:'CMP-EVIDENCE-001',截止日期:'2026-10-31'}},maker);
  state=command(withMasterEvidence(state,modules,cmpId),modules,cmpId,'submit',maker);
  state=command(state,modules,cmpId,'approve',reviewer);
  assert.throws(()=>save(state,modules,cmpId,{fields:{物料:'生物多糖A'}},executor),/偏离送审版本/);
  const tampered=structuredClone(state);
  tampered.docs[cmpId].lines[0].pass=false;
  assert.throws(()=>command(tampered,modules,cmpId,'execute',executor),/偏离送审版本/);
  assert.equal(state.docs[cmpId].status,'已批准');
  assert.equal(state.published.some(row=>row.source===cmpId),false);
});

test('effective material classification, not a header declaration, decides the purchase gate including direct orders',()=>{
  const initial=seed(modules),request=initial.docs[prId];
  const missing=structuredClone(initial);missing.published=missing.published.filter(row=>!(row.code==='MD'&&row.fields['产品']==='葡萄糖'));
  assert.throws(()=>validatePurchaseCompliance(missing,request),/缺少当前有效的监管分类发布版本/);

  const nonControlled=structuredClone(request);nonControlled.fields['管制类别']='易制毒二类';
  assert.doesNotThrow(()=>validatePurchaseCompliance(initial,nonControlled),'header text cannot turn a published non-controlled material into controlled stock');

  let controlled=classifiedMaterial(approvedCompliance(seed(modules)));
  const direct=structuredClone(controlled.docs['PO-202609-0001']);direct.source='';direct.fields['适用市场']='国内';direct.lines=direct.lines.map(line=>({...line,complianceSource:''}));
  assert.throws(()=>validatePurchaseCompliance(controlled,direct),/请选择已批准的购前合规记录/);
  direct.lines[0].complianceSource=cmpId;
  assert.doesNotThrow(()=>validatePurchaseCompliance(controlled,direct));
  assert.equal(materialRegulatoryClassification(controlled,'葡萄糖',direct.org,direct.date).category,'易制毒二类');
});
