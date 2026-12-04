import {configurationCommand} from '../src/domain/configuration.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {seed,users,save,command,effectiveUser,voucherAction} from '../src/erp-store.mjs';
import {configAction} from '../src/domain/configuration.mjs';
import {resolveUser,visibleState,requireAccess} from '../src/domain/authorization.mjs';
import {stockControl} from '../src/domain/inventory.mjs';
import {treasuryAction} from '../src/domain/treasury.mjs';
import {financeAction} from '../src/domain/ledger.mjs';
import {warehouseAction} from '../src/domain/warehouse.mjs';
// G-GAP-60 F-TANK-N03: execution follows the metering check frozen at submission; this test sets the approved state directly.
import {freezeTankCheckForTest} from './helpers/tank-fixture.mjs';
const modules=JSON.parse(fs.readFileSync(new URL('../src/modules.json',import.meta.url)));
const [maker,reviewer,executor,poster,admin]=users;
function publish(s,type,key,content,effective='2026-09-01'){
  const result=configAction(s,'draft',{type,key,name:'独立测试配置',content,effective},admin);s=result.s;
  s=configAction(s,'simulate',{id:result.id},admin).s;s=configAction(s,'submit',{id:result.id},admin).s;
  s=configAction(s,'approve',{id:result.id},reviewer).s;return configAction(s,'publish',{id:result.id},admin).s;
}
test('T20: published permissions constrain queries, warehouse actions, direct commands and exports',()=>{
  let s=seed(modules);s=publish(s,'permission','u3',{user:'u3',role:'执行员',scope:s.organization,modules:['STK'],operations:['查询','执行'],warehouses:['原料库']});
  const u=effectiveUser(s,executor),view=visibleState(s,u);assert.equal(view.batches.length,1);assert.equal(view.batches[0].id,'RM20260901');
  assert.throws(()=>stockControl(s,{batch:'FG20260901',qty:5,reason:'越仓冻结'},executor),/仓库范围/);
  assert.throws(()=>treasuryAction(s,'incoming',{currency:'CNY',number:'NO',customer:'客户',amount:100},executor),/功能授权/);
  assert.throws(()=>requireAccess(s,executor,'export',null,'STK'),/不允许导出/);
  const frozen=stockControl(s,{batch:'RM20260901',qty:7,reason:'有权冻结'},executor);assert.equal(frozen.batches[0].freeze,7);
  assert.equal(frozen.events.at(-1).permissionVersion,u.permissionVersion);assert.equal(s.batches[0].freeze,0);
});
test('T20: organization ownership also applies when editing an existing maker draft',()=>{
  let s=seed(modules);s=publish(s,'permission','u1',{user:'u1',role:'经办员',scope:'另一法人',operations:['保存','查询']});
  assert.throws(()=>save(s,modules,'PR-202609-0001',{fields:{用途:'越权修改'}},maker),/组织或仓库/);
  assert.equal(Object.keys(visibleState(s,resolveUser(s,maker)).docs).length,0);
});
test('T19: approved multi-step route controls order, retains its snapshot and rejects early execution',()=>{
  let s=seed(modules);s=publish(s,'approval','PR',{steps:['u2','u4'],threshold:100,makerCannotReview:true});
  const id='PR-202609-0001';s=command(s,modules,id,'submit',maker);const rule=s.docs[id].approvalPlan.rule;
  assert.throws(()=>command(s,modules,id,'approve',poster),/指定审核人/);
  s=command(s,modules,id,'approve',reviewer);assert.equal(s.docs[id].status,'待审核');assert.equal(s.docs[id].approvalPlan.index,1);
  assert.throws(()=>command(s,modules,id,'execute',executor),/审核批准/);
  s=command(s,modules,id,'approve',poster);assert.equal(s.docs[id].status,'已批准');assert.deepEqual(s.docs[id].approvalPlan.approvals.map(a=>a.user),['u2','u4']);
  assert.equal(s.docs[id].approvalPlan.rule,rule);s=command(s,modules,id,'execute',executor);assert.ok(Object.values(s.docs).some(d=>d.source===id&&d.code==='PO'));
});
test('T19/T22: expired authority fails closed, and invalid cyclic approval cannot publish',()=>{
  let s=seed(modules);s=publish(s,'permission','u3',{user:'u3',role:'执行员',scope:s.organization,operations:['查询','执行'],until:'2026-09-29'});
  assert.equal(resolveUser(s,executor).expired,true);assert.throws(()=>stockControl(s,{batch:'RM20260901',qty:1,reason:'到期测试'},executor),/到期/);
  const draft=configAction(s,'draft',{type:'approval',key:'PR',name:'循环路线',content:{steps:['u2','u2'],threshold:0,makerCannotReview:true}},admin);
  assert.throws(()=>configAction(draft.s,'simulate',{id:draft.id},admin),/循环/);
});
test('voucher review rejects the maker and unauthorized organization even with the review role',()=>{
  const s=seed(modules);s.vouchers.push({id:'JV',org:s.organization,period:'2026-09',source:'X',maker:'u2',status:'待审核',lines:[{account:'1002 银行存款',debit:10},{account:'4001 实收资本',credit:10}]});
  assert.throws(()=>voucherAction(s,['JV'],'approve',reviewer),/制单与审核/);
  assert.throws(()=>voucherAction(s,['JV'],'approve',{...reviewer,id:'other',scope:'另一法人'}),/组织或仓库/);
});
test('warehouse headers cannot bypass scope with a blank line location, including target tanks',()=>{
  const s=seed(modules),id='TANK-202609-0001',d=s.docs[id];d.fields['来源罐']='原料库 A-01';d.fields['目标罐']='B库 02';d.lines[0].location='';d.lines[0].batch='RM20260901';d.lines[0].qty=1;d.lines[0].actual=1;d.status='已批准';
  assert.throws(()=>command(s,modules,id,'execute',{...executor,warehouses:['原料库']}),/授权组织或仓库范围/);
  assert.equal(s.batches[0].qty,500);
  d.fields['目标罐']='原料库 A-02';freezeTankCheckForTest(d);const done=command(s,modules,id,'execute',{...executor,warehouses:['原料库']});assert.equal(done.batches.at(-1).location,'原料库 A-02');assert.equal(done.batches.at(-1).qty,1);
});
test('a creator can request a transformation without execute rights and cannot execute it',()=>{
  const actor={...maker,operations:['read','create'],modules:['STK'],warehouses:['原料库']};
  let prepared=seed(modules),request=0;const draft=configurationCommand(prepared,'draft',{type:'warehouse',key:'AUTH-SIM',name:'SIM授权测试正常库位',org:prepared.organization,effective:'2026-09-01',content:{code:'AUTH-SIM',name:'SIM授权测试库',locations:['原料库 A-02'],quarantineLocations:[],owner:'本法人'},sourceKind:'演示资料',evidence:'原授权职责分离测试所需正常库位',requestId:'AUTH-WH-'+ ++request},users[4]);prepared=draft.s;
  for(const action of ['simulate','submit','approve','publish'])prepared=configurationCommand(prepared,action,{id:draft.id,editRevision:prepared.configuration.find(r=>r.id===draft.id).editRevision,requestId:'AUTH-WH-'+ ++request},action==='approve'?reviewer:users[4]).s;
  let s=warehouseAction(prepared,'request',{requestId:'CREATE-ONLY',date:'2026-09-30',inputs:[{batch:'RM20260901',qty:1}],outputs:[{batch:'NEW',qty:1,location:'原料库 A-02'}],reason:'授权职责分离'},actor);
  const id=s.stockTransformations.at(-1).id;assert.equal(s.stockTransformations.at(-1).status,'待审核');s=warehouseAction(s,'approve',{id},reviewer);assert.throws(()=>warehouseAction(s,'execute',{id},actor),/不允许执行/);
  s=warehouseAction(s,'execute',{id},executor);assert.equal(s.batches.at(-1).qty,1);
});
test('ledger-only permission retains authorized source dependencies without granting receipt actions',()=>{
  const s=seed(modules);s.openingLedger=[];
  const source=s.docs['RCV-202609-0001'];source.fields={};source.lines=[{id:'A',batch:'RM20260901',location:'原料库 A-01'}];
  s.vouchers=[{id:'JV-SCOPE',org:s.organization,period:'2026-09',source:source.id,status:'已记账',type:'采购暂估',lines:[{account:'1403 原材料',debit:137.45,credit:0},{account:'220201 应付暂估',debit:0,credit:137.45}]}];
  const actor={...maker,modules:['LEDGER'],warehouses:['原料库'],operations:['read','export']};
  assert.throws(()=>requireAccess(s,actor,'read',source,'RCV'),/没有该功能授权/);
  const report=financeAction(s,'report',{period:'2026-09',name:'授权来源测试'},actor).reportSnapshots.at(-1);assert.equal(report.values.balanceSheet.find(r=>r.id==='A').amount,13745);
});
