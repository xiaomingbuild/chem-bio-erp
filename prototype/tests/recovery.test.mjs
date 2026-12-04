import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {seed as baseSeed,users,command} from '../src/erp-store.mjs';
import {makeBackup,verifyBackup,restoreBackup,recoveryAction,backupTotals} from '../src/domain/recovery.mjs';
import {treasuryAction} from '../src/domain/treasury.mjs';
import {closingChecks,reconcileSubledgers} from '../src/domain/ledger.mjs';
import {visibleState} from '../src/domain/authorization.mjs';
import {withPrepaymentSource} from './helpers/prepayment-source-fixture.mjs';
import {accountingPartnerReference,withAccountingPartners} from './accounting-fixtures.mjs';
const seed=(...args)=>withAccountingPartners(baseSeed(...args),[['设备供方','供应商']]);
const modules=JSON.parse(fs.readFileSync(new URL('../src/modules.json',import.meta.url))),[maker,reviewer,executor,,admin]=users;
const restore=(s,pack)=>restoreBackup(s,pack,admin,{reason:'演练恢复并承接外部事实',expectedRevision:s.revision});
function recover(s,id,date='2026-09-30'){
  s=recoveryAction(s,'prepare',{id,bookDate:date,reason:'按原流水承接，无新银行请求'},maker);s=recoveryAction(s,'approve',{id},reviewer);return recoveryAction(s,'execute',{id},executor);
}
function addAP(s,id='AP-X'){s.payables.push({id,source:id,supplier:'设备供方',amount:31789,open:31789,org:s.organization,date:'2026-09-25',...accountingPartnerReference(s,'设备供方','供应商')});return id;}
function payment(s,payable,result='成功',number='RECOVERY-PAY'){
  s=treasuryAction(s,'createPayment',{number,party:'设备供方',amount:31789,date:'2026-09-30',allocations:[{payable,amount:31789}]},maker);const id=s.paymentInstructions.at(-1).id;s=treasuryAction(s,'approve',{instruction:id},reviewer);return treasuryAction(s,'result',{instruction:id,result,sequence:1,eventId:number+'-EVENT'},executor);
}
test('T30: checksum and required structure reject damaged backups without changing the original',async()=>{
  const s=seed(modules),pack=await makeBackup(s,admin),before=JSON.stringify(s);await verifyBackup(JSON.parse(JSON.stringify(pack)));
  const damaged=structuredClone(pack);damaged.snapshot.batches[0].qty=499;await assert.rejects(verifyBackup(damaged),/校验码/);
  const missing=structuredClone(pack);delete missing.snapshot.invoices;await assert.rejects(verifyBackup(missing),/数据表：invoices/);
  await assert.rejects(makeBackup(s,maker),/管理员/);await assert.rejects(restoreBackup(s,pack,admin,{reason:'过期预览',expectedRevision:-1}),/重新预览/);assert.equal(JSON.stringify(s),before);
});
test('restoration retains detailed stock dimensions and a downloadable pre-restore snapshot',async()=>{
  const s=seed(modules),pack=await makeBackup(s,admin);const changed=structuredClone(s);changed.batches[0].location='原料库 A-09';changed.revision++;
  const restored=await restore(changed,pack);assert.equal(restored.batches[0].location,'原料库 A-01');assert.equal(restored.restoreArchives.at(-1).snapshot.batches[0].location,'原料库 A-09');assert.deepEqual(backupTotals(restored),backupTotals(s));
  assert.equal(visibleState(restored,maker).restoreArchives.length,0);assert.equal(visibleState(restored,maker).restoreRuns.length,0);assert.equal(visibleState(restored,admin).restoreRuns.length,1);
});
test('post-backup receipt is queued, blocks new money actions and closing, then posts only once',async()=>{
  let s=seed(modules);const pack=await makeBackup(s,admin);s=treasuryAction(s,'incoming',{currency:'CNY',number:'AFTER-BACKUP',customer:'华北食品配料有限公司',amount:12345,date:'2026-09-30'},maker);
  s=await restore(s,pack);const r=s.recoveryQueue[0];assert.equal(r.amount,12345);assert.equal(s.funds.length,0);assert.equal(closingChecks(s).find(r=>r.id==='recovery').ok,false);
  assert.throws(()=>treasuryAction(s,'incoming',{currency:'CNY',number:'ANOTHER',customer:'华北食品配料有限公司',amount:10},maker),/待承接/);assert.throws(()=>command(s,modules,'CREDIT-202609-0001','submit',maker),/待承接/);
  assert.throws(()=>recoveryAction(s,'execute',{id:r.id},executor),/尚未批准/);s=recover(s,r.id);assert.equal(s.funds[0].amount,12345);assert.equal(s.cashEvents.length,1);assert.equal(s.cashEvents[0].actualDate,'2026-09-30');assert.equal(closingChecks(s).find(r=>r.id==='recovery').ok,true);
  const again=recoveryAction(s,'execute',{id:r.id},executor);assert.equal(again.cashEvents.length,1);assert.equal(again.vouchers.length,s.vouchers.length);assert.deepEqual(reconcileSubledgers(s,{includeUnposted:true}).filter(r=>r.difference),[]);
});
test('successful payment after backup remains a fact when the restored payable source is missing',async()=>{
  let s=seed(modules);const pack=await makeBackup(s,admin);const ap=addAP(s);s=payment(s,ap);s=await restore(s,pack);assert.equal(s.recoveryQueue[0].externalStatus,'成功');
  s=recover(s,s.recoveryQueue[0].id);assert.equal(s.cashEvents.length,1);assert.equal(s.cashEvents[0].amount,31789);assert.equal(s.prepayments[0].open,31789);assert.equal(s.clearingFailures[0].status,'待处理');assert.equal(closingChecks(s).find(r=>r.id==='clearing').ok,false);assert.equal(s.recoveryQueue[0].status,'已承接');
});
test('unknown payment sent after backup is restored without generating a bank debit',async()=>{
  let s=seed(modules);const ap=addAP(s),pack=await makeBackup(s,admin);s=payment(s,ap,'结果未知');s=await restore(s,pack);s=recover(s,s.recoveryQueue[0].id);
  assert.equal(s.paymentInstructions[0].status,'结果未知');assert.equal(s.cashEvents.length,0);assert.equal(s.payables[0].open,31789);assert.equal(closingChecks(s).find(r=>r.id==='bank').ok,false);
  assert.throws(()=>payment(s,ap,'成功','SECOND'),/结果未知/);
});
test('closed original period requires an approved later book date, retaining the actual external date',async()=>{
  let s=seed(modules),pack=await makeBackup(s,admin);s=treasuryAction(s,'incoming',{currency:'CNY',number:'LATE-FACT',customer:'华北食品配料有限公司',amount:9876,date:'2026-09-30'},maker);
  s=await restore(s,pack);s.periods['2026-09'].closed=true;const id=s.recoveryQueue[0].id;assert.throws(()=>recoveryAction(s,'prepare',{id,bookDate:'2026-09-30',reason:'原期'},maker),/已经关闭/);
  s=recover(s,id,'2026-10-01');assert.equal(s.cashEvents[0].date,'2026-10-01');assert.equal(s.cashEvents[0].actualDate,'2026-09-30');assert.equal(s.vouchers[0].period,'2026-10');
});

function bank(s,{number,kind='预付',amount=5000,date='2026-09-10',resultDate='2026-09-25',result='成功',fund,allocations=[]}){
  const prepaymentSource=kind==='预付'?withPrepaymentSource(s,'设备供方',amount,'PO-PREPAY-'+number):undefined;
  const party=kind==='退款'?s.funds.find(row=>row.id===fund)?.customer:'设备供方';
  s=treasuryAction(s,'createPayment',{number,kind,party,amount,date,fund,allocations,prepaymentSource,...kind==='退款'?{reason:'退回未占用客户款',evidence:'原到账及退款审批依据'}:{}},maker);const id=s.paymentInstructions.at(-1).id;
  s=treasuryAction(s,'approve',{instruction:id},reviewer);return treasuryAction(s,'result',{instruction:id,result,date:resultDate,sequence:1,eventId:number+'-RESULT'},executor);
}
test('REC01: repeated recovery preserves original dates for incoming, success, unknown and failure',async()=>{
  let s=seed(modules);const pack=await makeBackup(s,admin);
  s=treasuryAction(s,'incoming',{currency:'CNY',number:'DATES-IN',customer:'华北食品配料有限公司',amount:10000,date:'2026-09-20'},maker);
  for(const [number,result,resultDate] of [['DATES-OK','成功','2026-09-25'],['DATES-UNKNOWN','结果未知','2026-09-27'],['DATES-FAIL','失败','2026-09-28']])s=bank(s,{number,result,resultDate});
  for(const bookDate of ['2026-10-05','2026-11-05']){
    s=await restore(s,pack);assert.deepEqual(s.recoveryQueue.map(r=>r.date),['2026-09-20','2026-09-25','2026-09-27','2026-09-28']);
    for(const r of s.recoveryQueue)s=recover(s,r.id,bookDate);
    assert.deepEqual(s.cashEvents.map(e=>e.actualDate),['2026-09-20','2026-09-25']);assert.ok(s.cashEvents.every(e=>e.date===bookDate));
  }
  assert.equal(s.cashEvents.length,2);
});
test('REC02: a known refund with old reservation posts the debit and suspense, then clears once',async()=>{
  let s=seed(modules);s=treasuryAction(s,'incoming',{currency:'CNY',number:'RF-OCCUPIED',customer:'华北食品配料有限公司',amount:100000,date:'2026-09-10'},maker);
  s.docs.SO={...structuredClone(s.docs['SO-202609-0001']),id:'SO',date:'2026-09-10',status:'草稿',lines:[],pre:0};
  s=treasuryAction(s,'allocate',{fund:'RF-OCCUPIED',order:'SO',amount:80000,source:'RF-ALLOC'},maker);const pack=await makeBackup(s,admin);
  s=treasuryAction(s,'release',{requestId:'REC02-OLD-RELEASE',allocation:s.allocations[0].id,amount:80000,reason:'解除旧保障'},maker);s=bank(s,{number:'REFUND-OCCUPIED',kind:'退款',fund:'RF-OCCUPIED',amount:70000});
  s=await restore(s,pack);s=recover(s,s.recoveryQueue[0].id,'2026-10-05');const instruction=s.paymentInstructions[0].id;
  assert.equal(s.cashEvents.filter(e=>e.direction===-1)[0].amount,70000);assert.equal(s.funds[0].refunded,0);assert.equal(s.clearingFailures[0].status,'待处理');
  assert.deepEqual(reconcileSubledgers(s,{period:'2026-10',includeUnposted:true}).filter(r=>r.difference),[]);
  assert.throws(()=>treasuryAction(s,'allocate',{fund:'RF-OCCUPIED',order:'SO',amount:1,source:'SPEND-AGAIN'},maker),/余额不足/);
  s=treasuryAction(s,'release',{requestId:'REC02-NEW-RELEASE',allocation:s.allocations[0].id,amount:80000,reason:'按恢复前释放证据重新处理'},maker);
  s=treasuryAction(s,'resolveRefund',{instruction,date:'2026-11-05',reason:'核对原退款及到账'},executor);
  assert.equal(s.funds[0].refunded,70000);assert.equal(s.clearingFailures[0].status,'已处理');assert.equal(s.cashEvents.length,2);
  for(const period of ['2026-09','2026-10','2026-11'])assert.deepEqual(reconcileSubledgers(s,{period,includeUnposted:true}).filter(r=>r.difference),[]);
  const again=treasuryAction(s,'resolveRefund',{instruction,date:'2026-11-05',reason:'重复核对'},executor);assert.equal(again.vouchers.length,s.vouchers.length);
});
test('REC02: refund before missing incoming is banked, linked after incoming and never banked twice',async()=>{
  let s=seed(modules);const pack=await makeBackup(s,admin);s=treasuryAction(s,'incoming',{currency:'CNY',number:'RF-NEW',customer:'华北食品配料有限公司',amount:100000,date:'2026-09-20'},maker);s=bank(s,{number:'REFUND-NEW',kind:'退款',fund:'RF-NEW',amount:30000,date:'2026-09-20'});
  s=await restore(s,pack);s=recover(s,s.recoveryQueue.find(r=>r.type==='付款结果').id,'2026-10-05');assert.equal(s.cashEvents[0].direction,-1);assert.equal(s.cashEvents[0].amount,30000);assert.equal(s.clearingFailures[0].status,'待处理');
  assert.deepEqual(reconcileSubledgers(s,{period:'2026-10',includeUnposted:true}).filter(r=>r.difference),[]);
  s=recover(s,s.recoveryQueue.find(r=>r.type==='到账事实').id,'2026-10-05');s=treasuryAction(s,'resolveRefund',{instruction:s.paymentInstructions[0].id,date:'2026-10-06',reason:'到账来源已承接'},executor);
  assert.equal(s.funds[0].refunded,30000);assert.equal(s.cashEvents.length,2);assert.deepEqual(reconcileSubledgers(s,{period:'2026-10',includeUnposted:true}).filter(r=>r.difference),[]);
});
test('REC03: ownership remains on queues, bank facts and instructions after the source disappears',async()=>{
  let s=seed(modules);const pack=await makeBackup(s,admin);s.docs.APS={id:'APS',code:'AP',org:s.organization,date:'2026-09-20',fields:{库位:'B库 01'},lines:[]};s.payables.push({id:'AP-B',source:'APS',supplier:'设备供方',amount:10000,open:10000,org:s.organization,date:'2026-09-20',...accountingPartnerReference(s,'设备供方','供应商')});
  s=bank(s,{number:'PAY-B',kind:'付款',amount:10000,date:'2026-09-20',allocations:[{payable:'AP-B',amount:10000}]});s=await restore(s,pack);const id=s.recoveryQueue[0].id,restricted={...maker,warehouses:['A库']};
  assert.equal(visibleState(s,restricted).recoveryQueue.length,0);assert.throws(()=>recoveryAction(s,'prepare',{id,bookDate:'2026-10-05',reason:'越仓'},restricted),/仓库/);
  s=recover(s,id,'2026-10-05');assert.equal(visibleState(s,restricted).paymentInstructions.length,0);assert.equal(visibleState(s,restricted).cashEvents.length,0);assert.equal(visibleState(s,restricted).prepayments.length,0);
  s=await restore(s,pack);assert.equal(visibleState(s,restricted).recoveryQueue.length,0);
});
test('refund source reconciliation cannot precede its receipt book date or use an impossible date',async()=>{
  let s=seed(modules);const pack=await makeBackup(s,admin);s=treasuryAction(s,'incoming',{currency:'CNY',number:'RF-LATER',customer:'华北食品配料有限公司',amount:100000,date:'2026-09-20'},maker);s=bank(s,{number:'REFUND-LATER',kind:'退款',fund:'RF-LATER',amount:30000,date:'2026-09-20'});
  s=await restore(s,pack);s=recover(s,s.recoveryQueue.find(r=>r.type==='付款结果').id,'2026-10-05');s=recover(s,s.recoveryQueue.find(r=>r.type==='到账事实').id,'2026-11-05');const instruction=s.paymentInstructions[0].id;
  assert.throws(()=>treasuryAction(s,'resolveRefund',{instruction,date:'2026-10-06',reason:'早于到账记账'},executor),/到账来源记账日期/);
  assert.throws(()=>treasuryAction(s,'resolveRefund',{instruction,date:'2026-11-31',reason:'无效日期'},executor),/日期/);
  s=treasuryAction(s,'resolveRefund',{instruction,date:'2026-12-05',reason:'核对原退款及已承接到账'},executor);
  for(const period of ['2026-10','2026-11','2026-12'])assert.deepEqual(reconcileSubledgers(s,{period,includeUnposted:true}).filter(r=>r.difference),[]);
});
