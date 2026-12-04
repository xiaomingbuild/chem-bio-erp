import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {seed} from '../src/erp-store.mjs';
import {purchaseStockFacts} from '../src/domain/purchase-stock.mjs';

const modules=JSON.parse(fs.readFileSync(new URL('../src/modules.json',import.meta.url)));

test('purchase stock facts separate usable, occupied, blocked, unmapped and internal-transfer quantities without mutating state',()=>{
  const state=seed(modules),org=state.organization;
  const rawWarehouse=state.configuration.find(row=>row.type==='warehouse'&&row.org===org&&row.key==='RM');
  rawWarehouse.content.locations.push('原料库 A-03');
  state.batches.push(
    {id:'PENDING-01',item:'葡萄糖',qty:50,unit:'kg',location:'待检区 A-02',org,quality:'待检',freeze:0},
    {id:'FROZEN-01',item:'葡萄糖',qty:100,unit:'kg',location:'原料库 A-01',org,quality:'已放行',freeze:10},
    {id:'OTHER-01',item:'葡萄糖',qty:20,unit:'kg',location:'原料库 A-03',org,quality:'已放行',freeze:0},
    {id:'UNMAPPED-01',item:'葡萄糖',qty:8,unit:'kg',location:'已停用旧库位',org,quality:'已放行',freeze:0},
    {id:'FOREIGN-01',item:'葡萄糖',qty:12,unit:'kg',location:'原料库 A-01',org,owner:'供应商寄存',quality:'已放行',freeze:0},
    {id:'TRANSIT-01',item:'葡萄糖',qty:30,unit:'kg',location:'待检区 A-02',destination:'原料库 A-01',org,quality:'已放行',freeze:0,transit:true}
  );
  state.stockReservations=[{id:'RES-01',batch:'FROZEN-01',qty:15,active:true}];
  const before=structuredClone(state);
  const facts=purchaseStockFacts(state,{item:'葡萄糖',org,location:'原料库 A-01',date:'2026-09-30'});
  assert.deepEqual(facts,{onHandKg:690,availableAtLocationKg:575,availableOtherLocationsKg:20,frozenKg:10,reservedKg:15,unlocatedKg:8,foreignOwnerKg:12,internalTransitToLocationKg:30});
  assert.deepEqual(state,before,'reading purchase stock facts must not initialize or change stock state');
  assert.equal(purchaseStockFacts(state,{item:'生物多糖A',org:'OTHER-ORG',location:'原料库 A-01',date:'2026-09-30'}).onHandKg,0);
});
