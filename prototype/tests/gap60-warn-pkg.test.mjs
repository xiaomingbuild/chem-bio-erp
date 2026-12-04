import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {seed,users,save,command,create,lineDefaults,invariants,cancellable} from '../src/erp-store.mjs';
import {warningAction,warningTaskState,warningQueueRows,warningSuperseded} from '../src/domain/warnings.mjs';
import {packageAction,packageDepositBalance,packagePool,packageLineBalance,packageQueueRows,shipmentOutstanding} from '../src/domain/packages.mjs';
import {treasuryAction,fundBalance,clearIncoming} from '../src/domain/treasury.mjs';
import {directReleaseBlock,inventoryStatus,stockControl} from '../src/domain/inventory.mjs';
import {workbenchQueues} from '../src/workbench.mjs';
import {withInspectionEvidence} from './helpers/inspection-fixture.mjs';
import {prepareExistingMaterialCompliance,selectFixtureCompliance} from './helpers/compliance-fixture.mjs';
import {publishContainer,approvedShipment} from './helpers/inventory-control-fixture.mjs';

// G-GAP-60 warn-pkg: inventory warning rule versions (F-WARN-N01..N06) and packaging / returnable containers
// (F-PKG-N01..N06). Thresholds, owners, deposits and deduction amounts are always entered by the test, never defaulted.
const modules=JSON.parse(fs.readFileSync(new URL('../src/modules.json',import.meta.url)));
const [maker,reviewer,executor,poster]=users;
const as=(user,role)=>({...user,role});
const cmd=(s,id,type,user,values={})=>command(s,modules,id,type,user,values);
const WARN='WARN-202609-0001',PKG='PKG-202609-0001',customer='华北食品配料有限公司';
function rule(s,{id,type,scope='原料库',owner='李涛',lines}){
  if(!id){const made=create(s,modules,'WARN',maker);s=made.s;id=made.id;}
  return {s:save(s,modules,id,{fields:{预警类型:type,范围:scope,责任人:owner},lines},maker),id};
}
const submitApprove=(s,id)=>cmd(cmd(s,id,'submit',maker),id,'approve',reviewer);
const enable=(s,id)=>cmd(submitApprove(s,id),id,'execute',executor);
const tasksOf=(s,id)=>(s.warningTasks||[]).filter(t=>t.rule===id);
const warn=(s,action,payload,user=executor)=>warningAction(s,action,payload,user,modules);

test('F-WARN-N01 a rule draft and its new lines carry no type, scope, owner or threshold default; an incomplete draft saves',()=>{
  let s=seed(modules);
  assert.deepEqual(s.docs[WARN].fields,{预警类型:'',范围:'',责任人:''},'演示草稿不再预置安全库存/原料库/陈敏');
  assert.deepEqual({item:s.docs[WARN].lines[0].item,threshold:s.docs[WARN].lines[0].threshold},{item:'',threshold:''},'演示明细不再预置 600 / 陈敏');
  const made=create(s,modules,'WARN',maker);s=made.s;
  assert.deepEqual(s.docs[made.id].fields,{预警类型:'',范围:'',责任人:''});
  const line=lineDefaults('warnings',0);assert.equal(line.threshold,'');assert.equal(line.item,'');assert.equal(line.owner,undefined);
  s=save(s,modules,made.id,{fields:{预警类型:'临期'},lines:[{...line,item:'葡萄糖'}]},maker,s.docs[made.id].version);
  assert.equal(s.docs[made.id].fields.预警类型,'临期');
  assert.throws(()=>cmd(s,made.id,'submit',maker),/请填写范围/);
  assert.throws(()=>save(s,modules,made.id,{fields:{预警类型:'呆滞'}},reviewer),/编辑权限/,'草稿仅经办人可改');
  assert.throws(()=>save(s,modules,made.id,{fields:{预警类型:'呆滞'}},maker,1),/其他窗口/,'旧版本保存被拒');
});

test('F-WARN-N02 submission keeps the four types apart and checks scope, owner, thresholds by type and open versions',()=>{
  const base=seed(modules);
  const refuse=(fields,lines,pattern)=>{const r=rule(base,{id:WARN,...fields,lines});assert.throws(()=>cmd(r.s,WARN,'submit',maker),pattern);};
  refuse({type:'临期到期'},[{id:'L1',item:'葡萄糖',threshold:30}],/分开设置/);
  refuse({type:'临期',scope:'外部仓'},[{id:'L1',item:'葡萄糖',threshold:30}],/仓库或库位/);
  refuse({type:'临期',owner:'王宁'},[{id:'L1',item:'葡萄糖',threshold:30}],/责任人须为/);
  refuse({type:'到期'},[{id:'L1',item:'葡萄糖',threshold:0}],/不设阈值/);
  refuse({type:'临期'},[{id:'L1',item:'葡萄糖',threshold:''}],/大于零的预警阈值/);
  refuse({type:'呆滞'},[{id:'L1',item:'葡萄糖',threshold:30.5}],/整天数/);
  refuse({type:'安全库存'},[{id:'L1',item:'葡萄糖',threshold:100},{id:'L2',item:'葡萄糖',threshold:200}],/重复/);
  // Several lines with their own thresholds, one per item; a second open version of the same rule is refused.
  let {s}=rule(base,{id:WARN,type:'安全库存',scope:'原料库 A-01',lines:[{id:'L1',item:'葡萄糖',threshold:1250.5},{id:'L2',item:'玉米淀粉',threshold:80.25}]});
  s=cmd(s,WARN,'submit',maker);assert.equal(s.docs[WARN].status,'待审核');
  assert.deepEqual(s.docs[WARN].snapshot.lines.map(l=>l.threshold),[1250.5,80.25]);
  const second=rule(s,{type:'安全库存',scope:'原料库 A-01',lines:[{id:'L1',item:'葡萄糖',threshold:900}]});
  assert.throws(()=>cmd(second.s,second.id,'submit',maker),/待审核或待启用的规则版本 WARN-202609-0001/);
  const other=rule(s,{type:'安全库存',scope:'成品库',lines:[{id:'L1',item:'生物多糖A',threshold:900}]});
  assert.equal(cmd(other.s,other.id,'submit',maker).docs[other.id].status,'待审核','不同范围是另一条规则');
  assert.throws(()=>cmd(s,WARN,'submit',maker),/经办人可以提交草稿/,'重复提交被拒');
});

test('F-WARN-N03 the trial is read only: each type hits with the entered threshold, boundaries included, available stock unchanged',()=>{
  let s=seed(modules);s.batches[0].expires='2026-11-09';// 45 days after 2026-09-25
  const trial=(type,lines)=>{const r=rule(s,{id:WARN,type,lines});return cmd(r.s,WARN,'submit',maker).docs[WARN].warningTrial;};
  assert.deepEqual(trial('临期',[{id:'L1',item:'葡萄糖',threshold:45}]).rows.map(r=>[r.batch,r.observed]),[['RM20260901',45]],'到期日当天在 45 天阈值内');
  assert.equal(trial('临期',[{id:'L1',item:'葡萄糖',threshold:44}]).rows.length,0);
  assert.deepEqual(trial('呆滞',[{id:'L1',item:'葡萄糖',threshold:24}]).rows.map(r=>[r.batch,r.observed]),[['RM20260901',24]],'期初批按期初日计最近移动');
  assert.equal(trial('呆滞',[{id:'L1',item:'葡萄糖',threshold:25}]).rows.length,0);
  assert.match(trial('呆滞',[{id:'L1',item:'葡萄糖',threshold:24}]).note,/口径待企业确认/);
  s=stockControl(s,{action:'hold',batch:'RM20260901',qty:100,start:0,reason:'质量冻结样例',source:'TEST-HOLD'},reviewer);
  const before=inventoryStatus(s,s.batches[0],undefined,'2026-09-25');
  const safe=trial('安全库存',[{id:'L1',item:'葡萄糖',threshold:450.5},{id:'L2',item:'玉米淀粉',threshold:80.25}]);
  assert.deepEqual(safe.rows.map(r=>[r.object,r.observed,r.threshold]),[['物料:葡萄糖',400,450.5],['物料:玉米淀粉',0,80.25]],'冻结部分不计可用');
  const r=rule(s,{id:WARN,type:'安全库存',lines:[{id:'L1',item:'葡萄糖',threshold:450.5}]}),after=cmd(r.s,WARN,'submit',maker);
  assert.deepEqual(inventoryStatus(after,after.batches[0],undefined,'2026-09-25'),before,'试算不占用、不冻结');
  assert.equal(after.holds.length,s.holds.length);assert.equal((after.stockReservations||[]).length,(s.stockReservations||[]).length);
  assert.equal((after.warningTasks||[]).length,0,'试算不生成任务');
  s.batches[0].expires='2026-09-20';
  assert.deepEqual(trial('到期',[{id:'L1',item:'葡萄糖',threshold:''}]).rows.map(r=>[r.batch,r.observed]),[['RM20260901',5]]);
  assert.equal(trial('临期',[{id:'L1',item:'生物多糖A',threshold:400}]).rows.length,0,'范围外批次不命中');
});

test('F-WARN-N04 approval is independent, rechecks the owner, keeps every round, supersedes the current version and can be withdrawn',()=>{
  let {s}=rule(seed(modules),{id:WARN,type:'安全库存',lines:[{id:'L1',item:'葡萄糖',threshold:1250.5}]});
  s=cmd(s,WARN,'submit',maker);
  assert.throws(()=>cmd(s,WARN,'approve',maker),/审核人|分离/);
  assert.throws(()=>cmd(s,WARN,'reject',reviewer,{reason:' '}),/驳回原因/);
  s=cmd(s,WARN,'reject',reviewer,{reason:'阈值须按九月耗用复核'});assert.equal(s.docs[WARN].status,'已退回');
  s=save(s,modules,WARN,{lines:[{id:'L1',item:'葡萄糖',threshold:777.75}]},maker);s=cmd(s,WARN,'submit',maker);
  assert.equal(s.docs[WARN].warningTrial.rows[0].threshold,777.75,'重提后试算按新阈值');
  // The owner loses WARN execution rights after submission: approval is refused.
  const lost=structuredClone(s);lost.configuration.push({id:'CFG-TEST-PERM',type:'permission',key:'u3',name:'李涛 仅收货',content:{user:'u3',role:'执行员',operations:['read','execute'],modules:['RCV']},version:9,status:'有效',effective:'2026-01-01',org:s.organization});
  assert.throws(()=>cmd(lost,WARN,'approve',reviewer),/责任人须为/);
  s=cmd(s,WARN,'approve',reviewer);assert.equal(s.docs[WARN].status,'已批准');
  assert.deepEqual(s.docs[WARN].approvalHistory.map(r=>r.result),['已退回','已批准']);
  assert.ok(cancellable(s.docs[WARN],s),'已批准未启用版本可撤回');
  const withdrawn=cmd(s,WARN,'cancel',maker,{reason:'改为分库位设置'});assert.equal(withdrawn.docs[WARN].status,'已取消');
  assert.throws(()=>cmd(withdrawn,WARN,'execute',executor),/审核批准后执行/);
  // Enabling a new version supersedes the current one of the same type and scope; the old one no longer scans.
  s=cmd(s,WARN,'execute',executor);assert.equal(s.docs[WARN].warningRule.status,'有效');
  const v2=rule(s,{type:'安全库存',lines:[{id:'L1',item:'葡萄糖',threshold:600.5}]});s=cmd(v2.s,v2.id,'submit',maker);
  assert.deepEqual(warningSuperseded(s,s.docs[v2.id]).map(d=>d.id),[WARN],'审核页显示将被替代的现行版本');
  s=cmd(cmd(s,v2.id,'approve',reviewer),v2.id,'execute',executor);
  assert.equal(s.docs[WARN].warningRule.status,'已被替代');assert.equal(s.docs[WARN].warningRule.supersededBy,v2.id);
  assert.throws(()=>warn(s,'scan',{document:WARN,asOf:'2026-09-30',requestId:'OLD-SCAN'}),/已被替代/);
  assert.equal(tasksOf(s,v2.id).length,0,'旧版本未关闭任务仍覆盖同一对象，不重复建任务');
  invariants(s);
});

test('F-WARN-N05 enabling scans once per rule version and object; rescans and repeated requests never duplicate; only the owner claims',()=>{
  let {s}=rule(seed(modules),{id:WARN,type:'安全库存',lines:[{id:'L1',item:'葡萄糖',threshold:1250.5},{id:'L2',item:'玉米淀粉',threshold:80.25}]});
  s=submitApprove(s,WARN);
  assert.throws(()=>cmd(s,WARN,'execute',as(reviewer,'执行员')),/仓储执行岗位|当前用户无执行权限|审批人不能执行/,'实际岗位授权不能由调用参数伪造');
  s=cmd(s,WARN,'execute',executor);
  assert.equal(s.docs[WARN].status,'已完成');assert.equal(s.docs[WARN].execution,'规则版本已生效');
  assert.deepEqual(tasksOf(s,WARN).map(t=>[t.object,t.status,t.owner]),[['物料:葡萄糖','待认领','u3'],['物料:玉米淀粉','待认领','u3']]);
  const again=cmd(s,WARN,'execute',executor);assert.equal(again.warningTasks.length,2,'重复启用不重复扫描');
  s=warn(s,'scan',{document:WARN,asOf:'2026-09-28',requestId:'SCAN-1'});
  assert.equal(tasksOf(s,WARN).length,2,'对象任务未关闭时重扫不新增');assert.equal(s.warningScans.at(-1).created.length,0);
  const revision=s.revision;assert.equal(warn(s,'scan',{document:WARN,asOf:'2026-09-28',requestId:'SCAN-1'}).revision,revision,'同一扫描请求重放');
  assert.throws(()=>warn(s,'scan',{document:WARN,asOf:'2026-09-29',requestId:'SCAN-1'}),/同一扫描请求对应不同/);
  assert.throws(()=>warn(s,'scan',{document:WARN,asOf:'2026-09-20',requestId:'SCAN-EARLY'}),/不能早于规则业务日期/,'失败扫描不留部分任务');
  assert.equal(warn(s,'scan',{document:WARN,asOf:'2026-09-30',requestId:'SCAN-EARLY'}).warningScans.length,s.warningScans.length+1,'失败后按原请求标识重试');
  assert.throws(()=>warn(s,'scan',{document:WARN,asOf:'2026-09-30',requestId:'SCAN-2'},as(reviewer,'执行员')),/仓储执行岗位|审批人不能执行/,'实际岗位授权不能由调用参数伪造');
  assert.throws(()=>warn(s,'scan',{document:WARN,asOf:'2026-09-30',requestId:'SCAN-3'},maker),/仓储执行岗位/);
  const [first,second]=tasksOf(s,WARN);
  assert.equal(warningQueueRows(s,executor,'claim').find(r=>r.id===first.id).action,'认领预警任务');
  assert.equal(warningQueueRows(s,maker,'claim').find(r=>r.id===first.id).action,'查看预警任务');
  assert.throws(()=>warn(s,'claim',{task:first.id,requestId:'CLAIM-X'},maker),/指定的责任人认领/);
  assert.throws(()=>warn(s,'claim',{task:first.id,requestId:'CLAIM-X'},as(reviewer,'执行员')),/指定的责任人认领/);
  s=warn(s,'claim',{task:first.id,requestId:'CLAIM-1',date:'2026-09-26'});
  assert.equal(s.warningTasks.find(t=>t.id===first.id).status,'待质量评审');
  assert.equal(warn(s,'claim',{task:first.id,requestId:'CLAIM-1',date:'2026-09-26'}).revision,s.revision,'重复认领请求不重复办理');
  assert.throws(()=>warn(s,'claim',{task:first.id,requestId:'CLAIM-2'}),/已被认领/);
  assert.equal(s.warningTasks.find(t=>t.id===second.id).status,'待认领','部分认领：其余任务仍待认领');
  assert.ok(workbenchQueues(s,executor,'warehouse').find(q=>q.key==='warningTasks').rows.some(r=>r.id===second.id));
  invariants(s);
});

test('F-WARN-N05 a recurring hit after the task is closed opens a new occurrence; an open task still blocks duplicates',()=>{
  let {s}=rule(seed(modules),{id:WARN,type:'安全库存',lines:[{id:'L1',item:'葡萄糖',threshold:520.75}]});s=enable(s,WARN);
  const [first]=tasksOf(s,WARN);assert.equal(first.occurrence,1);
  s=warn(s,'scan',{document:WARN,asOf:'2026-09-28',requestId:'REC-OPEN'});assert.equal(tasksOf(s,WARN).length,1,'未关闭不重复');
  s=warn(s,'claim',{task:first.id,requestId:'REC-CLAIM'});
  s=warn(s,'decide',{task:first.id,decision:'关闭',reason:'本月已有在途采购，暂不补料',requestId:'REC-CLOSE',date:'2026-09-28'},reviewer);
  s=warn(s,'scan',{document:WARN,asOf:'2026-10-15',requestId:'REC-OCT'});
  const tasks=tasksOf(s,WARN);
  assert.deepEqual(tasks.map(t=>[t.object,t.occurrence,warningTaskState(s,t)]),[['物料:葡萄糖',1,'已关闭'],['物料:葡萄糖',2,'待认领']],'关闭后再次命中建立新一次任务');
  assert.equal(warn(s,'scan',{document:WARN,asOf:'2026-10-15',requestId:'REC-OCT'}).revision,s.revision,'同一扫描请求重放');
  s=warn(s,'scan',{document:WARN,asOf:'2026-10-16',requestId:'REC-OCT-2'});assert.equal(tasksOf(s,WARN).length,2,'新一次任务未关闭时不再新增');
  // A hand-off still in progress keeps the occurrence open; once the derived document is completed, a new hit opens another.
  const second=tasksOf(s,WARN)[1];s=warn(s,'claim',{task:second.id,requestId:'REC-CLAIM-2'});
  s=warn(s,'decide',{task:second.id,decision:'交补料',qty:200,reason:'补料',requestId:'REC-PR',date:'2026-10-16'},reviewer);
  s=warn(s,'scan',{document:WARN,asOf:'2026-10-17',requestId:'REC-OCT-3'});assert.equal(tasksOf(s,WARN).length,2,'交接单未完成时不新增');
  const pr=s.warningTasks.find(t=>t.id===second.id).handoff.id;s.docs[pr].status='已完成';
  s=warn(s,'scan',{document:WARN,asOf:'2026-10-20',requestId:'REC-OCT-4'});assert.deepEqual(tasksOf(s,WARN).map(t=>t.occurrence),[1,2,3]);
  invariants(s);
});

test('F-WARN-N05 an expired lot is frozen by the scan and the hold cannot be released directly; inspection never extends a label expiry',()=>{
  let s=seed(modules);s.batches[0].expires='2026-09-20';
  ({s}=rule(s,{id:WARN,type:'到期',lines:[{id:'L1',item:'葡萄糖',threshold:''}]}));
  s=enable(s,WARN);
  const [task]=tasksOf(s,WARN),hold=s.holds.find(h=>h.id===task.hold);
  assert.equal(hold.kind,'效期冻结');assert.equal(s.batches[0].freeze,500);
  assert.match(directReleaseBlock(s,hold,reviewer),/到期冻结须经预警任务质量评审/);
  assert.throws(()=>stockControl(s,{action:'release',batch:'RM20260901',hold:hold.id,reason:'直接解除'},reviewer),/到期冻结须经预警任务/);
  s=warn(s,'scan',{document:WARN,asOf:'2026-09-30',requestId:'EXP-SCAN-2'});assert.equal(s.holds.filter(h=>h.kind==='效期冻结').length,1,'重扫不重复冻结');
  // 临期: a re-inspection may shorten but never extend the label expiry.
  let n=seed(modules);n.batches[0].expires='2026-10-20';
  ({s:n}=rule(n,{id:WARN,type:'临期',lines:[{id:'L1',item:'葡萄糖',threshold:30}]}));n=enable(n,WARN);
  const near=tasksOf(n,WARN)[0];n=warn(n,'claim',{task:near.id,requestId:'NEAR-CLAIM'});
  n=warn(n,'decide',{task:near.id,decision:'交复检',reason:'临期批复检确认含量',requestId:'NEAR-QC',date:'2026-09-26'},reviewer);
  const qc=n.warningTasks.find(t=>t.id===near.id).handoff.id;assert.equal(n.docs[qc].fields.检验类型,'复检');assert.equal(n.docs[qc].fields.批次有效期,'');
  n=withInspectionEvidence(n,modules,qc);
  assert.throws(()=>cmd(save(n,modules,qc,{fields:{批次有效期:'2027-01-01'}},maker),qc,'submit',maker),/不得延长批次原标签有效期（2026-10-20）/);
  n=save(n,modules,qc,{fields:{批次有效期:'2026-10-10'}},maker);n=submitApprove(n,qc);n=cmd(n,qc,'execute',executor);
  assert.equal(n.batches[0].expires,'2026-10-10','缩短有效期允许');
  invariants(s);invariants(n);
});

test('F-WARN-N06 quality review hands tasks to QC, MRB or PR with entered quantities; a cancelled hand-off returns the task; repeats derive once',()=>{
  let s=seed(modules);s.batches[0].expires='2026-09-20';
  ({s}=rule(s,{id:WARN,type:'到期',lines:[{id:'L1',item:'葡萄糖',threshold:''}]}));s=enable(s,WARN);
  const expired=tasksOf(s,WARN)[0];
  assert.throws(()=>warn(s,'decide',{task:expired.id,decision:'交处置',qty:10,reason:'处置',requestId:'EXP-0'},reviewer),/尚未被责任人认领/);
  s=warn(s,'claim',{task:expired.id,requestId:'EXP-CLAIM'});
  assert.throws(()=>warn(s,'decide',{task:expired.id,decision:'交处置',qty:10,reason:'处置',requestId:'EXP-1'},as(executor,'审核员')),/质量审核岗位|认领人或规则经办人/);
  assert.throws(()=>warn(s,'decide',{task:expired.id,decision:'交处置',qty:10,reason:'处置',requestId:'EXP-1'},as(maker,'审核员')),/质量审核岗位|认领人或规则经办人/);
  assert.throws(()=>warn(s,'decide',{task:expired.id,decision:'关闭',reason:'无需处理',requestId:'EXP-2'},reviewer),/须交复检或处置/);
  assert.throws(()=>warn(s,'decide',{task:expired.id,decision:'交补料',qty:10,reason:'补料',requestId:'EXP-3'},reviewer),/只有安全库存/);
  assert.throws(()=>warn(s,'decide',{task:expired.id,decision:'交处置',qty:500.5,reason:'处置',requestId:'EXP-4'},reviewer),/不超过批次当前数量 500/);
  assert.equal(warningQueueRows(s,reviewer,'review').find(r=>r.id===expired.id).action,'评审复检或处置');
  s=warn(s,'decide',{task:expired.id,decision:'交处置',qty:120.5,reason:'过期批按质量处置',requestId:'EXP-5',date:'2026-09-27'},reviewer);
  const mrb=s.docs[s.warningTasks.find(t=>t.id===expired.id).handoff.id];
  assert.deepEqual([mrb.code,mrb.fields.批次,mrb.fields.处置数量,mrb.fields.处置方式,mrb.warningTask,mrb.date],['MRB','RM20260901',120.5,'',expired.id,'2026-09-27'],'处置方式由处置单经办人决定');
  assert.equal(warn(s,'decide',{task:expired.id,decision:'交处置',qty:120.5,reason:'过期批按质量处置',requestId:'EXP-5',date:'2026-09-27'},reviewer).revision,s.revision,'同一评审请求不重复派生');
  assert.throws(()=>warn(s,'decide',{task:expired.id,decision:'交复检',reason:'改复检',requestId:'EXP-6'},reviewer),/已交下游或已关闭/);
  assert.equal(Object.values(s.docs).filter(d=>d.warningTask===expired.id).length,1);
  // Safe stock: replenishment with an entered quantity; cancelling the request returns the task to review, history kept.
  let p=seed(modules),purchase=p.docs['PR-202609-0001'],prepared=prepareExistingMaterialCompliance(p,{item:'葡萄糖',activity:'采购',date:purchase.date,use:purchase.fields['用途'],uses:[purchase.fields['用途'],'安全库存补充'],market:purchase.fields['适用市场'],code:'TEST-WARN-PR'});p=prepared.s;({s:p}=rule(p,{id:WARN,type:'安全库存',lines:[{id:'L1',item:'葡萄糖',threshold:1250.5},{id:'L2',item:'玉米淀粉',threshold:80.25}]}));p=enable(p,WARN);
  const [glucose,starch]=tasksOf(p,WARN);
  for(const t of [glucose,starch])p=warn(p,'claim',{task:t.id,requestId:'CLAIM-'+t.id});
  assert.throws(()=>warn(p,'decide',{task:glucose.id,decision:'交复检',reason:'复检',requestId:'G-0'},reviewer),/没有具体批次/);
  assert.throws(()=>warn(p,'decide',{task:glucose.id,decision:'交补料',reason:'补料',requestId:'G-1'},reviewer),/补料需求数量/);
  assert.throws(()=>warn(p,'decide',{task:glucose.id,decision:'交补料',qty:333.3,reason:' ',requestId:'G-2'},reviewer),/评审依据/);
  p=warn(p,'decide',{task:glucose.id,decision:'交补料',qty:333.3,reason:'按安全库存缺口补料',requestId:'G-3'},reviewer);
  const pr=p.docs[p.warningTasks.find(t=>t.id===glucose.id).handoff.id];p=selectFixtureCompliance(p,pr.id,{documents:[prepared.id],use:pr.fields['用途'],market:pr.fields['适用市场']});
  assert.deepEqual([pr.code,pr.fields.用途,pr.lines[0].item,pr.lines[0].qty,pr.lines[0].price],['PR','安全库存补充','葡萄糖',333.3,''],'需求数量为录入值，单价由请购经办人填写');
  assert.throws(()=>cmd(p,pr.id,'submit',maker),/单价须为数字/);
  p=warn(p,'decide',{task:starch.id,decision:'交补料',qty:90.125,reason:'玉米淀粉无库存',requestId:'S-1'},reviewer);
  assert.equal(p.docs[p.warningTasks.find(t=>t.id===starch.id).handoff.id].lines[0].qty,90.125,'多任务各自派生');
  p=cmd(p,pr.id,'cancel',maker,{reason:'本月已有在途订单'});
  const reopened=p.warningTasks.find(t=>t.id===glucose.id);assert.equal(warningTaskState(p,reopened),'待质量评审');
  p=warn(p,'decide',{task:glucose.id,decision:'关闭',reason:'在途订单可覆盖缺口',requestId:'G-4'},reviewer);
  const closed=p.warningTasks.find(t=>t.id===glucose.id);
  assert.equal(closed.status,'已关闭');assert.deepEqual(closed.reviews.map(r=>r.decision),['交补料','关闭']);
  assert.ok(workbenchQueues(p,reviewer,'quality').find(q=>q.key==='warningReviews'),'质量工作台有评审队列');
  invariants(s);invariants(p);
});

// F-PKG fixtures: a registered returnable container, an approved shipment for the customer and a deposit receipt.
function packageBasis(){
  let s=publishContainer(seed(modules),modules,'SIM-周转桶','周转');
  s=publishContainer(s,modules,'SIM-内衬袋','一次性');
  const shipped=approvedShipment(s,modules,customer);s=shipped.s;
  s=treasuryAction(s,'incoming',{currency:'CNY',number:'DEP-IN-1',customer,amount:100000,date:'2026-09-25'},maker);
  return {s,ship:shipped.ship};
}
function issueDraft(s,ship,{id=PKG,deposit=1000,fund='DEP-IN-1',lines=[{id:'L1',name:'SIM-周转桶',source:'新启用',sent:10,quality:'SIM-新桶来料验收'}],rent='SIM 合同第5条：按月计租（费率由合同确认）'}={}){
  if(!id){const made=create(s,modules,'PKG',maker);s=made.s;id=made.id;}
  return {s:save(s,modules,id,{fields:{客户:customer,原发出单:ship,使用范围:'SIM 生物多糖A成品周转，限客户收货仓',押金金额:deposit,计租依据:rent,退还方式:'回收验收后原路退回',押金到账流水:fund},lines},maker),id};
}
const issue=(s,id)=>cmd(submitApprove(s,id),id,'execute',executor);
const pkg=(s,action,payload,user=executor)=>packageAction(s,action,payload,user);

test('F-PKG-N01 the issue draft takes each identity from the container resource and carries no default count or deposit',()=>{
  let {s,ship}=packageBasis();
  assert.deepEqual(['押金金额','计租依据','退还方式','使用范围','押金到账流水'].map(k=>s.docs[PKG].fields[k]),['','','','',''],'演示草稿不预置押金与计租');
  assert.equal(s.docs[PKG].lines[0].sent,'');assert.equal(lineDefaults('packages',0).sent,'');
  ({s}=issueDraft(s,ship,{lines:[{id:'L1',name:'SIM-周转桶',identity:'一次性',source:'新启用',sent:10,quality:'新桶验收'},{id:'L2',name:'SIM-内衬袋',identity:'周转',source:'新启用',sent:20,quality:'内衬袋来料检验'}]}));
  assert.deepEqual(s.docs[PKG].lines.map(l=>l.identity),['周转','一次性'],'身份随器具档案，手填值不生效');
  const unknown=issueDraft(s,ship,{lines:[{id:'L1',name:'未登记托盘',source:'新启用',sent:5,quality:'验收'}]}).s;
  assert.equal(unknown.docs[PKG].lines[0].identity,'');
  assert.throws(()=>cmd(unknown,PKG,'submit',maker),/未在仓储资源（资源类型：器具）登记/);
});

test('F-PKG-N02 submission needs scope, quality evidence for new containers and only cleaned containers for reuse',()=>{
  const {s:base,ship}=packageBasis();
  const refuse=(options,pattern,fields={})=>{let s=issueDraft(base,ship,options).s;if(Object.keys(fields).length)s=save(s,modules,PKG,{fields},maker);assert.throws(()=>cmd(s,PKG,'submit',maker),pattern);};
  refuse({},/请填写使用范围/,{使用范围:''});
  refuse({lines:[{id:'L1',name:'SIM-周转桶',source:'新启用',sent:10,quality:''}]},/包装质量依据/);
  refuse({lines:[{id:'L1',name:'SIM-周转桶',source:'新启用',sent:2.5,quality:'验收'}]},/整数件/);
  refuse({lines:[{id:'L1',name:'SIM-周转桶',source:'',sent:10,quality:'验收'}]},/器具来源/);
  refuse({deposit:0,fund:'',lines:[{id:'L1',name:'SIM-内衬袋',source:'清洗回用',sent:10,quality:''}]},/一次性包装不能回用/);
  refuse({deposit:1000,fund:'',lines:[{id:'L1',name:'SIM-内衬袋',source:'新启用',sent:10,quality:'验收'}]},/一次性包装不收取押金/);
  refuse({lines:[{id:'L1',name:'SIM-周转桶',source:'清洗回用',sent:6,quality:''}]},/已清洗可回用 0 件，不足本单回用 6 件/);
  refuse({deposit:''},/请填写押金金额/);
  refuse({deposit:-5},/按合同填写押金金额/);
  refuse({rent:''},/计租依据/);
  // A one-time-only issue needs no deposit terms; a corrected draft passes after rejection.
  let s=issueDraft(base,ship,{deposit:'',fund:'',rent:'',lines:[{id:'L1',name:'SIM-内衬袋',source:'新启用',sent:20,quality:'内衬袋来料检验'}]}).s;
  s=save(s,modules,PKG,{fields:{退还方式:''}},maker);
  s=cmd(s,PKG,'submit',maker);assert.equal(s.docs[PKG].status,'待审核');assert.equal(s.docs[PKG].packageCheck.deposit,null);
  s=cmd(s,PKG,'reject',reviewer,{reason:'补充周转桶'});
  s=save(s,modules,PKG,{fields:{押金金额:800,计租依据:'SIM 合同第5条',退还方式:'回收后退回'},lines:[...s.docs[PKG].lines,{id:'L2',name:'SIM-周转桶',source:'新启用',sent:4,quality:'新桶验收'}]},maker);
  s=cmd(s,PKG,'submit',maker);assert.deepEqual(s.docs[PKG].packageCheck.lines.map(l=>[l.name,l.identity,l.sent]),[['SIM-内衬袋','一次性',20],['SIM-周转桶','周转',4]]);
});

test('F-PKG-N03 the frozen check counts outstanding containers across documents; a deposit receipt is never an order guarantee or a clearing source',()=>{
  let {s,ship}=packageBasis();
  // A receipt already guaranteeing an order cannot become the deposit.
  s=treasuryAction(s,'incoming',{currency:'CNY',number:'PAY-IN-2',customer,amount:50000,date:'2026-09-25'},maker);
  s=treasuryAction(s,'allocate',{fund:'PAY-IN-2',order:'SO-202609-0001',amount:20000,source:'ALLOC-T'},maker);
  assert.throws(()=>cmd(issueDraft(s,ship,{fund:'PAY-IN-2'}).s,PKG,'submit',maker),/押金不得当作货款保障/);
  assert.throws(()=>cmd(issueDraft(s,ship,{deposit:1200}).s,PKG,'submit',maker),/可用余额不足本单押金/);
  const draftShip=Object.values(s.docs).find(d=>d.code==='SHIP'&&d.status==='草稿');
  const wrongShip=save(issueDraft(s,ship).s,modules,PKG,{fields:{原发出单:draftShip.id}},maker);
  assert.throws(()=>cmd(wrongShip,PKG,'submit',maker),/原发出单须为同一客户、同一组织已批准或已完成的销售出库单/);
  ({s}=issueDraft(s,ship,{lines:[{id:'L1',name:'SIM-周转桶',source:'新启用',sent:10,quality:'新桶验收'},{id:'L2',name:'SIM-内衬袋',source:'新启用',sent:20,quality:'内衬袋检验'}]}));
  s=cmd(s,PKG,'submit',maker);
  const check=s.docs[PKG].packageCheck;
  assert.deepEqual(check.outstanding,{'SIM-周转桶':{before:0,after:10}});assert.deepEqual(check.deposit,{amount:100000,fund:'DEP-IN-1',source:'押金到账 DEP-IN-1'});
  s=cmd(cmd(s,PKG,'approve',reviewer),PKG,'execute',executor);
  const fund=s.funds.find(f=>f.id==='DEP-IN-1');assert.deepEqual([fund.purpose,fund.depositFor],['押金',PKG]);
  assert.throws(()=>treasuryAction(s,'allocate',{fund:'DEP-IN-1',order:'SO-202609-0001',amount:100,source:'ALLOC-DEP'},maker),/押金不得当作货款保障/);
  const ar=structuredClone(s);ar.receivables.push({id:'AR-TEST',customer,org:s.organization,open:100,amount:100,type:'无条件应收'});
  assert.throws(()=>clearIncoming(ar,{id:'CLR-TEST',date:'2026-09-30',org:s.organization,fields:{}},[{receivable:'AR-TEST',fund:'DEP-IN-1',amount:100}]),/器具押金，不能用于应收核销/);
  // A second issue to the same customer starts from the outstanding count of the first document.
  const second=issueDraft(s,ship,{id:null,deposit:0,fund:'',lines:[{id:'L1',name:'SIM-周转桶',source:'新启用',sent:3,quality:'新桶验收'}]});
  const submitted=cmd(second.s,second.id,'submit',maker);
  assert.deepEqual(submitted.docs[second.id].packageCheck.outstanding,{'SIM-周转桶':{before:10,after:13}});
  assert.equal(submitted.docs[second.id].packageCheck.deposit.source,'合同约定无押金');
  invariants(s);
});

test('F-PKG-N04 approval confirms deposit and rent basis that stay locked; one issue per approval; an unissued approval can be withdrawn',()=>{
  let {s,ship}=packageBasis();({s}=issueDraft(s,ship,{deposit:900}));
  s=cmd(s,PKG,'submit',maker);
  assert.throws(()=>cmd(s,PKG,'approve',maker),/审核人|分离/);
  s=cmd(s,PKG,'reject',reviewer,{reason:'押金应按合同 1000 元'});
  s=save(s,modules,PKG,{fields:{押金金额:1000}},maker);s=cmd(s,PKG,'submit',maker);s=cmd(s,PKG,'approve',reviewer);
  assert.deepEqual(s.docs[PKG].approvalHistory.map(r=>r.result),['已退回','已批准']);
  assert.throws(()=>save(s,modules,PKG,{fields:{押金金额:999}},executor),/押金金额已偏离审批版本/);
  assert.throws(()=>save(s,modules,PKG,{fields:{计租依据:'改为按周计租'}},executor),/计租依据已偏离审批版本/);
  assert.throws(()=>cmd(s,PKG,'execute',as(reviewer,'执行员')),/当前用户无执行权限|审批人不能执行/,'实际岗位授权不能由调用参数伪造');
  s=cmd(s,PKG,'execute',executor);
  assert.deepEqual([s.docs[PKG].status,s.docs[PKG].packageIssue.deposit.amount,s.docs[PKG].packageIssue.lines[0].sent],['在外待回收',100000,10]);
  const replay=cmd(s,PKG,'execute',executor);assert.equal(replay.revision,s.revision,'重复确认发出不重复发出');
  // Two approved reuses competing for a pool of 5: the second execution is refused.
  s=pkg(s,'return',{document:PKG,line:'L1',received:5,damaged:0,date:'2026-09-27',evidence:'点数验收',requestId:'RET-POOL'});
  s=pkg(s,'clean',{document:PKG,return:s.packageReturns[0].id,date:'2026-09-28',evidence:'CIP 清洗与外观检查',requestId:'CLEAN-POOL'});
  const a=issueDraft(s,ship,{id:null,deposit:0,fund:'',lines:[{id:'L1',name:'SIM-周转桶',source:'清洗回用',sent:3,quality:''}]});s=submitApprove(a.s,a.id);
  const b=issueDraft(s,ship,{id:null,deposit:0,fund:'',lines:[{id:'L1',name:'SIM-周转桶',source:'清洗回用',sent:3,quality:''}]});s=submitApprove(b.s,b.id);
  s=cmd(s,a.id,'execute',executor);assert.equal(packagePool(s,'SIM-周转桶',s.organization).available,2);
  assert.throws(()=>cmd(s,b.id,'execute',executor),/已清洗可回用 2 件，不足本单回用 3 件/);
  const withdrawn=cmd(s,b.id,'cancel',maker,{reason:'可用桶不足，改日发出'});
  assert.equal(withdrawn.docs[b.id].status,'已取消');assert.equal(packagePool(withdrawn,'SIM-周转桶',s.organization).available,2,'撤回不改变可回用数');
  invariants(s);
});

test('F-PKG-N05 returns are partial, never exceed the outstanding quantity and become reusable only after a confirmed cleaning',()=>{
  let {s,ship}=packageBasis();
  ({s}=issueDraft(s,ship,{lines:[{id:'L1',name:'SIM-周转桶',source:'新启用',sent:10,quality:'新桶验收'},{id:'L2',name:'SIM-内衬袋',source:'新启用',sent:20,quality:'内衬袋检验'}]}));s=issue(s,PKG);
  assert.throws(()=>pkg(s,'return',{document:PKG,line:'L2',received:5,damaged:0,date:'2026-09-27',evidence:'点数',requestId:'R-0'}),/一次性包装不回收/);
  assert.throws(()=>pkg(s,'return',{document:PKG,line:'L1',received:4,damaged:1,date:'2026-09-27',evidence:'点数',requestId:'R-0'},maker),/仓储执行岗位/);
  assert.throws(()=>pkg(s,'return',{document:PKG,line:'L1',received:4,damaged:1,date:'2026-09-24',evidence:'点数',requestId:'R-0'}),/不能早于发出日期/);
  s=pkg(s,'return',{document:PKG,line:'L1',received:4,damaged:1,date:'2026-09-27',evidence:'客户退回点数，1 件变形',requestId:'R-1'});
  assert.equal(pkg(s,'return',{document:PKG,line:'L1',received:4,damaged:1,date:'2026-09-27',evidence:'客户退回点数，1 件变形',requestId:'R-1'}).packageReturns.length,1,'同一回收请求重放');
  assert.throws(()=>pkg(s,'return',{document:PKG,line:'L1',received:3,damaged:1,date:'2026-09-27',evidence:'客户退回点数，1 件变形',requestId:'R-1'}),/同一回收标识对应不同/);
  s=pkg(s,'return',{document:PKG,line:'L1',received:3,damaged:0,date:'2026-09-28',evidence:'第二批回收',requestId:'R-2'});
  const line=s.docs[PKG].packageIssue.lines[0];
  assert.deepEqual(packageLineBalance(s,s.docs[PKG],line),{sent:10,received:7,damaged:1,outstanding:2,pendingCleaning:7});
  assert.throws(()=>pkg(s,'return',{document:PKG,line:'L1',received:3,damaged:0,date:'2026-09-29',evidence:'超量',requestId:'R-3'}),/超过 SIM-周转桶 当前在外数量 2 件/);
  assert.deepEqual(shipmentOutstanding(s,ship,s.organization),{'SIM-周转桶':2},'同一原发出单跨单在外合计');
  assert.equal(s.docs[PKG].status,'在外待回收');
  assert.ok(packageQueueRows(s,executor,'warehouse').some(r=>r.id===PKG&&r.action==='登记回收或清洗'));
  // Returned but uncleaned containers are not reusable; a confirmed cleaning releases exactly that return.
  const reuse=issueDraft(s,ship,{id:null,deposit:0,fund:'',lines:[{id:'L1',name:'SIM-周转桶',source:'清洗回用',sent:3,quality:''}]});
  assert.throws(()=>cmd(reuse.s,reuse.id,'submit',maker),/回收后未确认清洗的 7 件不能再用/);
  const first=s.packageReturns[0].id;
  assert.throws(()=>pkg(s,'clean',{document:PKG,return:first,date:'2026-09-28',evidence:' ',requestId:'C-0'}),/清洗及包装质量验收依据/);
  s=pkg(s,'clean',{document:PKG,return:first,date:'2026-09-28',evidence:'CIP 清洗记录 CL-0928',requestId:'C-1'});
  assert.equal(pkg(s,'clean',{document:PKG,return:first,date:'2026-09-28',evidence:'CIP 清洗记录 CL-0928',requestId:'C-1'}).revision,s.revision,'重复清洗确认不重复');
  assert.throws(()=>pkg(s,'clean',{document:PKG,return:first,date:'2026-09-29',evidence:'再次清洗',requestId:'C-2'}),/已确认清洗/);
  assert.deepEqual(packagePool(s,'SIM-周转桶',s.organization),{cleaned:4,reused:0,available:4,pendingCleaning:3,damaged:1});
  const reused=issueDraft(s,ship,{id:null,deposit:0,fund:'',lines:[{id:'L1',name:'SIM-周转桶',source:'清洗回用',sent:3,quality:''}]});
  assert.equal(cmd(reused.s,reused.id,'submit',maker).docs[reused.id].status,'待审核');
  s=pkg(s,'return',{document:PKG,line:'L1',received:2,damaged:0,date:'2026-09-29',evidence:'余量回收',requestId:'R-4'});
  assert.equal(s.docs[PKG].status,'押金待核销','全部回收后待押金核销');
  invariants(s);
});

test('F-PKG-N06 refund and damage deduction stay within the deposit, go to the independent payment flow and recover from failed or unknown results',()=>{
  let {s,ship}=packageBasis();({s}=issueDraft(s,ship));s=issue(s,PKG);
  assert.throws(()=>pkg(s,'settle',{document:PKG,refund:100,deduction:0,reason:'退款',date:'2026-09-30',number:'REF-0',requestId:'ST-0'},poster),/尚无回收记录/);
  s=pkg(s,'return',{document:PKG,line:'L1',received:9,damaged:1,date:'2026-09-28',evidence:'全部回收，1 件破损',requestId:'R-ALL'});
  assert.ok(packageQueueRows(s,poster,'finance').some(r=>r.id===PKG&&r.action==='核销押金'));
  assert.throws(()=>pkg(s,'settle',{document:PKG,refund:100,deduction:0,reason:'退款',date:'2026-09-30',number:'REF-0',requestId:'ST-0'},executor),/往来会计/);
  assert.throws(()=>pkg(s,'settle',{document:PKG,refund:100,deduction:0,reason:'退款',date:'2026-09-30',number:'REF-0',requestId:'ST-0'},as(executor,'记账员')),/往来会计|不能是器具回收验收人/,'实际岗位授权不能由调用参数伪造');
  assert.throws(()=>pkg(s,'settle',{document:PKG,refund:800,deduction:300,reason:'超额',date:'2026-09-30',number:'REF-0',requestId:'ST-0'},poster),/超过押金余额 1000.00 元/);
  s=pkg(s,'settle',{document:PKG,refund:600,deduction:100,reason:'按合同扣破损 1 件，余款先退 600',date:'2026-09-30',number:'REF-PKG-1',requestId:'ST-1'},poster);
  const instruction=s.paymentInstructions.find(i=>i.number==='REF-PKG-1');
  assert.deepEqual([instruction.kind,instruction.status,instruction.amount,instruction.fund,instruction.source],['退款','待审核',60000,'DEP-IN-1',PKG]);
  assert.deepEqual(packageDepositBalance(s,s.docs[PKG]),{amount:100000,refunded:0,inFlight:60000,released:0,deducted:10000,balance:30000,fund:'DEP-IN-1',unknown:false});
  assert.equal(fundBalance(s,'DEP-IN-1').free,30000,'扣款部分不再可退');
  assert.equal(s.depositSettlements[0].deductionAccounting,'扣款科目待企业确认，未生成凭证');
  assert.equal(pkg(s,'settle',{document:PKG,refund:600,deduction:100,reason:'按合同扣破损 1 件，余款先退 600',date:'2026-09-30',number:'REF-PKG-1',requestId:'ST-1'},poster).paymentInstructions.length,1,'同一核销请求只生成一条退款指令');
  assert.throws(()=>pkg(s,'settle',{document:PKG,refund:500,deduction:0,reason:'再退',date:'2026-09-30',number:'REF-PKG-1',requestId:'ST-1'},poster),/同一押金核销标识对应不同内容/);
  // Independent payment flow: approval by the reviewer, the simulated bank by the cashier; unknown first queries the original.
  s=treasuryAction(s,'approve',{instruction:instruction.id},reviewer);
  s=treasuryAction(s,'result',{instruction:instruction.id,eventId:'BANK-REF-1',result:'结果未知',sequence:1,date:'2026-09-30'},executor);
  assert.throws(()=>pkg(s,'settle',{document:PKG,refund:100,deduction:0,reason:'再退',date:'2026-09-30',number:'REF-PKG-2',requestId:'ST-2'},poster),/结果未知|先在收付款管理查询原指令/);
  s=treasuryAction(s,'result',{instruction:instruction.id,eventId:'BANK-REF-2',result:'失败',sequence:2,date:'2026-09-30'},executor);
  assert.deepEqual(['released','balance'].map(k=>packageDepositBalance(s,s.docs[PKG])[k]),[60000,90000],'退款失败后押金余额恢复');
  s=pkg(s,'settle',{document:PKG,refund:900,deduction:0,reason:'退款失败后重新退还余款',date:'2026-09-30',number:'REF-PKG-3',requestId:'ST-3'},poster);
  assert.equal(s.docs[PKG].status,'已完成','押金核销交付款流程后单据完成');
  const retry=s.paymentInstructions.find(i=>i.number==='REF-PKG-3');
  s=treasuryAction(s,'approve',{instruction:retry.id},reviewer);
  s=treasuryAction(s,'result',{instruction:retry.id,eventId:'BANK-REF-3',result:'成功',sequence:1,date:'2026-09-30'},executor);
  assert.deepEqual(['refunded','inFlight','deducted','balance'].map(k=>packageDepositBalance(s,s.docs[PKG])[k]),[90000,0,10000,0]);
  assert.ok(s.cashEvents.some(e=>e.source===retry.id&&e.direction===-1),'银行出账已形成');
  invariants(s);
});

test('F-PKG-N06 an unbound deposit is identified at settlement; a deduction needs damaged returns',()=>{
  let {s,ship}=packageBasis();({s}=issueDraft(s,ship,{fund:''}));s=issue(s,PKG);
  assert.equal(s.docs[PKG].packageIssue.deposit.source,'合同约定押金，尚未关联到账（是否须先收押金后发出待企业确认）');
  s=pkg(s,'return',{document:PKG,line:'L1',received:10,damaged:0,date:'2026-09-28',evidence:'全部完好',requestId:'R-ALL'});
  assert.throws(()=>pkg(s,'settle',{document:PKG,refund:0,deduction:100,reason:'扣款',date:'2026-09-30',requestId:'ST-D'},poster),/没有破损回收记录/);
  assert.throws(()=>pkg(s,'settle',{document:PKG,refund:1000,deduction:0,reason:'退押金',date:'2026-09-30',number:'REF-U',requestId:'ST-U'},poster),/尚未关联到账流水/);
  s=pkg(s,'settle',{document:PKG,refund:1000,deduction:0,reason:'全部完好退押金',date:'2026-09-30',number:'REF-U',fund:'DEP-IN-1',requestId:'ST-U2'},poster);
  assert.equal(s.docs[PKG].packageIssue.deposit.fund,'DEP-IN-1');assert.equal(s.funds.find(f=>f.id==='DEP-IN-1').purpose,'押金');
  assert.equal(s.docs[PKG].status,'已完成');
  invariants(s);
});
