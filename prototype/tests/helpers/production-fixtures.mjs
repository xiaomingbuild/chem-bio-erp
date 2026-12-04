import {withProductionRouteEvidence} from './production-route-fixture.mjs';
import {users,save,command} from '../../src/erp-store.mjs';
import {residueAction} from '../../src/domain/residues.mjs';
import {withMrpGateReady} from './mrp-fixture.mjs';
// G-GAP-60 fixtures for scenarios that only need a valid outsourcing, recovery, residue handover or seed request. The
// qualification, residue and tube data are simulated (SIM/TEST) and stand for records the flows require before submission.
const [maker,reviewer,executor]=users;
const id=code=>code+'-202609-0001';
const approve=(s,modules,k)=>{s=withProductionRouteEvidence(s,modules,k);s=withMrpGateReady(s,modules,k);return command(command(s,modules,k,'submit',maker),modules,k,'approve',reviewer);};

// F-OUT-N01: the trustee holds a SIM outsourcing qualification for the process; the draft names trustee, process and basis.
export function withOutsourcingTrustee(state,modules,{document=id('OUT'),trustee='江南生物材料有限公司',process='干燥',valid='2027-12-31'}={}){
  const s=structuredClone(state);
  const admission=s.published.filter(p=>p.code==='SUP'&&p.fields?.['供应商']===trustee).at(-1);
  admission.lines.push({id:'L-OUT-'+process,name:'SIM-委外加工资格（测试）',number:'SIM-OUT-'+process,valid,scope:'委外：'+process});
  if(!s.docs[document])return s;
  return save(s,modules,document,{fields:{受托方:trustee,委外工序:process,工艺依据:'TEST-委外工艺依据：工艺文件 V1'}},maker);
}
// A completed report on the demo baseline order (the go-live order keeps its pre-system inoculation, F-SEED-N07).
export function completeDemoReport(state,modules,{issueQty,reportQty,reportOutput,prefix='FX'}={}){
  let s=state;const plan=id('PLAN');
  if(['草稿','已退回'].includes(s.docs[plan].status))s=approve(s,modules,plan);
  if(s.docs[plan].status==='已批准')s=command(s,modules,plan,'execute',executor);
  const issue=Object.values(s.docs).find(d=>d.code==='ISS'&&d.source===plan&&d.status!=='已取消').id;
  if(issueQty)s=save(s,modules,issue,{lines:s.docs[issue].lines.map(l=>({...l,qty:issueQty}))},maker);
  s=command(approve(s,modules,issue),modules,issue,'execute',executor);
  s=command(s,modules,issue,'confirmIssueReceipt',maker,{requestId:prefix+'-ISS-'+issue,reason:'仓库实发批次、数量及车间交接记录已核对'});
  const report=Object.values(s.docs).find(d=>d.code==='EXEC'&&d.source===plan&&d.status!=='已取消').id;
  const qty=reportQty||80,output=reportOutput??qty*0.75;
  s=save(s,modules,report,{fields:{实际用罐开始时间:'2026-10-01T08:00',实际用罐结束时间:'2026-10-01T20:00',实投数量:qty,称量数量:qty,工序产出量:output},lines:[{...s.docs[report].lines[0],qty,output,...(reportQty?{planned:qty}:{})}]},maker); // WP-FIX QA-03: a partial report states its approved planned charge
  s=approve(s,modules,report);
  s=command(s,modules,report,'submitWeighing',executor,{requestId:prefix+'-WEIGH-'+report,reason:'称量数量、投料批次和批记录已核对'});
  s=command(s,modules,report,'reviewWeighing',reviewer,{requestId:prefix+'-WEIGH-REVIEW-'+report,reason:'复核一致',reviewedAt:'2026-10-01T07:55'});
  s=command(s,modules,report,'submitProcess',executor,{requestId:prefix+'-PROCESS-'+report,reason:'过程记录已核对'});
  s=command(s,modules,report,'reviewProcess',reviewer,{requestId:prefix+'-PROCESS-REVIEW-'+report,reason:'同意转序',reviewedAt:'2026-10-01T20:05'});
  s=command(s,modules,report,'execute',executor);
  return {s,plan,issue,report};
}
// F-RECOV-N01: the recovery names a completed report, its process step, a material-master item and a mass fraction.
export function withRecoverySource(state,modules,{document=id('RECOV'),mass=100,fraction=0.8,ratio=0.25,item='葡萄糖'}={}){
  const {s,report}=completeDemoReport(state,modules);
  return save(s,modules,document,{fields:{来源单:report,来源工序:'发酵',回收物料:item,浓度类型:'质量分数',目标路线:'发酵制造',溶液质量:mass,质量分数:fraction,允许比例:ratio}},maker);
}
// F-ENV-N01/N03: a registered residue is handed to a receiver with a current SIM qualification by 委托处置.
export function withResidueHandover(state,modules,{document=id('ENV'),qty=10,name='发酵残渣',location='环保暂存区',receiver='示例环保服务有限公司'}={}){
  const s=residueAction(state,'register',{requestId:'FX-RES-'+document,name,qty,location,basis:'TEST-车间残余物产生记录',date:'2026-09-25'},maker);
  const residue=s.residues.at(-1).id;
  return save(s,modules,document,{fields:{去向:'委托处置',接收方:receiver,接收资格编号:'SIM-环保处置资格-001',接收资格有效期:'2027-12-31'},lines:[{id:'L1',residue,qty,actual:qty,receiver}]},maker);
}
// F-SEED-N01: the demo seed request is bound to the approved demo fermentation plan and draws one SIM tube.
export function withSeedRequest(state,modules,{document=id('SEED'),tube='JZ001',stage='摇瓶',qty=1,output=2,target='ZZ-TEST-'+document}={}){
  let s=state;const plan=id('PLAN');
  if(['草稿','已退回'].includes(s.docs[plan].status))s=approve(s,modules,plan);
  return save(s,modules,document,{fields:{工单:plan,菌株:'生物多糖A生产菌株',阶段:stage,代次:2},lines:[{id:'L1',source:tube,qty,target,output}]},maker);
}
