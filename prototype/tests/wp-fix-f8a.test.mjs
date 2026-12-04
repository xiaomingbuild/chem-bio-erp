import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {srcTree,hasCode,pageTree} from './helpers/source-ast.mjs';
import {create,save,command,users,seed} from '../src/erp-store.mjs';
import {demoSeed} from '../src/demo-state.mjs';
import {configurationTypes,validateConfiguration} from '../src/domain/configuration.mjs';
import {quantityFactor} from '../src/domain/configuration-rules.mjs';
import {previewMaterialCode,effectiveMaterialChoices,captureMaterialReferences} from '../src/domain/material-coding.mjs';
import {previewRegulatoryClassification} from '../src/domain/compliance-configuration.mjs';
import {previewPricePolicy} from '../src/domain/commercial-configuration.mjs';
import {validateActiveMasters} from '../src/domain/master-references.mjs';
import {configSections} from '../src/navigation.mjs';
import {productionRoutes} from '../src/domain/production.mjs';
import {defaultValues} from '../src/domain/document-model.mjs';
import {withPublishedMaterial} from './material-fixtures.mjs';

// WP-FIX F8a（§7 / §7.1 可配置机制：主数据与单位）：MD-01、MD-02、MD-03、MD-04。
// 企业口径（单位体系、产品身份、产品族、路线模板、必填字段）全部是配置记录；新演示数据只带 SIM 记录，
// 未配置或“待企业确认”时正式路径拦截并提示（Q01、Q03、Q08）。与 §14.4 场景对应的用例在名称中注明原始编号（U13、U14）。
// 新模块在用例内动态导入，基线上逐项失败。
const modules=JSON.parse(fs.readFileSync(new URL('../src/modules.json',import.meta.url)));
const [maker,reviewer,executor]=users;
const masterConfig=()=>import('../src/domain/master-data-configuration.mjs');
const org=s=>s.organization;
const setup=()=>withPublishedMaterial(demoSeed(modules),modules,'F8A前置物料');
const codingRule=s=>s.configuration.find(r=>r.type==='materialCoding'&&r.org===s.organization&&r.status==='有效');
// One material master through the real create/save/submit/approve/execute chain; `stop` ends after that action.
function material(s,fields,{stop}={}){
  const base=s.docs['MD-202609-0001'],made=create(s,modules,'MD',maker);s=made.s;
  s=save(s,modules,made.id,{fields:{...base.fields,编码规则:codingRule(s).id,物料编码:'',业务日期:'2026-09-25',生效日期:'2026-09-25',监管类别:'TEST-NEW-MATERIAL',监管活动:['采购','销售','出口'],监管分类依据:'TEST F8a 物料分类',监管生效日期:'2026-09-25',...fields},lines:structuredClone(base.lines)},maker);
  s=save(s,modules,made.id,{codingPreview:previewMaterialCode(s,s.docs[made.id]),regulatoryClassificationPreview:previewRegulatoryClassification(s,s.docs[made.id])},maker);
  for(const [action,user] of [['submit',maker],['approve',reviewer],['execute',executor]]){s=command(s,modules,made.id,action,user);if(stop===action)break;}
  return {s,id:made.id};
}
const unitSystem=s=>s.configuration.find(r=>r.type==='unitSystem'&&r.key==='default'&&r.org===s.organization);
const addUnit=(s,item,unit,base,factor,extra={})=>{s.configuration.push({id:'CFG-F8A-'+item+'-'+unit,type:'unit',key:`${item}:${unit}`,name:`${item} ${unit} → ${base}`,content:{item,unit,base,factor,precision:6,...extra},version:1,status:'有效',effective:'2026-01-01',org:s.organization,maker:'u5',reviewer:'u2',publisher:'u5',evidence:'TEST F8a 换算',history:[]});return s;};

// ---------------- MD-01 单位体系（Q08） ----------------
test('WP-FIX MD-01 (U14) 计量单位体系是配置记录：新演示数据带 SIM 记录，配置页可维护',async()=>{
  const s=seed(modules),rule=unitSystem(s);
  assert.ok(configurationTypes.some(t=>t.key==='unitSystem'),'配置类型 unitSystem');
  assert.ok(configSections.inventory.types.includes('unitSystem'),'库存基础设置列出计量单位体系');
  assert.ok(rule,'新演示数据带计量单位体系记录');assert.match(rule.name+rule.evidence,/SIM/);assert.match(rule.content.basis,/Q08/);
  assert.equal(rule.content.massBase,'kg');assert.equal(rule.content.volumeBase,'L');
  assert.ok(rule.content.quantityBases.includes('干基')&&rule.content.concentrationTypes.length>0);
  const {validateUnitSystem}=await masterConfig();
  assert.throws(()=>validateUnitSystem({...rule,content:{...rule.content,massBase:'t',massUnits:['kg','g']}}),/基本单位/);
  assert.throws(()=>validateUnitSystem({...rule,content:{...rule.content,pricingUnits:['箱']}}),/计价单位/);
  assert.throws(()=>validateUnitSystem({...rule,content:{...rule.content,concentrationBases:['干基'],concentrationTypes:[]}}),/浓度/);
});
test('WP-FIX MD-01 (U14) 未配置或待企业确认的计量单位体系拦截物料档案提交',()=>{
  let s=setup();const removed=structuredClone(s);removed.configuration=removed.configuration.filter(r=>r.type!=='unitSystem');
  assert.throws(()=>material(removed,{产品:'F8A未配置单位物料'}),/计量单位体系.*待企业确认.*Q08/);
  const pending=structuredClone(s);unitSystem(pending).status='待企业确认';
  assert.throws(()=>material(pending,{产品:'F8A待确认单位物料'}),/计量单位体系待企业确认（Q08/);
  assert.ok(material(s,{产品:'F8A已配置单位物料'}).s.published.some(p=>p.fields['产品']==='F8A已配置单位物料'));
});
test('WP-FIX MD-01 (U14) 体积基本单位：L 物料可发布并按物料规则换算 mL；通用 t→kg 规则不能用于 L 物料（错单位拦截）',()=>{
  let s=setup();s=addUnit(s,'F8A发酵液','mL','L',0.001);
  s=material(s,{产品:'F8A发酵液',基本单位:'L',分类覆盖依据:'TEST 液体物料按体积计量'}).s;
  const published=s.published.find(p=>p.fields['产品']==='F8A发酵液');assert.equal(published.fields['基本单位'],'L');
  assert.equal(quantityFactor(s,'F8A发酵液','mL','2026-09-30',org(s)).factor,0.001);
  assert.equal(quantityFactor(s,'F8A发酵液','L','2026-09-30',org(s)).factor,1);
  assert.throws(()=>quantityFactor(s,'F8A发酵液','t','2026-09-30',org(s)),/基本单位为 L/);
  assert.equal(quantityFactor(s,'葡萄糖','t','2026-09-30',org(s)).factor,1000,'kg 物料的 t 换算不变');
  assert.throws(()=>material(s,{产品:'F8A错基本单位',基本单位:'g'}),/基本单位固定为计量单位体系声明的基本单位/);
});
test('WP-FIX MD-01 换算规则：换算目标须为体系基本单位；跨质量与体积须按物料维护并写明换算依据',()=>{
  const s=setup(),row=(content)=>({id:'CFG-X',type:'unit',key:`${content.item}:${content.unit}`,name:'TEST',content:{precision:6,...content},version:1,status:'草稿',effective:'2026-10-01',org:s.organization,history:[]});
  assert.throws(()=>validateConfiguration(s,row({item:'*',unit:'g',base:'t',factor:0.000001})),/基本单位/);
  assert.doesNotThrow(()=>validateConfiguration(s,row({item:'*',unit:'mL',base:'L',factor:0.001})));
  assert.throws(()=>validateConfiguration(s,row({item:'*',unit:'L',base:'kg',factor:1.2})),/跨质量与体积/);
  assert.throws(()=>validateConfiguration(s,row({item:'F8A糖浆',unit:'L',base:'kg',factor:1.3})),/换算依据/);
  assert.doesNotThrow(()=>validateConfiguration(s,row({item:'F8A糖浆',unit:'L',base:'kg',factor:1.3,conversionBasis:'TEST 密度 1.3 kg/L（20℃）'})));
});
test('WP-FIX MD-01 物料档案的包装单位、计价单位须有到基本单位的换算；干基计量须填写浓度类型',()=>{
  let s=setup();
  assert.throws(()=>material(s,{产品:'F8A计价物料',计价单位:'箱'}),/计价单位/);
  assert.throws(()=>material(s,{产品:'F8A包装物料',包装单位:'袋'}),/包装单位 袋 没有换算到基本单位 kg/);
  assert.throws(()=>material(s,{产品:'F8A干基物料',计量基准:'干基'}),/浓度类型/);
  assert.throws(()=>material(s,{产品:'F8A基准物料',计量基准:'折百'}),/计量基准/);
  s=material(s,{产品:'F8A粗蛋白',计价单位:'t',计量基准:'干基',浓度类型:'干物质含量'}).s;
  const p=s.published.find(r=>r.fields['产品']==='F8A粗蛋白');assert.equal(p.fields['计价单位'],'t');assert.equal(p.fields['计量基准'],'干基');assert.equal(p.fields['浓度类型'],'干物质含量');
  assert.equal(material(s,{产品:'生物多糖A',用途:'食品配料',规格版本:'F8A-25KG',包装单位:'袋'},{stop:'submit'}).s.docs['MD-202609-0001'].code,'MD','生物多糖A有 25kg/袋 换算，包装单位可用');
});
test('WP-FIX MD-01 / U2SRC-02 (U14) 价目单基础单价声明计价单位：每 t 价目按政策计价单位 kg 折算比较；未填写计价单位不能比较',()=>{
  const s=seed(modules),price=fields=>({id:'PRC-F8A',code:'PRC',org:s.organization,date:'2026-09-30',status:'草稿',fields:{产品:'生物多糖A',币种:'CNY',价税口径:'不含税',...fields},lines:[]});
  assert.ok(modules.find(m=>m.code==='PRC').fields.includes('计价单位'),'价目单有计价单位字段');
  const perTon=previewPricePolicy(s,price({基础单价:20000,计价单位:'t'})).evaluation;
  assert.equal(perTon.selected,20);assert.equal(perTon.deviation,0);assert.equal(perTon.priceUnit,'kg');
  assert.equal(previewPricePolicy(s,price({基础单价:20,计价单位:'kg'})).evaluation.selected,20);
  assert.throws(()=>previewPricePolicy(s,price({基础单价:20})),/价目单须填写基础单价的计价单位/);
  assert.throws(()=>previewPricePolicy(s,price({基础单价:500,计价单位:'袋'})),/袋/);
});

// ---------------- MD-02 物料身份＝规范身份＋用途／市场＋规格版本（Q01） ----------------
test('WP-FIX MD-02 同一产品可按不同用途、目标市场或规格版本建立多个物料身份；相同组合仍须走修订',()=>{
  let s=setup();
  assert.ok(modules.find(m=>m.code==='MD').fields.includes('规格版本'));
  s=material(s,{产品:'F8A多市场胶',用途:'食品配料',目标市场:'国内',规格版本:'GB-V1'}).s;
  s=material(s,{产品:'F8A多市场胶',用途:'食品配料',目标市场:'国内',规格版本:'FCC-V1'}).s;
  const rows=effectiveMaterialChoices(s,{org:org(s),date:'2026-09-30'}).filter(r=>r.name==='F8A多市场胶');
  assert.equal(rows.length,2);assert.notEqual(rows[0].id,rows[1].id);assert.notEqual(rows[0].code,rows[1].code);
  assert.throws(()=>material(s,{产品:'F8A多市场胶',用途:'食品配料',目标市场:'国内',规格版本:'GB-V1'}),/相同用途、目标市场和规格版本.*修订/);
});
test('WP-FIX MD-02 业务明细按选定物料身份或表头用途与市场取物料来源；无法区分时拦截；停用一个身份不影响另一身份',()=>{
  let s=setup();
  s=material(s,{产品:'F8A双用途胶',用途:'食品配料',规格版本:'V1'}).s;
  const all=()=>effectiveMaterialChoices(s,{org:org(s),date:'2026-09-30'}).filter(r=>r.name==='F8A双用途胶');
  const food=all()[0];
  // a second identity of the same product for another market
  const cls=s.configuration.find(r=>r.type==='materialClass'&&r.key==='FOOD');cls.content={...cls.content,markets:[...new Set([...(cls.content.markets||[cls.content.market]),'欧盟'])]};
  s=material(s,{产品:'F8A双用途胶',用途:'食品配料',目标市场:'欧盟',规格版本:'V1',分类覆盖依据:'TEST 欧盟市场规格'}).s;
  assert.equal(all().length,2);
  const pr=(fields,line={})=>({id:'PR-F8A',code:'PR',org:org(s),date:'2026-09-30',status:'草稿',masterReferenceContractVersion:1,fields,lines:[{id:'L1',item:'F8A双用途胶',...line}]});
  assert.throws(()=>captureMaterialReferences(s,pr({用途:'食品配料'})),/存在多个不同物料身份.*选择物料身份/);
  assert.equal(captureMaterialReferences(s,pr({用途:'食品配料',目标市场:'欧盟'}))[0].fields['目标市场'],'欧盟');
  assert.equal(captureMaterialReferences(s,pr({},{materialIdentity:food.id}))[0].id,food.id);
  // deactivate the domestic identity: the EU identity stays usable
  const published=s.published.find(p=>p.source===food.source);published.status='停用';published.deactivatedOn='2026-09-26';published.deactivationReason='TEST 停用国内规格';
  assert.equal(all().length,1);assert.equal(all()[0].fields['目标市场'],'欧盟');
  const d=pr({用途:'食品配料'});captureMaterialReferences(s,d);assert.doesNotThrow(()=>validateActiveMasters(s,d));
  const old=pr({},{materialIdentity:food.id});old.materialReferences=[{line:'L1',item:'F8A双用途胶',id:food.id,source:food.source}];
  assert.throws(()=>validateActiveMasters(s,old),/已于 2026-09-26 停用/);
});

// ---------------- MD-03 不默认归入 FOOD（Q01/Q02） ----------------
test('WP-FIX MD-03 新建物料档案不默认存货分类、用途、质量模板与基本单位（不归入 FOOD 食品配料），未选择分类不能提交',()=>{
  assert.notEqual(defaultValues['存货分类'],'FOOD','代码不再默认 FOOD');
  let s=setup();const made=create(s,modules,'MD',maker),d=made.s.docs[made.id];
  for(const k of ['存货分类','用途','目标市场','质量模板','基本单位'])assert.equal(d.fields[k],'',k+' 不预置');
  assert.throws(()=>material(s,{产品:'F8A未分类物料',存货分类:'',用途:'',目标市场:'',质量模板:''}),/存货分类/);
  // the demo materials name their SIM class explicitly
  assert.equal(seed(modules).docs['MD-202609-0001'].fields['存货分类'],'FOOD');
});

// ---------------- MD-04 产品族、档案字段、待确认产品名、路线模板、会签（Q01–Q03） ----------------
test('WP-FIX MD-04 产品族是主数据配置记录：物料引用须为已发布产品族且产品在清单内；待企业确认的产品族被拦截',async()=>{
  let s=setup();
  assert.ok(configurationTypes.some(t=>t.key==='productFamily'));assert.ok(Object.values(configSections).some(x=>x.types.includes('productFamily')));
  const families=s.configuration.filter(r=>r.type==='productFamily');
  const gum=families.find(r=>r.key==='水溶胶');assert.equal(gum.status,'有效');assert.match(gum.evidence,/SIM/);assert.ok(gum.content.products.includes('生物多糖A')&&gum.content.products.includes('生物多糖B'));
  assert.ok(families.some(r=>r.status==='待企业确认'),'其余产品族待企业确认（Q01/Q03）');
  const {validateProductFamily}=await masterConfig();assert.throws(()=>validateProductFamily({...gum,content:{...gum.content,products:['生物多糖A','生物多糖A']}}),/重复/);
  gum.content.products=[...gum.content.products,'F8A族内胶'];
  s=material(s,{产品:'F8A族内胶',产品族:'水溶胶'}).s;assert.equal(s.published.find(p=>p.fields['产品']==='F8A族内胶').fields['产品族'],'水溶胶');
  assert.throws(()=>material(s,{产品:'F8A族外物料',产品族:'水溶胶'}),/不在产品族「水溶胶」/);
  assert.throws(()=>material(s,{产品:'F8A未知族物料',产品族:'未发布族'}),/产品族「未发布族」未发布/);
  const pending=families.find(r=>r.status==='待企业确认');
  assert.throws(()=>material(s,{产品:'F8A待定族物料',产品族:pending.key}),/待企业确认（Q01/);
});
test('WP-FIX MD-04 Q01 待确认的原图产品名不能直接建立正式物料档案',()=>{
  const s=setup();
  for(const name of ['温轮胶','露寡糖','乙酰基多肽'])assert.throws(()=>material(s,{产品:name}),new RegExp(`产品名「${name}」.*待企业确认.*Q01`));
});
test('WP-FIX MD-04 物料档案字段：英文名、品型、适用标准、商品编码、保质期、复验期、储存条件；分类要求的字段须填写',()=>{
  let s=setup();const fields=modules.find(m=>m.code==='MD').fields;
  for(const k of ['英文名','品型','产品族','适用标准','商品编码','保质期（天）','复验期（天）','储存条件','包装单位','计价单位','计量基准','浓度类型','规格版本'])assert.ok(fields.includes(k),k);
  assert.throws(()=>material(s,{产品:'F8A效期物料',['保质期（天）']:'七百'}),/保质期/);
  assert.throws(()=>material(s,{产品:'F8A复验物料',['保质期（天）']:'365',['复验期（天）']:'400'}),/复验期不能长于保质期/);
  const cls=s.configuration.find(r=>r.type==='materialClass'&&r.key==='FOOD');cls.content={...cls.content,requiredFields:['英文名','适用标准','储存条件']};
  assert.throws(()=>material(s,{产品:'F8A必填物料'}),/存货分类 FOOD 要求填写：英文名、适用标准、储存条件/);
  s=material(s,{产品:'F8A完整物料',英文名:'F8A Gum',品型:'细粉',适用标准:'TEST-STD-1',商品编码:'3913900000',['保质期（天）']:'730',['复验期（天）']:'365',储存条件:'阴凉干燥'}).s;
  const p=s.published.find(r=>r.fields['产品']==='F8A完整物料');assert.equal(p.fields['英文名'],'F8A Gum');assert.equal(p.fields['复验期（天）'],'365');
  assert.throws(()=>validateConfiguration(s,{...cls,id:'CFG-X',status:'草稿',content:{...cls.content,requiredFields:['不存在字段']}}),/必填字段/);
});
test('WP-FIX MD-04 (U13) R2 生物质加工、R5 农业产品加工路线模板可供路线配置选择，不要求菌种',()=>{
  const r2=productionRoutes.find(r=>r.code==='R2'),r5=productionRoutes.find(r=>r.code==='R5');
  assert.ok(r2&&r5,'R2、R5 模板');assert.equal(r2.needsSeed,false);assert.equal(r5.needsSeed,false);
  assert.ok(r2.steps.length&&r5.steps.length);
  assert.deepEqual(productionRoutes.filter(r=>r.code).map(r=>r.code).sort(),['R1','R2','R3','R4','R5']);
  const s=seed(modules),row={id:'CFG-R5',type:'productionRoute',key:'F8A-R5',name:'TEST R5',content:{template:r5.key,steps:r5.steps,needsSeed:false,needsEquipment:r5.needsEquipment,products:[],strains:[],resources:[]},contractVersion:1,version:1,status:'草稿',effective:'2026-10-01',org:s.organization,history:[]};
  assert.doesNotThrow(()=>{try{validateConfiguration(s,row);}catch(error){if(/模板/.test(error.message))throw error;}});
});
test('WP-FIX MD-04 物料档案多专业会签：配置 MD 审批路由两步后须两人依次批准（具名岗位待企业确认 Q13；修复前已有机制，补测）',()=>{
  let s=setup();s.configuration.push({id:'CFG-F8A-MD-APPROVAL',type:'approval',key:'MD',name:'物料档案会签（TEST）',content:{reviewer:'u2',threshold:0,makerCannotReview:true,steps:['u2','u4']},version:1,status:'有效',effective:'2026-01-01',org:s.organization,maker:'u5',reviewer:'u2',publisher:'u5',evidence:'TEST 会签',history:[]});
  const first=material(s,{产品:'F8A会签物料'},{stop:'approve'});
  assert.notEqual(first.s.docs[first.id].status,'已完成');assert.notEqual(first.s.docs[first.id].approval,'已批准','一人批准后未生效');
  const second=command(first.s,modules,first.id,'approve',users[3]);assert.equal(second.docs[first.id].approval,'已批准');
});
test('WP-FIX MD-01 / MD-04 页面选项来自已发布配置：基本单位、计价单位、计量基准、浓度类型与产品族；未发布体系时无选项',async()=>{
  const {masterDataFieldChoices}=await masterConfig(),s=seed(modules),at={org:s.organization,date:'2026-09-30'};
  assert.deepEqual(masterDataFieldChoices(s,at,'基本单位').map(r=>r.value),['kg','L']);
  assert.ok(masterDataFieldChoices(s,at,'计价单位').some(r=>r.value==='t'));
  assert.ok(masterDataFieldChoices(s,at,'计量基准').some(r=>r.value==='干基'));
  assert.ok(masterDataFieldChoices(s,at,'浓度类型').length>0);
  assert.deepEqual(masterDataFieldChoices(s,at,'产品族').map(r=>r.value),['水溶胶'],'只列已发布产品族，待企业确认的不列');
  const bare={...s,configuration:s.configuration.filter(r=>r.type!=='unitSystem')};
  assert.deepEqual(masterDataFieldChoices(bare,at,'基本单位'),[]);
  // WP-04 R1-pre: the page facts below are checked on the syntax tree (tests/helpers/source-ast.mjs), not the text.
  // WP-04 R2: the page is main.jsx and the files split from it (helpers/source-ast.mjs pageTree/pageSource).
  const main=pageTree();
  assert.ok(hasCode(main,'masterDataFieldChoices(state,{org:d.org,date:current.date},k)'),'物料档案页面使用已发布配置选项');
  assert.ok(hasCode(main,"c==='PRC'&&k==='计价单位'"),'价目单页面计价单位选项');
});
