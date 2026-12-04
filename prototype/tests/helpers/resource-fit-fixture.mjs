import {users} from '../../src/erp-store.mjs';
import {configurationCommand,configurationFingerprint} from '../../src/domain/configuration.mjs';
// Explicit prerequisite for tests of adjacent flows: real SIM rule approval, no bypass flags.
export function withResourceFit(state,resource,{purpose='计量称重负荷',maximum,materials=['葡萄糖','玉米淀粉','生物多糖A','生物多糖B'],date}={}){
 let s=state;const row=s.published.find(r=>r.code==='RM'&&r.source===resource);if(!row)throw Error('测试前置缺少已发布资源');
 const resources=row.lines.map(l=>`${row.resourceIdentity||row.source}::${l.id}`);
 if(s.configuration.some(r=>r.type==='resourceFit'&&r.status==='有效'&&r.org===row.org&&r.content.purpose===purpose&&resources.every(k=>r.content.resources.includes(k))))return s;
 const content={resources,purpose,aggregation:'同维度求和',allowedMaterials:s.published.filter(r=>r.code==='MD'&&r.org===row.org&&materials.includes(r.fields['产品'])).map(r=>r.materialIdentity||r.source),allowedCategories:[],emptyPolicy:'禁止使用',dimension:'质量',unit:'kg',minimum:0,maximum:maximum??Math.min(...row.lines.map(l=>Number(l.effectiveCapacity))),basis:'SIM-测试显式物理负荷口径',forbiddenPairs:[],noForbiddenBasis:'SIM-指定测试物料及用途无禁配，非企业配置'};
 const made=configurationCommand(s,'draft',{type:'resourceFit',key:'SIM-TEST-FIT-'+resource+'-'+purpose,name:'SIM测试适配 '+row.fields['资源名称'],org:row.org,effective:date||row.fields['生效日期'],content,requestId:'SIM-FIT-'+resource+'-'+purpose},users[0]);s=made.s;
 for(const[a,u,p]of[['save',users[0],{evidence:'SIM-邻接流程真实前置适配依据',sourceKind:'演示资料'}],['simulate',users[0]],['submit',users[0]],['approve',users[1]],['publish',users[4]]]){const r=s.configuration.find(r=>r.id===made.id);s=configurationCommand(s,a,{id:r.id,editRevision:r.editRevision,expectedFingerprint:configurationFingerprint(r),requestId:r.id+'-'+a,...p},u).s;}
 return s;
}
