import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {seed,users} from '../src/erp-store.mjs';
import {setBusinessDate} from '../src/demo-state.mjs';
const modules=JSON.parse(fs.readFileSync(new URL('../src/modules.json',import.meta.url))),admin=users.find(u=>u.role==='系统管理员');
const payload={date:'2026-10-15',reason:'U1有效业务日控制',requestId:'U1-DATE-1'};
test('U1-F09 authorized change records history and audit without rewriting business facts',()=>{
 const before=seed(modules),copy=structuredClone(before),after=setBusinessDate(before,payload,admin);
 assert.deepEqual(before,copy);assert.equal(after.accessDate,payload.date);assert.equal(after.revision,before.revision+1);
 assert.equal(after.businessDateChanges.length,1);assert.deepEqual(after.businessDateChanges[0],{...after.businessDateChanges[0],requestId:payload.requestId,previous:'2026-09-30',date:payload.date,reason:payload.reason,user:admin.id});
 assert.equal(after.events.length,before.events.length+1);assert.equal(after.events.at(-1).action,'设置演示业务日');
 for(const key of ['docs','batches','vouchers','moves','payables','receivables'])assert.deepEqual(after[key],before[key],key);
});
test('U1-F09 denied users and missing evidence fail atomically',()=>{
 for(const user of [...users.filter(u=>u.id!==admin.id),{...admin,scope:'其他组织'},{...admin,warehouses:['原料库 A-01']}]){
  const before=seed(modules),copy=structuredClone(before);assert.throws(()=>setBusinessDate(before,payload,user),/设置业务日需要未限制组织和仓库范围的系统管理员/);assert.deepEqual(before,copy);
 }
 for(const [change,expectedError] of [[{...payload,reason:''},/请填写业务日调整依据/],[{...payload,reason:'  '},/请填写业务日调整依据/],[{...payload,date:'2026-02-30'},/业务日期不存在/]]){const before=seed(modules),copy=structuredClone(before);assert.throws(()=>setBusinessDate(before,change,admin),expectedError);assert.deepEqual(before,copy);}
});
test('U1-F09 identical request preserves revision events and complete state',()=>{
 const once=setBusinessDate(seed(modules),payload,admin);assert.deepEqual(setBusinessDate(once,payload,admin),once);
});
test('U1-F09 conflicting request is rejected without mutation',()=>{
 const once=setBusinessDate(seed(modules),payload,admin),copy=structuredClone(once);
 for(const change of [{...payload,date:'2026-10-16'},{...payload,reason:'另一个依据'}]){assert.throws(()=>setBusinessDate(once,change,admin),/同一业务日调整标识/);assert.deepEqual(once,copy);}
});
