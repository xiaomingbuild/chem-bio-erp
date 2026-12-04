import {configurationCommand} from '../../src/domain/configuration.mjs';
import {productionRouteAction,hasProductionRouteContract} from '../../src/domain/production-route.mjs';
import {routeForRecipeTemplate} from '../../src/domain/production.mjs';
import {effectiveMaterialChoices} from '../../src/domain/material-coding.mjs';
import {users,save,command} from '../../src/erp-store.mjs';
// Explicit preconditions for older tests of downstream business behavior. No assertion or production guard is replaced.
export function publishFixtureRoute(state,d,{scope={},template=d.fields.路线模板||d.fields.生产路线,date=d.date}={}){
 const [maker,reviewer,,,admin]=users,cap=routeForRecipeTemplate(template);if(!cap)throw Error('测试前置缺少有效模板');const product=effectiveMaterialChoices(state,{org:d.org,date}).find(x=>x.name===d.fields.产品);if(!product)throw Error('测试前置缺少已发布产品');
 const key='TEST-ROUTE-'+d.id,content={template:cap.key,steps:[...cap.steps],products:[product.id],needsSeed:cap.needsSeed,needsEquipment:cap.needsEquipment,strains:cap.needsSeed?[...new Set(state.seedBank.filter(x=>x.org===d.org&&x.allowedProducts?.includes(d.fields.产品)).map(x=>x.strain))]:[],resources:[],basis:'TEST原场景既有模板能力、产品与保藏依据，真实新增路线发布前置'};
 const made=configurationCommand(state,'draft',{type:'productionRoute',org:d.org,key,name:key,effective:date,scope,content,requestId:key+'draft'},maker);let s=made.s;
 for(const[action,user,extra]of[['save',maker,{evidence:content.basis,sourceKind:'演示资料'}],['simulate',maker],['submit',maker],['approve',reviewer],['publish',admin]]){const r=s.configuration.find(x=>x.id===made.id);s=configurationCommand(s,action,{id:r.id,editRevision:r.editRevision,requestId:key+action,...extra},user).s;}return {s,id:made.id};
}
export function withProductionRouteEvidence(state,modules,id){
 let s=state;let d=s.docs[id];if(!d)return s;
 if(hasProductionRouteContract(s,d)){
  if(d.code==='REC'&&!d.fields.路线版本&&['草稿','已退回'].includes(d.status)){const made=publishFixtureRoute(s,d);s=save(made.s,modules,id,{fields:{路线版本:made.id}},users[0]);d=s.docs[id];}
  if(['SEED','EXEC','FIN','OUT'].includes(d.code)&&d.fields.工单){const plan=s.docs[d.fields.工单];if(plan&&!hasProductionRouteContract(s,plan)&&['已批准','已完成'].includes(plan.status)&&!plan.routeSupplements?.length){const made=publishFixtureRoute(s,plan,{scope:{contract:plan.id},date:[s.accessDate,plan.date,d.date,'2026-09-30'].filter(Boolean).sort().at(-1)});s=productionRouteAction(made.s,'confirmLegacySupplement',{order:plan.id,config:made.id,date:[s.accessDate,plan.date,d.date,'2026-09-30'].filter(Boolean).sort().at(-1),reason:'TEST独立核对历史工单，共同补证供后续新单引用',requestId:'TEST-SUPPLEMENT-'+plan.id},users[1]);}}
 }
 // Older downstream tests must now state the K2 MRP prerequisite instead of bypassing the production gate.
 if(d.code==='PLAN'&&['草稿','已退回'].includes(d.status))s=command(s,modules,id,'calculateMRP',users[0]);
 return s;
}
