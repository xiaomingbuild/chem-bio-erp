import {prepareExistingMaterialCompliance,selectFixtureCompliance} from './helpers/compliance-fixture.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {seed,users,create,save,command,lineDefaults,remaining} from '../src/erp-store.mjs';

const modules=JSON.parse(fs.readFileSync(new URL('../src/modules.json',import.meta.url)));
const [maker,reviewer,executor]=users;

function requestDraft(location='原料库 A-01'){
  const prerequisites=prepareExistingMaterialCompliance(seed(modules),{item:'葡萄糖',activity:'采购',date:'2026-09-25',use:'生产原料补充',market:'国内'});
  const initial=prerequisites.s;
  const created=create(initial,modules,'PR',maker,'2026-10-03');
  const d=created.s.docs[created.id];
  const line={...lineDefaults('purchaseMaterial'),id:'L1',location};
  let state=save(created.s,modules,d.id,{fields:{...initial.docs['PR-202609-0001'].fields,用途:'生产原料补充',需求日期:'2026-10-10'},lines:[line]},maker);
  state=selectFixtureCompliance(state,d.id,{documents:[prerequisites.id],use:'生产原料补充',market:'国内'});
  return {state,id:d.id};
}

test('purchase request receiving location is required and must be active in the same organization',()=>{
  for(const location of ['', '不存在库位']){
    const {state,id}=requestDraft(location);
    assert.throws(()=>command(state,modules,id,'submit',maker),/有效的收货地点/);
  }
  const {state,id}=requestDraft();
  const submitted=command(state,modules,id,'submit',maker);
  assert.equal(submitted.docs[id].snapshot.lines[0].location,'原料库 A-01');
  const approved=command(submitted,modules,id,'approve',reviewer);
  const order=command(approved,modules,id,'execute',executor,{quantities:{L1:37.5}});
  const po=Object.values(order.docs).find(row=>row.code==='PO'&&row.source===id);
  assert.equal(po.lines[0].qty,37.5);
  assert.equal(po.lines[0].location,'原料库 A-01');
  assert.equal(remaining(order,order.docs[id])[0].remaining,62.5);
});

test('purchase request cannot be approved after its selected warehouse location is disabled',()=>{
  const {state,id}=requestDraft();
  const submitted=command(state,modules,id,'submit',maker);
  const warehouse=submitted.configuration.find(row=>row.type==='warehouse'&&row.org===submitted.docs[id].org&&row.content.locations.includes('原料库 A-01'));
  warehouse.status='停用';
  assert.throws(()=>command(submitted,modules,id,'approve',reviewer),/有效的收货地点/);
});
