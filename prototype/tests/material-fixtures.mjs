import {publishPolicy} from './helpers/compliance-fixture.mjs';
import {previewRegulatoryClassification,compliancePolicyKey} from '../src/domain/compliance-configuration.mjs';
import {configurationFingerprint} from '../src/domain/configuration-rules.mjs';
// CFG01 migration of existing scenario setup only: publish the new scenario material through real commands.
// Assertions in consuming regressions stay unchanged. No contract markers are removed or downgraded.
import {create,save,command,users} from '../src/erp-store.mjs';
import {configurationCommand} from '../src/domain/configuration.mjs';
import {previewMaterialCode,effectiveMaterialChoices} from '../src/domain/material-coding.mjs';
let request=0;
export function withPublishedMaterial(state,modules,product,date='2026-09-25'){
  if(effectiveMaterialChoices(state,{org:state.organization,date}).some(r=>r.name===product))return state;
  let s=state;const base=s.docs['MD-202609-0001'];let rule=s.configuration.find(r=>r.type==='materialCoding'&&r.org===s.organization&&r.status==='有效'&&r.effective<=date);
  if(!rule){const draft=configurationCommand(s,'draft',{type:'materialCoding',key:'MD',name:'TEST-物料编码前置',org:s.organization,effective:'2026-09-01',evidence:'TEST-既有回归的显式主数据前置',sourceKind:'演示资料',content:{objectType:'MD',segments:[{type:'固定字符',value:'TEST'},{type:'流水'}],sequenceDigits:6,reset:'不重置',uniqueScope:'组织内物料',separator:'-'},requestId:'material-fixture-'+ ++request},users[4]);s=draft.s;for(const[op,user]of[['simulate',users[4]],['submit',users[4]],['approve',users[1]],['publish',users[4]]])s=configurationCommand(s,op,{id:draft.id,editRevision:s.configuration.find(r=>r.id===draft.id).editRevision,requestId:'material-fixture-'+ ++request},user).s;rule=s.configuration.find(r=>r.id===draft.id);}
  for(const activity of ['采购','销售','出口']){
    const prior=s.configuration.find(r=>r.type==='compliancePolicy'&&r.org===s.organization&&r.key===compliancePolicyKey('TEST-NEW-MATERIAL',activity)&&r.status==='有效');
    if(prior){const fp=configurationFingerprint(prior);if(prior.approvedFingerprint!==fp||prior.publishedFingerprint!==fp||prior.effective>date||JSON.stringify(prior.content.requiredTypes)!==JSON.stringify(['TEST许可']))throw Error('既有测试分类政策不适用，不自动修复');}
    else s=publishPolicy(s,{code:'TEST-NEW-MATERIAL',name:'TEST新场景物料分类',activity,types:['TEST许可'],date:'2026-09-01'}).s;
  }
  const made=create(s,modules,'MD',users[0]);s=save(made.s,modules,made.id,{fields:{...base.fields,产品:product,业务日期:date,生效日期:date,编码规则:rule.id,物料编码:'',监管类别:'TEST-NEW-MATERIAL',监管活动:['采购','销售','出口'],监管分类依据:'TEST新场景实际通用分类要求',监管生效日期:date},lines:structuredClone(base.lines)},users[0]);s=save(s,modules,made.id,{codingPreview:previewMaterialCode(s,s.docs[made.id]),regulatoryClassificationPreview:previewRegulatoryClassification(s,s.docs[made.id])},users[0]);for(const [action,user]of[['submit',users[0]],['approve',users[1]],['execute',users[2]]])s=command(s,modules,made.id,action,user);return s;
}
