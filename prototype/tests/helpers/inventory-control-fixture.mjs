import {prepareExistingMaterialCompliance,selectFixtureCompliance} from './compliance-fixture.mjs';
import {users,save,command,create,lineDefaults} from '../../src/erp-store.mjs';
import {withShipmentTrip} from './shipment-weighing-fixture.mjs';
// F-WARN-N01 / F-PKG-N01: drafts no longer carry demo thresholds, owners, deposits or container names (the flow
// forbids enterprise defaults), so lifecycle scenarios fill a valid rule or a valid issue through the real commands.
const [maker,reviewer,executor]=users;
export function withWarningRule(state,modules,id,{type='安全库存',scope='原料库',owner='李涛',lines=[{id:'L1',item:'葡萄糖',threshold:1250.5}]}={}){
  const d=state.docs[id];
  if(d?.code!=='WARN'||!['草稿','已退回'].includes(d.status))return state;
  return save(state,modules,id,{fields:{预警类型:type,范围:scope,责任人:owner},lines},users.find(u=>u.id===d.maker));
}
// A published 器具 resource names the container and its identity (F-RM, 包装方式 entered at execution).
export function publishContainer(state,modules,name,identity){
  const made=create(state,modules,'RM',maker);let s=made.s;
  s=save(s,modules,made.id,{fields:{资源名称:name,资源类型:'器具',资源规格:'SIM-演练包装规格',规格依据:'SIM-演练计量证据',资料属性:'演示资料',生效日期:s.docs[made.id].date,有效容量:25,容量维度:'质量',证书版本:'SIM-CERT-V1',容积:25,容量单位:'kg',允许物料:'生物多糖A',检定有效期:'2027-12-31',检定证书号:`SIM-CERT-${identity}`,标定版本:`SIM-CAL-${identity}-V1`},lines:[{...lineDefaults('resources'),name,capacity:25,effectiveCapacity:25}]},maker);
  s=command(s,modules,made.id,'submit',maker);s=command(s,modules,made.id,'approve',reviewer);
  s=command(s,modules,made.id,'reviewCalibration',reviewer,{requestId:`SIM-PKG-CAL-${made.id}`,reason:'演练包装器具检定证书与标定版本复核一致'});
  s=save(s,modules,made.id,{fields:{包装方式:identity}},executor);
  return command(s,modules,made.id,'execute',executor);
}
// The approved sales shipment the containers leave with (原发出单).
export function approvedShipment(state,modules,customer,requestId='FIXTURE-PKG-SHIP'){
  const prerequisites=prepareExistingMaterialCompliance(state,{item:'生物多糖A',activity:'销售',date:'2026-09-25',use:'食品配料',market:'国内'});let s=prerequisites.s;const order=Object.values(s.docs).find(x=>x.code==='SO'&&x.status==='草稿'&&x.fields['客户']===customer);
  s=selectFixtureCompliance(s,order.id,{documents:[prerequisites.id],use:'食品配料',market:'国内'});s=command(s,modules,order.id,'submit',maker);s=command(s,modules,order.id,'approve',reviewer);
  s=command(s,modules,order.id,'execute',executor,{quantities:{[s.docs[order.id].lines[0].id]:10},requestId});
  const ship=Object.values(s.docs).find(x=>x.code==='SHIP'&&x.source===order.id);
  s=selectFixtureCompliance(s,ship.id,{});
  s=withShipmentTrip(s,modules,ship.id,{prefix:'PKG'});s=command(s,modules,ship.id,'submit',maker);s=command(s,modules,ship.id,'approve',reviewer);
  return {s,ship:ship.id};
}
export function withPackageIssueBasis(state,modules,id,{resource='SIM-一次性包装袋'}={}){
  const d=state.docs[id];
  if(d?.code!=='PKG'||!['草稿','已退回'].includes(d.status))return state;
  const shipped=approvedShipment(publishContainer(state,modules,resource,'一次性'),modules,d.fields['客户'],'FIXTURE-PKG-SHIP-'+id);
  return save(shipped.s,modules,id,{fields:{原发出单:shipped.ship,使用范围:'SIM-随货一次性包装',押金金额:'',计租依据:'',退还方式:'',押金到账流水:''},lines:[{id:'L1',name:resource,source:'新启用',sent:8,quality:'SIM-来料包装检验记录'}]},users.find(u=>u.id===d.maker));
}
