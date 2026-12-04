import {accountingPartnerReference,withAccountingPartners} from './accounting-fixtures.mjs';
const seed=(...args)=>withAccountingPartners(accountingBaseseed(...args),[["供应商A", "供应商"]]);
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {seed as accountingBaseseed,users,command,save} from '../src/erp-store.mjs';
import {warehouseAction} from '../src/domain/warehouse.mjs';
import {quantityFactor,validateConfiguration} from '../src/domain/configuration.mjs';
import {materialTrace,holdStock,inventoryStatus,inventoryMove} from '../src/domain/inventory.mjs';
import {prepareStock} from '../src/domain/inventory.mjs';
import {registerPurchaseInvoice,invoiceMatchAction} from '../src/domain/purchasing.mjs';
import {closingChecks} from '../src/domain/ledger.mjs';
import {withInvoiceTolerance} from './helpers/invoice-tolerance-fixture.mjs';
const modules=JSON.parse(fs.readFileSync(new URL('../src/modules.json',import.meta.url)));
const [maker,reviewer,executor]=users;
function requestAndExecute(s,p){s=warehouseAction(s,'request',p,maker);const id=s.stockTransformations.at(-1).id;s=warehouseAction(s,'approve',{id},reviewer);return {s:warehouseAction(s,'execute',{id},executor),id};}
test('T08: two source batches merge then split into three packaging batches, conserving quantity, value and origins',()=>{
  let s=seed(modules);s.batches=[{id:'A',item:'葡萄糖',qty:100,cost:10001,org:s.organization,location:'原料库 A-01',quality:'已放行',freeze:0},{id:'B',item:'葡萄糖',qty:50,cost:5002,org:s.organization,location:'原料库 A-01',quality:'已放行',freeze:0}];
  s=requestAndExecute(s,{requestId:'MERGE',date:'2026-09-30',inputs:[{batch:'A',qty:100},{batch:'B',qty:50}],outputs:[{batch:'M',qty:150,location:'原料库 A-01'}],reason:'同规格批次合批'}).s;
  const result=requestAndExecute(s,{requestId:'SPLIT',date:'2026-09-30',inputs:[{batch:'M',qty:150}],outputs:[{batch:'P1',qty:40,location:'原料库 A-01'},{batch:'P2',qty:60,location:'原料库 A-01'},{batch:'P3',qty:50,location:'原料库 A-01'}],reason:'按订单包装'});s=result.s;
  assert.deepEqual(s.batches.slice(-3).map(b=>b.cost),[4001,6001,5001]);assert.equal(s.batches.reduce((n,b)=>n+b.cost,0),15003);assert.equal(s.batches.reduce((n,b)=>n+b.qty,0),150);
  const edges=materialTrace(s,'P2');assert.deepEqual(edges.map(e=>[e.from,e.to,e.qty]),[['A','M',100],['B','M',50],['M','P2',60]]);
  const again=warehouseAction(s,'execute',{id:result.id},executor);assert.equal(again.moves.length,s.moves.length);assert.equal(again.stockValueChanges.length,s.stockValueChanges.length);
});
test('T08: packaging outputs carry the effective bag rule and whole-bag counts without inheriting one merged source identity',()=>{
  let s=seed(modules);const rule=quantityFactor(s,'葡萄糖','袋','2026-09-30',s.organization,'25kg/袋');
  s.batches=[
    {id:'A',item:'葡萄糖',qty:100,cost:10001,org:s.organization,location:'原料库 A-01',quality:'已放行',freeze:0,packageSpec:'25kg/袋',packageRule:rule.rule,packageVersion:rule.version,originReceipt:'RCV-A',originLine:'L1',parent:'RETURN-ORIGINAL'},
    {id:'B',item:'葡萄糖',qty:50,cost:5002,org:s.organization,location:'原料库 A-01',quality:'已放行',freeze:0,originReceipt:'RCV-B',originLine:'L1'}
  ];
  s=requestAndExecute(s,{requestId:'MERGE-PACK',date:'2026-09-30',inputs:[{batch:'A',qty:100},{batch:'B',qty:50}],outputs:[{batch:'M',qty:150,location:'原料库 A-01'}],reason:'同物料合批后重新包装'}).s;
  const middle=s.batches.find(b=>b.id==='M');
  assert.equal(middle.packageSpec,'');assert.equal(middle.originReceipt,undefined);assert.equal(middle.parent,undefined);assert.equal(middle.date,'2026-09-30');
  assert.throws(()=>warehouseAction(s,'request',{requestId:'WRONG-PACK',date:'2026-09-30',inputs:[{batch:'M',qty:150}],outputs:[{batch:'P1',qty:40,location:'原料库 A-01',packageSpec:'25kg/袋'},{batch:'P2',qty:60,location:'原料库 A-01',packageSpec:'25kg/袋'},{batch:'P3',qty:50,location:'原料库 A-01',packageSpec:'25kg/袋'}],reason:'错误非整袋量'},maker),/整袋数量/);
  assert.throws(()=>warehouseAction(s,'request',{requestId:'BACKDATE',date:'2026-09-29',inputs:[{batch:'M',qty:150}],outputs:[{batch:'P1',qty:150,location:'原料库 A-01',packageSpec:'25kg/袋'}],reason:'倒填包装日期'},maker),/合批拆包装日期不能早于/);
  const split=requestAndExecute(s,{requestId:'SPLIT-PACK',date:'2026-09-30',inputs:[{batch:'M',qty:150}],outputs:['P1','P2','P3'].map(batch=>({batch,qty:50,location:'原料库 A-01',packageSpec:'25kg/袋'})),reason:'按25kg袋装拆成三个包装批'});s=split.s;
  for(const id of ['P1','P2','P3']){
    const b=s.batches.find(row=>row.id===id);
    assert.equal(b.qty,50);assert.equal(b.packageSpec,'25kg/袋');assert.equal(b.packageCount,2);
    assert.equal(b.packageRule,rule.rule);assert.equal(b.packageVersion,rule.version);
    assert.equal(b.originReceipt,undefined);
  }
  assert.equal(s.batches.reduce((total,b)=>total+b.qty,0),150);
  assert.equal(s.batches.reduce((total,b)=>total+b.cost,0),15003);
  assert.deepEqual(s.stockTransformations.at(-1).outputResults.map(row=>row.packageCount),[2,2,2]);
});
test('T08: an invoice variance dated after a proposed split blocks backdating at request and execution',()=>{
  let s=withInvoiceTolerance(seed(modules),{netCents:1000000,taxCents:1000000,basis:'TEST-仓储价差倒填演练批准口径'}),org=s.organization;
  const supplierReference=accountingPartnerReference(s,'供应商A','供应商');
  const receipt={id:'IA-R',code:'RCV',status:'已完成',org,date:'2026-09-25',fields:{供应商:'供应商A',币种:'CNY',汇率:1},lines:[{id:'L1',batch:'IA-B',item:'葡萄糖',unit:'kg',qty:100,price:20,receiptValue:200000}],...supplierReference};
  s.docs[receipt.id]=receipt;
  const batch={id:'IA-B',item:'葡萄糖',unit:'kg',qty:100,cost:200000,quality:'已放行',org,location:'原料库 A-01',date:receipt.date,originReceipt:receipt.id,originLine:'L1'};
  s.batches.push(batch);prepareStock(s,batch);
  s.estimates.push({id:'IA-E',source:receipt.id,supplier:'供应商A',amount:200000,open:200000,org,date:receipt.date,...supplierReference});
  const ap={id:'IA-AP',code:'AP',org,date:'2026-09-30',maker:maker.id,fields:{发票号:'IA-PI',供应商:'供应商A',币种:'CNY',汇率:1},lines:[{id:'L1',item:'葡萄糖',unit:'kg',qty:100,price:21,tax:0}],...supplierReference};
  s.docs[ap.id]=ap;
  const invoice=registerPurchaseInvoice(s,ap);
  const payload={requestId:'IA-TRANSFORM',date:'2026-09-29',inputs:[{batch:'IA-B',qty:100}],outputs:[{batch:'IA-OUT',qty:100,location:'原料库 A-01'}],reason:'发票价差前拟拆包'};
  let pending=warehouseAction(s,'request',payload,maker);
  pending=warehouseAction(pending,'approve',{id:pending.stockTransformations.at(-1).id},reviewer);
  const matched=invoiceMatchAction(pending,{invoice:invoice.id,date:'2026-09-30',requestId:'IA-MATCH',allocations:[{invoiceLine:'L1',receipt:'IA-R',receiptLine:'L1',qty:100}]},maker);
  assert.equal(matched.batches.find(b=>b.id==='IA-B').cost,210000);
  assert.ok(matched.stockValueChanges.some(e=>e.batch==='IA-B'&&e.date==='2026-09-30'));
  const unchanged=JSON.stringify(matched);
  assert.throws(()=>warehouseAction(matched,'request',{...payload,requestId:'IA-LATE-REQUEST'},maker),/合批拆包装日期不能早于/);
  assert.throws(()=>warehouseAction(matched,'execute',{id:matched.stockTransformations.at(-1).id},executor),/合批拆包装日期不能早于/);
  assert.equal(JSON.stringify(matched),unchanged);
  assert.equal(matched.batches.some(b=>b.id==='IA-OUT'),false);
});
test('T08: approved packaging request rejects a changed rule version before stock moves',()=>{
  let s=seed(modules);s.batches=[{id:'A',item:'葡萄糖',qty:50,cost:5000,org:s.organization,location:'原料库 A-01',quality:'已放行',freeze:0}];
  s=warehouseAction(s,'request',{requestId:'PACK-VERSION',date:'2026-09-30',inputs:[{batch:'A',qty:50}],outputs:[{batch:'P1',qty:50,location:'原料库 A-01',packageSpec:'25kg/袋'}],reason:'包装规则快照'},maker);
  const id=s.stockTransformations.at(-1).id,ruleId=s.stockTransformations.at(-1).payload.outputs[0].packageRule;
  s=warehouseAction(s,'approve',{id},reviewer);
  s.configuration.find(rule=>rule.id===ruleId).version+=1;
  const before=JSON.stringify(s);
  assert.throws(()=>warehouseAction(s,'execute',{id},executor),/包装规格规则版本已变化/);
  assert.equal(JSON.stringify(s),before);
});
test('T08: 0.3 kg can be packed into three 0.1 kg bags under a valid rule',()=>{
  let s=seed(modules),org=s.organization;
  const rule={id:'IA-UNIT-01',type:'unit',key:'葡萄糖:袋:0.1kg/袋',name:'葡萄糖 0.1kg袋',version:1,status:'有效',effective:'2026-09-01',org,content:{item:'葡萄糖',unit:'袋',packageSpec:'0.1kg/袋',base:'kg',factor:0.1,precision:6}};
  validateConfiguration(s,rule);s.configuration.push(rule);
  s.batches=[{id:'IA-B',item:'葡萄糖',qty:0.3,cost:30,org,location:'原料库 A-01',quality:'已放行',freeze:0,date:'2026-09-25'}];
  s=requestAndExecute(s,{requestId:'IA-SMALL-BAG',date:'2026-09-30',inputs:[{batch:'IA-B',qty:0.3}],outputs:[{batch:'IA-P',qty:0.3,location:'原料库 A-01',packageSpec:'0.1kg/袋'}],reason:'0.3kg分成三袋0.1kg'}).s;
  const output=s.batches.find(b=>b.id==='IA-P');
  assert.equal(output.packageCount,3);assert.equal(output.qty,0.3);assert.equal(output.cost,30);
});
test('T08: customer-specific packaging preserves a requested restriction and rejects a different source customer',()=>{
  let s=seed(modules);s.batches=[{id:'IA-B',item:'葡萄糖',qty:50,cost:5000,org:s.organization,location:'原料库 A-01',quality:'已放行',freeze:0}];
  const payload={requestId:'IA-CUST',date:'2026-09-30',customer:'华北食品配料有限公司',inputs:[{batch:'IA-B',qty:50}],outputs:[{batch:'IA-P',qty:50,location:'原料库 A-01',packageSpec:'25kg/袋'}],reason:'为华北客户定向包装'};
  s=requestAndExecute(s,payload).s;
  const output=s.batches.find(b=>b.id==='IA-P');
  assert.equal(output.customer,payload.customer);
  assert.equal(inventoryStatus(s,output,'其他客户').available,0);
  assert.equal(inventoryStatus(s,output,payload.customer).available,50);
  assert.throws(()=>warehouseAction(s,'request',{...payload,requestId:'IA-CUST-OTHER',customer:'其他客户',inputs:[{batch:'IA-P',qty:50}],outputs:[{batch:'IA-P2',qty:50,location:'原料库 A-01'}]},maker),/客户限制|可用库存/);
});
test('T08: independently approved parallel requests can be cancelled after one consumes the source',()=>{
  let s=seed(modules);s.batches=[{id:'IA-B',item:'葡萄糖',qty:100,cost:10001,org:s.organization,location:'原料库 A-01',quality:'已放行',freeze:0,date:'2026-09-25'}];
  const request=(requestId,batch)=>({requestId,date:'2026-09-30',inputs:[{batch:'IA-B',qty:100}],outputs:[{batch,qty:100,location:'原料库 A-01'}],reason:'并行拆包装'});
  s=warehouseAction(s,'request',request('IA-REQ-1','IA-P1'),maker);const first=s.stockTransformations.at(-1).id;
  s=warehouseAction(s,'request',request('IA-REQ-2','IA-P2'),maker);const second=s.stockTransformations.at(-1).id;
  s=warehouseAction(s,'approve',{id:first},reviewer);s=warehouseAction(s,'approve',{id:second},reviewer);
  s=warehouseAction(s,'execute',{id:first},executor);
  const unchanged=JSON.stringify(s);
  assert.throws(()=>warehouseAction(s,'execute',{id:second},executor),/可用库存/);
  assert.equal(JSON.stringify(s),unchanged);
  assert.throws(()=>warehouseAction(s,'cancel',{id:second,reason:'来源已耗尽'},maker),/独立仓储审核人|审核权限/);
  assert.throws(()=>warehouseAction(s,'cancel',{id:second},reviewer),/作废依据/);
  s=warehouseAction(s,'cancel',{id:second,reason:'第一张作业已耗尽来源批，按当前余额重办'},reviewer);
  assert.equal(s.stockTransformations.find(r=>r.id===second).status,'已作废');
  assert.equal(s.stockTransformations.find(r=>r.id===second).cancelledBy,reviewer.id);
  assert.equal(s.batches.some(b=>b.id==='IA-P2'),false);
  assert.ok(closingChecks(s,{period:'2026-09'}).find(r=>r.id==='stockTransformations').ok);
  assert.throws(()=>warehouseAction(s,'execute',{id:second},executor),/尚未批准/);
  assert.throws(()=>warehouseAction(s,'cancel',{id:first,reason:'已执行不能作废'},reviewer),/仅已批准/);
});
test('transformation rechecks stock and quality after approval and rejects overdraw atomically',()=>{
  let s=seed(modules);s=warehouseAction(s,'request',{requestId:'S1',date:'2026-09-30',inputs:[{batch:'RM20260901',qty:50}],outputs:[{batch:'P1',qty:50,location:'原料库 A-01'}],reason:'重包装'},maker);const id=s.stockTransformations[0].id;s=warehouseAction(s,'approve',{id},reviewer);
  holdStock(s,s.batches[0],'HOLD-CHANGE',{qty:480,reason:'执行前冻结'});
  const original=JSON.stringify(s);assert.throws(()=>warehouseAction(s,'execute',{id},executor),/可用库存/);assert.equal(JSON.stringify(s),original);
});
test('recall stock cannot enter merge or split, including recall opened after approval',()=>{
  let s=seed(modules),b=s.batches[0];
  s=warehouseAction(s,'request',{requestId:'RECALL-AFTER-APPROVAL',date:'2026-09-30',inputs:[{batch:b.id,qty:50}],outputs:[{batch:'RECALL-OUT',qty:50,location:'原料库 A-01'}],reason:'召回前已申请的拆包装'},maker);
  const request=s.stockTransformations.at(-1).id;s=warehouseAction(s,'approve',{id:request},reviewer);
  s.recalls=[{source:'TRACE-RECALL',active:true,scope:[b.id],batches:[b.id],inventory:[],controlled:b.qty}];
  holdStock(s,b,'TRACE-RECALL',{qty:b.qty,reason:'召回 TRACE-RECALL',kind:'召回'});
  assert.equal(inventoryStatus(s,b).available,0);
  assert.throws(()=>warehouseAction(s,'execute',{id:request},executor),/可用库存|质量限制/);
  assert.throws(()=>warehouseAction(s,'request',{requestId:'RECALL-NEW',date:'2026-09-30',inputs:[{batch:b.id,qty:1}],outputs:[{batch:'RECALL-OUT-2',qty:1,location:'原料库 A-01'}],reason:'召回后新拆包装'},maker),/可用库存|质量限制/);
  assert.equal(s.batches.some(row=>row.id.startsWith('RECALL-OUT')),false);
});
test('authorized hold-range movement synchronizes the batch freeze quantity',()=>{
  const s=seed(modules),b=s.batches[0],doc={id:'SYNC-FREEZE',org:s.organization,date:'2026-09-30',fields:{期间:'2026-09'}};
  holdStock(s,b,'SYNC-HOLD',{start:0,qty:10,reason:'受控范围调整',kind:'盘点冻结'});assert.equal(b.freeze,10);
  inventoryMove(s,doc,b,-5,'受控范围移出',{ignoreHolds:true,requestedRanges:[{start:0,end:5}]});
  const hold=s.holds.find(row=>row.source==='SYNC-HOLD');
  assert.equal(b.freeze,5);assert.equal(hold.qty,5,'活动冻结数量只保留仍在库的受控区间');assert.deepEqual(hold.ranges,[{start:5,end:10}]);
  assert.equal(hold.approvedQty,10,'原审批数量单独保留为历史快照');assert.deepEqual(hold.approvedRanges,[{start:0,end:10}]);
});
test('T03: partial quality concession inherits independent overlapping holds on the moved portion',()=>{
  let s=seed(modules);const b=s.batches[0];b.quality='不合格';holdStock(s,b,'A',{start:0,qty:8,reason:'客户投诉'});holdStock(s,b,'B',{start:5,qty:10,reason:'温控异常'});
  const id='MRB-202609-0001';s=save(s,modules,id,{fields:{批次:b.id,处置数量:10,处置方式:'让步',限定客户:'华北食品配料有限公司',让步安全结论:'不涉及禁售安全问题',风险依据:'TEST 让步风险评估'}},maker); // WP-FIX QA-01
  s=command(s,modules,id,'submit',maker);s=command(s,modules,id,'approve',reviewer);s=command(s,modules,id,'approve',users[3]);s=command(s,modules,id,'execute',executor);
  const child=s.batches.at(-1);assert.equal(child.qty,10);assert.equal(child.freeze,10);assert.equal(child.quality,'让步放行');assert.equal(s.batches[0].freeze,5);
  const inherited=s.holds.filter(h=>h.batch===child.id);assert.equal(inherited.length,2);assert.deepEqual(inherited.map(h=>h.qty),[8,5]);assert.ok(inherited.every(h=>h.parentHold));assert.equal(inventoryStatus(s,child,'华北食品配料有限公司').available,0);
});
