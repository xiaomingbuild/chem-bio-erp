import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {seed,users,create,save,command} from '../src/erp-store.mjs';
import {registerIncoming,allocateIncoming,treasuryAction,fundBalance,incomingCurrency,clearIncoming} from '../src/domain/treasury.mjs';
import {makeBackup,verifyBackup,restoreBackup} from '../src/domain/recovery.mjs';
import {accountingPartnerReference} from './accounting-fixtures.mjs';
const modules=JSON.parse(fs.readFileSync(new URL('../src/modules.json',import.meta.url)));
const [maker,reviewer,executor,,admin]=users;
const order='SO-202609-0001';
const receipt=s=>({number:'GAP15-IN',customer:s.docs[order].fields['客户'],currency:'CNY',amount:100000,date:'2026-09-30',requestId:'GAP15-IN'});
const receive=()=>{let s=seed(modules);return treasuryAction(s,'incoming',receipt(s),maker);};
const allocate=(s,amount=30000,source='GAP15-A',extra={})=>treasuryAction(s,'allocate',{fund:'GAP15-IN',order,amount,source,requestId:source,...extra},maker);
function refusedUnchanged(s,fn,reason){const before=structuredClone(s);assert.throws(fn,reason);assert.deepEqual(s,before);}
test('GAP-15: explicit CNY receipt and partial allocations conserve money without re-posting',()=>{
 let s=receive();const input=receipt(s),fund=s.funds[0];assert.equal(fund.currency,'CNY');assert.equal(fund.currencyVersion,1);assert.equal(fund.currencyBasis.currency,'CNY');
 assert.deepEqual(treasuryAction(s,'incoming',input,maker),s);
 s=allocate(s);assert.deepEqual(allocate(s),s);
 s=allocate(s,40000,'GAP15-B');assert.deepEqual(fundBalance(s,'GAP15-IN'),{amount:100000,allocated:70000,used:0,refunded:0,reserved:0,free:30000});
 assert.equal(s.vouchers.length,1);assert.equal(s.cashEvents.length,1);assert.equal(s.docs[order].pre,70000);assert.deepEqual(s.allocations.map(a=>a.currency),['CNY','CNY']);
 refusedUnchanged(s,()=>allocate(s,30001,'GAP15-OVER'),/余额不足/);
});
test('GAP-15: missing, unknown and unsupported foreign currency have zero direct writes',()=>{
 for(const currency of [undefined,'','EUR','USD']){const s=seed(modules);refusedUnchanged(s,()=>registerIncoming(s,{...receipt(s),currency}),/币种|折算依据/);}
 const s=receive();refusedUnchanged(s,()=>treasuryAction(s,'incoming',{...receipt(s),currency:'USD'},maker),/重复请求|相同流水/);
 refusedUnchanged(s,()=>registerIncoming(s,{...receipt(s),currency:'USD'}),/相同流水/);
});
test('GAP-15: same customer with another currency cannot reserve money through either boundary',()=>{
 const s=receive();s.docs[order].fields['币种']='USD';s.docs[order].fields['汇率']=7;
 refusedUnchanged(s,()=>allocate(s),/币种.*不一致/);
 refusedUnchanged(s,()=>allocateIncoming(s,{fund:'GAP15-IN',order,amount:10000,source:'DIRECT'}),/币种.*不一致/);
});
test('GAP-15: deposit, different customer, stale revisions and reused sources refuse',()=>{
 let s=receive();s.funds[0].purpose='押金';refusedUnchanged(s,()=>allocate(s),/押金/);delete s.funds[0].purpose;
 s.docs[order].fields['客户']='另一客户';refusedUnchanged(s,()=>allocate(s),/客户|客商字段/);s.docs[order].fields['客户']=s.funds[0].customer;
 refusedUnchanged(s,()=>allocate(s,10000,'STALE',{fundVersion:0}),/余额版本/);
 refusedUnchanged(s,()=>allocate(s,10000,'STALE-SO',{orderVersion:-1}),/订单版本/);
 s=allocate(s);refusedUnchanged(s,()=>allocate(s,40000),/重复请求/);
 const other=structuredClone(s.docs[order]);other.id='SO-OTHER';s.docs[other.id]=other;
 refusedUnchanged(s,()=>allocateIncoming(s,{fund:'GAP15-IN',order:other.id,amount:30000,source:'GAP15-A'}),/请求内容不一致/);
});
test('GAP-15: legacy CNY keeps historical meaning when current book changes',()=>{
 const s=receive();delete s.funds[0].currency;delete s.funds[0].currencyVersion;delete s.funds[0].currencyBasis;
 const before=structuredClone(s.funds[0]);s.configuration.find(r=>r.type==='organization').content.currency='USD';
 assert.equal(incomingCurrency(s.funds[0]),'CNY');s.docs[order].fields['币种']='USD';refusedUnchanged(s,()=>allocate(s),/币种/);assert.deepEqual(s.funds[0],before);
 s.funds[0].currencyVersion=1;refusedUnchanged(s,()=>allocate(s),/币种缺失/);
});
test('GAP-15: opening receivable without SO also matches currency and deposit restrictions',()=>{
 let s=receive();const customerReference=accountingPartnerReference(s,s.funds[0].customer,'客户');s.receivables.push({id:'OPEN-AR',customer:s.funds[0].customer,org:s.organization,currency:'USD',importJob:'OPEN-JOB',amount:10000,open:10000,type:'无条件应收',date:'2026-09-01',...customerReference});
 const clear=()=>treasuryAction(s,'clear',{requestId:'GAP15-CLEAR',date:'2026-09-30',rows:[{fund:'GAP15-IN',receivable:'OPEN-AR',amount:10000}]},maker);
 refusedUnchanged(s,clear,/币种/);s.receivables[0].currency='CNY';s.funds[0].purpose='押金';refusedUnchanged(s,clear,/押金/);delete s.funds[0].purpose;
 s=clear();assert.equal(s.receivables[0].open,0);assert.equal(s.funds[0].allocated,10000);assert.equal(s.allocations.at(-1).currency,'CNY');
});
test('GAP-15: CREDIT checks submission and execution, then keeps source and idempotency',()=>{
 let made=create(seed(modules),modules,'CREDIT',maker),s=made.s,id=made.id;
 s=save(s,modules,id,{fields:{客户:s.docs[order].fields['客户'],订单:order,币种:'CNY',银行流水:'GAP15-DOC',到账金额:1000,分配金额:300}},maker);
 const mismatch=structuredClone(s);mismatch.docs[order].fields['币种']='USD';refusedUnchanged(mismatch,()=>command(mismatch,modules,id,'submit',maker),/币种/);
 s=command(s,modules,id,'submit',maker);s=command(s,modules,id,'approve',reviewer);
 const changed=structuredClone(s);changed.docs[order].fields['币种']='USD';refusedUnchanged(changed,()=>command(changed,modules,id,'execute',executor),/币种/);
 s=command(s,modules,id,'execute',executor);assert.equal(s.funds.at(-1).currency,'CNY');assert.equal(s.allocations.at(-1).source,id);assert.deepEqual(command(s,modules,id,'execute',executor),s);
});
test('GAP-15: unauthorized action refuses; backup restore preserves currency and balances',async()=>{
 let s=receive();refusedUnchanged(s,()=>treasuryAction(s,'allocate',{fund:'GAP15-IN',order,amount:100,source:'NO'},admin),/权限/);
 s=allocate(s);const pack=await makeBackup(s,admin);await verifyBackup(pack);const restored=await restoreBackup(s,pack,admin,{reason:'GAP15隔离副本回退',expectedRevision:s.revision});
 for(const key of ['funds','allocations','cashEvents','vouchers','docs'])assert.deepEqual(restored[key],s[key]);
});

test('GAP-15: a later foreign-currency clearing row rejects before direct calls consume the first',()=>{
 const s=receive(),customerReference=accountingPartnerReference(s,s.funds[0].customer,'客户');for(const [id,currency] of [['A-CNY','CNY'],['B-USD','USD']])s.receivables.push({id,customer:s.funds[0].customer,org:s.organization,currency,importJob:'OPEN-JOB',amount:10000,open:10000,type:'无条件应收',date:'2026-09-01',...customerReference});
 const d={id:'DIRECT-CLEAR',org:s.organization,date:'2026-09-30',maker:maker.id,fields:{期间:'2026-09'}};
 refusedUnchanged(s,()=>clearIncoming(s,d,[{fund:'GAP15-IN',receivable:'A-CNY',amount:10000},{fund:'GAP15-IN',receivable:'B-USD',amount:10000}]),/币种/);
});
