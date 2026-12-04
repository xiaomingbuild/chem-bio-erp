import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {srcTree,hasCode,pageTree} from './helpers/source-ast.mjs';
import {createRequire} from 'node:module';
import {seed,users,save,command,create} from '../src/erp-store.mjs';
import {demoSeed} from '../src/demo-state.mjs';
import {hydrateDocuments} from '../src/state/hydrate-documents.mjs';
import {migrateState} from '../src/state/migration.mjs';
import {prepareDemoComplianceConsumer} from '../src/demo-compliance.mjs';
import {previewPartnerTradeScope} from '../src/domain/partner-trade-scope.mjs';
import {withCommercialConfigurationPreview} from './helpers/commercial-configuration-fixture.mjs';
import {previewPricePolicy,simulatePricePolicy,validatePricePolicy} from '../src/domain/commercial-configuration.mjs';
import {configurationFingerprint} from '../src/domain/configuration-rules.mjs';
import {prepareExistingMaterialCompliance,selectFixtureCompliance} from './helpers/compliance-fixture.mjs';

// WP-FIX U2SRC review round 1: price unit basis on hand-entered lines (U14), the shipment default batch (U05)
// and the read-only sampling plan guard.
const modules=JSON.parse(fs.readFileSync(new URL('../src/modules.json',import.meta.url)));
const [maker,reviewer,executor]=users;
const require=createRequire(import.meta.url);
const unitless={unitFactor:undefined,unitRule:undefined,unitVersion:undefined,unitPrecision:undefined,contractLine:undefined};

function loadedDemo(){return hydrateDocuments(migrateState(structuredClone(demoSeed(modules)),{hydrate:true}),modules);}
// Same steps as the page: create, save the hand-entered line, compliance, partner scope, price preview, then submit.
function handEntered(code,line){
  const loaded=loadedDemo(),template=Object.values(loaded.docs).find(d=>d.code===code&&d.lines?.length),made=create(loaded,modules,code,maker,'2026-09-30'),id=made.id;
  let s=save(made.s,modules,id,{fields:{...template.fields,业务日期:'2026-09-30',合同版本:''},lines:[{...template.lines[0],id:'L1',...unitless,...line}]},maker);
  s=prepareDemoComplianceConsumer(s,modules,id);
  if(s.docs[id].partnerTradeContractVersion===1)s=save(s,modules,id,{partnerTradePreview:previewPartnerTradeScope(s,s.docs[id])},maker);
  return {s,id};
}

test('WP-FIX U2SRC-02 R1 (U14, U2-T02): a hand-entered bag line on a new PO and SO is priced per kg on the page and still submits',()=>{
  for(const code of ['PO','SO']){
    let {s,id}=handEntered(code,{unit:'袋',packageSpec:'25kg/袋',qty:2,price:500});
    assert.equal(s.docs[id].lines[0].unitFactor,undefined,'页面改单位后换算系数为空');
    const page=previewPricePolicy(s,s.docs[id]).evaluation;
    assert.equal(page.selected,20,code+' 页面试算未按 25kg/袋 折算到每 kg');assert.equal(page.deviation,0);assert.equal(page.exceptionRequired,false);
    s=withCommercialConfigurationPreview(s,modules,id,maker);
    s=command(s,modules,id,'submit',maker);
    assert.equal(s.docs[id].status,'待审核',code+' 手工袋装行提交失败');
    assert.equal(s.docs[id].lines[0].unitFactor,25);
    assert.equal(s.docs[id].pricePolicyReference.evaluation.selected,20);
  }
});

test('WP-FIX U2SRC-02 R1 (U14): t and g lines are compared per kg through the configured unit rules',()=>{
  for(const code of ['PO','SO'])for(const line of [{unit:'t',qty:0.05,price:20000},{unit:'g',qty:1000,price:0.02}]){
    let {s,id}=handEntered(code,line);
    const evaluation=previewPricePolicy(s,s.docs[id]).evaluation;
    assert.equal(evaluation.selected,20,`${code} ${line.unit} 行未折算到每 kg`);assert.equal(evaluation.deviation,0);assert.equal(evaluation.exceptionRequired,false);
    s=withCommercialConfigurationPreview(s,modules,id,maker);s=command(s,modules,id,'submit',maker);
    assert.equal(s.docs[id].status,'待审核');assert.equal(s.docs[id].commercialExceptionReason||'','',`${code} ${line.unit} 行不应要求价格例外`);
  }
});

const published=(org,row)=>{const next={version:1,status:'有效',effective:'2026-01-01',org,maker:'u5',reviewer:'u2',publisher:'u5',history:[],contractVersion:1,scope:{},attachments:[],sourceKind:'演示资料',sourceConfirmed:false,evidence:'TEST批准依据',...row};next.approvedFingerprint=configurationFingerprint(next);next.publishedFingerprint=next.approvedFingerprint;return next;};
function policyState(priceUnit,referencePrice=20){
  const org='企业甲',route=published(org,{id:'CFG-ROUTE',type:'approval',key:'PRICE-EXCEPTION',name:'价格例外独立审批',content:{steps:['u2','u4'],threshold:0,makerCannotReview:true}});
  const content={scenario:'采购',comparisonSources:['报价','合同','价目'],sameCurrency:true,sameTaxBasis:true,costSource:'批准采购基准价',costVersion:'PV1',referencePrice,referenceCost:0,maxDeviationPercent:10,minimumMarginPercent:0,exceptionReasonRequired:true,approvalRoute:'PRICE-EXCEPTION',basis:'采购偏离控制'};
  if(priceUnit!==undefined)content.priceUnit=priceUnit;
  const units=[['kg',1],['t',1000],['g',0.001]].map(([unit,factor],i)=>published(org,{id:'CFG-U'+i,type:'unit',key:'*:'+unit,name:unit,content:{item:'*',unit,base:'kg',factor,precision:6}}));
  return {organization:org,accessDate:'2026-09-30',configuration:[route,published(org,{id:'CFG-PRICE-P',type:'pricePolicy',key:'采购',name:'采购价格政策',content}),...units],docs:{},contracts:[],contractStops:[],published:[],events:[],batches:[],revision:0,sequences:{}};
}
const order=(lines)=>({id:'PO-1',code:'PO',org:'企业甲',date:'2026-09-30',status:'草稿',commercialConfigurationContractVersion:1,fields:{币种:'CNY'},lines,events:[]});

test('WP-FIX U2SRC-02 R1 (U14, Q08 待企业确认): a price policy whose price unit is not confirmed blocks the order with a clear message',()=>{
  for(const priceUnit of [undefined,'待企业确认']){
    const s=policyState(priceUnit);
    assert.throws(()=>previewPricePolicy(s,order([{id:'L1',item:'物料甲',unit:'kg',qty:1,price:20,priceBasis:'不含税'}])),/计价单位.*待企业确认/);
    const simulated=simulatePricePolicy(s,s.configuration.find(r=>r.type==='pricePolicy'),{price:20});
    assert.equal(simulated.ok,false);assert.match(simulated.description,/待企业确认/);
  }
  const s=policyState('袋');assert.throws(()=>validatePricePolicy(s,s.configuration.find(r=>r.type==='pricePolicy')),/计价单位/);
});

test('WP-FIX U2SRC-02 R1 (U14): the configured policy price unit sets the comparison basis, not code',()=>{
  const perTonne=policyState('t',20000);
  const kg=previewPricePolicy(perTonne,order([{id:'L1',item:'物料甲',unit:'kg',qty:50,price:20,priceBasis:'不含税'}])).evaluation;
  assert.equal(kg.selected,20000);assert.equal(kg.deviation,0);assert.equal(kg.priceUnit,'t');
  const perKg=previewPricePolicy(policyState('kg'),order([{id:'L1',item:'物料甲',unit:'t',qty:0.05,price:20000,priceBasis:'不含税'}])).evaluation;
  assert.equal(perKg.selected,20);assert.equal(perKg.priceUnit,'kg');
  const missingUnit=order([{id:'L1',item:'物料甲',qty:1,price:20,priceBasis:'不含税'}]);
  assert.throws(()=>previewPricePolicy(policyState('kg'),missingUnit),/计量单位/);
});

test('WP-FIX U2SRC-02 R1 (Q08): the demo price policies declare their price unit as SIM configuration records',()=>{
  const s=seed(modules);
  for(const r of s.configuration.filter(row=>row.type==='pricePolicy')){
    assert.equal(r.content.priceUnit,'kg');assert.equal(r.sourceKind,'演示资料');assert.equal(r.sourceConfirmed,false);assert.match(r.content.basis,/SIM/);
  }
});

test('WP-FIX U2SRC-03 R1 (U2-T06 inspection): a read-only plan never shows preparation buttons even when preparation handlers are passed',()=>{
  const {transformSync}=require('esbuild'),React=require('react'),{renderToStaticMarkup}=require('react-dom/server');
  const {code}=transformSync(fs.readFileSync(new URL('../src/InspectionPlanPanel.jsx',import.meta.url),'utf8'),{loader:'jsx',format:'cjs',jsx:'automatic'});
  const panel={exports:{}};new Function('require','module','exports',code)(require,panel,panel.exports);
  const handler=()=>{},html=renderToStaticMarkup(React.createElement(panel.exports.default,{plan:{stage:'待确认',request:{basis:'TEST',confirmer:'u2',attachments:[],at:'2026-09-30T10:00'}},readOnly:true,onPreview:handler,onRequest:handler,onReopen:handler,onConfirm:handler,onReject:handler}));
  assert.match(html,/确认取样方案/);assert.match(html,/退回方案/);
  for(const label of ['刷新标准预览','提交方案确认','重开方案'])assert.doesNotMatch(html,new RegExp(label),'只读方案不应显示 '+label);
});

// U05: a concession limited to customer A stays limited to A; frozen, expired or otherwise unusable lots stay blocked.
function approvedSalesOrder(){
  const prerequisites=prepareExistingMaterialCompliance(seed(modules),{item:'生物多糖A',activity:'销售',date:'2026-09-25',use:'食品配料',market:'国内'});
  let s=prerequisites.s;const id='SO-202609-0001';
  s=selectFixtureCompliance(s,id,{documents:[prerequisites.id],use:'食品配料',market:'国内'});
  s=save(s,modules,id,{lines:[{...s.docs[id].lines[0],qty:40}]},maker);
  s=command(s,modules,id,'submit',maker);s=command(s,modules,id,'approve',reviewer);
  const qualified=s.batches.find(b=>b.item==='生物多糖A'&&b.quality==='已放行'&&b.purpose==='食品配料');assert.ok(qualified);
  return {s,id,qualified};
}
const shipmentBatch=(s,id)=>{s=command(s,modules,id,'execute',executor,{requestId:'U2SRC-R1',quantities:{L1:40}});return Object.values(s.docs).find(d=>d.code==='SHIP'&&d.source===id).lines[0].batch;};

test('WP-FIX U2SRC-04 R1 (U05, UI-08): the default shipment batch skips another organization and another customer',()=>{
  let {s,id,qualified}=approvedSalesOrder();
  s.batches.unshift({...structuredClone(qualified),id:'FG-OTHER-ORG',org:'其他组织'});
  s.batches.unshift({...structuredClone(qualified),id:'FG-OTHER-CUSTOMER',customer:'其他客户',customerRestriction:{partnerId:'PARTNER:OTHER',partnerNameSnapshot:'其他客户'}});
  assert.equal(shipmentBatch(s,id),qualified.id);
  // When the only qualified lot is fully reserved, the proposal keeps that lot rather than a usable lot of another customer or
  // organization. When no lot qualifies at all, the last fallback ignores organization, use and customer; see wp-fix-u2src-r2.
  ({s,id,qualified}=approvedSalesOrder());
  s.stockReservations=[...(s.stockReservations||[]),{id:'RES-U05-ALL',batch:qualified.id,qty:qualified.qty,active:true}];
  s.batches.unshift({...structuredClone(qualified),id:'FG-OTHER-ORG',org:'其他组织'});
  s.batches.unshift({...structuredClone(qualified),id:'FG-OTHER-CUSTOMER',customer:'其他客户',customerRestriction:{partnerId:'PARTNER:OTHER',partnerNameSnapshot:'其他客户'}});
  assert.equal(shipmentBatch(s,id),qualified.id);
});

test('WP-FIX U2SRC-04 R1 (U05): a concession released only to this customer can be the default; expired, frozen and reserved lots cannot',()=>{
  let {s,id,qualified}=approvedSalesOrder();const customer=s.docs[id].fields['客户'];
  qualified.quality='待检';
  s.batches.unshift({...structuredClone(qualified),id:'FG-CONCESSION',quality:'让步放行',customer,customerRestriction:{partnerId:s.docs[id].partnerId,partnerNameSnapshot:customer}});
  s.batches.unshift({...structuredClone(qualified),id:'FG-RESERVED',quality:'已放行'});
  s.stockReservations=[...(s.stockReservations||[]),{id:'RES-U05',batch:'FG-RESERVED',qty:qualified.qty,active:true}];
  s.batches.unshift({...structuredClone(qualified),id:'FG-FROZEN',quality:'已放行',ranges:undefined,freeze:qualified.qty});
  s.batches.unshift({...structuredClone(qualified),id:'FG-EXPIRED',quality:'已放行',expires:'2026-01-01'});
  assert.equal(shipmentBatch(s,id),'FG-CONCESSION');
});

test('WP-FIX U2SRC-04 R1 (UI-08): the shipment edit page proposes batches through defaultShipmentBatch, not its own rule',()=>{
  // WP-04 R1-pre: the page facts below are checked on the syntax tree (tests/helpers/source-ast.mjs), not the text.
  // WP-04 R2: the page is main.jsx and the files split from it (helpers/source-ast.mjs pageTree/pageSource).
  const source=pageTree();
  assert.ok(!hasCode(source,'$_.item === l.item && b.quality === "已放行"'),'发货单页面仍按“第一个已放行批次”取默认批次');
  assert.ok(hasCode(source,'c === "SHIP" ? { batch: defaultShipmentBatch(...$$), ...$$ } : $_'),
    '发货单页面未调用 defaultShipmentBatch');
});
