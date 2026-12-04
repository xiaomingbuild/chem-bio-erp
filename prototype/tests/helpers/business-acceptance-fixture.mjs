import {save,users} from '../../src/erp-store.mjs';
import {allocationBasisAction} from '../../src/domain/allocation-basis.mjs';
import {jointCountersignAction,projectBudgetBasisAction} from '../../src/domain/cost-accounting-acceptance.mjs';
import {withCommercialConfigurationPreview} from './commercial-configuration-fixture.mjs';
import {withMrpGateReady} from './mrp-fixture.mjs';
import {withProjectBudget} from './project-budget-fixture.mjs';

// Explicit SIM transcription for old downstream fixtures: their declared drivers
// are readings in the attached original meter record, never inferred stock/time.
export function withAllocationOriginal(state,id,{refresh=false}={}){
 const d=state.docs[id];if(d?.code!=='ALLOC'||!['草稿','已退回'].includes(d.status)||(!refresh&&d.allocationBasis))return state;
 const day=d.date,identity=`SIM-METER-${id}`,quantity=d.lines.reduce((n,l)=>n+Number(l.driver),0);
 const original=JSON.stringify({kind:'SIM 原始分表转录',number:identity,date:day,period:d.fields['期间'],startReading:100,endReading:100+quantity,shares:d.lines.map(l=>({order:l.object,quantity:Number(l.driver)}))});
 const attachment={id:identity,version:1,name:identity+'.txt',size:Buffer.byteLength(original),data:'data:text/plain;base64,'+Buffer.from(original).toString('base64')};
 const record={contractVersion:1,identity,recordVersion:1,number:identity,row:'1',org:d.org,kind:'分表计量',unit:'kWh',basis:'SIM 下游场景声明的同表同口径读数',period:d.fields['期间'],start:day+'T08:00',end:day+'T09:00',quantity,status:'有效',validityBasis:'SIM 原始读数版本已核对',effective:day,ended:'',beneficiaries:d.lines.map(l=>l.object),measurement:{mode:'readings',start:100,end:100+quantity},source:{kind:'external',provider:'SIM 能源管理',recorder:'SIM 原记录人',attachments:[attachment]}};
 return allocationBasisAction(state,id,{requestId:`SIM-BASIS-${id}-${d.version}`,records:[record],shares:d.lines.map((l,i)=>({id:`S${i+1}`,record:identity,version:1,row:'1',order:l.object,quantity:Number(l.driver)}))},users.find(u=>u.id===d.maker));
}
export function withBusinessSubmissionEvidence(state,modules,id){
 let d=state.docs[id];if(!d||!['草稿','已退回'].includes(d.status))return state;
 state=withMrpGateReady(state,modules,id);d=state.docs[id];
 const maker=users.find(u=>u.id===d.maker);
 state=withCommercialConfigurationPreview(state,modules,id,maker);
 state=withAllocationOriginal(state,id);d=state.docs[id];
 if(d.code==='FA'&&!d.projectBudgetBasis)state=projectBudgetBasisAction(state,id,{milestone:'SIM 预算采购里程碑已核对',capitalizationBasis:'SIM 此阶段仅预算与采购依据，达到预定可使用条件后另行验收',evidence:'SIM 项目预算与采购申请原件',attachment:{id:`SIM-FA-${id}`,version:1,name:'SIM项目预算.txt',size:3,data:'data:text/plain;base64,U0lN'},requestId:`SIM-FA-${id}`},maker);
 // WP-FIX PUR-20: a capitalisation naming a project is bound to that project's budget before submission (调用方式调整).
 if(d.code==='FA')state=withProjectBudget(state,id);
 if(d.code==='REC'&&!d.fields['影响结论'])state=save(state,modules,id,{fields:{影响结论:'SIM 已核对当前原料、工序、用途与在制影响；按本场景批准版本办理'}},maker);
 state=withExecutionOutput(state,modules,id);
 return state;
}
// WP-FIX UI-04 (调用方式调整): a derived production execution no longer presets its process output; fixtures enter the
// former demo output (60 kg per line) where the scenario left it blank, so the expected costs and yields are unchanged.
export function withExecutionOutput(state,modules,id){
 const d=state.docs[id];if(d?.code!=='EXEC'||!['草稿','已退回','已批准'].includes(d.status)||!d.lines.some(line=>line.output===''||line.output==null))return state;
 const lines=d.lines.map(line=>line.output===''||line.output==null?{...line,output:60}:line),total=lines.reduce((n,line)=>n+Number(line.output||0),0);
 const user=d.status==='已批准'?users.find(u=>u.role==='执行员'):users.find(u=>u.id===d.maker);
 return save(state,modules,id,{fields:{...(String(d.fields['工序产出量']??'').trim()===''?{工序产出量:total}:{})},lines},user);
}
export function withJointConfirmation(state,id){
 if(state.docs[id]?.code!=='JOINT'||state.docs[id].status!=='已批准')return state;
 for(const [kind,user] of [['工艺',users[2]],['财务',users[3]]])state=jointCountersignAction(state,id,kind,{opinion:`SIM ${kind}独立核对当前分类与分配依据`,requestId:`SIM-${kind}-${id}-${state.docs[id].version}`},user);
 return state;
}
