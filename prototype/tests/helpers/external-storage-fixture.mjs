import {create,save,command,users} from '../../src/erp-store.mjs';
import {externalReceiptLines} from '../../src/domain/third-party-storage.mjs';

// G-GAP-60 F-3PL: 实际代储业务待企业确认, so no external warehouse is seeded. Tests that need a valid outside receipt add
// this 演练 external warehouse and custodian (not an enterprise fact), dispatch stock to it and reference that transfer.
const [maker,reviewer,executor,poster]=users;
export const simCustodian='演练保管方（非企业事实）',simExternalLocation='演练外仓 W-01';
export const simAttachment={id:'SIM-RECEIPT',name:'演练外仓回执.pdf',size:1024,data:'data:application/pdf;base64,',scope:'单据附件'};
export function withExternalWarehouse(s){
  if(s.configuration.some(r=>r.type==='warehouse'&&r.content?.custodian===simCustodian))return s;
  const next=structuredClone(s);
  next.configuration.push({id:'CFG-SIM-EXT',type:'warehouse',key:'EXT-SIM',name:'外部代储仓（演练）',org:next.organization,version:1,status:'有效',effective:'2026-01-01',maker:'u5',reviewer:'u2',publisher:'u5',evidence:'演练数据：实际代储业务待企业确认，非企业外仓或保管方',history:[],content:{code:'EXT-SIM',name:'外部代储仓（演练）',locations:[simExternalLocation],quarantineLocations:[],owner:'本法人',custodian:simCustodian}});
  return next;
}
// Dispatches qty kg of a lot from 原料库 A-01 to the 演练 external warehouse; returns the transfer still in transit.
export function dispatchToExternal(s,modules,qty=100,batch='RM20260901'){
  s=withExternalWarehouse(s);
  const created=create(s,modules,'MOV',maker);s=created.s;
  s=save(s,modules,created.id,{fields:{...s.docs['MOV-202609-0001']?.fields,调出位置:'原料库 A-01',调入位置:simExternalLocation,调拨用途:'普通调拨',隔离依据:''},lines:[{id:'L1',batch,qty,location:simExternalLocation,rangeStart:0}]},maker);
  s=command(s,modules,created.id,'submit',maker);s=command(s,modules,created.id,'approve',reviewer);s=command(s,modules,created.id,'execute',executor);
  return {s,mov:created.id};
}
// Fills a 3PL draft as an inbound receipt of qty kg against a transfer to the 演练 external warehouse.
export function fillInboundReceipt(s,modules,k,{mov,qty,number}){
  s=save(s,modules,k,{fields:{回执类型:'入库',回执编号:number,保管方:simCustodian,货主:'本法人',来源凭证:mov}},maker);
  const lines=externalReceiptLines(s,s.docs[k]).map(line=>({...line,actual:qty}));
  return save(s,modules,k,{lines,attachments:[simAttachment]},maker);
}
// A 3PL draft that has not been filled receives a 演练 inbound receipt of 20 kg before submission.
export function withExternalReceipt(s,modules,k){
  const d=s.docs[k];if(d?.code!=='3PL'||d.fields['来源凭证'])return s;
  const sent=dispatchToExternal(s,modules,20);
  return fillInboundReceipt(sent.s,modules,k,{mov:sent.mov,qty:20,number:'SIM-WH-'+k});
}
// The finance reviewer reconciles with third party and spot count equal to the system book.
export function completeExternalReconciliation(s,modules,k){
  const d=s.docs[k];if(d?.code!=='3PL'||d.status!=='待三方对账')return s;
  const lines=d.externalExecution.lines.map(line=>{const qty=s.batches.find(b=>b.id===line.reconBatch).qty;return {id:line.id,thirdParty:qty,spotCheck:qty};});
  return command(s,modules,k,'reconcileExternal',poster,{requestId:'SIM-RECON-'+k,lines,reason:'演练对账单与抽盘记录一致',reconciledOn:d.externalExecution.executedOn});
}
