import {prepareExistingMaterialCompliance,selectFixtureCompliance} from './helpers/compliance-fixture.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {seed,users,save,command} from '../src/erp-store.mjs';
import {salesAction} from '../src/domain/sales.mjs';
import {withShipmentGateRelease,withShipmentWeighingReview,withShipmentTrip} from './helpers/shipment-weighing-fixture.mjs';

const modules=JSON.parse(fs.readFileSync(new URL('../src/modules.json',import.meta.url)));
const [maker,reviewer,executor]=users;

function approved(s,id){
  s=command(withShipmentTrip(s,modules,id,{prefix:'REV'}),modules,id,'submit',maker);
  s=command(s,modules,id,'approve',reviewer);
  return s;
}

function shipmentWithPartialDelivery(){
  const prerequisites=prepareExistingMaterialCompliance(seed(modules),{item:'生物多糖A',activity:'销售',date:'2026-09-25',use:'食品配料',market:'国内'});
  let s=prerequisites.s,order='SO-202609-0001';
  s=selectFixtureCompliance(s,order,{documents:[prerequisites.id],use:'食品配料',market:'国内'});
  s=save(s,modules,order,{lines:[{...s.docs[order].lines[0],qty:40}]},maker);
  s=approved(s,order);
  s=command(s,modules,order,'execute',executor,{requestId:'REV-SHIP-SOURCE',quantities:{L1:40}});
  const shipment=Object.values(s.docs).find(d=>d.code==='SHIP'&&d.source===order).id;
  s=selectFixtureCompliance(s,shipment,{});
  s=approved(s,shipment);
  s=withShipmentWeighingReview(s,modules,shipment,{prefix:'REV'});
  s=command(s,modules,shipment,'execute',executor);
  s=withShipmentGateRelease(s,modules,shipment,{prefix:'REV'});
  s=salesAction(s,'delivery',{shipment,requestId:'REV-DELIVERY-1',date:'2026-09-25',evidence:'客户签收回执第一批',lines:[{sourceLine:s.docs[shipment].lines[0].id,qty:20}]},executor);
  const revenue=Object.values(s.docs).find(d=>d.code==='AR'&&d.source===shipment).id;
  return {s,shipment,revenue};
}

test('customer delivery rejects impossible business dates without changing state',()=>{
  const base=shipmentWithPartialDelivery(),before=structuredClone(base.s);
  assert.throws(()=>salesAction(base.s,'delivery',{shipment:base.shipment,requestId:'REV-BAD-DATE',date:'2026-09-31',evidence:'错误日期',lines:[{sourceLine:base.s.docs[base.shipment].lines[0].id,qty:1}]},executor),/业务日期不存在/);
  assert.deepEqual(base.s,before);
});

test('revenue cannot be submitted above the signed and unrecognized amount',()=>{
  let {s,revenue}=shipmentWithPartialDelivery();
  s=save(s,modules,revenue,{fields:{收入金额:500}},maker);
  const before=structuredClone(s);
  assert.throws(()=>command(s,modules,revenue,'submit',maker),/收入超过已交付未确认金额/);
  assert.deepEqual(s,before);
});

test('approved revenue amount and delivery allocation cannot be changed before execution',()=>{
  let {s,shipment,revenue}=shipmentWithPartialDelivery();
  s=save(s,modules,revenue,{fields:{收入金额:250}},maker);
  s=approved(s,revenue);
  assert.throws(()=>save(s,modules,revenue,{fields:{收入金额:300}},executor),/收入明细金额合计须等于本次收入金额|偏离送审批准版本/);
  s=salesAction(s,'delivery',{shipment,requestId:'REV-DELIVERY-2',date:'2026-09-26',evidence:'客户签收回执第二批',lines:[{sourceLine:s.docs[shipment].lines[0].id,qty:20}]},executor);
  s=command(s,modules,revenue,'execute',executor);
  assert.equal(s.receivables.find(row=>row.source===revenue).netAmount,25000);
  assert.equal(s.deliveries[0].recognized,25000);
  assert.equal(s.deliveries[1].recognized,0);
});

test('execution rechecks the frozen delivery balance when another approved document consumes it first',()=>{
  let {s,revenue}=shipmentWithPartialDelivery();
  const second='AR-REVENUE-COMPETING',draft=structuredClone(s.docs[revenue]);
  s.docs[second]={...draft,id:second,version:1,events:[],status:'草稿',approval:'未提交',execution:'未执行'};
  for(const id of [revenue,second]){
    s=save(s,modules,id,{fields:{收入金额:id===revenue?300:200}},maker);
    s=approved(s,id);
  }
  s=command(s,modules,revenue,'execute',executor);
  const before=structuredClone(s);
  assert.throws(()=>command(s,modules,second,'execute',executor),/收入超过已交付未确认金额|偏离送审批准版本/);
  assert.deepEqual(s,before);
  assert.equal(s.receivables.length,1);
});

test('contract asset cannot bypass request, independent approval and execution from the income document',()=>{
  let {s,revenue}=shipmentWithPartialDelivery();
  s=save(s,modules,revenue,{fields:{收入金额:250,收款权:'附条件合同资产'}},maker);
  s=approved(s,revenue);
  s=command(s,modules,revenue,'execute',executor);
  assert.equal(s.receivables.find(row=>row.source===revenue).type,'附条件合同资产');
  const before=structuredClone(s);
  assert.throws(()=>command(s,modules,revenue,'uncondition',reviewer,{reason:'客户验收完成',date:'2026-09-26'}),/须经申请、独立审批和执行/);
  assert.deepEqual(s,before);
});
