import {prepareExistingMaterialCompliance,selectFixtureCompliance} from './compliance-fixture.mjs';
import {users,save,command} from '../../src/erp-store.mjs';
import {withShipmentGateRelease,withShipmentTrip,withShipmentWeighingReview} from './shipment-weighing-fixture.mjs';
// F-RET-N05: a return is submitted only against a completed original shipment. Legacy scenarios that only need an
// approved return draft get one completed shipment of a draft sales order of the same organisation as its source.
export function withSalesReturnSource(state,modules,id,{prefix='TEST',qty=1}={}){
  const d=state.docs[id];
  if(d?.code!=='RET'||!['草稿','已退回'].includes(d.status)||state.docs[d.fields['原发货单']]?.code==='SHIP')return state;
  const [maker,reviewer,executor]=users,order=Object.values(state.docs).find(x=>x.code==='SO'&&x.status==='草稿'&&x.org===d.org);
  if(!order)return state;
  if(order.lines.some(line=>line.item!=='生物多糖A'))throw Error('该退货前置仅支持具名生物多糖A销售场景');
  const prerequisites=prepareExistingMaterialCompliance(state,{item:'生物多糖A',activity:'销售',date:order.date,use:order.fields['用途'],market:order.fields['目标市场']});
  let s=selectFixtureCompliance(prerequisites.s,order.id,{documents:[prerequisites.id],use:order.fields['用途'],market:order.fields['目标市场']});
  s=command(command(s,modules,order.id,'submit',maker),modules,order.id,'approve',reviewer);
  s=command(s,modules,order.id,'execute',executor,{requestId:`${prefix}-RET-SOURCE-${id}`,quantities:Object.fromEntries(s.docs[order.id].lines.map(line=>[line.id,Number(line.qty)]))});
  const ship=Object.values(s.docs).find(x=>x.code==='SHIP'&&x.source===order.id).id;
  s=selectFixtureCompliance(s,ship,{});
  s=withShipmentTrip(s,modules,ship,{prefix});
  s=command(command(s,modules,ship,'submit',maker),modules,ship,'approve',reviewer);
  s=command(withShipmentWeighingReview(s,modules,ship,{prefix}),modules,ship,'execute',executor);
  s=withShipmentGateRelease(s,modules,ship,{prefix});
  const line=s.docs[ship].lines[0];
  return save(s,modules,id,{fields:{原发货单:ship},lines:[{...s.docs[id].lines[0],batch:line.batch,sourceLine:line.id,qty}]},users.find(user=>user.id===d.maker)||maker);
}
