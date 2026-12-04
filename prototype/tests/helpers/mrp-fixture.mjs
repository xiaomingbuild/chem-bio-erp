import {command,users} from '../../src/erp-store.mjs';

const [maker,reviewer]=users;

// Explicit TEST supply approval for downstream scenarios whose purpose is not MRP.
// K2 tests never use this helper; they exercise the real shortage and exception paths.
export function withMrpGateReady(state,modules,id){
  const plan=state.docs[id];
  if(plan?.code!=='PLAN'||!['草稿','已退回'].includes(plan.status))return state;
  let next=command(state,modules,id,'calculateMRP',maker),run=next.mrpRuns.find(row=>row.id===next.docs[id].mrpRunId);
  const shortages=run.shortages.filter(row=>row.uncovered>0);
  if(!shortages.length)return next;
  next=structuredClone(next);
  for(const [index,row] of shortages.entries())next.mrpSupplyApprovals.push({id:`TEST-MRP-SUPPLY-${id}-${index+1}`,plan:id,org:plan.org,item:row.item,qty:row.uncovered,status:'已批准',maker:maker.id,approvedBy:reviewer.id,approvalBasis:'TEST 下游场景既有批准供给',validUntil:'2027-12-31'});
  return command(next,modules,id,'calculateMRP',maker);
}
