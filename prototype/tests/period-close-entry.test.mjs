import {withProductionRouteEvidence} from './helpers/production-route-fixture.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {seed,users,save,command} from '../src/erp-store.mjs';
import {closingChecks,financeAction} from '../src/domain/ledger.mjs';
import {closeActionState} from '../src/domain/close-actions.mjs';

const modules=JSON.parse(fs.readFileSync(new URL('../src/modules.json',import.meta.url)));
const [maker,reviewer,executor]=users;
const commandAs=(state,id,action,user)=>command(state,modules,id,action,user);
const approve=(state,id)=>commandAs(commandAs(withProductionRouteEvidence(state,modules,id),id,'submit',maker),id,'approve',reviewer);

test('a pending production execution prevents quantity cutoff before actual reporting',()=>{
  let state=approve(seed(modules),'PLAN-202609-0001');
  state=commandAs(state,'PLAN-202609-0001','execute',executor);
  const issue=Object.values(state.docs).find(doc=>doc.source==='PLAN-202609-0001'&&doc.code==='ISS');
  const execution=Object.values(state.docs).find(doc=>doc.source==='PLAN-202609-0001'&&doc.code==='EXEC');
  state=commandAs(approve(state,issue.id),issue.id,'execute',executor);
  state=approve(state,execution.id);
  state=approve(state,'CLOSE-202609-0001');
  const physical=closingChecks(state).find(row=>row.id==='physical');
  assert.equal(physical.ok,false);
  assert.match(physical.detail,/EXEC-202609/);
  assert.throws(()=>commandAs(state,'CLOSE-202609-0001','cutoff',executor),/待完成实物作业/);
  assert.equal(state.periods['2026-09'].quantity,false);
});

test('the opening period is the earliest period eligible for a close application',()=>{
  const state=seed(modules),id='CLOSE-202609-0001';
  assert.throws(()=>save(state,modules,id,{fields:{期间:'2026-08',业务日期:'2026-08-31'}},maker),/账簿启用期间/);
  assert.equal(closingChecks(state,{period:'2026-08'}).find(row=>row.id==='openingPeriod').ok,false);
  assert.throws(()=>financeAction(state,'close',{period:'2026-08'},executor),/账簿启用期间/);
});

test('October cannot cut off or close while September remains open',()=>{
  let state=seed(modules),id='CLOSE-202609-0001';
  state=save(state,modules,id,{fields:{期间:'2026-10',业务日期:'2026-10-31'}},maker);
  state=approve(state,id);
  const prior=closingChecks(state,{period:'2026-10'}).find(row=>row.id==='priorPeriods');
  assert.equal(prior.ok,false);
  assert.match(prior.detail,/2026-09/);
  assert.throws(()=>commandAs(state,id,'cutoff',executor),/前期关账顺序/);
  assert.throws(()=>financeAction(state,'close',{period:'2026-10'},executor),/前期关账顺序/);
  assert.equal(state.periods['2026-10']?.closed,undefined);
});

test('a pending material return is blocked in both close readiness and the cutoff action',()=>{
  const id='CLOSE-202609-0001';let state=seed(modules);
  state.materialReturns=[{id:'MRET-PENDING',org:state.organization,period:'2026-09',date:'2026-09-25',qty:5}];
  state=approve(state,id);
  const actionState=closeActionState(state,state.docs[id],executor);
  assert.ok(actionState.cutoffBlockers.some(row=>row.id==='materialReturns'));
  assert.throws(()=>commandAs(state,id,'cutoff',executor),/线边退料复核与处置/);
  assert.equal(state.periods['2026-09'].quantity,false);
});
