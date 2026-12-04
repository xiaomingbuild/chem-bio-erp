import {create,save,command,users} from '../../src/erp-store.mjs';
import {configurationCommand} from '../../src/domain/configuration.mjs';
import {effectiveMaterialChoices,previewMaterialReferences} from '../../src/domain/material-coding.mjs';
import {cleaningContextForPlan,previewCleaningRequirement} from '../../src/domain/cleaning-standard.mjs';
import {publishPolicy,publishMaterial} from './compliance-fixture.mjs';
// Explicit initial-production preconditions, not a replacement for cleaning tests.
export function withCleaningProductClassification(state,modules,id){
 const d=state.docs[id];if(d?.code!=='PLAN'||d.cleaningContractVersion!==1)return state;
 const material=effectiveMaterialChoices(state,{org:d.org,date:d.date}).find(r=>r.name===d.fields['产品']);
 if(material?.classSnapshot)return state;
 const code='SIM-CLEAN-'+id;let s=publishPolicy(state,{code,activity:'销售',date:d.date}).s;
 s=publishMaterial(s,{item:d.fields['产品'],code,activities:['销售'],date:d.date,revision:material.source}).s;return save(s,modules,id,{materialPreview:previewMaterialReferences(s,s.docs[id])},users[0]);
}
export function withInitialCleaningRelease(state,modules,id){
 const d=state.docs[id];if(d?.code!=='PLAN'||d.cleaningContractVersion!==1||d.status!=='已批准')return state;
 const equipment=state.equipment.find(r=>r.id===d.fields['设备']);
 if(!equipment||equipment.cleaningRelease)return state;
 const [maker,reviewer,executor,,admin]=users,file={id:'SIM-CLEAN-'+id,version:1,name:'SIM清洗原始记录.txt',size:3,data:'data:text/plain;base64,U0lN'};
 const evidence={mode:'firstUse',basis:'SIM 本测试初始设备尚未实际投用，经独立检查确认',attachments:[file]};
 const context=cleaningContextForPlan(state,d,equipment,evidence),key='SIM-CLEAN-'+id;
 let made=configurationCommand(state,'draft',{type:'cleaningMatrix',key:'matrix',name:key,org:d.org,effective:d.date,evidence:'SIM 测试明确清洗标准依据',sourceKind:'演示资料',attachments:[file],scope:{resource:context.resource,previousProduct:context.previousProduct,previousCategory:context.previousCategory,nextProduct:context.nextProduct,nextCategory:context.nextCategory},content:{sopNumber:key,sopVersion:'1',basis:'SIM 此测试已批准的初次使用清洗规则',reviewRequired:true,checks:[{id:'visual',name:'外观',criterion:'SIM 无残留'}],validity:{durationMinutes:14400,origin:'reviewedAt',coverage:'entireUseWindow',basis:'SIM 本场景十日有效窗口'}},requestId:key+'draft'},maker),s=made.s;
 for(const [action,user] of [['simulate',maker],['submit',maker],['approve',reviewer],['publish',admin]])s=configurationCommand(s,action,{id:made.id,editRevision:s.configuration.find(r=>r.id===made.id).editRevision,requestId:key+action},user).s;
 const task=create(s,modules,'EQ',maker,d.date);s=save(task.s,modules,task.id,{fields:{工单:id,设备:equipment.id,开始时间:d.date+'T06:00',结束时间:d.date+'T07:00',维修状态:'已完工',复核依据:'SIM 初始清洗原件',清洗方案:key},lines:structuredClone(state.docs['EQ-202609-0001'].lines),cleaningPreviousEvidence:evidence},maker);
 s=save(s,modules,task.id,{cleaningPreview:previewCleaningRequirement(s,s.docs[task.id])},maker);
 for(const [action,user] of [['submit',maker],['approve',reviewer]])s=command(s,modules,task.id,action,user);
 const t=s.docs[task.id],requirement=t.cleaningRequirement;
 s=save(s,modules,task.id,{cleaningActual:{...requirement.actual,id:key+'actual',requestId:key+'actual',expectedVersion:t.version,user:executor.id,actualStart:d.date+'T06:00',actualEnd:d.date+'T07:00',rows:requirement.requirements.map(r=>({id:r.id,pass:true,result:'SIM 无残留，记录一致',operator:executor.id})),attachments:[file]}},executor);
 s=command(s,modules,task.id,'execute',executor,{requestId:key+'execute',expectedVersion:s.docs[task.id].version},s.docs[task.id].version);
 return command(s,modules,task.id,'verifyEquipment',reviewer,{requestId:key+'review',reason:'SIM 独立质量复核实际清洗及记录',reviewedAt:d.date+'T07:30',expectedVersion:s.docs[task.id].version},s.docs[task.id].version);
}
