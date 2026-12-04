import {withSimVoucherAccounts} from './helpers/voucher-accounts-fixture.mjs';
import {withAssetAcceptance,acceptedDirectAsset} from './helpers/asset-acceptance-fixture.mjs';
import {withAccountingPartners} from './accounting-fixtures.mjs';
const seed=(...args)=>withAccountingPartners(accountingBaseseed(...args),[["客户甲", "客户"], ["设备商", "供应商"]]);
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {seed as accountingBaseseed,users,voucherAction} from '../src/erp-store.mjs';
import {registerAssets,assetAction,depreciateAssets,assetNetValue,depreciationPreview} from '../src/domain/assets.mjs';
import {ledgerSummary,ledgerDetails,auxiliarySummary,reportValues,closingChecks,reconcileSubledgers,financeAction} from '../src/domain/ledger.mjs';
import {journal,pairJournal} from '../src/domain/core.mjs';
const modules=JSON.parse(fs.readFileSync(new URL('../src/modules.json',import.meta.url)));
const [maker,reviewer,executor,poster]=users;
function fixture(){const s=seed(modules);const d={id:'FA1',org:s.organization,date:'2026-09-25',maker:maker.id,fields:{可使用日期:'2026-09-25',验收依据:'验收报告-1',可使用依据:'达到预定使用状态确认-1',使用部门:'发酵车间',资产原值:120000,供应商:'设备商'},lines:[{id:'L1',name:'离心机',value:120000,life:10,residual:5}]};s.docs.FA1=acceptedDirectAsset(d); /* WP-FIX CST-10 调用方式调整：直接转固须先由独立执行人登记验收和可使用依据 */registerAssets(s,d);return s;} /* WP-FIX AUD-1-sales-finance-cost-13 调用方式调整：转固不再默认使用部门“发酵车间”，夹具显式登记演示部门 */
test('T17: capitalization has linked cards, correct fixed asset account, supplier payable and evidence',()=>{
  const s=fixture();assert.equal(s.assetCards[0].original,12000000);assert.equal(s.payables[0].open,12000000);
  assert.equal(s.vouchers[0].lines[0].account,'1601 固定资产');assert.equal(s.assetCards[0].acceptance,'验收报告-1');
  assert.throws(()=>registerAssets(seed(modules),{...s.docs.FA1,fields:{...s.docs.FA1.fields,验收依据:''}}),/验收/);
  assert.equal(reconcileSubledgers(s,{includeUnposted:true}).find(r=>r.id==='1601').difference,0);
});
test('T17: arrival, partial acceptance and partial capitalization preserve separate evidence and amounts',()=>{
 let s=seed(modules);s=assetAction(s,'capital',{name:'发酵罐',supplier:'设备商',department:'发酵车间',amount:10000,date:'2026-09-20',evidence:'到货单 A'},maker);const project=s.capitalProjects.at(-1).id;
 s=assetAction(s,'approveCapital',{project},reviewer);
 const firstAcceptance={project,amount:6000,date:'2026-09-22',evidence:'验收报告 A',requestId:'CIP-ACCEPT-A'};
 s=assetAction(s,'executeCapital',firstAcceptance,executor);
 const afterFirstAcceptance=structuredClone(s);
 s=assetAction(s,'executeCapital',firstAcceptance,executor);
 assert.deepEqual(s,afterFirstAcceptance,'重复请求必须返回原结果，不得重复增加验收、应付或凭证');
 assert.throws(()=>assetAction(s,'executeCapital',{...firstAcceptance,amount:5000},executor),/相同验收请求内容不同/);
 s=assetAction(s,'executeCapital',{project,amount:4000,date:'2026-09-25',evidence:'验收报告 B',requestId:'CIP-ACCEPT-B'},executor);
 const acceptances=s.capitalProjectEvents.filter(e=>e.project===project&&e.type==='到货验收');assert.deepEqual(acceptances.map(e=>e.amount),[600000,400000]);
 const acceptanceVouchers=s.vouchers.filter(v=>v.source===project&&v.type==='在建采购验收');
 assert.equal(acceptanceVouchers.length,2,'每笔合法验收都须有独立凭证');
 assert.equal(new Set(acceptanceVouchers.map(v=>v.sourceEvent)).size,2,'同项目同期间的验收凭证须按验收批次分别去重');
 assert.equal(reconcileSubledgers(s,{includeUnposted:true}).find(r=>r.id==='1604').difference,0);
 assert.equal(reconcileSubledgers(s,{includeUnposted:true}).find(r=>r.id==='2202').difference,0);
 const d={id:'FA-PART',org:s.organization,date:'2026-09-23',maker:maker.id,fields:{可使用日期:'2026-09-23',验收依据:'验收报告 A',可使用依据:'安装调试及工艺确认单',采购验收批次:acceptances[0].id,在建项目:project,资产原值:3000},lines:[{id:'L1',name:'发酵罐',value:3000,life:10,residual:5}]};s.docs[d.id]=d;registerAssets(s,d);
 assert.equal(s.capitalProjects.find(p=>p.id===project).open,700000);assert.equal(s.assetCards[0].original,300000);assert.equal(s.assetCards[0].acceptance,'验收报告 A');assert.equal(s.assetCards[0].readyEvidence,'安装调试及工艺确认单');
 const again={...d,id:'FA-OVER',date:'2026-09-23',fields:{...d.fields,资产原值:4000},lines:[{id:'L1',name:'发酵罐',value:4000,life:10,residual:5}]};assert.throws(()=>registerAssets(s,again),/剩余金额/);
 const beforeAcceptance={...d,id:'FA-READY-BEFORE-ACCEPTANCE',fields:{...d.fields,可使用日期:'2026-09-21'}};assert.throws(()=>registerAssets(s,beforeAcceptance),/可使用日期不得早于验收日期/);
 const afterTransfer={...d,id:'FA-READY-AFTER-TRANSFER',fields:{...d.fields,可使用日期:'2026-09-24'}};assert.throws(()=>registerAssets(s,afterTransfer),/可使用日期不得晚于转固日期/);
 const missingReady={...d,id:'FA-NO-READY',fields:{...d.fields,可使用依据:''}};assert.throws(()=>registerAssets(s,missingReady),/分别提供验收依据/);
});
test('T17: a scoped operator cannot close the global asset subledger period',()=>{
 const s=fixture();assert.throws(()=>assetAction(s,'close',{period:'2026-09'},{...executor,scope:s.organization}),/完整组织及账簿权限/);
});
test('T17: splitting preserves original value, accumulated depreciation, impairment and net value independently',()=>{
  let s=fixture();const a=s.assetCards[0];a.depreciation=2400000;a.impairment=600000;a.depreciatedMonths=24;
  s=assetAction(s,'request',{asset:a.id,kind:'拆分',parts:[{name:'离心机 A',weight:1},{name:'离心机 B',weight:2}],reason:'独立管理',date:'2026-09-30'},maker);
  const request=s.assetRequests[0].id;assert.throws(()=>assetAction(s,'execute',{request},executor),/已批准/);
  s=assetAction(s,'approve',{request},reviewer);s=assetAction(s,'execute',{request},executor);
  assert.equal(s.assetCards[0].status,'已拆分');const children=s.assetCards.slice(1);
  assert.deepEqual(children.map(a=>a.original),[4000000,8000000]);assert.deepEqual(children.map(a=>a.depreciation),[800000,1600000]);assert.deepEqual(children.map(a=>a.impairment),[200000,400000]);assert.deepEqual(children.map(assetNetValue),[3000000,6000000]);
  const preview=depreciationPreview(s,'2026-09');assert.deepEqual(preview.map(a=>a.amount),[29167,58333]);
  depreciateAssets(s,{period:'2026-09'});assert.equal(s.assetCards[1].depreciation,829167);assert.equal(s.assetCards[2].depreciation,1658333);
  assert.throws(()=>depreciateAssets(s,{period:'2026-09'}),/已计提/);
});
test('closed periods prohibit asset depreciation and linked journal corrections',()=>{
  const s=fixture();s.periods['2026-09'].closed=true;
  assert.throws(()=>depreciateAssets(s,{period:'2026-09'}),/关闭/);
  assert.throws(()=>financeAction(s,'reverse',{period:'2026-09',voucher:s.vouchers[0].id,reason:'差错更正'},poster),/关闭/);
});
test('T16/T33/T34: posted and unposted views differ by named vouchers; subledger and GL use the same entries',()=>{
  let s=fixture();let result=reconcileSubledgers(s);assert.equal(result.find(r=>r.id==='1601').difference,12000000);assert.match(result.find(r=>r.id==='1601').pending,/JV3/);
  result=reconcileSubledgers(s,{includeUnposted:true});assert.ok(result.every(r=>r.difference===0));
  s=voucherAction(s,s.vouchers.map(v=>v.id),'approve',reviewer);s=voucherAction(s,s.vouchers.map(v=>v.id),'post',poster);
  const row=ledgerSummary(s).find(r=>r.id==='1601');assert.equal(row.opening,0);assert.equal(row.debit,12000000);assert.equal(row.ending,12000000);
  assert.equal(ledgerDetails(s,{account:'1601'}).at(-1).balance,12000000);assert.equal(auxiliarySummary(s,{account:'1601'})[0].auxiliary,'设备商');
  assert.equal(reportValues(s).balanceSheet.at(-1).amount,0);
});
test('income report retains revenue and expenses after profit transfer; journal correction preserves original',()=>{
  // WP-FIX CLOSE-ui-p2-2（因规则变更更新夹具）：测试专用凭证类型“成本”须先发布凭证科目配置（Q11）。
  let s=withSimVoucherAccounts(seed(modules),{成本:['6401 主营业务成本','1405 库存商品']});journal(s,{source:'REV',type:'收入确认',period:'2026-09',lines:[{account:'1122 应收账款',debit:300,aux:'客户甲'},{account:'6001 主营业务收入',credit:300,aux:'客户甲'}]});
  journal(s,{source:'EXP',type:'成本',period:'2026-09',lines:[{account:'6401 主营业务成本',debit:120},{account:'1405 库存商品',credit:120}]});
  journal(s,{source:'CLOSE',type:'损益结转',period:'2026-09',lines:[{account:'6001 主营业务收入',debit:300},{account:'6401 主营业务成本',credit:120},{account:'4103 本年利润',credit:180}]});
  s.vouchers.forEach(v=>v.status='已记账');assert.deepEqual(reportValues(s).income.map(r=>r.amount),[30000,12000,0,18000]);
  const original=structuredClone(s.vouchers[0]);s=financeAction(s,'reverse',{voucher:original.id,period:'2026-10',reason:'收入更正'},poster);
  assert.deepEqual(s.vouchers[0],original);assert.equal(s.vouchers.at(-1).reversalOf,original.id);assert.equal(s.vouchers.at(-1).lines[0].credit,300);
});
test('T12: linked voucher reversal cannot be dated to a period before its posted source',()=>{
  let s=seed(modules);s.periods['2026-10']={quantity:false,cost:false,closed:false};
  journal(s,{source:'T12-OCT',type:'采购暂估',date:'2026-10-02',period:'2026-10',lines:[{account:'1403 原材料',debit:100},{account:'220201 应付暂估',credit:100}]});
  const original=s.vouchers.at(-1);original.status='已记账';const before=JSON.stringify(s);
  assert.throws(()=>financeAction(s,'reverse',{voucher:original.id,period:'2026-09',reason:'错误倒填冲销'},poster),/冲销期间不能早于原凭证期间/);
  assert.equal(JSON.stringify(s),before);
  s=financeAction(s,'reverse',{voucher:original.id,period:'2026-10',reason:'当期更正'},poster);
  assert.equal(s.vouchers.at(-1).reversalOf,original.id);
  assert.equal(s.vouchers.at(-1).date,'2026-10-31');
});
test('T13/T15: close blockers derive from actual subledgers and cannot be cleared by typing zero',()=>{
  const s=fixture();s.periods['2026-09'].quantity=true;s.periods['2026-09'].cost=true;
  const blockers=closingChecks(s).filter(r=>!r.ok);assert.ok(blockers.some(r=>r.id==='posting'));assert.ok(blockers.some(r=>r.id==='reconcile:1601'));assert.ok(blockers.some(r=>r.id==='assets'));
  assert.throws(()=>financeAction(s,'close',{period:'2026-09',数量差异:0,对账差额:0},executor),/凭证记账/);
});
