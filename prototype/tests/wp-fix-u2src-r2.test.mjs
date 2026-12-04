import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {srcTree,hasCode,findCode,nodesOf,domainPanelsTree} from './helpers/source-ast.mjs';
import {seed,users,save,command} from '../src/erp-store.mjs';
import {demoSeed} from '../src/demo-state.mjs';
import {hydrateDocuments} from '../src/state/hydrate-documents.mjs';
import {migrateState} from '../src/state/migration.mjs';
import {lineDefaults} from '../src/domain/document-model.mjs';
import {inventoryStatus} from '../src/domain/inventory.mjs';
import {previewPricePolicy,pricePolicyUnitPending} from '../src/domain/commercial-configuration.mjs';
import {configurationFingerprint} from '../src/domain/configuration-rules.mjs';
import {complianceFixture,prepareExistingMaterialCompliance,selectFixtureCompliance} from './helpers/compliance-fixture.mjs';

// WP-FIX U2SRC review round 2: coverage for submitted documents on load (STATE-01), the unit an SRC comparison is
// stated in (U14), the frozen unit factor of a submitted line, the configuration field for the policy price unit (§7,
// Q08) and the shipment default batch (U05).
const modules=JSON.parse(fs.readFileSync(new URL('../src/modules.json',import.meta.url)));
const [maker,reviewer,executor]=users;

test('WP-FIX U2SRC-01 R2 (STATE-01, U2-T01 licence): a submitted licence whose check lines lack a page default loads unchanged and can still be approved',()=>{
  // Same preparation as the compliance fixture licence, stopped after submit (status 待审核).
  let {s,id}=complianceFixture({stopAfterSubmit:true});
  assert.equal(s.docs[id].status,'待审核');
  const kind=modules.find(m=>m.code==='CMP').kind,missing=Object.keys(lineDefaults(kind,0)).filter(k=>!Object.hasOwn(s.docs[id].lines[0],k));
  assert.ok(missing.length>0,'夹具的检查行须缺少至少一个页面默认键（例如 days）');
  const loaded=hydrateDocuments(structuredClone(s),modules);
  assert.deepEqual(loaded.docs[id].fields,s.docs[id].fields,'待审核证照表头被加载过程改写');
  assert.deepEqual(loaded.docs[id].lines,s.docs[id].lines,'待审核证照检查行被加载过程改写');
  const approved=command(loaded,modules,id,'approve',reviewer);
  assert.equal(approved.docs[id].status,'已批准');
  assert.deepEqual(approved.docs[id].lines,approved.docs[id].licenseContentSnapshot.checkLines,'批准正文须与送审检查义务一致');
});

const published=(org,row)=>{const next={version:1,status:'有效',effective:'2026-01-01',org,maker:'u5',reviewer:'u2',publisher:'u5',history:[],contractVersion:1,scope:{},attachments:[],sourceKind:'演示资料',sourceConfirmed:false,evidence:'TEST批准依据',...row};next.approvedFingerprint=configurationFingerprint(next);next.publishedFingerprint=next.approvedFingerprint;return next;};

test('WP-FIX U2SRC-02 R2 (U14): an SRC comparison is labelled with the unit its quotes are stated in, not the policy price unit',()=>{
  const s=hydrateDocuments(migrateState(structuredClone(demoSeed(modules)),{hydrate:true}),modules);
  const src=Object.values(s.docs).find(d=>d.code==='SRC'&&d.lines?.length);assert.ok(src);
  const perKg=previewPricePolicy(s,src).evaluation;
  assert.equal(perKg.priceUnit,'kg');
  const perTonne=previewPricePolicy(s,{...src,lines:src.lines.map(line=>({...line,unit:'t',price:Number(line.price)*1000}))}).evaluation;
  assert.equal(perTonne.selected,perTonne.reference);
  assert.equal(perTonne.priceUnit,'t','询价按请购明细单位比较，比较价不得标成政策计价单位 kg');
  assert.equal(s.configuration.find(r=>r.type==='pricePolicy'&&r.content.scenario==='采购').content.priceUnit,'kg');
});

test('WP-FIX U2SRC-02 R2 (U14): a submitted line keeps the unit factor frozen at submit even after the unit rule changes',()=>{
  const org='企业甲';
  const route=published(org,{id:'CFG-ROUTE',type:'approval',key:'PRICE-EXCEPTION',name:'价格例外独立审批',content:{steps:['u2','u4'],threshold:0,makerCannotReview:true}});
  const policy=published(org,{id:'CFG-PRICE-P',type:'pricePolicy',key:'采购',name:'采购价格政策',content:{scenario:'采购',comparisonSources:['报价','合同','价目'],sameCurrency:true,sameTaxBasis:true,costSource:'批准采购基准价',costVersion:'PV1',referencePrice:20,priceUnit:'kg',referenceCost:0,maxDeviationPercent:10,minimumMarginPercent:0,exceptionReasonRequired:true,approvalRoute:'PRICE-EXCEPTION',basis:'采购偏离控制'}});
  // The bag rule now in force says 20 kg per bag; the line was submitted under the earlier 25 kg version.
  const bag=published(org,{id:'CFG-BAG-V2',version:2,type:'unit',key:'物料甲:袋',name:'物料甲 20kg/袋',content:{item:'物料甲',unit:'袋',base:'kg',factor:20,precision:6}});
  const s={organization:org,accessDate:'2026-09-30',configuration:[route,policy,bag],docs:{},contracts:[],contractStops:[],published:[],events:[],batches:[],revision:0,sequences:{}};
  const line={id:'L1',item:'物料甲',unit:'袋',unitFactor:25,unitRule:'CFG-BAG-V1',unitVersion:1,qty:2,price:500,priceBasis:'不含税'};
  const order=status=>({id:'PO-1',code:'PO',org,date:'2026-09-30',status,commercialConfigurationContractVersion:1,fields:{币种:'CNY'},lines:[structuredClone(line)],events:[]});
  for(const status of ['待审核','已批准']){
    const evaluation=previewPricePolicy(s,order(status)).evaluation;
    assert.equal(evaluation.selected,20,status+' 行须按送审冻结的 25kg/袋 折算，不得按现行 20kg/袋 重算');
    assert.equal(evaluation.deviation,0);
  }
  // A draft is still being edited, so it follows the rule now in force.
  assert.equal(previewPricePolicy(s,order('草稿')).evaluation.selected,25);
});

test('WP-FIX U2SRC-02 R2 (§7, Q08): the price policy form lets the operator set every policy parameter, including the price unit or 待企业确认',()=>{
  // WP-04 R1-pre: the field list is read from the syntax tree (tests/helpers/source-ast.mjs): the property
  // pricePolicy:[…] and its field rows ['key','label',…] (a word key and a label), instead of the text line.
  // WP-04 R3: DomainPanels.jsx and the files split from it (helpers/source-ast.mjs domainPanelsTree).
  const definition=findCode(domainPanelsTree(),'({...$$,pricePolicy:[...$$],...$$})')
    .map(hit=>hit.node.properties.find(p=>!p.computed&&p.key.name==='pricePolicy').value)[0];
  assert.ok(definition,'DomainPanels.jsx 缺少价格政策字段定义');
  const word=node=>node?.type==='Literal'&&typeof node.value==='string';
  const rows=definition.elements.filter(e=>e?.type==='ArrayExpression'
    &&word(e.elements[0])&&/^\w+$/.test(e.elements[0].value)
    &&word(e.elements[1])&&e.elements[1].value&&!e.elements[1].value.includes("'"));
  const fields=rows.map(e=>e.elements[0].value);
  for(const r of seed(modules).configuration.filter(x=>x.type==='pricePolicy'))
    for(const key of Object.keys(r.content))assert.ok(fields.includes(key),`价格政策配置页缺少参数 ${key}，操作员无法维护`);
  const at=key=>rows.findIndex(e=>e.elements[0].value===key),start=at('priceUnit'),end=at('referenceCost');
  assert.ok(start>=0&&end>start,'价格政策配置页缺少基准价计价单位字段');
  const priceUnit=rows.slice(start,end),[first]=priceUnit;
  const [,label,type]=first.elements;
  assert.ok(/^[^']*计价单位[^']*$/.test(label.value)&&word(type)&&type.value==='select',
    '基准价计价单位须为下拉选择');
  assert.ok(priceUnit.some(e=>hasCode(e,"r.type==='unit'")),'计价单位选项须来自已配置的计量规则');
  const names=e=>[...nodesOf(e)].map(({node})=>node.type==='Identifier'&&node.name);
  assert.ok(priceUnit.some(e=>names(e).includes('pricePolicyUnitPending')),
    '计价单位选项须包含“待企业确认”');
  assert.equal(pricePolicyUnitPending,'待企业确认');
});

function approvedSalesOrder(){
  const prerequisites=prepareExistingMaterialCompliance(seed(modules),{item:'生物多糖A',activity:'销售',date:'2026-09-25',use:'食品配料',market:'国内'});
  let s=prerequisites.s;const id='SO-202609-0001';
  s=selectFixtureCompliance(s,id,{documents:[prerequisites.id],use:'食品配料',market:'国内'});
  s=save(s,modules,id,{lines:[{...s.docs[id].lines[0],qty:40}]},maker);
  s=command(s,modules,id,'submit',maker);s=command(s,modules,id,'approve',reviewer);
  const qualified=s.batches.find(b=>b.item==='生物多糖A'&&b.quality==='已放行'&&b.purpose==='食品配料');assert.ok(qualified);
  return {s,id,qualified};
}
const generateShipment=(s,id)=>{s=command(s,modules,id,'execute',executor,{requestId:'U2SRC-R2',quantities:{L1:40}});return {s,shipment:Object.values(s.docs).find(d=>d.code==='SHIP'&&d.source===id)};};

test('WP-FIX U2SRC-04 R2 (U05): a qualified lot that holds enough for the shipment is preferred over a smaller qualified lot listed first',()=>{
  const {s,id,qualified}=approvedSalesOrder();
  assert.ok(qualified.qty>=40);
  s.batches.unshift({...structuredClone(qualified),id:'FG-SMALL',qty:5,ranges:undefined});
  const customer={name:s.docs[id].fields['客户'],partnerId:s.docs[id].partnerId};
  assert.equal(inventoryStatus(s,s.batches[0],customer,'2026-09-30').available,5,'夹具：小批次可用 5 kg');
  assert.equal(generateShipment(s,id).shipment.lines[0].batch,qualified.id,'40 kg 发货不得默认取只有 5 kg 的批次');
});

test('WP-FIX U2SRC-04 R2 (U05): when no lot qualifies, the fallback proposal is not usable and the later checks name the reason',()=>{
  // Another customer's concession: the shipment proposes it, and the execution usability check refuses it for this customer.
  let {s,id,qualified}=approvedSalesOrder();
  s.batches.unshift({...structuredClone(qualified),id:'FG-OTHER-CUSTOMER',customer:'其他客户',customerRestriction:{partnerId:'PARTNER:OTHER',partnerNameSnapshot:'其他客户'}});
  qualified.quality='待检';
  let made=generateShipment(s,id);
  const proposed=made.s.batches.find(b=>b.id===made.shipment.lines[0].batch),customer={name:made.s.docs[id].fields['客户'],partnerId:made.s.docs[id].partnerId};
  assert.equal(proposed.id,'FG-OTHER-CUSTOMER');
  const status=inventoryStatus(made.s,proposed,customer,made.shipment.date);
  assert.equal(status.available,0,'限定其他客户的批次对本客户不可用');assert.ok(status.reasons.length>0,'不可用须给出原因');
  // Another organization's lot: submission of the shipment refuses it.
  ({s,id,qualified}=approvedSalesOrder());
  s.batches.unshift({...structuredClone(qualified),id:'FG-OTHER-ORG',org:'其他组织'});
  qualified.purpose='饲料';
  made=generateShipment(s,id);
  assert.equal(made.shipment.lines[0].batch,'FG-OTHER-ORG');
  assert.throws(()=>command(made.s,modules,made.shipment.id,'submit',maker),/不在授权组织或仓库范围/);
});
