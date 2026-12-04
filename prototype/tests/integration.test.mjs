import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {seed,users} from '../src/erp-store.mjs';
import {integrationAction as act,interfaceDifferences} from '../src/domain/integration.mjs';
import {investigationAction,investigationReceipt} from '../src/domain/interface-investigation.mjs';
import {visibleState} from '../src/domain/authorization.mjs';
const modules=JSON.parse(fs.readFileSync(new URL('../src/modules.json',import.meta.url))),[maker,,executor,,admin]=users,document='PO-202609-0001';
const enqueue=(s,id='SYNC-1',u=admin)=>act(s,'enqueue',{document,eventId:id},u);
const send=(s,id='SYNC-1',outcome='成功')=>act(s,'send',{id,outcome},admin);
let investigationSequence=0;
function queryOriginal(s,id){
 const run=(action,values={})=>{s=investigationAction(s,action,{id,requestId:'T27-INV-'+(++investigationSequence),expectedRevision:s.interfaceEvents.find(e=>e.id===id).investigation?.revision||0,...values},admin);};
 run('draft',{owner:admin.id,reason:'TEST-T27原事件具名查证'});run('assign');run('accept');
 return act(s,'query',{id,requestId:'T27-INV-'+(++investigationSequence),expectedRevision:s.interfaceEvents.find(e=>e.id===id).investigation.revision,finding:investigationReceipt(s,s.interfaceEvents.find(e=>e.id===id)).finding,evidence:'TEST-T27实际本地模拟回执核对'},admin);
}

test('T27: duplicate event and redelivery produce one external object and one receipt',()=>{
  let s=enqueue(seed(modules));const before=structuredClone(s);s=enqueue(s);assert.deepEqual(s,before);s=send(s);s=send(s);s=send(s,'SYNC-1','失败');
  assert.equal(s.externalObjects.length,1);assert.equal(s.externalReceipts.length,1);assert.equal(s.interfaceEvents[0].status,'已同步');assert.equal(interfaceDifferences(s)[0].status,'一致');assert.equal(s.interfaceEvents[0].attempts,3);
});
test('T27: older queued version does not overwrite the newer snapshot',()=>{
  let s=enqueue(seed(modules),'OLD');s.docs[document].version=2;s.docs[document].lines[0].qty=137;s=enqueue(s,'NEW');s=send(s,'NEW');s=send(s,'OLD');
  assert.equal(s.interfaceEvents[0].status,'已忽略');assert.equal(s.externalObjects[0].version,2);assert.equal(s.externalObjects[0].payload.lines[0].qty,137);assert.equal(s.externalReceipts.length,2);
});
test('T27: unknown receipt must be queried before retry or replacement; received event is not repeated',()=>{
  let s=send(enqueue(seed(modules)),'SYNC-1','未知已接收');assert.equal(s.interfaceEvents[0].status,'结果未知');assert.equal(s.externalObjects.length,1);
  assert.throws(()=>send(s),/先查/);assert.throws(()=>enqueue(s,'REPLACEMENT'),/先查询/);
  s=queryOriginal(s,'SYNC-1');assert.equal(s.interfaceEvents[0].status,'已同步');s=send(s);assert.equal(s.externalReceipts.length,1);
});
test('T27: unknown unreceived request and failure recover with the same event identity',()=>{
  let s=send(enqueue(seed(modules)),'SYNC-1','未知未接收');s=queryOriginal(s,'SYNC-1');assert.equal(s.interfaceEvents[0].status,'发送失败');assert.equal(s.externalObjects.length,0);
  s=send(s,'SYNC-1','失败');assert.equal(s.externalReceipts.length,0);s=send(s);assert.equal(s.externalReceipts.length,1);assert.equal(s.interfaceEvents[0].attempts,3);
});
test('T27: same-version mismatch remains a visible difference until a new corrected version is sent',()=>{
  let s=send(enqueue(seed(modules)));const original=s.externalObjects[0].payload.lines[0].qty;s.docs[document].lines[0].qty=original+7;
  assert.equal(interfaceDifferences(s)[0].status,'内容不一致');assert.throws(()=>enqueue(s),/不同对象版本或内容/);s=enqueue(s,'CONFLICT');s=send(s,'CONFLICT');assert.equal(s.interfaceEvents[1].status,'发送失败');assert.match(s.interfaceEvents[1].error,/同一对象版本/);assert.equal(s.externalObjects[0].payload.lines[0].qty,original);
  s.docs[document].version++;s=enqueue(s,'FIXED');s=send(s,'FIXED');assert.equal(interfaceDifferences(s)[0].status,'一致');assert.equal(s.externalObjects[0].payload.lines[0].qty,original+7);
});
test('interface writer, operation, source scope and immutable payload are enforced',()=>{
  let s=seed(modules);assert.throws(()=>enqueue(s,'MAKER',maker),/运行维护/);assert.throws(()=>enqueue(s,'DENIED',{...executor,operations:['read']}),/不允许/);
  const wrong=structuredClone(s);wrong.configuration.find(r=>r.type==='interface').content.writer='U8';assert.throws(()=>enqueue(wrong),/主写入方/);
  s.docs[document].fields['库位']='B库 01';assert.throws(()=>enqueue(s,'WRONG-WAREHOUSE',{...executor,warehouses:['A库']}),/仓库/);s=send(enqueue(s));delete s.docs[document];
  const restricted=visibleState(s,{...executor,warehouses:['A库']});assert.equal(restricted.interfaceEvents.length,0);assert.equal(restricted.externalObjects.length,0);assert.equal(restricted.externalReceipts.length,0);assert.equal(interfaceDifferences(s)[0].status,'本地来源缺失');assert.equal(interfaceDifferences(s)[0].remoteVersion,1);
  s.interfaceEvents[0].payload.lines[0].qty=1;assert.throws(()=>send(s),/校验不符/);
});
test('prequeued newer event cannot bypass an unknown original request',()=>{
  let s=enqueue(seed(modules),'OLDER');s.docs[document].version++;s=enqueue(s,'NEWER');s=send(s,'OLDER','未知未接收');
  assert.throws(()=>send(s,'NEWER'),/原事件结果未知/);assert.equal(s.externalObjects.length,0);s=queryOriginal(s,'OLDER');s=send(s,'NEWER');assert.equal(s.externalObjects[0].version,2);
});
test('source organization owns the writer rule, and historical receipts remain queryable after transition',()=>{
  let s=seed(modules);const original=s.configuration.find(r=>r.type==='interface');s.docs[document].org='二工厂';s.configuration.push({...structuredClone(original),id:'U8-SECOND',org:'二工厂',content:{...original.content,writer:'U8'}});
  assert.throws(()=>enqueue(s),/主写入方/);s.configuration.find(r=>r.id==='U8-SECOND').content.writer='ERP';s=enqueue(s);assert.equal(s.interfaceEvents[0].rule,'U8-SECOND');s=send(s,'SYNC-1','未知已接收');
  s.configuration.find(r=>r.id==='U8-SECOND').content.writer='U8';s=queryOriginal(s,'SYNC-1');assert.equal(s.interfaceEvents[0].status,'已同步');assert.equal(s.externalReceipts.length,1);assert.throws(()=>enqueue(s,'NEW'),/主写入方/);
});
