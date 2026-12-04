import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {seed,users} from '../src/erp-store.mjs';
import {setBusinessDate} from '../src/demo-state.mjs';
const modules=JSON.parse(fs.readFileSync(new URL('../src/modules.json',import.meta.url)));
const [maker,,,,admin]=users;

test('F-09: an unrestricted administrator sets the business date with evidence and audit history',()=>{
  const original=seed(modules),revision=original.revision;
  const changed=setBusinessDate(original,{date:'2026-10-15',reason:'进入十月演练并验证授权有效期',requestId:'DATE-1'},admin);
  assert.equal(original.accessDate,undefined,'原状态不被直接修改');assert.equal(changed.accessDate,'2026-10-15');assert.equal(changed.revision,revision+1);
  assert.deepEqual(changed.businessDateChanges.map(row=>[row.previous,row.date,row.reason,row.user]),[['2026-09-30','2026-10-15','进入十月演练并验证授权有效期','u5']]);
  assert.ok(changed.events.some(event=>event.action==='设置演示业务日'&&event.detail.includes('2026-09-30 → 2026-10-15')));
  const repeated=setBusinessDate(changed,{date:'2026-10-15',reason:'进入十月演练并验证授权有效期',requestId:'DATE-1'},admin);assert.equal(repeated.businessDateChanges.length,1);
});

test('F-09: invalid dates, missing evidence and business users cannot move the business clock',()=>{
  const s=seed(modules);assert.throws(()=>setBusinessDate(s,{date:'2026-02-30',reason:'错误日期'},admin),/业务日期不存在/);
  assert.throws(()=>setBusinessDate(s,{date:'2026-10-01',reason:''},admin),/调整依据/);
  assert.throws(()=>setBusinessDate(s,{date:'2026-10-01',reason:'无权调整'},maker),/系统管理员|授权/);
});
