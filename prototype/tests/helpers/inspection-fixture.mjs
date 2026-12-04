import {command,save,users} from '../../src/erp-store.mjs';
import {inspectionPlanPreview} from '../../src/domain/inspection-plan.mjs';

export function withInspectionPlanAndSample(state,modules,id,{prefix='TEST',qty=10}={}){
 const maker=users.find(user=>user.id===state.docs[id]?.maker),reviewer=users.find(user=>user.id==='u2'),receiver=users.find(user=>user.id==='u3');
 let d=state.docs[id];
 if(d?.code!=='QC'||d.inspectionPlanContractVersion!==1||!['草稿','已退回'].includes(d.status))return state;
 const day=d.date,attachment={id:`${prefix}-PLAN-${id}`,name:'TEST-取样方案依据.txt',version:1,size:3,data:'data:text/plain;base64,U0lN'};
 state=command(state,modules,id,'requestInspectionPlan',maker,{requestId:`${prefix}-PLAN-REQUEST-${id}`,expectedVersion:d.version,at:day+'T08:00',basis:'TEST-按本批受控标准取样',confirmer:reviewer.id,attachments:[attachment],preview:inspectionPlanPreview(state,id,maker)},d.version);
 d=state.docs[id];state=command(state,modules,id,'confirmInspectionPlan',reviewer,{requestId:`${prefix}-PLAN-CONFIRM-${id}`,expectedVersion:d.version,at:day+'T08:30',reason:'TEST-独立核对批次、方法与检验项目'},d.version);
 d=state.docs[id];state=command(state,modules,id,'handoffInspectionSample',maker,{requestId:`${prefix}-HANDOFF-${id}`,expectedVersion:d.version,sampleId:`SAMPLE-${id}`,sampledQty:qty,handedQty:qty,unit:'g',sampledAt:day+'T10:00',handedAt:day+'T10:10',receiver:receiver.id,evidence:'TEST-样品封签与交出记录'},d.version);
 d=state.docs[id];const handoff=d.sampleHandoffs[0];return command(state,modules,id,'receiveInspectionSample',receiver,{requestId:`${prefix}-RECEIVE-${id}`,expectedVersion:d.version,handoffId:handoff.id,qty,unit:'g',receivedAt:day+'T10:20',evidence:'TEST-实际接收样品并核对封签'},d.version);
}
// Simulated evidence only for downstream scenarios; validation tests use raw commands.
export function withInspectionEvidence(state,modules,id){
 let d=state.docs[id];
 if(d?.code==='REL'&&['草稿','已退回'].includes(d.status))return save(state,modules,id,{fields:{批记录:'TEST-批次复核记录',偏差结案:'TEST-偏差核对记录'},lines:d.lines.map(l=>({...l,evidence:'TEST-检查依据',pass:true}))},users.find(u=>u.id===d.maker));
 if(d?.code!=='QC'||!['草稿','已退回'].includes(d.status))return state;
 // Existing downstream fixtures intentionally model inspections completed before
 // G3. Strict plan/handoff tests use the real commands in wp-biz-g3-quality.
 state=structuredClone(state);d=state.docs[id];delete d.inspectionPlanContractVersion;
 d.legacyQualityFlow='测试历史兼容：严格取样方案契约启用前完成';
 const evidenceDate=d.date||'2026-09-25';
 return save(state,modules,id,{fields:{
  样品编号:d.fields['样品编号']||'TEST-SAMPLE-'+id,
  检验结果来源:'LIMS结果引用（原型记录）',
  LIMS检验单号:d.fields['LIMS检验单号']||'TEST-LIMS-'+id,
  取样人:d.fields['取样人']||'TEST-取样员',
  取样时间:d.fields['取样时间']||evidenceDate+'T10:00',
  检验人:d.fields['检验人']||'李涛', // WP-FIX ORG-01：检验人须为检验岗位（SIM-QC）的在岗人员（调用方式调整，原为 TEST-检验员）
  检验完成时间:d.fields['检验完成时间']||evidenceDate+'T14:00',
  报告附件:d.fields['报告附件']||'TEST-'+id+'-report.pdf',
  报告版本:d.fields['报告版本']||1,
  定级结果:d.fields['定级结果']||(d.fields['检验类型']==='成品'?'TEST-食品级':''),
  留样编号:d.fields['留样编号']||'TEST-RET-'+id,
  原始证据:d.fields['原始证据']||'TEST-原始记录-'+id
 },lines:d.lines.map(l=>({...l,result:l.result??(l.resultType==='定性'?l.expected:98)}))},users.find(u=>u.id===d.maker)); // WP-FIX QA-09: a qualitative test records its expected result (调用方式调整)
}
