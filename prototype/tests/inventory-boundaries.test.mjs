import {withReceiptEvidence} from './helpers/receipt-fixture.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {seed,save,command,users,remaining} from '../src/erp-store.mjs';
import {inventoryMove,takeBatchValue,stockControl} from '../src/domain/inventory.mjs';
import {configAction,ruleAt} from '../src/domain/configuration.mjs';
import {navigationGroups,extraPages} from '../src/navigation.mjs';
const modules=JSON.parse(fs.readFileSync(new URL('../src/modules.json',import.meta.url)));
const [maker,reviewer,executor]=users;
const cmd=(s,id,type,user=executor)=>command(s,modules,id,type,user);
const approve=(s,id)=>{let next=cmd(withReceiptEvidence(s,modules,id),id,'submit',maker);while(next.docs[id].status==='待审核'){const plan=next.docs[id].approvalPlan;next=cmd(next,id,'approve',users.find(user=>user.id===plan.steps[plan.index]));}return next;};
const supplierConfirmed=(s,id)=>{
 const order=s.docs[id];if(order?.code!=='PO'||order.orderDispatch)return s;
 s=cmd(s,id,'sendPO',executor);
 return command(s,modules,id,'confirmPO',executor,{confirmedDate:order.fields['承诺交期'],quantities:Object.fromEntries(order.lines.map(line=>[line.id,Number(line.qty)]))});
};
test('T02: three 25kg bags can be received as 75kg with equivalent pricing and no false source remainder',()=>{
  let s=seed(modules),po='PO-202609-0001';s=save(s,modules,po,{lines:[{...s.docs[po].lines[0],qty:3,unit:'袋',price:500}]},maker);s=supplierConfirmed(approve(s,po),po);s=cmd(s,po,'execute');
  const receipt=Object.values(s.docs).find(d=>d.code==='RCV'&&d.source===po).id;
  s=save(s,modules,receipt,{fields:{毛重:100,皮重:25},lines:[{...s.docs[receipt].lines[0],qty:75,unit:'kg',price:20}]},maker);
  s=approve(s,receipt);assert.equal(s.docs[receipt].lines[0].unitFactor,1);s=cmd(s,receipt,'execute');
  assert.equal(s.batches.at(-1).qty,75);assert.equal(s.batches.at(-1).cost,150000);assert.equal(remaining(s,s.docs[po])[0].remaining,0);
});
test('T02: same material in 25kg and 20kg bags keeps each source line, version, stock and value distinct',()=>{
 let s=seed(modules),po='PO-202609-0001',old=ruleAt(s,'unit','葡萄糖:袋');
 const made=configAction(s,'draft',{type:'unit',key:'葡萄糖:袋:20kg/袋',name:'葡萄糖 20kg/袋',effective:'2026-10-01',content:{...old.content,packageSpec:'20kg/袋',factor:20}},users[4]);s=made.s;
 for(const [action,user] of [['simulate',users[4]],['submit',users[4]],['approve',reviewer],['publish',users[4]]])s=configAction(s,action,{id:made.id,sample:{qty:1}},user).s;
 const basis=s.docs[po].lines[0];
 s=save(s,modules,po,{fields:{业务日期:'2026-10-02',期间:'2026-10'},lines:[{...basis,id:'L1',item:'葡萄糖',spec:'食品级',unit:'袋',packageSpec:'25kg/袋',qty:1,price:500},{...basis,id:'L2',item:'葡萄糖',spec:'食品级',unit:'袋',packageSpec:'20kg/袋',qty:1,price:400}]},maker);
 s=supplierConfirmed(approve(s,po),po);
 assert.deepEqual(s.docs[po].lines.map(line=>[line.packageSpec,line.unitFactor,line.unitRule]),[['25kg/袋',25,old.id],['20kg/袋',20,made.id]]);
 s=command(s,modules,po,'execute',executor,{quantities:{L1:1,L2:1},requestId:'T02-TWO-PACKAGES'});
 const receipt=Object.values(s.docs).find(d=>d.code==='RCV'&&d.source===po);
 assert.deepEqual(receipt.transferAllocation.lines.map(row=>[row.sourceLine,row.qty]),[['L1',25],['L2',20]]);
 const changed=save(s,modules,receipt.id,{lines:[{...receipt.lines[0],packageSpec:'20kg/袋',price:400},{...receipt.lines[1]}]},maker);
 assert.throws(()=>cmd(changed,receipt.id,'submit',maker),/收货包装规格必须承接来源订单/);
 s=approve(s,receipt.id);s=cmd(s,receipt.id,'execute');
 const batches=s.batches.filter(batch=>batch.originReceipt===receipt.id);
 assert.deepEqual(batches.map(batch=>batch.qty),[25,20]);
 assert.deepEqual(batches.map(batch=>batch.cost),[50000,40000]);
 assert.deepEqual(batches.map(batch=>[batch.packageSpec,batch.packageRule,batch.packageVersion]),[['25kg/袋',old.id,1],['20kg/袋',made.id,1]]);
 assert.equal(s.estimates.find(row=>row.source===receipt.id).amount,90000);
 assert.deepEqual(remaining(s,s.docs[po]).map(line=>line.remaining),[0,0]);
});
test('X snapshot: count 98 against snapshot 100, later issue 20, adjusts current stock from 80 to 78',()=>{
  let s=seed(modules),b=s.batches[0],count='COUNT-202609-0001';Object.assign(b,{qty:100,cost:100000,ranges:[{start:0,end:100}],rangeEnd:100});
  s=save(s,modules,count,{lines:[{id:'L1',batch:b.id,item:b.item,book:100,actual:98,reason:'原时点实盘差异'}]},maker);s=approve(s,count);b=s.batches[0];
  takeBatchValue(b,20);inventoryMove(s,{id:'LATER-ISSUE',org:s.organization,date:'2026-09-26',fields:{}},b,-20,'其他出库');
  s=cmd(s,count,'execute');assert.equal(s.batches[0].qty,78);assert.equal(s.batches[0].cost,78000);assert.equal(s.docs[count].lines[0].adjustedQty,-2);
  const v=s.vouchers.at(-1);assert.equal(v.lines[0].account,'6602 管理费用');assert.equal(v.lines[0].debit,20);assert.equal(v.lines[1].account,'1403 原材料');assert.equal(v.lines[1].credit,20);
});
test('F-06: count variance follows the batch account even when the finished product has a raw-material-like name',()=>{
  let s=seed(modules),b=s.batches[0],count='COUNT-202609-0001';Object.assign(b,{item:'葡萄糖',account:'1405 库存商品',qty:100,cost:100000,ranges:[{start:0,end:100}],rangeEnd:100});
  s=save(s,modules,count,{lines:[{id:'L1',batch:b.id,item:b.item,book:100,actual:98,reason:'成品复盘短少'}]},maker);s=cmd(approve(s,count),count,'execute');
  const voucher=s.vouchers.at(-1);assert.equal(voucher.lines.find(line=>line.credit>0).account,'1405 库存商品');assert.equal(voucher.lines.find(line=>line.debit>0).account,'6602 管理费用');
});
test('T03: full-batch concession retains independent manual hold reasons',()=>{
  let s=seed(modules),id='MRB-202609-0001';s=stockControl(s,{batch:'RM20260901',start:0,qty:50,reason:'包装复核'},executor);
  s=save(s,modules,id,{fields:{批次:'RM20260901',处置数量:500,处置方式:'让步',限定客户:'华北食品配料有限公司',让步安全结论:'不涉及禁售安全问题',风险依据:'TEST 让步风险评估'}},maker); /* WP-FIX QA-01 */ s=cmd(approve(s,id),id,'execute');
  assert.equal(s.batches[0].quality,'让步放行');assert.equal(s.batches[0].freeze,50);assert.equal(s.holds.filter(h=>h.active).length,1);
});
test('all 59 original modules and dedicated workspaces, including the MIG replacement, appear once in navigation',()=>{
  const actual=navigationGroups.flatMap(g=>g.codes),expected=[...new Set([...modules.map(m=>m.code),...Object.keys(extraPages)])];
  assert.equal(new Set(actual).size,actual.length);assert.deepEqual([...actual].sort(),expected.sort());
  assert.deepEqual(navigationGroups.map(g=>g.name),['采购管理','生产管理','质量管理','仓储管理','销售管理','财务管理','管理配置']);
});
