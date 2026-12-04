import {save,command,users} from '../../src/erp-store.mjs';
// Adjacent regression fixtures retain their assertions, but gather new COUNT facts through real role actions.
export function withBlindCount(state,modules,id,entries,reason='SIM-独立实盘复核'){
 let s=state;if(!s.docs[id].countContractVersion)return s;
 const maker=users.find(u=>u.id===s.docs[id].maker),prefix='SIM-BLIND-'+id+'-'+s.docs[id].version;
 s=command(s,modules,id,'startCount',maker,{requestId:prefix+'-start',counter:'u3',reviewer:'u2'});
 const actuals=s.docs[id].countBlind.objects.map(o=>{const input=entries.find(e=>e.object===o.id||e.batch&&o.batch===e.batch);if(!input)throw Error('测试前置缺少明确实盘量：'+o.id);return {object:o.id,actual:input.actual,unit:o.unit,note:input.reason||input.note||reason,...(input.components!==undefined?{components:structuredClone(input.components)}:{})};});
 s=command(s,modules,id,'recordCount',users[2],{requestId:prefix+'-record',entries:actuals,measurements:[]});
 s=command(s,modules,id,'handoffCount',users[2],{requestId:prefix+'-handoff'});
 return command(s,modules,id,'reviewCount',users[1],{requestId:prefix+'-review',reason});
}
export function saveCountForReview(state,modules,id,patch,user,version){
 if(state.docs[id].code!=='COUNT'||!state.docs[id].countContractVersion||!['草稿','已退回'].includes(state.docs[id].status))return save(state,modules,id,patch,user,version);
 const actuals=structuredClone(patch.lines||state.docs[id].lines);
 const s=save(state,modules,id,{...patch,lines:actuals.map(l=>({...l,actual:''}))},user,version);
 return withBlindCount(s,modules,id,actuals,patch.fields?.差异原因||'SIM-独立实盘复核');
}
