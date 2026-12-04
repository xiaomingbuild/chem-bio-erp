import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {seed,create,save,command,users} from '../src/erp-store.mjs';
import {captureContainment,containmentPreview,requireContainment,closeContainment} from '../src/domain/quality-containment.mjs';
import {inventoryMove,holdStock} from '../src/domain/inventory.mjs';
const modules=JSON.parse(fs.readFileSync(new URL('../src/modules.json',import.meta.url)));
function fixture(){const s=seed(modules),d={id:'SIM-MANUAL-MRB',code:'MRB',containmentContractVersion:1,org:s.organization,maker:'u1',status:'草稿',date:'2026-09-30',fields:{批次:'RM20260901',处置数量:30,原因:'演练：人工发现包装破损，冻结本次范围',处置方式:'报废'},lines:[]};s.docs[d.id]=d;return {s,d};}
test('GAP11 manual range preview is read-only; registration freezes once without changing quantity/value or production',()=>{
 const {s,d}=fixture(),before=structuredClone(s);const p=containmentPreview(s,d);assert.deepEqual(s,before);assert.equal(p.qty,30);const c=captureContainment(s,d,users[0]);assert.equal(s.holds.filter(h=>h.source===d.id).length,1);assert.equal(s.batches.find(b=>b.id===c.batch).freeze,30);assert.equal(s.batches.find(b=>b.id===c.batch).qty,500);assert.deepEqual(s.moves,before.moves);assert.deepEqual(s.vouchers,before.vouchers);assert.deepEqual(s.workOrders,before.workOrders);
 assert.deepEqual(captureContainment(s,d,users[0]),c);assert.equal(s.holds.filter(h=>h.source===d.id).length,1);
});
test('GAP11 invalid quantities, missing reason, foreign source and unauthorized warehouse refuse',()=>{
 for(const [n,expectedError] of [[0,/处置数量须大于零且不超过批次当前在库数量/],[-1,/处置数量须大于零且不超过批次当前在库数量 500 kg（遏制按处置数量登记）/],[501,/处置数量须大于零且不超过批次当前在库数量 500 kg（遏制按处置数量登记）/],[NaN,/请输入有效数字/]]){const {s,d}=fixture();d.fields.处置数量=n;assert.throws(()=>captureContainment(s,d,users[0]),expectedError);assert.equal(s.holds.filter(h=>h.source===d.id).length,0);}
 {const {s,d}=fixture();d.fields.原因='';assert.throws(()=>captureContainment(s,d,users[0]),/原因/);}
 {const {s,d}=fixture();d.org='演练另一法人';assert.throws(()=>captureContainment(s,d,users[0]),/本法人/);}
 {const {s,d}=fixture();assert.throws(()=>captureContainment(s,d,{...users[0],warehouses:['成品库']}),/授权组织或仓库/);}
});
test('GAP11 registered scope cannot change, lose snapshot, or bypass a different overlapping hold',()=>{
 const {s,d}=fixture();captureContainment(s,d,users[0]);d.snapshot={containment:structuredClone(d.containment),date:d.date,fields:structuredClone(d.fields),lines:structuredClone(d.lines)};d.status='已批准';
 d.fields.处置数量=20;assert.throws(()=>requireContainment(s,d),/不可改写/);d.fields.处置数量=30;
 const saved=d.containment;delete d.containment;assert.throws(()=>requireContainment(s,d),/快照缺失/);d.containment=saved;
 holdStock(s,s.batches.find(b=>b.id==='RM20260901'),'SIM-OTHER',{qty:10,reason:'另一个独立控制'});assert.throws(()=>requireContainment(s,d,{executing:true}),/其他冻结/);
});
test('GAP11 automatic deviations keep their existing branch and original production facts',()=>{
 const {s,d}=fixture();d.source='SIM-EXEC';d.productionDeviation='SIM-EXEC';delete d.containmentContractVersion;const before=structuredClone(s);assert.equal(captureContainment(s,d,users[0]),null);assert.deepEqual(s,before);
});
test('GAP11 physical disposition consumes only selected ranges and closing never releases another hold',()=>{
 const {s,d}=fixture();captureContainment(s,d,users[0]);const b=s.batches.find(b=>b.id==='RM20260901');holdStock(s,b,'SIM-OTHER',{start:100,qty:20,reason:'独立控制'});requireContainment(s,d,{executing:true});
 inventoryMove(s,d,b,-30,'质量报废',{ignoreHolds:true,requestedRanges:d.containment.ranges});d.dispositionExecution={method:'报废'};closeContainment(s,d,users[1]);assert.equal(b.qty,470);assert.equal(b.freeze,20);assert.equal(s.holds.find(h=>h.source==='SIM-OTHER').active,true);
});
function newManual(method='报废',qty=30){
 const made=create(seed(modules),modules,'MRB',users[0]);
 const s=save(made.s,modules,made.id,{fields:{业务日期:'2026-09-30',批次:'RM20260901',处置数量:qty,处置方式:method,原因:'演练人工包装偏差',风险依据:'演练风险评估与指定范围',限定客户:method==='让步'?'华北食品配料有限公司':'',让步安全结论:method==='让步'?'不涉及禁售安全问题':''}},users[0]);return {s,id:made.id};
}
function approved(s,id){s=command(s,modules,id,'submit',users[0]);while(s.docs[id].status==='待审核'){const p=s.docs[id].approvalPlan;s=command(s,modules,id,'approve',users.find(u=>u.id===p.steps[p.index]));}return s;}
function closed(s,id){return command(s,modules,id,'closeDisposition',users[1],{requestId:'CLOSE-'+id,reason:'演练独立复核范围及结果',qualityEvidence:'演练质量交接',financialEvidence:'演练金额已核对',environmentEvidence:'演练环保交接',closedOn:'2026-09-30'});}
test('GAP11 actual manual scrap commands freeze, approve, consume exact scope and close independently',()=>{
 let {s,id}=newManual();assert.equal(s.holds.filter(h=>h.source===id).length,0);s=approved(s,id);assert.equal(s.docs[id].containment.qty,30);const before=structuredClone(s);s=command(s,modules,id,'execute',users[2]);assert.equal(s.docs[id].status,'待关闭复核');assert.equal(s.batches.find(b=>b.id==='RM20260901').qty,470);assert.deepEqual(s.workOrders,before.workOrders);assert.deepEqual(command(s,modules,id,'execute',users[2]),s);s=closed(s,id);assert.equal(s.docs[id].status,'已完成');assert.equal(s.holds.filter(h=>h.source===id&&h.active).length,0);
});
test('GAP11 partial concession carries containment to child until independent closure and preserves remaining stock',()=>{
 let {s,id}=newManual('让步');s=approved(s,id);s=command(s,modules,id,'execute',users[2]);const execution=s.docs[id].dispositionExecution,child=s.batches.find(b=>b.id===execution.affectedBatches[0]);assert.equal(child.qty,30);assert.equal(child.freeze,30);assert.equal(child.quality,'让步放行');const parent=s.batches.find(b=>b.id==='RM20260901');assert.equal(parent.qty,470);assert.equal(parent.quality,'已放行');s=closed(s,id);assert.equal(s.batches.find(b=>b.id===child.id).freeze,0);
});
test('GAP11 partial rework isolates the actual target while original remainder stays unchanged',()=>{
 let {s,id}=newManual('返工');s=approved(s,id);s=command(s,modules,id,'execute',users[2]);const d=s.docs[id],child=s.batches.find(b=>b.id===d.reinspectionBatch);assert.notEqual(child.id,'RM20260901');assert.equal(child.qty,30);assert.equal(child.freeze,30);assert.equal(child.quality,'返工中');assert.equal(s.docs[d.reinspection].fields.批次,child.id);assert.equal(s.batches.find(b=>b.id==='RM20260901').quality,'已放行');assert.throws(()=>closed(s,id),/复检/);
});
test('GAP11 rejection and resubmission retain one original containment; cancellation does not release quality risk',()=>{
 let {s,id}=newManual();s=command(s,modules,id,'submit',users[0]);const hold=s.docs[id].containment.hold;s=command(s,modules,id,'reject',users[1],{reason:'补充处置意见'});s=command(s,modules,id,'submit',users[0]);assert.equal(s.docs[id].containment.hold,hold);assert.equal(s.holds.filter(h=>h.source===id).length,1);
 s=command(s,modules,id,'reject',users[1],{reason:'撤回本次处置方案'});s=command(s,modules,id,'cancel',users[0],{reason:'取消方案，保留风险冻结'});assert.equal(s.holds.find(h=>h.id===hold).active,true);
});
