import {users} from '../../src/erp-store.mjs';
import {assetAcceptanceAction} from '../../src/domain/assets.mjs';
// WP-FIX CST-10: a direct capitalisation (no construction project) needs an acceptance recorded after approval by an
// executor who is neither its maker nor its approver. Scenarios that only need the card supply SIM evidence here.
export function withAssetAcceptance(state,id,{executor=users[2],prefix='TEST'}={}){
  const d=state.docs[id];if(d?.code!=='FA'||d.status!=='已批准'||d.fields['在建项目']||d.assetAcceptance)return state;
  return assetAcceptanceAction(state,{document:id,date:d.fields['采购验收日期']||d.date,evidence:`${prefix}-到货开箱及安装验收单-${id}`,readyDate:d.fields['可使用日期']||d.date,readyEvidence:`${prefix}-调试运行达到预定可使用状态记录-${id}`,requestId:`${prefix}-FA-ACCEPT-${id}`},executor);
}
// For tests that register a capitalisation document directly through registerAssets.
export function acceptedDirectAsset(d,{executor='u3',prefix='TEST'}={}){
  if(!d.fields?.['在建项目']&&!d.assetAcceptance)d.assetAcceptance={requestId:`${prefix}-FA-ACCEPT-${d.id}`,date:d.fields['采购验收日期']||d.date,evidence:d.fields['验收依据']||`${prefix}-验收-${d.id}`,readyDate:d.fields['可使用日期']||d.date,readyEvidence:d.fields['可使用依据']||`${prefix}-可使用-${d.id}`,by:executor};
  return d;
}
