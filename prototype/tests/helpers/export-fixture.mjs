import {users} from '../../src/erp-store.mjs';
import {exportAction,customsRelease,exportShipments,shipmentBillBalance} from '../../src/domain/export-trade.mjs';
// F-EXPORT-N05: legacy scenarios that confirm an export register a simulated customs release and one bill of lading
// per completed shipment of its order. Receipt validation tests call exportAction directly instead of this helper.
export function withExportLogistics(state,modules,id,{executor=users[2],prefix='TEST'}={}){
  const d=state.docs[id];
  if(d?.code!=='EXPORT'||d.status!=='已批准'||customsRelease(d)&&d.exportLogistics?.bills?.length)return state;
  let s=state;
  if(!customsRelease(d)){
    const eventId=`${prefix}-DECL-${id}`;
    s=exportAction(s,'declare',{id,eventId,outcome:'已受理',basis:`${prefix}-报关资料已核对`,date:d.date},executor);
    s=exportAction(s,'customsReceipt',{id,eventId,requestId:`${prefix}-CUSTOMS-${id}`,result:'放行',number:`${prefix}-BG-${id}`,date:d.date},executor);
  }
  for(const shipment of exportShipments(s,s.docs[id])){
    const balance=shipmentBillBalance(s,shipment);
    if(balance.open>0)s=exportAction(s,'billOfLading',{id,requestId:`${prefix}-BL-${id}-${shipment.id}`,number:`${prefix}-TD-${id}-${shipment.id}`,shipment:shipment.id,qty:balance.open,date:[d.date,shipment.date].sort().at(-1),carrier:`${prefix}-承运人`},executor);
  }
  return s;
}
