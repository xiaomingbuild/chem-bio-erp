import test from 'node:test';
import {withSimVoucherAccounts} from './helpers/voucher-accounts-fixture.mjs';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {seed,users,command} from '../src/erp-store.mjs';
import {cents,lineAmount,allocate,pairJournal} from '../src/domain/core.mjs';
import {quantityFactor,configAction,ruleAt,snapshotUnits,configurationImpact,initializeDomain} from '../src/domain/configuration.mjs';
import {stockControl,inventoryStatus,inventoryMove,materialTrace,shipmentAssociations} from '../src/domain/inventory.mjs';
const modules=JSON.parse(fs.readFileSync(new URL('../src/modules.json',import.meta.url),'utf8'));
const [maker,reviewer,executor,,admin]=users;

test('existing domain state receives the MRB approval route migration exactly once',()=>{
 const s=seed(modules);s.configuration=s.configuration.filter(row=>!(row.type==='approval'&&row.key==='MRB'));
 initializeDomain(s);initializeDomain(s);
 const routes=s.configuration.filter(row=>row.type==='approval'&&row.key==='MRB');
 assert.equal(routes.length,1);assert.deepEqual(routes[0].content.steps,['u2','u4']);
});

test('decimal cents, fractional unit prices and negative rounding are deterministic',()=>{
  assert.equal(cents('1.005'),101); assert.equal(cents('-1.005'),-101);
  assert.equal(lineAmount('0.125','19.96'),250);
  assert.equal(lineAmount('125','20','7.2'),1800000);
  assert.deepEqual(allocate(100,[1,1,1]),[33,34,33]);
  assert.deepEqual(allocate(-100,[1,1,1]),[-33,-34,-33]);
  assert.throws(()=>lineAmount('bad',20),/数字/);
});
test('T02: packaging conversion is material-specific and submitted lines keep the applied version',()=>{
  let s=seed(modules);
  assert.equal(quantityFactor(s,'葡萄糖','袋').factor,25);
  assert.equal(quantityFactor(s,'生物多糖B','袋').factor,20);
  assert.throws(()=>quantityFactor(s,'未建档原料','袋'),/没有有效/);
  const d={date:'2026-09-30',org:s.organization,lines:[{item:'生物多糖B',unit:'袋',qty:7}]};snapshotUnits(s,d);
  assert.equal(d.lines[0].unitFactor,20);
  const original=ruleAt(s,'unit','生物多糖B:袋');
  let result=configAction(s,'draft',{id:original.id,name:'生物多糖B 22kg/袋',effective:'2026-10-01',content:{...original.content,packageSpec:'22kg/袋',factor:22}},admin);s=result.s;
  const id=result.id;
  s=configAction(s,'simulate',{id,sample:{qty:7}},admin).s;
  assert.match(s.configuration.find(r=>r.id===id).simulation.result,/154/);
  s=configAction(s,'submit',{id},admin).s;
  assert.throws(()=>configAction(s,'approve',{id},admin),/独立审核/);
  s=configAction(s,'approve',{id},reviewer).s;
  assert.throws(()=>configAction(s,'publish',{id,simulateFailure:true},admin),/发布失败/);
  assert.equal(quantityFactor(s,'生物多糖B','袋','2026-10-02').factor,20);
  s=configAction(s,'publish',{id},admin).s;
  assert.equal(quantityFactor(s,'生物多糖B','袋','2026-09-30').factor,20);
  assert.equal(quantityFactor(s,'生物多糖B','袋','2026-10-02').factor,22);
  assert.equal(d.lines[0].unitFactor,20);
});
test('T02: two bag specifications for one material require an explicit versioned choice',()=>{
 let s=seed(modules),old=ruleAt(s,'unit','葡萄糖:袋');
 const made=configAction(s,'draft',{type:'unit',key:'葡萄糖:袋:20kg/袋',name:'葡萄糖 20kg/袋',effective:'2026-10-01',content:{...old.content,packageSpec:'20kg/袋',factor:20}},admin);s=made.s;
 for(const [action,user] of [['simulate',admin],['submit',admin],['approve',reviewer],['publish',admin]])s=configAction(s,action,{id:made.id,sample:{qty:2}},user).s;
 assert.equal(quantityFactor(s,'葡萄糖','袋','2026-09-30',s.organization).factor,25);
 assert.throws(()=>quantityFactor(s,'葡萄糖','袋','2026-10-02',s.organization),/多种袋装规格/);
 assert.equal(quantityFactor(s,'葡萄糖','袋','2026-10-02',s.organization,'25kg/袋').factor,25);
 assert.equal(quantityFactor(s,'葡萄糖','袋','2026-10-02',s.organization,'20kg/袋').factor,20);
 assert.equal(quantityFactor(s,'生物多糖B','袋','2026-10-02',s.organization).factor,20);
 assert.throws(()=>quantityFactor(s,'葡萄糖','袋','2026-10-02',s.organization,'30kg/袋'),/没有有效/);
 const oldLine={date:'2026-09-30',org:s.organization,lines:[{item:'葡萄糖',unit:'袋',qty:2}]};snapshotUnits(s,oldLine);
  const newLine={date:'2026-10-02',org:s.organization,lines:[{item:'葡萄糖',unit:'袋',packageSpec:'20kg/袋',qty:2}]};snapshotUnits(s,newLine);
  assert.deepEqual([oldLine.lines[0].unitFactor,oldLine.lines[0].packageSpec,newLine.lines[0].unitFactor,newLine.lines[0].packageSpec],[25,'25kg/袋',20,'20kg/袋']);
  assert.notEqual(oldLine.lines[0].unitRule,newLine.lines[0].unitRule);
  s.docs['PO-T02-NEW']={...s.docs['PO-202609-0001'],id:'PO-T02-NEW',status:'草稿',date:'2026-10-02',lines:[{id:'L1',...newLine.lines[0]}]};
  assert.ok(configurationImpact(s,s.configuration.find(rule=>rule.id===made.id)).open.includes('PO-T02-NEW'));
  s.docs['PO-T02-UNRESOLVED']={...s.docs['PO-202609-0001'],id:'PO-T02-UNRESOLVED',status:'草稿',date:'2026-10-02',lines:[{id:'L1',item:'葡萄糖',unit:'袋',qty:1,packageSpec:''}]};
  assert.ok(configurationImpact(s,s.configuration.find(rule=>rule.id===made.id)).open.includes('PO-T02-UNRESOLVED'));
  const wrong=configAction(s,'draft',{type:'unit',key:'葡萄糖:袋:25kg/袋',name:'错误标称',effective:'2026-10-01',content:{...old.content,packageSpec:'25kg/袋',factor:20}},admin);
  assert.throws(()=>configAction(wrong.s,'simulate',{id:wrong.id},admin),/标称重量/);
  const duplicate=configAction(s,'draft',{type:'unit',key:'葡萄糖:袋:25kg/袋',name:'重复规格',effective:'2026-10-01',content:{...old.content,packageSpec:'25kg/袋',factor:25}},admin);
  assert.throws(()=>configAction(duplicate.s,'simulate',{id:duplicate.id},admin),/已有有效换算规则/);
  const alias=configAction(s,'draft',{type:'unit',key:'葡萄糖:袋:025kg/袋',name:'别名规格',effective:'2026-10-01',content:{...old.content,packageSpec:'025kg/袋',factor:25}},admin);
  assert.throws(()=>configAction(alias.s,'simulate',{id:alias.id},admin),/标准写法/);
  const invalidDate=configAction(s,'draft',{type:'unit',key:'葡萄糖:袋:30kg/袋',name:'非法日期',effective:'2026-02-30',content:{...old.content,packageSpec:'30kg/袋',factor:30}},admin);
  assert.throws(()=>configAction(invalidDate.s,'simulate',{id:invalidDate.id},admin),/业务日期不存在/);
});
test('T02: a September kg order with a locked bag promise appears in an October rule change impact',()=>{
  let s=seed(modules),old=ruleAt(s,'unit','葡萄糖:袋');
  const open=s.docs['PO-202609-0001'];
  open.status='已批准';open.lines=[{...open.lines[0],item:'葡萄糖',unit:'kg',qty:100,packageSpec:'25kg/袋',packageRule:old.id,packageVersion:old.version}];
  const made=configAction(s,'draft',{id:old.id,effective:'2026-10-01',content:{...old.content,packageSpec:'26kg/袋',factor:26}},admin);
  assert.ok(configurationImpact(made.s,made.s.configuration.find(rule=>rule.id===made.id)).open.includes(open.id));
});
test('T03: overlapping holds form a union and releasing one reason retains the other',()=>{
  let s=seed(modules);const batch='RM20260901';
  s=stockControl(s,{batch,start:0,qty:100,reason:'待复验'},executor);
  s=stockControl(s,{batch,start:50,qty:100,reason:'包装异常'},executor);
  assert.equal(s.batches[0].freeze,150);
  s=stockControl(s,{batch,action:'release',hold:s.holds[0].id,reason:'复验通过'},reviewer);
  assert.equal(s.batches[0].freeze,100);
  inventoryMove(s,{id:'TEST-ISSUE',date:'2026-09-30',org:s.organization,fields:{}},s.batches[0],-25,'生产发料');
  assert.equal(s.batches[0].qty,475);
  assert.equal(s.batches[0].freeze,100);
  assert.equal(inventoryStatus(s,s.batches[0]).available,375);
  assert.throws(()=>inventoryMove(s,{id:'OVER',date:'2026-09-30',fields:{}},s.batches[0],-376,'生产发料'),/冻结/);
});
test('T03: releasing a hold retains customer and expiry restrictions on a concession batch',()=>{
  let s=seed(modules),b=s.batches[0];
  b.quality='让步放行';b.customer='华北食品配料有限公司';b.expires='2026-10-01';
  s=stockControl(s,{batch:b.id,start:0,qty:100,reason:'待复验'},executor);
  s=stockControl(s,{batch:b.id,start:50,qty:100,reason:'包装异常'},executor);
  const first=s.holds[0].id;
  assert.equal(inventoryStatus(s,s.batches[0],b.customer,'2026-09-30').frozen,150);
  s=stockControl(s,{batch:b.id,action:'release',hold:first,reason:'复验通过'},reviewer);
  assert.equal(inventoryStatus(s,s.batches[0],b.customer,'2026-09-30').frozen,100);
  assert.equal(inventoryStatus(s,s.batches[0],'其他客户','2026-09-30').available,0);
  assert.equal(inventoryStatus(s,s.batches[0],b.customer,'2026-10-02').available,0);
  assert.equal(s.holds.filter(h=>h.active&&h.batch===b.id).length,1);
  assert.throws(()=>stockControl(s,{batch:b.id,action:'release',hold:first,reason:'重复解除'},reviewer),/有效冻结记录/);
});
test('T03: retrying one freeze request is idempotent and cannot be replayed after release',()=>{
  let s=seed(modules),request={batch:'RM20260901',start:0,qty:50,reason:'包装待复核',source:'HOLD-REQUEST-T03'};
  s=stockControl(s,request,executor);const accepted=s;
  assert.equal(stockControl(s,request,executor),accepted);
  assert.equal(s.holds.length,1);
  assert.throws(()=>stockControl(s,{...request,qty:60},executor),/同一冻结请求/);
  s=stockControl(s,{batch:request.batch,action:'release',hold:s.holds[0].id,reason:'复核通过'},reviewer);
  assert.throws(()=>stockControl(s,request,executor),/控制已解除/);
});
test('T03: multi-range freeze retries compare normalized ranges without losing request identity',()=>{
  let s=seed(modules);
  const request={batch:'RM20260901',ranges:[{start:100,end:120},{start:0,end:20}],reason:'抽检隔离',source:'HOLD-MULTI-T03'};
  s=stockControl(s,request,executor);const accepted=s;
  assert.equal(stockControl(s,{...request,ranges:[...request.ranges].reverse()},executor),accepted);
  assert.throws(()=>stockControl(s,{...request,ranges:[{start:0,end:20},{start:100,end:125}]},executor),/同一冻结请求/);
  assert.throws(()=>stockControl(s,{...request,ranges:[{start:0,end:20},{start:100,end:120},{start:140,end:140}]},executor),/冻结范围无效/);
});
test('T09: shared customer and shared upstream do not pull unrelated siblings into batch trace',()=>{
  const s=seed(modules);s.batches.push({id:'OTHER',item:'生物多糖A',qty:10,quality:'已放行',cost:100});
  s.genealogy.push({from:'FG20260901',to:'同一客户',qty:5},{from:'OTHER',to:'同一客户',qty:5},{from:'RM20260901',to:'OTHER',qty:10});
  s.docs['SHIP-A']={id:'SHIP-A',code:'SHIP',status:'已完成',date:'2026-09-28',fields:{客户:'同一客户',销售订单:'SO-A'},lines:[{id:'L1',batch:'FG20260901',qty:5,weight:5}]};
  s.docs['SHIP-B']={id:'SHIP-B',code:'SHIP',status:'已完成',date:'2026-09-29',fields:{客户:'同一客户',销售订单:'SO-B'},lines:[{id:'L1',batch:'OTHER',qty:5,weight:5}]};
  const rows=materialTrace(s,'FG20260901');
  assert.equal(rows.length,1);assert.equal(rows[0].from,'RM20260901');assert.equal(rows[0].to,'FG20260901');
  assert.equal(materialTrace(s,'RM20260901').length,2);
  assert.deepEqual(shipmentAssociations(s,'FG20260901').map(r=>[r.shipment,r.customer,r.qty]),[['SHIP-A','同一客户',5]]);
  assert.deepEqual(shipmentAssociations(s,'OTHER').map(r=>r.shipment),['SHIP-B']);
});
test('T12: negative adjustments reverse debit/credit direction and are idempotent',()=>{
  // WP-FIX CLOSE-ui-p2-2（因规则变更更新夹具）：测试专用凭证类型“价差”须先发布凭证科目配置（Q11）。
  const s=withSimVoucherAccounts(seed(modules),{价差:['1403 原材料','220201 应付暂估']}),d={id:'ADJ-1',date:'2026-09-30',org:s.organization,maker:maker.id,fields:{}};
  const voucher=pairJournal(s,d,-12500,'价差','1403 原材料','220201 应付暂估');
  assert.equal(voucher.lines[0].account,'220201 应付暂估');assert.equal(voucher.lines[0].debit,125);
  assert.equal(voucher.lines[1].account,'1403 原材料');assert.equal(voucher.lines[1].credit,125);
  pairJournal(s,d,-12500,'价差','1403 原材料','220201 应付暂估');assert.equal(s.vouchers.length,1);
});
test('T19/T22: cyclic routing, admin financial grants and unreviewed publication are rejected',()=>{
  let s=seed(modules),x=configAction(s,'draft',{type:'approval',key:'test',name:'测试路由',content:{steps:['u2','u2'],threshold:0,makerCannotReview:true}},admin);s=x.s;
  assert.throws(()=>configAction(s,'simulate',{id:x.id},admin),/循环/);
  assert.throws(()=>configAction(s,'publish',{id:x.id},admin),/独立批准/);
  x=configAction(s,'draft',{type:'permission',key:'admin',name:'错误授权',content:{user:'u5',role:'系统管理员',scope:s.organization,operations:['付款']}},admin);
  assert.throws(()=>configAction(x.s,'simulate',{id:x.id},admin),/不能自授/);
});
