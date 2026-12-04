import test from 'node:test';
import assert from 'node:assert/strict';
import {
  captureOutsourcingTerms,capturePricePolicy,hasCommercialConfigurationContract,
  outsourcingContractPatch,pricePolicyApprovalSteps,previewPricePolicy,
  requireOutsourcingTerms,requirePricePolicy,simulateOutsourcingTerms,simulatePricePolicy,
  validateOutsourcingContract,validateOutsourcingTerms,validatePricePolicy
} from '../src/domain/commercial-configuration.mjs';
import {configurationFingerprint} from '../src/domain/configuration-rules.mjs';
import {validateOutsourcingTask} from '../src/domain/outsourcing.mjs';

const org='企业甲';
const published=row=>{const next={version:1,status:'有效',effective:'2026-01-01',org,maker:'u5',reviewer:'u2',publisher:'u5',history:[],contractVersion:1,scope:{},attachments:[],sourceKind:'演示资料',sourceConfirmed:false,evidence:'TEST批准依据',...row};next.approvedFingerprint=configurationFingerprint(next);next.publishedFingerprint=next.approvedFingerprint;return next;};
function state(){
  const route=published({id:'CFG-ROUTE',type:'approval',key:'PRICE-EXCEPTION',name:'价格例外独立审批',content:{steps:['u2','u4'],threshold:0,makerCannotReview:true}});
  const purchase=published({id:'CFG-PRICE-P',type:'pricePolicy',key:'采购',name:'采购价格政策',content:{scenario:'采购',comparisonSources:['报价','合同','价目'],sameCurrency:true,sameTaxBasis:true,costSource:'批准采购基准价',costVersion:'PV1',referencePrice:100,priceUnit:'kg',referenceCost:0,maxDeviationPercent:10,minimumMarginPercent:0,exceptionReasonRequired:true,approvalRoute:'PRICE-EXCEPTION',basis:'采购偏离控制'}});
  const sales=published({id:'CFG-PRICE-S',type:'pricePolicy',key:'销售',name:'销售毛利政策',content:{scenario:'销售',comparisonSources:['报价','合同','价目'],sameCurrency:true,sameTaxBasis:true,costSource:'批准标准成本',costVersion:'CV1',referencePrice:100,priceUnit:'kg',referenceCost:75,maxDeviationPercent:10,minimumMarginPercent:20,exceptionReasonRequired:true,approvalRoute:'PRICE-EXCEPTION',basis:'销售价格与毛利控制'}});
  const terms=published({id:'CFG-OUT',type:'outsourcingTerms',key:'干燥',name:'干燥委外条款',content:{process:'干燥',trustees:['受托方甲'],materialOwnership:'本企业',byproductOwnership:'本企业',residualHandling:'余料退回并对账',feeBasis:'按收回数量',feeUnit:'kg',currency:'CNY',taxBasis:'不含税',qualityBasis:'批准质量标准 V1',basis:'委外批准依据'}});
  return {organization:org,accessDate:'2026-09-30',configuration:[route,purchase,sales,terms],docs:{},contracts:[],contractStops:[],published:[],events:[],batches:[],revision:0,sequences:{}};
}
const priceDocument=(code='PO',price=100)=>({id:code+'-1',code,org,date:'2026-09-30',commercialConfigurationContractVersion:1,fields:{币种:'CNY',基础单价:price},lines:[{id:'L1',item:'物料甲',unit:'kg',price,priceBasis:'不含税'}],events:[]});

test('CFG04 validates policy structure and simulates normal and exception A/B outcomes',()=>{
  const s=state(),rule=s.configuration.find(row=>row.id==='CFG-PRICE-S');
  assert.equal(validatePricePolicy(s,rule),true);
  assert.equal(simulatePricePolicy(s,rule,{price:100}).exceptionRequired,false);
  const exception=simulatePricePolicy(s,rule,{price:80});
  assert.equal(exception.exceptionRequired,true);assert.match(exception.description,/例外审批/);
  const invalid=structuredClone(rule);invalid.content.comparisonSources=[];
  assert.throws(()=>validatePricePolicy(s,invalid),/比较集合/);
});

test('CFG04 preview freezes source, keeps transaction price, and routes exceptions independently',()=>{
  const s=state(),d=priceDocument('PO',125),before=d.lines[0].price;
  d.pricePolicyPreview=previewPricePolicy(s,d);d.commercialExceptionReason='紧急保供且已取得三方报价';
  const reference=capturePricePolicy(s,d);d.snapshot={pricePolicyReference:structuredClone(reference),commercialExceptionReason:d.commercialExceptionReason};
  assert.equal(d.lines[0].price,before,'政策判断不得静默覆盖业务价格');
  assert.deepEqual(pricePolicyApprovalSteps(reference),['u2','u4']);
  assert.deepEqual(requirePricePolicy(s,d),reference);
  const changed=structuredClone(d);changed.lines[0].price=120;
  assert.throws(()=>requirePricePolicy(s,changed),/变化/);
});

test('CFG04 blocks missing baseline, missing sales cost, incomparable quotes and missing exception reason',()=>{
  const s=state(),purchase=s.configuration.find(row=>row.id==='CFG-PRICE-P'),sales=s.configuration.find(row=>row.id==='CFG-PRICE-S');
  const missingBaseline=structuredClone(purchase);delete missingBaseline.content.referencePrice;assert.equal(simulatePricePolicy(s,missingBaseline,{price:100}).ok,false);
  const missingCost=structuredClone(sales);delete missingCost.content.referenceCost;assert.equal(simulatePricePolicy(s,missingCost,{price:100}).ok,false);
  const src={...priceDocument('SRC',100),fields:{币种:'CNY',推荐供方:'供方甲'},lines:[{id:'L1',supplier:'供方甲',price:'不可用',priceBasis:'不含税'}]};
  assert.throws(()=>previewPricePolicy(s,src),/非负数字/);
  const exception=priceDocument('PO',125);exception.pricePolicyPreview=previewPricePolicy(s,exception);
  assert.throws(()=>capturePricePolicy(s,exception),/例外理由/);
  const excluded=structuredClone(purchase);excluded.content.comparisonSources=['报价'];excluded.approvedFingerprint=configurationFingerprint(excluded);excluded.publishedFingerprint=excluded.approvedFingerprint;s.configuration[s.configuration.findIndex(row=>row.id===purchase.id)]=excluded;
  assert.throws(()=>previewPricePolicy(s,priceDocument('PO',100)),/不在政策允许的比较来源集合/);
});

function outsourcingFixture(){
  const s=state(),rule=s.configuration.find(row=>row.id==='CFG-OUT'),patch=outsourcingContractPatch(s,rule,'2026-09-30');
  const contract={id:'CTR-1',code:'CTR',org,date:'2026-09-30',version:3,status:'已完成',fields:{...patch.fields,合同方向:'采购',客商:'受托方甲',币种:'CNY',用途:'委外加工'},outsourcingTerms:patch.outsourcingTerms,snapshot:{outsourcingTerms:structuredClone(patch.outsourcingTerms)}};
  s.docs[contract.id]=contract;s.contracts.push({id:contract.id,key:contract.id,version:1,org,effective:'2026-01-01',expires:'2027-12-31',outsourcingTerms:structuredClone(patch.outsourcingTerms)});
  const out={id:'OUT-1',code:'OUT',org,date:'2026-09-30',commercialConfigurationContractVersion:1,fields:{委外合同:contract.id,委外工序:'干燥',受托方:'受托方甲'},events:[]};s.docs[out.id]=out;
  return {s,rule,contract,out};
}

test('CFG08 published template generates a frozen concrete contract and a usable OUT reference',()=>{
  const {s,rule,contract,out}=outsourcingFixture();
  contract.outsourcingTerms.content={...contract.outsourcingTerms.content,byproductOwnership:'受托方',residualHandling:'余料经双方清点后由受托方处置',qualityBasis:'具体合同批准质量标准 V2'};
  contract.snapshot.outsourcingTerms=structuredClone(contract.outsourcingTerms);s.contracts[0].outsourcingTerms=structuredClone(contract.outsourcingTerms);
  assert.equal(validateOutsourcingTerms(s,rule),true);assert.equal(validateOutsourcingContract(s,contract).content.process,'干燥');
  assert.equal(simulateOutsourcingTerms(s,rule,{trustee:'受托方甲'}).ok,true);
  const reference=captureOutsourcingTerms(s,out);out.snapshot={outsourcingTermsReference:structuredClone(reference)};
  assert.deepEqual(requireOutsourcingTerms(s,out),reference);
  assert.deepEqual([reference.contract,reference.process,reference.trustee],['CTR-1','干燥','受托方甲']);
  assert.equal(reference.terms.byproductOwnership,'受托方');assert.match(reference.terms.qualityBasis,/V2/);
});

test('CFG08 later template version does not rewrite an approved concrete contract',()=>{
  const {s,rule,contract,out}=outsourcingFixture(),frozen=structuredClone(contract.outsourcingTerms);
  const replacement=published({...structuredClone(rule),id:'CFG-OUT-V2',version:2,previous:rule.id,effective:'2026-10-01',content:{...rule.content,feeBasis:'固定金额'}});s.configuration.push(replacement);
  const reference=captureOutsourcingTerms(s,out);
  assert.deepEqual(contract.outsourcingTerms,frozen);assert.equal(reference.terms.feeBasis,'按收回数量');assert.equal(replacement.content.feeBasis,'固定金额');
});

test('CFG08 blocks missing ownership, quality basis, wrong trustee and contract drift',()=>{
  const {s,rule,contract,out}=outsourcingFixture();
  for(const [key,expectedError] of [['materialOwnership',/委外模板须明确材料及副产归属/],['qualityBasis',/委外模板须明确质量验收依据/]]){const invalid=structuredClone(rule);delete invalid.content[key];assert.throws(()=>validateOutsourcingTerms(s,invalid),expectedError);}
  const wrong=structuredClone(out);wrong.fields.受托方='未批准受托方';assert.throws(()=>captureOutsourcingTerms(s,wrong),/受托方/);
  out.outsourcingTermsReference=captureOutsourcingTerms(s,out);out.snapshot={outsourcingTermsReference:structuredClone(out.outsourcingTermsReference)};contract.outsourcingTerms.content.qualityBasis='被改写';
  assert.throws(()=>requireOutsourcingTerms(s,out),/冻结|变化/);
});

test('CFG08 freezes the submitted trustee qualification instead of silently switching to a later admission',()=>{
  const {s,out}=outsourcingFixture();out.fields['工艺依据']='批准工艺 V1';
  s.published.push({source:'SUP-A',code:'SUP',org,status:'有效',fields:{供应商:'受托方甲'},lines:[{name:'委外资格',scope:'委外：干燥',number:'QUAL-A',valid:'2027-12-31'}]});
  out.trusteeSnapshot=validateOutsourcingTask(s,out);out.outsourcingTermsReference=captureOutsourcingTerms(s,out);out.snapshot={trusteeSnapshot:structuredClone(out.trusteeSnapshot),outsourcingTermsReference:structuredClone(out.outsourcingTermsReference)};
  s.published.push({source:'SUP-B',code:'SUP',org,status:'有效',fields:{供应商:'受托方甲'},lines:[{name:'续证资格',scope:'委外：干燥',number:'QUAL-B',valid:'2028-12-31'}]});
  assert.equal(validateOutsourcingTask(s,out).qualification,'QUAL-A');assert.deepEqual(requireOutsourcingTerms(s,out),out.outsourcingTermsReference);
  s.published=s.published.filter(row=>row.source!=='SUP-A');assert.throws(()=>requireOutsourcingTerms(s,out),/重新送审|资格/);
});

test('commercial strict marker survives property deletion through its immutable event',()=>{
  assert.equal(hasCommercialConfigurationContract({commercialConfigurationContractVersion:1}),true);
  assert.equal(hasCommercialConfigurationContract({events:[{commercialConfigurationContractVersion:1}]}),true);
  assert.equal(hasCommercialConfigurationContract({events:[]}),false);
});
