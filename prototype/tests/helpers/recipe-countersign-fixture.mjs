import {users} from '../../src/erp-store.mjs';
import {recipeAction,recipeCountersignBlock,countersignItems} from '../../src/domain/recipe-change.mjs';
// F-REC-N05: legacy scenarios that publish a recipe record a passing production countersign on the submitted version.
// Countersign validation tests call recipeAction directly instead of this fixture helper.
export function withRecipeCountersign(state,modules,id,{executor=users[2],prefix='TEST'}={}){
  const d=state.docs[id];
  if(d?.code!=='REC'||!['待审核','已批准'].includes(d.status)||!recipeCountersignBlock(d))return state;
  return recipeAction(state,'countersign',{id,requestId:`${prefix}-REC-SIGN-${id}-${d.snapshot?.version}`,items:countersignItems.map(item=>({item,decision:'通过',basis:`${prefix}-${item}已核对`}))},executor);
}
