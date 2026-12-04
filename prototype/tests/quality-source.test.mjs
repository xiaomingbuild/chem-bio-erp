import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {demoSeed} from '../src/demo-state.mjs';
import {command,users,save} from '../src/erp-store.mjs';
import {validateRelease} from '../src/domain/quality.mjs';
import {validateSettlementQualityRelease,settlementPricing,settlementReceiptRows,settlementQualityRows} from '../src/domain/purchasing.mjs';
import {copyCustomerRestriction} from '../src/domain/partner-identity.mjs';

const modules=JSON.parse(fs.readFileSync(new URL('../src/modules.json',import.meta.url)));
const withDeductionScope=(line,{start=0,qty=line.qty,indicator='含量',termsVersion='TEST-QP-V1',reason='TEST：按已审核质价条款计算'}={})=>Object.assign(line,{deductionIndicator:indicator,deductionStart:start,deductionQty:qty,termsVersion,deductionReason:reason});
const qcEvidence=(id,extra={})=>({样品编号:`SAMPLE-${id}`,检验结果来源:'LIMS结果引用（原型记录）',LIMS检验单号:`LIMS-${id}`,取样人:'TEST-取样员',取样时间:'2026-09-25T10:00',检验人:'李涛',检验完成时间:'2026-09-25T14:00',报告附件:`${id}-report.pdf`,报告版本:1,原始证据:`${id}-raw-record`,...extra});

function scenario(){
  const state=demoSeed(modules);
  const receipt=Object.values(state.docs).find(doc=>doc.code==='RCV'&&doc.status==='已完成'&&(!doc.fields['货权']||doc.fields['货权']==='本法人'));
  const inspection=Object.values(state.docs).find(doc=>doc.code==='QC'&&doc.source===receipt.id&&doc.status==='已完成');
  const release=Object.values(state.docs).find(doc=>doc.code==='REL'&&doc.source===inspection.id&&doc.status==='已完成');
  const settlement=Object.values(state.docs).find(doc=>doc.code==='SET'&&doc.fields['收货单']===receipt.id);
  assert.ok(receipt&&inspection&&release&&settlement,'seed includes a completed purchase quality chain');
  // Demo receipt has 400 of 420 kg already invoiced: settle only its remaining 20 kg.
  settlement.lines[0].qty=20;
  // WP-FIX AUD-1-ui-e2e-8（因规则变更更新夹具）：派生结算单不再预置“业务记录已核对”，质量扣减依据由经办员录入。
  settlement.fields['让步扣减依据']='TEST 含量检验报告扣减依据';
  return {state,receipt,inspection,release,settlement,batch:state.batches.find(row=>row.id===release.fields['批次'])};
}

function completedConcession({dispositionQty=180,settlementQty=180}={}){
 let state=demoSeed(modules);const receipt=state.docs['RCV-202609-0003'],qc=state.docs['QC-202609-0003'],settlement=state.docs['SET-202609-0003'];
 // This downstream settlement fixture represents an inspection completed before
 // the strict plan/handoff contract. G3 behavior is covered by wp-biz-g3-quality.
 delete qc.inspectionPlanContractVersion;qc.legacyQualityFlow='测试历史兼容：严格取样方案契约启用前完成';
 const maker=users.find(user=>user.role==='经办员'),quality=users.find(user=>user.role==='审核员'),executor=users.find(user=>user.role==='执行员'),finance=users.find(user=>user.role==='记账员');
 state=save(state,modules,qc.id,{fields:qcEvidence(qc.id),lines:qc.lines.map(line=>({...line,result:90}))},maker);
 state=command(state,modules,qc.id,'submit',maker);state=command(state,modules,qc.id,'approve',quality);state=command(state,modules,qc.id,'execute',executor);
 const disposition=Object.values(state.docs).find(doc=>doc.code==='MRB'&&doc.source===qc.id);assert.ok(disposition,'failed purchase QC creates a source-bound MRB');
 state=save(state,modules,disposition.id,{fields:{处置数量:dispositionQty,处置方式:'让步',原因:'TEST-GSET21：本地模拟限定客户处置',限定客户:'华北食品配料有限公司',风险依据:'TEST-GSET21：本地模拟风险评估记录',让步安全结论:'不涉及禁售安全问题'},lines:disposition.lines.map(line=>({...line,qty:dispositionQty}))},maker);
 state=command(state,modules,disposition.id,'submit',maker);state=command(state,modules,disposition.id,'approve',quality);state=command(state,modules,disposition.id,'approve',finance);state=command(state,modules,disposition.id,'execute',executor);
 state=command(state,modules,disposition.id,'closeDisposition',quality,{requestId:'CLOSE-'+disposition.id,reason:'让步范围、限定客户及关闭条件已核对',qualityEvidence:'让步安全结论与批次状态一致',financialEvidence:'让步价值影响已由财务确认',environmentEvidence:'批次交接记录已核对'});
 const completedDisposition=state.docs[disposition.id],set=state.docs[settlement.id];set.fields['处置方式']='让步';set.fields['限定客户']=completedDisposition.fields['限定客户'];copyCustomerRestriction(completedDisposition,set);set.lines[0].qualityDisposition=completedDisposition.id;set.lines[0].qty=settlementQty;
 return {state,receipt:state.docs[receipt.id],qc:state.docs[qc.id],disposition:completedDisposition,settlement:set,maker,quality,executor,finance};
}

test('purchase release and settlement accept the exact receipt → inspection → release chain',()=>{
  const {state,release,batch,settlement}=scenario();
  assert.doesNotThrow(()=>validateRelease(state,release,batch));
  assert.ok(validateSettlementQualityRelease(state,settlement).qualityReviewers.size>0);
});

test('purchase release rejects a missing or mismatched inspection source',()=>{
  for(const change of [
    release=>{release.source='';release.fields['检验版本']='NONEXISTENT-QC';},
    release=>{release.source='QC-OTHER';},
    release=>{release.fields['检验版本']='QC-OTHER';}
  ]){
    const {state,release,batch}=scenario();
    change(release);
    assert.throws(()=>validateRelease(state,release,batch),/检验|来源/);
  }
});

test('command lifecycle rejects detached quality sources before REL or SET can advance',()=>{
  const base=scenario();
  const stages=[
    ['submit','草稿',users.find(user=>user.role==='经办员')],
    ['approve','待审核',users.find(user=>user.role==='审核员')],
    ['execute','已批准',users.find(user=>user.role==='执行员')]
  ];
  for(const [action,status,user] of stages){
    const state=structuredClone(base.state),release=state.docs[base.release.id];
    release.status=status;
    release.maker=users.find(candidate=>candidate.role==='经办员').id;
    release.source='';
    release.fields['检验版本']='NONEXISTENT-QC';
    assert.throws(()=>command(state,modules,release.id,action,user),/检验单|来源|放行单|偏离送审版本/,'REL '+action+' must run the source or approved-snapshot guard');
  }
  for(const [action,status,user] of [
    ['submit','草稿',users.find(candidate=>candidate.role==='经办员')],
    ['approve','待审核',users.find(candidate=>candidate.role==='记账员')],
    ['execute','已批准',users.find(candidate=>candidate.role==='执行员')]
  ]){
    const state=structuredClone(base.state),release=state.docs[base.release.id],settlement=state.docs[base.settlement.id];
    release.source='';
    release.fields['检验版本']='NONEXISTENT-QC';
    settlement.status=status;
    settlement.maker=users.find(candidate=>candidate.role==='经办员').id;
    assert.throws(()=>command(state,modules,settlement.id,action,user),/检验|放行|来源/,'SET '+action+' must run the source guard');
  }
});

test('purchase settlement rejects a release detached from its receipt inspection',()=>{
  const {state,receipt,inspection,release,settlement}=scenario();
  release.source='';
  release.fields['检验版本']='NONEXISTENT-QC';
  assert.throws(()=>validateSettlementQualityRelease(state,settlement),/检验|放行|来源/);

  const next=scenario();
  next.inspection.source='RCV-OTHER';
  assert.throws(()=>validateSettlementQualityRelease(next.state,next.settlement),/检验|放行|来源/);
});

test('settlement lists separate quality evidence for every receipt line and captures submission basis',async()=>{
 const {settlementQualityRows}=await import('../src/domain/purchasing.mjs');
 const {state,receipt,inspection,release,settlement,batch}=scenario();
 assert.ok(!modules.find(m=>m.code==='SET').fields.includes('检验版本'));
 const secondBatch={...structuredClone(batch),id:'TEST-BATCH-SECOND',originLine:'L2'};state.batches.push(secondBatch);
 receipt.lines.push({...structuredClone(receipt.lines[0]),id:'L2',batch:secondBatch.id,qty:7.125});
 settlement.lines.push({...structuredClone(settlement.lines[0]),id:'L2',receiptLine:'L2',batch:secondBatch.id,qty:7.125});
 const qc2={...structuredClone(inspection),id:'TEST-QC-SECOND',fields:{...inspection.fields,批次:secondBatch.id},sourceBatch:secondBatch.id};state.docs[qc2.id]=qc2;
 const rel2={...structuredClone(release),id:'TEST-REL-SECOND',source:qc2.id,fields:{...release.fields,批次:secondBatch.id,检验版本:qc2.id}};state.docs[rel2.id]=rel2;
 const rows=settlementQualityRows(state,settlement);
 assert.equal(rows.length,2);assert.equal(rows[0].inspection,inspection.id);assert.equal(rows[1].inspection,qc2.id);assert.equal(rows[1].release,rel2.id);assert.equal(rows[1].qty,7.125);
 assert.deepEqual(validateSettlementQualityRelease(state,settlement).rows,rows);
 const submitted=command(state,modules,settlement.id,'submit',users[0]);
 assert.deepEqual(submitted.docs[settlement.id].settlementQualityBasis,rows);
 rel2.source='QC-UNRELATED';
 assert.equal(settlementQualityRows(state,settlement)[1].release,'');
 assert.throws(()=>validateSettlementQualityRelease(state,settlement),/检验报告或质量放行单/);
});


test('normal release cannot be relabelled concession or carry concession deductions at any settlement gate',()=>{
 const base=scenario();
 assert.equal(base.settlement.fields['处置方式'],'正常结算');
 for(const [field,value,message] of [['处置方式','让步',/采购质量处置/],['让步扣减',1.25,/让步扣减/]]){
  for(const [action,status,role] of [['submit','草稿','经办员'],['approve','待审核','记账员'],['execute','已批准','执行员']]){
   const state=structuredClone(base.state),doc=state.docs[base.settlement.id];
   doc.status=status;doc.maker=users.find(u=>u.role==='经办员').id;doc.fields[field]=value;
   const before=structuredClone(state);
   assert.throws(()=>command(state,modules,doc.id,action,users.find(u=>u.role===role)),message);
   assert.deepEqual(state,before,'rejected '+action+' must leave documents, inventory and finance unchanged');
  }
 }
});


test('settlement hands off exact receipt quantities and tax without inventing supplier invoice identity',()=>{
 const base=scenario();let state=base.state;const id=base.settlement.id;
 state=command(state,modules,id,'submit',users.find(u=>u.role==='经办员'));
 state=command(state,modules,id,'approve',users.find(u=>u.role==='记账员'));
 state=command(state,modules,id,'execute',users.find(u=>u.role==='执行员'));
 const invoice=Object.values(state.docs).find(d=>d.code==='AP'&&d.source===id);
 assert.ok(invoice);assert.equal(invoice.fields['发票号'],'');assert.equal(invoice.fields['到期日'],'');
 assert.throws(()=>command(state,modules,invoice.id,'submit',users.find(u=>u.role==='经办员')),/请填写发票号/);
 assert.equal(invoice.fields['实收单'],base.receipt.id);assert.equal(invoice.fields['结算版本'],id);
 assert.deepEqual(invoice.lines.map(l=>[l.qty,l.price,l.tax,l.source,l.receiptLine]),base.settlement.lines.map(l=>[l.qty,l.price,l.tax||0,base.receipt.id,l.receiptLine||l.id]));
 const again=command(state,modules,id,'execute',users.find(u=>u.role==='执行员'));
 assert.equal(Object.values(again.docs).filter(d=>d.code==='AP'&&d.source===id).length,1);
});

test('derived AP execution keeps a price difference pending without creating payable or payment',()=>{
 const base=scenario(),maker=users.find(user=>user.role==='经办员'),reviewer=users.find(user=>user.role==='审核员'),finance=users.find(user=>user.role==='记账员'),executor=users.find(user=>user.role==='执行员');
 let state=command(base.state,modules,base.settlement.id,'submit',maker);
 state=command(state,modules,base.settlement.id,'approve',finance);
 state=command(state,modules,base.settlement.id,'execute',executor);
 const ap=Object.values(state.docs).find(doc=>doc.code==='AP'&&doc.source===base.settlement.id);
 assert.ok(ap);
 state=save(state,modules,ap.id,{fields:{发票号:'TEST-DIFFERENT-PRICE',到期日:'2026-10-30',发票金额:''},lines:ap.lines.map(line=>({...line,price:Number(line.price)+1}))},maker);
 state=command(state,modules,ap.id,'submit',maker);
 state=command(state,modules,ap.id,'approve',reviewer);
 const before={payables:state.payables.length,matches:state.invoiceMatches.length,vouchers:state.vouchers.length,estimates:state.estimates.map(row=>row.open),payments:Object.values(state.docs).filter(doc=>doc.code==='PAY').length};
 state=command(state,modules,ap.id,'execute',executor);
 assert.equal(state.docs[ap.id].financial,'待差异处理');
 assert.equal(state.invoices.find(invoice=>invoice.source===ap.id)?.status,'差异待处理');
 assert.equal(state.purchaseMatchExceptions?.filter(row=>row.source===ap.id).length,1);
 assert.deepEqual({payables:state.payables.length,matches:state.invoiceMatches.length,vouchers:state.vouchers.length,estimates:state.estimates.map(row=>row.open),payments:Object.values(state.docs).filter(doc=>doc.code==='PAY').length},before);
});


test('settlement deductions are approved facts: changes require resubmission and cannot leak to AP',()=>{
 const base=scenario(),id=base.settlement.id,maker=users.find(u=>u.role==='经办员'),finance=users.find(u=>u.role==='记账员'),executor=users.find(u=>u.role==='执行员');
 let pending=command(base.state,modules,id,'submit',maker);
 for(const mutate of [d=>d.fields['合同扣减']=1.25,d=>d.lines[0].adjust=2.37,d=>d.lines[0].qty=9.125,d=>d.date='2026-10-04']){
  const changed=structuredClone(pending);mutate(changed.docs[id]);
  assert.throws(()=>command(changed,modules,id,'approve',finance),/偏离送审版本/);
 }
 let approved=command(pending,modules,id,'approve',finance);
 assert.doesNotThrow(()=>save(approved,modules,id,{fields:{...approved.docs[id].fields,业务日期:approved.docs[id].date},lines:approved.docs[id].lines,attachments:[]},finance),'execution form transports business date as a form field');
 assert.throws(()=>save(approved,modules,id,{fields:{业务日期:'2026-10-04'}},finance),/偏离送审版本/);
 assert.throws(()=>save(approved,modules,id,{fields:{合同扣减:1.25}},finance),/偏离送审版本/);
 for(const mutate of [d=>d.fields['合同扣减']=1.25,d=>d.lines[0].adjust=2.37,d=>d.lines[0].qty=9.125,d=>d.date='2026-10-04']){
  const changed=structuredClone(approved);mutate(changed.docs[id]);const before=structuredClone(changed);
  assert.throws(()=>command(changed,modules,id,'execute',executor),/偏离送审版本/);
  assert.deepEqual(changed,before);
 }
 // A real reviewer rejection permits the maker to correct and resubmit a new version.
 let revised=command(pending,modules,id,'reject',finance,{reason:'TEST:补正合同扣减'});
 revised=save(revised,modules,id,{fields:{合同扣减:1.25},lines:[withDeductionScope({...revised.docs[id].lines[0]})]},maker);
 revised=command(revised,modules,id,'submit',maker);
 assert.equal(revised.docs[id].snapshot.fields['合同扣减'],1.25);
 revised=command(revised,modules,id,'approve',finance);
 // Different property insertion order after hydration does not change approved facts.
 revised.docs[id].fields=Object.fromEntries(Object.entries(revised.docs[id].fields).reverse());
 const original=command(approved,modules,id,'execute',executor);
 revised=command(revised,modules,id,'execute',executor);
 assert.equal(original.docs[id].settlement-revised.docs[id].settlement,125);
 assert.equal(Object.values(revised.docs).filter(d=>d.code==='AP'&&d.source===id).length,1);
});


test('partial settlement uses approved quantities/prices and receipt-line capacity, never the whole receipt',()=>{
 const {state,settlement,receipt}=scenario();const id=settlement.id,maker=users.find(u=>u.role==='经办员'),finance=users.find(u=>u.role==='记账员'),executor=users.find(u=>u.role==='执行员');
 assert.equal(settlementReceiptRows(state,settlement)[0].available,20);
 settlement.lines[0].qty=7.125;settlement.lines[0].price=23.47;settlement.lines[0].adjust=1.27;
 withDeductionScope(settlement.lines[0],{qty:7.125});
 settlement.fields['合同扣减']=2.13;
 const calculated=settlementPricing(state,settlement);assert.equal(calculated.net,16382);
 let next=command(state,modules,id,'submit',maker);next=command(next,modules,id,'approve',finance);next=command(next,modules,id,'execute',executor);
 const invoice=Object.values(next.docs).find(d=>d.source===id&&d.code==='AP');
 assert.equal(invoice.lines[0].qty,7.125);assert.equal(invoice.lines[0].price,23.47);assert.equal(invoice.lines[0].discount,3.4);assert.equal(invoice.fields['发票金额'],163.82);
 assert.equal(next.docs[receipt.id].lines[0].qty,420,'actual receipt stays intact');
 const another={...structuredClone(settlement),id:'TEST-SET-REMAINDER',status:'草稿',snapshot:null};next.docs[another.id]=another;
 another.fields['合同扣减']=0;another.lines[0].adjust=0;Object.assign(another.lines[0],{deductionIndicator:'',deductionStart:0,deductionQty:0,termsVersion:'',deductionReason:''});
 assert.equal(settlementReceiptRows(next,another)[0].available,12.875,'completed SET and its AP count once');
 another.lines[0].qty=12.876;assert.throws(()=>settlementPricing(next,another),/可用余额/);
 another.lines[0].qty=12.875;assert.doesNotThrow(()=>settlementPricing(next,another));
});

test('settlement rejects duplicated/mismatched source rows and releases unexecuted review reservations',()=>{
 const {state,settlement}=scenario();const maker=users.find(u=>u.role==='经办员');settlement.lines[0].qty=7.125;
 const pending=command(state,modules,settlement.id,'submit',maker);
 const second={...structuredClone(settlement),id:'TEST-SET-SECOND',status:'草稿',snapshot:null};pending.docs[second.id]=second;
 assert.equal(settlementReceiptRows(pending,second)[0].available,12.875);
 pending.docs[settlement.id].status='已取消';assert.equal(settlementReceiptRows(pending,second)[0].available,20);
 second.lines.push({...second.lines[0],id:'DUP',receiptLine:second.lines[0].receiptLine||second.lines[0].id});
 assert.throws(()=>settlementPricing(pending,second),/重复扣减/);
 second.lines.pop();second.lines[0].receiptLine='OTHER';assert.throws(()=>settlementPricing(pending,second),/原实收行/);
 second.lines[0].receiptLine='L1';second.lines[0].item='OTHER';assert.throws(()=>settlementPricing(pending,second),/原实收行/);
});


test('multi-line settlement keeps line-specific deductions and excludes unrelated or cancelled invoice drafts',()=>{
 const {state,settlement,receipt,inspection,release,batch}=scenario();
 const first=settlement.lines[0];first.qty=2.125;first.price=23.47;first.adjust=1.27;
 withDeductionScope(first,{qty:2.125});
 receipt.lines.push({...receipt.lines[0],id:'L2',batch:'TEST-SECOND',qty:7.125,price:9.37,tax:13});
 state.batches.push({...structuredClone(batch),id:'TEST-SECOND',originLine:'L2',qty:7.125});
 const qc2={...structuredClone(inspection),id:'TEST-QC-DEDUCTION-L2',source:receipt.id,sourceBatch:'TEST-SECOND',fields:{...inspection.fields,批次:'TEST-SECOND'}};state.docs[qc2.id]=qc2;
 const rel2={...structuredClone(release),id:'TEST-REL-DEDUCTION-L2',source:qc2.id,fields:{...release.fields,批次:'TEST-SECOND',检验版本:qc2.id}};state.docs[rel2.id]=rel2;
 settlement.lines.push(withDeductionScope({...first,id:'L2',receiptLine:'L2',batch:'TEST-SECOND',qty:3.375,price:10.13,adjust:0.27},{qty:3.375}));settlement.fields['合同扣减']=2.13;
 const pricing=settlementPricing(state,settlement);
 assert.equal(pricing.net,8039);assert.equal(pricing.gross,8469);assert.deepEqual(pricing.rows.map(r=>r.net),[4735,3304]);
 const draft={id:'TEST-DRAFT-AP',code:'AP',source:'',status:'草稿',fields:{实收单:receipt.id},lines:[{id:'PI1',source:receipt.id,receiptLine:'L2',qty:4,unit:'kg'}]};state.docs[draft.id]=draft;
 assert.throws(()=>settlementPricing(state,settlement),/可用余额 3.125/);
 draft.status='已取消';assert.equal(settlementPricing(state,settlement).net,8039);
 draft.status='草稿';draft.lines[0].source='ANOTHER-RECEIPT';assert.equal(settlementPricing(state,settlement).net,8039);
 settlement.lines[1].id=settlement.lines[0].id;assert.throws(()=>settlementPricing(state,settlement),/行号重复/);
});


test('partial settlement checks selected receipt lines without releasing the unselected failed batch',()=>{
 const {state,settlement,receipt}=scenario();
 const other={...receipt.lines[0],id:'UNRELEASED',batch:'TEST-UNRELEASED',qty:3.125};receipt.lines.push(other);
 state.batches.push({id:other.batch,item:other.item,org:receipt.org,quality:'不合格',qty:3.125});
 assert.equal(validateSettlementQualityRelease(state,settlement).rows.length,1);
 assert.doesNotThrow(()=>settlementPricing(state,settlement));
 assert.equal(state.batches.at(-1).quality,'不合格');
 settlement.lines.push({...other,receiptLine:other.id,adjust:0});
 assert.throws(()=>validateSettlementQualityRelease(state,settlement),/尚未完成独立质量放行/);
});

test('mixed-quality receipt settles only its released line through approval and AP creation',()=>{
 const {state:initial,settlement,receipt}=scenario();
 const maker=users.find(user=>user.role==='经办员'),finance=users.find(user=>user.role==='记账员'),executor=users.find(user=>user.role==='执行员');
 const pending={...receipt.lines[0],id:'PENDING-QC',batch:'TEST-PENDING-QC',qty:3.125};
 receipt.lines.push(pending);
 const sourceBatch=initial.batches.find(batch=>batch.id===receipt.lines[0].batch);
 initial.batches.push({...structuredClone(sourceBatch),id:pending.batch,originLine:pending.id,quality:'待检',qty:pending.qty,freeze:0,cost:0});
 const invalid=structuredClone(initial);
 invalid.docs[settlement.id].lines.push({...pending,receiptLine:pending.id,adjust:0});
 const before=structuredClone(invalid);
 assert.throws(()=>command(invalid,modules,settlement.id,'submit',maker),/尚未完成独立质量放行/);
 assert.deepEqual(invalid,before,'rejected mixed-line submission must not create AP or alter inventory');
 let state=command(initial,modules,settlement.id,'submit',maker);
 state=command(state,modules,settlement.id,'approve',finance);
 state=command(state,modules,settlement.id,'execute',executor);
 const ap=Object.values(state.docs).find(doc=>doc.code==='AP'&&doc.source===settlement.id);
 assert.ok(ap,'approved partial settlement creates an AP draft');
 assert.deepEqual(ap.lines.map(line=>[line.receiptLine,line.qty]),[['L1',20]]);
 assert.equal(state.batches.find(batch=>batch.id===pending.batch).quality,'待检');
 assert.equal(state.docs[settlement.id].settlementQualityBasis.length,1);
 assert.equal(state.docs[settlement.id].status,'已完成');
});

test('purchase concession settlement requires the exact completed safe MRB, reviewer and customer scope',()=>{
 const base=completedConcession();
 const rows=settlementQualityRows(base.state,base.settlement);assert.equal(rows[0].qualityDisposition,base.disposition.id);assert.equal(rows[0].inspection,base.qc.id);assert.equal(rows[0].quality,'让步放行');assert.equal(rows[0].settlementQty,180);
 assert.equal(validateSettlementQualityRelease(base.state,base.settlement).qualityReviewers.has(base.quality.id),true);
 for(const mutate of [
  s=>{s.docs[base.settlement.id].lines[0].qualityDisposition='';},
  s=>{s.docs[base.settlement.id].fields['限定客户']='华东生物科技有限公司';},
  s=>{s.docs[base.disposition.id].fields['让步安全结论']='涉及禁售安全问题';},
  s=>{s.docs[base.disposition.id].fields['风险依据']='';},
  s=>{s.docs[base.disposition.id].lines[0].qty=179;},
  s=>{s.docs[base.disposition.id].purchaseInspectionSource='QC-UNRELATED';},
  s=>{s.docs[base.disposition.id].org='OTHER-ORG';},
  s=>{s.docs[base.disposition.id].approvalPlan.approvals[0].role='记账员';}
 ]){
  const changed=structuredClone(base.state);mutate(changed);
  assert.throws(()=>validateSettlementQualityRelease(changed,changed.docs[base.settlement.id]),/质量处置|让步|安全|不合格检验|组织|审核|依据|批准数量|送审/);
 }
 const wrongReceipt=structuredClone(base.state);wrongReceipt.docs[base.disposition.id].purchaseInspectionSource='QC-202609-0001';
 assert.throws(()=>validateSettlementQualityRelease(wrongReceipt,wrongReceipt.docs[base.settlement.id]),/来源不一致/);
});

test('completed purchase MRB concession can settle once through finance and carries its QC and MRB references to AP',()=>{
 const base=completedConcession(),id=base.settlement.id;
 let state=command(base.state,modules,id,'submit',base.maker);
 assert.equal(state.docs[id].settlementQualityBasis[0].inspection,base.qc.id);assert.equal(state.docs[id].settlementQualityBasis[0].qualityDisposition,base.disposition.id);
 state=command(state,modules,id,'approve',base.finance);state=command(state,modules,id,'execute',base.executor);
 const ap=Object.values(state.docs).find(doc=>doc.code==='AP'&&doc.source===id);assert.ok(ap);
 assert.equal(ap.lines[0].qualityDisposition,base.disposition.id);assert.equal(ap.lines[0].source,base.receipt.id);assert.equal(ap.lines[0].receiptLine,'L1');assert.equal(ap.lines[0].qty,180);assert.equal(ap.lines[0].price,20);
 assert.equal(ap.fields['发票号'],'');assert.equal(ap.fields['到期日'],'');
 const repeated=command(state,modules,id,'execute',base.executor);assert.equal(Object.values(repeated.docs).filter(doc=>doc.code==='AP'&&doc.source===id).length,1);
});

test('concession settlement does not require a monetary deduction basis when no deduction is applied',()=>{
 const base=completedConcession(),id=base.settlement.id;
 base.settlement.fields['让步扣减']=0;base.settlement.fields['让步扣减依据']='';base.settlement.lines[0].adjust=0;
 const pending=command(base.state,modules,id,'submit',base.maker);
 assert.equal(pending.docs[id].status,'待审核');
 assert.equal(pending.docs[id].snapshot.fields['让步扣减依据'],'');
 assert.equal(pending.docs[id].snapshot.fields['让步扣减'],0);

 const discounted=structuredClone(base.state);discounted.docs[id].fields['让步扣减']=1.25;discounted.docs[id].fields['让步扣减依据']='';
 const before=structuredClone(discounted);
 assert.throws(()=>command(discounted,modules,id,'submit',base.maker),/质量扣减须填写可复核的金额依据/);
 assert.deepEqual(discounted,before,'a deduction without a stated basis must leave the draft unchanged');
});

test('same failed indicator and receipt quantity apply contract pricing and concession only once',()=>{
 const base=completedConcession({dispositionQty:180,settlementQty:100}),id=base.settlement.id;
 base.settlement.lines[0].price=10;
 base.settlement.fields['合同扣减']=100;
 base.settlement.fields['让步扣减']=100;
 base.settlement.fields['让步扣减依据']='TEST-B06：同一含量指标、100kg受影响数量及本实收来源，合同与让步金额为替代核价';
 withDeductionScope(base.settlement.lines[0],{qty:100,reason:'TEST-B06：合同质价与让步为同一缺陷的替代核价'});
 const pricing=settlementPricing(base.state,base.settlement);
 assert.equal(pricing.net,90000,'100kg × 10 CNY/kg less one 100 CNY adjustment equals 900 CNY');

 let state=command(base.state,modules,id,'submit',base.maker);
 state=command(state,modules,id,'approve',base.finance);
 state=command(state,modules,id,'execute',base.executor);
 const ap=Object.values(state.docs).find(doc=>doc.code==='AP'&&doc.source===id);
 assert.ok(ap);assert.equal(ap.fields['发票金额'],900);assert.equal(ap.lines[0].discount,100);
 assert.match(ap.lines[0].deductionScopeKey,/TEST-QP-V1/);assert.equal(state.docs[id].settlementResult.rows[0].deductionScope.qty,100);

 const reverse=structuredClone(base.state),doc=reverse.docs[id];
 doc.fields['合同扣减']=75;doc.fields['让步扣减']=125;
 assert.equal(settlementPricing(reverse,doc).net,87500,'the larger approved valuation remains one unique deduction');
});

test('deduction source ranges reject overlap across settlements and release occupancy after cancellation',()=>{
 const base=completedConcession({dispositionQty:180,settlementQty:80}),id=base.settlement.id;
 base.settlement.fields['让步扣减']=80;base.settlement.fields['让步扣减依据']='TEST-GSET35：首段80kg让步折让';
 withDeductionScope(base.settlement.lines[0],{start:0,qty:80,reason:'TEST-GSET35：首段80kg'});
 const pending=command(base.state,modules,id,'submit',base.maker);
 const second={...structuredClone(pending.docs[id]),id:'TEST-SET-SCOPE-SECOND',status:'草稿',approval:'未提交',execution:'未执行',snapshot:null,settlementQualityBasis:null,settlementResult:null};
 second.lines[0].qty=100;second.fields['让步扣减']=100;second.fields['让步扣减依据']='TEST-GSET35：剩余100kg让步折让';
 withDeductionScope(second.lines[0],{start:0,qty:100,termsVersion:'TEST-QP-V2',reason:'TEST-GSET35：错误重叠范围'});
 pending.docs[second.id]=second;
 const before=structuredClone(pending);
 assert.throws(()=>command(pending,modules,second.id,'submit',base.maker),/来源范围.*重叠|不能重复扣减/);
 assert.deepEqual(pending,before,'overlapping deduction must leave both settlement reservations unchanged');

 withDeductionScope(pending.docs[second.id].lines[0],{start:70,qty:100,termsVersion:'TEST-QP-V2',reason:'TEST-GSET35：部分重叠范围'});
 assert.throws(()=>command(pending,modules,second.id,'submit',base.maker),/来源范围.*重叠|不能重复扣减/);

 withDeductionScope(pending.docs[second.id].lines[0],{start:80,qty:100,termsVersion:'TEST-QP-V2',reason:'TEST-GSET35：非重叠剩余范围'});
 const nonOverlapping=command(pending,modules,second.id,'submit',base.maker);
 assert.equal(nonOverlapping.docs[second.id].status,'待审核');
 assert.deepEqual(nonOverlapping.docs[second.id].snapshot.lines[0].deductionStart,80);

 const released=structuredClone(before);released.docs[id].status='已取消';
 withDeductionScope(released.docs[second.id].lines[0],{start:0,qty:100,termsVersion:'TEST-QP-V2',reason:'TEST-GSET35：取消后重新占用'});
 assert.equal(command(released,modules,second.id,'submit',base.maker).docs[second.id].status,'待审核');
});

test('submitted deduction source facts cannot change before approval or execution',()=>{
 const base=completedConcession({dispositionQty:180,settlementQty:80}),id=base.settlement.id;
 base.settlement.fields['让步扣减']=80;base.settlement.fields['让步扣减依据']='TEST-GSET35：送审来源范围';
 withDeductionScope(base.settlement.lines[0],{start:0,qty:80,reason:'TEST-GSET35：送审来源事实'});
 const pending=command(base.state,modules,id,'submit',base.maker);
 for(const [field,value] of [['deductionStart',1],['deductionQty',79],['deductionIndicator','水分'],['termsVersion','TEST-QP-V2'],['deductionReason','TEST：送审后改写']]){
  const changed=structuredClone(pending);changed.docs[id].lines[0][field]=value;
  assert.throws(()=>command(changed,modules,id,'approve',base.finance),/偏离送审版本/);
 }
 const approved=command(pending,modules,id,'approve',base.finance),changed=structuredClone(approved);
 changed.docs[id].lines[0].deductionQty=79;
 assert.throws(()=>command(changed,modules,id,'execute',base.executor),/偏离送审版本/);
});

test('a monetary quality deduction requires a complete source range before submission',()=>{
 const base=completedConcession({dispositionQty:180,settlementQty:80}),id=base.settlement.id;
 base.settlement.fields['让步扣减']=80;base.settlement.fields['让步扣减依据']='TEST-GSET35：待补来源范围';
 const before=structuredClone(base.state);
 assert.throws(()=>command(base.state,modules,id,'submit',base.maker),/逐行填写扣减指标/);
 assert.deepEqual(base.state,before,'missing source scope must not reserve quantity or mutate the draft');
});

test('combined contract and concession deductions refuse ambiguous multi-line or multi-indicator sources',()=>{
 const base=completedConcession({dispositionQty:180,settlementQty:100}),id=base.settlement.id;
 base.settlement.fields['合同扣减']=100;base.settlement.fields['让步扣减']=100;
 const extra={...base.settlement.lines[0],id:'L2',receiptLine:'L2',batch:'TEST-BATCH-L2',qty:5};
 base.receipt.lines.push({...base.receipt.lines[0],id:'L2',qty:5,batch:'TEST-BATCH-L2'});
 base.state.batches.push({id:'TEST-BATCH-L2',item:extra.item,org:base.receipt.org,quality:'不合格',qty:5});
 base.settlement.lines.push(extra);
 assert.throws(()=>settlementPricing(base.state,base.settlement),/不能跨行猜测扣减归属/);

 const ambiguous=completedConcession({dispositionQty:180,settlementQty:100});
 ambiguous.settlement.fields['合同扣减']=100;ambiguous.settlement.fields['让步扣减']=100;
 ambiguous.qc.lines.push({...ambiguous.qc.lines[0],id:'TEST-MOISTURE',item:'水分',low:0,high:5,result:7});
 assert.throws(()=>settlementPricing(ambiguous.state,ambiguous.settlement),/多个或无法识别的不合格指标/);
});

test('partial concession quantity cannot be reused by another settlement and discount needs a stated basis',()=>{
 const base=completedConcession({dispositionQty:80,settlementQty:80}),id=base.settlement.id;
 assert.equal(settlementQualityRows(base.state,base.settlement)[0].quality,'让步拆分放行');
 assert.doesNotThrow(()=>validateSettlementQualityRelease(base.state,base.settlement));
 const over=structuredClone(base.state);over.docs[id].lines[0].qty=80.001;
 assert.throws(()=>validateSettlementQualityRelease(over,over.docs[id]),/未结算让步数量不足/);
 const reservation=structuredClone(base.state),other=structuredClone(reservation.docs[id]);other.id='TEST-SET-MRB-RESERVE';other.status='待审核';other.lines[0].qty=50;reservation.docs[other.id]=other;
 reservation.docs[id].lines[0].qty=31;assert.throws(()=>validateSettlementQualityRelease(reservation,reservation.docs[id]),/未结算让步数量不足/);
 reservation.docs[other.id].status='已取消';assert.doesNotThrow(()=>validateSettlementQualityRelease(reservation,reservation.docs[id]));
 const discount=structuredClone(base.state);discount.docs[id].fields['让步扣减']=1.25;discount.docs[id].fields['让步扣减依据']='';
 assert.throws(()=>validateSettlementQualityRelease(discount,discount.docs[id]),/质量扣减须填写可复核的金额依据/);
 discount.docs[id].fields['让步扣减依据']='TEST-GSET21：按供应商质量协议单价折让，待财务复核';assert.doesNotThrow(()=>validateSettlementQualityRelease(discount,discount.docs[id]));
});

test('failed purchase inspection creates an undecided source-bound MRB and freezes reviewed risk facts',()=>{
 let state=demoSeed(modules);const maker=users[0],reviewer=users[1],executor=users[2];
 const qc=Object.values(state.docs).find(d=>d.code==='QC'&&d.status==='草稿'&&state.docs[d.source]?.code==='RCV');assert.ok(qc);
 // This test isolates MRB behavior; strict plan/handoff behavior has its own G3 suite.
 delete qc.inspectionPlanContractVersion;qc.legacyQualityFlow='测试历史兼容：严格取样方案契约启用前完成';
 state=save(state,modules,qc.id,{fields:qcEvidence(qc.id),lines:qc.lines.map(l=>({...l,result:90}))},maker);
 for(const [action,user] of [['submit',maker],['approve',reviewer],['execute',executor]])state=command(state,modules,qc.id,action,user);
 const mr=Object.values(state.docs).find(d=>d.code==='MRB'&&d.source===qc.id);assert.ok(mr);
 assert.equal(mr.fields['处置方式'],'');assert.equal(mr.fields['风险依据'],'');assert.equal(mr.lines[0].batch,qc.fields['批次']);
 assert.throws(()=>command(state,modules,mr.id,'submit',maker),/请选择实际质量处置方式/);
 state=save(state,modules,mr.id,{fields:{处置方式:'让步',原因:'TEST:含量偏差评审',限定客户:'华北食品配料有限公司',风险依据:'TEST:模拟检验与适用范围评估',让步安全结论:'涉及禁售安全问题'}},maker);
 assert.throws(()=>command(state,modules,mr.id,'submit',maker),/禁售安全问题/);
 state=save(state,modules,mr.id,{fields:{让步安全结论:'不涉及禁售安全问题'}},maker);
 state=command(state,modules,mr.id,'submit',maker);
 const changed=structuredClone(state);changed.docs[mr.id].fields['限定客户']='未经复核客户';assert.throws(()=>command(changed,modules,mr.id,'approve',reviewer),/偏离送审版本/);
 state=command(state,modules,mr.id,'approve',reviewer);state=command(state,modules,mr.id,'approve',users[3]);
 assert.throws(()=>save(state,modules,mr.id,{fields:{风险依据:'执行时改写'}},executor),/偏离送审版本/);
 const detached=structuredClone(state);detached.docs[mr.id].source='';detached.docs[mr.id].fields['检验版本']='';assert.throws(()=>command(detached,modules,mr.id,'execute',executor),/来源不一致/);
 const done=command(state,modules,mr.id,'execute',executor);assert.equal(done.batches.find(b=>b.id===qc.fields['批次']).quality,'让步放行');
});
