import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import * as store from '../src/erp-store.mjs';
import {demoSeed} from '../src/demo-state.mjs';
import {journal} from '../src/domain/core.mjs';
import {importAction} from '../src/domain/imports.mjs';
import {openingSample} from '../src/import-samples.mjs';
import {purchaseReceiptRows,matchPurchaseInvoice} from '../src/domain/purchasing.mjs';
import {invoiceMatchBlock} from '../src/domain/invoice-match-availability.mjs';
import {migrateState} from '../src/state/migration.mjs';
import * as commercial from '../src/domain/commercial-configuration.mjs';
import * as measurement from '../src/domain/receipt-measurement.mjs';
import {countSelectionDraft} from '../src/domain/count-scope.mjs';
import {withAccountingPartners} from './accounting-fixtures.mjs';
import {prepareExistingMaterialCompliance,selectFixtureCompliance} from './helpers/compliance-fixture.mjs';
import {withShipmentTrip,withShipmentWeighingReview} from './helpers/shipment-weighing-fixture.mjs';
import {withReceiptEvidence} from './helpers/receipt-fixture.mjs';

// WP-FIX 收尾后独立只读审计（POST-AUD-1 … -4）。每条先写失败测试（基线 36fd088 上失败，见
// review-evidence/wp-fix/post-audit/before-fix.tap），再修复。企业参数仍是配置记录（SIM 演示，待企业确认时拦截）。
const modules=JSON.parse(fs.readFileSync(new URL('../src/modules.json',import.meta.url)));
const {seed,save,create,command,users}=store,[maker,reviewer,executor,,admin]=users;
const act=(s,id,type,user=executor,values={})=>command(s,modules,id,type,user,values);

// ---------------------------------------------------------------- POST-AUD-1（P1，b61e5c9 回归；§7.1 Q11）
// 期初导入的库存批次按导入模板写入裸科目代码“1403”/“1405”（imports.mjs 只接受这两个代码）。凭证科目配置按科目角色
// （原型科目全称）对应：裸代码须先按科目表规范为全称再取角色，不能因写法不同而拦截发货、盘点等过账。
function openingImported(){
  let s=withAccountingPartners(seed(modules),[['演练原料供应方','供应商']]);
  s=importAction(s,'create',{number:'OPEN-POST-AUD-1',period:'2026-09',cutoff:'2026-08-31',lines:openingSample(),reference:openingSample()},admin);
  const step=(s,action,user=admin)=>importAction(s,action,{id:s.importJobs.at(-1).id},user);
  s=step(s,'validate');s=step(s,'submit');s=step(s,'approve',reviewer);s=step(s,'commit',executor);
  return s;
}
test('POST-AUD-1 期初导入批次（裸科目代码 1403）盘点差异按配置科目过账，不因科目写法被拦截',()=>{
  let s=openingImported();
  const b=s.batches.find(x=>x.importJob);assert.equal(b.account,'1403','期初导入按模板写入裸科目代码');
  const made=create(s,modules,'COUNT',maker);s=made.s;const id=made.id;
  s=save(s,modules,id,{fields:{盘点范围:b.location,盘点方式:'快照',差异原因:'SIM-期初批次盘亏'},lines:[{id:'L1',batch:b.id,location:b.location,actual:'',reason:''}],count:countSelectionDraft(s,s.docs[id],['stock:'+b.id])},maker);
  const c=(s,type,user,values={})=>command(s,modules,id,type,user,{requestId:type+'-'+s.docs[id].version,...values},s.docs[id].version);
  s=c(s,'startCount',maker,{counter:'u3',reviewer:'u2'});
  s=c(s,'recordCount',executor,{entries:[{object:'stock:'+b.id,actual:b.qty-1.5,unit:'kg',note:'SIM-逐件实际称量'}],measurements:[]});
  s=c(s,'handoffCount',executor);s=c(s,'reviewCount',reviewer,{reason:'SIM-独立复核期初批次盘亏'});
  s=c(s,'submit',maker);s=c(s,'approve',reviewer);
  s=c(s,'execute',executor);
  assert.equal(s.docs[id].status,'已完成');
  const v=s.vouchers.filter(x=>x.source===id&&/^盘点差异/.test(x.type));
  assert.equal(v.length,1,'盘点差异凭证已生成');
  assert.deepEqual(v[0].lines.map(l=>l.account).sort(),['1403 原材料','6602 管理费用'],'裸代码 1403 规范为配置科目 1403 原材料');
  assert.equal(v[0].postingAccounts?.key,'盘点差异','凭证引用凭证科目配置记录');
});
test('POST-AUD-1 发货批次科目为裸代码 1405（期初导入写法）时，销售成本凭证按配置科目过账',()=>{
  const p=prepareExistingMaterialCompliance(seed(modules),{item:'生物多糖A',activity:'销售',date:'2026-09-25',use:'食品配料',market:'国内'});let s=p.s;for(const k of Object.keys(s.creditLimitsByPartner))s.creditLimitsByPartner[k]=100000;
  const made=create(s,modules,'SO',maker);s=made.s;const t=s.docs['SO-202609-0001'];s=save(s,modules,made.id,{fields:{...t.fields},lines:[{...t.lines[0],qty:4,price:20}]},maker);s=selectFixtureCompliance(s,made.id,{documents:[p.id],use:'食品配料',market:'国内'});
  if(commercial.hasCommercialConfigurationContract?.(s.docs[made.id])){const preview=commercial.previewPricePolicy(s,s.docs[made.id]);s=save(s,modules,made.id,{pricePolicyPreview:preview,...(preview.evaluation.exceptionRequired?{commercialExceptionReason:'SIM-例外'}:{})},maker);}
  s=act(act(act(s,made.id,'submit',maker),made.id,'approve',reviewer),made.id,'execute');
  const sh=Object.values(s.docs).filter(d=>d.source===made.id&&d.code==='SHIP').at(-1).id;
  // 与期初导入批次相同的裸科目代码（imports.mjs 接受 1403/1405 并原样写入批次）。
  s.batches.find(b=>b.id===s.docs[sh].lines[0].batch).account='1405';
  s=act(withShipmentTrip(selectFixtureCompliance(s,sh,{}),modules,sh,{prefix:'PA1'}),sh,'submit',maker);s=act(s,sh,'approve',reviewer);
  s=act(withShipmentWeighingReview(s,modules,sh,{prefix:'PA1'}),sh,'execute');
  const v=s.vouchers.find(x=>x.source===sh&&x.type==='销售成本');
  assert.ok(v,'销售成本凭证已生成');
  assert.deepEqual(v.lines.map(l=>l.account),['1406 发出商品','1405 库存商品']);
});
test('POST-AUD-1 裸代码只按科目表规范为全称：配置未列出该科目时仍拦截并给出问题号',()=>{
  const s=seed(modules);
  const v=journal(s,{source:'PA1-Q',type:'质量处置损失',period:'2026-09',date:'2026-09-25',org:s.organization,lines:[{account:'6602 管理费用',debit:10},{account:'1405',credit:10}]});
  assert.deepEqual(v.lines.map(l=>l.account),['6602 管理费用','1405 库存商品']);
  const partial=structuredClone(s);partial.configuration.find(r=>r.type==='voucherAccounts'&&r.key==='质量处置损失'&&r.status==='有效').content.accounts=['6602 管理费用=6602 管理费用','1403 原材料=1403 原材料'];
  assert.throws(()=>journal(partial,{source:'PA1-P',type:'质量处置损失',period:'2026-09',date:'2026-09-25',org:partial.organization,lines:[{account:'6602 管理费用',debit:10},{account:'1405',credit:10}]}),/未列出科目角色「1405」，待企业确认（Q11）/);
  // 采购实物退货的 SIM 配置本身列出了裸代码 1403：精确对应优先，原有结果不变。
  const r=journal(s,{source:'PA1-R',type:'采购实物退货',period:'2026-09',date:'2026-09-25',org:s.organization,lines:[{account:'220201 应付暂估',debit:10},{account:'1403',credit:10}]});
  assert.deepEqual(r.lines.map(l=>l.account),['220201 应付暂估','1403']);
});

// ---------------------------------------------------------------- POST-AUD-2（P1，CLOSE-ui-p2-3 判断反了；PU10–PU11）
// “匹配未票余额”可用性须与实际匹配同一规则：实收行已有完成的采购结算版本而发票未引用结算版本时，实际匹配拒绝
// （“该实收行已有完成的采购结算版本，发票须引用该结算版本匹配”），页面也须显示该原因，而不是给出按钮。
const trialMatch=(s,invoice)=>{
  const results=[];
  for(const line of invoice.lines)for(const row of purchaseReceiptRows(s).filter(r=>r.org===invoice.org&&r.item===line.item&&r.remaining>0)){
    const c=structuredClone(s),i=c.invoices.find(x=>x.id===invoice.id);
    try{matchPurchaseInvoice(c,i,[{invoiceLine:line.id,receipt:row.receipt,receiptLine:row.line,qty:Math.min(1,row.remaining)}],{date:[i.date,row.date].sort().at(-1)});results.push('');}
    catch(e){results.push(e.message);}
  }
  return results;
};
test('POST-AUD-2 演示发票未引用已完成的结算版本：不显示“匹配未票余额”，显示与实际匹配相同的拒绝原因',()=>{
  const demo=demoSeed(modules),invoice=demo.invoices.find(i=>i.status==='待匹配');
  const real=trialMatch(demo,invoice);
  assert.ok(real.length&&real.every(Boolean),'实际匹配拒绝每一个候选实收行：'+real.join(' | '));
  assert.equal(invoiceMatchBlock(demo,invoice),'该实收行已有完成的采购结算版本，发票须引用该结算版本匹配');
  assert.ok(real.includes(invoiceMatchBlock(demo,invoice)),'页面原因与实际匹配的拒绝原因一致');
});
test('POST-AUD-2 应付发票引用已完成且有批准余额的结算版本：可以匹配；批准余额用尽时显示原因',()=>{
  const demo=demoSeed(modules),invoice=demo.invoices.find(i=>i.status==='待匹配'),ap=invoice.source;
  const set=Object.values(demo.docs).find(d=>d.code==='SET'&&d.status==='已完成'),receipt=set.fields['收货单'];
  const linked=structuredClone(demo);Object.assign(linked.docs[ap].fields,{结算版本:set.id,实收单:receipt});
  // 演示中该结算版本的批准数量已被前一张发票全部匹配：实际匹配拒绝，页面同样显示原因。
  assert.ok(trialMatch(linked,invoice).every(Boolean));
  assert.equal(invoiceMatchBlock(linked,invoice),'匹配数量超过关联采购结算版本的批准余额');
  // 结算版本另有 20 kg 批准余额（SIM 夹具：批准数量与收货数量一致）：实际匹配接受，页面显示“匹配未票余额”。
  const open=structuredClone(linked),row=open.docs[set.id];
  for(const r of [...(row.settlementResult?.rows||[]),...(row.lines||[])]){r.qty=Number(r.qty)+20;if(r.net!==undefined)r.net=Number(r.net)+20*Number(r.price)*100;}
  assert.ok(trialMatch(open,invoice).some(x=>x===''),'实际匹配接受引用结算版本的发票');
  assert.equal(invoiceMatchBlock(open,invoice),'');
});

// ---------------------------------------------------------------- POST-AUD-3（P2，STATE-01）
// 旧存档在新配置类型出现之前保存：加载（hydrate）时按 STATE-01 补登这些类型的 SIM 演示配置（保留 SIM 依据并记审计），
// 已有同类型、同业务编码、同组织的记录一律不覆盖。
const closeoutTypes=['voucherAccounts','batchNumbering','changeoverWait','limsInbound','trialBatchConversion','demoEvidence'];
const legacy=()=>JSON.parse(fs.readFileSync(new URL('./fixtures/legacy-usd-partial-delivery.json',import.meta.url)));
test('POST-AUD-3 旧存档加载时补登收尾新增配置类型的 SIM 记录，客户到账可以生成凭证',()=>{
  const raw=legacy();
  for(const type of closeoutTypes)assert.equal(raw.configuration.some(r=>r.type===type),false,'夹具是缺少 '+type+' 的旧存档');
  const s=migrateState(raw,{hydrate:true});
  for(const type of closeoutTypes){
    const rows=s.configuration.filter(r=>r.type===type&&r.org===s.organization);
    assert.ok(rows.length>0,'补登 '+type);
    assert.ok(rows.every(r=>/SIM|演练/.test(r.evidence+JSON.stringify(r.content))&&r.sourceConfirmed===false),type+' 补登记录标明 SIM、未经企业确认');
  }
  const event=s.events.find(e=>e.migration==='STATE-01-closeout-configuration');
  assert.ok(event,'补登记入审计');assert.match(event.detail||event.note||JSON.stringify(event),/voucherAccounts|凭证科目配置/);
  const v=journal(s,{source:'PA3-CASH',type:'客户到账',period:'2026-09',date:'2026-09-25',org:s.organization,lines:[{account:'1002 银行存款',debit:10},{account:'2203 合同负债',credit:10,aux:'华北食品配料有限公司'}]});
  assert.equal(v.postingAccounts.key,'客户到账');
  // 再次加载不重复补登、不新增审计。
  const again=migrateState(structuredClone(s),{hydrate:true});
  assert.equal(again.configuration.length,s.configuration.length);
  assert.equal(again.events.filter(e=>e.migration==='STATE-01-closeout-configuration').length,1);
});
test('POST-AUD-3 补登不覆盖既有记录：旧存档已有“待企业确认”的凭证科目配置时保持原样并继续拦截',()=>{
  const raw=legacy();
  raw.configuration.push({id:'CFG-LEGACY-VA',type:'voucherAccounts',key:'客户到账',name:'客户到账凭证科目（企业待确认）',content:{accounts:['1002 银行存款=待企业确认','2203 合同负债=待企业确认'],basis:'待企业确认'},version:1,status:'待企业确认',effective:'2026-01-01',org:raw.organization,evidence:'企业待确认',history:[]});
  const s=migrateState(raw,{hydrate:true});
  const rows=s.configuration.filter(r=>r.type==='voucherAccounts'&&r.key==='客户到账');
  assert.deepEqual(rows.map(r=>r.id),['CFG-LEGACY-VA'],'同类型、同编码、同组织的既有记录不被覆盖或重复');
  assert.throws(()=>journal(s,{source:'PA3-PEND',type:'客户到账',period:'2026-09',date:'2026-09-25',org:s.organization,lines:[{account:'1002 银行存款',debit:10},{account:'2203 合同负债',credit:10,aux:'华北食品配料有限公司'}]}),/客户到账 的凭证科目配置（配置 CFG-LEGACY-VA）待企业确认（Q11）/);
  assert.ok(s.configuration.some(r=>r.type==='voucherAccounts'&&r.key==='收入确认'),'其他缺少的凭证类型照常补登');
});

// ---------------------------------------------------------------- POST-AUD-4（P2，U18 不依赖桌面脚本）
// 桌面场景 u2-t02 的拒收场景已改为“皮重时间早于毛重”，不再覆盖 U18 计量差异。单测已覆盖：wp-fix-f7a-purchase
// PUR-06（SIM 容差 0：差异进入计量复核、须独立复核）、PUR-06 R1（容差内不复核）、u-scenarios-purchase U18、
// wp-fix-audit-r1-purchase-warehouse-1/-7。此处补“已发布非零容差、差异超出容差”这一边界。
const order='PO-202609-0001';
function receiptTask(state,qty,requestId){
  let s=act(act(withReceiptEvidence(state,modules,order),order,'submit',maker),order,'approve',reviewer);
  const d=s.docs[order];s=act(s,order,'sendPO');s=act(s,order,'confirmPO',executor,{confirmedDate:d.fields['承诺交期'],quantities:Object.fromEntries(d.lines.map(l=>[l.id,Number(l.qty)]))});
  s=act(s,order,'execute',executor,{requestId,quantities:{L1:qty}});
  const rcv=s.docs[s.docs[order].transferRequests[requestId].child].id;
  return {s:withReceiptEvidence(s,modules,rcv),rcv};
}
test('POST-AUD-4 U18 已发布容差 1%，净重与实收差 2% 超出容差：进入计量复核，仅独立审核员可确定结算量',()=>{
  let {s,rcv}=receiptTask(seed(modules),10,'PA4-RCV');
  const basis=s.configuration.find(r=>r.type==='receiptMeasurementBasis'&&r.key==='*'&&r.status==='有效');
  basis.content={...basis.content,settlementQuantity:'净重',tolerancePercent:1,basis:'POST-AUD-4 测试：按地磅净重结算，容差 1%'};
  s=save(s,modules,rcv,{fields:{毛重:35.2,皮重:25}},maker);
  s=act(act(act(s,rcv,'submit',maker),rcv,'approve',reviewer),rcv,'execute');
  const d=s.docs[rcv];
  assert.equal(d.status,'已完成','计量差异不拒收');
  assert.equal(d.measurementReview?.status,'待计量复核');
  assert.deepEqual(d.measurementReview.differences.map(row=>row.quantity),['净重']);
  assert.throws(()=>measurement.reviewReceiptMeasurement(s,{receipt:rcv,settlementQuantity:'净重',reason:'按地磅净重结算'},maker),/独立复核/);
  const reviewed=measurement.reviewReceiptMeasurement(s,{receipt:rcv,settlementQuantity:'净重',reason:'SIM-超容差按地磅净重结算'},reviewer);
  assert.deepEqual([reviewed.docs[rcv].measurementReview.status,reviewed.docs[rcv].measurementResult.结算量],['已复核',10.2]);
});
