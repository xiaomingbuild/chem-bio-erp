import fs from 'node:fs';
import {withResourceFit} from './resource-fit-fixture.mjs';
const resourceModules=JSON.parse(fs.readFileSync(new URL('../../src/modules.json',import.meta.url)));
import {users,create,save,command} from '../../src/erp-store.mjs';

export function withRegisteredScale(state,scale,{date='2026-09-25',expires='2027-12-31'}={}){
  const existing=state.published.find(row=>row.code==='RM'&&row.org===state.organization&&row.status==='有效'&&row.fields?.['资源名称']===scale);if(existing)return withResourceFit(state,existing.source,{date});
  const made=create(state,resourceModules,'RM',users[0]);let s=save(made.s,resourceModules,made.id,{fields:{业务日期:date,生效日期:date,资源名称:scale,资源类型:'器具',容积:60000,有效容量:60000,容量维度:'质量',容量单位:'kg',允许物料:'演练收发物料',资源规格:'SIM-测试地磅规格',规格依据:'SIM-测试计量证据',资料属性:'演示资料',证书版本:'SIM-CERT-V1',检定有效期:expires,检定证书号:'TEST-CERT-'+scale,标定版本:'TEST-CAL-V1'},lines:[{id:'L1',name:scale,capacity:60000,effectiveCapacity:60000,material:'演练收发物料',clean:'按计量计划维护'}]},users[0]);
  for(const[a,u,v]of[['submit',users[0]],['approve',users[1]],['reviewCalibration',users[1],{requestId:'SIM-TEST-CAL-'+made.id,reason:'SIM-测试证书与有效容量独立核对'}],['execute',users[2]]])s=command(s,resourceModules,made.id,a,u,v||{});
  return withResourceFit(s,made.id,{date});
}

export function withShipmentWeighingReview(state,modules,id,{executor=users[2],reviewer=users[1],prefix='TEST'}={}){
  const document=state.docs[id];
  if(document?.code!=='SHIP'||document.status!=='已批准')return state;
  const date=document.date,tare=Number(document.fields['皮重']||25);
  const lines=document.lines.map(line=>({...line,weight:Number(line.qty)*Number(line.unitFactor||1)}));
  const net=lines.reduce((total,line)=>total+Number(line.weight),0);
  const scale=`${prefix}-SCALE-OUT`;
  let next=withRegisteredScale(state,scale,{date});
  next=save(next,modules,id,{fields:{
    磅单号:`${prefix}-WB-${id}`,地磅编号:scale,毛重时间:`${date}T10:00`,毛重:tare+net,
    皮重时间:`${date}T10:30`,皮重:tare,出厂复核依据:`${prefix}-车辆、铅封与批准出库指令已核对`
  },lines},executor);
  next=command(next,modules,id,'submitShipmentWeighing',executor,{requestId:`${prefix}-SHIP-WEIGH-${id}`,reason:'磅单、车辆、批次与逐行实重已核对'});
  return command(next,modules,id,'reviewShipmentWeighing',reviewer,{requestId:`${prefix}-SHIP-WEIGH-REVIEW-${id}`,reason:'毛皮净重、逐行实重和出厂依据复核一致',reviewedAt:`${date}T10:35`});
}

export function withShipmentGateRelease(state,modules,id,{reviewer=users[1],prefix='TEST'}={}){
  const document=state.docs[id];
  if(document?.code!=='SHIP'||document.status!=='待门岗复核')return state;
  return command(state,modules,id,'reviewShipmentGate',reviewer,{
    requestId:`${prefix}-SHIP-GATE-${id}`,
    reason:'门岗独立核对车辆、铅封、出厂复核依据与有效出库指令一致',
    sealNumber:`${prefix}-SEAL-${id}`,
    releaseNumber:`${prefix}-RELEASE-${id}`,
    reviewedAt:`${document.date}T10:40`,
  });
}
// F-SHIP-N02: a shipment draft no longer carries a demo vehicle plate; downstream scenarios record a simulated one.
export function withShipmentTrip(state,modules,id,{prefix='TEST'}={}){
  const document=state.docs[id];
  if(document?.code!=='SHIP'||!['草稿','已退回'].includes(document.status)||String(document.fields['车次']||'').trim())return state;
  return save(state,modules,id,{fields:{车次:`${prefix}-TRIP-${id}`}},users.find(user=>user.id===document.maker)||users[0]);
}
