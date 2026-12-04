import {accountingPartnerReference} from '../accounting-fixtures.mjs';
const signedContent=record=>JSON.stringify({key:record.key,number:record.number,name:record.name,version:record.version,previous:record.previous,org:record.org,direction:record.direction,party:record.party,partnerId:record.partnerId,partnerRole:record.partnerRole,partnerRoleVersion:record.partnerRoleVersion,partnerNameSnapshot:record.partnerNameSnapshot,creditCodeSnapshot:record.creditCodeSnapshot,currency:record.currency,exchange:record.exchange,effective:record.effective,expires:record.expires,control:record.control,terms:record.terms,lines:record.lines,signatures:record.signatures});

export function withPriceBasisContract(state,{id='CTR-PRICE-BASIS-001',product='生物多糖A',products=[product],customer='华北食品配料有限公司',currency='CNY',exchange=1,tax=0,price=20}={}){
  const s=structuredClone(state),record={id,source:id,key:id,number:'SIM-SALES-PRICE-BASIS-001',name:'销售价格依据合同',version:1,previous:null,org:'示例化工生物 · 一工厂',direction:'销售',party:customer,currency,exchange,effective:'2026-09-01',expires:'2027-12-31',control:'数量及金额',terms:{payment:'月结30日',quality:'按签署质量条款',purpose:'食品配料',change:''},lines:products.map((item,index)=>({id:'L'+(index+1),item,spec:'食品级 / 25kg',unit:'kg',packageSpec:'',unitFactor:1,qty:1000,price,tax,limit:price*1000,due:'2026-12-31'})),signatures:{ours:'2026-09-01',theirs:'2026-09-01',evidence:'SIM-销售价格依据合同签署原件',attachments:[],actor:'u5'},impact:[],...accountingPartnerReference(s,customer,'客户')};
  record.signedContent=signedContent(record);
  s.contracts=(s.contracts||[]).filter(row=>row.id!==id);s.contracts.push(record);
  return {s,id,record};
}

export const priceBasisFields=(contract='CTR-PRICE-BASIS-001',tax=0)=>({合同版本:contract,价税口径:'不含税',适用税率:tax,税率来源:'销售合同税率条款'});
