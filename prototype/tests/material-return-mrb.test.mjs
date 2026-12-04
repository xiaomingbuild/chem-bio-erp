import {saveCountForReview} from './helpers/blind-count-fixture.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {demoSeed} from '../src/demo-state.mjs';
import {users,create,createMaterialReturnDisposition,save,command} from '../src/erp-store.mjs';
import {productionAction} from '../src/domain/production.mjs';
import {closingChecks} from '../src/domain/ledger.mjs';

const modules=JSON.parse(fs.readFileSync(new URL('../src/modules.json',import.meta.url)));
const [maker,reviewer,executor,poster]=users;
function approveDisposition(s,id){
  s=command(s,modules,id,'submit',maker);
  while(s.docs[id].status==='待审核'){const plan=s.docs[id].approvalPlan;s=command(s,modules,id,'approve',users.find(user=>user.id===plan.steps[plan.index]));}
  return s;
}
function closeDisposition(s,id,tag=id){return command(s,modules,id,'closeDisposition',reviewer,{requestId:'CLOSE-'+tag,reason:'处置数量、批次及关闭条件已核对',qualityEvidence:'质量处置结果与批次状态一致',financialEvidence:'损失或退货价值影响已核对',environmentEvidence:'环保转运和交接记录已核对'});}
function runDisposition(s,id,tag=id){s=approveDisposition(s,id);s=command(s,modules,id,'execute',executor);return closeDisposition(s,id,tag);}
function rejected(){
  let s=demoSeed(modules);const row=s.materialReturns.find(r=>r.status==='待质量复核');
  s=productionAction(s,'reviewReturn',{id:row.id,decision:'不合格',date:row.date,reason:'包装破损、原料暴露，不允许重新领用',requestId:'QA-REJECT-LINE'},reviewer);
  return {s,row:s.materialReturns.find(r=>r.id===row.id)};
}
function countReturn(state,row,actual,tag,date=row.date){
  let s=state;
  const created=create(s,modules,'COUNT',maker);s=created.s;
  s=saveCountForReview(s,modules,created.id,{fields:{业务日期:date,盘点范围:'待检区 A-02',快照时点:date,定额损耗:1,差异原因:'退料隔离批独立复盘 '+tag},lines:[{id:'L1',batch:row.batch,actual,reason:'实盘复核 '+tag}]},maker);
  s=command(s,modules,created.id,'submit',maker);
  s=command(s,modules,created.id,'approve',reviewer);
  s=command(s,modules,created.id,'execute',executor);
  return {s,countId:created.id};
}
test('rejected line return creates one source-locked MRB and continues to approved scrap',()=>{
  let {s,row}=rejected();const created=createMaterialReturnDisposition(s,modules,row.id,maker);s=created.s;
  const d=s.docs[created.id];assert.equal(d.source,row.id);assert.equal(d.materialReturn,row.id);assert.equal(d.fields.批次,row.batch);assert.equal(d.fields.处置数量,row.qty);assert.equal(d.fields.处置方式,'');assert.equal(d.date,row.review.date);
  assert.equal(d.sourceSnapshot.issue,row.issue);assert.equal(d.sourceSnapshot.originBatch,row.originBatch);assert.equal(d.sourceSnapshot.review.decision,'不合格');
  const repeated=createMaterialReturnDisposition(s,modules,row.id,maker);assert.equal(repeated.id,d.id);assert.equal(repeated.existing,true);
  assert.throws(()=>save(s,modules,d.id,{fields:{批次:row.originBatch}},maker),/来源退料批次不可改写/);
  assert.throws(()=>save(s,modules,d.id,{fields:{处置数量:row.qty+1}},maker),/不超过当前隔离批余额/);
  assert.throws(()=>save(s,modules,d.id,{fields:{处置数量:0}},maker),/须大于零/);
  assert.throws(()=>save(s,modules,d.id,{fields:{处置方式:'返工'}},maker),/仅可选择/);
  assert.throws(()=>save(s,modules,d.id,{fields:{处置方式:'让步'}},maker),/仅可选择/);
  assert.throws(()=>save(s,modules,d.id,{fields:{处置方式:'退货'}},maker),/仅可选择/);
  s=save(s,modules,d.id,{fields:{处置方式:'报废',原因:'破损暴露原料报废，需保留质量证据',风险依据:'独立质量复核确认包装破损并暴露；全批次报废'}},maker);
  assert.equal(s.docs[d.id].lines[0].method,'报废');
  assert.equal(s.docs[d.id].lines[0].reason,row.review.reason);
  s=approveDisposition(s,d.id);
  assert.throws(()=>save(s,modules,d.id,{fields:{风险依据:'执行时改写审核依据'}},executor),/不可在执行时改写/);
  s=command(s,modules,d.id,'execute',executor);
  assert.equal(s.docs[d.id].status,'待关闭复核');s=closeDisposition(s,d.id,'FULL-SCRAP');assert.equal(s.docs[d.id].status,'已完成');assert.equal(s.docs[d.id].source,row.id);
  assert.equal(s.batches.find(b=>b.id===row.batch).qty,0);
  assert.equal(s.materialReturns.find(r=>r.id===row.id).status,'已处置');
  assert.equal(s.materialReturns.find(r=>r.id===row.id).disposition.document,d.id);
  assert.ok(s.vouchers.some(v=>v.source===d.id));
  const repeatedCommand=command(s,modules,d.id,'execute',executor);
  assert.equal(repeatedCommand.batches.find(b=>b.id===row.batch).qty,0);
  assert.equal(repeatedCommand.vouchers.filter(v=>v.source===d.id).length,1);
  assert.equal(createMaterialReturnDisposition(s,modules,row.id,maker).id,d.id);
});
test('partial scrap keeps the return batch quarantined until a second independently approved disposition',()=>{
  let {s,row}=rejected();
  const first=createMaterialReturnDisposition(s,modules,row.id,maker);s=first.s;
  s=save(s,modules,first.id,{fields:{处置数量:2,处置方式:'报废',风险依据:'独立复核后先处置破损的2kg'}},maker);
  assert.equal(s.docs[first.id].lines[0].qty,2);
  s=runDisposition(s,first.id,'PARTIAL-1');
  const batch=s.batches.find(b=>b.id===row.batch);
  assert.equal(batch.qty,3);assert.equal(batch.cost,6000);assert.equal(batch.quality,'不合格');
  assert.equal(s.materialReturns.find(r=>r.id===row.id).status,'不合格待处置');
  assert.deepEqual(s.materialReturns.find(r=>r.id===row.id).dispositions.map(e=>e.qty),[2]);
  assert.equal(closingChecks(s,{period:row.period,org:row.org}).find(check=>check.id==='materialReturns').ok,false);
  const again=command(s,modules,first.id,'execute',executor);
  assert.equal(again.batches.find(b=>b.id===row.batch).qty,3);
  assert.equal(again.vouchers.filter(v=>v.source===first.id).length,1);
  const second=createMaterialReturnDisposition(s,modules,row.id,maker);s=second.s;
  assert.notEqual(second.id,first.id);assert.equal(second.existing,false);
  assert.equal(s.docs[second.id].sourceSnapshot.qty,5);
  assert.equal(s.docs[second.id].sourceSnapshot.priorDisposedQty,2);
  assert.equal(s.docs[second.id].sourceSnapshot.availableQty,3);
  assert.equal(s.docs[second.id].fields.处置数量,3);
  s=save(s,modules,second.id,{fields:{处置方式:'报废',风险依据:'剩余3kg继续按不合格品全量报废'}},maker);
  s=runDisposition(s,second.id,'PARTIAL-2');
  assert.equal(s.batches.find(b=>b.id===row.batch).qty,0);
  assert.equal(s.batches.find(b=>b.id===row.batch).cost,0);
  const returned=s.materialReturns.find(r=>r.id===row.id);
  assert.equal(returned.status,'已处置');
  assert.deepEqual(returned.dispositions.map(e=>e.qty),[2,3]);
  assert.equal(s.vouchers.filter(v=>v.source===second.id).length,1);
  assert.equal(closingChecks(s,{period:row.period,org:row.org}).find(check=>check.id==='materialReturns').ok,true);
  const oldReplay=command(s,modules,first.id,'execute',executor);
  assert.equal(oldReplay.batches.find(b=>b.id===row.batch).qty,0);
  assert.equal(oldReplay.vouchers.filter(v=>v.source===first.id).length,1);
  assert.deepEqual(oldReplay.materialReturns.find(r=>r.id===row.id).dispositions.map(e=>e.qty),[2,3]);
  assert.equal(createMaterialReturnDisposition(s,modules,row.id,maker).id,second.id);
});
test('an approved zero-difference count cannot execute after partial return disposal changes its snapshot',()=>{
  let {s,row}=rejected();
  const count=create(s,modules,'COUNT',maker);s=count.s;
  s=saveCountForReview(s,modules,count.id,{fields:{业务日期:row.date,盘点范围:'待检区 A-02',快照时点:row.date,定额损耗:1,差异原因:'先盘点待处置退料'},lines:[{id:'L1',batch:row.batch,actual:row.qty,reason:'实盘与退料一致'}]},maker);
  s=command(s,modules,count.id,'submit',maker);
  s=command(s,modules,count.id,'approve',reviewer);
  const disposition=createMaterialReturnDisposition(s,modules,row.id,maker);s=disposition.s;
  s=save(s,modules,disposition.id,{fields:{处置数量:2,处置方式:'报废',风险依据:'独立质量审核后的破损部分'}},maker);
  s=approveDisposition(s,disposition.id);s=command(s,modules,disposition.id,'execute',executor);
  assert.throws(()=>command(s,modules,count.id,'execute',executor),/盘点快照已过期/);
  assert.equal(s.batches.find(b=>b.id===row.batch).qty,3);
});
test('pending line return cannot start a sourced MRB before independent review',()=>{
  const s=demoSeed(modules),row=s.materialReturns.find(r=>r.status==='待质量复核');
  assert.throws(()=>createMaterialReturnDisposition(s,modules,row.id,maker),/独立质量复核/);
});
test('generic MRB cannot take a line-return batch before or after quality review',()=>{
  let s=demoSeed(modules),row=s.materialReturns.find(r=>r.status==='待质量复核');
  const ordinary=create(s,modules,'MRB',maker);s=ordinary.s;
  assert.throws(()=>save(s,modules,ordinary.id,{fields:{批次:row.batch,处置数量:1,处置方式:'报废'}},maker),/须从退料复核发起处置/);
  s.docs[ordinary.id].fields={...s.docs[ordinary.id].fields,批次:row.batch,处置数量:1,处置方式:'报废'};
  s.docs[ordinary.id].status='已批准';
  assert.throws(()=>command(s,modules,ordinary.id,'execute',executor),/须从退料复核发起处置/);
  s=productionAction(s,'reviewReturn',{id:row.id,decision:'不合格',date:row.date,reason:'包装破损',requestId:'QA-REJECT-GUARD'},reviewer);
  assert.throws(()=>command(s,modules,ordinary.id,'execute',executor),/须从退料复核发起处置/);
});
test('stock count variance blocks line-return MRB before approval',()=>{
  let {s,row}=rejected();const created=createMaterialReturnDisposition(s,modules,row.id,maker);s=created.s;
  s=save(s,modules,created.id,{fields:{处置方式:'报废',风险依据:'独立质量复核记录'}},maker);
  for(const changedQty of [row.qty-1,row.qty+1]){
    const changed=structuredClone(s);
    changed.batches.find(batch=>batch.id===row.batch).qty=changedQty;
    assert.throws(()=>command(changed,modules,created.id,'submit',maker),/隔离批当前数量与退料记录不一致/);
  }
});
test('approved count gain stays in the same quarantined return batch and flows into full MRB disposition',()=>{
  let s=demoSeed(modules),row=s.materialReturns.find(r=>r.status==='待质量复核');
  const counted=countReturn(s,row,7,'盘盈2kg');s=counted.s;
  const batch=s.batches.find(b=>b.id===row.batch),returned=s.materialReturns.find(r=>r.id===row.id);
  assert.equal(batch.qty,7);assert.equal(batch.quality,'待检');
  assert.equal(returned.qty,5);assert.deepEqual(returned.countAdjustments.map(event=>event.delta),[2]);
  assert.equal(returned.countAdjustments[0].document,counted.countId);
  assert.throws(()=>productionAction(s,'reviewReturn',{id:row.id,decision:'放行',date:row.date,reason:'数量复核',requestId:'GAIN-RELEASE'},reviewer),/盘盈部分仍按不合格品控制/);
  s=productionAction(s,'reviewReturn',{id:row.id,decision:'不合格',date:row.date,reason:'盘盈量与原退料共同隔离处置',requestId:'GAIN-REJECT'},reviewer);
  const created=createMaterialReturnDisposition(s,modules,row.id,maker);s=created.s;
  const d=s.docs[created.id];assert.equal(d.fields.处置数量,7);assert.equal(d.sourceSnapshot.qty,5);assert.equal(d.sourceSnapshot.countDelta,2);assert.equal(d.sourceSnapshot.dispositionQty,7);
  s=save(s,modules,d.id,{fields:{处置方式:'报废',风险依据:'盘点和质量复核已确认',原因:'盘盈共同报废'}},maker);
  s=runDisposition(s,d.id,'COUNT-GAIN');
  assert.equal(s.batches.find(b=>b.id===row.batch).qty,0);
  assert.equal(s.materialReturns.find(r=>r.id===row.id).disposition.qty,7);
});
test('count loss after approval returns the sourced MRB for corrected quantity and fresh approval',()=>{
  let {s,row}=rejected();const created=createMaterialReturnDisposition(s,modules,row.id,maker);s=created.s;
  s=save(s,modules,created.id,{fields:{处置方式:'报废',风险依据:'独立质量复核记录'}},maker);
  s=approveDisposition(s,created.id);
  const counted=countReturn(s,row,3,'盘亏2kg');s=counted.s;
  assert.equal(s.docs[created.id].status,'已退回');
  assert.equal(s.docs[created.id].fields.处置数量,5);
  assert.throws(()=>command(s,modules,created.id,'execute',executor),/不超过当前隔离批余额/);
  s=save(s,modules,created.id,{fields:{处置数量:3,处置方式:'报废',风险依据:'盘亏数量已单独记账，剩余不合格品报废'}},maker);
  assert.equal(s.docs[created.id].sourceSnapshot.qty,5);assert.equal(s.docs[created.id].sourceSnapshot.countDelta,-2);assert.equal(s.docs[created.id].lines[0].qty,3);
  s=runDisposition(s,created.id,'COUNT-LOSS');
  assert.equal(s.batches.find(b=>b.id===row.batch).qty,0);
  assert.equal(s.materialReturns.find(r=>r.id===row.id).disposition.qty,3);
});
test('overlapping counts cannot double add quantity or value to one return batch',()=>{
  let s=demoSeed(modules),row=s.materialReturns.find(r=>r.status==='待质量复核');
  const ids=[];
  for(let i=0;i<2;i++){
    const created=create(s,modules,'COUNT',maker);s=created.s;ids.push(created.id);
    s=saveCountForReview(s,modules,created.id,{fields:{业务日期:row.date,盘点范围:'待检区 A-02',快照时点:row.date,定额损耗:1,差异原因:'并行盘点'},lines:[{id:'L1',batch:row.batch,actual:7,reason:'实盘7kg'}]},maker);
    s=command(s,modules,created.id,'submit',maker);s=command(s,modules,created.id,'approve',reviewer);
  }
  s=command(s,modules,ids[0],'execute',executor);
  assert.throws(()=>command(s,modules,ids[1],'execute',executor),/盘点快照已过期/);
  assert.equal(s.batches.find(b=>b.id===row.batch).qty,7);
  assert.equal(s.materialReturns.find(r=>r.id===row.id).countAdjustments.length,1);
});
test('an approved return count stays stale even if later counts restore its old quantity and value',()=>{
  let s=demoSeed(modules),row=s.materialReturns.find(r=>r.status==='待质量复核');
  const approved=[];
  for(let i=0;i<2;i++){
    const created=create(s,modules,'COUNT',maker);s=created.s;approved.push(created.id);
    s=saveCountForReview(s,modules,created.id,{fields:{业务日期:row.date,盘点范围:'待检区 A-02',快照时点:row.date,定额损耗:1,差异原因:'并行实盘7kg'},lines:[{id:'L1',batch:row.batch,actual:7,reason:'复核7kg'}]},maker);
    s=command(s,modules,created.id,'submit',maker);
    s=command(s,modules,created.id,'approve',reviewer);
  }
  s=command(s,modules,approved[0],'execute',executor);
  s=countReturn(s,row,5,'数量及价值回到原数').s;
  const batch=s.batches.find(b=>b.id===row.batch);
  assert.equal(batch.qty,5);assert.equal(batch.cost,10000);
  assert.throws(()=>command(s,modules,approved[1],'execute',executor),/期间已有其他盘点执行/);
  assert.deepEqual(s.materialReturns.find(r=>r.id===row.id).countAdjustments.map(event=>event.delta),[2,-2]);
});
test('approved count actual and variance evidence cannot change at execution',()=>{
  let s=demoSeed(modules),row=s.materialReturns.find(r=>r.status==='待质量复核');
  const created=create(s,modules,'COUNT',maker);s=created.s;
  s=saveCountForReview(s,modules,created.id,{fields:{业务日期:row.date,盘点范围:'待检区 A-02',快照时点:row.date,定额损耗:1,差异原因:'审批实盘5kg'},lines:[{id:'L1',batch:row.batch,actual:5,reason:'复核无差异'}]},maker);
  s=command(s,modules,created.id,'submit',maker);s=command(s,modules,created.id,'approve',reviewer);
  assert.throws(()=>save(s,modules,created.id,{lines:[{...s.docs[created.id].lines[0],actual:7}]},executor),/已送审/);
  const forged=structuredClone(s);forged.docs[created.id].lines[0].actual=7;
  assert.throws(()=>command(forged,modules,created.id,'execute',executor),/偏离审批快照/);
  assert.equal(s.batches.find(b=>b.id===row.batch).qty,5);
});
test('any approved count gain keeps the same isolation batch nonconforming even after later net loss',()=>{
  let s=demoSeed(modules),row=s.materialReturns.find(r=>r.status==='待质量复核');
  s=countReturn(s,row,7,'先盘盈2kg').s;
  s=countReturn(s,row,4,'再盘亏3kg').s;
  assert.equal(s.materialReturns.find(r=>r.id===row.id).countAdjustments.reduce((total,event)=>total+event.delta,0),-1);
  assert.throws(()=>productionAction(s,'reviewReturn',{id:row.id,decision:'放行',date:row.date,reason:'净额盘亏',requestId:'NET-LOSS-RELEASE'},reviewer),/盘盈部分仍按不合格品控制/);
  assert.equal(s.batches.find(b=>b.id===row.batch).quality,'待检');
});
test('approved total count loss closes a zero-balance return without a fake zero-quantity MRB',()=>{
  let s=demoSeed(modules),row=s.materialReturns.find(r=>r.status==='待质量复核');
  const counted=countReturn(s,row,0,'全额盘亏');s=counted.s;
  const returned=s.materialReturns.find(r=>r.id===row.id),batch=s.batches.find(b=>b.id===row.batch);
  assert.equal(returned.status,'已盘亏结案');assert.equal(returned.countClosure.document,counted.countId);
  assert.equal(returned.countClosure.originalQty,5);assert.equal(returned.countClosure.countDelta,-5);
  assert.equal(batch.qty,0);assert.equal(batch.cost,0);
  assert.ok(s.vouchers.some(v=>v.source===counted.countId));
  assert.equal(closingChecks(s,{period:row.period,org:row.org}).find(check=>check.id==='materialReturns').ok,true);
  assert.throws(()=>createMaterialReturnDisposition(s,modules,row.id,maker),/独立质量复核/);
  const reopen=create(s,modules,'COUNT',maker);s=reopen.s;
  s=saveCountForReview(s,modules,reopen.id,{fields:{业务日期:'2026-10-01',盘点范围:'待检区 A-02',快照时点:'2026-10-01',定额损耗:1,差异原因:'复盘发现新增'},lines:[{id:'L1',batch:row.batch,actual:2,reason:'新增2kg'}]},maker);
  s=command(s,modules,reopen.id,'submit',maker);s=command(s,modules,reopen.id,'approve',reviewer);
  assert.throws(()=>command(s,modules,reopen.id,'execute',executor),/已结案的退料批/);
});
test('next-month return count closure cannot clear the earlier month-end blocker',()=>{
  let s=demoSeed(modules),row=s.materialReturns.find(r=>r.status==='待质量复核');
  assert.equal(closingChecks(s,{period:row.period,org:row.org}).find(check=>check.id==='materialReturns').ok,false);
  s=countReturn(s,row,0,'次月全额盘亏','2026-10-01').s;
  assert.equal(s.materialReturns.find(r=>r.id===row.id).status,'已盘亏结案');
  const september=closingChecks(s,{period:row.period,org:row.org}).find(check=>check.id==='materialReturns');
  assert.equal(september.ok,false);assert.match(september.detail,/待质量复核/);
  assert.equal(closingChecks(s,{period:'2026-10',org:row.org}).find(check=>check.id==='materialReturns').ok,true);
});
test('return count and quality review cannot be backdated before the facts they use',()=>{
  let s=demoSeed(modules),row=s.materialReturns.find(r=>r.status==='待质量复核');
  const early=create(s,modules,'COUNT',maker);s=early.s;
  s=save(s,modules,early.id,{fields:{业务日期:'2026-09-24',盘点范围:'待检区 A-02',快照时点:'2026-09-24',定额损耗:1,差异原因:'倒填'},lines:[{id:'L1',batch:row.batch,actual:'',reason:'倒填2kg'}]},maker);
  assert.throws(()=>command(s,modules,early.id,'submit',maker),/不能早于退料入库日期/);
  assert.throws(()=>command(s,modules,early.id,'startCount',maker,{requestId:'EARLY-COUNT',counter:'u3',reviewer:'u2'}),/不能早于退料入库日期/);
  s=countReturn(s,row,7,'次日盘盈','2026-10-01').s;
  assert.throws(()=>productionAction(s,'reviewReturn',{id:row.id,decision:'不合格',date:row.date,reason:'前日复核',requestId:'EARLY-REVIEW'},reviewer),/不能早于退料入库及已批准盘点差异日期/);
  s=productionAction(s,'reviewReturn',{id:row.id,decision:'不合格',date:'2026-10-01',reason:'当日独立复核',requestId:'VALID-REVIEW'},reviewer);
  assert.equal(s.materialReturns.find(r=>r.id===row.id).review.date,'2026-10-01');
});
test('unfinished line return blocks quantity cutoff and routes to its exact record',()=>{
  const s=demoSeed(modules),row=s.materialReturns.find(item=>item.status==='待质量复核');
  const check=closingChecks(s,{period:row.period,org:row.org}).find(item=>item.id==='materialReturns');
  assert.equal(check.ok,false);
  assert.equal(check.route,'RETQC');
  assert.equal(check.source,row.id);
  assert.match(check.detail,/待质量复核/);
});
