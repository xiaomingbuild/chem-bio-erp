import {save,command,users} from '../../src/erp-store.mjs';
import {masterReviewDefinition,masterReviewRows,masterReviewCurrent} from '../../src/domain/master-reviews.mjs';
// G-GAP-60 master-purchase: explicit simulated submission evidence and independent review for legacy scenarios that only
// need an approved master record. The rule and review tests (gap60-master-purchase.test.mjs) call raw commands instead.
export function withMasterEvidence(state,modules,id){
 const d=state.docs[id];
 if(!d||!['草稿','已退回'].includes(d.status))return state;
 const maker=users.find(u=>u.id===d.maker);
 if(d.code==='BP'){
  const patch={};
  if(!String(d.fields['适用品种']||'').trim())patch.fields={适用品种:'TEST-适用品种'};
  if(!(d.attachments||[]).length)patch.attachments=[{id:'TEST-LICENCE-'+id,name:'TEST-证照扫描件.pdf',size:1,data:'',scope:'单据附件'}];
  return Object.keys(patch).length?save(state,modules,id,patch,maker):state;
 }
 if(d.code==='RM'){
  const fields={};
  if(!String(d.fields['容量单位']||'').trim())fields['容量单位']='kg';
  if(['储罐','器具'].includes(d.fields['资源类型'])){
   if(!String(d.fields['检定证书号']||'').trim())fields['检定证书号']='TEST-CERT-'+id;
   if(!String(d.fields['标定版本']||'').trim())fields['标定版本']='TEST-CAL-V1';
  }
  if(Object.keys(fields).length)return save(state,modules,id,{fields},maker);
 }
 if(d.code==='CMP'&&d.lines.some(line=>!line.stage||!line.name||!line.evidence||line.pass!==true))return save(state,modules,id,{lines:d.lines.map(line=>({...line,stage:line.stage||'购前',name:line.name||'TEST-适用资质有效',evidence:line.evidence||'TEST-资质档案',pass:true}))},maker);
 return state;
}
export function withResourceCalibrationReview(state,modules,id,prefix='TEST'){
 const d=state.docs[id];
 if(d?.code!=='RM'||d.status!=='已批准'||!['储罐','器具'].includes(d.fields['资源类型'])||d.calibrationReview?.status==='已通过')return state;
 const reviewer=users.find(u=>u.role==='审核员'&&u.id!==d.maker);
 return command(state,modules,id,'reviewCalibration',reviewer,{requestId:`${prefix}-CAL-${id}`,reason:'检定证书、有效期及标定版本复核一致'});
}
export function withMasterReview(state,modules,id){
 const d=state.docs[id],definition=masterReviewDefinition(d);
 if(!definition||d.status!=='待审核'||masterReviewCurrent(d)||!masterReviewRows(d).length)return state;
 const reviewer=users.find(u=>u.role==='审核员'&&u.id!==d.maker);
 const values={decision:definition.pass,evidence:'TEST-独立复核记录',inspection:'TEST-检验项目',method:'TEST-检验方法',standard:'TEST-质量标准V1',keyMaterial:'否',trialReport:''};
 return command(state,modules,id,definition.type,reviewer,{lines:masterReviewRows(d).map(row=>({line:row.id,...values}))});
}
