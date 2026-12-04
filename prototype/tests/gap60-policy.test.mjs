import {withAssetAcceptance,acceptedDirectAsset} from './helpers/asset-acceptance-fixture.mjs';
import {withBusinessSubmissionEvidence,withAllocationOriginal} from './helpers/business-acceptance-fixture.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {seed,users,save,create,command} from '../src/erp-store.mjs';
import {registerPurchaseInvoice,invoiceMatchAction} from '../src/domain/purchasing.mjs';
import {prepareStock} from '../src/domain/inventory.mjs';
import {treasuryAction} from '../src/domain/treasury.mjs';
import {assetAction} from '../src/domain/assets.mjs';
import {withPrepaymentSource} from './helpers/prepayment-source-fixture.mjs';
import {prepareExistingMaterialCompliance,selectFixtureCompliance} from './helpers/compliance-fixture.mjs';
import {capturePartnerReference} from '../src/domain/partner-identity.mjs';
// G-GAP-60 policy items: while an enterprise policy is open the prototype keeps the conservative block the flow text
// already states, and never stands in a default for the decision. Each case was an action that went through before.
const modules=JSON.parse(fs.readFileSync(new URL('../src/modules.json',import.meta.url)));
const [maker,reviewer,executor]=users;const id=c=>c+'-202609-0001';
const cmd=(s,k,t,u=executor,v={})=>command(s,modules,k,t,u,v);
const run=(s,k)=>{s=withBusinessSubmissionEvidence(s,modules,k);if(s.docs[k]?.code==='PLAN')s=cmd(s,k,'calculateMRP',maker);return cmd(withAssetAcceptance(cmd(cmd(s,k,'submit',maker),k,'approve',reviewer),k),k,'execute');}; /* WP-FIX CST-10 调用方式调整：直接转固须先由独立执行人登记验收和可使用依据 */

test('GAP60-POL-1: one source event is allocated once and an approved estimate never invents a supplier payable (F-ALLOC-N05)',()=>{
  let s=run(seed(modules),id('PLAN'));const first=id('ALLOC');
  s=save(s,modules,first,{fields:{费用来源类型:'批准预估',费用池:700,来源事件:'电费发票-2026-09'},lines:[{id:'L1',object:id('PLAN'),driver:1,amount:700}]},maker);s=run(s,first);
  const made=create(s,modules,'ALLOC',maker);let t=save(made.s,modules,made.id,{fields:{期间:'2026-09',成本对象:s.docs[first].fields.成本对象,费用来源类型:'批准预估',费用池:700,来源事件:'电费发票-2026-09'},lines:[{id:'L1',object:id('PLAN'),driver:1,amount:700}]},maker);
  t=withAllocationOriginal(t,made.id);assert.throws(()=>cmd(t,made.id,'submit',maker),/来源事件|重复/,'同一来源事件不能再分配一次');
  t=save(t,modules,made.id,{fields:{来源事件:'蒸汽分表-2026-09'}},maker);t=withAllocationOriginal(t,made.id,{refresh:true});assert.equal(run(t,made.id).docs[made.id].status,'已完成','另一来源照常分配');
  assert.equal(s.payables.some(p=>p.source===first),false,'批准预估只形成暂估凭证，不形成供应商应付');
  assert.equal(s.vouchers.find(v=>v.source===first)?.lines.some(line=>line.account==='220201 应付暂估'),true);
});

test('GAP60-POL-2: a released plan whose product master was deactivated is not released (P-XD-04 keeps the block until decided)',()=>{
  let s=seed(modules);const plan=id('PLAN');s=cmd(s,plan,'calculateMRP',maker);s=cmd(cmd(s,plan,'submit',maker),plan,'approve',reviewer);
  const product=Object.values(s.docs).find(d=>d.code==='MD'&&d.fields['产品']===s.docs[plan].fields['产品']&&d.status==='已完成');
  assert.ok(product,'种子数据有该产品的物料主数据');
  s=cmd(s,product.id,'deactivate',reviewer,{reason:'产品停产',date:'2026-09-30'});
  assert.throws(()=>cmd(s,plan,'execute'),/停用|主数据/);assert.equal(s.workOrders[plan],undefined);
});

function receiptFixture(currency){
  const s=seed(modules),rid='R-'+currency,rate=currency==='USD'?7:1;
  s.docs[rid]={id:rid,code:'RCV',status:'已完成',org:s.organization,date:'2026-09-25',fields:{供应商:'东海原料供应有限公司',汇率:rate,币种:currency},lines:[{id:'L1',batch:rid+'-B',item:'葡萄糖',unit:'kg',qty:10,price:20,receiptValue:20000*rate}]};
  capturePartnerReference(s,s.docs[rid]);
  const b={id:rid+'-B',item:'葡萄糖',qty:10,unit:'kg',org:s.organization,quality:'待检',cost:20000*rate};s.batches.push(b);prepareStock(s,b);s.estimates.push({source:rid,amount:20000*rate,open:20000*rate});
  return {s,rid};
}
test('GAP60-POL-3: a foreign-currency payable is not paid by a CNY instruction while instruction currency is open (P-FIN-02)',()=>{
  let {s,rid}=receiptFixture('USD');
  const d={id:'INV-USD',org:s.organization,date:'2026-09-28',maker:maker.id,fields:{发票号:'INV-USD',供应商:'东海原料供应有限公司',发票金额:'',汇率:7,币种:'USD'},lines:[{id:'L1',item:'葡萄糖',unit:'kg',qty:10,price:20,tax:0}]};
  s.docs[d.id]=d;const invoice=registerPurchaseInvoice(s,d);
  s=invoiceMatchAction(s,{invoice:invoice.id,requestId:'M-USD',allocations:[{invoiceLine:'L1',receipt:rid,receiptLine:'L1',qty:10}]},executor);
  const payable=s.payables.find(p=>p.invoiceId===invoice.id);assert.equal(payable.currency,'USD','应付记录币种');
  assert.throws(()=>treasuryAction(s,'createPayment',{number:'POL3-PAY',party:payable.supplier,amount:payable.open,allocations:[{payable:payable.id,amount:payable.open}],date:'2026-09-30'},maker),/外币应付|P-FIN-02/);
});

test('GAP60-POL-4: an invoice for a receipt line with a completed settlement must cite that settlement; a blank version does not bypass it',()=>{
  let {s,rid}=receiptFixture('CNY');
  s.docs['SET-4W']={id:'SET-4W',code:'SET',status:'已完成',org:s.organization,date:'2026-09-25',fields:{收货单:rid,供应商:'东海原料供应有限公司',币种:'CNY',汇率:1},lines:[{id:'S1',receiptLine:'L1',item:'葡萄糖',unit:'kg',qty:2,price:20,adjust:10}],settlementResult:{rows:[{receiptLine:'L1',qty:2,price:20,net:3000,tax:0}]}};
  const ap=setField=>({id:'AP-'+(setField||'BLANK'),code:'AP',status:'待审核',org:s.organization,date:'2026-09-28',maker:maker.id,fields:{发票号:'INV-'+(setField||'BLANK'),供应商:'东海原料供应有限公司',实收单:rid,结算版本:setField,发票金额:'',汇率:1,币种:'CNY'},lines:[{id:'I1',item:'葡萄糖',unit:'kg',qty:10,price:25,tax:0,discount:0,source:rid,receiptLine:'L1'}]});
  const blank=structuredClone(s),d=ap('');blank.docs[d.id]=d;const invoice=registerPurchaseInvoice(blank,d);
  assert.throws(()=>invoiceMatchAction(blank,{invoice:invoice.id,requestId:'M-BLANK',allocations:[{invoiceLine:'I1',receipt:rid,receiptLine:'L1',qty:10}]},executor),/结算版本/,'空结算版本不能绕过已完成的结算');
  const cited=structuredClone(s),e=ap('SET-4W');cited.docs[e.id]=e;const invoice2=registerPurchaseInvoice(cited,e);
  assert.throws(()=>invoiceMatchAction(cited,{invoice:invoice2.id,requestId:'M-SET',allocations:[{invoiceLine:'I1',receipt:rid,receiptLine:'L1',qty:10}]},executor),/批准余额/,'引用结算版本时按批准数量匹配');
});

test('F-AP-N04: without a settlement version, unconfigured tolerance is zero and a receipt/invoice variance is held',()=>{
  let {s,rid}=receiptFixture('CNY');
  const d={id:'AP-ZERO-TOL',code:'AP',status:'待审核',org:s.organization,date:'2026-09-28',maker:maker.id,fields:{发票号:'INV-ZERO-TOL',供应商:'东海原料供应有限公司',实收单:rid,结算版本:'',发票金额:'',汇率:1,币种:'CNY'},lines:[{id:'I1',item:'葡萄糖',unit:'kg',qty:10,price:25,tax:0,discount:0,source:rid,receiptLine:'L1'}]};
  s.docs[d.id]=d;const invoice=registerPurchaseInvoice(s,d);
  const next=invoiceMatchAction(s,{invoice:invoice.id,requestId:'M-ZERO-TOL',allocations:[{invoiceLine:'I1',receipt:rid,receiptLine:'L1',qty:10}]},executor);
  assert.equal(next.purchaseMatchExceptions.at(-1).status,'待差异处理');
  assert.equal(next.purchaseMatchExceptions.at(-1).tolerance,0);
  assert.equal(next.purchaseMatchExceptions.at(-1).differences[0].netDifference,5000);
  assert.equal(next.payables.some(row=>row.invoiceId===invoice.id),false,'价差复核前不生成应付');
  assert.equal(next.vouchers.some(row=>row.source===invoice.id),false,'价差复核前不生成凭证');
});

test('GAP60-POL-5: a registered scale whose calibration lapsed cannot evidence a weighbridge ticket (F-RM-N05)',()=>{
  let s=seed(modules);const order=id('SO'),resource=id('RM'),source=s.docs[order],prepared=prepareExistingMaterialCompliance(s,{item:source.lines[0].item,activity:'销售',date:source.date,use:source.fields['用途'],market:source.fields['目标市场'],code:'TEST-POL5'});s=prepared.s;
  // Valid when published (F-RM-N03 refuses an expired one), lapsed by the time of weighing.
  s=save(s,modules,resource,{fields:{资源名称:'SCALE-OUT-01',资源类型:'器具',容积:60000,容量单位:'kg',允许物料:'地磅',检定有效期:'2026-09-26',检定证书号:'CERT-SCALE-001',标定版本:'CAL-V1'}},maker);
  s=cmd(cmd(s,resource,'submit',maker),resource,'approve',reviewer);
  assert.throws(()=>cmd(s,resource,'execute'),/独立计量复核/);
  s=cmd(s,resource,'reviewCalibration',reviewer,{requestId:'RM-CAL-1',reason:'证书、有效期与标定版本一致'});
  s=cmd(s,resource,'execute');
  s=save(s,modules,order,{lines:[{...s.docs[order].lines[0],qty:40}]},maker);s=selectFixtureCompliance(s,order,{documents:[prepared.id],use:s.docs[order].fields['用途'],market:s.docs[order].fields['目标市场']});s=cmd(cmd(s,order,'submit',maker),order,'approve',reviewer);
  s=cmd(s,order,'execute',executor,{requestId:'SHIP-SOURCE-40',quantities:{L1:40}});
  const shipment=Object.values(s.docs).find(d=>d.code==='SHIP'&&d.source===order).id;s=save(s,modules,shipment,{fields:{车次:'陕A-TEST-01'}},maker);s=selectFixtureCompliance(s,shipment,{use:s.docs[shipment].fields['用途'],market:s.docs[shipment].fields['适用市场']||s.docs[shipment].fields['目标市场']});s=cmd(cmd(s,shipment,'submit',maker),shipment,'approve',reviewer);
  const weigh=scale=>save(s,modules,shipment,{fields:{磅单号:'WB-SHIP-001',地磅编号:scale,毛重时间:'2026-09-27T10:00',毛重:65,皮重时间:'2026-09-27T10:30',皮重:25,出厂复核依据:'门岗车辆、铅封与出库指令已核对'},lines:s.docs[shipment].lines.map(line=>({...line,weight:40}))},executor);
  assert.throws(()=>cmd(weigh('SCALE-OUT-01'),shipment,'submitShipmentWeighing',executor,{requestId:'W1',reason:'核对'}),/检定有效期/);
  assert.throws(()=>cmd(weigh('SCALE-UNREGISTERED'),shipment,'submitShipmentWeighing',executor,{requestId:'W2',reason:'核对'}),/没有已发布的计量资源档案/);
});

test('GAP60-POL-6: a supplier payment carries the account version current at request; a changed version stops approval (F-PAY-N05)',()=>{
  let s=run(seed(modules),id('PLAN'));const allocation=id('ALLOC');
  // A goods payable from a matched invoice is what FUNDS pays; take the supplier of the seed's purchase receipt.
  let {s:t,rid}=receiptFixture('CNY');
  const d={id:'INV-ACC',org:t.organization,date:'2026-09-28',maker:maker.id,fields:{发票号:'INV-ACC',供应商:'东海原料供应有限公司',发票金额:'',汇率:1,币种:'CNY'},lines:[{id:'L1',item:'葡萄糖',unit:'kg',qty:10,price:20,tax:0}]};
  t.docs[d.id]=d;const invoice=registerPurchaseInvoice(t,d);t=invoiceMatchAction(t,{invoice:invoice.id,requestId:'M-ACC',allocations:[{invoiceLine:'L1',receipt:rid,receiptLine:'L1',qty:10}]},executor);
  const payable=t.payables.find(p=>p.invoiceId===invoice.id),party=payable.supplier;
  t.published.push({source:'BP-ACC-V1',code:'BP',org:t.organization,status:'有效',partnerId:payable.partnerId,fields:{主体名称:party,角色标签:'供应商',账户版本:'ACC-V1'},lines:[]});
  t=treasuryAction(t,'createPayment',{number:'POL6-PAY',party,amount:payable.open,allocations:[{payable:payable.id,amount:payable.open}],date:'2026-09-30'},maker);
  const instruction=t.paymentInstructions.at(-1);assert.equal(instruction.accountVersion,'ACC-V1');
  const changed=structuredClone(t);changed.published.push({source:'BP-ACC-V2',code:'BP',org:t.organization,status:'有效',partnerId:payable.partnerId,fields:{主体名称:party,角色标签:'供应商',账户版本:'ACC-V2'},lines:[]});
  assert.throws(()=>treasuryAction(changed,'approve',{instruction:instruction.id},reviewer),/账户版本已变化/);
  assert.equal(treasuryAction(t,'approve',{instruction:instruction.id},reviewer).paymentInstructions.find(i=>i.id===instruction.id).status,'已批准','版本未变时照常批准');
  assert.ok(s.docs[allocation],'种子数据完整');
});

test('GAP60-POL-7: while the original payment result is unknown, a new payment of the same payable stops at submission (F-PAY-X4)',()=>{
  let {s,rid}=receiptFixture('CNY');
  const d={id:'INV-D7',org:s.organization,date:'2026-09-28',maker:maker.id,fields:{发票号:'INV-D7',供应商:'东海原料供应有限公司',发票金额:'',汇率:1,币种:'CNY'},lines:[{id:'L1',item:'葡萄糖',unit:'kg',qty:10,price:20,tax:0}]};
  s.docs[d.id]=d;const invoice=registerPurchaseInvoice(s,d);s=invoiceMatchAction(s,{invoice:invoice.id,requestId:'M-D7',allocations:[{invoiceLine:'L1',receipt:rid,receiptLine:'L1',qty:10}]},executor);
  const payable=s.payables.find(p=>p.invoiceId===invoice.id);
  s=treasuryAction(s,'createPayment',{number:'D7-ORIGINAL',party:payable.supplier,amount:5000,allocations:[{payable:payable.id,amount:5000}],date:'2026-09-29'},maker);
  const original=s.paymentInstructions.at(-1).id;s=treasuryAction(s,'approve',{instruction:original},reviewer);
  s=treasuryAction(s,'result',{instruction:original,eventId:'D7-UNKNOWN',result:'结果未知',sequence:1,date:'2026-09-29'},executor);
  assert.equal(s.paymentInstructions.find(i=>i.id===original).status,'结果未知');
  const made=create(s,modules,'PAY',maker);
  const t=save(made.s,modules,made.id,{fields:{付款性质:'应付款',来源单:payable.id,供应商:payable.supplier,申请金额:50,银行指令:'D7-SECOND'},lines:[{id:'L1',source:payable.id,amount:50,due:'2026-09-30'}]},maker);
  assert.throws(()=>cmd(t,made.id,'submit',maker),/原付款结果未知/,'送审即拦截，不等到执行');
});

test('GAP60-POL-8: a repeated asset disposal execution with the same request returns the recorded result and disposes once',()=>{
  let s=seed(modules);const fa=id('FA');s=run(s,fa);const card=s.assetCards.find(a=>a.source===fa);
  s=assetAction(s,'depreciate',{period:'2026-09'},executor);
  s=assetAction(s,'request',{asset:card.id,kind:'处置',reason:'设备报废，清理收入另行登记',date:'2026-09-30'},maker);const request=s.assetRequests.at(-1).id;
  s=assetAction(s,'approve',{request},reviewer);s=assetAction(s,'execute',{request,requestId:'DISPOSE-1'},executor);
  const vouchers=s.vouchers.length;assert.equal(s.assetCards.find(a=>a.id===card.id).status,'已处置');
  assert.equal(assetAction(s,'execute',{request,requestId:'DISPOSE-1'},executor),s,'同一请求重放原结果');
  assert.throws(()=>assetAction(s,'execute',{request,requestId:'DISPOSE-2'},executor),/已批准/,'另一请求不得再次执行');
  assert.equal(s.vouchers.length,vouchers);
});

test('GAP60-POL-9: a workbench prepayment names an approved order or contract and stays within its unpaid amount (P-FIN-01 open)',()=>{
  let s=seed(modules);const supplier='东海原料供应有限公司';
  assert.throws(()=>treasuryAction(s,'createPayment',{number:'PRE-NOSRC',kind:'预付',party:supplier,amount:99999900,date:'2026-09-29'},maker),/来源|P-FIN-01/,'无来源预付被拒');
  const source=withPrepaymentSource(s,supplier,300000);
  assert.throws(()=>treasuryAction(s,'createPayment',{number:'PRE-OTHER',kind:'预付',party:'其他供方',amount:1000,date:'2026-09-29',prepaymentSource:source},maker),/同一供应商/);
  s=treasuryAction(s,'createPayment',{number:'PRE-1',kind:'预付',party:supplier,amount:200000,date:'2026-09-29',prepaymentSource:source},maker);
  assert.equal(s.paymentInstructions.at(-1).prepaymentSource,source);
  assert.throws(()=>treasuryAction(s,'createPayment',{number:'PRE-2',kind:'预付',party:supplier,amount:100001,date:'2026-09-29',prepaymentSource:source},maker),/未付余额 1000\.00/,'在途预付占用来源余额');
  assert.equal(treasuryAction(s,'createPayment',{number:'PRE-3',kind:'预付',party:supplier,amount:100000,date:'2026-09-29',prepaymentSource:source},maker).paymentInstructions.length,s.paymentInstructions.length+1,'余额内照常申请');
  const first=s.paymentInstructions.at(-1).id;
  s=treasuryAction(s,'cancel',{instruction:first,reason:'合同付款计划取消'},maker);
  assert.equal(s.paymentInstructions.find(i=>i.id===first).status,'已取消');
  assert.doesNotThrow(()=>treasuryAction(s,'createPayment',{number:'PRE-4',kind:'预付',party:supplier,amount:300000,date:'2026-09-29',prepaymentSource:source},maker),'尚未发送的预付款取消后应释放全部来源额度');
});
