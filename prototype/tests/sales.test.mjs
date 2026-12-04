import {prepareExistingMaterialCompliance,selectFixtureCompliance} from './helpers/compliance-fixture.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {seed,users,save,command,create} from '../src/erp-store.mjs';
import {demoSeed} from '../src/demo-state.mjs';
import {salesAction,salesAdjustmentAction,deliveryBalances} from '../src/domain/sales.mjs';
import {treasuryAction,fundBalance} from '../src/domain/treasury.mjs';
import {reconcileSubledgers,receivablesAt} from '../src/domain/ledger.mjs';
import {dashboardModel} from '../src/dashboard.mjs';
import {withShipmentGateRelease,withShipmentWeighingReview,withShipmentTrip} from './helpers/shipment-weighing-fixture.mjs';
const modules=JSON.parse(fs.readFileSync(new URL('../src/modules.json',import.meta.url)));
const [maker,reviewer,executor]=users;
function run(s,id){s=command(withShipmentTrip(s,modules,id,{prefix:'SALES'}),modules,id,'submit',maker);s=command(s,modules,id,'approve',reviewer);s=withShipmentWeighingReview(s,modules,id,{prefix:'SALES'});s=command(s,modules,id,'execute',executor);return s.docs[id]?.status==='待门岗复核'?withShipmentGateRelease(s,modules,id,{prefix:'SALES'}):s;}
function sale(s=demoSeed(modules)){const ship=s.docs[s.demoScenarios.sales.shipment],ar=s.receivables.find(a=>a.ship===ship.id);return {s,ship,ar};}
function invoice(s,qty=40,date='2026-09-26'){
  const {ship,ar}=sale(s);return salesAction(s,'invoice',{requestId:'INVOICE-1',number:'INV-SALES-1',customer:ar.customer,date,lines:[{shipment:ship.id,sourceLine:ship.lines[0].id,receivable:ar.id,qty,taxRate:13}]},maker);
}
function receiveReturn(s,qty=10,date='2026-09-27'){
  const {ship}=sale(s),newDoc=create(s,modules,'RET',maker);s=newDoc.s;s.docs[newDoc.id].date=date;
  s=save(s,modules,newDoc.id,{fields:{原发货单:ship.id,批次:ship.lines[0].batch,原因:"客户部分退回",处理方式:"退货复检",退款金额:9999},lines:[{id:'L1',batch:ship.lines[0].batch,sourceLine:ship.lines[0].id,qty,price:20}]},maker);
  return {s:run(s,newDoc.id),id:newDoc.id};
}
function adjust(s,kind,payload){
  s=salesAdjustmentAction(s,'request',{...payload,kind},maker);const request=s.salesAdjustmentRequests.find(row=>row.requestId===payload.requestId);
  if(request.status==='待审核')s=salesAdjustmentAction(s,'approve',{id:request.id,version:request.version},reviewer);
  const approved=s.salesAdjustmentRequests.find(row=>row.id===request.id);if(approved.status==='已批准')s=salesAdjustmentAction(s,'execute',{id:approved.id,version:approved.version},executor);
  return s;
}
test('F-SHIP-N08 gate rejection keeps delivery and revenue absent, then unload restores the original batch and outbound cost',()=>{
  const prerequisites=prepareExistingMaterialCompliance(seed(modules),{item:'生物多糖A',activity:'销售',date:'2026-09-25',use:'食品配料',market:'国内'});let s=prerequisites.s,order='SO-202609-0001';s=selectFixtureCompliance(s,order,{documents:[prerequisites.id],use:'食品配料',market:'国内'});s=save(s,modules,order,{lines:[{...s.docs[order].lines[0],qty:12}]},maker);s=run(s,order);
  const ship=Object.values(s.docs).find(d=>d.source===order&&d.code==='SHIP');s=selectFixtureCompliance(s,ship.id,{});
  s=withShipmentTrip(s,modules,ship.id,{prefix:'GATE-RETURN'});s=command(s,modules,ship.id,'submit',maker);s=command(s,modules,ship.id,'approve',reviewer);s=withShipmentWeighingReview(s,modules,ship.id,{prefix:'GATE-RETURN'});
  const batchId=ship.lines[0].batch,stock=()=>s.batches.find(row=>row.id===batchId),before={qty:stock().qty,cost:stock().cost,vouchers:s.vouchers.length};
  s=command(s,modules,ship.id,'execute',executor);const issued=s.docs[ship.id].lines[0].issuedCost;
  assert.equal(s.docs[ship.id].status,'待门岗复核');assert.equal(stock().qty,before.qty-12);assert.equal(stock().cost,before.cost-issued);
  assert.equal((s.deliveries||[]).length,0);assert.equal((s.receivables||[]).length,0);
  s=command(s,modules,ship.id,'returnShipmentGate',reviewer,{requestId:'GATE-REJECT-1',reason:'铅封号与出厂指令不一致',sealNumber:'SALES-SEAL-REJECT',reviewedAt:`${s.docs[ship.id].date}T10:40`});
  assert.equal(stock().qty,before.qty-12,'拒绝决定本身不提前改库存');
  s=command(s,modules,ship.id,'confirmShipmentUnloadReturn',executor,{requestId:'UNLOAD-1',reason:'按原批次、原数量卸回并复核交接'});
  assert.equal(s.docs[ship.id].status,'已取消');assert.equal(stock().qty,before.qty);assert.equal(stock().cost,before.cost);
  assert.equal((s.deliveries||[]).length,0);assert.equal((s.receivables||[]).length,0);assert.equal(s.vouchers.length,before.vouchers+2,'出库成本与冲回各保留一张凭证');
  assert.equal(command(s,modules,ship.id,'confirmShipmentUnloadReturn',executor,{requestId:'UNLOAD-1',reason:'按原批次、原数量卸回并复核交接'}).revision,s.revision,'重复卸回不重复入库');
});
test('customer delivery uses sales delivery permission while invoicing remains in finance',()=>{
  const prerequisites=prepareExistingMaterialCompliance(seed(modules),{item:'生物多糖A',activity:'销售',date:'2026-09-25',use:'食品配料',market:'国内'});let s=prerequisites.s;const order='SO-202609-0001';s=selectFixtureCompliance(s,order,{documents:[prerequisites.id],use:'食品配料',market:'国内'});s=save(s,modules,order,{lines:[{...s.docs[order].lines[0],qty:40}]},maker);s=run(s,order);
  const ship=Object.values(s.docs).find(d=>d.source===order&&d.code==='SHIP');s=selectFixtureCompliance(s,ship.id,{});s=run(s,ship.id);
  const payload={shipment:ship.id,requestId:'DELIVERY-OWNERSHIP',date:'2026-09-26',evidence:'客户签收回执',lines:[{sourceLine:ship.lines[0].id,qty:5}]};
  const deliveryUser={...executor,id:'warehouse-delivery',modules:['SHIP','DELIVERY'],operations:['read','execute']};
  assert.throws(()=>salesAction(s,'delivery',payload,{...executor,modules:['SALESFLOW'],operations:['execute']}),/功能授权/);
  assert.throws(()=>salesAction(s,'delivery',payload,{...deliveryUser,scope:'其他工厂'}),/授权组织/);
  const after=salesAction(s,'delivery',payload,deliveryUser);
  assert.equal(after.deliveries[0].shipment,ship.id);assert.equal(after.deliveries[0].lines[0].qty,5);
  const retried=salesAction(after,'delivery',payload,deliveryUser);
  assert.equal(retried.deliveries.length,after.deliveries.length);
  assert.throws(()=>salesAction(after,'delivery',{...payload,lines:[{...payload.lines[0],qty:4}]},deliveryUser),/重复销售请求内容不同/);
  assert.throws(()=>salesAction(s,'invoice',{invoice:'INVOICE-ACCESS-CHECK'},{...executor,modules:['SHIP','DELIVERY'],operations:['execute']}),/功能授权/);
});
test('shipment, signed delivery, partial recognition and sales invoice have separate balances',()=>{
  const prerequisites=prepareExistingMaterialCompliance(seed(modules),{item:'生物多糖A',activity:'销售',date:'2026-09-25',use:'食品配料',market:'国内'});let s=prerequisites.s,id='SO-202609-0001';s=selectFixtureCompliance(s,id,{documents:[prerequisites.id],use:'食品配料',market:'国内'});s=save(s,modules,id,{lines:[{...s.docs[id].lines[0],qty:40}]},maker);s=run(s,id);
  const ship=Object.values(s.docs).find(d=>d.source===id&&d.code==='SHIP');s=selectFixtureCompliance(s,ship.id,{});s=run(s,ship.id);
  const ar=Object.values(s.docs).find(d=>d.source===ship.id&&d.code==='AR');assert.throws(()=>run(s,ar.id),/实际交付/);
  s=salesAction(s,'delivery',{shipment:ship.id,requestId:'D1',date:'2026-09-25',evidence:'签收 20kg',lines:[{sourceLine:ship.lines[0].id,qty:20}]},executor);
  assert.equal(deliveryBalances(s,ship.id)[0].remaining,20);assert.throws(()=>run(s,ar.id),/超过已交付/);
  s=save(s,modules,ar.id,{fields:{收入金额:250}},maker);s=run(s,ar.id);
  assert.equal(s.receivables[0].open,25000);assert.equal(s.deliveries[0].recognized,25000);
  assert.equal(s.vouchers.filter(v=>v.type==='收入确认').length,1);assert.equal(s.batches.find(b=>b.id==='FG20260901').qty,160);
  assert.throws(()=>salesAction(s,'delivery',{shipment:ship.id,requestId:'D2',date:'2026-09-25',evidence:'重复量',lines:[{sourceLine:ship.lines[0].id,qty:21}]},executor),/超过已出库/);
});
test('partial sales invoicing adds tax once; return restores actual issued cost, credit reduces AR separately',()=>{
  let {s,ship}=sale();const beforeStock=s.batches.reduce((n,b)=>n+b.qty,0),beforeValue=s.batches.reduce((n,b)=>n+b.cost,0);s=invoice(s,20);
  assert.equal(s.receivables[0].amount,85200);assert.equal(s.receivables[0].open,55200);assert.equal(s.salesInvoices[0].tax,5200);
  assert.equal(s.batches.reduce((n,b)=>n+b.qty,0),beforeStock);assert.equal(s.vouchers.filter(v=>v.type==='收入确认'&&v.source===s.receivables[0].source).length,1);
  const returned=receiveReturn(s);s=returned.s;assert.equal(s.batches.at(-1).quality,'待检');assert.equal(s.batches.at(-1).cost,15000);
  assert.equal(s.batches.reduce((n,b)=>n+b.cost,0),beforeValue+15000);assert.equal(s.receivables[0].open,55200);
  const payload={requestId:'CREDIT-1',invoice:s.salesInvoices[0].id,return:returned.id,date:'2026-09-28',reason:'已签收退货红冲',lines:[{line:s.salesInvoices[0].lines[0].id,qty:10}]};
  s=adjust(s,'发票红冲',payload);s=adjust(s,'发票红冲',payload);
  assert.equal(s.salesCredits.length,1);assert.equal(s.receivables[0].amount,62600);assert.equal(s.receivables[0].open,32600);
  assert.ok(reconcileSubledgers(s,{includeUnposted:true}).every(r=>r.difference===0));
  assert.throws(()=>adjust(s,'发票红冲',{...payload,requestId:'CREDIT-2'}),/超过所选退货/);
});
test('paid invoice credit releases original receipt for refund and preserves September subledgers',()=>{
  let {s,ar}=sale();s=invoice(s);
  s=treasuryAction(s,'clear',{requestId:'REST-CLEAR',date:'2026-09-27',rows:[{receivable:ar.id,fund:'SIM-BANK-IN-001',amount:60400}]},maker);
  assert.equal(s.receivables[0].open,0);assert.equal(fundBalance(s,'SIM-BANK-IN-001').free,9600);
  const september=reconcileSubledgers(s,{includeUnposted:true}),returned=receiveReturn(s,10,'2026-10-02');s=returned.s;
  s=adjust(s,'发票红冲',{requestId:'OCT-CREDIT',invoice:s.salesInvoices[0].id,return:returned.id,date:'2026-10-03',reason:'次月部分退货',lines:[{line:s.salesInvoices[0].lines[0].id,qty:10}]});
  const october=dashboardModel(s,maker,{period:'2026-10'}),revenue=october.groups.flatMap(group=>group.metrics).find(item=>item.key==='recognized');
  const adjustment=s.salesAdjustments[0];
  assert.equal(adjustment.credit,s.salesCredits[0].id);
  assert.equal(october.asOf,'2026-10-03');
  assert.equal(revenue.value,-80);
  assert.deepEqual(revenue.rows.find(row=>row.id===adjustment.id)?.target,{code:'SALESFLOW',view:'L?source='+adjustment.id});
  assert.equal(s.receivables[0].open,0);assert.equal(fundBalance(s,'SIM-BANK-IN-001').free,32200);
  assert.equal(s.salesAdjustments[0].refundable,22600);assert.equal(receivablesAt(s,'2026-09')[0].amount,90400);
  assert.deepEqual(reconcileSubledgers(s,{includeUnposted:true}),september);
  assert.ok(reconcileSubledgers(s,{includeUnposted:true,period:'2026-10'}).every(r=>r.difference===0));
  s=treasuryAction(s,'createPayment',{number:'RETURN-REFUND',kind:'退款',fund:'SIM-BANK-IN-001',party:ar.customer,amount:22600,date:'2026-10-04',reason:'次月退货红冲后退回客户款',evidence:'OCT-CREDIT及原到账SIM-BANK-IN-001'},maker);
  const instruction=s.paymentInstructions.at(-1).id;s=treasuryAction(s,'approve',{instruction},reviewer);
  s=treasuryAction(s,'result',{instruction,eventId:'REFUND-SUCCESS',result:'成功',sequence:1,date:'2026-10-04'},executor);
  assert.equal(fundBalance(s,'SIM-BANK-IN-001').free,9600);assert.equal(s.funds[0].refunded,22600);
  assert.deepEqual(reconcileSubledgers(s,{includeUnposted:true}),september);
  assert.ok(reconcileSubledgers(s,{includeUnposted:true,period:'2026-10'}).every(r=>r.difference===0));
});
test('T12: sales credit cannot precede the receipt clearing it reverses or use an impossible date',()=>{
  let {s,ar}=sale();s=invoice(s);
  s=treasuryAction(s,'clear',{requestId:'T12-CLEAR',date:'2026-09-29',rows:[{receivable:ar.id,fund:'SIM-BANK-IN-001',amount:60400}]},maker);
  const original=JSON.stringify(s),payload={invoice:s.salesInvoices[0].id,reason:'退款前冲减原票',lines:[{line:s.salesInvoices[0].lines[0].id,qty:10}]};
  assert.throws(()=>adjust(s,'发票红冲',{...payload,requestId:'T12-BACKDATE',date:'2026-09-27'}),/不能早于被恢复的收款核销日期/);
  assert.throws(()=>adjust(s,'发票红冲',{...payload,requestId:'T12-INVALID',date:'2026-09-31'}),/业务日期不存在/);
  assert.equal(JSON.stringify(s),original);
  s=adjust(s,'发票红冲',{...payload,requestId:'T12-VALID',date:'2026-09-29'});
  assert.equal(s.cashMatches.filter(m=>m.receivable===ar.id).at(-1).reversals[0].date,'2026-09-29');
});
test('unbilled return settlement affects revenue and refund eligibility but never creates another stock receipt',()=>{
  const returned=receiveReturn(demoSeed(modules)),ar=returned.s.receivables[0],qty=returned.s.batches.at(-1).qty;
  let s=adjust(returned.s,'未开票退货结算',{requestId:'UR1',return:returned.id,receivable:ar.id,date:'2026-09-28',amount:200,reason:'未开票部分结算'});
  assert.equal(s.receivables[0].amount,60000);assert.equal(s.receivables[0].open,30000);assert.equal(s.batches.at(-1).qty,qty);
  assert.ok(reconcileSubledgers(s,{includeUnposted:true}).every(r=>r.difference===0));
  assert.throws(()=>adjust(s,'未开票退货结算',{requestId:'UR2',return:returned.id,receivable:ar.id,date:'2026-09-28',amount:1,reason:'超额'}),/超过已签收退货/);
});
test('sales revenue adjustments cannot bypass independent review and do not mutate balances before execution',()=>{
  let {s}=sale();s=invoice(s,20);const payload={requestId:'CONTROL-CREDIT',kind:'发票红冲',invoice:s.salesInvoices[0].id,date:'2026-09-28',reason:'客户折价经办依据',lines:[{line:s.salesInvoices[0].lines[0].id,qty:5}]};
  const before={amount:s.receivables[0].amount,open:s.receivables[0].open,credits:s.salesCredits?.length||0,vouchers:s.vouchers.length};
  assert.throws(()=>salesAction(s,'credit',payload,maker),/须通过申请、独立复核和执行流程/);
  s=salesAdjustmentAction(s,'request',payload,maker);const request=s.salesAdjustmentRequests[0];
  assert.deepEqual({amount:s.receivables[0].amount,open:s.receivables[0].open,credits:s.salesCredits?.length||0,vouchers:s.vouchers.length},before);
  assert.equal(request.status,'待审核');assert.equal(request.preview.net,10000);assert.equal(request.preview.tax,1300);
  assert.throws(()=>salesAdjustmentAction(s,'approve',{id:request.id,version:request.version},maker),/独立销售往来复核人/);
  s=salesAdjustmentAction(s,'approve',{id:request.id,version:request.version},reviewer);const approved=s.salesAdjustmentRequests[0];
  assert.deepEqual({amount:s.receivables[0].amount,open:s.receivables[0].open,credits:s.salesCredits?.length||0,vouchers:s.vouchers.length},before);
  s=salesAdjustmentAction(s,'execute',{id:approved.id,version:approved.version},executor);assert.equal(s.salesAdjustmentRequests[0].status,'已执行');assert.equal(s.salesCredits.length,1);assert.equal(s.receivables[0].amount,before.amount-11300);
  const repeated=salesAdjustmentAction(s,'execute',{id:approved.id,version:s.salesAdjustmentRequests[0].version},executor);assert.equal(repeated.salesCredits.length,1);
});
test('approved sales adjustment is blocked when the frozen invoice and receivable basis has changed',()=>{
  let {s}=sale();s=invoice(s,20);const base={kind:'发票红冲',invoice:s.salesInvoices[0].id,date:'2026-09-28',reason:'并行折价申请',lines:[{line:s.salesInvoices[0].lines[0].id,qty:5}]};
  s=salesAdjustmentAction(s,'request',{...base,requestId:'STALE-A'},maker);s=salesAdjustmentAction(s,'request',{...base,requestId:'STALE-B'},maker);
  for(const id of s.salesAdjustmentRequests.map(row=>row.id)){const row=s.salesAdjustmentRequests.find(item=>item.id===id);s=salesAdjustmentAction(s,'approve',{id,version:row.version},reviewer);}
  let first=s.salesAdjustmentRequests[0];s=salesAdjustmentAction(s,'execute',{id:first.id,version:first.version},executor);const second=s.salesAdjustmentRequests[1],snapshot=JSON.stringify(s);
  assert.throws(()=>salesAdjustmentAction(s,'execute',{id:second.id,version:second.version},executor),/偏离批准版本/);assert.equal(JSON.stringify(s),snapshot);
});
