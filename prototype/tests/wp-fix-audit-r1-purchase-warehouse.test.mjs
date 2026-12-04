import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {pageSource} from './helpers/source-ast.mjs';
import {createRequire} from 'node:module';
import * as store from '../src/erp-store.mjs';
import {treasuryAction} from '../src/domain/treasury.mjs';
import {validatePricePolicy} from '../src/domain/commercial-configuration.mjs';
import {configurationFingerprint} from '../src/domain/configuration-rules.mjs';
import {prepareStock} from '../src/domain/inventory.mjs';
import * as measurement from '../src/domain/receipt-measurement.mjs';
import * as controls from '../src/domain/inventory-controls.mjs';
import {workbenchQueues} from '../src/workbench.mjs';
import {accountingPartnerReference,withAccountingPartners} from './accounting-fixtures.mjs';
import {withReceiptEvidence} from './helpers/receipt-fixture.mjs';
import {withOutsourcingTrustee} from './helpers/production-fixtures.mjs';
import {saveCountForReview} from './helpers/blind-count-fixture.mjs';

// WP-FIX 最终全面复查第 1 轮（采购与仓储）：AUD-1-purchase-warehouse-1 … -8。与 §14.4 场景对应的用例在名称中注明原始编号。
// 每项先在修复前运行确认失败（见 review-evidence/wp-fix/audit-r1/purchase-warehouse/before-fix.tap），再修复。
const modules=JSON.parse(fs.readFileSync(new URL('../src/modules.json',import.meta.url)));
const require=createRequire(import.meta.url);
const {seed,save,create,users}=store;
const [maker,reviewer,executor,poster]=users;
const act=(s,id,type,user=executor,values={})=>store.command(s,modules,id,type,user,values);
const approveAll=(s,k)=>{for(let n=0;s.docs[k].status==='待审核'&&n<6;n++){const p=s.docs[k].approvalPlan;s=act(s,k,'approve',users.find(u=>u.id===p.steps[p.index]),{reason:'通过'});}return s;};
const order='PO-202609-0001';

// 来车收货：毛重35.2/皮重25/发货量10.3，实收10 kg，差异进入计量复核（与 wp-fix-f7a-purchase PUR-06 同一真实命令路径）。
function measuredReceipt(requestId){
  let s=withReceiptEvidence(seed(modules),modules,order);
  s=act(act(s,order,'submit',maker),order,'approve',reviewer);
  const d=s.docs[order];s=act(s,order,'sendPO');s=act(s,order,'confirmPO',executor,{confirmedDate:d.fields['承诺交期'],quantities:Object.fromEntries(d.lines.map(l=>[l.id,Number(l.qty)]))});
  s=act(s,order,'execute',executor,{requestId,quantities:{L1:10}});
  const rcv=s.docs[s.docs[order].transferRequests[requestId].child].id;
  s=save(withReceiptEvidence(s,modules,rcv),modules,rcv,{fields:{毛重:35.2,皮重:25,发货量:10.3}},maker);
  s=act(act(act(s,rcv,'submit',maker),rcv,'approve',reviewer),rcv,'execute');
  return {s,rcv};
}
function manualInvoice(s,rcv,number){
  const made=create(s,modules,'AP',maker);s=made.s;const r=s.docs[rcv];
  s=save(s,modules,made.id,{fields:{供应商:r.fields['供应商'],发票号:number,发票金额:'',实收单:rcv,结算版本:'',到期日:'2026-10-31'},lines:r.lines.map(l=>({id:'L1',item:l.item,unit:l.unit,qty:l.qty,price:l.price,tax:0,discount:0,source:rcv,receiptLine:l.id}))},maker);
  return {s:approveAll(act(s,made.id,'submit',maker),made.id),ap:made.id};
}
const withoutQualityTerms=(s,po)=>{const t=structuredClone(s);t.docs[po].fields['质价条款']='';return t;};
function renderPanel(name,props){
  const {buildSync}=require('esbuild'),React=require('react'),{renderToStaticMarkup}=require('react-dom/server');
  const out=buildSync({entryPoints:[new URL('../src/PurchaseWarehouseReviewPanels.jsx',import.meta.url).pathname],bundle:true,write:false,format:'cjs',platform:'node',packages:'external',jsx:'automatic',loader:{'.css':'empty'},logLevel:'silent'});
  const panel={exports:{}};new Function('require','module','exports',out.outputFiles[0].text)(require,panel,panel.exports);
  return renderToStaticMarkup(React.createElement(panel.exports[name],{transact:()=>{},...props}));
}

// ---------------------------------------------------------------- AUD-1-purchase-warehouse-1（PUR-06 遗留，U18）
test('AUD-1-purchase-warehouse-1 PUR-06 U18: 实收计量差异待复核时，发票不能按收货价匹配形成应付',()=>{
  const {s,rcv}=measuredReceipt('AUD1-RCV-1');
  assert.equal(s.docs[rcv].measurementReview?.status,'待计量复核');
  const {s:ready,ap}=manualInvoice(withoutQualityTerms(s,order),rcv,'AUD1-PI-1');
  assert.throws(()=>act(ready,ap,'execute'),/计量差异待复核/);
  assert.equal(ready.payables.filter(p=>p.source===ap).length,0,'复核前不得形成应付');
  // 独立复核确定结算量后，按结算量（不是实收量）匹配。
  const reviewed=measurement.reviewReceiptMeasurement(ready,{receipt:rcv,settlementQuantity:'实收量',reason:'供方发货量含包装余量，按实收结算'},reviewer);
  assert.equal(act(reviewed,ap,'execute').payables.find(p=>p.source===ap).amount,20000);
});

// ---------------------------------------------------------------- AUD-1-purchase-warehouse-7（PUR-06 页面入口，U18 / §14.5）
test('AUD-1-purchase-warehouse-7 PUR-06 U18: 收货计量复核有页面入口：工作台列示待复核，独立审核员在收货单详情登记结论',()=>{
  const {s,rcv}=measuredReceipt('AUD1-RCV-7');const d=s.docs[rcv];
  assert.equal(typeof measurement.receiptMeasurementReviewBlock,'function','收货计量复核须有岗位判断，供页面入口使用');
  assert.equal(measurement.receiptMeasurementReviewBlock(s,d,reviewer),'');
  assert.match(measurement.receiptMeasurementReviewBlock(s,d,maker),/独立复核/);
  assert.match(measurement.receiptMeasurementReviewBlock(s,d,executor),/独立复核/);
  const queue=workbenchQueues(s,reviewer,'warehouse').find(q=>q.key==='receiptMeasurementReviews');
  assert.ok(queue?.rows.some(r=>r.id===rcv&&r.action==='计量复核'),'工作台须列示待计量复核的收货');
  const html=renderPanel('ReceiptMeasurementPanel',{state:s,user:reviewer,document:d});
  for(const text of ['发货量','净重','实收量','待计量复核','登记复核结论'])assert.match(html,new RegExp(text));
  const after=measurement.receiptMeasurementAction(s,{receipt:rcv,settlementQuantity:'净重',reason:'按地磅净重结算',requestId:'AUD1-MR-1'},reviewer);
  assert.equal(after.docs[rcv].measurementReview.status,'已复核');assert.equal(after.docs[rcv].measurementResult.结算量,10.2);
  assert.ok(after.events.some(e=>e.document===rcv&&/计量复核/.test(e.action)),'复核结论留审计');
  assert.equal(measurement.receiptMeasurementAction(after,{receipt:rcv,settlementQuantity:'净重',reason:'按地磅净重结算',requestId:'AUD1-MR-1'},reviewer),after,'同一请求重复提交不重复办理');
  assert.match(renderPanel('ReceiptMeasurementPanel',{state:after,user:reviewer,document:after.docs[rcv]}),/已复核/);
  // WP-04 R2: the page is main.jsx and the files split from it (helpers/source-ast.mjs pageTree/pageSource).
  assert.match(pageSource(),/<ReceiptMeasurementPanel /,'收货单详情渲染计量复核入口');
});

// ---------------------------------------------------------------- AUD-1-purchase-warehouse-8（PUR-17 页面入口，U19 / §14.5）
function countScenario(){
  let s=seed(modules);const base=s.batches.find(b=>b.id==='RM20260901'),lot={...structuredClone(base),id:'AUD1-U19-LOT',qty:100,cost:200000};delete lot.ranges;delete lot.rangeEnd;s.batches.push(lot);prepareStock(s,lot);
  const made=create(s,modules,'COUNT',maker),k=made.id;s=made.s;
  s=saveCountForReview(s,modules,k,{fields:{盘点范围:'U19',差异原因:'U19',定额损耗:1},lines:[{id:'L1',batch:lot.id,location:lot.location,actual:98,reason:'短少'}]},maker);
  return {s:act(act(act(s,k,'submit',maker),k,'approve',reviewer),k,'execute',executor),k};
}
test('AUD-1-purchase-warehouse-8 PUR-17 U19: 超定额损失审批有页面入口：工作台列示待审批，独立审核员在盘点单详情批准',()=>{
  const {s,k}=countScenario();const d=s.docs[k];
  assert.equal(d.excessLoss?.status,'待损失审批');
  assert.equal(typeof controls.countLossBlock,'function','超定额损失审批须有岗位判断，供页面入口使用');
  assert.equal(controls.countLossBlock(s,d,reviewer),'');
  assert.match(controls.countLossBlock(s,d,maker),/独立/);assert.match(controls.countLossBlock(s,d,executor),/独立/);
  const queue=workbenchQueues(s,reviewer,'warehouse').find(q=>q.key==='countLossApprovals');
  assert.ok(queue?.rows.some(r=>r.id===k&&r.action==='损失审批'),'工作台须列示待损失审批的盘点');
  const html=renderPanel('CountLossPanel',{state:s,user:reviewer,document:d});
  for(const text of ['超定额','待损失审批','1901','>批 ?准<'])assert.match(html,new RegExp(text));
  const after=controls.countLossAction(s,'approve',{count:k,classification:'正常损失',reason:'盘点复核确认的自然损耗超定额部分'},reviewer);
  assert.equal(after.docs[k].excessLoss.status,'已批准损失');
  assert.match(renderPanel('CountLossPanel',{state:after,user:reviewer,document:after.docs[k]}),/已批准损失/);
  // WP-04 R2: the page is main.jsx and the files split from it (helpers/source-ast.mjs pageTree/pageSource).
  assert.match(pageSource(),/<CountLossPanel /,'盘点单详情渲染损失审批入口');
});

// ---------------------------------------------------------------- AUD-1-purchase-warehouse-3（UI-06 遗留，U07）
test('AUD-1-purchase-warehouse-3 UI-06 U07: 付款单批准后记账员保存银行结果被拒绝，出纳（执行员）可以登记',()=>{
  let s=seed(modules);const pay=Object.values(s.docs).find(d=>d.code==='PAY');
  s=withReceiptEvidence(s,modules,pay.id);s=approveAll(act(s,pay.id,'submit',maker),pay.id);
  assert.equal(s.docs[pay.id].status,'已批准');
  assert.equal(poster.role,'记账员');
  assert.throws(()=>save(s,modules,pay.id,{fields:{银行结果:'成功'}},poster),/银行结果只由出纳/);
  assert.equal(save(s,modules,pay.id,{fields:{银行结果:'成功'}},executor).docs[pay.id].fields['银行结果'],'成功');
});

// ---------------------------------------------------------------- AUD-1-purchase-warehouse-4（U2SRC-R3-01，U14）
const published=(org,row)=>{const next={version:1,status:'有效',effective:'2026-01-01',org,maker:'u5',reviewer:'u2',publisher:'u5',history:[],contractVersion:1,scope:{},attachments:[],sourceKind:'演示资料',sourceConfirmed:false,evidence:'TEST批准依据',...row};next.approvedFingerprint=configurationFingerprint(next);next.publishedFingerprint=next.approvedFingerprint;return next;};
test('AUD-1-purchase-warehouse-4 U2SRC-02 U14: 即使发布了通用“袋”换算规则，价格政策计价单位也不能是袋',()=>{
  const org='企业甲',route=published(org,{id:'CFG-ROUTE',type:'approval',key:'PRICE-EXCEPTION',name:'价格例外独立审批',content:{steps:['u2','u4'],threshold:0,makerCannotReview:true}});
  const content={scenario:'采购',comparisonSources:['报价','合同','价目'],sameCurrency:true,sameTaxBasis:true,costSource:'批准采购基准价',costVersion:'PV1',referencePrice:20,referenceCost:0,maxDeviationPercent:10,minimumMarginPercent:0,exceptionReasonRequired:true,approvalRoute:'PRICE-EXCEPTION',basis:'采购偏离控制',priceUnit:'袋'};
  const units=[['kg',1],['袋',25]].map(([unit,factor],i)=>published(org,{id:'CFG-U'+i,type:'unit',key:'*:'+unit,name:unit,content:{item:'*',unit,base:'kg',factor,precision:6}}));
  const s={organization:org,accessDate:'2026-09-30',configuration:[route,published(org,{id:'CFG-PRICE-P',type:'pricePolicy',key:'采购',name:'采购价格政策',content}),...units],docs:{},contracts:[],contractStops:[],published:[],events:[],batches:[],revision:0,sequences:{}};
  assert.throws(()=>validatePricePolicy(s,s.configuration.find(r=>r.type==='pricePolicy')),/价格政策计价单位不能是袋/);
  const perTonne=structuredClone(s);perTonne.configuration.find(r=>r.type==='pricePolicy').content.priceUnit='kg';
  assert.equal(validatePricePolicy(perTonne,perTonne.configuration.find(r=>r.type==='pricePolicy')),true,'通用计量单位照常通过');
});

// ---------------------------------------------------------------- AUD-1-purchase-warehouse-5（PY02）
test('AUD-1-purchase-warehouse-5 PY02: 批准后供应商核验账户版本变化，执行原银行指令前重查并拦截',()=>{
  let s=withAccountingPartners(seed(modules),[['演练供方','供应商']]);const partner=accountingPartnerReference(s,'演练供方','供应商');
  const bp=()=>s.published.find(p=>p.code==='BP'&&p.fields['主体名称']==='演练供方');bp().fields['账户版本']='V1';
  s.payables.push({id:'AP-AUD1',source:'AP-AUD1-SRC',invoiceId:'INV-AUD1',supplier:'演练供方',amount:10000,open:10000,currency:'CNY',org:s.organization,date:'2026-09-25',...partner});
  s=treasuryAction(s,'createPayment',{number:'AUD1-PAY',party:'演练供方',amount:10000,allocations:[{payable:'AP-AUD1',amount:10000}],date:'2026-09-28'},maker);
  const instruction=s.paymentInstructions.at(-1).id;assert.equal(s.paymentInstructions.at(-1).accountVersion,'V1');
  s=treasuryAction(s,'approve',{instruction},reviewer);
  const changed=structuredClone(s);changed.published.push({...structuredClone(bp()),source:'BP-AUD1-V9',fields:{...bp().fields,账户版本:'AUD-ACCT-V9'}});
  const send=state=>treasuryAction(state,'result',{instruction,result:'成功',eventId:'AUD1-BANK-1',date:'2026-09-28'},executor);
  assert.throws(()=>send(changed),/收款账户版本已变化.*F-PAY-N05/);
  assert.equal(changed.cashEvents.filter(e=>e.source===instruction).length,0);
  assert.equal(send(s).paymentInstructions.find(i=>i.id===instruction).status,'成功','版本未变时照常执行');
});

// ---------------------------------------------------------------- AUD-1-purchase-warehouse-6（U26 小数数量）
function decimalOutsourcing(sent,received,remaining,loss){
  let s=withOutsourcingTrustee(seed(modules),modules);const k='OUT-202609-0001',line=s.docs[k].lines[0];
  s=save(s,modules,k,{fields:{加工费:600,批准损耗:loss},lines:[{...line,sent,received,remaining,loss}]},maker);
  return {s:act(approveAll(act(s,k,'submit',maker),k),k,'execute',executor),k};
}
test('AUD-1-purchase-warehouse-6 U26: 委外数量为小数时按数量精度判断守恒，发出10.3＝收回10.1＋在外0.2 可执行',()=>{
  for(const [sent,received,remaining,loss] of [[10.3,10.1,0.2,0],[100,50.3,40.4,9.3]]){
    const {s,k}=decimalOutsourcing(sent,received,remaining,loss);
    assert.equal(s.docs[k].status,'委外在外',`${sent}=${received}+${remaining}+${loss}`);
    const line=s.docs[k].lines[0];assert.equal(s.batches.find(b=>b.id===line.outsideBatch).qty,remaining);
  }
  assert.throws(()=>decimalOutsourcing(10.3,10.1,0.1,0),/委外数量不守恒/,'真正不守恒的数量仍被拦截');
});
