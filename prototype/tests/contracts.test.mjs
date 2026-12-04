import {withSimVoucherAccounts} from './helpers/voucher-accounts-fixture.mjs';
import {prepareExistingMaterialCompliance,selectFixtureCompliance} from './helpers/compliance-fixture.mjs';
import {previewDocumentCompliance} from '../src/domain/compliance-configuration.mjs';
const legacyAccountingFixture=state=>{
 const s=structuredClone(state);
 // This old amount fixture reused one credit code for four parties. Repair only its test identity prerequisite.
 const identities=[['东海原料供应有限公司','供应商','91610000MA00123455'],['江南生物材料有限公司','供应商','91610000MA00123456'],['华北食品配料有限公司','客户','91610000MA00123457'],['华东生物科技有限公司','客户','91610000MA00123458']];
 for(const [name,role,credit] of identities){const rows=s.published.filter(p=>p.code==='BP'&&p.fields['主体名称']===name&&p.fields['角色标签']===role);assert.equal(rows.length,1);assert.equal(rows[0].fields['信用代码'],'91610000MA00123456');rows[0].fields['信用代码']=credit;const source=s.docs[rows[0].source];assert.equal(source.fields['信用代码'],'91610000MA00123456');source.fields['信用代码']=credit;}
 // WP-FIX CLOSE-ui-p2-2（因规则变更更新夹具）：旧存档没有凭证科目配置，按页面发布 SIM 凭证科目配置后续办。
 return withSimVoucherAccounts(s);
};
const migrateState=(input,...args)=>accountingBasemigrateState(legacyAccountingFixture(input),...args);
import {migrateState as accountingBasemigrateState} from '../src/state/migration.mjs';
import {withInspectionEvidence} from './helpers/inspection-fixture.mjs';
import {withReceiptEvidence} from './helpers/receipt-fixture.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {seed,users,save,command,create,createContractOrder,lineDefaults} from '../src/erp-store.mjs';
import {contractAction,contractBalances,contractStatus,contractOrderPatch,contractEvidence} from '../src/domain/contracts.mjs';
import {demoSeed} from '../src/demo-state.mjs';
import {salesAction,salesAdjustmentAction} from '../src/domain/sales.mjs';
import {withShipmentGateRelease,withShipmentWeighingReview} from './helpers/shipment-weighing-fixture.mjs';
import {previewPartnerTradeScope} from '../src/domain/partner-trade-scope.mjs';
import {withCommercialConfigurationPreview} from './helpers/commercial-configuration-fixture.mjs';
const modules=JSON.parse(fs.readFileSync(new URL('../src/modules.json',import.meta.url))),[maker,reviewer,executor]=users,ctr='CTR-202609-0001';
const act=(s,id,action,values={})=>{
 if(action==='submit')s=withCommercialConfigurationPreview(s,modules,id,maker);
 const document=s.docs[id];
 const actor=action==='submit'?maker:action==='approve'?users.find(user=>user.id===document?.approvalPlan?.steps?.[document.approvalPlan.index])||reviewer:action==='reject'?reviewer:executor;
 if(action==='execute'&&document?.code==='PO'&&!document.orderDispatch){const quantities=Object.fromEntries(document.lines.map(line=>[line.id,Number(line.qty)]));let next=command(s,modules,id,'sendPO',executor,{});next=command(next,modules,id,'confirmPO',executor,{confirmedDate:document.fields['承诺交期'],quantities});return command(next,modules,id,action,actor,values);}
 return command(s,modules,id,action,actor,values);
};
const approve=(s,id)=>{s=withInspectionEvidence(withReceiptEvidence(s,modules,id),modules,id);if(['SRC','CTR','PO','SO'].includes(s.docs[id]?.code)&&s.docs[id].partnerTradeContractVersion===1)s=save(s,modules,id,{partnerTradePreview:previewPartnerTradeScope(s,s.docs[id])},maker);let next=act(s,id,'submit');while(next.docs[id].status==='待审核')next=act(next,id,'approve');return next;};
const run=(s,id)=>{let next=approve(s,id);next=withShipmentWeighingReview(next,modules,id,{prefix:'CONTRACT'});next=act(next,id,'execute');return withShipmentGateRelease(next,modules,id,{prefix:'CONTRACT'});};
const adjust=(s,payload)=>{s=salesAdjustmentAction(s,'request',{...payload,kind:'发票红冲'},maker);let row=s.salesAdjustmentRequests.find(item=>item.requestId===payload.requestId);s=salesAdjustmentAction(s,'approve',{id:row.id,version:row.version},reviewer);row=s.salesAdjustmentRequests.find(item=>item.id===row.id);return salesAdjustmentAction(s,'execute',{id:row.id,version:row.version},executor);};
function prepared({direction='采购',control='数量及金额',qty=17.5,price=23.47,limit=410.73,tax=13,unit='kg',currency='CNY',exchange=1}={}){
 const prerequisites=prepareExistingMaterialCompliance(seed(modules),{item:direction==='采购'?'葡萄糖':'生物多糖A',activity:direction,date:'2026-09-25',use:'食品配料',market:'国内'});let s=prerequisites.s;s=save(s,modules,ctr,{fields:{合同方向:direction,客商:direction==='采购'?'东海原料供应有限公司':'华北食品配料有限公司',额度控制:control,币种:currency,汇率:exchange,本方签署日期:'2026-09-24',对方签署日期:'2026-09-25',签署证据:'双方签署原件演练',生效日期:'2026-09-25'},lines:[{...s.docs[ctr].lines[0],item:direction==='采购'?'葡萄糖':'生物多糖A',unit,qty,price,limit,tax}]},maker);return run(s,ctr);
}
function strictPrepared(){let s=prepared(),template=s.docs[ctr],made=create(s,modules,'CTR',maker,'2026-09-25');s=made.s;s=save(s,modules,made.id,{fields:{...template.fields,合同编号:made.id,合同名称:'严格客商范围采购协议'},lines:structuredClone(template.lines)},maker);return {s:run(s,made.id),id:made.id};}
function order(s,qty,id=ctr,date='2026-09-26'){const made=createContractOrder(s,modules,id,date,{L1:qty},maker,undefined,{market:'国内'}),d=made.s.docs[made.id],certificate=Object.values(made.s.docs).find(x=>x.code==='CMP'&&x.status==='已完成'&&x.fields['物料']===d.lines[0].item&&x.licenseContentSnapshot?.evidence.some(row=>row.number==='TEST-FIXTURE-'+d.lines[0].item));if(!certificate)throw Error('缺少具名测试证照前置');return {...made,s:selectFixtureCompliance(made.s,made.id,{documents:[certificate.id],use:d.fields['用途'],market:'国内'})};}
function amendment(s,{qty=25,price=25,limit=625,effective='2026-10-01'}={}){
 const r=contractAction(s,'amend',{contract:ctr,date:'2026-09-27',effective,reason:'追加交付量并调整新订单价格'},maker);s=r.s;
 s=save(s,modules,r.id,{fields:{本方签署日期:'2026-09-27',对方签署日期:'2026-09-27',签署证据:'补充协议签署件'},lines:[{...s.docs[r.id].lines[0],qty,price,limit}]},maker);return {s:run(s,r.id),id:r.id};
}
test('CTR: signed version is immutable, approved organization/lines cannot be silently changed',()=>{
 const s=prepared();assert.equal(s.contracts[0].version,1);assert.equal(contractStatus(s,s.contracts[0],'2026-09-24'),'待生效');assert.equal(contractStatus(s,s.contracts[0],'2027-10-01'),'已到期');
 assert.deepEqual(act(s,ctr,'execute'),s);const forged=structuredClone(s);forged.contracts[0].lines[0].price=1;assert.throws(()=>order(forged,1),/已签合同内容已改变/);
 let draft=seed(modules);draft=approve(draft,ctr);draft.docs[ctr].org='其他组织';assert.throws(()=>act(draft,ctr,'execute'),/授权组织|批准内容或签约组织/);
});
test('GAP02 CTR freezes partner product/use scope while leaving order market to the strict factory',()=>{
 const strict=strictPrepared(),s=strict.s,record=s.contracts.find(row=>row.id===strict.id);assert.equal(record.partnerTradeReferences.market,null);assert.equal(record.partnerTradeReferences.marketPending,true);assert.ok(record.partnerTradeReferences.rows.every(row=>row.material.id&&row.use&&row.marketPending));assert.match(record.signedContent,/partnerTradeReferences/);
 assert.throws(()=>createContractOrder(s,modules,strict.id,'2026-09-26',{L1:1},maker),/明确本次订单适用市场/);
 const made=createContractOrder(s,modules,strict.id,'2026-09-26',{L1:1},maker,'GAP02-STRICT-ORDER',{market:'国内'}),d=made.s.docs[made.id];assert.equal(d.fields['适用市场'],'国内');assert.equal(d.partnerTradeContractVersion,1);assert.ok(d.partnerTradePreview?.rows.every(row=>row.material.id&&row.scopeRow));
 const replay=createContractOrder(made.s,modules,strict.id,'2026-09-26',{L1:1},maker,'GAP02-STRICT-ORDER',{market:'国内'});assert.equal(replay.id,made.id);assert.throws(()=>createContractOrder(made.s,modules,strict.id,'2026-09-26',{L1:1},maker,'GAP02-STRICT-ORDER',{market:'海外'}),/请求内容已变化/);
});
test('GAP02 PO handoff rechecks current partner scope before recording any dispatch',()=>{
 const draft=order(prepared(),2);let s=approve(draft.s,draft.id),d=s.docs[draft.id],source=d.partnerTradeReferences.source.source;s.published.find(row=>row.code==='BP'&&row.source===source).status='停用';const before=structuredClone(s);assert.throws(()=>command(s,modules,d.id,'sendPO',executor,{}),/停用|批准发布/);assert.deepEqual(s,before);assert.equal(s.docs[d.id].orderDispatch,undefined);
});
test('CTR: unapproved, unsigned and inappropriate date/direction contracts cannot supply an order',()=>{
 const s=prepared();assert.throws(()=>contractOrderPatch(s,ctr,'SO','2026-09-26',{L1:1}),/方向/);assert.throws(()=>order(s,1,ctr,'2026-09-24'),/有效合同/);
 let d=approve(seed(modules),ctr);d=save(d,modules,ctr,{fields:{签署证据:''}},executor);assert.throws(()=>act(d,ctr,'execute'),/签署证据/);assert.throws(()=>order(d,1),/已签署/);
});
test('CTR: draft does not reserve, pending occupies, rejected releases and duplicate submission cannot double reserve',()=>{
 let s=prepared(),a=order(s,8.25);s=a.s;assert.equal(contractBalances(s,ctr)[0].remainingQty,17.5);
 s=act(s,a.id,'submit');assert.equal(s.docs[a.id].approvalPlan.commercialRule,s.docs[a.id].pricePolicyReference.approvalRoute.id);assert.ok(s.docs[a.id].approvalPlan.steps.includes('u4'));let b=contractBalances(s,ctr)[0];assert.equal(b.pendingQty,8.25);assert.equal(b.pendingAmount,19363);assert.equal(b.remainingQty,9.25);
 assert.throws(()=>act(s,a.id,'submit'),/只有经办人/);const second=order(s,9.250001);assert.throws(()=>act(second.s,second.id,'submit'),/累计数量/);
 s=act(s,a.id,'reject',{reason:'交期需重排'});assert.equal(contractBalances(s,ctr)[0].remainingQty,17.5);
 s=approve(s,a.id);b=contractBalances(s,ctr)[0];assert.equal(b.orderedQty,8.25);assert.equal(b.pendingQty,0);assert.equal(b.fulfilledQty,0);
});
test('PO: supplier qualification must be current for the organization, date and every ordered material',()=>{
 const orderDraft=order(prepared(),2);let s=orderDraft.s;const supplier=s.docs[orderDraft.id].fields['供应商'];
 const qualification=s.published.find(row=>row.code==='SUP'&&row.fields['供应商']===supplier);assert.ok(qualification);
 let missing=structuredClone(s);missing.published=missing.published.filter(row=>row.source!==qualification.source);
 assert.throws(()=>act(missing,orderDraft.id,'submit'),/尚未完成当前组织的准入评审/);
 let expired=structuredClone(s),expiredQualification=expired.published.find(row=>row.source===qualification.source);expiredQualification.fields['证照有效期']='2026-09-25';
 assert.throws(()=>act(expired,orderDraft.id,'submit'),/证照在采购订单日期已失效/);
 for(const invalidDate of ['2026-09-31','2027-02-29']){let invalid=structuredClone(s),invalidQualification=invalid.published.find(row=>row.source===qualification.source);invalidQualification.fields['证照有效期']=invalidDate;assert.throws(()=>act(invalid,orderDraft.id,'submit'),/证照在采购订单日期已失效/);}
 let outOfScope=structuredClone(s),scopeQualification=outOfScope.published.find(row=>row.source===qualification.source);scopeQualification.lines=scopeQualification.lines.filter(line=>line.scope!=='葡萄糖');
 assert.throws(()=>act(outOfScope,orderDraft.id,'submit'),/获准供应 葡萄糖/);
});
test('PO: approved order requires send and matching supplier confirmation; mismatch creates a new revision',()=>{
 const orderDraft=order(prepared(),8);let s=approve(orderDraft.s,orderDraft.id);
 assert.throws(()=>command(s,modules,orderDraft.id,'execute',executor,{quantities:{L1:8}}),/先发送批准版本并登记供方一致确认/);
 s=command(s,modules,orderDraft.id,'sendPO',executor,{});assert.equal(s.docs[orderDraft.id].orderDispatch.status,'待供方确认');
 s=command(s,modules,orderDraft.id,'confirmPO',executor,{confirmedDate:'2026-10-02',quantities:{L1:7},reason:'供方仅能确认7kg，且交期顺延'});
 const old=s.docs[orderDraft.id],revision=s.docs[old.orderDispatch.revisionId];assert.equal(old.status,'已取消');assert.equal(old.orderDispatch.confirmation.result,'存在差异');assert.equal(revision.revisionOf,old.id);assert.equal(revision.status,'草稿');assert.equal(revision.lines[0].qty,7);assert.equal(revision.fields['承诺交期'],'2026-10-02');
 s=selectFixtureCompliance(s,revision.id,{documents:s.docs[orderDraft.id].lines[0].complianceDocuments,use:s.docs[orderDraft.id].fields['用途'],market:s.docs[orderDraft.id].fields['适用市场']});s=withCommercialConfigurationPreview(s,modules,revision.id,maker);s=command(s,modules,revision.id,'submit',maker);while(s.docs[revision.id].status==='待审核')s=command(s,modules,revision.id,'approve',users.find(user=>user.id===s.docs[revision.id].approvalPlan.steps[s.docs[revision.id].approvalPlan.index]));s=command(s,modules,revision.id,'sendPO',executor,{});s=command(s,modules,revision.id,'confirmPO',executor,{confirmedDate:'2026-10-02',quantities:{L1:7}});s=command(s,modules,revision.id,'execute',executor,{quantities:{L1:7}});
 assert.ok(Object.values(s.docs).some(document=>document.code==='RCV'&&document.source===revision.id));
});
test('SET: quality release precedes finance approval and payable creation',()=>{
 const orderDraft=order(prepared(),8);let s=approve(orderDraft.s,orderDraft.id);s=act(s,orderDraft.id,'execute',{quantities:{L1:8}});
 const receipt=Object.values(s.docs).find(row=>row.code==='RCV'&&row.source===orderDraft.id);s=run(s,receipt.id);
 const settlement=Object.values(s.docs).find(row=>row.code==='SET'&&row.source===receipt.id);
 assert.throws(()=>act(s,settlement.id,'submit'),/尚未完成独立质量放行/);
 const inspection=Object.values(s.docs).find(row=>row.code==='QC'&&row.source===receipt.id);s=run(s,inspection.id);s=run(s,Object.values(s.docs).find(row=>row.code==='REL'&&row.source===inspection.id).id);
 s=run(s,settlement.id);
 assert.equal(s.docs[settlement.id].approvalPlan.steps.length,1);assert.equal(users.find(user=>user.id===s.docs[settlement.id].approvalPlan.steps[0]).role,'记账员');
 assert.ok(Object.values(s.docs).some(row=>row.code==='AP'&&row.source===settlement.id));
});
test('CTR: amount-only and quantity-only ceilings follow their selected methods and repeated source lines aggregate',()=>{
 let s=prepared({control:'金额',qty:1,limit:100}),o=order(s,4.25);s=approve(o.s,o.id);assert.equal(contractBalances(s,ctr)[0].orderedAmount,9975);
 let q=order(s,0.02);assert.throws(()=>act(q.s,q.id,'submit'),/累计金额/);assert.ok(contractOrderPatch(s,ctr,'PO','2026-09-26').lines[0].qty>0);
 s=prepared({control:'数量',limit:1});o=order(s,17.5);s=approve(o.s,o.id);assert.equal(contractBalances(s,ctr)[0].orderedAmount,41073);
 s=prepared();o=order(s,9);o.s.docs[o.id].lines.push({...o.s.docs[o.id].lines[0],id:'L2'});o.s=save(o.s,modules,o.id,{compliancePreview:previewDocumentCompliance(o.s,o.s.docs[o.id])},maker);assert.throws(()=>act(o.s,o.id,'submit'),/累计数量/);
});
test('CTR: signed source fixes party, currency, terms, item, price, tax and approval snapshots',()=>{
 const s=prepared();for(const [mutate,expectedError] of [[d=>d.fields.供应商='其他供方',/客商没有找到唯一有效对象（没有找到唯一有效的客商身份）/],[d=>d.fields.汇率=2,/订单币种与汇率须承接合同版本/],[d=>d.fields.付款条件='即付',/订单付款、质价和用途条款须承接合同版本/],[d=>d.fields.质价条款='免检',/订单付款、质价和用途条款须承接合同版本/],[d=>d.lines[0].item='玉米淀粉',/物料身份或发布版本与原批准档案不一致/],[d=>d.lines[0].price=23.46,/订单价格或税率与引用合同版本不一致/],[d=>d.lines[0].tax=0,/订单价格或税率与引用合同版本不一致/]]){const o=order(s,1);mutate(o.s.docs[o.id]);assert.throws(()=>act(o.s,o.id,'submit'),expectedError);}
 let o=order(s,1),a=approve(o.s,o.id);a.docs[o.id].fields.用途='工业用途';assert.throws(()=>act(a,o.id,'execute'),/条款/);
});
test('CTR: procurement partial actual receipts and tax-bearing settlement preserve distinct facts',()=>{
 let o=order(prepared(),8.25),s=approve(o.s,o.id);s=act(s,o.id,'execute',{quantities:{L1:3.1}});
 const receipt=Object.values(s.docs).find(d=>d.code==='RCV'&&d.source===o.id);assert.equal(contractBalances(s,ctr)[0].fulfilledQty,0);s=run(s,receipt.id);
 let b=contractBalances(s,ctr)[0];assert.equal(b.fulfilledQty,3.1);assert.equal(b.fulfilledAmount,7276);assert.equal(b.orderedQty,8.25);
 const settlement=Object.values(s.docs).find(d=>d.code==='SET'&&d.source===receipt.id);assert.throws(()=>act(s,settlement.id,'submit'),/尚未完成独立质量放行/);const qc=Object.values(s.docs).find(d=>d.code==='QC'&&d.source===receipt.id);s=run(s,qc.id);s=run(s,Object.values(s.docs).find(d=>d.code==='REL'&&d.source===qc.id).id);s=run(s,settlement.id);const invoice=Object.values(s.docs).find(d=>d.code==='AP'&&d.source===settlement.id);
 assert.equal(invoice.lines[0].tax,13);assert.equal(invoice.fields.发票金额,82.22);s=save(s,modules,invoice.id,{fields:{发票号:'TEST-CTR-PI-8222',到期日:'2026-10-25'}},maker);s=run(s,invoice.id);assert.equal(s.invoices[0].total,8222);assert.equal(contractBalances(s,ctr)[0].fulfilledQty,3.1);
 s=act(s,o.id,'execute',{quantities:{L1:5.15}});const last=Object.values(s.docs).filter(d=>d.code==='RCV'&&d.source===o.id).at(-1);s=run(s,last.id);b=contractBalances(s,ctr)[0];assert.equal(b.fulfilledQty,8.25);assert.equal(b.fulfilledAmount,19363);
});
test('CTR: sale follows the sales contract and actual shipment, invoice or delivery draft does not complete the order',()=>{
 let o=order(prepared({direction:'销售'}),8.25),s=approve(o.s,o.id);s=act(s,o.id,'execute',{quantities:{L1:3.1}});const shipment=Object.values(s.docs).find(d=>d.code==='SHIP'&&d.source===o.id);assert.equal(contractBalances(s,ctr)[0].fulfilledQty,0);s=selectFixtureCompliance(s,shipment.id,{});s=run(s,shipment.id);assert.equal(contractBalances(s,ctr)[0].fulfilledQty,3.1);assert.equal(s.docs[o.id].fields.客户,'华北食品配料有限公司');
});
test('CTR: amendment preserves old prices while new orders consume the new shared ceiling',()=>{
 let o=order(prepared(),8.25),s=approve(o.s,o.id),v=amendment(s);s=v.s;assert.equal(contractStatus(s,s.contracts[1],'2026-09-30'),'待生效');assert.equal(contractStatus(s,s.contracts[0],'2026-10-01'),'历史版本');
 assert.equal(s.contracts[1].impact[0].order,o.id);const n=order(s,12,v.id,'2026-10-01');s=approve(n.s,n.id);
 assert.equal(s.docs[n.id].lines[0].price,25);assert.equal(s.docs[o.id].lines[0].price,23.47);assert.equal(contractBalances(s,v.id)[0].remainingQty,4.75);assert.equal(contractBalances(s,v.id)[0].remainingAmount,13137);
 s=act(s,o.id,'execute',{quantities:{L1:1}});assert.equal(s.docs[o.id].contractRef.version,1);assert.throws(()=>order(s,1,ctr,'2026-10-01'),/有效合同/);
 assert.throws(()=>amendment(approve(order(prepared(),8.25).s,'PO-202609-0002'),{qty:8,limit:1000}),/低于/);
});
test('CTR: signed packaging conversion survives later unit configuration without changing price per kg',()=>{
 let s=prepared({unit:'袋',qty:2,price:586.75,limit:1173.5});const unit=s.configuration.find(r=>r.type==='unit'&&r.key==='葡萄糖:袋');unit.content.factor=20;
 let o=order(s,0.33);s=approve(o.s,o.id);assert.equal(s.docs[o.id].lines[0].unitFactor,25);assert.equal(contractBalances(s,ctr)[0].orderedQty,8.25);
 o=order(prepared({unit:'袋',qty:2,price:586.75,limit:1173.5}),1);Object.assign(o.s.docs[o.id].lines[0],{unit:'kg',qty:8.25,price:23.47,packageSpec:'20kg/袋'});assert.throws(()=>approve(o.s,o.id),/订单包装规格必须承接签署合同行/);
 o=order(prepared({unit:'袋',qty:2,price:586.75,limit:1173.5}),1);Object.assign(o.s.docs[o.id].lines[0],{unit:'kg',qty:8.25,price:23.47,packageSpec:''});s=approve(o.s,o.id);assert.equal(s.docs[o.id].lines[0].packageSpec,'25kg/袋');assert.equal(contractBalances(s,ctr)[0].orderedQty,8.25);
});
test('CTR: termination review, rejection, withdrawal and execution retain existing obligations but prevent new orders',()=>{
 let o=order(prepared(),3.1),s=approve(o.s,o.id);const request=s=>contractAction(s,'stop',{contract:ctr,date:'2026-09-29',reason:'双方协商停止新增订单'},maker).s;
 s=request(s);let id=s.contractStops.at(-1).id;assert.throws(()=>contractAction(s,'executeStop',{contract:ctr,request:id},executor),/尚未批准/);
 s=contractAction(s,'rejectStop',{contract:ctr,request:id,reason:'补充未结订单处理依据'},reviewer).s;s=request(s);id=s.contractStops.at(-1).id;
 s=contractAction(s,'approveStop',{contract:ctr,request:id},reviewer).s;s=contractAction(s,'withdrawStop',{contract:ctr,request:id,reason:'修订终止时间'},maker).s;s=request(s);id=s.contractStops.at(-1).id;
 s=contractAction(s,'approveStop',{contract:ctr,request:id},reviewer).s;const forged=structuredClone(s);forged.contractStops.at(-1).date='2026-10-01';assert.throws(()=>contractAction(forged,'executeStop',{contract:ctr,request:id},executor),/批准内容/);
 s=contractAction(s,'executeStop',{contract:ctr,request:id},executor).s;assert.deepEqual(s.contractStops.at(-1).openOrders,[o.id]);assert.equal(contractStatus(s,s.contracts[0]),'已终止');assert.throws(()=>order(s,1,ctr,'2026-09-30'),/有效合同/);
 const backdated=order(s,1);assert.throws(()=>act(backdated.s,backdated.id,'submit'),/已终止/);s=act(s,o.id,'execute');assert.equal(contractBalances(s,ctr)[0].orderedQty,3.1);
});
test('CTR: order creation and lifecycle actions enforce current organization/module/operation permissions',()=>{
 const s=prepared();assert.throws(()=>createContractOrder(s,modules,ctr,'2026-09-26',{L1:1},{...maker,scope:'其他工厂'}),/授权组织/);assert.throws(()=>createContractOrder(s,modules,ctr,'2026-09-26',{L1:1},{...maker,modules:['CTR']}),/功能授权/);
 assert.throws(()=>contractAction(s,'stop',{contract:ctr,date:'2026-09-29',reason:'终止'},{...maker,modules:['PO']}),/功能授权/);
});
test('CTR: delivery, invoice, revenue and cash evidence follows contract order identities, not shared customers',()=>{
 let s=demoSeed(modules),id=s.demoScenarios.contracts.sales,contract=s.contracts.find(r=>r.id===id),ship=s.demoScenarios.sales.shipment,ar=s.receivables.find(r=>r.ship===ship);
 s=salesAction(s,'invoice',{requestId:'CTR-INVOICE',number:'CTR-SALES-INVOICE',customer:ar.customer,date:'2026-09-26',lines:[{shipment:ship,sourceLine:'L1',receivable:ar.id,qty:12.5,taxRate:13}]},maker);
 s.receivables.push({id:'UNRELATED-AR',order:'UNRELATED-ORDER',customer:ar.customer,amount:55555,open:55555});s.cashMatches.push({id:'UNRELATED-CASH',receivable:'UNRELATED-AR',amount:1000});s.allocations.push({id:'UNRELATED-ALLOC',order:'UNRELATED-ORDER',amount:1000});
 const e=contractEvidence(s,contract.key);assert.equal(e.physical.reduce((n,r)=>n+r.qty,0),56);assert.equal(e.deliveries.reduce((n,r)=>n+r.qty,0),50);assert.equal(e.invoices.length,1);assert.equal(e.invoices[0].net,25000);assert.equal(e.invoices[0].tax,3250);assert.equal(e.receivables.length,2);assert.equal(e.receivables.find(r=>r.id===ar.id)?.open,53250);assert.equal(e.receivables.find(r=>r.id!==ar.id)?.open,12000);assert.equal(e.cashMatches.reduce((n,r)=>n+r.effectiveAmount,0),30000);assert.equal(e.allocations.length,1);
 const purchase=contractEvidence(s,s.demoScenarios.contracts.purchase);assert.equal(purchase.physical.reduce((n,r)=>n+r.qty,0),600);assert.equal(purchase.invoices.length,1);assert.equal(purchase.invoices[0].net,800000,'演示发票按已结算价精确匹配，不借未配置容差扩大金额');assert.equal(purchase.receivables.length,0);assert.equal(purchase.cashMatches.length,0);
});
function fulfilmentDraft(direction='采购'){
 const o=order(prepared({direction,qty:13.75,price:31.27,limit:500,tax:9}),8.6);let s=approve(o.s,o.id);s=act(s,o.id,'execute');
 const d=Object.values(s.docs).find(d=>d.source===o.id&&d.code===(direction==='采购'?'RCV':'SHIP'));if(d.code==='SHIP')s=selectFixtureCompliance(s,d.id,{});return {s,id:d.id,order:o.id};
}
test('C10/C15: same-source multi-line receipt/shipment totals are checked before effects, including valid split boundaries',()=>{
 for(const direction of ['采购','销售']){const f=fulfilmentDraft(direction),row=f.s.docs[f.id].lines[0];
  const patch=qty=>({fields:{毛重:qty*2+25,皮重:25},lines:[{...row,id:'PART-A',sourceLine:'L1',qty,weight:qty,batch:direction==='采购'?'CTR-SPLIT-A':row.batch},{...row,id:'PART-B',sourceLine:'L1',qty,weight:qty,batch:direction==='采购'?'CTR-SPLIT-B':row.batch}]});
  let s=save(f.s,modules,f.id,patch(5),maker);if(direction==='销售')s=selectFixtureCompliance(s,f.id,{});const before=JSON.stringify(s);assert.throws(()=>act(s,f.id,'submit'),/累计.*基本数量/);assert.equal(JSON.stringify(s),before);
  s=save(f.s,modules,f.id,patch(4.3),maker);if(direction==='销售')s=selectFixtureCompliance(s,f.id,{});s=run(s,f.id);assert.equal(contractBalances(s,ctr)[0].fulfilledQty,8.6);assert.equal(contractBalances(s,ctr)[0].toFulfillQty,0);
 }
});
test('C11: base-unit shipping ceiling and fixed item/price survive alternate units, altered drafts and post-approval tampering',()=>{
 const f=fulfilmentDraft('销售'),row=f.s.docs[f.id].lines[0];
 for(const [update,expectedError] of [[{unit:'t',qty:0.02,price:31270,weight:20},/累计发货超过订单基本数量/],[{price:17.33},/发货单价必须按基本单位承接订单价格/],[{item:'葡萄糖',batch:'RM20260901'},/第1行：发货须保留销售来源行/]]){const s=save(f.s,modules,f.id,{lines:[{...row,...update}]},maker);assert.throws(()=>act(s,f.id,'submit'),expectedError);}
 let s=save(f.s,modules,f.id,{lines:[{...row,unit:'t',qty:0.00325,price:31270,weight:3.25}]},maker);s=run(s,f.id);assert.equal(contractBalances(s,ctr)[0].fulfilledQty,3.25);assert.equal(s.docs[f.id].shippedAmount,10163);
 s=approve(f.s,f.id);Object.assign(s.docs[f.id].lines[0],{unit:'t',unitFactor:1000,qty:0.02,weight:20});const before=JSON.stringify(s);assert.throws(()=>act(s,f.id,'execute'),/送审基本数量|批准物料/);assert.equal(JSON.stringify(s),before);
});
test('C12/C14: source date, party, currency, exchange and tax apply to both receipts and shipments',()=>{
 for(const direction of ['采购','销售']){const f=fulfilmentDraft(direction),row=f.s.docs[f.id].lines[0];
  assert.equal(f.s.docs[f.id].date,'2026-09-26');
  // WP-FIX F9 GOV-07: each change names the guard it trips; an earlier date fails the supplier re-check on receipts and the dated material identity on shipments.
  for(const [patch,expectedError] of [[{fields:{业务日期:'2026-09-24'}},direction==='采购'?/资格复核未通过/:/物料须唯一引用本组织有效身份/],[{fields:{[direction==='采购'?'供应商':'客户']:'其他客商'}},/客商没有找到唯一有效对象/],[{fields:{币种:'USD',汇率:7.13}},/收发单币种与汇率必须承接来源订单/],[{lines:[{...row,tax:0}]},/收发税率必须承接来源订单/]]){const s=save(f.s,modules,f.id,patch,maker),before=JSON.stringify(s);assert.throws(()=>act(s,f.id,'submit'),expectedError);assert.equal(JSON.stringify(s),before);}
  let s=approve(f.s,f.id);s.docs[f.id].date='2026-09-27';assert.throws(()=>act(s,f.id,'execute'),/批准业务日期/);
 }
});
test('C21: signed item specification cannot silently change on order approval or physical fulfilment',()=>{
 let o=order(prepared(),3.25);o.s.docs[o.id].lines[0].spec='工业级，非食品用途';assert.throws(()=>act(o.s,o.id,'submit'),/规格必须承接/);
 o=order(prepared(),3.25);let s=approve(o.s,o.id);s.docs[o.id].lines[0].spec='工业级';assert.throws(()=>act(s,o.id,'execute'),/批准条款已改变/);
 for(const direction of ['采购','销售']){const f=fulfilmentDraft(direction);f.s.docs[f.id].lines[0].spec='工业级';assert.throws(()=>act(f.s,f.id,'submit'),/规格必须承接/);}
});
test('R24: USD actual shipment, partial deliveries, automatic revenue, invoice and contract evidence share line rounding',()=>{
 let o=order(prepared({direction:'销售',qty:13.75,price:31.27,limit:500,tax:9,currency:'USD',exchange:7.13}),3.25),s=act(approve(o.s,o.id),o.id,'execute');
 const ship=Object.values(s.docs).find(d=>d.source===o.id&&d.code==='SHIP');s=selectFixtureCompliance(s,ship.id,{});s=run(s,ship.id);
 // 3.25 * 31.27 * 7.13 = 724.604075 CNY => 72460 cents; contract currency rounds separately to 10163 cents.
 assert.equal(s.docs[ship.id].shippedAmount,72460);assert.equal(s.docs[ship.id].lines[0].shippedValue,72460);assert.equal(contractBalances(s,ctr)[0].fulfilledAmount,10163);
 for(const [i,qty] of [1.07,2.18].entries())s=salesAction(s,'delivery',{requestId:'USD-D'+i,shipment:ship.id,date:'2026-09-27',evidence:'分次签收',org:s.organization,lines:[{sourceLine:'L1',qty}]},maker);
 assert.deepEqual(s.deliveries.map(d=>d.net),[23856,48604]);
 const ar=Object.values(s.docs).find(d=>d.code==='AR'&&d.source===ship.id);s=save(s,modules,ar.id,{fields:{业务日期:'2026-09-27'}},maker);s=run(s,ar.id);assert.equal(s.receivables[0].netAmount,72460);
 s=salesAction(s,'invoice',{requestId:'USD-I',number:'USD-INV',customer:s.docs[o.id].fields.客户,date:'2026-09-28',lines:[{shipment:ship.id,sourceLine:'L1',receivable:s.receivables[0].id,qty:3.25,taxRate:9}]},maker);
 assert.equal(s.salesInvoices[0].net,72460);assert.equal(s.salesInvoices[0].tax,6521);assert.equal(s.receivables[0].open,78981);assert.equal(contractEvidence(s,ctr).physical[0].net,72460);
});
test('R24 neighbor: USD actual receipt, estimate, settlement and matched payable share the same base amount',()=>{
 let o=order(prepared({qty:13.75,price:31.27,limit:500,tax:9,currency:'USD',exchange:7.13}),3.25),s=act(approve(o.s,o.id),o.id,'execute');
 const rc=Object.values(s.docs).find(d=>d.source===o.id&&d.code==='RCV');s=run(s,rc.id);assert.equal(s.docs[rc.id].lines[0].receiptValue,72460);assert.equal(s.estimates[0].amount,72460);assert.equal(contractEvidence(s,ctr).physical[0].net,72460);
 const qc=Object.values(s.docs).find(d=>d.code==='QC'&&d.source===rc.id);s=run(s,qc.id);s=run(s,Object.values(s.docs).find(d=>d.code==='REL'&&d.source===qc.id).id);
 const set=Object.values(s.docs).find(d=>d.source===rc.id&&d.code==='SET');s=run(s,set.id);assert.equal(s.docs[set.id].settlement,72460);
 const ap=Object.values(s.docs).find(d=>d.source===set.id&&d.code==='AP');assert.equal(ap.fields.发票金额,789.81);s=save(s,modules,ap.id,{fields:{发票号:'TEST-CTR-USD-PI',到期日:'2026-10-25'}},maker);s=run(s,ap.id);assert.equal(s.invoices[0].total,78981);assert.equal(s.payables[0].open,78981);
});
test('R24 legacy: historical shipped total is retained when old documents have no saved base line amounts',()=>{
 let o=order(prepared({direction:'销售',qty:13.75,price:31.27,limit:500,tax:9,currency:'USD',exchange:7.13}),3.25),s=act(approve(o.s,o.id),o.id,'execute');
 const ship=Object.values(s.docs).find(d=>d.source===o.id&&d.code==='SHIP');s=selectFixtureCompliance(s,ship.id,{});s=run(s,ship.id);
 // Explicit old-format fixture retains its historical 72462-cent obligation and automatic AR.
 s.docs[ship.id].shippedAmount=72462;delete s.docs[ship.id].lines[0].shippedValue;
 const ar=Object.values(s.docs).find(d=>d.code==='AR'&&d.source===ship.id);ar.fields.收入金额=724.62;ar.fields.开票金额=724.62;ar.lines[0].amount=724.62;
 s=salesAction(s,'delivery',{requestId:'USD-OLD-D',shipment:ship.id,date:'2026-09-27',evidence:'历史原额承接',org:s.organization,lines:[{sourceLine:'L1',qty:3.25}]},maker);
 assert.equal(s.deliveries[0].net,72462);assert.equal(contractEvidence(s,ctr).physical[0].net,72462);
 s=save(s,modules,ar.id,{fields:{业务日期:'2026-09-27'}},maker);s=run(s,ar.id);assert.equal(s.receivables[0].netAmount,72462);
});
test('R24 neighbor: domestic currency cannot carry a non-unit exchange rate',()=>{
 assert.throws(()=>prepared({currency:'CNY',exchange:7.13}),/本位币.*汇率/);
 const s=seed(modules);s.docs['PO-202609-0001'].fields.汇率=7.13;assert.throws(()=>act(s,'PO-202609-0001','submit'),/本位币.*汇率/);
});
test('R29: old partial signed receipt keeps its actual amount and remaining delivery consumes all rounding residue',()=>{
 let s=migrateState(JSON.parse(fs.readFileSync(new URL('./fixtures/legacy-usd-partial-delivery.json',import.meta.url)))),ship='SHIP-202609-0002',ar='AR-202609-0002';
 const oldDelivery=structuredClone(s.deliveries[0]),oldLines=structuredClone(s.docs[ship].lines),oldApproval=structuredClone(s.docs[ship].snapshot);
 assert.equal(oldDelivery.net,38351);assert.equal(s.docs[ship].shippedAmount,92683);
 s=salesAction(s,'delivery',{requestId:'R29-CONTINUE',shipment:ship,date:'2026-09-27',evidence:'旧部分签收续办',org:s.organization,lines:[{sourceLine:'A',qty:1.88},{sourceLine:'B',qty:1.32}]},maker);
 assert.deepEqual(s.deliveries[0],oldDelivery);assert.deepEqual(s.docs[ship].lines,oldLines);assert.deepEqual(s.docs[ship].snapshot,oldApproval);
 assert.equal(s.deliveries[1].net,54332);assert.deepEqual(s.deliveries[1].lines.map(l=>l.net),[41917,12415]);assert.equal(s.deliveries[1].lines.reduce((n,l)=>n+l.roundingAdjustment,0),1);
 s=save(s,modules,ar,{fields:{业务日期:'2026-09-28'}},maker);s=run(s,ar);assert.equal(s.receivables[0].netAmount,92683);
});
test('R29 neighbor: invoice after old partial delivery and further delivery keeps the first invoice, exact final amount and full credit',()=>{
 let s=migrateState(JSON.parse(fs.readFileSync(new URL('./fixtures/legacy-usd-partial-delivery.json',import.meta.url)))),ship='SHIP-202609-0002',ar='AR-202609-0002';
 s=save(s,modules,ar,{fields:{业务日期:'2026-09-26',收入金额:383.51,开票金额:383.51}},maker);s=run(s,ar);let firstAr=s.receivables[0].id;
 s=salesAction(s,'invoice',{requestId:'R29-FIRST-I',number:'R29-FIRST-I',customer:'华北食品配料有限公司',date:'2026-09-26',lines:[{shipment:ship,sourceLine:'A',qty:1.37,taxRate:9,receivable:firstAr},{shipment:ship,sourceLine:'B',qty:0.83,taxRate:9,receivable:firstAr}]},maker);
 const oldInvoice=structuredClone(s.salesInvoices[0]);assert.equal(oldInvoice.net,38351);
 s=salesAction(s,'delivery',{requestId:'R29-FINAL-D',shipment:ship,date:'2026-09-27',evidence:'余量签收',org:s.organization,lines:[{sourceLine:'A',qty:1.88},{sourceLine:'B',qty:1.32}]},maker);
 // A second ordinary AR draft records only the remaining delivery's income.
 const next='AR-202609-0003';s.docs[next]={...structuredClone(s.docs[ar]),id:next,date:'2026-09-28',status:'草稿',approval:'未提交',execution:'未执行',version:1,events:[],fields:{...s.docs[ar].fields,交付证据:s.deliveries[1].id,收入金额:543.32,开票金额:543.32},lines:[{id:'L1',source:ship,amount:543.32,right:'无条件应收'}]};delete s.docs[next].snapshot;delete s.docs[next].approvalPlan;
 s=run(s,next);const secondAr=s.receivables.find(r=>r.source===next).id;
 s=salesAction(s,'invoice',{requestId:'R29-LAST-I',number:'R29-LAST-I',customer:'华北食品配料有限公司',date:'2026-09-28',lines:[{shipment:ship,sourceLine:'A',qty:1.88,taxRate:9,receivable:secondAr},{shipment:ship,sourceLine:'B',qty:1.32,taxRate:9,receivable:secondAr}]},maker);
 assert.deepEqual(s.salesInvoices[0],oldInvoice);assert.equal(s.salesInvoices[1].net,54332);assert.equal(s.salesInvoices.reduce((n,i)=>n+i.net,0),92683);
 for(const inv of s.salesInvoices)s=adjust(s,{requestId:'R29-RED-'+inv.id,invoice:inv.id,org:s.organization,date:'2026-09-29',reason:'批准全部商务红冲',lines:inv.lines.map(l=>({line:l.id,qty:l.qty}))});
 assert.equal(s.receivables.reduce((n,r)=>n+r.amount,0),0);assert.equal(s.receivables.reduce((n,r)=>n+r.open,0),0);
});
test('R32: old full delivery and recognized income remain the invoice basis, original three-cent discrepancy stays visible',()=>{
 let s=migrateState(JSON.parse(fs.readFileSync(new URL('./fixtures/legacy-usd-partial-invoice.json',import.meta.url)))),ship='SHIP-202609-0002',oldInvoice=structuredClone(s.salesInvoices[0]),oldDelivery=structuredClone(s.deliveries[0]);
 assert.equal(s.docs[ship].shippedAmount,92683);assert.equal(s.receivables[0].netAmount,92680);
 s=salesAction(s,'invoice',{requestId:'R32-REMAINING',number:'R32-REMAINING',customer:'华北食品配料有限公司',date:'2026-09-28',lines:[{shipment:ship,sourceLine:'A',qty:1.88,taxRate:9,receivable:s.receivables[0].id},{shipment:ship,sourceLine:'B',qty:1.32,taxRate:9,receivable:s.receivables[0].id}]},maker);
 assert.deepEqual(s.salesInvoices[0],oldInvoice);assert.deepEqual(s.deliveries[0],oldDelivery);assert.equal(s.receivables[0].netAmount,92680);assert.equal(s.salesInvoices[1].net,54329);assert.equal(s.salesInvoices.reduce((n,i)=>n+i.net,0),92680);
 const e=contractEvidence(s,s.contracts[0].key);assert.deepEqual(e.moneyDifferences.map(r=>r.difference),[2,1]);assert.equal(e.physical.reduce((n,r)=>n+r.net,0),92683);
});
test('R35: an already allocated three-cent historical amount permits legitimate zero-value partial deliveries and invoices',()=>{
 let s=migrateState(JSON.parse(fs.readFileSync(new URL('./fixtures/legacy-usd-zero-remainder.json',import.meta.url)))),ship=Object.values(s.docs).find(d=>d.code==='SHIP'&&d.status==='已完成'),line=ship.lines[0].id,oldDelivery=structuredClone(s.deliveries[0]);
 assert.equal(ship.shippedAmount,3);assert.equal(oldDelivery.net,3);assert.equal(oldDelivery.lines[0].qty,0.76449);
 for(const [index,qty] of [0.37475,0.35976].entries()){
  s=salesAction(s,'delivery',{requestId:'R35-PART-'+index,shipment:ship.id,date:'2026-09-28',evidence:'按实到数量签收',org:s.organization,lines:[{sourceLine:line,qty}]},maker);
  assert.equal(s.deliveries.at(-1).net,0);assert.deepEqual(s.deliveries[0],oldDelivery);
 }
 assert.equal(s.docs[ship.id].deliveryStatus,'已交付');assert.equal(s.deliveries.reduce((n,d)=>n+d.net,0),3);
 const ar=Object.values(s.docs).find(d=>d.code==='AR'&&d.source===ship.id);s=save(s,modules,ar.id,{fields:{业务日期:'2026-09-28'}},maker);s=run(s,ar.id);
 for(const [index,qty] of [0.76449,0.37475,0.35976].entries())s=salesAction(s,'invoice',{requestId:'R35-I-'+index,number:'R35-I-'+index,customer:ship.fields.客户,date:'2026-09-29',lines:[{shipment:ship.id,sourceLine:line,qty,taxRate:0,receivable:s.receivables[0].id}]},maker);
 assert.equal(s.salesInvoices.reduce((n,i)=>n+i.net,0),3);assert.equal(s.salesInvoices.reduce((n,i)=>n+i.lines[0].qty,0),1.499);assert.equal(s.receivables[0].netAmount,3);
});
test('R37: old first invoice exhausted the money, later partial quantities retain zero remainder and original invoice',()=>{
 let s=migrateState(JSON.parse(fs.readFileSync(new URL('./fixtures/legacy-usd-zero-invoice.json',import.meta.url)))),old=structuredClone(s.salesInvoices[0]),source=old.lines[0];
 for(const [index,qty] of [0.37475,0.35976].entries()){
  s=salesAction(s,'invoice',{requestId:'R37-'+index,number:'R37-'+index,customer:old.customer,date:'2026-09-29',lines:[{shipment:source.shipment,sourceLine:source.sourceLine,qty,taxRate:0,receivable:source.receivable}]},maker);
  assert.equal(s.salesInvoices.at(-1).net,0);assert.deepEqual(s.salesInvoices[0],old);
 }
 assert.equal(s.receivables[0].netAmount,3);assert.equal(s.receivables[0].invoicedNet,3);assert.deepEqual(s.salesInvoices.map(i=>i.net),[3,0,0]);
});

test('Attaching a contract preserves request line identities and selected partial quantities',async()=>{
 const {contractPatchForExistingOrder}=await import('../src/domain/contracts.mjs');
 const s=prepared({qty:100,price:23.47,limit:2347}),record=s.contracts[0];
 const draft={...structuredClone(s.docs['PO-202609-0001']),source:'PR-TEST',lines:[{...record.lines[0],id:'PO-L7',sourceLine:'PR-L3',qty:7.125,price:19}]};
 const snapshot=structuredClone(draft),patch=contractPatchForExistingOrder(s,draft,ctr,'2026-09-26');
 assert.equal(patch.lines.length,1);assert.equal(patch.lines[0].id,'PO-L7');assert.equal(patch.lines[0].sourceLine,'PR-L3');
 assert.equal(patch.lines[0].qty,7.125);assert.equal(patch.lines[0].price,23.47);assert.equal(patch.lines[0].contractLine,'L1');
 assert.deepEqual(draft,snapshot,'contract selection is atomic and does not mutate unsaved input');
 const oversized={...draft,lines:[{...draft.lines[0],qty:101}]};
 assert.throws(()=>contractPatchForExistingOrder(s,oversized,ctr,'2026-09-26'),/超过合同/);
 for(const changed of [{item:'不同物料'},{unit:'t'},{spec:'不同规格'},{packageSpec:'不同包装'}]){
   const mismatch={...draft,lines:[{...draft.lines[0],...changed}]};
   assert.throws(()=>contractPatchForExistingOrder(s,mismatch,ctr,'2026-09-26'),/无唯一/);
 }
});

test('Ambiguous matching contract lines require an explicit source selection without replacing demand',async()=>{
 const {contractPatchForExistingOrder}=await import('../src/domain/contracts.mjs');
 let s=seed(modules);const first={...s.docs[ctr].lines[0],qty:100,price:20,tax:13,limit:2000};
 s=save(s,modules,ctr,{fields:{合同方向:'采购',客商:'东海原料供应有限公司',额度控制:'数量及金额',币种:'CNY',汇率:1,生效日期:'2026-09-25',本方签署日期:'2026-09-24',对方签署日期:'2026-09-25',签署证据:'两个同规格合同行测试'},lines:[first,{...first,id:'L2',price:21,limit:2100}]},maker);s=run(s,ctr);
 const row={...s.contracts[0].lines[0],id:'PO-L8',sourceLine:'PR-L2',qty:5};
 const draft={...s.docs['PO-202609-0001'],source:'PR-TEST',lines:[row]};
 assert.throws(()=>contractPatchForExistingOrder(s,draft,ctr,'2026-09-26'),/明确选择合同来源行/);
 const selected={...draft,lines:[{...row,contractLine:'L2',contractSource:ctr}]};
 const patch=contractPatchForExistingOrder(s,selected,ctr,'2026-09-26');
 assert.equal(patch.lines[0].price,21);assert.equal(patch.lines[0].qty,5);assert.equal(patch.lines[0].sourceLine,'PR-L2');
 assert.equal(patch.lines[0].contractLine,'L2');
 assert.throws(()=>contractPatchForExistingOrder(s,{...selected,lines:[{...selected.lines[0],contractSource:'OLD-CTR'}]},ctr,'2026-09-26'),/明确选择合同来源行/);
});

test('CTR: page reload key ordering is not a contract amendment, but value changes remain blocked',()=>{
 let s=seed(modules);
 s=save(s,modules,ctr,{lines:s.docs[ctr].lines.map(l=>Object.fromEntries(Object.entries(l).reverse()))},maker);
 s=approve(s,ctr);
 // The UI reload combines lineDefaults before saved fields; this changes insertion order only.
 s.docs[ctr].lines=s.docs[ctr].lines.map((l,i)=>({...lineDefaults('contract',i),...l}));
 const approved=structuredClone(s);
 s=save(s,modules,ctr,{fields:{本方签署日期:'2026-09-25',对方签署日期:'2026-09-25',签署证据:'本地测试签署证据'},lines:s.docs[ctr].lines},executor);
 assert.equal(act(s,ctr,'execute').docs[ctr].status,'已完成');
 for(const modify of [d=>d.lines[0].price+=1,d=>d.fields.客商='其他签约方',d=>d.lines[0].extra='未批准条款']){
  const bad=structuredClone(approved);modify(bad.docs[ctr]);
  if(JSON.stringify(bad)===JSON.stringify(approved))continue;
  assert.throws(()=>act(bad,ctr,'execute'),/批准内容/);
 }
 const undated=save(approved,modules,ctr,{fields:{本方签署日期:''}},executor);
 assert.throws(()=>act(undated,ctr,'execute'),/请填写本方签署日期/);
 const unsigned=save(approved,modules,ctr,{fields:{本方签署日期:'2026-09-25',对方签署日期:'2026-09-25',签署证据:''}},executor);
 assert.throws(()=>act(unsigned,ctr,'execute'),/签署证据/);
});
