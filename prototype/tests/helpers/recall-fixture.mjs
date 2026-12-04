import {users,command} from '../../src/erp-store.mjs';
import {recallScopeFingerprint,recallScopeStatus,recallCategories} from '../../src/domain/recall.mjs';
// Simulated F-TRACE-N04/N05/N07 steps for scenarios written before recall-scope approval, customer notices and the
// value hand-over existed. Recall-control tests (gap60-hazard-sample-trace) call the raw commands instead.
export function withRecallScopeApproval(state,modules,id,{reviewer=users[1],prefix='TEST'}={}){
  const rc=state.recalls.find(r=>r.source===id);
  if(!rc?.active||recallScopeStatus(rc)==='已批准')return state;
  const round=(rc.scopeApproval?.history?.length||0)+1;
  return command(state,modules,id,'approveRecallScope',reviewer,{requestId:`${prefix}-SCOPE-${id}-${round}`,fingerprint:recallScopeFingerprint(rc),level:`${prefix}-召回等级（演练记录）`,responsibilities:Object.fromEntries(recallCategories.map(([key,label])=>[key,`${prefix}-${label}处置责任人`]))});
}
export function withRecallClosePrerequisites(state,modules,id,{maker=users[0],reviewer=users[1],poster=users[3],prefix='TEST'}={}){
  let s=withRecallScopeApproval(state,modules,id,{reviewer,prefix});
  const rows=()=>s.recalls.find(r=>r.source===id)?.notifications||[];
  for(const {customer} of rows()){
    if(rows().find(n=>n.customer===customer).status==='待通知')s=command(s,modules,id,'notifyRecallCustomer',maker,{requestId:`${prefix}-NOTICE-${id}-${customer}`,customer,channel:`${prefix}-通知渠道`,noticeRef:`${prefix}-通知-${customer}`});
    if(rows().find(n=>n.customer===customer).status==='已通知（模拟）')s=command(s,modules,id,'registerRecallReceipt',maker,{requestId:`${prefix}-RECEIPT-${id}-${customer}`,customer,response:'已确认',evidence:`${prefix}-客户回执`});
  }
  if(!s.recalls.find(r=>r.source===id)?.valueReview)s=command(s,modules,id,'reviewRecallValue',poster,{requestId:`${prefix}-VALUE-${id}`,noImpactBasis:`${prefix}-无新增财务影响（演练）`});
  return s;
}
