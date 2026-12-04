import test from 'node:test';import assert from 'node:assert/strict';import fs from 'node:fs';
import {seed,users} from '../src/erp-store.mjs';import {resetDemo} from '../src/demo-state.mjs';
const modules=JSON.parse(fs.readFileSync(new URL('../src/modules.json',import.meta.url)));
test('independent U04: whole-dataset reset requires current unrestricted administrator execution access',()=>{
 const s=seed(modules),before=JSON.stringify(s);s.batches.push({id:'OTHER-ORG-SENTINEL',org:'示例化工生物 · 二工厂',qty:7,cost:3711});const protectedData=JSON.stringify(s);
 for(const actor of [users[0],{...users[4],scope:s.organization},{...users[4],warehouses:['原料库']},{...users[4],operations:['read']},{...users[4],modules:['HOME']}])assert.throws(()=>resetDemo(s,modules,actor),/管理员|不允许|没有该功能/);
 assert.equal(JSON.stringify(s),protectedData);s.configuration.push({id:'REVOKED',type:'permission',status:'有效',effective:'2026-09-01',version:5,content:{user:'u5',role:'系统管理员',operations:['查询'],scope:''}});assert.throws(()=>resetDemo(s,modules,users[4]),/不允许执行/);assert.ok(s.batches.some(b=>b.id==='OTHER-ORG-SENTINEL'));
 const clean=JSON.parse(before);clean.revision=911;const result=resetDemo(clean,modules,users[4]);assert.equal(result.revision,912);assert.equal(result.events.at(-1).action,'重置演示数据');assert.equal(result.events.at(-1).actor,'u5');assert.equal(clean.revision,911);
});
