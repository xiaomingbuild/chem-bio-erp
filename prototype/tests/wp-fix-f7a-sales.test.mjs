import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {seed,save,command,create,users} from '../src/erp-store.mjs';
import {salesAction,salesAdjustmentAction} from '../src/domain/sales.mjs';
import {treasuryAction} from '../src/domain/treasury.mjs';
import {reconcileSubledgers} from '../src/domain/ledger.mjs';
import * as partners from '../src/domain/partner-identity.mjs';
const {creditLimitFor}=partners;
import {reserve} from '../src/domain/order-state.mjs';
import {shipmentTaskGuarantee} from '../src/domain/sales-credit.mjs';
import {customerAdmissionCheck} from '../src/domain/master-references.mjs';
import {secondaryOrganization} from '../src/domain/organization.mjs';
import {hasCommercialConfigurationContract,previewPricePolicy} from '../src/domain/commercial-configuration.mjs';
import {prepareExistingMaterialCompliance,selectFixtureCompliance} from './helpers/compliance-fixture.mjs';
import {withShipmentTrip,withShipmentWeighingReview,withShipmentGateRelease} from './helpers/shipment-weighing-fixture.mjs';

// WP-FIX F7a（P2 业务规则：销售）：SAL-05、SAL-06、SAL-07、SAL-08、SAL-09、SAL-10、SAL-11、SAL-16、SAL-18。
// 与 §14.4 U08、U09、U25、U36 直接对应的验收断言在 tests/u-scenarios-sales-finance.test.mjs；本文件覆盖其余规则。
// 演示单价 20 元/kg，金额按元书写、系统内部以分记账。企业口径（付款条件账期、逾期停发宽限天数、超发容差）都是
// 带 SIM 标记或在测试内写入的配置记录（§7.1），未确认时正式路径拦截并提示待企业确认（Q10）。
const modules=JSON.parse(fs.readFileSync(new URL('../src/modules.json',import.meta.url)));
const [maker,reviewer,executor]=users;
const act=(s,id,type,user=executor,values={})=>command(s,modules,id,type,user,values);
const customer='华北食品配料有限公司';
const shipmentOf=(s,so)=>Object.values(s.docs).filter(d=>d.source===so&&d.code==='SHIP').at(-1);
const balance=(s,account)=>s.vouchers.filter(v=>v.status!=='已作废').flatMap(v=>v.lines).filter(l=>String(l.account).startsWith(account)).reduce((n,l)=>n+Math.round(l.debit*100)-Math.round(l.credit*100),0);
function salesBase(limit=100000){const p=prepareExistingMaterialCompliance(seed(modules),{item:'生物多糖A',activity:'销售',date:'2026-09-25',use:'食品配料',market:'国内'});for(const k of Object.keys(p.s.creditLimitsByPartner))p.s.creditLimitsByPartner[k]=limit;return {s:p.s,doc:p.id};}
function newOrder(s,doc,qty,fields={}){const made=create(s,modules,'SO',maker);s=made.s;const t=s.docs['SO-202609-0001'];s=save(s,modules,made.id,{fields:{...t.fields,...fields},lines:[{...t.lines[0],qty,price:20}]},maker);return {s:selectFixtureCompliance(s,made.id,{documents:[doc],use:'食品配料',market:'国内'}),id:made.id};}
function approveOrder(s,id){
  if(hasCommercialConfigurationContract(s.docs[id])){const preview=previewPricePolicy(s,s.docs[id]);s=save(s,modules,id,{pricePolicyPreview:preview,...(preview.evaluation.exceptionRequired?{commercialExceptionReason:'F7a 场景价格例外依据'}:{})},maker);}
  return act(act(s,id,'submit',maker),id,'approve',reviewer);
}
const submitShipment=(s,id)=>act(withShipmentTrip(selectFixtureCompliance(s,id,{}),modules,id,{prefix:'F7'}),id,'submit',maker);
function ship(s,id){
  s=act(submitShipment(s,id),id,'approve',reviewer);s=act(withShipmentWeighingReview(s,modules,id,{prefix:'F7'}),id,'execute');
  return s.docs[id].status==='待门岗复核'?withShipmentGateRelease(s,modules,id,{prefix:'F7'}):s;
}
function deliver(s,id,qty){const d=s.docs[id];return salesAction(s,'delivery',{shipment:id,requestId:'DLV-'+id+'-'+(qty??''),date:d.date,evidence:'签收',lines:[{sourceLine:d.lines[0].id,qty:qty??d.lines[0].qty}]},executor);}
function recognize(s,shipment,fields={}){const ar=Object.values(s.docs).find(d=>d.source===shipment&&d.code==='AR');s=save(s,modules,ar.id,{fields},maker);return {s:act(act(act(s,ar.id,'submit',maker),ar.id,'approve',reviewer),ar.id,'execute'),ar:ar.id};}
function shippedOrder(qty=4,fields={}){let {s,doc}=salesBase();const o=newOrder(s,doc,qty,fields);s=act(approveOrder(o.s,o.id),o.id,'execute');const id=shipmentOf(s,o.id).id;return {s:ship(s,id),so:o.id,shipment:id,doc};}
const incoming=(s,number,amount)=>treasuryAction(s,'incoming',{number,customer,amount,currency:'CNY',date:'2026-09-25',requestId:number+'-IN'},maker);
const allocate=(s,fund,so,amount,requestId,extra={})=>treasuryAction(s,'allocate',{fund,order:so,amount,source:requestId,requestId,...extra},executor);
const withConfig=(state,type,key,content,status='有效')=>{const s=structuredClone(state);s.configuration=s.configuration.filter(r=>!(r.type===type&&r.key===key));s.configuration.push({id:'TEST-'+type+'-'+key,type,key,name:'F7a 测试配置',content,version:1,status,effective:'2026-01-01',org:s.organization,sourceKind:'演示资料',sourceConfirmed:false,evidence:'F7a 测试'});return s;};

// ---------- SAL-05 逾期停发 ----------
test('SAL-05 (WP-FIX F7a) 业务形成的应收按订单付款条件生成到期日（SIM 配置记录：月结30日）',()=>{
  let {s,shipment}=shippedOrder();s=deliver(s,shipment);s=recognize(s,shipment).s;
  const ar=s.receivables.at(-1);assert.equal(ar.date,'2026-09-25');
  assert.equal(ar.due,'2026-10-25','到期日 = 收入日期 + 付款条件账期30日');
  assert.ok(ar.dueBasis?.rule,'到期日须引用付款条件配置记录');
  assert.ok(s.configuration.some(r=>r.type==='paymentTerm'&&r.key==='月结30日'&&/SIM/.test(r.name+r.evidence)),'演示付款条件为 SIM 配置记录');
});
test('SAL-05 (WP-FIX F7a) 付款条件没有已发布配置时不臆造到期日，应收列为未定到期日',()=>{
  let {s,shipment}=shippedOrder();s.configuration=s.configuration.filter(r=>r.type!=='paymentTerm');
  s=deliver(s,shipment);s=recognize(s,shipment).s;
  const ar=s.receivables.at(-1);assert.equal(ar.due,undefined);assert.match(ar.dueBasis?.reason||'',/未发布|待企业确认/);
});
function overdueCustomer(){let {s,shipment,doc}=shippedOrder();s=deliver(s,shipment);s=recognize(s,shipment).s;s.receivables.at(-1).due='2026-09-10';return {s,doc};}
test('SAL-05 (WP-FIX F7a) 客户有逾期未清应收：新订单下达发货任务被拦截',()=>{
  const {s,doc}=overdueCustomer();const o=newOrder(s,doc,2);const approved=approveOrder(o.s,o.id);
  assert.throws(()=>act(approved,o.id,'execute'),/逾期应收 AR3-\S+（到期 2026-09-10/);
});
test('SAL-05 (WP-FIX F7a) 已下达的发货任务在审批、执行时同样检查逾期',()=>{
  let {s,doc}=salesBase();const o=newOrder(s,doc,2);s=act(approveOrder(o.s,o.id),o.id,'execute');const id=shipmentOf(s,o.id).id;
  s=submitShipment(s,id);
  const overdue=structuredClone(s);overdue.receivables.push({id:'AR-F7-OVERDUE',source:'AR-F7',org:s.organization,customer,partnerId:s.docs[id].partnerId,type:'无条件应收',amount:5000,open:5000,due:'2026-09-01',date:'2026-08-01'});
  assert.throws(()=>act(overdue,id,'approve',reviewer),/逾期应收 AR-F7-OVERDUE/);
  const approved=act(s,id,'approve',reviewer);const late=structuredClone(withShipmentWeighingReview(approved,modules,id,{prefix:'F7'}));late.receivables.push(overdue.receivables.at(-1));
  assert.throws(()=>act(late,id,'execute'),/逾期应收 AR-F7-OVERDUE/);
});
test('SAL-05 (WP-FIX F7a) 逾期停发宽限天数可配置：宽限期内不拦截；配置待企业确认时拦截并提示',()=>{
  const {s,doc}=overdueCustomer();const o=newOrder(s,doc,2);const approved=approveOrder(o.s,o.id);
  const grace=withConfig(approved,'overdueShipmentStop','销售',{graceDays:30,basis:'F7a 宽限30日'});
  assert.ok(shipmentOf(act(grace,o.id,'execute'),o.id),'到期 09-10、宽限30日，09-25 未逾期');
  const pending=withConfig(approved,'overdueShipmentStop','销售',{graceDays:'待企业确认',basis:'待企业确认'});
  assert.throws(()=>act(pending,o.id,'execute'),/逾期停发宽限天数待企业确认（Q10）/);
});

// ---------- SAL-06 法人＋客商 ----------
test('SAL-06 (WP-FIX F7a) 客户准入额度按法人＋客商记账：二工厂（另一法人）的准入不覆盖一工厂额度',()=>{
  let {s,doc}=salesBase(10000);const o=newOrder(s,doc,4);s=o.s;const so=s.docs[o.id],partnerId=so.partnerId;
  assert.equal(creditLimitFor(s,so),10000);
  // 二工厂客户准入执行：只写二工厂法人的额度键。
  const other=structuredClone(s),admission={code:'CUS',id:'CUS-F7-B',org:secondaryOrganization,partnerId,fields:{客户:customer,信用额度:1}};
  assert.equal(typeof partners.recordCreditLimit,'function','客户准入额度须按法人＋客商登记');
  partners.recordCreditLimit(other,admission,100);
  assert.equal(creditLimitFor(other,so),10000,'二工厂准入覆盖了一工厂额度');
  assert.equal(creditLimitFor(other,{...so,org:secondaryOrganization}),100);
});
test('SAL-06 (WP-FIX F7a) 信用敞口按法人区分：二工厂订单的信用占用不挤占一工厂额度',()=>{
  let {s,doc}=salesBase(10000);const a=newOrder(s,doc,4);s=act(approveOrder(a.s,a.id),a.id,'execute');assert.equal(s.docs[a.id].credit,8000);
  const b=newOrder(s,doc,4);s=b.s;
  const otherFactory=structuredClone(s.docs[a.id]);otherFactory.id='SO-F7-B';otherFactory.org=secondaryOrganization;s.docs[otherFactory.id]=otherFactory;s.docs[a.id].credit=0;
  const order=structuredClone(s.docs[b.id]);assert.doesNotThrow(()=>reserve(s,order,8000),'二工厂的80计入了一工厂客户敞口');
  s.docs[a.id].credit=8000;assert.throws(()=>reserve(s,structuredClone(s.docs[b.id]),8000),/客户可用信用额度不足/,'同一法人的占用仍须合计');
});

// ---------- SAL-18 统一敞口 ----------
test('SAL-18 (WP-FIX F7a) 期初导入的未清应收计入信用敞口；准入核对与订单保障口径一致（含已完成订单的占用）',()=>{
  let {s,doc}=salesBase(10000);const o=newOrder(s,doc,4);s=o.s;const so=s.docs[o.id];
  s.receivables.push({id:'AR-OPEN-F7',source:'IMPORT-F7',importJob:'IMP-F7',org:s.organization,customer,partnerId:so.partnerId,type:'无条件应收',amount:5000,open:5000,due:'2026-12-31',date:'2026-09-01'});
  assert.throws(()=>reserve(s,structuredClone(so),8000),/客户可用信用额度不足/,'期初应收50＋本单80 超过额度100');
  assert.doesNotThrow(()=>reserve(s,structuredClone(so),5000));
  const done=newOrder(s,doc,1);s=done.s;s.docs[done.id].status='已完成';s.docs[done.id].credit=1000;
  const check=customerAdmissionCheck(s,{...s.docs[o.id],code:'CUS',lines:[],fields:{...s.docs[o.id].fields}},'2026-09-25');
  assert.equal(check.reservedCredit,1000,'已完成订单未收回的信用占用须计入准入核对');assert.equal(check.openingExposure,5000);assert.equal(check.creditExposure,6000);
});

// ---------- SAL-07 发出商品 ----------
test('SAL-07 (WP-FIX F7a) 收入确认时按确认比例由发出商品结转主营业务成本，子账与总账一致',()=>{
  let {s,shipment}=shippedOrder(4);const cost=s.docs[shipment].deliveryCost;assert.ok(cost>0);
  assert.equal(balance(s,'1406'),cost,'出库成本进入发出商品');assert.equal(balance(s,'6401'),0);
  s=deliver(s,shipment);s=recognize(s,shipment,{收入金额:60}).s;
  assert.equal(balance(s,'6401'),Math.round(cost*3/4),'确认 60/80 时结转四分之三成本');assert.equal(balance(s,'1406'),cost-Math.round(cost*3/4));
  assert.deepEqual(reconcileSubledgers(s,{includeUnposted:true}).filter(r=>r.difference).map(r=>r.id),[],'发出商品子账与总账一致');
});

// ---------- SAL-08 发货任务保障 ----------
test('SAL-08 (WP-FIX F7a) 严格款到订单的待保障缺口任务不得提交发货；补足到账分配后可办理',()=>{
  let {s,doc}=salesBase();const order=newOrder(s,doc,7,{结算方式:'严格款到'});s=approveOrder(order.s,order.id);
  s=allocate(incoming(s,'F7-BANK',10000),'F7-BANK',order.id,10000,'F7-A');
  s=act(s,order.id,'execute',executor,{quantities:{L1:3.5},requestId:'F7-T1'});const first=shipmentOf(s,order.id).id;
  s=act(s,order.id,'execute',executor,{quantities:{L1:3.5},requestId:'F7-T2'});const second=shipmentOf(s,order.id).id;
  assert.deepEqual([s.docs[first].guarantee.pre,s.docs[first].guarantee.shortfall,s.docs[second].guarantee.pre,s.docs[second].guarantee.shortfall,s.docs[second].guarantee.credit],[7000,0,3000,4000,0]);
  assert.equal(s.docs[order.id].credit,0,'严格款到不占信用');assert.equal(s.docs[order.id].shortfall,4000,'订单记录待保障缺口40');
  assert.throws(()=>submitShipment(s,second),/待保障缺口 40/);
  const shipped=ship(s,first);assert.equal(shipped.docs[first].status,'已完成','第一个70的任务可发');
  const topped=allocate(incoming(shipped,'F7-BANK2',4000),'F7-BANK2',order.id,4000,'F7-B');
  assert.equal(ship(topped,second).docs[second].status,'已完成','补足40后第二个任务可发');
});

// ---------- SAL-11 预收分配到发货任务 ----------
test('SAL-11 (WP-FIX F7a) 预收可直接分配到发货任务；任务保障优先使用分配给它的预收',()=>{
  let {s,doc}=salesBase();const order=newOrder(s,doc,7,{结算方式:'严格款到'});s=approveOrder(order.s,order.id);
  s=act(s,order.id,'execute',executor,{quantities:{L1:3.5},requestId:'F7-T1'});const first=shipmentOf(s,order.id).id;
  s=act(s,order.id,'execute',executor,{quantities:{L1:3.5},requestId:'F7-T2'});const second=shipmentOf(s,order.id).id;
  s=incoming(s,'F7-BANK3',10000);
  s=allocate(s,'F7-BANK3',undefined,7000,'F7-S2',{shipment:second});
  const row=s.allocations.at(-1);assert.equal(row.shipment,second);assert.equal(row.order,order.id);
  let error;try{allocate(s,'F7-BANK3',undefined,7000,'F7-S1',{shipment:first});}catch(e){error=e;}
  assert.match(error?.message||'',/可用\s*30.*缺口\s*40/);
  assert.throws(()=>submitShipment(s,first),/待保障缺口 70/);assert.doesNotThrow(()=>submitShipment(s,second));
});

// ---------- SAL-09 / SAL-16 ----------
function contractAssetScenario(){
  let {s,doc}=salesBase();const order=newOrder(s,doc,4);s=approveOrder(order.s,order.id);const so=order.id;
  s=allocate(incoming(s,'F7-CA',3000),'F7-CA',so,3000,'F7-CA-A');s=act(s,so,'execute');
  const shipment=shipmentOf(s,so).id;s=ship(s,shipment);s=deliver(s,shipment);return {s,shipment,so};
}
const invoiceLine=(s,shipment,extra={})=>({shipment,sourceLine:s.docs[shipment].lines[0].id,qty:4,taxRate:13,...extra});
test('SAL-09 (WP-FIX F7a) 先开票：税额记入应收账款并挂在发票上；收入确认时并入唯一应收，子账与总账一致',()=>{
  let {s,shipment}=contractAssetScenario();
  s=salesAction(s,'invoice',{requestId:'F7-INV',number:'F7-INV',customer,date:'2026-09-25',lines:[invoiceLine(s,shipment)]},executor);
  assert.equal(s.receivables.length,0);assert.equal(balance(s,'1122'),1040,'开票税额 10.40 记入应收账款');
  assert.deepEqual(reconcileSubledgers(s,{includeUnposted:true}).filter(r=>r.difference).map(r=>r.id),[],'待确认收入的开票税额计入应收子账');
  s=recognize(s,shipment).s;const ar=s.receivables.at(-1);
  assert.equal(s.receivables.length,1);assert.deepEqual([ar.netAmount,ar.tax,ar.amount,ar.invoicedNet],[8000,1040,9040,8000]);
  assert.equal(s.salesInvoices.at(-1).lines[0].receivable,ar.id);
  assert.deepEqual(reconcileSubledgers(s,{includeUnposted:true}).filter(r=>r.difference).map(r=>r.id),[]);
});
test('SAL-09 (WP-FIX F7a) 尚未确认收入的发票行不能直接红冲（须先确认收入，红冲依原收入记录）',()=>{
  let {s,shipment}=contractAssetScenario();
  s=salesAction(s,'invoice',{requestId:'F7-INV',number:'F7-INV',customer,date:'2026-09-25',lines:[invoiceLine(s,shipment)]},executor);
  const invoice=s.salesInvoices.at(-1);
  assert.throws(()=>salesAdjustmentAction(s,'request',{kind:'发票红冲',invoice:invoice.id,requestId:'F7-CR',reason:'开错',date:'2026-09-26',number:'F7-CR',lines:[{line:invoice.lines[0].id,qty:4}]},maker),/尚未确认收入/);
});
test('SAL-16 (WP-FIX F7a) 合同资产开票税额形成单独的无条件应收，可按到账核销；子账与总账一致',()=>{
  let {s,shipment}=contractAssetScenario();
  const arDoc=Object.values(s.docs).find(d=>d.source===shipment&&d.code==='AR');
  s=recognize(save(s,modules,arDoc.id,{lines:[{...arDoc.lines[0],right:'附条件合同资产'}]},maker),shipment,{收款权:'附条件合同资产'}).s;
  const asset=s.receivables.at(-1);assert.equal(asset.open,5000);assert.equal(asset.prepaymentApplied,3000);
  s=salesAction(s,'invoice',{requestId:'F7-INV2',number:'F7-INV2',customer,date:'2026-09-26',lines:[invoiceLine(s,shipment,{receivable:asset.id})]},executor);
  const tax=s.receivables.find(r=>r.kind==='开票税额');assert.ok(tax,'开票税额没有形成无条件应收');assert.deepEqual([tax.type,tax.amount,tax.open,tax.order],['无条件应收',1040,1040,asset.order]);
  assert.equal(balance(s,'1122'),1040);assert.equal(balance(s,'1131'),5000);
  s=treasuryAction(incoming(s,'F7-TAX',1040),'clear',{requestId:'F7-TAX-CLR',date:'2026-09-26',rows:[{receivable:tax.id,fund:'F7-TAX',amount:1040}]},executor);
  assert.equal(s.receivables.find(r=>r.id===tax.id).open,0);
  assert.deepEqual(reconcileSubledgers(s,{includeUnposted:true}).filter(r=>r.difference).map(r=>r.id),[]);
});
test('SAL-16 (WP-FIX F7a) 合同资产冲减的预收按核销记录保存，后续红冲退回原到账分配',()=>{
  let {s,shipment}=contractAssetScenario();
  const arDoc=Object.values(s.docs).find(d=>d.source===shipment&&d.code==='AR');
  s=recognize(save(s,modules,arDoc.id,{lines:[{...arDoc.lines[0],right:'附条件合同资产'}]},maker),shipment,{收款权:'附条件合同资产'}).s;
  const asset=s.receivables.at(-1),match=s.cashMatches.at(-1);
  assert.deepEqual([match.receivable,match.fund,match.amount,match.kind],[asset.id,'F7-CA',3000,'预收冲减合同资产']);
  assert.equal(s.allocations.find(a=>a.fund==='F7-CA').used,3000);
  assert.equal(balance(s,'2203'),0);assert.deepEqual(reconcileSubledgers(s,{includeUnposted:true}).filter(r=>r.difference).map(r=>r.id),[]);
});

// ---------- 企业参数配置与其余路径（变异核对补充） ----------
import {configurationCommand,ruleAt} from '../src/domain/configuration.mjs';
import {configSectionFor} from '../src/navigation.mjs';
import {withShipmentWeighingReview as weighing} from './helpers/shipment-weighing-fixture.mjs';
let cfgRequest=0;
function publishConfiguration(state,{type,key,name,content,effective='2026-09-01'}){
  const previous=state.configuration.find(r=>r.type===type&&r.key===key&&r.org===state.organization&&r.status==='有效')?.id;
  const made=configurationCommand(state,'draft',{...(previous?{id:previous}:{}),type,key,name,org:state.organization,effective,evidence:'TEST 企业批准依据',sourceKind:'演示资料',content,requestId:'F7A-CFG-'+ ++cfgRequest},users[0]);let s=made.s;
  for(const [op,user] of [['simulate',users[0]],['submit',users[0]],['approve',users[1]],['publish',users[4]]])s=configurationCommand(s,op,{id:made.id,editRevision:s.configuration.find(r=>r.id===made.id).editRevision,requestId:'F7A-CFG-'+ ++cfgRequest},user).s;
  return s;
}
test('SAL-05 / SAL-10 (WP-FIX F7a) 企业参数是“业务规则”中的配置记录：经办员起草、经复核发布；数值须有效或明确待企业确认并填写依据',()=>{
  for(const type of ['paymentTerm','overdueShipmentStop','overShipmentTolerance','receiptMeasurementBasis','qualityPriceTerms'])assert.equal(configSectionFor(type),'rules',type);
  let s=publishConfiguration(salesBase().s,{type:'paymentTerm',key:'月结30日',name:'TEST 账期',content:{days:45,basis:'TEST 企业批准：月结45日'}});
  assert.equal(ruleAt(s,'paymentTerm','月结30日','2026-09-25').content.days,45,'发布的新版本账期生效');
  assert.throws(()=>publishConfiguration(salesBase().s,{type:'paymentTerm',key:'月结30日',name:'TEST',content:{days:1.5,basis:'TEST'}}),/整数/);
  assert.throws(()=>publishConfiguration(salesBase().s,{type:'overShipmentTolerance',key:'销售',name:'TEST',content:{percent:5,basis:''}}),/依据/);
  assert.throws(()=>publishConfiguration(salesBase().s,{type:'overShipmentTolerance',key:'其他',name:'TEST',content:{percent:5,basis:'TEST'}}),/销售 或 采购/);
  const pending=publishConfiguration(salesBase().s,{type:'overShipmentTolerance',key:'销售',name:'TEST',content:{percent:'待企业确认',basis:'待企业确认'}});
  assert.ok(pending.configuration.some(r=>r.type==='overShipmentTolerance'&&r.key==='销售'&&r.status==='有效'&&r.content.percent==='待企业确认'));
});
test('SAL-07 (WP-FIX F7a) 门岗拒绝后卸回：该出库在 1406 发出商品的余额同时清除，子账与总账一致',()=>{
  let {s,doc}=salesBase();const o=newOrder(s,doc,4);s=act(approveOrder(o.s,o.id),o.id,'execute');const id=shipmentOf(s,o.id).id;
  s=act(submitShipment(s,id),id,'approve',reviewer);s=act(weighing(s,modules,id,{prefix:'F7'}),id,'execute');
  assert.ok(balance(s,'1406')>0);
  s=act(s,id,'returnShipmentGate',reviewer,{requestId:'F7-GATE-'+id,reason:'门岗核对车辆不符',sealNumber:'F7-SEAL-'+id,releaseNumber:'',reviewedAt:s.docs[id].date+'T10:40'});
  s=act(s,id,'confirmShipmentUnloadReturn',executor,{requestId:'F7-UNLOAD-'+id,reason:'原批次、数量交接核对一致'});
  assert.equal(balance(s,'1406'),0);
  assert.deepEqual(reconcileSubledgers(s,{includeUnposted:true}).filter(r=>r.difference).map(r=>r.id),[],'卸回后发出商品子账须同时清零');
});
test('SAL-18 (WP-FIX F7a) 解除预收保障时的信用核对同样计入期初导入应收（统一敞口）',()=>{
  let {s,doc}=salesBase(10000);const o=newOrder(s,doc,4);s=approveOrder(o.s,o.id);
  s=allocate(incoming(s,'F7-REL',8000),'F7-REL',o.id,8000,'F7-REL-A');const allocation=s.allocations.at(-1).id;
  s.receivables.push({id:'AR-OPEN-F7R',source:'IMPORT-F7R',importJob:'IMP-F7R',org:s.organization,customer,partnerId:s.docs[o.id].partnerId,type:'无条件应收',amount:5000,open:5000,due:'2026-12-31',date:'2026-09-01'});
  assert.throws(()=>treasuryAction(s,'release',{allocation,amount:8000,reason:'客户要求退回',requestId:'F7-REL-R'},executor),/解除预收后客户信用不足/,'期初应收50＋解除后信用80 超过额度100');
});

// ---------- WP-FIX F7a 独立复核第 1 轮 ----------
// R1-5 (SAL-09, U36 AR-01)：先开票 80、只确认收入 60 时，发票行不能整行搁置——60 并入本次应收，余 20 待下一次确认收入。
function invoicedThenPartlyRecognised(){
  let {s,shipment,so}=shippedOrder(4);s=deliver(s,shipment);
  s=salesAction(s,'invoice',{requestId:'F7-INV-R1',number:'F7-INV-R1',customer,date:'2026-09-25',lines:[invoiceLine(s,shipment)]},executor);
  s=recognize(s,shipment,{收入金额:60}).s;return {s,shipment,so};
}
test('SAL-09 R1 U36 (WP-FIX F7a 复核第1轮) 先开票后部分确认收入：已确认部分的发票金额与税额并入应收，余额留待后续确认',()=>{
  const {s}=invoicedThenPartlyRecognised();
  const ar=s.receivables.at(-1),invoice=s.salesInvoices.at(-1);
  assert.deepEqual([ar.netAmount,ar.invoicedNet,ar.tax,ar.amount],[6000,6000,780,6780],'确认 60 时并入 60 的发票金额及其税额 7.80');
  assert.deepEqual(invoice.lines.map(l=>[l.net,l.tax,l.receivable===ar.id,Boolean(l.pendingRevenue)]),[[6000,780,true,false],[2000,260,false,true]]);
  assert.equal(invoice.lines.reduce((n,l)=>n+l.qty,0),4,'拆分后发票数量合计不变');assert.equal(invoice.net,8000);assert.equal(invoice.tax,1040);
  assert.equal(balance(s,'1122'),1040+6000,'1122 = 已开票税额 10.40 + 无条件应收 60');
  assert.deepEqual(reconcileSubledgers(s,{includeUnposted:true}).filter(r=>r.difference).map(r=>r.id),[]);
  // 已并入应收的部分可以按原收入记录红冲。
  assert.doesNotThrow(()=>salesAdjustmentAction(s,'request',{kind:'发票红冲',invoice:invoice.id,requestId:'F7-CR-R1',reason:'开错',date:'2026-09-26',number:'F7-CR-R1',lines:[{line:invoice.lines[0].id,qty:invoice.lines[0].qty}]},maker));
});
test('SAL-09 R1 U36 (WP-FIX F7a 复核第1轮) 余下 20 确认收入时并入新的应收，发票不再有待确认部分',()=>{
  let {s,shipment,so}=invoicedThenPartlyRecognised();
  const first=Object.values(s.docs).find(d=>d.source===shipment&&d.code==='AR'),second=create(s,modules,'AR',maker);
  s=save(second.s,modules,second.id,{fields:{...first.fields,销售订单:so,交付证据:shipment,收款权:'无条件应收',收入金额:20},lines:[{id:'L1',source:shipment,amount:20,right:'无条件应收'}]},maker);
  s=structuredClone(s);partners.copyPartnerReference(first,s.docs[second.id]); // 第二次收入确认引用同一客商身份（与派生的首张确认单一致）
  s=act(act(act(s,second.id,'submit',maker),second.id,'approve',reviewer),second.id,'execute');
  const ar=s.receivables.at(-1),invoice=s.salesInvoices.at(-1);
  assert.deepEqual([ar.netAmount,ar.invoicedNet,ar.tax],[2000,2000,260]);
  assert.ok(invoice.lines.every(l=>l.receivable&&!l.pendingRevenue),'发票全部并入应收');
  assert.equal(balance(s,'1122'),1040+8000);
  assert.deepEqual(reconcileSubledgers(s,{includeUnposted:true}).filter(r=>r.difference).map(r=>r.id),[]);
});

// R1-6 (SAL-11, U09)：直接分配给发货任务的预收，在该任务取消后回到订单共用的预收池。
test('SAL-11 R1 U09 (WP-FIX F7a 复核第1轮) 直接分配到发货任务的预收在任务取消后回到订单预收池，可保障其他任务',()=>{
  let {s,doc}=salesBase();const order=newOrder(s,doc,7,{结算方式:'严格款到'});s=approveOrder(order.s,order.id);
  s=act(s,order.id,'execute',executor,{quantities:{L1:3.5},requestId:'F7-T1'});const first=shipmentOf(s,order.id).id;
  s=act(s,order.id,'execute',executor,{quantities:{L1:3.5},requestId:'F7-T2'});const second=shipmentOf(s,order.id).id;
  s=allocate(incoming(s,'F7-BANK4',7000),'F7-BANK4',undefined,7000,'F7-S2',{shipment:second});
  assert.throws(()=>submitShipment(s,first),/待保障缺口 70/);
  s=act(s,second,'cancel',s.docs[second].maker===maker.id?maker:users.find(u=>u.id===s.docs[second].maker),{reason:'客户取消该批发货'});assert.equal(s.docs[second].status,'已取消');
  assert.deepEqual([shipmentTaskGuarantee(s,s.docs[order.id],s.docs[first]).pre,shipmentTaskGuarantee(s,s.docs[order.id],s.docs[first]).shortfall],[7000,0],'取消任务的直接分配回到订单池');
  assert.doesNotThrow(()=>submitShipment(s,first));
});
