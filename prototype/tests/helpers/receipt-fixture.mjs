import {save,users,baseQty} from '../../src/erp-store.mjs';
import {withRegisteredScale,withShipmentTrip} from './shipment-weighing-fixture.mjs';
// Explicit simulated measurement for legacy scenarios testing downstream behavior.
// Evidence validation tests call raw command/save instead of this fixture helper.
export function withReceiptEvidence(state,modules,id){
 const d=state.docs[id];
 // F-SHIP-N02: the same legacy scenarios submit shipments, which now need a recorded vehicle too.
 if(d?.code==='SHIP')return withShipmentTrip(state,modules,id);
 if(d?.code!=='RCV'||!['草稿','已退回'].includes(d.status))return state;
 const fields={};
 if(!d.fields['供方批号'])fields['供方批号']='TEST-SUP-'+id;
 if(!d.fields['车次'])fields['车次']='TEST-TRIP-'+id;
 if(!d.fields['磅单来源'])fields['磅单来源']='外部地磅回执（原型记录）';
 if(!d.fields['磅单号'])fields['磅单号']='TEST-WB-'+id;
 if(!d.fields['地磅编号'])fields['地磅编号']='TEST-SCALE-01';
 if(!d.fields['毛重时间'])fields['毛重时间']=d.date+'T08:00';
 if(!d.fields['皮重时间'])fields['皮重时间']=d.date+'T09:00';
 if(d.fields['皮重']===''||d.fields['皮重']==null)fields['皮重']=25;
 if(d.fields['毛重']===''||d.fields['毛重']==null)fields['毛重']=d.lines.reduce((n,l)=>n+baseQty(l),0)+Number(fields['皮重']??d.fields['皮重']);
 const next=withRegisteredScale(state,fields['地磅编号']||d.fields['地磅编号'],{date:d.date});
 return Object.keys(fields).length?save(next,modules,id,{fields},users.find(u=>u.id===d.maker)):next;
}
