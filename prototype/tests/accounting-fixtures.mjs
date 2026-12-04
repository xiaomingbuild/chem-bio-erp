import {createHash} from 'node:crypto';
// Only explicitly named test subjects are registered. This helper never runs in application code.
// WP-FIX F7a PUR-09: a payment needs a verified account version of the supplier role, so a TEST supplier carries one
// (调用方式调整：测试客商补齐已核验账户版本，断言不变).
export function withAccountingPartners(state,subjects){
 for(const [name,role] of subjects){
  if(state.published.some(p=>p.code==='BP'&&p.org===state.organization&&p.status==='有效'&&p.fields['主体名称']===name&&p.fields['角色标签']===role&&p.fields['信用代码']))continue;
  const identity=createHash('sha256').update(name).digest('hex').slice(0,16).toUpperCase();
  const source=`TEST-BP-${identity}-${role}`,partnerId=`TEST-PARTNER-${identity}`,creditCode=`91${identity}`;
  if(!state.partners.some(row=>row.id===partnerId))state.partners.push({id:partnerId,org:state.organization,creditCode,currentName:name,status:'有效',version:1,createdFrom:source,nameHistory:[{name,effective:'2026-09-01',source}]});
  if(!state.partnerRoles.some(row=>row.partnerId===partnerId&&row.role===role))state.partnerRoles.push({partnerId,role,version:1,source,status:'有效',effective:'2026-09-01',nameSnapshot:name,creditCodeSnapshot:creditCode});
  state.published.push({source,code:'BP',org:state.organization,status:'有效',version:1,partnerId,partnerRole:role,partnerRoleVersion:1,partnerNameSnapshot:name,creditCodeSnapshot:creditCode,partnerReferenceVersion:1,fields:{主体名称:name,信用代码:creditCode,角色标签:role,...(role==='供应商'?{账户版本:'TEST-ACC-V1'}:{})},lines:[],evidence:'TEST-GAP20 明确既有测试主体的已发布会计身份前置'});
 }
 return state;
}

export function accountingPartnerReference(state,name,role){
 const partners=state.partners.filter(row=>row.org===state.organization&&(row.currentName===name||(row.nameHistory||[]).some(item=>item.name===name)));
 if(partners.length!==1)throw Error(`TEST 客商身份不唯一：${name}`);const partner=partners[0];
 const roles=state.partnerRoles.filter(row=>row.partnerId===partner.id&&row.role===role&&row.status==='有效').sort((a,b)=>b.version-a.version);
 if(roles.length!==1)throw Error(`TEST 客商角色不唯一：${name}/${role}`);const version=roles[0];
 return {partnerId:partner.id,partnerRole:role,partnerRoleVersion:version.version,partnerNameSnapshot:name,creditCodeSnapshot:partner.creditCode,partnerReferenceVersion:1,partnerReference:{partnerId:partner.id,role,roleVersion:version.version,nameSnapshot:name,creditCodeSnapshot:partner.creditCode,org:state.organization,source:version.source}};
}
