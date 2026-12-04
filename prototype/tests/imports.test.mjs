import {withAccountingPartners} from './accounting-fixtures.mjs';
const seed=(...args)=>withAccountingPartners(accountingBaseseed(...args),[["演练原料供应方", "供应商"]]);
import test from 'node:test';import assert from 'node:assert/strict';import fs from 'node:fs';
import {seed as accountingBaseseed,users,command} from '../src/erp-store.mjs';
import {importAction,exportImport,inspectImport,importCSV,parseImportCSV} from '../src/domain/imports.mjs';
import {openingSample} from '../src/import-samples.mjs';
import {inventoryStatus} from '../src/domain/inventory.mjs';
import {reconcileSubledgers,ledgerSummary} from '../src/domain/ledger.mjs';
import {treasuryAction} from '../src/domain/treasury.mjs';
import {depreciateAssets,registerAssets} from '../src/domain/assets.mjs';
import {visibleState} from '../src/domain/authorization.mjs';
const modules=JSON.parse(fs.readFileSync(new URL('../src/modules.json',import.meta.url))),[maker,reviewer,executor,,admin]=users;
const make=(rows=openingSample(),ref=openingSample(),s=seed(modules),number='OPEN-TEST')=>importAction(s,'create',{number,period:'2026-09',cutoff:'2026-08-31',lines:rows,reference:ref},admin);
const action=(s,a,p={},u=admin)=>importAction(s,a,{id:s.importJobs.at(-1).id,...p},u);
function committed(){let s=make();s=action(s,'validate');s=action(s,'submit');s=action(s,'approve',{},reviewer);return action(s,'commit',{},executor);}
test('T26: complete opening package reconciles dimensions and commits inventory, balances, assets and GL once',()=>{
 let s=make();const raw=JSON.stringify(s);s=action(s,'validate');assert.equal(s.importJobs[0].status,'已校验');assert.equal(s.batches.length,2);assert.equal(s.openingLedger.length,3);
 s=action(s,'submit');assert.throws(()=>action(s,'approve',{},admin),/独立/);s=action(s,'approve',{},reviewer);s=action(s,'commit',{},executor);assert.equal(s.importJobs[0].status,'已导入');
 const b=s.batches.find(b=>b.legacyKey==='RM-OPEN-01');assert.equal(b.qty,37.5);assert.equal(b.cost,75125);assert.equal(inventoryStatus(s,b).frozen,15);assert.equal(inventoryStatus(s,b).available,22.5);assert.equal(s.assetCards[0].depreciation,125025);assert.equal(s.capitalProjects[0].open,77777);
 assert.deepEqual(reconcileSubledgers(s,{includeUnposted:true}).filter(r=>r.difference),[]);const rows=ledgerSummary(s);assert.equal(rows.reduce((n,r)=>n+r.ending,0),0);
 const after=action(s,'commit',{},executor);assert.deepEqual(after,s);assert.notEqual(JSON.stringify(s),raw);
});
test('T26: equal totals cannot conceal warehouse, party or asset dimension mismatch',()=>{
 for(const mutate of [r=>r[0].location='成品库 C-02',r=>r.find(x=>x.kind==='应付').supplier='另一供应方',r=>r.find(x=>x.kind==='资产').depreciation='1250.26']){
  const rows=openingSample();mutate(rows);let s=make(rows);s=action(s,'validate');assert.equal(s.importJobs[0].status,'校验失败');assert.ok(s.importJobs[0].validation.checks.some(r=>!r.ok));assert.throws(()=>action(s,'submit'),/全部校验/);assert.equal(s.batches.length,2);
 }
});
test('T29: validation is resumable; corrected rows retain originals, exact errors and edit history',()=>{
 const rows=openingSample();rows[0].qty='not-a-number';let s=make(rows);s=action(s,'validate',{limit:3});assert.equal(s.importJobs[0].cursor,3);assert.equal(s.importJobs[0].status,'校验中');s=JSON.parse(JSON.stringify(s));s=action(s,'validate',{limit:1000});assert.equal(s.importJobs[0].status,'校验失败');assert.ok(s.importJobs[0].validation.errors.some(e=>e.line===1&&e.field==='qty'));
 s=action(s,'correct',{group:'lines',index:0,row:openingSample()[0],reason:'核对原磅单改为37.5kg'});assert.equal(s.importJobs[0].originalLines[0].qty,'not-a-number');assert.equal(s.importJobs[0].history.find(h=>h.action==='修正行').before.qty,'not-a-number');s=action(s,'validate');assert.equal(s.importJobs[0].status,'已校验');
});
test('opening duplicate, closing, stale version and source mutation are blocked atomically',()=>{
 let s=committed();s=make(openingSample(),openingSample(),s,'ANOTHER');s=action(s,'validate');assert.equal(s.importJobs.at(-1).status,'校验失败');assert.ok(s.importJobs.at(-1).validation.checks.some(c=>c.kind==='导入防重'&&!c.ok));
 s=make();assert.throws(()=>action(s,'validate',{version:-1}),/已改变/);s=action(s,'validate');s=action(s,'submit');s=action(s,'approve',{},reviewer);const changed=structuredClone(s);changed.importJobs[0].lines[0].amount='751.24';assert.throws(()=>action(changed,'commit',{},executor),/送审后/);s.periods['2026-09'].closed=true;const before=JSON.stringify(s);assert.throws(()=>action(s,'commit',{},executor),/关闭/);assert.equal(JSON.stringify(s),before);
});
test('CSV preserves quoted evidence, reports format errors and rejects invalid dates and precision',()=>{
 const rows=openingSample();rows[1].reason='核对,运输\n复验"合格"';const parsed=parseImportCSV(importCSV(rows));assert.equal(parsed[1].reason,rows[1].reason);assert.equal(parsed[0].amount,'751.25');assert.throws(()=>parseImportCSV('类型,类型\n库存,库存'),/重复列/);assert.throws(()=>parseImportCSV('类型,原系统明细号\n"库存,x'),/引号/);
 for(const [index,key,value] of [[3,'date','2026-02-30'],[0,'amount','1.001'],[9,'months','1.5'],[1,'qty','100']]){const input=openingSample();input[index][key]=value;const s=make(input,input);assert.equal(inspectImport(s,s.importJobs[0]).ok,false);}
});
test('imported AR and prepayment can clear without invented historical sales orders',()=>{
 let s=committed();const fund=s.funds[0],ar=s.receivables.find(r=>r.type==='无条件应收');s=treasuryAction(s,'clear',{requestId:'OPEN-CLEAR',date:'2026-09-20',rows:[{fund:fund.id,receivable:ar.id,amount:10000}]},maker);assert.equal(s.receivables.find(r=>r.id===ar.id).open,20307);assert.equal(s.funds[0].allocated,10000);
 s=treasuryAction(s,'preclear',{requestId:'OPEN-PRECLEAR',prepayment:s.prepayments[0].id,date:'2026-09-20',rows:[{payable:s.payables[0].id,amount:10000}]},maker);assert.equal(s.prepayments[0].open,4518);assert.equal(s.payables[0].open,49913);assert.deepEqual(reconcileSubledgers(s,{includeUnposted:true}).filter(r=>r.difference),[]);
});
test('imported asset depreciation and partial CIP capitalization preserve prior-period totals',()=>{
 const s=committed();depreciateAssets(s,{period:'2026-09',maker:executor.id});assert.equal(s.assetCards[0].depreciation,141899);
 registerAssets(s,{id:'FA-FROM-CIP',org:s.organization,date:'2026-10-05',maker:maker.id,fields:{可使用日期:'2026-10-05',采购验收日期:'2026-10-04',验收依据:'技改验收记录与工程签认单',可使用依据:'技改设备调试合格并交付使用',资产原值:500,在建项目:s.capitalProjects[0].id},lines:[{id:'L1',name:'技改设备A',value:500,life:5,residual:0}]});assert.equal(s.capitalProjects[0].open,27777);
 assert.deepEqual(reconcileSubledgers(s,{period:'2026-09',includeUnposted:true}).filter(r=>r.difference),[]);assert.deepEqual(reconcileSubledgers(s,{period:'2026-10',includeUnposted:true}).filter(r=>r.difference),[]);
});
test('independent M04: controlled account descendants cannot bypass opening subledger reconciliation',()=>{
 let s=seed(modules);const base=s.configuration.find(c=>c.type==='account'&&c.key==='1122');s.configuration.push({...structuredClone(base),id:'AR-CHILD',key:'112201',name:'112201 应收子科目',content:{...base.content,code:'112201'}});
 const rows=[{kind:'总账',key:'ORPHAN-AR',account:'112201',aux:'测试客户',debit:'19.37'},{kind:'总账',key:'ORPHAN-CAPITAL',account:'4001',credit:'19.37'}];s=make(rows,rows,s);s=action(s,'validate');assert.equal(s.importJobs[0].status,'校验失败');assert.ok(s.importJobs[0].validation.checks.some(c=>c.kind==='子账与总账'&&c.key.startsWith('112201|')&&!c.ok));assert.equal(s.openingLedger.length,3);
});
test('independent M05: cutoff-effective warehouse, department and account versions are rechecked at commit',()=>{
 for(const [type,key] of [['warehouse','RM'],['department','FERM'],['account','1403']]){
  let s=make();s=action(s,'validate');s=action(s,'submit');s=action(s,'approve',{},reviewer);
  const c=s.configuration.find(c=>c.type===type&&(type==='department'?c.content.name==='发酵车间':c.key===key));assert.ok(c,type);c.ended='2026-08-30';const before=JSON.stringify(s);assert.throws(()=>action(s,'commit',{},executor),/执行前校验/);assert.equal(JSON.stringify(s),before);
 }
 let s=make();const c=s.configuration.find(c=>c.type==='warehouse'&&c.key==='RM');s.configuration.push({...structuredClone(c),id:'RM-NEXT',version:2,effective:'2026-08-01',content:{...c.content,locations:['新库位']}});s=action(s,'validate');assert.equal(s.importJobs[0].status,'校验失败');assert.ok(s.importJobs[0].validation.errors.some(e=>e.field==='location'));
});
test('independent M08: GL-only rows retain provenance and cannot be imported twice under different batch numbers',()=>{
 const rows=[{kind:'总账',key:'BANK-OPEN',account:'1002',debit:'37.11'},{kind:'总账',key:'CAPITAL-OPEN',account:'4001',credit:'37.11'}];let s=make(rows,rows);s=action(s,'validate');s=action(s,'submit');s=action(s,'approve',{},reviewer);s=action(s,'commit',{},executor);
 assert.equal(s.importRows.filter(r=>r.kind==='总账').length,2);assert.equal(s.openingLedger.find(r=>r.legacyKey==='BANK-OPEN').debit,3711);assert.equal(s.openingLedger.find(r=>r.legacyKey==='BANK-OPEN').accountVersion,1);
 s=make(rows,rows,s,'SECOND-BATCH');s=action(s,'validate');assert.equal(s.importJobs.at(-1).status,'校验失败');assert.equal(s.importJobs.at(-1).validation.checks.filter(c=>c.kind==='导入防重'&&!c.ok).length,2);assert.throws(()=>action(s,'submit'),/全部校验/);
 s.importRows=[];s=action(s,'validate');assert.equal(s.importJobs.at(-1).status,'校验失败','legacy committed job snapshots protect older imported rows too');
});
test('export uses current authorization, preserves raw evidence, and validates strict CSV quoting',()=>{
 let s=make();const id=s.importJobs[0].id,result=exportImport(s,id,admin,true);assert.equal(parseImportCSV(result.csv)[0].qty,'37.5');assert.equal(result.state.events.at(-1).action,'导出期初明细');
 s.configuration.push({id:'NO-EXPORT',type:'permission',status:'有效',effective:'2026-09-01',version:2,content:{user:admin.id,role:admin.role,operations:['查询'],scope:s.organization}});assert.throws(()=>exportImport(s,id,admin),/不允许导出/);
 assert.throws(()=>parseImportCSV('类型,原系统明细号\n"库存"oops,x'),/分隔符/);assert.throws(()=>parseImportCSV('类型,原系统明细号\n库"存",x'),/字段开头/);
});
test('independent R04: narrowing current import lines never removes original and revision warehouse restrictions',()=>{
 const rows=openingSample();rows[0].location='成品库 C-02';let s=make(rows,rows);s=action(s,'replace',{group:'lines',rows:openingSample(),reason:'修正库位'});s=action(s,'replace',{group:'reference',rows:openingSample(),reason:'复核原件'});
 const restricted={id:'narrow-auditor',role:'系统管理员',scope:s.organization,warehouses:['原料库'],operations:['查询','导出'],modules:['MIG']},job=s.importJobs[0];assert.ok(job.ownershipEvidence.warehouses.includes('成品库 C-02'));assert.throws(()=>exportImport(s,job.id,restricted,true),/仓库范围/);assert.equal(visibleState(s,restricted).importJobs.length,0);
 delete job.ownershipEvidence;assert.throws(()=>exportImport(s,job.id,restricted,true),/仓库范围/);assert.equal(visibleState(s,restricted).importJobs.length,0,'previous snapshots without evidence still enforce retained originals');
 job.originalLines=openingSample();job.originalReference=openingSample();assert.throws(()=>exportImport(s,job.id,restricted),/仓库范围/,'revision before-values retain their original restrictions');assert.equal(visibleState(s,restricted).importJobs.length,0);
});
