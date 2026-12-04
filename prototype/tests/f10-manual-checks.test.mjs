import test from 'node:test';import assert from 'node:assert/strict';import fs from 'node:fs';
import {seed,create,save,command,lineDefaults,schema,users} from '../src/erp-store.mjs';
const modules=JSON.parse(fs.readFileSync(new URL('../src/modules.json',import.meta.url))),[maker,,executor]=users;
function approve(s,id){s=command(s,modules,id,'submit',maker);while(s.docs[id].status==='待审核'){const p=s.docs[id].approvalPlan;s=command(s,modules,id,'approve',users.find(u=>u.id===p.steps[p.index]));}return s;}
test('F10 manual first and second rows never inherit checked seed examples',()=>{
 const s=seed(modules);let checked=0;
 for(const [kind,fields] of Object.entries(schema))for(const [key,,type] of fields)if(type==='check'){
  checked++;assert.equal(lineDefaults(kind,0)[key],false,kind+'.'+key);assert.equal(lineDefaults(kind,1)[key],false,kind+'.'+key);
 }
 assert.ok(checked>0);for(const [kind,key]of [['checks','pass'],['maintenance','pass'],['documents','received']]){const m=modules.find(m=>m.kind===kind);assert.equal(s.docs[m.code+'-202609-0001'].lines[0][key],true,'explicit seed example');assert.equal(create(s,modules,m.code,maker).s.docs[m.code+'-202609-0002']?.lines.length,0,'manual document has no seeded checks');}
});
test('F10 saving explicit check preserves it without checking the second row',()=>{
 for(const code of ['HAZ','EQ','EXPORT']){const m=modules.find(m=>m.code===code),key=code==='EXPORT'?'received':'pass';let {s,id}=create(seed(modules),modules,code,maker);const lines=[lineDefaults(m.kind),lineDefaults(m.kind,1)];lines[0][key]=true;s=save(s,modules,id,{lines},maker);const restored=JSON.parse(JSON.stringify(s));assert.equal(restored.docs[id].lines[0][key],true);assert.equal(restored.docs[id].lines[1][key],false);}
});
test('F10 unchecked HAZ EQ EXPORT retain existing submission or execution gates and no mutation',()=>{
 for(const [code,message]of [['HAZ',/受控入库检查未通过/],['EQ',/设备验收项尚未全部通过/],['EXPORT',/出口市场准入要求的单证尚未收齐/]]){
  let s=seed(modules),id=code+'-202609-0001';
  if(code==='EQ')s=save(s,modules,id,{fields:{设备:'发酵罐 T-02'}},maker);
  if(code==='EXPORT'){
   s=approve(s,'SO-202609-0001');
   s.configuration.push({id:'F10-EXPORT-INPUT',type:'exportMarket',key:'东南亚:生物多糖A:食品配料',name:'TEST-出口准入输入',content:{market:'东南亚',item:'生物多糖A',use:'食品配料',documents:['装箱单'],basis:'TEST-仅用于验证现有单证门禁'},version:1,status:'有效',effective:'2026-01-01',org:s.organization,maker:'u5',reviewer:'u2',publisher:'u5',evidence:'TEST',history:[]});
   s=save(s,modules,id,{fields:{订单:'SO-202609-0001'}},maker);
  }
  const key=code==='EXPORT'?'received':'pass';s=save(s,modules,id,{lines:s.docs[id].lines.map(l=>({...l,[key]:false}))},maker);if(code!=='EXPORT')s=approve(s,id);const before=structuredClone(s);assert.throws(()=>command(s,modules,id,code==='EXPORT'?'submit':'execute',code==='EXPORT'?maker:executor),message,code);assert.deepEqual(s,before,code+' rejected atomically');
 }
});
