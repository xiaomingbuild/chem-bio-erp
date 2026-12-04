import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {demoSeed} from '../src/demo-state.mjs';
import {users,createMaterialReturnDisposition,save,command} from '../src/erp-store.mjs';
import {issueMaterials,consumeMaterials,productionAction} from '../src/domain/production.mjs';
import {purchaseReceiptRows,adjustReceiptValue} from '../src/domain/purchasing.mjs';
import {purchaseAdjustmentAction} from '../src/domain/purchase-adjustments.mjs';
import {returnApprovedQualityStock} from '../src/domain/purchase-adjustments.mjs';

const modules=JSON.parse(fs.readFileSync(new URL('../src/modules.json',import.meta.url)));
const [maker,reviewer,executor,poster]=users;
function returnedReceipt({issued=420,used=400}={}){
  let s=demoSeed(modules);const row=purchaseReceiptRows(s).find(r=>r.qty===420&&r.remaining===20);
  assert.ok(row);const date='2026-09-25',org=s.organization;
  s.docs.W={id:'W',code:'PLAN',org,date,maker:maker.id,fields:{产品:'生物多糖A'},lines:[],status:'已完成'};
  s.workOrders.W={route:'复配加工',recipe:{source:'QA',lines:[{item:'葡萄糖',qty:420,unit:'kg'}]},issued:0,used:0,returned:0,material:0,output:0,materialLots:[]};
  const issue={id:'QA-ISS',code:'ISS',org,date,maker:maker.id,fields:{工单:'W'},lines:[{id:'L1',item:'葡萄糖',batch:row.batch,qty:issued,unit:'kg'}]};s.docs[issue.id]=issue;issueMaterials(s,issue);issue.issueReceipt={status:'已签收',confirmedBy:maker.id};
  const actual={id:'QA-EXEC',code:'EXEC',org,date,maker:maker.id,fields:{工单:'W',产品:'生物多糖A',生产路线:'复配加工',实投数量:used,称量数量:used,工序产出量:used*0.75},lines:[{id:'L1',item:'葡萄糖',batch:row.batch,qty:used,output:used*0.75,phase:'混合'}]};s.docs[actual.id]=actual;consumeMaterials(s,actual);
  s=productionAction(s,'return',{order:'W',requestId:'RET20',date:'2026-09-26',reason:'线边余料独立待检',lines:[{lot:s.workOrders.W.materialLots[0].id,qty:20}]},executor);
  const ret=s.materialReturns.at(-1);return {s,row,ret};
}
function supplierReturn(s,row,preferredBatch){
  s=purchaseAdjustmentAction(s,'request',{kind:'退货',receipt:row.receipt,receiptLine:row.line,...(preferredBatch?{preferredBatch}:{}),qty:20,date:'2026-09-27',requestId:'PUR20',reason:'原料来源供方退货'},maker);
  const id=s.purchaseAdjustmentRequests.at(-1).id;
  s=purchaseAdjustmentAction(s,'approve',{id},reviewer);
  return purchaseAdjustmentAction(s,'execute',{id},executor);
}
test('ordinary receipt line-side return needs independent review before source-linked supplier return',()=>{
  let {s,row,ret}=returnedReceipt();assert.equal(s.batches.find(b=>b.id===row.batch).qty,0);
  assert.equal(s.batches.find(b=>b.id===ret.batch).qty,20);
  assert.throws(()=>supplierReturn(s,row),/独立质量复核|在库量不足/);
  s=productionAction(s,'reviewReturn',{id:ret.id,decision:'放行',date:'2026-09-26',reason:'原料批号及包装核对合格',requestId:'REV20'},reviewer);
  s=supplierReturn(s,row);
  const returned=s.purchaseReturns.at(-1);
  assert.equal(returned.qty,20);assert.equal(returned.batch,ret.batch);
  assert.equal(s.batches.find(b=>b.id===ret.batch).qty,0);
  assert.equal(purchaseReceiptRows(s).find(r=>r.receipt===row.receipt&&r.line===row.line).remaining,0);
  assert.equal(s.materialReturns.find(r=>r.id===ret.id).status,'已放行');
  assert.ok(s.vouchers.some(v=>v.source===s.purchaseAdjustmentRequests.at(-1).id));
});
test('late valuation after supplier return does not require a fully returned line-side batch',()=>{
  let {s,row,ret}=returnedReceipt();
  s=productionAction(s,'reviewReturn',{id:ret.id,decision:'放行',date:'2026-09-26',reason:'原料批号及包装核对合格',requestId:'REV20'},reviewer);
  s=supplierReturn(s,row);
  const before=s.workOrders.W.material;
  const changes=adjustReceiptValue(s,{receipt:row.receipt,receiptLine:row.line,delta:4000,source:'LATE-PRICE',period:'2026-09'});
  assert.ok(changes.some(e=>e.destination==='W'));
  assert.equal(s.workOrders.W.material,before+4000);
  assert.equal(s.batches.find(b=>b.id===ret.batch).cost,0);
});
test('supplier return locks the selected reviewed child even while the original receipt batch retains stock',()=>{
  let {s,row,ret}=returnedReceipt({issued:100,used:80});
  const originalBefore=s.batches.find(b=>b.id===row.batch).qty;assert.equal(originalBefore,320);
  s=productionAction(s,'reviewReturn',{id:ret.id,decision:'放行',date:'2026-09-26',reason:'线边包装及批号核对合格',requestId:'REV20'},reviewer);
  assert.throws(()=>supplierReturn(s,row),/明确指定本次退货来源批次/);
  s=supplierReturn(s,row,ret.batch);
  assert.equal(s.purchaseReturns.at(-1).batch,ret.batch);
  assert.equal(s.batches.find(b=>b.id===row.batch).qty,originalBefore);
  assert.equal(s.batches.find(b=>b.id===ret.batch).qty,0);
  assert.equal(s.purchaseAdjustmentRequests.at(-1).payload.preferredBatch,ret.batch);
});
test('rejected line return cannot bypass MRB through ordinary purchase correction',()=>{
  let {s,row,ret}=returnedReceipt({issued:100,used:80});
  const d={id:'MRB-QA-RETURN',code:'MRB',status:'已批准',date:'2026-09-27',org:s.organization,maker:maker.id,fields:{批次:ret.batch,处置方式:'退货',原因:'不合格退供'}};
  s.docs[d.id]=d;
  assert.throws(()=>returnApprovedQualityStock(structuredClone(s),d,s.batches.find(b=>b.id===ret.batch),20,executor),/尚未复核|在库量不足|质量处置批次/);
  s=productionAction(s,'reviewReturn',{id:ret.id,decision:'不合格',date:'2026-09-26',reason:'包装破损暴露',requestId:'REV-REJECT'},reviewer);
  assert.throws(()=>supplierReturn(s,row,ret.batch),/质量处置|尚未复核|不一致/);
  const originalBefore=s.batches.find(b=>b.id===row.batch).qty;
  const event=returnApprovedQualityStock(s,d,s.batches.find(b=>b.id===ret.batch),20,executor);
  assert.equal(event.batch,ret.batch);assert.equal(event.mrb,d.id);
  assert.equal(s.batches.find(b=>b.id===row.batch).qty,originalBefore);
  assert.equal(s.batches.find(b=>b.id===ret.batch).qty,0);
});
test('rejected purchased line return can complete a source-linked MRB supplier return',()=>{
  let {s,row,ret}=returnedReceipt({issued:100,used:80});
  s=productionAction(s,'reviewReturn',{id:ret.id,decision:'不合格',date:'2026-09-26',reason:'包装破损暴露',requestId:'REV-MRB-RETURN'},reviewer);
  const created=createMaterialReturnDisposition(s,modules,ret.id,maker);s=created.s;
  s=save(s,modules,created.id,{fields:{处置方式:'退货',原因:'原采购来源退供',风险依据:'独立质量复核及原实收来源已核对'}},maker);
  s=command(s,modules,created.id,'submit',maker);s=command(s,modules,created.id,'approve',reviewer);s=command(s,modules,created.id,'approve',poster);
  s=command(s,modules,created.id,'execute',executor);s=command(s,modules,created.id,'closeDisposition',reviewer,{requestId:'CLOSE-MRB-RETURN',reason:'退供数量、来源及关闭条件已核对',qualityEvidence:'退供批次与不合格结论一致',financialEvidence:'暂估冲减及退货价值已核对',environmentEvidence:'退货交接记录已核对'});
  assert.equal(s.docs[created.id].status,'已完成');
  assert.equal(s.materialReturns.find(item=>item.id===ret.id).disposition.qty,20);
  assert.equal(s.batches.find(batch=>batch.id===ret.batch).qty,0);
  assert.equal(s.purchaseReturns.at(-1).mrb,created.id);
  assert.equal(s.purchaseReturns.at(-1).batch,ret.batch);
  assert.equal(s.purchaseReturns.at(-1).receipt,row.receipt);
});
