import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {seed,save,command,create,users,remaining,voucherAction} from '../src/erp-store.mjs';
import {closingChecks,reconcileSubledgers} from '../src/domain/ledger.mjs';
import {demoSeed} from '../src/demo-state.mjs';
import {treasuryAction} from '../src/domain/treasury.mjs';
import {settlementPricing} from '../src/domain/purchasing.mjs';
import {copyCustomerRestriction} from '../src/domain/partner-identity.mjs';
import {complianceFilingTasks} from '../src/domain/purchase-compliance.mjs';
import {calculateTankCheck} from '../src/domain/tank.mjs';
import {prepareStock,inventoryStatus} from '../src/domain/inventory.mjs';
import {countDifferenceSummary} from '../src/domain/inventory-controls.mjs';
import {validateReceiptMeasurement} from '../src/domain/receipt-measurement.mjs';
import {withReceiptEvidence} from './helpers/receipt-fixture.mjs';
import {withInspectionPlanAndSample} from './helpers/inspection-fixture.mjs';
import {prepareExistingMaterialCompliance,selectFixtureCompliance} from './helpers/compliance-fixture.mjs';
import {withCommercialConfigurationPreview} from './helpers/commercial-configuration-fixture.mjs';
import {tankReadings,withTankResources,simTankMethod,completeTankReview} from './helpers/tank-fixture.mjs';
import {saveCountForReview} from './helpers/blind-count-fixture.mjs';
import {withOutsourcingTrustee} from './helpers/production-fixtures.mjs';

// WP-FIX GOV-01：《示例化工生物_生物制造行业一体化解决方案_v1.0》§14.4 关键验收场景（采购、收货、仓储与付款部分）。
// 每个场景按 §14.4 原始数字执行；当前不满足的结果是真实断言，用 node:test 的 todo 标注负责整改的 WP-FIX 问题号，
// 由该问题所在批次修复后去掉 todo。后续批次可以调整调用方式（命令名、字段名），但不得改变断言的业务结果。
const modules=JSON.parse(fs.readFileSync(new URL('../src/modules.json',import.meta.url)));
const [maker,reviewer,executor]=users;
const act=(s,id,type,user,values={})=>command(s,modules,id,type,user,values);
const order='PO-202609-0001';
const qcEvidence=(id,extra={})=>({样品编号:`SAMPLE-${id}`,检验结果来源:'LIMS结果引用（原型记录）',LIMS检验单号:`LIMS-${id}`,取样人:maker.name,取样时间:'2026-09-25T10:00',检验人:'李涛',检验完成时间:'2026-09-25T14:00',报告附件:`${id}-report.pdf`,报告版本:1,原始证据:`${id}-raw-record`,...extra});
function approveAll(s,id){for(let n=0;s.docs[id].status==='待审核'&&n<6;n++){const plan=s.docs[id].approvalPlan;s=act(s,id,'approve',users.find(u=>u.id===plan.steps[plan.index]),{reason:'通过'});}return s;}
function supplierConfirmed(s,id){const d=s.docs[id];s=act(s,id,'sendPO',executor);return act(s,id,'confirmPO',executor,{confirmedDate:d.fields['承诺交期'],quantities:Object.fromEntries(d.lines.map(l=>[l.id,Number(l.qty)]))});}
// 已批准、已发送并经供方确认的 PO-202609-0001，按 qty 建立一张收货任务。
function receiptTask(state,qty,requestId,fields){
  let s=fields?save(state,modules,order,{fields},maker):state;
  s=supplierConfirmed(act(act(withReceiptEvidence(s,modules,order),order,'submit',maker),order,'approve',reviewer),order);
  s=act(s,order,'execute',executor,{requestId,quantities:{L1:qty}});
  const rcv=s.docs[s.docs[order].transferRequests[requestId].child].id;
  return {s:withReceiptEvidence(s,modules,rcv),rcv};
}
function failInspection(s,qc,prefix){
  s=withInspectionPlanAndSample(s,modules,qc,{prefix});
  s=save(s,modules,qc,{fields:qcEvidence(qc),lines:s.docs[qc].lines.map(l=>({...l,result:90}))},maker);
  return act(act(act(s,qc,'submit',maker),qc,'approve',reviewer),qc,'execute',executor);
}
const receiptBatch=(s,rcv)=>s.batches.find(b=>b.originReceipt===rcv);
const sourced=(s,code,source)=>Object.values(s.docs).filter(d=>d.code===code&&d.source===source);

test('U01 (WP-FIX GOV-01) 未批准PO尝试发送：被拦截，无有效发送／到货指令',()=>{
  const s=seed(modules);assert.equal(s.docs[order].status,'草稿');
  const submitted=act(s,order,'submit',maker),returned=act(submitted,order,'reject',reviewer,{reason:'U01 退回'});
  for(const state of [s,submitted,returned]){
    assert.throws(()=>act(state,order,'sendPO',executor),/只有已批准的采购订单可以发送或登记供方确认/);
    assert.equal(state.docs[order].orderDispatch,undefined,'未批准订单不得有发送记录');
    assert.equal(sourced(state,'RCV',order).length,0,'未批准订单不得有到货指令');
  }
  assert.throws(()=>act(submitted,order,'execute',executor,{quantities:{L1:10}}),/单据须审核批准后执行/);
  const approved=act(submitted,order,'approve',reviewer);
  assert.throws(()=>act(approved,order,'execute',executor,{quantities:{L1:10}}),/须先发送批准版本并登记供方一致确认/);
  const drifted=structuredClone(approved);drifted.docs[order].lines[0].qty=999;
  assert.throws(()=>act(drifted,order,'sendPO',executor),/订单内容已偏离批准版本/);
  assert.equal(act(approved,order,'sendPO',executor).docs[order].orderDispatch.status,'待供方确认');
});

test('U02 (WP-FIX GOV-01) 先检后卸，检验未完或不合格：可请验，不能卸货和生成实收，拒收有记录',()=>{
  let {s,rcv}=receiptTask(seed(modules),7.25,'U02-1',{收货模式:'先检后卸'});
  s=act(act(s,rcv,'submit',maker),rcv,'approve',reviewer);
  const arrival=s.arrivals.find(a=>a.receipt===rcv),qc=arrival.inspection;
  assert.equal(arrival.status,'待检');assert.equal(s.docs[qc].code,'QC','来料批可请验');
  assert.throws(()=>act(s,rcv,'execute',executor),/先检后卸未取得当前有效的独立卸货许可/);
  assert.throws(()=>act(s,qc,'permitUnload',reviewer,{requestId:'U02-P0',qty:7.25,reason:'U02'}),/尚未等待许可决定/);
  s=failInspection(s,qc,'U02');assert.equal(s.docs[qc].quality,'不合格');
  assert.throws(()=>act(s,rcv,'execute',executor),/先检后卸未取得当前有效的独立卸货许可/);
  assert.throws(()=>act(s,qc,'permitUnload',reviewer,{requestId:'U02-P1',qty:7.25,reason:'U02'}),/不合格或未完成检验不得签发卸货许可/);
  s=act(s,qc,'rejectUnload',reviewer,{requestId:'U02-R1',reason:'U02 不合格拒收'});
  const rejected=s.arrivals.find(a=>a.id===arrival.id);
  assert.equal(rejected.status,'拒收');assert.equal(rejected.reject.reason,'U02 不合格拒收');assert.equal(rejected.reject.inspection,qc);
  assert.equal(s.docs[rcv].status,'已取消');
  assert.equal(receiptBatch(s,rcv),undefined,'不得生成实收批次');assert.equal(s.estimates.filter(e=>e.source===rcv).length,0,'不得生成暂估');
  assert.equal(remaining(s,s.docs[order])[0].remaining,100,'拒收后订单余量保持');
  assert.ok(s.events.some(e=>e.document===qc&&e.action==='卸货前拒收'),'拒收留有审计记录');
});

test('U03 (WP-FIX GOV-01) 先卸后检后判不合格：实物与暂估各入账一次，不合格保留原账，处置按引用事件冲减',()=>{
  let {s,rcv}=receiptTask(seed(modules),10,'U03-1');
  assert.equal(s.docs[order].fields['收货模式'],'先卸后检');
  s=act(act(act(s,rcv,'submit',maker),rcv,'approve',reviewer),rcv,'execute',executor);
  const batch=receiptBatch(s,rcv);
  assert.equal(batch.quality,'待检');assert.equal(batch.qty,10);assert.equal(batch.cost,20000);
  const once=state=>{assert.equal(state.estimates.filter(e=>e.source===rcv).length,1,'暂估只记一次');assert.equal(state.vouchers.filter(v=>v.source===rcv).length,1,'实收凭证只记一次');};
  once(s);assert.equal(s.estimates.find(e=>e.source===rcv).amount,20000);
  once(act(s,rcv,'execute',executor));
  const qc=sourced(s,'QC',rcv)[0].id;s=failInspection(s,qc,'U03');
  const failed=s.batches.find(b=>b.id===batch.id);
  assert.equal(failed.quality,'不合格');assert.equal(failed.qty,10,'判不合格不改实物账');assert.equal(failed.cost,20000,'判不合格不改价值账');
  assert.equal(s.estimates.find(e=>e.source===rcv).open,20000);once(s);
  const mrb=Object.values(s.docs).find(d=>d.code==='MRB'&&d.source===qc);
  s=save(s,modules,mrb.id,{fields:{处置数量:4,处置方式:'退货',原因:'不合格退货',风险依据:'U03-依据'},lines:[{...s.docs[mrb.id].lines[0],qty:4,method:'退货',reason:'不合格退货'}]},maker);
  s=act(approveAll(act(s,mrb.id,'submit',maker),mrb.id),mrb.id,'execute',executor);
  const returned=s.batches.find(b=>b.id===batch.id),purchaseReturn=s.purchaseReturns.find(r=>r.mrb===mrb.id);
  assert.equal(returned.qty,6);assert.equal(returned.cost,12000);
  assert.equal(s.estimates.find(e=>e.source===rcv).open,12000,'退货按引用的收货事件冲减暂估');
  assert.equal(purchaseReturn.receipt,rcv);assert.equal(purchaseReturn.qty,4);assert.equal(purchaseReturn.cost,8000);
  once(s);
});

// F0 复核第 1 轮补充：§14.4 U03 要求“月末不重记”。按同一组数字办完收货、判不合格和退货 4 后，执行九月月结
// （凭证审核记账、数量截止、损益结转、结账），实收暂估和实收凭证仍各一条，暂估余额 120、批次账面 120 不变，暂估子账与总账一致。
test('U03 (WP-FIX GOV-01) 先卸后检后判不合格并部分退货后月末结账：暂估与实收凭证不重记，余额不变',()=>{
  const [,,,poster]=users;
  let {s,rcv}=receiptTask(seed(modules),10,'U03-M');
  s=act(act(act(s,rcv,'submit',maker),rcv,'approve',reviewer),rcv,'execute',executor);
  const batch=receiptBatch(s,rcv).id,qc=sourced(s,'QC',rcv)[0].id;s=failInspection(s,qc,'U03M');
  const mrb=Object.values(s.docs).find(d=>d.code==='MRB'&&d.source===qc);
  s=save(s,modules,mrb.id,{fields:{处置数量:4,处置方式:'退货',原因:'不合格退货',风险依据:'U03-依据'},lines:[{...s.docs[mrb.id].lines[0],qty:4,method:'退货',reason:'不合格退货'}]},maker);
  s=act(approveAll(act(s,mrb.id,'submit',maker),mrb.id),mrb.id,'execute',executor);
  const postAll=state=>{state=voucherAction(state,state.vouchers.filter(v=>v.status==='待审核').map(v=>v.id),'approve',reviewer);return voucherAction(state,state.vouchers.filter(v=>v.status==='已审核').map(v=>v.id),'post',poster);};
  const records=state=>[state.estimates.filter(e=>e.source===rcv).map(e=>[e.amount,e.open]),state.vouchers.filter(v=>v.source===rcv).length,state.batches.find(b=>b.id===batch).cost];
  s=postAll(s);const before=records(s);
  assert.deepEqual(before,[[[20000,12000]],1,12000]);
  const close='CLOSE-202609-0001';s=act(act(s,close,'submit',maker),close,'approve',reviewer);s=act(s,close,'cutoff',executor);s=postAll(act(s,close,'prepareClose',executor));
  assert.deepEqual(closingChecks(s).filter(r=>!r.ok),[],'月结检查通过');
  s=act(s,close,'execute',executor);assert.equal(s.periods['2026-09'].closed,true,'九月已结账');
  assert.deepEqual(records(s),before,'月末不重记暂估和实收凭证，余额不变');
  assert.equal(reconcileSubledgers(s).find(r=>r.id==='2202')?.difference,0,'采购应付及暂估子账与总账一致');
});
test('U03 (WP-FIX PUR-11) 先卸后检未登记隔离许可时不得直接入正常库位',()=>{
  let {s,rcv}=receiptTask(seed(modules),10,'U03-2');
  s=save(s,modules,rcv,{lines:s.docs[rcv].lines.map(l=>({...l,location:'原料库 A-01'}))},maker);
  assert.throws(()=>act(act(act(s,rcv,'submit',maker),rcv,'approve',reviewer),rcv,'execute',executor),/隔离/);
});

// U04 的两种资格：供应商证照／准入（PUR-10b）与管制物料许可（PUR-10）。货已在途后失效，收货必须拦截或受控隔离。
function expireSupplier(state,kind){
  const s=structuredClone(state);
  for(const p of s.published.filter(p=>p.code==='SUP'&&p.fields['供应商']==='东海原料供应有限公司')){
    if(kind==='licence'){p.fields['证照有效期']='2026-09-20';p.lines.forEach(l=>l.valid='2026-09-20');const d=s.docs[p.source];if(d){d.fields['证照有效期']='2026-09-20';d.lines.forEach(l=>l.valid='2026-09-20');}}
    if(kind==='admission'){p.status='停用';p.deactivatedOn='2026-09-24';}
  }
  return s;
}
function blockedOrIsolated(run,rcv){
  let s;
  try{s=run();}catch(error){assert.match(error.message,/证照|资格|准入|许可|失效|过期/);return;}
  const batch=receiptBatch(s,rcv);assert.ok(batch,'收货已执行却没有批次');
  assert.ok(s.holds.some(h=>h.batch===batch.id&&h.active),'资格失效的在途货未被拦截，也没有受控隔离（冻结）');
  assert.ok(s.docs[rcv].exception?.owner,'受控隔离须指定异常责任人');
}
test('U04 (WP-FIX GOV-01) 货在途前资格失效时，新订单提交即被拦截',()=>{
  const s=expireSupplier(seed(modules),'licence');
  assert.throws(()=>act(withReceiptEvidence(s,modules,order),order,'submit',maker),/供应商证照在采购订单日期已失效/);
});
const expiryLabel={licence:'证照过期',admission:'准入停用'};
for(const kind of ['licence','admission'])test(`U04 (WP-FIX PUR-10b) 货已在途、供应商${expiryLabel[kind]}：收货拦截或受控隔离`,()=>{
  const {s,rcv}=receiptTask(seed(modules),10,'U04-'+kind);
  blockedOrIsolated(()=>{const t=expireSupplier(s,kind);return act(act(act(t,rcv,'submit',maker),rcv,'approve',reviewer),rcv,'execute',executor);},rcv);
});
// 带管制物料许可的请购→采购→收货；许可在 2026-10-31 到期。
const controlledChecks=(days=3)=>[{id:'CHECK1',stage:'购前',name:'购前备案（易制毒二三类）',evidence:'TEST县级公安备案回执',pass:true},{id:'CHECK2',stage:'购后',name:'购后三日备案（剧毒/易制爆示例）',evidence:'TEST',days,pass:false}];
// WP-FIX PUR-15 前置：已发布合规政策（本测试分类、采购方向）声明剧毒／易制爆购后三日备案；三日是法规规定，由政策记录给出。
const postPurchaseFilings=[{id:'POST-3D',name:'购后三日备案（剧毒/易制爆示例）',days:3,basis:'TEST 剧毒／易制爆购销后三日备案规定'}];
function controlledReceipt(prefix,{checks=controlledChecks(),code='TEST-PC-EXPIRY'}={}){
  const prId='PR-202609-0001',base=seed(modules),src=base.docs[prId];
  const prep=prepareExistingMaterialCompliance(base,{item:src.lines[0].item,activity:'采购',date:src.date,use:src.fields['用途'],market:src.fields['适用市场'],code,validTo:'2026-10-31',checks,filings:postPurchaseFilings});
  let s=selectFixtureCompliance(prep.s,prId,{documents:[prep.id],use:src.fields['用途'],market:src.fields['适用市场']});
  s=act(approveAll(act(s,prId,'submit',maker),prId),prId,'execute',executor,{quantities:{L1:20}});
  const po=sourced(s,'PO',prId)[0].id;
  s=selectFixtureCompliance(s,po,{documents:[prep.id],use:s.docs[po].fields['用途'],market:s.docs[po].fields['适用市场']});
  s=withCommercialConfigurationPreview(s,modules,po,maker);
  s=supplierConfirmed(approveAll(act(withReceiptEvidence(s,modules,po),po,'submit',maker),po),po);
  s=act(s,po,'execute',executor,{requestId:prefix,quantities:{[s.docs[po].lines[0].id]:20}});
  const rcv=s.docs[s.docs[po].transferRequests[prefix].child].id;
  return {s:withReceiptEvidence(s,modules,rcv),rcv,po,prId,prep};
}
test('U04 (WP-FIX PUR-10) 货已在途、管制物料许可过期：收货拦截或受控隔离',()=>{
  const {s,rcv}=controlledReceipt('U04-CMP');
  blockedOrIsolated(()=>{const t=structuredClone(s);t.accessDate='2026-11-01';return act(approveAll(act(t,rcv,'submit',maker),rcv),rcv,'execute',executor);},rcv);
});

test('U07 (WP-FIX GOV-01) 支付受理后超时：查询原指令，禁止新指令重付，未确认部分不核销',()=>{
  const s=demoSeed(modules),unknown=s.paymentInstructions.find(i=>i.status==='结果未知');
  assert.ok(unknown,'演示数据缺少结果未知的付款指令');
  const payable=s.payables.find(p=>unknown.allocations.some(a=>a.payable===p.id)),open=payable.open;
  assert.equal(s.cashEvents.filter(e=>e.source===unknown.id).length,0);assert.equal(s.paymentMatches.filter(m=>m.payment===unknown.id).length,0,'未确认部分不核销');
  assert.throws(()=>treasuryAction(s,'createPayment',{number:'U07-NEW',party:unknown.party,amount:100,allocations:[{payable:payable.id,amount:100}]},maker),/原付款结果未知，请先查询原指令/);
  for(const pay of Object.values(s.docs).filter(d=>d.code==='PAY'&&d.status==='草稿'&&d.fields['来源单']===payable.source))
    assert.throws(()=>act(save(s,modules,pay.id,{fields:{...pay.fields,银行指令:'U07-NEW2'}},maker),pay.id,'submit',maker),/原付款结果未知，请先查询原指令/);
  const result=(state,value,eventId)=>treasuryAction(state,'result',{instruction:unknown.id,result:value,sequence:unknown.bankVersion+1,eventId,date:'2026-09-30'},executor);
  const success=result(s,'成功','U07-Q1'),paid=success.paymentInstructions.find(i=>i.id===unknown.id);
  assert.equal(paid.status,'成功');assert.equal(paid.number,unknown.number,'查询的是原指令');
  assert.equal(success.cashEvents.filter(e=>e.source===unknown.id).length,1);assert.equal(success.payables.find(p=>p.id===payable.id).open,open-unknown.amount);
  assert.equal(result(success,'成功','U07-Q1').cashEvents.filter(e=>e.source===unknown.id).length,1,'同一回执重放不重复付款');
  const failed=result(s,'失败','U07-Q2');
  assert.equal(failed.paymentInstructions.find(i=>i.id===unknown.id).status,'失败');assert.equal(failed.payables.find(p=>p.id===payable.id).open,open);
  assert.ok(treasuryAction(failed,'createPayment',{number:'U07-NEW3',party:unknown.party,amount:100,allocations:[{payable:payable.id,amount:100}]},maker).paymentInstructions.length>s.paymentInstructions.length,'确认失败后才可另发');
});
// WP-FIX AUD-1-purchase-warehouse-3（最终全面复查第 1 轮）：U07 的银行结果只由出纳按银行回执登记；付款单批准后记账员不能经保存写入。
test('U07 (WP-FIX UI-06) 付款单批准后银行结果只由出纳（执行员）登记，记账员保存银行结果被拒绝',()=>{
  let s=seed(modules);const pay=Object.values(s.docs).find(d=>d.code==='PAY'),bookkeeper=users.find(u=>u.role==='记账员');
  s=approveAll(act(withReceiptEvidence(s,modules,pay.id),pay.id,'submit',maker),pay.id);
  assert.equal(s.docs[pay.id].status,'已批准');
  assert.throws(()=>save(s,modules,pay.id,{fields:{银行结果:'成功'}},bookkeeper),/银行结果只由出纳/);
  assert.equal(save(s,modules,pay.id,{fields:{银行结果:'成功'}},executor).docs[pay.id].fields['银行结果'],'成功');
});

test('U18 (WP-FIX GOV-01) 罐净增8、同期出2且仅一笔入罐：本次入罐量为10',()=>{
  const readings=tankReadings({sourceBefore:500,sourceAfter:490,targetBefore:100,targetAfter:108});
  const pure=calculateTankCheck({tankReadings:readings,concurrentFlows:[{tank:'目标罐',direction:'流出',qty:2}]});
  assert.equal(pure.targetNet,8);assert.equal(pure.targetOtherOut,2);assert.equal(pure.targetIn,10);
  let s=withTankResources(seed(modules),modules,['储罐 A','储罐 B']);s.batches.find(b=>b.id==='RM20260901').location='储罐 A';
  s=act(act(s,'MOV-202609-0001','submit',maker),'MOV-202609-0001','approve',reviewer);
  const made=create(s,modules,'TANK',maker),k=made.id;s=made.s;
  s=save(s,modules,k,{fields:{罐组:'连续装置罐组1',来源罐:'储罐 A',目标罐:'储罐 B',计量主源:'目标罐入罐量',修正方法及版本:simTankMethod},lines:[{id:'L1',batch:'RM20260901',qty:10}],tank:{readings,flows:[{tank:'目标罐',direction:'流出',qty:2,source:'MOV-202609-0001'}]}},maker);
  s=act(s,k,'submit',maker);assert.equal(s.docs[k].tankCheck.targetIn,10);assert.equal(s.docs[k].tankCheck.confirmedQty,10,'不能把净增8当入罐量');
  s=completeTankReview(act(act(s,k,'approve',reviewer),k,'execute',executor),modules,k);
  assert.equal(s.tankMeasurements.at(-1).confirmedQty,10);
});
test('U18 (WP-FIX PUR-06) 来车收货入罐：罐增量8、同期出2，实收10，分别保存四种数量',()=>{
  const receipt={code:'RCV',date:'2026-09-25',fields:{车次:'U18-车次',磅单来源:'地磅',磅单号:'U18-磅单',地磅编号:'SIM-SCALE-01',毛重时间:'2026-09-25T08:00',毛重:30.2,皮重时间:'2026-09-25T09:00',皮重:20,发货量:10.3,罐增量:8,同期出罐:2}};
  const measured=validateReceiptMeasurement(receipt,{complete:true,receivedQty:10});
  assert.equal(measured.实收量,10);assert.equal(measured.净重,10.2);assert.equal(measured.罐增量,8);assert.equal(measured.发货量,10.3);
});

// F0 复核第 2 轮补充：上一项把 receivedQty:10 直接传入再读回，没有检验 §14.4 U18 的核心规则“不能把净增8当来车收货量”
// （WH-02：有并行进出时不能直接以液位净差代表某车入罐量）。本项要求：入罐量由罐增量 8 ＋同期出罐 2 推得 10；
// 收货把液位净增 8 记为本车实收时，必须被标记进入复核（或以入罐量不符拦截），不能当作正常实收。
const tankReceipt={code:'RCV',date:'2026-09-25',fields:{车次:'U18-车次',磅单来源:'地磅',磅单号:'U18-磅单',地磅编号:'SIM-SCALE-01',毛重时间:'2026-09-25T08:00',毛重:30.2,皮重时间:'2026-09-25T09:00',皮重:20,发货量:10.3,罐增量:8,同期出罐:2}};
test('U18 (WP-FIX PUR-06) 来车收货入罐：入罐量由罐增量8＋同期出罐2推得10，把净增8记为实收须进入复核',()=>{
  const derived=validateReceiptMeasurement(tankReceipt,{complete:true});
  assert.equal(derived.入罐量,10,'来车入罐量没有按罐增量＋同期出罐推得');
  let flagged=false;
  try{const net=validateReceiptMeasurement(tankReceipt,{complete:true,receivedQty:8});flagged=/同期出罐|罐增量|入罐/.test(JSON.stringify(net.review||net.differences||''));}
  catch(error){assert.match(error.message,/同期出罐|罐增量|入罐量/,'拦截原因不是入罐量不符：'+error.message);flagged=true;}
  assert.ok(flagged,'把液位净增8当作来车实收没有被标记');
});

function countScenario(){
  let s=seed(modules);const base=s.batches.find(b=>b.id==='RM20260901'),lot={...structuredClone(base),id:'U19-LOT',qty:100,cost:200000};delete lot.ranges;delete lot.rangeEnd;s.batches.push(lot);prepareStock(s,lot);
  const made=create(s,modules,'COUNT',maker),k=made.id;s=made.s;
  s=saveCountForReview(s,modules,k,{fields:{盘点范围:'U19',差异原因:'U19',定额损耗:1},lines:[{id:'L1',batch:'U19-LOT',location:lot.location,actual:98,reason:'短少'}]},maker);
  return {s:act(s,k,'submit',maker),k};
}
test('U19 (WP-FIX GOV-01) 账面100、实盘98：签名差异−2、盘亏2',()=>{
  let {s,k}=countScenario();const summary=countDifferenceSummary(s.docs[k].snapshot.lines);
  assert.equal(summary.rows[0].book,100);assert.equal(summary.rows[0].actual,98);assert.equal(summary.rows[0].delta,-2);assert.equal(summary.loss,2);assert.equal(summary.gain,0);
  s=act(act(s,k,'approve',reviewer),k,'execute',executor);assert.equal(s.batches.find(b=>b.id==='U19-LOT').qty,98);
});
test('U19 (WP-FIX PUR-17) 定额1：超定额损耗1单独计算并转损失审批',()=>{
  let {s,k}=countScenario();const summary=countDifferenceSummary(s.docs[k].snapshot.lines,s.docs[k].snapshot.fields);
  assert.equal(summary.quota,1);assert.equal(summary.excess,1,'超额应为1');
  s=act(act(s,k,'approve',reviewer),k,'execute',executor);
  assert.ok(s.docs[k].excessLoss?.qty===1,'超定额部分须转损失审批');
});

function outsourcingScenario(){
  let s=withOutsourcingTrustee(seed(modules),modules);const k='OUT-202609-0001',line=s.docs[k].lines[0];
  s=save(s,modules,k,{fields:{加工费:600,批准损耗:10},lines:[{...line,sent:100,received:60,remaining:30,loss:10}]},maker);
  return {s:act(approveAll(act(s,k,'submit',maker),k),k,'execute',executor),k};
}
test('U26 (WP-FIX GOV-01) 委外部分收回、余料在外：货权位置及批次可查，成本和应付承接',()=>{
  const {s,k}=outsourcingScenario(),line=s.docs[k].lines[0];
  const outside=s.batches.find(b=>b.id===line.outsideBatch),received=s.batches.find(b=>b.id===line.receivedBatch);
  assert.equal(outside.qty,30);assert.equal(outside.location,'委外在外仓');assert.equal(outside.owner,'本法人','货权仍属本法人');
  assert.equal(received.qty,60);assert.equal(received.quality,'待检');
  assert.equal(outside.cost+received.cost+line.lossValue,200000+60000,'原料成本与加工费全部承接');
  assert.equal(s.payables.find(p=>p.source===k).amount,60000,'加工费形成应付');
  assert.deepEqual(s.genealogy.filter(g=>g.source===k).map(g=>[g.from,g.to,g.qty]).sort(),[['RM20260901',line.outsideBatch,30],['RM20260901',line.receivedBatch,60]].sort());
});
// WP-FIX F6：PUR-14 已修复，去掉 todo（断言不变）。
test('U26 (WP-FIX PUR-14) 余料在外时委外任务不消失，后续可收回剩余30',()=>{
  const {s,k}=outsourcingScenario();
  assert.notEqual(s.docs[k].status,'已完成','余料在外时委外任务须保持打开');
  const outside=s.batches.find(b=>b.id===s.docs[k].lines[0].outsideBatch);
  const back=act(s,k,'receiveOutsourcing',executor,{requestId:'U26-BACK',batch:outside.id,qty:30});
  // 调用方式调整（WP-FIX F6）：inventoryStatus 读取所传批次对象，改传收回后状态中的同一批次；断言的业务结果（在外余料为 0）不变。
  assert.equal(back.batches.find(b=>b.id===outside.id).qty,0);assert.equal(inventoryStatus(back,back.batches.find(b=>b.id===outside.id)).qty,0);
});

test('U31 (WP-FIX GOV-01) 请购管制凭证在草稿检查后过期：提交时重校验并拦截，批准时同样拦截',()=>{
  const prId='PR-202609-0001',base=seed(modules),src=base.docs[prId];
  const checks=[{id:'CHECK1',stage:'购前',name:'购前备案（易制毒二三类）',evidence:'TEST县级公安备案回执',pass:true}];
  const prep=prepareExistingMaterialCompliance(base,{item:src.lines[0].item,activity:'采购',date:src.date,use:src.fields['用途'],market:src.fields['适用市场'],code:'TEST-PC-EXPIRY',validTo:'2026-10-31',checks});
  const s=selectFixtureCompliance(prep.s,prId,{documents:[prep.id],use:src.fields['用途'],market:src.fields['适用市场']});
  const late=structuredClone(s);late.accessDate='2026-11-01';
  assert.throws(()=>act(late,prId,'submit',maker),/购前合规凭证缺失、已过期或检查未通过/);
  const submitted=act(s,prId,'submit',maker);assert.equal(submitted.docs[prId].status,'待审核');
  const lateApproval=structuredClone(submitted);lateApproval.accessDate='2026-11-01';
  assert.throws(()=>act(lateApproval,prId,'approve',reviewer),/购前合规凭证缺失、已过期或检查未通过/,'不得经单级路线直达批准');
  assert.equal(lateApproval.docs[prId].status,'待审核');
});

// U32：同一张演示收货 RCV-202609-0003（180 kg）先判不合格、批准让步并结案，再由结算单承接。
function completedConcession(settlementQty){
  let s=demoSeed(modules);const qc=s.docs['QC-202609-0003'],settlement=s.docs['SET-202609-0003'];
  delete qc.inspectionPlanContractVersion;qc.legacyQualityFlow='兼容';
  const quality=users.find(u=>u.role==='审核员'),finance=users.find(u=>u.role==='记账员');
  s=save(s,modules,qc.id,{fields:qcEvidence(qc.id),lines:qc.lines.map(l=>({...l,result:90}))},maker);
  s=act(act(act(s,qc.id,'submit',maker),qc.id,'approve',quality),qc.id,'execute',executor);
  const mrb=Object.values(s.docs).find(d=>d.code==='MRB'&&d.source===qc.id);
  s=save(s,modules,mrb.id,{fields:{处置数量:180,处置方式:'让步',原因:'TEST',限定客户:'华北食品配料有限公司',风险依据:'TEST',让步安全结论:'不涉及禁售安全问题'},lines:mrb.lines.map(l=>({...l,qty:180}))},maker);
  s=act(act(act(act(s,mrb.id,'submit',maker),mrb.id,'approve',quality),mrb.id,'approve',finance),mrb.id,'execute',executor);
  s=act(s,mrb.id,'closeDisposition',quality,{requestId:'CLOSE-'+mrb.id,reason:'U32',qualityEvidence:'U32',financialEvidence:'U32',environmentEvidence:'U32'});
  const disposition=s.docs[mrb.id],set=s.docs[settlement.id];
  set.fields['处置方式']='让步';set.fields['限定客户']=disposition.fields['限定客户'];copyCustomerRestriction(disposition,set);
  Object.assign(set.lines[0],{qualityDisposition:disposition.id,qty:settlementQty,price:10,deductionIndicator:'含量',deductionStart:0,deductionQty:settlementQty,termsVersion:'TEST-QP-V1',deductionReason:'TEST'});
  return {s,set,finance,disposition};
}
test('U32 (WP-FIX GOV-01) 表头合同质价已扣、随后让步：同一指标只计未补偿净差',()=>{
  const {s,set}=completedConcession(100);
  Object.assign(set.fields,{合同扣减:100,让步扣减:100,让步扣减依据:'U32'});
  assert.equal(settlementPricing(s,set).net,90000,'合同扣100、让步100 指同一不合格，只扣一次');
  set.fields['合同扣减']=60;assert.equal(settlementPricing(s,set).net,90000,'未补偿净差为100');
});
// WP-FIX F6：PUR-13 已修复，以下两项去掉 todo（断言不变）。
test('U32 (WP-FIX PUR-13) 行级质价扣款100后再批准让步100：同一指标同一数量只扣一次',()=>{
  const {s,set}=completedConcession(100);
  set.lines[0].adjust=100;Object.assign(set.fields,{合同扣减:0,让步扣减:100,让步扣减依据:'U32'});
  assert.equal(settlementPricing(s,set).net,90000,'行级扣款与让步叠加扣了两次');
});
test('U32 (WP-FIX PUR-13) 结算版本替换先冲旧额，不再双扣',()=>{
  const {s:base,set,finance}=completedConcession(100);
  Object.assign(set.fields,{合同扣减:100,让步扣减:0});
  let s=act(act(act(base,set.id,'submit',maker),set.id,'approve',finance),set.id,'execute',executor);
  assert.equal(s.docs[set.id].settlement,90000);
  s=act(s,set.id,'reviseSettlement',maker,{requestId:'U32-REV',reason:'让步批准后替换结算版本'});
  const reversal=s.payables.filter(p=>p.source===set.id).reduce((n,p)=>n+p.open,0);
  assert.equal(reversal,0,'旧结算额须先冲回');
});

test('U35 (WP-FIX GOV-01) 易制毒二／三类缺购前备案拦截采购；仅配购后三日的规则不得用于易制毒',()=>{
  const prId='PR-202609-0001',base=seed(modules),src=base.docs[prId];
  const prepare=checks=>prepareExistingMaterialCompliance(seed(modules),{item:src.lines[0].item,activity:'采购',date:src.date,use:src.fields['用途'],market:src.fields['适用市场'],code:'TEST-YZD23',checks});
  assert.throws(()=>prepare([{id:'C2',stage:'购后',name:'购后三日备案',evidence:'TEST',days:3,pass:false}]),/受控类别须至少有一项购前许可或备案检查/);
  assert.throws(()=>prepare([{id:'C1',stage:'购前',name:'购前备案',evidence:'TEST',pass:false}]),/合规检查尚有未通过项/);
  const ok=prepare([{id:'C1',stage:'购前',name:'购前备案',evidence:'TEST',pass:true}]);
  const missing=selectFixtureCompliance(ok.s,prId,{documents:[],use:src.fields['用途'],market:src.fields['适用市场']});
  assert.throws(()=>act(missing,prId,'submit',maker),/购前合规凭证缺失|合规/);
});
test('U35 (WP-FIX GOV-01) 剧毒／易制爆购后三日备案按收货生成任务并单独计时',()=>{
  let {s,rcv}=controlledReceipt('U35-POST');
  s=act(approveAll(act(s,rcv,'submit',maker),rcv),rcv,'execute',executor);
  const tasks=complianceFilingTasks(s).filter(t=>t.receipt===rcv);
  assert.equal(tasks.length,1);assert.equal(tasks[0].days,3);assert.equal(tasks[0].due,'2026-09-28');assert.equal(tasks[0].qty,20);
});
test('U35 (WP-FIX PUR-15) 剧毒／易制爆购后备案时限按已发布政策的类别和方向生成，不由用户逐行填写',()=>{
  // 用户把购后备案误填为 30 天；任务时限应来自已发布合规政策（剧毒／易制爆购销后三日），而不是这一行的填写值。
  let {s,rcv}=controlledReceipt('U35-DAYS',{checks:controlledChecks(30)});
  s=act(approveAll(act(s,rcv,'submit',maker),rcv),rcv,'execute',executor);
  const task=complianceFilingTasks(s).find(t=>t.receipt===rcv);
  assert.equal(task.days,3,'购后备案时限取了用户填写值');assert.equal(task.due,'2026-09-28');
});
