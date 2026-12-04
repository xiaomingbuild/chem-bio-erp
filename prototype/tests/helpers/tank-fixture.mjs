import {withResourceFit} from './resource-fit-fixture.mjs';
import {create,save,command,users} from '../../src/erp-store.mjs';
import {calculateTankCheck,tankCheckBasis,tankSlots} from '../../src/domain/tank.mjs';

// G-GAP-60 F-TANK: storage-tank documents now need four readings, a metering boundary and an independent review.
// These helpers give a 演练 (SIM) tank setup to tests that only need a valid tank transfer; no value is a tank table or
// correction rule of the enterprise.
const [maker,reviewer,executor]=users;
export const simTankMethod='SIM-演练修正方法 V1（非企业计量口径）';
// Masses in kg at the four readings; volume is mass/density so the system's volume × factor × density gives them back.
export function tankReadings({sourceBefore=500,sourceAfter=480,targetBefore=100,targetAfter=120,date='2026-09-25',density=1000,factor=1}={}){
  const mass={来源罐:{作业前:sourceBefore,作业后:sourceAfter},目标罐:{作业前:targetBefore,作业后:targetAfter}};
  return tankSlots.map(([tank,phase],index)=>({id:'R'+(index+1),tank,phase,readAt:`${date}T${phase==='作业前'?'08':'10'}:${tank==='来源罐'?'00':'05'}`,level:Number((mass[tank][phase]/density/2).toFixed(6)),temperature:25,density,volume:mass[tank][phase]/density/factor,factor,meter:`SIM-LT-${tank==='来源罐'?'01':'02'}`,tableVersion:'SIM-罐容表 V1'}));
}
// Publishes 演练 storage-tank resources (F-RM 启用资源) so the tank metering validity can be checked.
export function withTankResources(s,modules,names=['储罐 T-01','储罐 T-02']){
  for(const name of names){
    if((s.published||[]).some(p=>p.code==='RM'&&p.status==='有效'&&p.fields?.['资源名称']===name&&p.fields?.['资源类型']==='储罐'))continue;
    const created=create(s,modules,'RM',maker);s=created.s;
    s=save(s,modules,created.id,{fields:{资源名称:name,资源类型:'储罐',资源规格:'SIM-演练罐规格',规格依据:'SIM-演练计量证据',资料属性:'演示资料',生效日期:s.docs[created.id].date,有效容量:1000,容量维度:'质量',证书版本:'SIM-CERT-V1',容积:1000,容量单位:'kg',允许物料:'葡萄糖溶液',检定有效期:'2027-12-31',检定证书号:`SIM-CERT-${name}`,标定版本:`SIM-CAL-${name}-V1`,包装方式:'散装'},lines:[{id:'L1',name,capacity:1000,effectiveCapacity:1000,material:'葡萄糖溶液',clean:'每批清洗验收'}]},maker);
    s=command(s,modules,created.id,'submit',maker);s=command(s,modules,created.id,'approve',reviewer);s=command(s,modules,created.id,'reviewCalibration',reviewer,{requestId:`SIM-TANK-CAL-${created.id}`,reason:'演练储罐检定证书与标定版本复核一致'});s=command(s,modules,created.id,'execute',executor);s=withResourceFit(s,created.id,{purpose:'储罐储存承载',maximum:1000});
  }
  return s;
}
// A tank document without readings receives a SIM boundary (20 kg out and in by default) before submission.
export function withTankMeasurement(s,modules,k,options={}){
  const d=s.docs[k];if(d?.code!=='TANK'||d.tankReadings?.length)return s;
  s=withTankResources(s,modules,[d.fields['来源罐'],d.fields['目标罐']]);
  const qty=options.qty??20;
  if(d.resourceFitContractVersion===1){s=structuredClone(s);const source=s.batches.find(b=>b.id===(options.batch||d.lines[0]?.batch||'RM20260901'));if(source)source.location=d.fields['来源罐'];}
  return save(s,modules,k,{fields:{计量主源:'来源罐出罐量',修正方法及版本:simTankMethod},lines:[{id:'L1',batch:options.batch||d.lines[0]?.batch||'RM20260901',qty}],tank:{readings:tankReadings({sourceBefore:500,sourceAfter:500-qty,targetBefore:100,targetAfter:100+qty,date:d.date}),flows:[]}},maker);
}
// For a test that sets an approved status directly instead of submitting: records the check the submission freezes.
export function freezeTankCheckForTest(d,qty=Number(d.lines[0]?.qty||0)){
  d.fields['计量主源']||='来源罐出罐量';d.fields['修正方法及版本']||=simTankMethod;
  d.tankReadings=tankReadings({sourceBefore:500,sourceAfter:500-qty,targetBefore:100,targetAfter:100+qty,date:d.date});d.concurrentFlows=[];
  const result=calculateTankCheck(d),basis=tankCheckBasis(d);
  d.tankCheck={...result,mainSource:d.fields['计量主源'],confirmedQty:result.sourceOut,lines:basis.lines,basis,fingerprint:JSON.stringify(basis)};
  return d;
}
// After execution the reviewer confirms the in-pipe quantity recorded at execution.
export function completeTankReview(s,modules,k){
  const d=s.docs[k];if(d?.code!=='TANK'||d.status!=='待计量复核')return s;
  return command(s,modules,k,'reviewTank',reviewer,{requestId:'SIM-TANK-REVIEW-'+k,pipeQty:d.tankExecution.pipeQty,reviewedAt:`${d.tankExecution.executedOn}T23:00`,reason:'两端读数、实际移动与在管量已核对（演练）'});
}
