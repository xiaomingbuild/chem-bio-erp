import test from 'node:test';import assert from 'node:assert/strict';import fs from 'node:fs';
import {seed,users,save,command,lineDefaults,schema,requiredHeaderField} from '../src/erp-store.mjs';
import {withOutsourcingTrustee} from './helpers/production-fixtures.mjs';
const modules=JSON.parse(fs.readFileSync(new URL('../src/modules.json',import.meta.url))),[maker,,executor]=users;
function approved(s,id){s=command(s,modules,id,'submit',maker);while(s.docs[id].status==='待审核'){const p=s.docs[id].approvalPlan;s=command(s,modules,id,'approve',users.find(u=>u.id===p.steps[p.index]));}return s;}
test('U1-F03 OUT rejects empty fee but accepts explicit zero without payable',()=>{
 for(const fee of ['',0]){let s=withOutsourcingTrustee(seed(modules),modules),id='OUT-202609-0001';s=save(s,modules,id,{fields:{加工费:fee}},maker);s=approved(s,id);const before=structuredClone(s);
  if(fee===''){assert.throws(()=>command(s,modules,id,'execute',executor),/请填写加工费/);assert.deepEqual(s,before);}else{let next=command(s,modules,id,'execute',executor);
   // WP-FIX F6 PUR-14（U26）：演示委外单余料 10 在外，任务保持“委外在外”，余料收回后完成（调用方式调整，已完成断言不变）。
   assert.equal(next.docs[id].status,'委外在外');next=command(next,modules,id,'receiveOutsourcing',executor,{requestId:'U1-F03-BACK',batch:next.docs[id].lines[0].outsideBatch,qty:10});
   assert.equal(next.docs[id].status,'已完成');assert.equal(next.payables.length,s.payables.length);}
 }
});
test('U1-F04 execution requirements differ from submission without making optional fields mandatory',()=>{
 const s=seed(modules);for(const [code,keys]of Object.entries({RCV:['皮重时间','皮重'],SHIP:['磅单号','毛重','皮重'],REL:['批记录','偏差结案'],EQ:['实际清洗开始时间','实际清洗完成时间','清洗证据','复核依据'],OUT:['加工费']})){
  const m=modules.find(m=>m.code===code),d=s.docs[code+'-202609-0001'];for(const key of keys){assert.equal(requiredHeaderField(d,m,key,false),false,code+' submit '+key);assert.equal(requiredHeaderField(d,m,key,true),true,code+' execute '+key);}
 }
});
test('U1-F06 count variance follows actual batch account and rejects absent account atomically',()=>{
 for(const account of ['1405 库存商品',undefined]){let s=seed(modules),b=s.batches[0],id='COUNT-202609-0001';Object.assign(b,{item:'葡萄糖',account,qty:100,cost:100000,ranges:[{start:0,end:100}],rangeEnd:100});s=save(s,modules,id,{lines:[{id:'L1',batch:b.id,item:b.item,book:100,actual:98,reason:'U1实盘依据'}]},maker);s=approved(s,id);const before=structuredClone(s);
 if(!account){assert.throws(()=>command(s,modules,id,'execute',executor),/缺少账务科目/);assert.deepEqual(s,before);}else{const next=command(s,modules,id,'execute',executor);assert.equal(next.vouchers.at(-1).lines.find(l=>l.credit>0).account,account);}
 }
});
test('U1-F10 every manually added check field starts false',()=>{
 const wrong=[];for(const [kind,fields]of Object.entries(schema))for(const [key,,type]of fields)if(type==='check'&&lineDefaults(kind)[key]!==false)wrong.push(kind+'.'+key);assert.deepEqual(wrong,[],'人工新增明细不得默认通过或收齐');
});
