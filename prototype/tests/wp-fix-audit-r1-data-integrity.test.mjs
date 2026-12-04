import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {installBrowserStorage} from './helpers/browser-storage-fakes.mjs';
import {users,create,save,command} from '../src/erp-store.mjs';
import {demoSeed,setBusinessDate} from '../src/demo-state.mjs';
import {storedState,pageView} from '../src/state/page-load.mjs';
import {makeBackup,restoreBackup} from '../src/domain/recovery.mjs';
import {headers} from '../src/domain/document-model.mjs';
import {derived} from '../src/domain/document-create.mjs';
import {seed} from '../src/erp-store.mjs';

// WP-FIX 最终全面复查第 1 轮（数据完整性）：AUD-1-data-integrity-1 … -7。None of these maps to a §14.4 U scenario
// except -2 (U07) and -3 (U10), which are covered by tests/wp-fix-f7c-r1.test.mjs; test names carry the WP-FIX ID.
installBrowserStorage();
const modules=JSON.parse(fs.readFileSync(new URL('../src/modules.json',import.meta.url)));
const [maker,reviewer,executor,,admin]=users;
const demoState=()=>storedState(demoSeed(modules),modules);
const restore=(s,pack,reason='演练恢复')=>restoreBackup(s,pack,admin,{reason,expectedRevision:s.revision});
const backup=async s=>JSON.parse(JSON.stringify(await makeBackup(s,admin)));

// ---------------------------------------------------------------- -1 (F1-R3-01) execution header field kept on load
test('WP-FIX AUD-1-data-integrity-1 (STATE-01, F1-R3-01): a header field that execution writes is never removed on load, even when it holds the page default',()=>{
  const stored=demoSeed(modules),rd=stored.docs['RD-202609-0001'],m=modules.find(row=>row.code==='RD');
  assert.equal(rd.status,'已完成');assert.ok(m.executionFields.includes('转移包'));
  const value=headers(m)['转移包'];assert.ok(value,'转移包须有页面默认值，本例才有意义');
  rd.fields['转移包']=value;delete rd.snapshot.fields['转移包'];
  const loaded=pageView(structuredClone(stored),modules);
  assert.equal(loaded.docs[rd.id].fields['转移包'],value,'执行写入的表头字段不能当作加载默认值移除');
  assert.ok(!loaded.events.some(e=>e.migration==='STATE-01-load-default-drift'&&e.document===rd.id));
});

// ---------------------------------------------------------------- -4 no document number reused after a restore
test('WP-FIX AUD-1-data-integrity-4 (§13.2 恢复后不能覆盖已有事件): after a restore a new document never reuses a number or bank instruction of the replaced state',async()=>{
  let s=demoState();const pack=await backup(s);
  const before=create(s,modules,'PAY',maker);s=before.s;
  const sent={id:before.id,instruction:s.docs[before.id].fields['银行指令']};
  const po=create(s,modules,'PR',maker);s=po.s;
  s=await restore(s,pack);
  assert.ok(!s.docs[sent.id],'恢复后备份之后的单据不在当前表中');
  const after=create(s,modules,'PAY',maker);
  assert.notEqual(after.id,sent.id,'恢复后新建付款单不得复用恢复前已出现的单号');
  assert.notEqual(after.s.docs[after.id].fields['银行指令'],sent.instruction,'不得复用恢复前的银行指令号');
  const pr=create(after.s,modules,'PR',maker);
  assert.notEqual(pr.id,po.id,'其他单据类型同样不复用');
  // Numbers stay unique after the reserved range: two further documents get two new numbers.
  const next=create(pr.s,modules,'PAY',maker);
  assert.ok(![sent.id,after.id].includes(next.id));
});

// ---------------------------------------------------------------- -5 restore keeps post-backup audit
test('WP-FIX AUD-1-data-integrity-5 (§2.3 审计只追加): audit events recorded between backup and restore stay in the operation audit',async()=>{
  let s=demoState();const pack=await backup(s);
  const made=create(s,modules,'PR',maker);s=made.s;
  s=command(s,modules,made.id,'cancel',maker,{reason:'备份后的操作'});
  const recorded=s.events.filter(e=>e.document===made.id);
  assert.ok(recorded.length>=2);
  s=await restore(s,pack);
  const kept=s.events.filter(e=>e.document===made.id);
  assert.deepEqual(kept.map(e=>e.id),recorded.map(e=>e.id),'恢复不得截断备份之后的操作审计');
  assert.ok(kept.every(e=>e.preRestore),'恢复前事件标明来自被替换的数据');
  assert.equal(new Set(s.events.map(e=>e.id)).size,s.events.length,'事件不重复');
  assert.equal(s.events.at(-1).action,'恢复演示备份');
});

// ---------------------------------------------------------------- -6 derived document dated on the business date
test('WP-FIX AUD-1-data-integrity-6 (STATE-03, §12.4): a derived document is dated on the business date of its number period, keeping the source date as a reference',()=>{
  let s=demoState();
  s=setBusinessDate(s,{date:'2026-10-05',reason:'进入十月业务'},admin);
  const po=s.docs['PO-202609-0001'];assert.equal(po.date,'2026-09-25');
  const next=command(s,modules,po.id,'execute',executor,{quantities:{L1:10},requestId:'AUD-DI-6-RCV'});
  const rcv=Object.values(next.docs).filter(d=>d.code==='RCV'&&d.source===po.id).at(-1);
  assert.match(rcv.id,/^RCV-202610-/);
  assert.equal(rcv.date,'2026-10-05','派生单据日期取业务日，与单号期间一致');
  assert.equal(rcv.sourceDate,'2026-09-25','来源单据日期另行保留');
  // A directly created receipt on the same business date has the same date and number period.
  const direct=create(next,modules,'RCV',maker);
  assert.match(direct.id,/^RCV-202610-/);assert.equal(direct.s.docs[direct.id].date,rcv.date);
  // Guard: without a business date (seed generation) a derived document keeps its source date, and a business date
  // earlier than the source date never dates it before its source.
  const plain=seed(modules),parent=plain.docs['PO-202609-0001'];
  assert.equal(plain.accessDate,undefined);assert.equal(derived(plain,modules,parent,'RCV').date,parent.date);
  const early=structuredClone(plain);early.accessDate='2026-09-20';
  assert.equal(derived(early,modules,early.docs[parent.id],'RCV').date,parent.date);
  // In the source's own period the derived document keeps the source date (number and date already share the period).
  const same=structuredClone(plain);same.accessDate='2026-09-30';
  assert.equal(derived(same,modules,same.docs[parent.id],'RCV').date,parent.date);
});

// ---------------------------------------------------------------- -7 (P3) load writes no unaudited partner metadata
test('WP-FIX AUD-1-data-integrity-7 (STATE-01): loading fresh demo data changes no stored document without an audit entry',()=>{
  const stored=demoSeed(modules),loaded=storedState(structuredClone(stored),modules);
  const audited=new Set(loaded.events.slice(stored.events.length).map(e=>e.document));
  const changed=Object.keys(stored.docs).filter(id=>JSON.stringify(stored.docs[id])!==JSON.stringify(loaded.docs[id])&&!audited.has(id));
  assert.deepEqual(changed,[],'加载不得无审计地改写已存储单据');
  // A cancelled document naming a restricted customer is not given customer identity metadata either.
  const closed=Object.values(stored.docs).find(d=>d.status==='已取消');assert.ok(closed,'演示数据须有已取消单据');
  closed.fields['限定客户']='华北食品配料有限公司';
  assert.deepEqual(storedState(structuredClone(stored),modules).docs[closed.id],closed,'已取消单据加载后不变');
});
