import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {demoSeed} from '../src/demo-state.mjs';
import {command,create,save,users} from '../src/erp-store.mjs';
import {prepareDemoComplianceConsumer} from '../src/demo-compliance.mjs';
import {previewPartnerTradeScope,publishedPartnerTradeScope,requirePartnerTradeScope,requireShipmentUseQualification,validatePartnerTradeScope} from '../src/domain/partner-trade-scope.mjs';
import {withMasterReview} from './helpers/master-review-fixture.mjs';
import {withCommercialConfigurationPreview} from './helpers/commercial-configuration-fixture.mjs';

const modules=JSON.parse(fs.readFileSync(new URL('../src/modules.json',import.meta.url)));
const clone=structuredClone;
function rewriteApprovedScope(state,source,change){const document=state.docs[source],published=state.published.find(row=>row.code==='BP'&&row.source===source);change(document.partnerTradeScope);document.snapshot.partnerTradeScope=clone(document.partnerTradeScope);document.masterReview.snapshot=clone(document.snapshot);published.partnerTradeScope=clone(document.partnerTradeScope);}
function strictOrder(state,code='SO',qty=1){
  const template=Object.values(state.docs).find(d=>d.code===code&&d.lines?.length),made=create(state,modules,code,users[0],'2026-09-30');let s=made.s,d=s.docs[made.id];
  s=save(s,modules,d.id,{fields:{...template.fields,业务日期:'2026-09-30',合同版本:''},lines:[{...template.lines[0],id:'L1',qty}]},users[0]);
  s=prepareDemoComplianceConsumer(s,modules,d.id);d=s.docs[d.id];s=save(s,modules,d.id,{partnerTradePreview:previewPartnerTradeScope(s,d)},users[0]);
  s=withCommercialConfigurationPreview(s,modules,d.id,users[0]);d=s.docs[d.id];
  s=command(s,modules,d.id,'submit',users[0]);while(s.docs[d.id].status==='待审核')s=command(s,modules,d.id,'approve',users.find(user=>user.id===s.docs[d.id].approvalPlan.steps[s.docs[d.id].approvalPlan.index]));return {s,id:d.id};
}

test('GAP02 actual BP draft, submit, independent row review, approval and publication retain the same scope',()=>{
  let s=demoSeed(modules);const material=s.published.find(row=>row.code==='MD'&&row.status==='有效'),template=Object.values(s.docs).find(d=>d.code==='BP');const made=create(s,modules,'BP',users[0],'2026-09-30'),attachment={id:'TEST-GAP02-LICENCE',version:1,org:s.organization,document:made.id,name:'TEST-GAP02-LICENCE.txt',size:3,data:'data:text/plain;base64,U0lN',scope:'客商产品用途范围'};s=save(made.s,modules,made.id,{fields:{...template.fields,业务日期:'2026-09-30',主体名称:'TEST范围客户有限公司',信用代码:'TEST-CREDIT-GAP02',角色标签:'客户',证照有效期:'2027-12-31',适用品种:'TEST明确物料用途范围'},lines:clone(template.lines),attachments:[attachment],partnerTradeScope:{contractVersion:1,version:1,previous:null,rows:[{id:'R-ACTUAL',material:{id:material.materialIdentity||material.source,source:material.source,version:material.materialVersion||material.version||1},use:material.fields['用途'],market:material.fields['目标市场'],effective:'2026-09-30',until:'2027-12-31',evidence:'TEST实际客商范围核对依据',attachment:{id:attachment.id,version:attachment.version}}]}},users[0]);
  s=command(s,modules,made.id,'submit',users[0]);s=withMasterReview(s,modules,made.id);assert.deepEqual(s.docs[made.id].masterReview.lines.map(row=>row.line),['business','trade:R-ACTUAL']);while(s.docs[made.id].status==='待审核')s=command(s,modules,made.id,'approve',users.find(user=>user.id===s.docs[made.id].approvalPlan.steps[s.docs[made.id].approvalPlan.index]));s=command(s,modules,made.id,'execute',users[2]);
  const d=s.docs[made.id],published=s.published.find(row=>row.source===made.id);assert.equal(d.status,'已完成');assert.deepEqual(published.partnerTradeScope,d.partnerTradeScope);assert.equal(validatePartnerTradeScope(s,d).rows[0].id,'R-ACTUAL');
});

test('GAP02 approved partner scope is structured, independently reviewed and frozen on PO/SO',()=>{
  let s=demoSeed(modules);for(const code of ['PO','SO']){const made=strictOrder(s,code);s=made.s;const d=s.docs[made.id];assert.equal(d.partnerTradeReferences.source.party.role,code==='SO'?'客户':'供应商');assert.equal(d.snapshot.partnerTradeReferences.source.source,d.partnerTradeReferences.source.source);assert.ok(d.partnerTradeReferences.rows.every(row=>row.material.id&&row.scopeRow));assert.deepEqual(requirePartnerTradeScope(s,d),d.partnerTradeReferences);}
  for(const bp of Object.values(s.docs).filter(d=>d.code==='BP'&&d.partnerTradeContractVersion===1))assert.equal(validatePartnerTradeScope(s,bp).rows.length,bp.partnerTradeScope.rows.length);
});

test('GAP02 product, use, market, attachment and source integrity cannot be bypassed by free text or an ambiguous version',()=>{
  const made=strictOrder(demoSeed(modules),'SO'),s=made.s,d=s.docs[made.id],before=clone(s);
  for(const [mutate,expectedError] of [[x=>x.fields['用途']='工业助剂',/交易客商、用途、信用身份或市场上下文已偏离批准版本/],[x=>x.fields['目标市场']='海外',/交易客商、用途、信用身份或市场上下文已偏离批准版本/],[x=>x.materialReferences[0].id='OTHER',/生物多糖A：没有唯一有效的客商产品用途范围/],[x=>x.materialReferences[0].version++,/生物多糖A：没有唯一有效的客商产品用途范围/]]){const bad=clone(s);mutate(bad.docs[d.id]);assert.throws(()=>requirePartnerTradeScope(bad,bad.docs[d.id]),expectedError);}
  const attachmentDrift=clone(s),scopeSource=d.partnerTradeReferences.source.source;attachmentDrift.docs[scopeSource].attachments[0].data='data:text/plain;base64,QkFE';assert.throws(()=>requirePartnerTradeScope(attachmentDrift,attachmentDrift.docs[d.id]),/附件|来源/);
  const missingAttachment=clone(s);rewriteApprovedScope(missingAttachment,scopeSource,scope=>scope.rows[0].attachment=null);assert.throws(()=>publishedPartnerTradeScope(missingAttachment,scopeSource),/附件/);
  const wrongAttachmentVersion=clone(s);rewriteApprovedScope(wrongAttachmentVersion,scopeSource,scope=>scope.rows[0].attachment.version=2);assert.throws(()=>publishedPartnerTradeScope(wrongAttachmentVersion,scopeSource),/附件|版本/);
  const downgraded=clone(s);delete downgraded.docs[d.id].partnerTradeContractVersion;assert.throws(()=>requirePartnerTradeScope(downgraded,downgraded.docs[d.id]),/不可移除|降级/);
  const source=d.partnerTradeReferences.source.source,tampered=clone(s);tampered.docs[source].partnerTradeScope.rows[0].use='工业助剂';assert.throws(()=>requirePartnerTradeScope(tampered,tampered.docs[d.id]),/变化|不一致/);
  const newer=clone(s),old=newer.docs[source],copy={...clone(old),id:source+'-V2',version:old.version+1,partnerTradeScope:{...clone(old.partnerTradeScope),version:2},snapshot:null};copy.snapshot={...clone(old.snapshot),version:copy.version,partnerTradeScope:clone(copy.partnerTradeScope)};copy.masterReview={...clone(old.masterReview),snapshot:clone(copy.snapshot)};newer.docs[copy.id]=copy;newer.published.push({...clone(newer.published.find(p=>p.source===source)),source:copy.id,version:copy.version,partnerTradeScope:clone(copy.partnerTradeScope)});assert.deepEqual(requirePartnerTradeScope(newer,newer.docs[d.id]),d.partnerTradeReferences);
  const ambiguous=clone(s),published=ambiguous.published.find(row=>row.code==='BP'&&row.source===source);ambiguous.published.push(clone(published));assert.throws(()=>previewPartnerTradeScope(ambiguous,ambiguous.docs[d.id]),/歧义/);
  assert.equal(d.partnerTradeReferences.party.credit,s.docs[source].fields['信用代码']);assert.equal(d.partnerTradeReferences.party.source,source);
  assert.deepEqual(s,before);
});

test('GAP02 current expiry, stop and unauthorized retry reject without changing the approved transaction',()=>{
  const made=strictOrder(demoSeed(modules),'SO'),s=made.s,d=s.docs[made.id],before=clone(s);
  const expired=clone(s);expired.accessDate='2035-01-01';assert.throws(()=>requirePartnerTradeScope(expired,expired.docs[d.id]),/有效|范围|到期|过期/);
  const stopped=clone(s),source=d.partnerTradeReferences.source.source;stopped.published.find(row=>row.code==='BP'&&row.source===source).status='停用';assert.throws(()=>requirePartnerTradeScope(stopped,stopped.docs[d.id]),/停用|批准发布/);
  const earlyAccess=clone(s);earlyAccess.accessDate='2026-09-01';const admission=earlyAccess.published.find(row=>row.code==='CUS'&&row.org===d.org&&row.fields?.['客户']===d.fields['客户']);admission.fields['证照有效期']='2026-09-29';assert.throws(()=>requirePartnerTradeScope(earlyAccess,earlyAccess.docs[d.id]),/过期/,'访问日早于订单日也必须按较晚业务日期校验');
  const unauthorized=clone(s);assert.throws(()=>command(unauthorized,modules,d.id,'execute',users[0]),/权限|执行/);assert.deepEqual(unauthorized,s);
  assert.throws(()=>command(s,modules,d.id,'submit',users[0]),/只有经办人可以提交草稿或退回单据/);assert.deepEqual(s,before);
});

test('GAP16 shipment creation checks order use, batch allowed use and customer before any stock or fund side effect',()=>{
  const made=strictOrder(demoSeed(modules),'SO',1),s=made.s,d=s.docs[made.id];for(const batch of s.batches.filter(row=>row.item===d.lines[0].item))batch.purpose='工业助剂';const before=clone(s);
  assert.throws(()=>command(s,modules,d.id,'execute',users[2],{quantities:{L1:1},requestId:'GAP16-BLOCK'}),/批次 .*用途/);assert.deepEqual(s,before);
});

test('GAP16 approved and execution-time shipment qualification stays bound to exact order, lot and scope',()=>{
  const s=demoSeed(modules),shipment=Object.values(s.docs).find(d=>d.code==='SHIP'&&d.partnerTradeContractVersion===1&&d.status==='已完成');assert.ok(shipment);assert.deepEqual(requireShipmentUseQualification(s,shipment),shipment.shipmentUseQualification);
  const bad=clone(s),target=bad.docs[shipment.id],batch=bad.batches.find(row=>row.id===target.lines[0].batch);target.status='已批准';target.execution='待执行';batch.purpose='工业助剂';const before=clone(bad);assert.throws(()=>command(bad,modules,target.id,'execute',users[2]),/用途资格|获准用途/);assert.deepEqual(bad,before);
});
