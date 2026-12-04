import {saveCountForReview} from './helpers/blind-count-fixture.mjs';
import {prepareResourceRevision} from '../src/domain/resource-references.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {seed,users,save,command,create,recordError} from '../src/erp-store.mjs';
import {prepareStock,inventoryStatus,stockControl,directReleaseBlock} from '../src/domain/inventory.mjs';
import {closingChecks} from '../src/domain/ledger.mjs';
import {transferAction,transferRows} from '../src/domain/transfers.mjs';
import {tankDraftOf} from '../src/domain/tank.mjs';
import {externalReceiptLines} from '../src/domain/third-party-storage.mjs';
import {countDifferenceSummary} from '../src/domain/inventory-controls.mjs';
import {workbenchQueues} from '../src/workbench.mjs';
import {withTankResources} from './helpers/tank-fixture.mjs';
import {withExternalWarehouse,dispatchToExternal,fillInboundReceipt,simCustodian,simExternalLocation,simAttachment} from './helpers/external-storage-fixture.mjs';

// G-GAP-60 package tank-3pl-count: F-TANK-N01/N02/N03/N06, F-3PL-N01/N02/N05/N06, field findings F-COUNT-N02/N06 and F-STK-N02.
// All tanks, external warehouses and custodians here are 演练 (SIM) data, not enterprise facts or policy.
const modules=JSON.parse(fs.readFileSync(new URL('../src/modules.json',import.meta.url)));
const [maker,reviewer,executor,poster]=users;
const cmd=(s,k,type,user=executor,values={})=>command(s,modules,k,type,user,values);
const lot=(s,id)=>s.batches.find(b=>b.id===id);
const approved=(s,k)=>cmd(cmd(s,k,'submit',maker),k,'approve',reviewer);

// ---------- F-TANK ----------
const method='SIM-演练修正方法 V2（企业计量口径待确认）';
const reading=(tank,phase,volume,time,extra={})=>({tank,phase,readAt:'2026-09-25T'+time,level:tank==='来源罐'?3.215:1.08,temperature:36.5,density:1080,volume,factor:0.998,meter:tank==='来源罐'?'SIM-LT-A':'SIM-LT-B',tableVersion:'SIM-罐容表 V3',...extra});
const readings=(targetAfter=0.198)=>[reading('来源罐','作业前',0.5,'08:00'),reading('来源罐','作业后',0.4,'10:00'),reading('目标罐','作业前',0.1,'08:05'),reading('目标罐','作业后',targetAfter,'10:05')];
function publishTank(s,name,valid){
  const prior=s.published.filter(p=>p.code==='RM'&&p.org===s.organization&&p.fields?.['资源名称']===name).at(-1);
  const rm=create(s,modules,'RM',maker);s=rm.s;if(prior)prepareResourceRevision(s,prior.source,s.docs[rm.id]);
  // F-RM-N03 publishes only a resource valid on its business date; an expiring one is published the day it expires.
  s=save(s,modules,rm.id,{fields:{业务日期:valid<'2026-09-25'?valid:'2026-09-25',资源名称:name,资源类型:'储罐',资源规格:'SIM-演练罐规格',规格依据:'SIM-演练计量证据',资料属性:'演示资料',生效日期:valid<'2026-09-25'?valid:'2026-09-25',有效容量:20,容量维度:'质量',证书版本:'SIM-CERT-V1',容积:20,容量单位:'kg',允许物料:'葡萄糖溶液',检定有效期:valid,检定证书号:`SIM-CERT-${name}`,标定版本:`SIM-CAL-${name}-V1`},lines:[{id:'L1',name,capacity:20,effectiveCapacity:20,material:'葡萄糖溶液',clean:'每批清洗'}]},maker);
  s=approved(s,rm.id);
  s=cmd(s,rm.id,'reviewCalibration',reviewer,{requestId:`SIM-TANK-CAL-${rm.id}`,reason:'演练储罐检定证书与标定版本复核一致'});
  return cmd(s,rm.id,'execute');
}
function approvedMove(s){
  const created=create(s,modules,'MOV',maker);s=created.s;
  s=save(s,modules,created.id,{fields:{...s.docs['MOV-202609-0001'].fields},lines:structuredClone(s.docs['MOV-202609-0001'].lines)},maker);
  return {s:approved(s,created.id),id:created.id};
}
function tankSetup(){
  let s=withTankResources(seed(modules),modules,['演练储罐 A','演练储罐 B']);
  lot(s,'RM20260901').location='演练储罐 A'; // Explicit physical source of this fixture's stock before the new strict transfer.
  const second={...structuredClone(lot(s,'RM20260901')),id:'TK-SIM-02',qty:300,cost:600000,location:'演练储罐 A'};delete second.ranges;delete second.rangeEnd;
  s.batches.push(second);prepareStock(s,second);
  s=approved(s,'MOV-202609-0001');const movA='MOV-202609-0001',moved=approvedMove(s);s=moved.s;const movB=moved.id;
  const created=create(s,modules,'TANK',maker);s=created.s;const k=created.id;
  s=save(s,modules,k,{fields:{罐组:'演练储罐组',来源罐:'演练储罐 A',目标罐:'演练储罐 B',计量主源:'目标罐入罐量',修正方法及版本:method},lines:[{id:'L1',batch:'RM20260901',qty:60},{id:'L2',batch:'TK-SIM-02',qty:46.284}],
    tank:{readings:readings(),flows:[{tank:'来源罐',direction:'流出',qty:1.5,source:movA},{tank:'目标罐',direction:'流出',qty:1.2,source:movB},{tank:'目标罐',direction:'流入',qty:0.8,source:movA}]}},maker);
  return {s,k,movA,movB};
}

test('F-TANK-N01 readings start empty, pair level, temperature and density per reading and need valid tank metering',()=>{
  let s=seed(modules);const created=create(s,modules,'TANK',maker);s=created.s;const k=created.id;
  assert.equal(s.docs[k].fields['计量主源'],'','计量主源无默认值');assert.equal(s.docs[k].fields['修正方法及版本'],'','修正方法不预置企业口径');
  assert.deepEqual(tankDraftOf(s.docs[k]).readings.map(r=>[r.tank,r.phase,r.level,r.temperature,r.density,r.volume,r.factor]),[['来源罐','作业前','','','','',''],['来源罐','作业后','','','','',''],['目标罐','作业前','','','','',''],['目标罐','作业后','','','','','']]);
  s=save(s,modules,k,{fields:{罐组:'演练储罐组',来源罐:'演练储罐 A',目标罐:'演练储罐 B',计量主源:'来源罐出罐量',修正方法及版本:method},lines:[{id:'L1',batch:'RM20260901',qty:1}],tank:{readings:readings(),flows:[]}},maker);
  assert.deepEqual(s.docs[k].tankReadings.map(r=>[r.level,r.temperature,r.density,r.factor]),[[3.215,36.5,1080,0.998],[3.215,36.5,1080,0.998],[1.08,36.5,1080,0.998],[1.08,36.5,1080,0.998]],'非默认读数原样保存');
  assert.throws(()=>save(s,modules,k,{tank:{readings:readings(),flows:[]}},reviewer),/编辑权限/,'只有经办人可修改读数');
  assert.throws(()=>cmd(s,k,'submit',maker),/不是已启用的储罐资源/);
  s=withTankResources(s,modules,['演练储罐 A']);
  s=publishTank(s,'演练储罐 B','2026-09-24');
  assert.throws(()=>cmd(s,k,'submit',maker),/计量检定有效期 2026-09-24 早于读数日期 2026-09-25/);
  s=publishTank(s,'演练储罐 B','2027-06-30');
  const without=readings();without[1].temperature='';
  assert.throws(()=>cmd(save(s,modules,k,{tank:{readings:without,flows:[]}},maker),k,'submit',maker),/来源罐作业后温度（℃）须填写数字/,'温度与液位须同时登记');
  const reversed=readings();reversed[3].readAt='2026-09-25T07:00';
  assert.throws(()=>cmd(save(s,modules,k,{tank:{readings:reversed,flows:[]}},maker),k,'submit',maker),/目标罐作业后读数时间须晚于作业前读数时间/);
  const noTable=readings();noTable[2].tableVersion='';
  assert.throws(()=>cmd(save(s,modules,k,{tank:{readings:noTable,flows:[]}},maker),k,'submit',maker),/目标罐作业前罐容表版本/);
  assert.throws(()=>cmd(save(s,modules,k,{fields:{修正方法及版本:''}},maker),k,'submit',maker),/修正方法与罐容表口径待企业确认/);
});

test('F-TANK-N02/N03 boundary and frozen check: one main source, referenced concurrent flows, 入罐=净增加+同期出−其他入, reject and resubmit',()=>{
  let {s,k,movA,movB}=tankSetup();
  assert.throws(()=>cmd(save(s,modules,k,{fields:{计量主源:''}},maker),k,'submit',maker),/唯一计量主源/);
  const draftSource=create(s,modules,'MOV',maker);
  const badFlows=[{tank:'来源罐',direction:'流出',qty:1.5,source:draftSource.id}];
  assert.throws(()=>cmd(save(draftSource.s,modules,k,{tank:{readings:readings(),flows:badFlows}},maker),k,'submit',maker),/须引用本组织已提交的/);
  const twice=[{tank:'来源罐',direction:'流出',qty:1,source:movA},{tank:'来源罐',direction:'流出',qty:0.5,source:movA}];
  assert.throws(()=>cmd(save(s,modules,k,{tank:{readings:readings(),flows:twice}},maker),k,'submit',maker),/重复申报同一来源单据/);
  s=cmd(s,k,'submit',maker);const d=s.docs[k],check=d.tankCheck;
  assert.equal(d.status,'待审核');
  assert.deepEqual([check.sourceNet,check.sourceOtherOut,check.sourceOut],[107.784,1.5,106.284],'出罐量＝净减少＋同期其他入－同期其他出');
  assert.deepEqual([check.targetNet,check.targetOtherOut,check.targetOtherIn,check.targetIn],[105.62832,1.2,0.8,106.02832],'入罐量＝净增加＋同期出－其他入');
  assert.equal(check.difference,0.25568);assert.equal(check.correction,-2.58768);assert.equal(check.confirmedQty,106.02832,'计量主源为目标罐入罐量');
  assert.equal(Math.round((d.lines[0].qty+d.lines[1].qty)*1e6)/1e6,106.284);assert.equal(Math.round((d.lines[0].actual+d.lines[1].actual)*1e6)/1e6,106.02832,'入罐量按调出数量分摊到各批');
  assert.ok(d.lines.every(l=>l.location==='演练储罐 B'&&l.actual<l.qty));
  assert.throws(()=>cmd(s,k,'submit',maker),/只有经办人可以提交草稿或退回单据/,'重复提交不生成第二份快照');
  const other=create(s,modules,'TANK',maker);let o=save(other.s,modules,other.id,{fields:{罐组:'演练储罐组',来源罐:'演练储罐 A',目标罐:'演练储罐 B',计量主源:'来源罐出罐量',修正方法及版本:method},lines:[{id:'L1',batch:'TK-SIM-02',qty:1}],tank:{readings:readings(),flows:[{tank:'来源罐',direction:'流出',qty:1.5,source:movA}]}},maker);
  assert.throws(()=>cmd(o,other.id,'submit',maker),new RegExp(`已在储罐作业 ${k} 中申报，不能重复抵减`));
  assert.throws(()=>cmd(s,k,'approve',reviewer),/对照差 0.25568 kg，请在审核意见中写明差异依据/);
  s=cmd(s,k,'reject',reviewer,{reason:'目标罐作业后读数与 DCS 记录不符'});assert.equal(s.docs[k].status,'已退回');
  const gain=save(s,modules,k,{tank:{readings:readings(0.1985),flows:s.docs[k].concurrentFlows}},maker);
  assert.throws(()=>cmd(gain,k,'submit',maker),/入罐量 106.56724 kg 大于出罐量 106.284 kg/,'入罐大于出罐不设容差、不记盘盈');
  s=save(s,modules,k,{tank:{readings:readings(0.1981),flows:s.docs[k].concurrentFlows}},maker);
  s=cmd(s,k,'submit',maker);assert.deepEqual([s.docs[k].tankCheck.targetIn,s.docs[k].tankCheck.difference],[106.136104,0.147896]);assert.notEqual(s.docs[k].tankCheck.fingerprint,check.fingerprint,'重提生成新的冻结结果');
  s=cmd(s,k,'approve',reviewer,{reason:'差异为管线存液，执行后复核在管量'});assert.equal(s.docs[k].status,'已批准');
  assert.throws(()=>save(s,modules,k,{tank:{readings:readings(),flows:[]}},executor),/已送审/,'批准后读数不能改写');
  const tampered=structuredClone(s);tampered.docs[k].tankReadings[0].volume=0.51;
  assert.throws(()=>cmd(tampered,k,'execute'),/已偏离提交时冻结的核差结果/,'执行时复核冻结依据');
  assert.equal(cmd(s,k,'cancel',maker,{reason:'计划改期'}).docs[k].status,'已取消','已批准未执行可撤回（X5）');
});

test('F-TANK-N05/N06 both ends move once, the difference waits in a held in-pipe lot and an independent review confirms or records it',()=>{
  let {s,k}=tankSetup();s=cmd(s,k,'submit',maker);s=cmd(s,k,'approve',reviewer,{reason:'差异为管线存液'});
  const vouchers=s.vouchers.length,before=[lot(s,'RM20260901').qty,lot(s,'TK-SIM-02').qty];
  assert.throws(()=>cmd(s,k,'execute',reviewer),/执行权限/);
  s=cmd(s,k,'execute');const d=s.docs[k],execution=d.tankExecution;
  assert.equal(d.status,'待计量复核');
  assert.deepEqual([lot(s,'RM20260901').qty,lot(s,'TK-SIM-02').qty],[before[0]-60,Math.round((before[1]-46.284)*1e6)/1e6]);
  assert.equal(execution.pipeQty,0.25568);assert.equal(execution.lines.length,2);
  const pipes=execution.lines.map(l=>lot(s,l.pipe));
  assert.equal(Math.round(pipes.reduce((n,b)=>n+b.qty,0)*1e6)/1e6,0.25568);
  assert.ok(pipes.every(b=>inventoryStatus(s,b).available===0&&s.holds.some(h=>h.batch===b.id&&h.active&&h.kind==='在管待复核')),'在管批冻结待复核');
  assert.ok(execution.lines.every(l=>lot(s,l.target).location==='演练储罐 B'&&lot(s,l.target).quality==='已放行'));
  assert.equal(s.vouchers.length,vouchers,'对照差不记损耗凭证');
  assert.deepEqual(cmd(s,k,'execute'),s,'重复点击返回原执行结果');
  assert.ok(closingChecks(s,{period:'2026-09',org:d.org}).some(r=>r.id==='physical'&&!r.ok&&r.detail.includes(k)),'待计量复核阻断数量截止');
  assert.equal(workbenchQueues(s,reviewer,'warehouse').find(q=>q.key==='tankReviews').rows.find(r=>r.id===k).action,'计量复核','审核员工作台出现计量复核任务');
  assert.equal(workbenchQueues(s,executor,'warehouse').find(q=>q.key==='tankReviews').rows.find(r=>r.id===k).action,'查看计量复核','执行人不能复核本人记录的移动');
  const values={requestId:'TANK-REVIEW-1',pipeQty:0.2,reviewedAt:'2026-09-25T16:00',reason:'管线容积核算 0.2 kg'};
  assert.throws(()=>cmd(s,k,'reviewTank',executor,values),/审核员独立办理/);
  assert.throws(()=>cmd(s,k,'reviewTank',maker,values),/审核员独立办理/);
  assert.throws(()=>cmd(s,k,'reviewTank',reviewer,{...values,reviewedAt:'2026-09-25T09:00'}),/复核时间不能早于作业后读数时间/);
  s=cmd(s,k,'reviewTank',reviewer,values);
  assert.equal(s.docs[k].status,'待计量复核','差异未明保持待复核');assert.equal(s.docs[k].exception.origin,'计量复核');
  assert.equal(s.docs[k].tankReviews[0].unexplained,0.05568);assert.equal(s.docs[k].tankReviews[0].conclusion,'差异未明');
  assert.ok(closingChecks(s,{period:'2026-09',org:d.org}).some(r=>r.id==='exceptions'&&!r.ok&&r.detail.includes(k)),'差异未明形成业务异常');
  assert.deepEqual(cmd(s,k,'reviewTank',reviewer,values),s,'同一请求重复提交返回原复核结果，不重复登记');
  assert.throws(()=>cmd(s,k,'reviewTank',reviewer,{...values,pipeQty:0.25568}),/同一计量复核标识对应不同内容/);
  const hold=s.holds.find(h=>h.batch===pipes[0].id&&h.active);assert.equal(hold.kind,'在管待复核');
  assert.ok(directReleaseBlock(s,hold,reviewer),'待复核在管控制不能直接解除');
  assert.throws(()=>stockControl(s,{action:'release',batch:hold.batch,hold:hold.id,reason:'自行解除'},reviewer),/不能直接解除/);
  const stk='STK-202609-0001';
  assert.throws(()=>cmd(save(s,modules,stk,{fields:{批次:hold.batch,动作:'解除',冻结记录:hold.id,解除依据:'在管已确认'}},maker),stk,'submit',maker),/在管控制随储罐计量复核办理/);
  const targetsBefore=execution.lines.map(l=>({qty:lot(s,l.target).qty,cost:lot(s,l.target).cost})),pipeCosts=pipes.map(b=>lot(s,b.id).cost);
  s=cmd(s,k,'reviewTank',reviewer,{requestId:'TANK-REVIEW-2',pipeQty:0.25568,reviewedAt:'2026-09-25T18:00',reason:'补测管线存液，复核一致'});
  const done=s.docs[k],record=s.tankMeasurements.find(r=>r.document===k);
  assert.equal(done.status,'已完成');assert.equal(done.exception,null);
  assert.deepEqual([record.mainSource,record.confirmedQty,record.sourceOut,record.targetIn,record.pipeQty],['目标罐入罐量',106.02832,106.284,106.02832,0.25568]);
  // G-GAP-60 D3: the confirmed in-pipe quantity is landed into the target-tank lot with its value and genealogy, not stranded.
  execution.lines.forEach((l,i)=>{
    const target=lot(s,l.target),pipe=lot(s,l.pipe);
    assert.equal(pipe.qty,0,'在管批已并入目标罐');assert.equal(pipe.cost,0);
    assert.equal(Math.round(target.qty*1e6)/1e6,Math.round((targetsBefore[i].qty+l.pipeQty)*1e6)/1e6);assert.equal(target.cost,targetsBefore[i].cost+pipeCosts[i],'价值随数量并入');
    assert.ok(s.genealogy.some(g=>g.from===pipe.id&&g.to===target.id&&g.source===k),'保留在管批到目标罐批的谱系');
    assert.ok(!s.holds.some(h=>h.batch===pipe.id&&h.active),'在管控制已解除');
    assert.equal(done.tankExecution.lines[i].landed.qty,l.pipeQty);
  });
  assert.equal(Math.round(execution.lines.reduce((n,l)=>n+inventoryStatus(s,lot(s,l.target)).available,0)*1e6)/1e6,106.284,'目标罐可用量＝出罐量，无滞留库存');
  assert.equal(s.vouchers.length,vouchers,'并入目标罐不记损耗凭证');
});

test('F-TANK-N06 a failed review is a business exception that the same request resumes',()=>{
  let {s,k}=tankSetup();s=cmd(cmd(cmd(s,k,'submit',maker),k,'approve',reviewer,{reason:'管线存液'}),k,'execute');
  const values={requestId:'TANK-REVIEW-RETRY',pipeQty:0.25568,reviewedAt:'2026-09-25T17:00',reason:''};
  let error;try{cmd(s,k,'reviewTank',reviewer,values);}catch(e){error=e.message;}
  assert.match(error,/核对依据/);
  s=recordError(s,k,reviewer,error,'reviewTank');assert.equal(s.docs[k].exception.origin,'操作失败','复核失败保留为待处理业务异常');
  s=cmd(s,k,'reviewTank',reviewer,{...values,reason:'复核依据已补充'});
  assert.equal(s.docs[k].status,'已完成');assert.equal(s.docs[k].exception,null,'按原请求续办后异常解除');
});

// ---------- F-3PL ----------
function receipt(s,{qty,number,mov}){const created=create(s,modules,'3PL',maker);return {s:fillInboundReceipt(created.s,modules,created.id,{mov,qty,number}),id:created.id};}

test('F-3PL-N01/N02 receipts name an independent configured custodian, the original move and a custody voucher; numbers are unique and the book is the system quantity',()=>{
  let s=seed(modules);const seeded=s.docs['3PL-202609-0001'];
  assert.equal(seeded.fields['保管方'],'','不预置企业保管方');assert.equal(seeded.lines[0].book,'','新行账面数量不再默认 500');
  const draft=create(s,modules,'3PL',maker);s=draft.s;
  s=save(s,modules,draft.id,{fields:{回执类型:'入库',回执编号:'SIM-WH-0',保管方:'某物流公司',货主:'本法人'}},maker);
  assert.throws(()=>cmd(s,draft.id,'submit',maker),/不是本组织在 2026-09-25 已生效的外部代储仓保管方：实际代储业务待企业确认/);
  assert.throws(()=>cmd(save(s,modules,draft.id,{fields:{保管方:'本法人'}},maker),draft.id,'submit',maker),/货主与保管方须独立/);
  let sent=dispatchToExternal(s,modules,100);s=sent.s;
  assert.equal(transferRows(s,sent.mov)[0].available,100);
  s=save(s,modules,draft.id,{fields:{保管方:simCustodian,来源凭证:'MOV-202609-0001'}},maker);
  assert.throws(()=>cmd(s,draft.id,'submit',maker),/入库回执须引用已调出至该保管方外仓的调拨单/);
  s=save(s,modules,draft.id,{fields:{来源凭证:sent.mov}},maker);
  const lines=externalReceiptLines(s,s.docs[draft.id]);assert.deepEqual(lines.map(l=>[l.sourceLine,l.book,l.actual]),[['L1','','']]);
  s=save(s,modules,draft.id,{lines:lines.map(l=>({...l,actual:60,book:500}))},maker);
  assert.equal(s.docs[draft.id].lines[0].book,'','账面数量不能手填');
  assert.throws(()=>cmd(s,draft.id,'submit',maker),/请上传外仓回执或保管凭证附件/);
  s=save(s,modules,draft.id,{attachments:[simAttachment]},maker);
  assert.throws(()=>cmd(save(s,modules,draft.id,{fields:{货主:'演练客户甲'}},maker),draft.id,'submit',maker),/货权为「本法人」，与回执货主「演练客户甲」不一致/);
  s=cmd(s,draft.id,'submit',maker);const d=s.docs[draft.id];
  assert.equal(d.status,'待审核');assert.equal(d.lines[0].book,100,'提交时写入系统在途账面');assert.equal(d.fields['回执来源'],'外仓回执引用（原型记录，未连接外仓系统）');
  const second=receipt(s,{qty:30,number:'SIM-WH-0',mov:sent.mov});
  assert.throws(()=>cmd(second.s,second.id,'submit',maker),/外仓回执编号已被其他回执使用：SIM-WH-0/);
  const over=receipt(s,{qty:50,number:'SIM-WH-OVER',mov:sent.mov});
  assert.throws(()=>cmd(over.s,over.id,'submit',maker),/超过来源可承接余额 40 kg/,'待审核回执占用在途余额');
  s=cmd(s,draft.id,'reject',reviewer,{reason:'回执附件不清晰'});s=save(s,modules,draft.id,{fields:{回执编号:'SIM-WH-0A'}},maker);
  s=cmd(s,draft.id,'submit',maker);assert.equal(s.docs[draft.id].status,'待审核','退回补正后重提');
});

test('F-3PL-N05 inbound receipts reuse partial transfer receiving: the rest stays in transit, quality is untouched and repeats change nothing',()=>{
  let {s,mov}=dispatchToExternal(seed(modules),modules,100);
  let first=receipt(s,{qty:60,number:'SIM-WH-1',mov});s=approved(first.s,first.id);
  assert.throws(()=>cmd(s,first.id,'execute',reviewer),/执行权限/);
  s=cmd(s,first.id,'execute');const d=s.docs[first.id],received=lot(s,d.externalExecution.lines[0].reconBatch);
  assert.equal(d.status,'待三方对账');assert.equal(received.location,simExternalLocation);assert.equal(received.qty,60);assert.equal(received.quality,'已放行','回执不改变质量状态');
  assert.equal(transferRows(s,mov)[0].remaining,40);assert.equal(s.docs[mov].status,'部分接收','未收数量留在途');
  assert.ok(s.transferReceipts.some(r=>r.requestId===`3PL-${first.id}-L1`&&r.qty===60));
  assert.deepEqual(cmd(s,first.id,'execute'),s,'重复执行不重复接收');
  let second=receipt(s,{qty:40,number:'SIM-WH-2',mov});s=cmd(approved(second.s,second.id),second.id,'execute');
  assert.equal(s.docs[mov].status,'已完成');
  const third=receipt(s,{qty:1,number:'SIM-WH-3',mov});assert.throws(()=>cmd(third.s,third.id,'submit',maker),/已无可承接余额/,'在途全部承接后不能再登记入库回执');
  // Outbound: a move dispatched from the external warehouse is confirmed without moving stock again.
  const back=create(s,modules,'MOV',maker);s=back.s;
  s=save(s,modules,back.id,{fields:{...s.docs['MOV-202609-0001'].fields,调出位置:simExternalLocation,调入位置:'原料库 A-01'},lines:[{id:'L1',batch:received.id,qty:25,location:'原料库 A-01',rangeStart:0}]},maker);
  s=cmd(approved(s,back.id),back.id,'execute');
  const out=create(s,modules,'3PL',maker);s=out.s;
  s=save(s,modules,out.id,{fields:{回执类型:'出库',回执编号:'SIM-WH-OUT-1',保管方:simCustodian,货主:'本法人',来源凭证:back.id}},maker);
  s=save(s,modules,out.id,{lines:externalReceiptLines(s,s.docs[out.id]).map(l=>({...l,actual:26})),attachments:[simAttachment]},maker);
  assert.throws(()=>cmd(s,out.id,'submit',maker),/超过来源可承接余额 25 kg/);
  s=save(s,modules,out.id,{lines:s.docs[out.id].lines.map(l=>({...l,actual:25}))},maker);
  const moves=s.moves.length;s=cmd(approved(s,out.id),out.id,'execute');
  assert.equal(s.moves.length,moves,'出库回执只核对原移动，不重复移动库存');assert.equal(s.docs[out.id].status,'待三方对账');
  // Freeze: a custody voucher (the executed inbound receipt) holds part of the external lot.
  const freeze=create(s,modules,'3PL',maker);s=freeze.s;
  s=save(s,modules,freeze.id,{fields:{回执类型:'冻结',回执编号:'SIM-WH-FRZ-1',保管方:simCustodian,货主:'本法人',来源凭证:first.id}},maker);
  s=save(s,modules,freeze.id,{lines:externalReceiptLines(s,s.docs[freeze.id]).map(l=>({...l,actual:10})),attachments:[simAttachment]},maker);
  s=cmd(approved(s,freeze.id),freeze.id,'execute');
  const hold=s.holds.find(h=>h.source===freeze.id&&h.active);assert.equal(hold.kind,'外仓冻结');assert.equal(hold.qty,10);
  assert.equal(inventoryStatus(s,lot(s,received.id)).available,25,'外仓冻结扣减可用量');
  assert.ok(directReleaseBlock(s,hold,reviewer),'外仓冻结须凭解除申请办理');
});

test('F-3PL-N05 a receipt that lost its transit balance fails, stays recorded and is withdrawn before re-registration',()=>{
  let {s,mov}=dispatchToExternal(seed(modules),modules,100);
  let first=receipt(s,{qty:60,number:'SIM-WH-RACE',mov});s=approved(first.s,first.id);
  s=transferAction(s,'receive',{document:mov,line:'L1',qty:50,date:'2026-09-26',requestId:'DIRECT-RECEIVE',reason:'外仓直接签收'},executor);
  let error;try{cmd(s,first.id,'execute');}catch(e){error=e.message;}
  assert.match(error,/超过来源可承接余额 50 kg/);
  s=recordError(s,first.id,executor,error,'execute');assert.equal(s.docs[first.id].exception.origin,'操作失败');
  assert.equal(transferRows(s,mov)[0].remaining,50,'失败不改变在途余额');
  s=cmd(s,first.id,'cancel',maker,{reason:'在途余额已由调拨签收承接，撤回后重新登记'});assert.equal(s.docs[first.id].status,'已取消');
});

test('F-3PL-N06 three-way reconciliation reads the system book, hands differences to a count and repeats nothing',()=>{
  let {s,mov}=dispatchToExternal(seed(modules),modules,100);
  let first=receipt(s,{qty:60,number:'SIM-WH-R1',mov});s=cmd(approved(first.s,first.id),first.id,'execute');const k=first.id;
  const batch=s.docs[k].externalExecution.lines[0].reconBatch;
  assert.ok(closingChecks(s,{period:'2026-09',org:s.organization}).some(r=>r.id==='physical'&&!r.ok&&r.detail.includes(k)),'待三方对账阻断数量截止');
  assert.equal(workbenchQueues(s,poster,'finance').find(q=>q.key==='externalReconciliations').rows.find(r=>r.id===k).action,'三方对账','财务工作台出现三方对账任务');
  const values={requestId:'RECON-1',reason:'演练对账单 DZ-01 与抽盘记录',reconciledOn:'2026-09-27',lines:[{id:'L1',thirdParty:60,spotCheck:58}]};
  assert.throws(()=>cmd(s,k,'reconcileExternal',executor,values),/财务复核人（记账员）/);
  assert.throws(()=>cmd(s,k,'reconcileExternal',poster,{...values,lines:[{id:'L1',thirdParty:'',spotCheck:58}]}),/第三方对账数量/);
  s=cmd(s,k,'reconcileExternal',poster,values);
  const entry=s.docs[k].externalReconciliations[0],count=s.docs[entry.count];
  assert.equal(s.docs[k].status,'差异待盘点');assert.deepEqual([entry.rows[0].book,entry.rows[0].thirdParty,entry.rows[0].spotCheck,entry.rows[0].result],[60,60,58,'差异']);
  assert.equal(count.code,'COUNT');assert.equal(count.source,k);assert.equal(count.status,'草稿');assert.equal(count.lines[0].batch,batch);assert.equal(count.lines[0].actual,'','盘点数由盘点员录入');
  assert.equal(lot(s,batch).qty,60,'对账不直接调账');
  assert.equal(cmd(s,k,'reconcileExternal',poster,values).events.length,s.events.length,'同一请求重复提交只派生一张盘点');
  assert.throws(()=>cmd(s,k,'reconcileExternal',poster,{...values,lines:[{id:'L1',thirdParty:60,spotCheck:57}]}),/同一三方对账标识对应不同内容/);
  assert.throws(()=>cmd(s,k,'reconcileExternal',poster,{...values,requestId:'RECON-2'}),/没有待三方对账/);
  s=cmd(s,count.id,'cancel',maker,{reason:'盘点范围需重排'});assert.equal(s.docs[k].status,'待三方对账','派生盘点取消后回到待对账');
  s=cmd(s,k,'reconcileExternal',poster,{...values,requestId:'RECON-3'});const recount=s.docs[k].externalReconciliations.at(-1).count;
  s=saveCountForReview(s,modules,recount,{fields:{差异原因:'外仓抽盘短少 2 kg'},lines:[{...s.docs[recount].lines[0],actual:58,reason:'复盘实存 58 kg'}]},maker);
  s=cmd(approved(s,recount),recount,'execute');
  // G-GAP-60 D5: the count fixes the book at 58, but the custodian's 60 still differs — the receipt is not closed silently.
  assert.equal(lot(s,batch).qty,58);assert.equal(s.docs[k].status,'待三方对账','第三方对账数与盘点数仍不一致，不自动完成');
  assert.deepEqual(s.docs[k].externalReconciliations.at(-1).countClosed.thirdPartyOpen,[{batch,thirdParty:60,counted:58}]);assert.match(s.docs[k].result,/第三方 60 kg \/ 盘点 58 kg/);
  s=cmd(s,k,'reconcileExternal',poster,{requestId:'RECON-6',reason:'保管方更正对账单为 58 kg',reconciledOn:'2026-09-28',lines:[{id:'L1',thirdParty:58,spotCheck:58}]});
  assert.equal(s.docs[k].status,'已完成','保管方更正后三方一致才完成');
  // A count that agrees with the third party closes the receipt.
  let agreed=dispatchToExternal(seed(modules),modules,30),a=receipt(agreed.s,{qty:30,number:'SIM-WH-R9',mov:agreed.mov});let t=cmd(approved(a.s,a.id),a.id,'execute');
  t=cmd(t,a.id,'reconcileExternal',poster,{requestId:'RECON-9',reason:'对账单 29 kg',reconciledOn:'2026-09-27',lines:[{id:'L1',thirdParty:29,spotCheck:29}]});const c9=t.docs[a.id].externalReconciliations[0].count;
  t=saveCountForReview(t,modules,c9,{fields:{差异原因:'外仓短少 1 kg'},lines:[{...t.docs[c9].lines[0],actual:29,reason:'实存 29 kg'}]},maker);t=cmd(approved(t,c9),c9,'execute');
  assert.equal(t.docs[a.id].status,'已完成','盘点数与第三方一致时盘点完成即闭合');
  let second=receipt(s,{qty:40,number:'SIM-WH-R2',mov});s=cmd(approved(second.s,second.id),second.id,'execute');
  s=cmd(s,second.id,'reconcileExternal',poster,{requestId:'RECON-4',reason:'演练对账单 DZ-02',lines:[{id:'L1',thirdParty:40,spotCheck:''}]});
  assert.equal(s.docs[second.id].status,'待三方对账');assert.equal(s.docs[second.id].externalReconciliations[0].conclusion,'未抽盘待补','抽盘比例待企业确认，不视为已抽盘');
  s=cmd(s,second.id,'reconcileExternal',poster,{requestId:'RECON-5',reason:'补录抽盘',lines:[{id:'L1',thirdParty:40,spotCheck:40}]});
  assert.equal(s.docs[second.id].status,'已完成');
});

// ---------- F-COUNT-N02 / N06 ----------
test('F-COUNT-N02 the freeze method holds counted lots from submission to execution and the snapshot moment is written by the system',()=>{
  let s=seed(modules);const k='COUNT-202609-0001';
  const second={...structuredClone(lot(s,'FG20260901')),id:'FG-SIM-02',qty:80};delete second.ranges;delete second.rangeEnd;s.batches.push(second);prepareStock(s,second);
  s=save(s,modules,k,{fields:{盘点方式:'冻结',快照时点:'2020-01-01'},lines:[{id:'L1',batch:'RM20260901',location:'原料库 A-01',actual:497,reason:'复盘短少'},{id:'L2',batch:'FG-SIM-02',location:'成品库 C-02',actual:81,reason:'复盘多出'}]},maker);
  assert.equal(s.docs[k].fields['快照时点'],'','快照时点不能手填');
  s=cmd(s,k,'submit',maker);const d=s.docs[k];
  assert.match(d.fields['快照时点'],/^2026-09-25 · 提交时第 \d+ 笔库存流水后$/);
  assert.deepEqual(d.lines.map(l=>[l.batch,l.book]),[['RM20260901',500],['FG-SIM-02',80]]);
  assert.equal(inventoryStatus(s,lot(s,'RM20260901')).available,0,'冻结方式提交后阻断移动');
  const hold=s.holds.find(h=>h.source===k&&h.active);assert.equal(hold.kind,'盘点冻结');
  assert.ok(directReleaseBlock(s,hold,reviewer));
  assert.throws(()=>cmd(save(s,modules,'STK-202609-0001',{fields:{批次:'RM20260901',动作:'解除',冻结记录:hold.id,解除依据:'盘点结束'}},maker),'STK-202609-0001','submit',maker),/盘点冻结随盘点单办理/);
  s=cmd(s,k,'reject',reviewer,{reason:'范围漏列线边批'});assert.ok(!s.holds.some(h=>h.source===k&&h.active),'退回解除盘点冻结');
  s=cmd(s,k,'submit',maker);assert.equal(s.holds.filter(h=>h.source===k&&h.active).length,2,'重提重新冻结');
  s=cmd(s,k,'approve',reviewer);s=cmd(s,k,'execute');
  assert.deepEqual([lot(s,'RM20260901').qty,lot(s,'FG-SIM-02').qty,lot(s,'RM20260901').freeze],[497,81,0],'执行时解除冻结并按实盘调整');
  let w=seed(modules);w=cmd(save(w,modules,k,{fields:{盘点方式:'冻结'}},maker),k,'submit',maker);
  assert.equal(cmd(w,k,'cancel',maker,{reason:'改期盘点'}).holds.filter(h=>h.source===k&&h.active).length,0,'撤回解除盘点冻结');
  let snap=cmd(seed(modules),k,'submit',maker);assert.equal(snap.docs[k].fields['盘点方式'],'快照');assert.equal(snap.holds.filter(h=>h.source===k).length,0,'快照方式不冻结');
});

test('F-COUNT-N06 the loss quota is registered only and count gains are never netted against losses',()=>{
  let s=seed(modules);const created=create(s,modules,'COUNT',maker);s=created.s;const k=created.id;
  assert.equal(s.docs[k].fields['定额损耗'],'','定额损耗无默认值');assert.equal(s.docs[k].fields['盘点方式'],'快照');
  s=saveCountForReview(s,modules,k,{fields:{盘点范围:'原料库与成品库',差异原因:'年度复盘'},lines:[{id:'L1',batch:'RM20260901',location:'原料库 A-01',actual:495,reason:'短少'},{id:'L2',batch:'FG20260901',location:'成品库 C-02',actual:203,reason:'多出'}]},maker);
  s=cmd(s,k,'submit',maker);
  const summary=countDifferenceSummary(s.docs[k].snapshot.lines);assert.deepEqual([summary.gain,summary.loss],[3,5],'盘盈与盘亏分别合计，不相互抵减');
  s=cmd(cmd(s,k,'approve',reviewer),k,'execute');
  assert.deepEqual([lot(s,'RM20260901').qty,lot(s,'FG20260901').qty],[495,203],'定额损耗只登记，不改变按实盘的调整');
});

// ---------- F-STK-N02 ----------
test('F-STK-N02 owner, location and customer restriction come from the chosen lot and the request carries no lines',()=>{
  let s=seed(modules);const k='STK-202609-0001';lot(s,'FG20260901').customer='华北食品配料有限公司';
  assert.deepEqual(s.docs[k].lines,[],'冻结单没有明细行');
  s=save(s,modules,k,{fields:{批次:'FG20260901',货主:'手填货主',位置:'手填库位',限定客户:'手填客户',冻结数量:12,冻结原因:'客户投诉批次遏制'},lines:[{id:'L1',batch:'RM20260901',qty:99,reason:'与表头无关'}]},maker);
  assert.deepEqual([s.docs[k].fields['货主'],s.docs[k].fields['位置'],s.docs[k].fields['限定客户']],['本法人','成品库 C-02','华北食品配料有限公司']);
  assert.deepEqual(s.docs[k].lines,[]);
  s=cmd(cmd(cmd(s,k,'submit',maker),k,'approve',reviewer),k,'execute');
  const hold=s.holds.find(h=>h.source===k&&h.active);assert.deepEqual([hold.batch,hold.qty],['FG20260901',12]);
  assert.equal(lot(s,'FG20260901').customer,'华北食品配料有限公司','冻结不改变限定客户');
  const fresh=create(seed(modules),modules,'STK',maker);assert.throws(()=>cmd(fresh.s,fresh.id,'submit',maker),/请选择本组织的批次/);
});
