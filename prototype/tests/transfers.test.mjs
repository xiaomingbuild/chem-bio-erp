import test from 'node:test';import assert from 'node:assert/strict';import fs from 'node:fs';
import {seed,users,save,command,recordError} from '../src/erp-store.mjs';
import {transferAction,transferRows} from '../src/domain/transfers.mjs';
import {inventoryStatus,stockAt,holdStock,stockControl,inventoryMove} from '../src/domain/inventory.mjs';
import {reconcileSubledgers,closingChecks} from '../src/domain/ledger.mjs';
import {adjustReceiptValue} from '../src/domain/purchasing.mjs';
import {visibleState} from '../src/domain/authorization.mjs';
import {distributeFinishedValue} from '../src/domain/production.mjs';
import {validateConfiguration} from '../src/domain/configuration.mjs';
const modules=JSON.parse(fs.readFileSync(new URL('../src/modules.json',import.meta.url))),[maker,reviewer,executor]=users,id='MOV-202609-0001';
function prepared(){let s=seed(modules);s.batches[0].cost=1250050;s.openingLedger.find(r=>r.account.startsWith('1403')).debit+=250050;s.openingLedger.find(r=>r.account.startsWith('4001')).credit+=250050;s=save(s,modules,id,{lines:[{id:'L1',batch:'RM20260901',qty:17.5,location:'成品库 C-02'}]},maker);s=command(s,modules,id,'submit',maker);return command(s,modules,id,'approve',reviewer);}
const dispatched=()=>command(prepared(),modules,id,'execute',executor);
const row=s=>transferRows(s,id)[0],batch=(s,b)=>s.batches.find(r=>r.id===b),transit=s=>batch(s,row(s).transitBatch);
const receive=(s,qty,date='2026-09-26',key='RECEIVE-'+(s.transferReceipts?.length||0))=>transferAction(s,'receive',{document:id,line:'L1',qty,date,requestId:key,reason:'签收实称'},executor);
function request(s,decision,qty,date='2026-09-27'){return transferAction(s,'difference',{document:id,line:'L1',qty,date,decision,requestId:'DIFF-'+(s.transferDifferences?.length||0),reason:'复磅与运输记录核对'},maker);}
function resolve(s){const id=s.transferDifferences.at(-1).id;return transferAction(transferAction(s,'approve',{id},reviewer),'resolve',{id},executor);}
const balanced=s=>assert.deepEqual(reconcileSubledgers(s,{includeUnposted:true}).filter(r=>r.difference),[]);
test('MOV: dispatch retains owned inventory value in an unavailable transit lot, actual receipt requires a separate event',()=>{
 const s=dispatched();assert.equal(s.docs[id].status,'在途');assert.equal(row(s).remaining,17.5);assert.equal(row(s).received,0);assert.equal(transit(s).cost,43752);assert.equal(batch(s,'RM20260901').cost,1206298);assert.equal(batch(s,'RM20260901').qty,482.5);assert.equal(inventoryStatus(s,transit(s)).available,0);assert.equal(s.batches.filter(b=>b.location==='成品库 C-02').length,1);balanced(s);
 const repeated=command(s,modules,id,'execute',executor);assert.equal(repeated.moves.length,s.moves.length);assert.equal(repeated.batches.length,s.batches.length);
 assert.throws(()=>inventoryMove(structuredClone(s),{id:'FORGED',date:'2026-09-26',org:s.organization},transit(structuredClone(s)),-1,'普通出库'),/在途库存只能/);
});
test('MOV: partial receipts conserve six-decimal quantities and cents, replay does not duplicate and excess is atomic',()=>{
 let start=dispatched();start.docs[id].exception={reason:'此前超量接收失败',status:'待处理',origin:'操作失败'};let s=receive(start,6.2);assert.equal(s.docs[id].exception,null);assert.equal(s.docs[id].status,'部分接收');assert.equal(s.transferReceipts[0].cost,15501);assert.equal(transit(s).cost,28251);assert.equal(row(s).remaining,11.3);balanced(s);
 const before=JSON.stringify(s);s=receive(s,6.2,'2026-09-26','RECEIVE-0');assert.equal(JSON.stringify(s),before);assert.throws(()=>receive(s,11.300001),/在途余额/);assert.equal(JSON.stringify(s),before);assert.throws(()=>receive(s,6.3,'2026-09-26','RECEIVE-0'),/不同内容/);
 s=receive(s,11.3);assert.equal(s.docs[id].status,'已完成');assert.equal(s.transferReceipts[1].cost,28251);assert.equal(transit(s).cost,0);assert.equal(row(s).received,17.5);assert.equal(s.genealogy.filter(e=>e.from===row(s).transitBatch).length,2);balanced(s);
});
test('MOV: shortage approval reserves quantity, prevents duplicate consumption and journals exact loss',()=>{
 let s=request(receive(dispatched(),15.2),'确认短少损失',2.3);const r=s.transferDifferences[0];assert.equal(r.value,5750);assert.equal(s.docs[id].status,'差异待处理');assert.equal(row(s).available,0);assert.equal(closingChecks(s).find(r=>r.id==='transferDifferences').ok,false);assert.throws(()=>receive(s,0.1),/在途余额/);assert.throws(()=>transferAction(s,'resolve',{id:r.id},executor),/尚未批准/);assert.throws(()=>transferAction(s,'approve',{id:r.id},{...reviewer,id:maker.id}),/独立/);
 s=resolve(s);assert.equal(s.docs[id].status,'已完成');assert.equal(row(s).loss,2.3);assert.equal(s.vouchers.at(-1).lines[0].debit,57.5);assert.equal(s.vouchers.at(-1).lines[1].credit,57.5);assert.equal(closingChecks(s).find(r=>r.id==='transferDifferences').ok,true);balanced(s);assert.deepEqual(transferAction(s,'resolve',{id:r.id},executor),s);
});
test('MOV: approved return and corrective receipt retain separate destination lots and no quantity is discarded',()=>{
 for(const decision of ['退回调出库','继续接收']){let s=resolve(request(dispatched(),decision,17.5));const r=s.transferDifferences[0];assert.equal(s.docs[id].status,'已完成');assert.equal(r.cost,43752);assert.equal(r.result.location,decision==='退回调出库'?'原料库 A-01':'成品库 C-02');assert.equal(row(s)[decision==='退回调出库'?'returned':'received'],17.5);assert.equal(s.vouchers.length,0);balanced(s);}
});
test('MOV: transit arrival carries independent overlapping holds and quality restrictions without silently releasing',()=>{
 let s=dispatched(),b=transit(s);holdStock(s,b,'HOLD-A',{qty:6,reason:'复验冻结'});holdStock(s,b,'HOLD-B',{start:3,qty:5,reason:'客户争议'});b.quality='不合格';s=receive(s,5);const child=batch(s,s.transferReceipts[0].batch);assert.equal(child.quality,'不合格');assert.equal(child.freeze,5);assert.equal(transit(s).freeze,3);assert.equal(s.holds.filter(h=>h.batch===child.id&&h.active).length,2);const first=s.holds.find(h=>h.batch===child.id&&h.reason==='复验冻结');s=stockControl(s,{action:'release',batch:child.id,hold:first.id,reason:'复验问题解除'},reviewer);assert.equal(batch(s,child.id).freeze,2);assert.equal(inventoryStatus(s,batch(s,child.id)).available,0);
});
test('MOV: backdated, closed-period and quantity-cutoff operations reject while later legal receipt preserves September transit',()=>{
 let s=dispatched();assert.throws(()=>receive(s,1,'2026-09-24'),/不能早于/);s.periods['2026-09'].quantity=true;assert.throws(()=>receive(s,1),/数量已截止/);s.periods['2026-09'].closed=true;s=receive(s,17.5,'2026-10-02');assert.equal(stockAt(s,'2026-09').find(b=>b.id===row(s).transitBatch).qty,17.5);assert.equal(stockAt(s,'2026-09').find(b=>b.id===s.transferReceipts[0].batch).cost,0);assert.equal(stockAt(s,'2026-10').find(b=>b.id===row(s).transitBatch).cost,0);assert.equal(s.docs[id].status,'已完成');
});
test('MOV: current warehouse/module permissions apply to dispatch, receipt, difference approval and source visibility',()=>{
 const p=prepared(),s=dispatched(),raw={...executor,warehouses:['原料库']};assert.throws(()=>command(p,modules,id,'execute',raw),/仓库/);const payload={document:id,line:'L1',qty:1,date:'2026-09-26',requestId:'DENIED',reason:'确认'};assert.throws(()=>transferAction(s,'receive',payload,raw),/仓库/);assert.throws(()=>transferAction(s,'receive',payload,{...executor,modules:['STK']}),/功能授权/);let d=request(s,'退回调出库',2);assert.throws(()=>transferAction(d,'approve',{id:d.transferDifferences[0].id},{...reviewer,warehouses:['成品库']}),/仓库/);assert.equal(visibleState(d,raw).transferDifferences.length,0);assert.equal(visibleState(d,raw).docs[id],undefined);
});
test('MOV: rejected or withdrawn requests release occupancy, approved content and valuation changes require a fresh request',()=>{
 let s=request(dispatched(),'确认短少损失',2.3),rid=s.transferDifferences[0].id;s=transferAction(s,'reject',{id:rid,reason:'需补承运证明'},reviewer);assert.equal(row(s).available,17.5);s=request(s,'确认短少损失',2.3);rid=s.transferDifferences.at(-1).id;s=transferAction(s,'approve',{id:rid},reviewer);
 const tampered=structuredClone(s);tampered.transferDifferences.at(-1).qty=1;assert.throws(()=>transferAction(tampered,'resolve',{id:rid},executor),/送审资料已改变/);transit(s).cost+=100;assert.throws(()=>transferAction(s,'resolve',{id:rid},executor),/价值已改变/);s=transferAction(s,'withdraw',{id:rid,reason:'按新价值重新申请'},maker);assert.equal(row(s).available,17.5);s=resolve(request(s,'确认短少损失',2.3));assert.equal(s.transferDifferences.at(-1).status,'已执行');
});
test('MOV: source location, ownership, duplicate lines, current availability and stale versions are checked atomically',()=>{
 const base=prepared();for(const [mutate,expectedError] of [[s=>s.docs[id].fields['期间']='2026-10',/调拨期间必须与业务日期一致/],[s=>s.docs[id].fields['调出位置']='待检区 A-02',/调出位置与来源批次当前库位不一致/],[s=>s.docs[id].fields['货主']='第三方',/调拨不得改变货权/],[s=>s.docs[id].lines.push({...s.docs[id].lines[0]}),/调拨明细不能为空且行号不能重复/],[s=>s.batches[0].quality='不合格',/调出数量超过可用库存，或批次处于在途、质量、冻结限制/]]){const s=structuredClone(base);mutate(s);const before=JSON.stringify(s);assert.throws(()=>command(s,modules,id,'execute',executor),expectedError);assert.equal(JSON.stringify(s),before);}
 const s=dispatched();assert.throws(()=>transferAction(s,'receive',{document:id,line:'L1',qty:1,date:'2026-09-26',requestId:'STALE',reason:'签收',version:s.docs[id].version-1},executor),/版本已更新/);
});
test('MOV: procurement variance follows source stock, outstanding transit and received lots; future receipt blocks past-period repricing',()=>{
 let s=receive(dispatched(),6.2);s.openingReceipts=[{id:'ORIGIN',opening:true,date:'2026-09-01',org:s.organization,fields:{供应商:'原料方'},lines:[{id:'L1',qty:500,unit:'kg',unitFactor:1,batch:'RM20260901',openingStockQty:500,expenseQty:0}]}];
 const values=adjustReceiptValue(s,{receipt:'ORIGIN',receiptLine:'L1',delta:10000,source:'PRICE',period:'2026-09'});assert.equal(values.reduce((n,e)=>n+e.amount,0),10000);assert.equal(batch(s,'RM20260901').cost,1215948);assert.equal(transit(s).cost,28477);assert.equal(batch(s,s.transferReceipts[0].batch).cost,15625);
 s=receive(s,11.3,'2026-10-02');assert.throws(()=>adjustReceiptValue(structuredClone(s),{receipt:'ORIGIN',receiptLine:'L1',delta:100,source:'BACK',period:'2026-09'}),/价差期间不能早于/);assert.equal(adjustReceiptValue(s,{receipt:'ORIGIN',receiptLine:'L1',delta:100,source:'NEXT',period:'2026-10'}).reduce((n,e)=>n+e.amount,0),100);
});
test('MOV/TR04: two transfer lines from one finished lot must not duplicate its child weighting during subsequent costing',()=>{
 let s=seed(modules);Object.assign(s.batches[1],{qty:3.25,cost:17475,ranges:[{start:0,end:3.25}],rangeEnd:3.25});
 s=save(s,modules,id,{fields:{调出位置:'成品库 C-02',调入位置:'待检区 A-02'},lines:[{id:'L1',batch:'FG20260901',qty:0.65,location:'待检区 A-02'},{id:'L2',batch:'FG20260901',qty:0.6,location:'待检区 A-02'}]},maker);
 for(const [action,user] of [['submit',maker],['approve',reviewer],['execute',executor]])s=command(s,modules,id,action,user);
 const events=distributeFinishedValue(s,[{batch:'FG20260901',qty:3.25}],852,'LATE-COST','2026-09');
 assert.deepEqual([batch(s,'FG20260901').cost,...s.docs[id].transfer.lines.map(l=>batch(s,l.transitBatch).cost)],[11278,3666,3383]);
 assert.equal(events.length,3);assert.equal(new Set(events.map(e=>e.destination)).size,3);assert.equal(events.reduce((n,e)=>n+e.amount,0),852);
});
function isolationPrepared(){
 let s=seed(modules),b=s.batches[0];b.quality='不合格';b.expires='2026-09-01';b.customer='华北食品配料有限公司';
 holdStock(s,b,'ISO-QC',{start:10,qty:15,reason:'复检冻结'});holdStock(s,b,'ISO-RECALL',{start:20,qty:10,reason:'独立用途争议'});
 s=save(s,modules,id,{fields:{调拨用途:'受控隔离',隔离依据:'复检不合格范围15至25kg经批准移至隔离区',调入位置:'待检区 A-02'},lines:[{id:'L1',batch:b.id,qty:10,rangeStart:15,location:'待检区 A-02'}]},maker);
 s=command(s,modules,id,'submit',maker);return command(s,modules,id,'approve',reviewer);
}
test('MOV: approved isolation moves only specified restricted ranges, preserves controls and adds an independent isolation hold',()=>{
 let s=command(isolationPrepared(),modules,id,'execute',executor);assert.deepEqual(s.docs[id].transfer.lines[0].movedRanges,[{start:15,end:25}]);assert.equal(batch(s,'RM20260901').freeze,10);assert.equal(transit(s).freeze,10);assert.equal(transit(s).cost,20000);assert.equal(transit(s).quality,'不合格');assert.equal(s.holds.filter(h=>h.batch===transit(s).id).length,3);
 s=receive(s,4);const child=batch(s,s.transferReceipts[0].batch);assert.equal(child.qty,4);assert.equal(child.cost,8000);assert.equal(child.freeze,4);assert.equal(child.quality,'不合格');assert.equal(child.customer,'华北食品配料有限公司');assert.equal(child.expires,'2026-09-01');assert.equal(inventoryStatus(s,child,child.customer).available,0);assert.equal(transit(s).freeze,6);balanced(s);
 const isolate=s.holds.find(h=>h.batch===child.id&&h.kind==='隔离移动');s=stockControl(s,{action:'release',batch:child.id,hold:isolate.id,reason:'隔离位置确认'},executor);assert.equal(batch(s,child.id).freeze,4);assert.equal(inventoryStatus(s,batch(s,child.id),child.customer).available,0);
});
test('MOV: isolation approval does not authorize different ranges, moved stock, unconfigured destinations or later removal of isolation use',()=>{
 const p=isolationPrepared();for(const [mutate,expectedError] of [[s=>s.docs[id].lines[0].rangeStart=10,/隔离范围必须与批准快照一致/],[s=>s.docs[id].fields.隔离依据='另一个范围',/隔离范围必须与批准快照一致/],[s=>s.configuration.find(r=>r.type==='warehouse'&&r.key==='RM').content.quarantineLocations=[],/受控隔离只能调入已配置的有效隔离库位/],[s=>s.batches[0].ranges=[{start:0,end:20},{start:25,end:500}],/批准的库存范围已被移动或不再可用，请重新申请/]]){const s=structuredClone(p);mutate(s);const before=JSON.stringify(s);assert.throws(()=>command(s,modules,id,'execute',executor),expectedError);assert.equal(JSON.stringify(s),before);}
 let s=command(p,modules,id,'execute',executor);s.configuration.find(r=>r.type==='warehouse'&&r.key==='RM').content.quarantineLocations=[];assert.throws(()=>receive(s,2),/隔离用途/);
 const invalid={...s.configuration.find(r=>r.type==='warehouse'&&r.key==='RM'),content:{locations:['原料库 A-01'],quarantineLocations:['虚构隔离区']}};assert.throws(()=>validateConfiguration(s,invalid),/必须属于/);
});
test('MOV/RT10: manual issue survives actual failed receipt, recorded error and successful receipt until explicit recovery',()=>{
 let s=command(dispatched(),modules,id,'exception',executor,{reason:'承运温控记录缺失，待责任复核'});const manual=structuredClone(s.docs[id].exception);
 try{receive(s,18);assert.fail('overreceipt should reject');}catch(error){assert.match(error.message,/在途余额/);s=recordError(s,id,executor,error.message,'receive');}
 assert.deepEqual(s.docs[id].exception,manual);assert.match(s.docs[id].operationFailure.reason,/在途余额/);
 s=receive(s,1.25);assert.deepEqual(s.docs[id].exception,manual);assert.equal(s.docs[id].operationFailure,null);assert.equal(closingChecks(s).find(r=>r.id==='exceptions').ok,false);
 assert.throws(()=>command(s,modules,id,'recover',executor,{reason:''}),/恢复依据/);
 s=command(s,modules,id,'recover',executor,{reason:'补齐原始温控记录，经责任人复核未超限'});assert.equal(s.docs[id].exception,null);assert.equal(closingChecks(s).find(r=>r.id==='exceptions').ok,true);
 assert.ok(s.events.some(e=>e.action==='操作失败'&&/在途余额/.test(e.detail)));assert.ok(s.events.some(e=>e.action==='恢复'&&/补齐/.test(e.detail)));
});
test('Shared documents: saving and approval retain manual issues; automatic failures clear on successful retry',()=>{
 let s=command(seed(modules),modules,id,'exception',maker,{reason:'装运资料待核实'}),manual=structuredClone(s.docs[id].exception);
 s=recordError(s,id,maker,'数量格式错误','save');s=save(s,modules,id,{lines:[{id:'L1',batch:'RM20260901',qty:5,location:'成品库 C-02'}]},maker);
 assert.deepEqual(s.docs[id].exception,manual);assert.equal(s.docs[id].operationFailure,null);
 for(const [action,user] of [['submit',maker],['approve',reviewer],['execute',executor]]){s=command(s,modules,id,action,user);assert.deepEqual(s.docs[id].exception,manual);}
 const legacy=dispatched();legacy.docs[id].exception={reason:'历史人工异常',status:'待处理',owner:'陈敏'};assert.deepEqual(receive(recordError(legacy,id,executor,'失败','receive'),1).docs[id].exception,legacy.docs[id].exception);
 s=receive(recordError(dispatched(),id,executor,'超量签收失败','receive'),1);assert.equal(s.docs[id].exception,null);assert.equal(s.docs[id].operationFailure,null);
});
function reservedIsolation(qty,lines){
 let s=seed(modules),b=s.batches[0];Object.assign(b,{qty:10.75,cost:31937,ranges:[{start:0,end:10.75}],rangeEnd:10.75,quality:'不合格'});
 s.stockReservations=[{id:'RES-A',batch:b.id,qty:4.25,source:'SO-RES-A',active:true},{id:'RES-B',batch:b.id,qty:3.75,source:'MO-RES-B',active:true},{id:'RES-OLD',batch:b.id,qty:100,active:false}];
 s=save(s,modules,id,{fields:{调拨用途:'受控隔离',隔离依据:'预留外不合格库存隔离',调入位置:'待检区 A-02'},lines:lines||[{id:'L1',batch:b.id,qty,rangeStart:2.15,location:'待检区 A-02'}]},maker);
 s=command(s,modules,id,'submit',maker);return command(s,modules,id,'approve',reviewer);
}
test('MOV/RT16: isolation cannot orphan active reservations; exact unreserved balance is allowed with reservations unchanged',()=>{
 let s=reservedIsolation(3.3),before=JSON.stringify(s);assert.throws(()=>command(s,modules,id,'execute',executor),/原批预留 8 kg/);assert.equal(JSON.stringify(s),before);
 s=reservedIsolation(2.75);const reservations=structuredClone(s.stockReservations);s=command(s,modules,id,'execute',executor);
 assert.equal(batch(s,'RM20260901').qty,8);assert.equal(batch(s,'RM20260901').cost,23767);assert.equal(transit(s).cost,8170);assert.equal(inventoryStatus(s,batch(s,'RM20260901')).reserved,8);assert.deepEqual(s.stockReservations,reservations);
 s=receive(s,2.75);assert.equal(s.docs[id].status,'已完成');assert.deepEqual(s.stockReservations,reservations);assert.equal(batch(s,s.transferReceipts[0].batch).freeze,2.75);
});
test('MOV: isolation rechecks reservations added after approval and multi-line combined occupancy atomically',()=>{
 let s=reservedIsolation(2.75);s.stockReservations.push({id:'NEW',batch:'RM20260901',qty:0.000001,active:true});const before=JSON.stringify(s);assert.throws(()=>command(s,modules,id,'execute',executor),/原批预留/);assert.equal(JSON.stringify(s),before);
 s=reservedIsolation(0,[{id:'L1',batch:'RM20260901',qty:1.5,rangeStart:2.15,location:'待检区 A-02'},{id:'L2',batch:'RM20260901',qty:1.3,rangeStart:4,location:'待检区 A-02'}]);const multi=JSON.stringify(s);assert.throws(()=>command(s,modules,id,'execute',executor),/原批预留/);assert.equal(JSON.stringify(s),multi);
});
