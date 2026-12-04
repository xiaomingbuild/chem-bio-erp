import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {srcTree,hasCode,domainPanelsTree} from './helpers/source-ast.mjs';
import * as store from '../src/erp-store.mjs';
import {demoSeed} from '../src/demo-state.mjs';
import {configAction,validateConfiguration} from '../src/domain/configuration.mjs';
import {configurationFingerprint} from '../src/domain/configuration-rules.mjs';
import {exportAction} from '../src/domain/export-trade.mjs';
import {salesAction,revenueApprovalBasis,requireRevenueApprovalBasis} from '../src/domain/sales.mjs';
import {costInputs} from '../src/domain/production.mjs';
import {otherStockAction} from '../src/domain/other-stock.mjs';
import {requireSubmissionRules} from '../src/domain/page-business-rules.mjs';

// WP-FIX F8c review round 1（§7 / §7.1；企业确认项 Q10、Q11）：CST-11、SAL-17 的复核问题。
// CST-11 撤回截止与反关账对应 §14.4 U23；其余问题在 §14.4 U01–U36 中没有对应的原始编号。
const modules=JSON.parse(fs.readFileSync(new URL('../src/modules.json',import.meta.url)));
const {seed,users}=store,[maker,reviewer,executor,poster,admin]=users;
const cmd=(s,k,a,u=executor,v={})=>store.command(s,modules,k,a,u,v);
const source=file=>fs.readFileSync(new URL('../src/'+file,import.meta.url),'utf8');
const rulesOf=(s,type)=>s.configuration.filter(r=>r.type===type);
const patch=(s,type,key,content,extra={})=>{const rule=rulesOf(s,type).find(r=>r.key===key);assert.ok(rule,type+':'+key);Object.assign(rule.content,content);Object.assign(rule,extra);if(rule.approvedFingerprint){rule.approvedFingerprint=configurationFingerprint(rule);rule.publishedFingerprint=rule.approvedFingerprint;}return s;};
const drop=(s,type)=>{s.configuration=s.configuration.filter(r=>r.type!==type);return s;};
const ISS='ISS-202609-0001',SHIP='SHIP-202609-0002',ORDER='PLAN-202609-0001';

// A product-scoped costing version that overrides the organisation default (the lifecycle the configuration page offers).
function productCosting(s,product,inventory){
  const base=rulesOf(s,'costing').find(r=>r.key==='default'&&r.status==='有效'&&!Object.keys(r.scope||{}).length);
  const draft=configAction(s,'draft',{type:'costing',key:'default',name:`${product}成本政策（F8C-R1 测试）`,content:{...base.content,inventory},scope:{product},override:{id:base.id,version:base.version,reason:'F8C-R1 按产品覆盖'},effective:'2026-09-01',evidence:'TEST F8C-R1'},admin);
  let t=draft.s;for(const [action,user] of [['simulate',admin],['submit',admin],['approve',reviewer],['publish',admin]])t=configAction(t,action,{id:draft.id},user).s;
  return t;
}

// ---------------------------------------------------------------- CST-11 按产品的成本政策
test('CST-11 (WP-FIX F8c R1) 成本政策有按产品的版本时，领料与销售出库按单据涉及的产品解析计价方法：批次实际成本照常办理，先进先出被拦截',()=>{
  const base=demoSeed(modules);
  const actual=productCosting(base,'生物多糖A','批次实际成本');
  assert.doesNotThrow(()=>requireSubmissionRules(actual,actual.docs[ISS],'approve'),'按产品的批次实际成本不影响领料审批');
  assert.doesNotThrow(()=>requireSubmissionRules(actual,actual.docs[SHIP],'submit'),'按产品的批次实际成本不影响销售出库送审');
  assert.ok(costInputs(actual,ORDER,'2026-09').material>0);
  const fifo=productCosting(base,'生物多糖A','先进先出');
  assert.throws(()=>requireSubmissionRules(fifo,fifo.docs[SHIP],'submit'),/先进先出.*尚未实现.*销售出库暂停办理/,'出库的生物多糖A按产品政策为先进先出');
  assert.throws(()=>requireSubmissionRules(fifo,fifo.docs[ISS],'approve'),/先进先出.*尚未实现.*领料出库暂停办理/,'工单产品生物多糖A的成本计算按先进先出，领料随之拦截');
  assert.throws(()=>costInputs(fifo,ORDER,'2026-09'),/先进先出.*尚未实现/);
  const material=productCosting(base,'葡萄糖','先进先出');
  assert.throws(()=>requireSubmissionRules(material,material.docs[ISS],'approve'),/先进先出.*领料出库暂停办理/,'领用的葡萄糖按产品政策为先进先出');
  assert.doesNotThrow(()=>requireSubmissionRules(material,material.docs[SHIP],'submit'),'生物多糖A出库不受葡萄糖政策影响');
});
test('CST-11 (WP-FIX F8c R1) 组织默认成本政策为先进先出时，销售出库送审与批准被拦截',()=>{
  const fifo=patch(demoSeed(modules),'costing','default',{inventory:'先进先出'});
  assert.throws(()=>requireSubmissionRules(fifo,fifo.docs[SHIP],'submit'),/先进先出.*尚未实现.*销售出库暂停办理/);
  assert.throws(()=>requireSubmissionRules(fifo,fifo.docs[SHIP],'approve'),/先进先出.*尚未实现.*销售出库暂停办理/);
  const pending=patch(demoSeed(modules),'costing','default',{inventory:'待企业确认'});
  assert.throws(()=>requireSubmissionRules(pending,pending.docs[SHIP],'submit'),/计价方法待企业确认（Q11.*销售出库暂停办理/);
});
test('CST-11 (WP-FIX F8c R1) 计价方法在批准后改为先进先出时，已批准的领料在执行时被拦截，状态与金额不变',()=>{
  let s=cmd(demoSeed(modules),ISS,'approve',reviewer);assert.equal(s.docs[ISS].status,'已批准');
  const fifo=patch(structuredClone(s),'costing','default',{inventory:'先进先出'});
  assert.throws(()=>cmd(fifo,ISS,'execute',executor),/先进先出.*尚未实现.*领料出库暂停办理/);
  assert.equal(fifo.docs[ISS].status,'已批准');assert.deepEqual(fifo.docs[ISS].lines,s.docs[ISS].lines);
  assert.notEqual(cmd(s,ISS,'execute',executor).docs[ISS].status,'已批准','SIM 批次实际成本下照常执行');
});
test('CST-11 (WP-FIX F8c R1) 其他领用按领用物料的计价方法拦截：先进先出时申请与已批准后的执行均被拦截，未用余料退库不受影响',()=>{
  const base=demoSeed(modules),origin=base.otherStock.find(r=>r.id===base.demoScenarios.other);
  const issue={purpose:'研发样品领用',source:origin.source,trial:origin.trial,trialLine:origin.trialLine,batch:origin.batch,qty:1,date:'2026-09-30',reason:'F8C-R1 小试补充取样'};
  const fifo=s=>patch(s,'costing','default',{inventory:'先进先出'});
  assert.throws(()=>otherStockAction(fifo(structuredClone(base)),'request',issue,maker,modules),/先进先出.*尚未实现.*其他领用暂停办理/);
  let s=otherStockAction(base,'request',issue,maker,modules);const id=s.otherStock.at(-1).id;s=otherStockAction(s,'approve',{id},reviewer,modules);
  const later=fifo(structuredClone(s));
  assert.throws(()=>otherStockAction(later,'execute',{id},executor,modules),/先进先出.*其他领用暂停办理/);
  assert.equal(later.otherStock.find(r=>r.id===id).status,'已批准');
  assert.equal(otherStockAction(s,'execute',{id},executor,modules).otherStock.find(r=>r.id===id).status,'已执行','SIM 批次实际成本下照常执行');
  const back={purpose:'未用余料退库',origin:origin.id,source:origin.source,batch:origin.batch,qty:1,date:'2026-09-30',reason:'F8C-R1 未用样品退回'};
  assert.doesNotThrow(()=>otherStockAction(fifo(structuredClone(base)),'request',back,maker,modules),'退库按原领用成本冲回，不按计价方法取数');
});

// ---------------------------------------------------------------- CST-11 U23 撤回截止与反关账的界面入口
test('CST-11 U23 (WP-FIX F8c R1) 账表页提供撤回数量截止与反关账入口，调用账务动作并要求填写原因（待企业确认时由动作拦截并提示）',()=>{
  // WP-04 R1-pre: the page facts below are checked on the syntax tree (tests/helpers/source-ast.mjs), not the text.
  // WP-04 R3: DomainPanels.jsx and the files split from it (helpers/source-ast.mjs domainPanelsTree).
  const panels=domainPanelsTree();
  assert.ok(hasCode(panels,"financeAction(s,'withdrawCutoff',{reason:v.reason,period,org:options.org},...$$)"),
    '撤回数量截止调用 financeAction withdrawCutoff 并传入原因');
  assert.ok(hasCode(panels,"financeAction(s,'reopen',{reason:v.reason,period,org:options.org},...$$)"),
    '反关账调用 financeAction reopen 并传入原因');
  assert.ok(hasCode(panels,'<Button {...$$}>{$$}撤回数量截止</Button>'),'撤回数量截止按钮');
  assert.ok(hasCode(panels,'<Button {...$$}>{$$}反关账</Button>'),'反关账按钮');
});

// ---------------------------------------------------------------- SAL-17 外币政策的本位币与收入依据
function exportFixture(){
  const s=demoSeed(modules),shipment=s.demoScenarios.sales.partialShipment,order=s.docs[shipment].fields['销售订单']||s.docs[shipment].source;
  Object.assign(s.docs[order].fields,{币种:'USD',汇率:7.1});
  s.docs['EXPORT-F8C']={id:'EXPORT-F8C',code:'EXPORT',org:s.organization,date:'2026-09-25',status:'已完成',maker:maker.id,version:1,fields:{订单:order,币种:'USD',汇率:7.1},exportLogistics:{bills:[{number:'BL-F8C',shipment,qty:6,issuedOn:'2026-09-26',carrier:'TEST 承运人'}]},controlAssessment:{version:1,decision:'确认',evidenceType:'提单',evidenceId:'BL-F8C'}};
  return {s,shipment,order};
}
const collect=(s,payload)=>exportAction(s,'registerCollection',{id:'EXPORT-F8C',date:'2026-09-30',outcome:'成功',...payload},poster);
test('SAL-17 (WP-FIX F8c R1) 外币政策的本位币须与账簿本位币一致：配置校验拒绝，已生效的不一致政策在使用时拦截',()=>{
  const s=seed(modules),draft={type:'currencyPolicy',key:'USD',name:'F8C-R1',content:{currency:'USD',baseCurrency:'EUR',rateSource:'订单汇率',fxDifference:'只登记不记账',basis:'TEST'},org:s.organization,effective:'2026-09-01',status:'草稿',version:1};
  assert.throws(()=>validateConfiguration(s,draft),/本位币 EUR 须与账簿本位币 CNY 一致/);
  assert.equal(validateConfiguration(s,{...draft,content:{...draft.content,baseCurrency:'CNY'}}),true);
  const mismatched=patch(exportFixture().s,'currencyPolicy','USD',{baseCurrency:'EUR'});
  assert.throws(()=>collect(mismatched,{eventId:'F8C-R1-FX1',amount:45,bankRef:'BK-F8C-R1-1'}),/USD 政策的本位币 EUR 与账簿本位币 CNY 不一致/);
});
function revenueFixture(){
  const fixture=exportFixture(),shipment=fixture.shipment,line=fixture.s.docs[shipment].lines[0].id;
  const s=salesAction(fixture.s,'delivery',{shipment,requestId:'F8C-R1-BL-1',date:'2026-09-26',evidenceType:'提单',evidence:'BL-F8C',billNumber:'BL-F8C',lines:[{sourceLine:line,qty:6}]},executor);
  const ar=Object.values(s.docs).find(d=>d.code==='AR'&&d.source===shipment),delivery=s.deliveries.at(-1);
  const doc={...structuredClone(ar),date:'2026-09-27',fields:{...ar.fields,交付证据:delivery.id,收入金额:120,收款权:'无条件应收'},lines:[{id:'L1',source:shipment,right:'无条件应收',amount:120}]};
  return {s,doc,order:delivery.order};
}
test('SAL-17 (WP-FIX F8c R1) 已有外币政策的账套中，未配置政策的币种（如 EUR）收入不能送审；没有任何外币政策的旧存档仍按订单汇率',()=>{
  const {s,doc,order}=revenueFixture();
  const eur=structuredClone(s);Object.assign(eur.docs[order].fields,{币种:'EUR',汇率:7.8});
  assert.throws(()=>revenueApprovalBasis(eur,doc),/外币 EUR 尚未配置币种与汇率政策.*currencyPolicy.*EUR.*Q10\/Q11/);
  assert.equal(revenueApprovalBasis(drop(eur,'currencyPolicy'),doc).currency.policy,null,'没有任何外币政策记录的旧存档保留原口径');
});
test('SAL-17 (WP-FIX F8c R1) 收入审批依据中的外币政策或汇率与当前不一致时，提示指明外币政策与汇率并须退回重审',()=>{
  const {s,doc,order}=revenueFixture(),approved=revenueApprovalBasis(s,doc);
  const changed=structuredClone(s);changed.docs[order].fields.汇率=7.2;
  assert.throws(()=>requireRevenueApprovalBasis(changed,{...doc,revenueApprovalBasis:approved}),/外币政策或汇率已偏离送审批准版本.*7\.1.*7\.2.*须退回重审/);
  const legacy=structuredClone(approved);delete legacy.currency;
  assert.throws(()=>requireRevenueApprovalBasis(s,{...doc,revenueApprovalBasis:legacy}),/送审批准版本未记录外币政策与汇率.*须退回.*重审/);
  assert.deepEqual(requireRevenueApprovalBasis(s,{...doc,revenueApprovalBasis:approved}),approved,'一致时照常通过');
});
