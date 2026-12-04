// WP-FIX PUR-20: a capitalisation (FA) that names a project must be bound to that project's approved budget version
// before submission. Downstream asset scenarios bind the document to a TEST budget version for its project here.
import {users} from '../../src/erp-store.mjs';
import {budgetAction} from '../../src/domain/budget.mjs';

export function withProjectBudget(state,documentId){
  const [maker,reviewer]=users,d=state.docs[documentId],project=String(d?.fields?.['项目']||'').trim();
  if(!project||d.budgetContractVersion===1||!['草稿','已退回'].includes(d.status))return state;
  let s=state,version=(s.budgetVersions||[]).find(row=>row.project===project&&row.org===d.org&&row.status==='已批准');
  if(!version){
    const amount=Math.max(Number(d.fields['资产原值']||0),Number(d.fields['预算']||0),1)*10;
    s=budgetAction(s,'createVersion',{project,name:'TEST 项目预算',effective:'2026-01-01',org:d.org,lines:[{id:'EQ',category:'TEST 设备',amount}],requestId:`TEST-PROJECT-BUDGET:${d.org}:${project}`},maker);
    version=s.budgetVersions.at(-1);s=budgetAction(s,'approveVersion',{id:version.id,expectedSequence:version.sequence},reviewer);
  }
  return budgetAction(s,'bindDocument',{document:documentId,budgetVersion:version.id,line:'EQ',project,requestId:`TEST-PROJECT-BUDGET-BIND:${documentId}:${d.version}`},maker);
}
