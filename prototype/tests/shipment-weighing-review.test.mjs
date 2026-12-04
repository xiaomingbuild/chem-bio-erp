import {prepareExistingMaterialCompliance,selectFixtureCompliance} from './helpers/compliance-fixture.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {seed,users,save,command} from '../src/erp-store.mjs';
import {withRegisteredScale,withShipmentGateRelease,withShipmentTrip} from './helpers/shipment-weighing-fixture.mjs';

const modules=JSON.parse(fs.readFileSync(new URL('../src/modules.json',import.meta.url)));
const [maker,reviewer,executor]=users;

function approvedShipment(){
  const prerequisites=prepareExistingMaterialCompliance(seed(modules),{item:'生物多糖A',activity:'销售',date:'2026-09-25',use:'食品配料',market:'国内'});
  let s=prerequisites.s,order='SO-202609-0001';
  s=selectFixtureCompliance(s,order,{documents:[prerequisites.id],use:'食品配料',market:'国内'});
  s=save(s,modules,order,{lines:[{...s.docs[order].lines[0],qty:40}]},maker);
  s=command(s,modules,order,'submit',maker);
  s=command(s,modules,order,'approve',reviewer);
  s=command(s,modules,order,'execute',executor,{requestId:'SHIP-SOURCE-40',quantities:{L1:40}});
  const shipment=Object.values(s.docs).find(d=>d.code==='SHIP'&&d.source===order).id;
  s=selectFixtureCompliance(s,shipment,{});
  s=command(withShipmentTrip(s,modules,shipment,{prefix:'WEIGH'}),modules,shipment,'submit',maker);
  s=command(s,modules,shipment,'approve',reviewer);
  s=withRegisteredScale(s,'SCALE-OUT-01',{date:'2026-09-25'});
  s=save(s,modules,shipment,{fields:{
    磅单号:'WB-SHIP-001',地磅编号:'SCALE-OUT-01',毛重时间:'2026-09-25T10:00',毛重:65,
    皮重时间:'2026-09-25T10:30',皮重:25,出厂复核依据:'门岗车辆、铅封与出库指令已核对'
  },lines:s.docs[shipment].lines.map(line=>({...line,weight:40}))},executor);
  return {s,shipment};
}

function submitReview(s,shipment,requestId='SHIP-WEIGH-SUBMIT-1'){
  return command(s,modules,shipment,'submitShipmentWeighing',executor,{requestId,reason:'磅单、车辆、批次和实重已核对'});
}

function approveReview(s,shipment,requestId='SHIP-WEIGH-REVIEW-1'){
  return command(s,modules,shipment,'reviewShipmentWeighing',reviewer,{requestId,reason:'毛皮净重、逐行实重和出厂依据复核一致',reviewedAt:'2026-09-25T10:35'});
}

test('generic shipment approval cannot deduct inventory before independent weighing review',()=>{
  const {s,shipment}=approvedShipment(),before=structuredClone(s);
  assert.throws(()=>command(s,modules,shipment,'execute',executor),/装车计量独立复核/);
  assert.deepEqual(s,before);
  assert.equal(s.batches.find(batch=>batch.id==='FG20260901').qty,200);
});

test('shipment weighing submission rejects missing ticket, impossible time order and net-weight mismatch',()=>{
  let {s,shipment}=approvedShipment();
  let invalid=save(s,modules,shipment,{fields:{磅单号:''}},executor);
  assert.throws(()=>submitReview(invalid,shipment),/磅单号/);
  invalid=save(s,modules,shipment,{fields:{皮重时间:'2026-09-25T09:59'}},executor);
  assert.throws(()=>submitReview(invalid,shipment),/皮重时间不能早于毛重时间/);
  invalid=save(s,modules,shipment,{fields:{毛重:66}},executor);
  assert.throws(()=>submitReview(invalid,shipment),/毛重减皮重/);
});

test('loader submits, independent reviewer confirms, then warehouse executes one sales issue',()=>{
  let {s,shipment}=approvedShipment();
  s=submitReview(s,shipment);
  const samePerson={...reviewer,id:executor.id,name:executor.name};
  assert.throws(()=>command(s,modules,shipment,'reviewShipmentWeighing',samePerson,{requestId:'SELF-REVIEW',reason:'自审',reviewedAt:'2026-09-25T10:35'}),/不同于经办人与装车提交人/);
  s=approveReview(s,shipment);
  s=command(s,modules,shipment,'execute',executor);
  assert.equal(s.docs[shipment].status,'待门岗复核');
  assert.equal(s.batches.find(batch=>batch.id==='FG20260901').qty,160);
  assert.equal(Object.values(s.docs).filter(row=>row.code==='AR'&&row.source===shipment).length,1);
  const repeated=command(s,modules,shipment,'execute',executor);
  assert.deepEqual(repeated,s);
  s=withShipmentGateRelease(s,modules,shipment,{prefix:'WEIGH'});
  assert.equal(s.docs[shipment].status,'已完成');
  assert.deepEqual(s.docs[shipment].shipmentGate.gateFacts,{
    vehicle:`WEIGH-TRIP-${shipment}`,
    sealNumber:`WEIGH-SEAL-${shipment}`,
    releaseNumber:`WEIGH-RELEASE-${shipment}`,
    reviewedAt:'2026-09-25T10:40',
  });
  assert.equal(s.docs[shipment].shipmentGate.reviewedBy,reviewer.id);
  assert.equal(s.docs[shipment].shipmentGate.reviewedByName,reviewer.name);
});

test('independent gate review requires seal, release number and a review time after tare completion',()=>{
  let {s,shipment}=approvedShipment();
  s=approveReview(submitReview(s,shipment),shipment);
  s=command(s,modules,shipment,'execute',executor);
  const before=structuredClone(s),base={requestId:'GATE-CONTROL',reason:'门岗核对有效出库指令、车辆和铅封'};
  assert.throws(()=>command(s,modules,shipment,'reviewShipmentGate',reviewer,{...base,releaseNumber:'REL-001',reviewedAt:'2026-09-25T10:40'}),/铅封号/);
  assert.throws(()=>command(s,modules,shipment,'reviewShipmentGate',reviewer,{...base,sealNumber:'SEAL-001',reviewedAt:'2026-09-25T10:40'}),/放行编号/);
  assert.throws(()=>command(s,modules,shipment,'reviewShipmentGate',reviewer,{...base,sealNumber:'SEAL-001',releaseNumber:'REL-001',reviewedAt:'2026-09-25T10:20'}),/不能早于皮重完成时间/);
  assert.deepEqual(s,before,'门岗资料不完整时不得改变出库、库存或财务事实');
});

test('approved weighing review is invalidated by changed exit evidence and must be reviewed again',()=>{
  let {s,shipment}=approvedShipment();
  s=approveReview(submitReview(s,shipment),shipment);
  s=save(s,modules,shipment,{fields:{出厂复核依据:'门岗二次核对车辆、铅封和批准出库指令'}},executor);
  assert.equal(s.docs[shipment].shipmentWeighingReview,undefined);
  assert.equal(s.docs[shipment].shipmentWeighingReviewHistory.at(-1).status,'已失效');
  assert.throws(()=>command(s,modules,shipment,'execute',executor),/装车计量独立复核/);
  s=submitReview(s,shipment,'SHIP-WEIGH-SUBMIT-2');
  s=approveReview(s,shipment,'SHIP-WEIGH-REVIEW-2');
  s=command(s,modules,shipment,'execute',executor);
  assert.equal(s.docs[shipment].status,'待门岗复核');
  s=withShipmentGateRelease(s,modules,shipment,{prefix:'WEIGH-RECHECK'});
  assert.equal(s.docs[shipment].status,'已完成');
});

test('shipment weighing submit and review request ids are idempotent',()=>{
  let {s,shipment}=approvedShipment();
  s=submitReview(s,shipment);
  const submitted=structuredClone(s);
  s=submitReview(s,shipment);
  assert.deepEqual(s,submitted);
  s=approveReview(s,shipment);
  const reviewed=structuredClone(s);
  s=approveReview(s,shipment);
  assert.deepEqual(s,reviewed);
});
