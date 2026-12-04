import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {srcTree,hasCode,findCode,callsTo} from './helpers/source-ast.mjs';
import {createRequire} from 'node:module';
import {seed,users,save,command,create} from '../src/erp-store.mjs';
import {demoSeed} from '../src/demo-state.mjs';
import {hydrateDocuments} from '../src/state/hydrate-documents.mjs';
import {migrateState} from '../src/state/migration.mjs';
import {prepareDemoComplianceConsumer} from '../src/demo-compliance.mjs';
import {previewPartnerTradeScope} from '../src/domain/partner-trade-scope.mjs';
import {withCommercialConfigurationPreview} from './helpers/commercial-configuration-fixture.mjs';
import {previewPricePolicy} from '../src/domain/commercial-configuration.mjs';
import {configurationFingerprint} from '../src/domain/configuration-rules.mjs';
import {prepareExistingMaterialCompliance,selectFixtureCompliance} from './helpers/compliance-fixture.mjs';

// WP-FIX U2SRC: four product defects that kept the U2 desktop scenes from passing in the browser.
const modules=JSON.parse(fs.readFileSync(new URL('../src/modules.json',import.meta.url)));
const [maker,reviewer,executor]=users;
const require=createRequire(import.meta.url);

test('U2SRC-01 (STATE-01, all U2 scenes): loading leaves approved and completed documents unchanged',()=>{
  const stored=demoSeed(modules),loaded=hydrateDocuments(structuredClone(stored),modules);
  const frozen=Object.values(stored.docs).filter(d=>d.code!=='SRC'&&modules.some(m=>m.code===d.code)&&!['草稿','已退回'].includes(d.status));
  assert.ok(frozen.length>0);
  for(const d of frozen){
    assert.deepEqual(loaded.docs[d.id].fields,d.fields,d.id+' 表头被加载过程改写');
    assert.deepEqual(loaded.docs[d.id].lines,d.lines,d.id+' 明细被加载过程改写');
  }
  const licences=Object.values(loaded.docs).filter(d=>d.code==='CMP'&&d.licenseContentSnapshot?.checkLines);
  assert.ok(licences.length>0);
  for(const d of licences)assert.deepEqual(d.lines,d.licenseContentSnapshot.checkLines,d.id+' 证照检查义务偏离批准正文');
});

test('U2SRC-01 (STATE-01): drafts still receive page defaults on load',()=>{
  const stored=seed(modules),draft=Object.values(stored.docs).find(d=>d.code==='PR'&&d.status==='草稿');
  delete stored.docs[draft.id].fields['用途'];stored.docs[draft.id].lines=[{id:'L1',item:'葡萄糖'}];
  const loaded=hydrateDocuments(structuredClone(stored),modules).docs[draft.id];
  assert.ok(Object.hasOwn(loaded.fields,'用途'));
  assert.equal(loaded.lines[0].item,'葡萄糖');assert.ok(Object.hasOwn(loaded.lines[0],'qty'));
});

test('U2SRC-01 (UI-01): the app load path hands documents to hydrateDocuments and merges no defaults itself',()=>{
  // WP-04 R1-pre: checked on the syntax tree (tests/helpers/source-ast.mjs), not the text.
  const body=findCode(srcTree('main.jsx'),'function hydrate(s) {$$}',{topLevel:true})[0]?.node;
  assert.ok(body,'main.jsx hydrate() not found');
  assert.ok(hasCode(body,'hydrateDocuments(s,modules)'),'hydrate() 交给 hydrateDocuments');
  assert.equal(callsTo(body,name=>name.endsWith('lineDefaults')||name.endsWith('headers')).length,0,
    'main.jsx hydrate() 不得自行补页面默认值');
});

test('U2SRC-01 (UI-01): fresh demo data, loaded as the app loads it, submits a new PR, PO and SO with the demo licence',()=>{
  const loaded=hydrateDocuments(migrateState(structuredClone(demoSeed(modules)),{hydrate:true}),modules);
  for(const code of ['PR','PO','SO']){
    const template=Object.values(loaded.docs).find(d=>d.code===code&&d.lines?.length),made=create(loaded,modules,code,maker,'2026-09-30'),id=made.id;
    let s=save(made.s,modules,id,{fields:{...template.fields,业务日期:'2026-09-30',合同版本:''},lines:[{...template.lines[0],id:'L1'}]},maker);
    s=prepareDemoComplianceConsumer(s,modules,id);
    if(['PO','SO'].includes(code)&&s.docs[id].partnerTradeContractVersion===1)s=save(s,modules,id,{partnerTradePreview:previewPartnerTradeScope(s,s.docs[id])},maker);
    s=withCommercialConfigurationPreview(s,modules,id,maker);
    s=command(s,modules,id,'submit',maker);
    assert.equal(s.docs[id].status,'待审核',code+' 从全新演示数据提交失败');
  }
});

test('U2SRC-02 (U2-T02 PO from bagged contract): price policy compares per base unit',()=>{
  const org='企业甲',published=row=>{const next={version:1,status:'有效',effective:'2026-01-01',org,maker:'u5',reviewer:'u2',publisher:'u5',history:[],contractVersion:1,scope:{},attachments:[],sourceKind:'演示资料',sourceConfirmed:false,evidence:'TEST批准依据',...row};next.approvedFingerprint=configurationFingerprint(next);next.publishedFingerprint=next.approvedFingerprint;return next;};
  const route=published({id:'CFG-ROUTE',type:'approval',key:'PRICE-EXCEPTION',name:'价格例外独立审批',content:{steps:['u2','u4'],threshold:0,makerCannotReview:true}});
  const purchase=published({id:'CFG-PRICE-P',type:'pricePolicy',key:'采购',name:'采购价格政策',content:{scenario:'采购',comparisonSources:['报价','合同','价目'],sameCurrency:true,sameTaxBasis:true,costSource:'批准采购基准价',costVersion:'PV1',referencePrice:100,priceUnit:'kg',referenceCost:0,maxDeviationPercent:10,minimumMarginPercent:0,exceptionReasonRequired:true,approvalRoute:'PRICE-EXCEPTION',basis:'采购偏离控制'}});
  const bag=published({id:'CFG-BAG',type:'unit',key:'物料甲:袋',name:'物料甲 25kg/袋',content:{item:'物料甲',unit:'袋',packageSpec:'25kg/袋',base:'kg',factor:25,precision:6}});
  const s={organization:org,accessDate:'2026-09-30',configuration:[route,purchase,bag],docs:{},contracts:[],contractStops:[],published:[],events:[],batches:[],revision:0,sequences:{}};
  const order=lines=>({id:'PO-1',code:'PO',org,date:'2026-09-30',commercialConfigurationContractVersion:1,fields:{币种:'CNY'},lines,events:[]});
  const bagged=previewPricePolicy(s,order([{id:'L1',item:'物料甲',unit:'袋',unitFactor:25,qty:2,price:2500,priceBasis:'不含税'}])).evaluation;
  assert.equal(bagged.selected,100);assert.equal(bagged.deviation,0);assert.equal(bagged.exceptionRequired,false);
  // A line switched back to kg keeps its kg price even while it still carries the bag factor that submit resets.
  const kilogram=previewPricePolicy(s,order([{id:'L1',item:'物料甲',unit:'kg',unitFactor:25,qty:50,price:125,priceBasis:'不含税'}])).evaluation;
  assert.equal(kilogram.selected,125);assert.equal(kilogram.exceptionRequired,true);
});

test('U2SRC-03 (U2-T06 inspection): the named confirmer sees confirm and return on a read-only plan',()=>{
  const {transformSync}=require('esbuild'),React=require('react'),{renderToStaticMarkup}=require('react-dom/server');
  const {code}=transformSync(fs.readFileSync(new URL('../src/InspectionPlanPanel.jsx',import.meta.url),'utf8'),{loader:'jsx',format:'cjs',jsx:'automatic'});
  const panel={exports:{}};new Function('require','module','exports',code)(require,panel,panel.exports);
  const render=props=>renderToStaticMarkup(React.createElement(panel.exports.default,{plan:{stage:'待确认',request:{basis:'TEST',confirmer:'u2',attachments:[],at:'2026-09-30T10:00'}},...props}));
  const confirmer=render({readOnly:true,onConfirm:()=>{},onReject:()=>{}});
  assert.match(confirmer,/确认取样方案/);assert.match(confirmer,/退回方案/);
  const viewer=render({readOnly:true,onPreview:()=>{},onRequest:()=>{},onReopen:()=>{}});
  for(const label of ['确认取样方案','退回方案','刷新标准预览','提交方案确认','重开方案'])assert.doesNotMatch(viewer,new RegExp(label),'只读查看人不应看到 '+label);
});

test('U2SRC-04 (QA-10, U2-T06 sales): a generated shipment defaults to a released batch qualified for the order use',()=>{
  const prerequisites=prepareExistingMaterialCompliance(seed(modules),{item:'生物多糖A',activity:'销售',date:'2026-09-25',use:'食品配料',market:'国内'});
  let s=prerequisites.s;const order='SO-202609-0001';
  s=selectFixtureCompliance(s,order,{documents:[prerequisites.id],use:'食品配料',market:'国内'});
  s=save(s,modules,order,{lines:[{...s.docs[order].lines[0],qty:40}]},maker);
  s=command(s,modules,order,'submit',maker);s=command(s,modules,order,'approve',reviewer);
  const qualified=s.batches.find(b=>b.item==='生物多糖A'&&b.quality==='已放行'&&b.purpose==='食品配料');assert.ok(qualified);
  s.batches.unshift({...structuredClone(qualified),id:'FG-NO-USE',purpose:undefined});
  s=command(s,modules,order,'execute',executor,{requestId:'U2SRC-04',quantities:{L1:40}});
  const shipment=Object.values(s.docs).find(d=>d.code==='SHIP'&&d.source===order);
  assert.equal(shipment.lines[0].batch,qualified.id);
});
