import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {srcTree,hasCode,findCode,pageSource} from './helpers/source-ast.mjs';
import {installBrowserStorage,fakeWebStorage} from './helpers/browser-storage-fakes.mjs';
import {users,seed,create,save,command} from '../src/erp-store.mjs';
import {demoSeed,setBusinessDate,resetDemo} from '../src/demo-state.mjs';
import {migrateState} from '../src/state/migration.mjs';
import {stateRegistry} from '../src/state/registry.mjs';
import {storedState,pageView} from '../src/state/page-load.mjs';
import {makeBackup,verifyBackup,restoreBackup,recoveryAction,recoveryDifferences} from '../src/domain/recovery.mjs';
import {treasuryAction} from '../src/domain/treasury.mjs';
import {transferAction} from '../src/domain/transfers.mjs';
import {lineDefaults,headers} from '../src/domain/document-model.mjs';

// WP-FIX F3 数据完整性（其余）：STATE-02 … STATE-08. None of these maps to a §14.4 U scenario; the test names carry the
// WP-FIX issue ID only. The browser storage is replaced by the in-memory fakes in tests/helpers/browser-storage-fakes.mjs.
const browser=installBrowserStorage();
const storage=await import('../src/adapters/storage.mjs');
const modules=JSON.parse(fs.readFileSync(new URL('../src/modules.json',import.meta.url)));
const [maker,reviewer,executor,,admin]=users;
const read=relative=>fs.readFileSync(new URL(relative,import.meta.url),'utf8');
const restore=(s,pack,reason='演练恢复')=>restoreBackup(s,pack,admin,{reason,expectedRevision:s.revision});
const recover=(s,id,bookDate='2026-09-30')=>{
  s=recoveryAction(s,'prepare',{id,bookDate,reason:'按原记录承接'},maker);s=recoveryAction(s,'approve',{id},reviewer);return recoveryAction(s,'execute',{id},executor);
};
const pending=s=>(s.recoveryQueue||[]).filter(r=>r.status!=='已承接');
const demoState=()=>storedState(demoSeed(modules),modules);

test('WP-FIX STATE-02: a second restore keeps the incoming bank fact still waiting from the first restore, even when stock moved in between',async()=>{
  let s=demoState();const pack=JSON.parse(JSON.stringify(await makeBackup(s,admin)));
  s=treasuryAction(s,'incoming',{number:'F3-BANK-AFTER-BACKUP',customer:'华北食品配料有限公司',amount:50000,currency:'CNY',date:'2026-09-30'},executor);
  s=await restore(s,pack,'第一次恢复');
  assert.deepEqual(pending(s).map(r=>[r.type,r.number]),[['到账事实','F3-BANK-AFTER-BACKUP']]);
  // A physical receipt is still allowed while the bank fact waits; it makes the next restore a physical one.
  const transfer=s.demoScenarios?.transfer||Object.values(s.docs).find(d=>d.code==='MOV'&&d.transfer)?.id;
  s=transferAction(s,'receive',{document:transfer,line:'L1',qty:5,date:'2026-09-30',requestId:'F3-STATE02-RCV',reason:'到货签收'},executor);
  assert.deepEqual(recoveryDifferences(s,pack.snapshot).map(r=>r.type).sort(),['到账事实','实物及关联业务事实'].sort(),'预览须列出仍待承接的到账事实');
  s=await restore(s,pack,'第二次恢复');
  const queue=pending(s);
  assert.deepEqual(queue.map(r=>r.type).sort(),['到账事实','实物及关联业务事实'].sort(),'第二次恢复不得丢失待承接的到账事实');
  const bank=queue.find(r=>r.type==='到账事实'),physical=queue.find(r=>r.type==='实物及关联业务事实');
  assert.equal(bank.number,'F3-BANK-AFTER-BACKUP');assert.equal(bank.amount,50000);assert.equal(bank.date,'2026-09-30');
  assert.equal(s.restoreRuns.at(-1).pending,2);
  // The physical continuation restores the related cash table as a whole, so it is taken over first.
  let early=recoveryAction(s,'prepare',{id:bank.id,bookDate:'2026-09-30',reason:'按原流水承接'},maker);early=recoveryAction(early,'approve',{id:bank.id},reviewer);
  assert.throws(()=>recoveryAction(early,'execute',{id:bank.id},executor),/先承接实物及关联业务事实/);
  const epoch=s.dataEpoch;s=recover(s,physical.id);s=recover(s,bank.id);
  assert.equal(s.dataEpoch,epoch,'承接实物事实不得把状态纪元改回恢复前（否则恢复前的草稿会重新生效）');
  assert.equal(pending(s).length,0);
  assert.equal(s.cashEvents.filter(e=>e.number==='F3-BANK-AFTER-BACKUP').length,1,'到账事实承接一次');
  assert.ok(s.moves.some(m=>m.requestId==='F3-STATE02-RCV'||m.source==='F3-STATE02-RCV'||JSON.stringify(m).includes(transfer)),'实物签收随实物事实承接');
});

test('WP-FIX STATE-03: a new document takes its date and number period from the business date, so it does not fall into a closed September',()=>{
  let s=seed(modules);
  s=setBusinessDate(s,{date:'2026-10-08',reason:'进入十月业务'},admin);
  (s.periods['2026-09']||={}).closed=true;
  const first=create(s,modules,'PR',maker),d=first.s.docs[first.id];
  assert.equal(d.date,'2026-10-08','新单据日期取业务日');
  assert.equal(first.id,'PR-202610-0001','单号期间取业务日');
  const second=create(first.s,modules,'PR',maker);
  assert.equal(second.id,'PR-202610-0002');
  const saved=save(second.s,modules,first.id,{fields:{...d.fields,业务日期:d.date}},maker);
  assert.equal(saved.docs[first.id].date,'2026-10-08');
  // Guard: without a business date the existing default stays; an explicit number date still decides the period.
  const plain=create(seed(modules),modules,'PR',maker);
  assert.equal(plain.s.docs[plain.id].date,'2026-09-25');assert.match(plain.id,/^PR-202609-\d{4}$/);
  const explicit=create(s,modules,'FA',maker,'2026-11-02');
  assert.match(explicit.id,/^FA-202611-\d{4}$/);assert.equal(explicit.s.docs[explicit.id].date,'2026-11-02');
  // The page state carries the shown business date; a new document is dated on it.
  const page=demoState(),made=create(page,modules,'PR',maker);
  assert.equal(made.s.docs[made.id].date,page.accessDate);
});

test('WP-FIX STATE-03 (review r1): a period-bearing document created on an October business date carries 期间 2026-10, so it is not submitted into the closed September',()=>{
  let s=seed(modules);
  s=setBusinessDate(s,{date:'2026-10-08',reason:'进入十月业务'},admin);
  (s.periods['2026-09']||={}).closed=true;
  // Every document type with a 期间 header except the period close (which keeps the opening period) takes the business
  // date's period, like its number and date.
  const periodic=modules.filter(m=>[...m.fields,...m.executionFields].includes('期间')&&m.code!=='CLOSE').map(m=>m.code);
  assert.deepEqual(periodic.sort(),['ALLOC','CO','CONT','VAR','VOUCH','WIP'].sort());
  for(const code of periodic){
    const made=create(s,modules,code,maker),d=made.s.docs[made.id];
    assert.equal(made.id,code+'-202610-0001');assert.equal(d.date,'2026-10-08');
    assert.equal(d.fields['期间'],'2026-10',code+' 的期间须取业务日所在期间');
  }
  // The voucher made on the October business date is submitted into October, not rejected for the closed September.
  const voucher=create(s,modules,'VOUCH',maker),v=voucher.s.docs[voucher.id];
  const filled={...headers(modules.find(m=>m.code==='VOUCH')),...Object.fromEntries(Object.entries(v.fields).filter(([,x])=>x!==''))};
  assert.equal(filled['期间'],'2026-10');
  const saved=save(voucher.s,modules,voucher.id,{fields:filled,lines:[lineDefaults('voucher'),lineDefaults('voucher',1)]},maker);
  const submitted=command(saved,modules,voucher.id,'submit',maker);
  assert.equal(submitted.docs[voucher.id].approval,'待审核');assert.equal(submitted.docs[voucher.id].fields['期间'],'2026-10');
  // Guard: without a business date (seed generation) the existing 期间 default stays; an explicit date decides the period.
  const plain=create(seed(modules),modules,'VOUCH',maker);
  assert.equal(plain.s.docs[plain.id].fields['期间'],'2026-09');
  const explicit=create(s,modules,'VOUCH',maker,'2026-11-02');
  assert.equal(explicit.s.docs[explicit.id].fields['期间'],'2026-11');
  // The period close keeps its own rule (the opening period), unchanged.
  const close=create(s,modules,'CLOSE',maker);
  assert.equal(close.s.docs[close.id].fields['期间'],s.openingPeriod||'2026-09');
});

test('WP-FIX STATE-04: a draft kept in the tab is dropped, not silently reloaded, after a restore or a demo reset',async()=>{
  const drafts=await import('../src/state/draft-cache.mjs');
  const tab=fakeWebStorage(),store=drafts.webStore(tab);
  let s=demoState();const d=Object.values(s.docs).find(x=>x.status==='草稿');assert.ok(d,'演示数据须含草稿单据');
  const content={version:d.version,fields:{...d.fields,备注:'只在本标签页输入的内容'},lines:d.lines,attachments:[]};
  drafts.writeDraft(store,s,d,content);
  const same=drafts.readDraft(store,s,d);
  assert.equal(same.draft.fields.备注,'只在本标签页输入的内容');assert.equal(same.conflict,false);
  // Restore: the document comes back with the same number and version, the draft belongs to the discarded data.
  const pack=JSON.parse(JSON.stringify(await makeBackup(s,admin)));const restored=await restore(s,pack);
  assert.equal(restored.docs[d.id].version,d.version);
  assert.notEqual(restored.dataEpoch,s.dataEpoch,'恢复产生新的状态纪元');
  const afterRestore=drafts.readDraft(store,restored,restored.docs[d.id]);
  assert.equal(afterRestore.draft,null,'恢复后不得按单号＋版本重新加载旧草稿');assert.equal(afterRestore.discarded,true);
  assert.equal(tab.getItem(drafts.draftKey(d.id)),null,'旧草稿已清除');
  // Reset: same.
  drafts.writeDraft(store,restored,restored.docs[d.id],content);
  const reset=resetDemo(restored,modules,admin);
  assert.ok(reset.dataEpoch&&reset.dataEpoch!==restored.dataEpoch,'重置产生新的状态纪元');
  assert.equal(drafts.readDraft(store,reset,reset.docs[d.id]).draft,null,'重置后不得重新加载旧草稿');
  // A legacy draft (no epoch, no content fingerprint) cannot be checked and is dropped.
  tab.setItem(drafts.draftKey(d.id),JSON.stringify(content));
  assert.equal(drafts.readDraft(store,s,d).draft,null);
  // A document changed under the same version (replaced data) does not take the draft either.
  drafts.writeDraft(store,s,d,content);
  const replaced={...d,fields:{...d.fields,备注:'另一份数据'}};
  assert.equal(drafts.readDraft(store,s,replaced).draft,null);
  // A newer stored version keeps the draft and reports the conflict, as before.
  drafts.writeDraft(store,s,d,content);
  const newer=drafts.readDraft(store,s,{...d,version:d.version+1});
  assert.equal(newer.conflict,true);assert.equal(newer.draft.fields.备注,'只在本标签页输入的内容');
  // clearDrafts removes every draft and nothing else.
  tab.setItem('erp-list-PR','{}');drafts.writeDraft(store,s,d,content);drafts.clearDrafts(store);
  assert.equal(tab.getItem(drafts.draftKey(d.id)),null);assert.equal(tab.getItem('erp-list-PR'),'{}');
  // The page uses these helpers: drafts are read with the state epoch, the form reloads when the epoch changes, and a
  // tab that sees a new epoch from another tab clears its own drafts.
  // WP-04 R2: the page is main.jsx and the files split from it (helpers/source-ast.mjs pageTree/pageSource).
  const main=pageSource();
  // WP-04 R1-pre: the three facts below are checked on the syntax tree (tests/helpers/source-ast.mjs); the draft-key
  // check reads a string that formatting does not change.
  const tree=srcTree('main.jsx');
  assert.ok(hasCode(tree,'readDraft(sessionStore,rawState,draftDoc)'),'表单草稿须经 readDraft 按状态纪元与内容指纹校验');
  assert.ok(hasCode(tree,'useEffect(() => {$$}, [d?.id, d?.version, view, rawState.dataEpoch]);'),'状态纪元变化时表单须重新加载');
  assert.ok(findCode(tree,'useEffect(()=>{if(epochSeen.current===rawState.dataEpoch)return; $$},...$$)')
    .some(hit=>hasCode(hit.node,'clearDrafts(sessionStore)')),'其他标签页恢复或重置后须清除本标签页草稿');
  assert.doesNotMatch(main,/["']erp-draft-["']/,'草稿键只由 draft-cache 生成');
});

test('WP-FIX STATE-05: after the page load every seeded non-draft document equals its stored text and approves/executes exactly as stored',()=>{
  const stored=demoSeed(modules);
  const raw=migrateState(structuredClone(stored));raw.accessDate??=stateRegistry.accessDate.hydrateDefault;
  const loaded=storedState(structuredClone(stored),modules),view=pageView(structuredClone(stored),modules);
  const frozen=Object.values(stored.docs).filter(d=>!['草稿','已退回'].includes(d.status));
  assert.ok(frozen.length>=70,'演示数据须含足够的非草稿单据');
  for(const d of frozen)for(const [label,s] of [['存储状态',loaded],['页面视图',view]]){
    const after=s.docs[d.id];
    assert.deepEqual(after.fields,d.fields,label+' '+d.id+' 表头');assert.deepEqual(after.lines,d.lines,label+' '+d.id+' 明细');
    assert.deepEqual(after.snapshot,d.snapshot,label+' '+d.id+' 批准快照');
  }
  const outcome=(s,id,type,user)=>{
    try{const next=command(s,modules,id,type,user),doc=next.docs[id];return {ok:true,status:doc.status,approval:doc.approval,execution:doc.execution,version:doc.version,fields:doc.fields,lines:doc.lines};}
    catch(error){return {ok:false,error:error.message};}
  };
  let succeeded=0;
  for(const d of frozen){
    const approver=users.find(u=>u.id===d.approvalPlan?.steps?.[d.approvalPlan.index])||reviewer;
    for(const [type,user] of [['approve',approver],['execute',executor]]){
      const expected=outcome(raw,d.id,type,user),actual=outcome(loaded,d.id,type,user);
      assert.deepEqual(actual,expected,d.id+' '+d.status+' '+type+'：加载后的办理结果须与存储正文一致');
      // Parity covers every status (an action a status does not allow fails alike); a document waiting for exactly
      // this action must not fail because its text no longer matches the version it was approved in.
      const due=type==='approve'?d.status==='待审核':d.status==='已批准';
      if(due&&!actual.ok)assert.doesNotMatch(actual.error,/偏离|批准正文|送审批准版本/,d.id+' '+type+'：不得因加载改写而偏离批准正文');
      if(actual.ok)succeeded++;
    }
  }
  assert.ok(succeeded>=2,'至少有待审核与已批准单据真正办理成功');
});

test('WP-FIX STATE-06: the pre-restore archive is kept under its own storage key, so repeated restores do not grow the business state',async()=>{
  const key='cb-f3-state06';
  await storage.writeState(key,demoState());
  const pack=JSON.parse(JSON.stringify(await makeBackup(await storage.readState(key),admin)));
  const sizes=[],archives=[];
  for(const reason of ['第一次恢复','第二次恢复','第三次恢复']){
    const current=await storage.readState(key),next=await restore(current,pack,reason);
    archives.push({id:next.restoreArchives.at(-1).id,revision:current.revision,batches:current.batches});
    await storage.writeState(key,next,{expectedRevision:current.revision});
    sizes.push(JSON.stringify(browser.indexedDB.raw('cb-erp-prototype','business-state').get(key)).length);
  }
  assert.ok(sizes[2]-sizes[0]<sizes[0]*0.05,'三次恢复后业务状态不得每次增加一份完整快照：'+sizes.join(' → '));
  const stored=await storage.readState(key);
  assert.equal(stored.restoreArchives.length,3);
  for(const row of stored.restoreArchives)assert.equal(Object.hasOwn(row,'snapshot'),false,'业务状态只保留快照目录');
  for(const archive of archives){
    const snapshot=await storage.readRestoreArchive(key,archive.id);
    assert.equal(snapshot.revision,archive.revision,'恢复前快照可按恢复记录取回');assert.deepEqual(snapshot.batches,archive.batches);
    assert.equal(Object.hasOwn(snapshot,'restoreArchives'),false);
  }
  // A state saved before this change carries the snapshot inline; the next save moves it to its own key.
  const {splitRestoreArchives}=await import('../src/state/restore-archives.mjs');
  const legacy=structuredClone(stored);legacy.restoreArchives[0]={...legacy.restoreArchives[0],snapshot:{revision:1}};
  const split=splitRestoreArchives(legacy);
  assert.deepEqual(split.archives,[{id:legacy.restoreArchives[0].id,snapshot:{revision:1}}]);
  assert.equal(Object.hasOwn(split.state.restoreArchives[0],'snapshot'),false);assert.equal(Object.hasOwn(legacy.restoreArchives[0],'snapshot'),true,'不改入参');
  // The page downloads the snapshot from its own key.
  // WP-04 R1-pre: checked on the syntax tree (tests/helpers/source-ast.mjs), not the text.
  assert.ok(hasCode(srcTree('RuntimePanel.jsx'),'readRestoreArchive(KEY,r.id)'),'下载恢复前快照须从单独存储键读取');
});

test('WP-FIX STATE-07: documentContractRegistry is a declared, type-checked state table that an old backup cannot silently lose',async()=>{
  const spec=stateRegistry.documentContractRegistry;
  assert.ok(spec,'documentContractRegistry 须在 U4 状态注册表中声明');assert.equal(spec.type,'object');assert.equal(spec.requiredLegacy,false);
  const made=create(seed(modules),modules,'ALLOC',maker),s=made.s;
  assert.deepEqual(s.documentContractRegistry,{allocationBasis:{[made.id]:1}});
  const wrong=structuredClone(s);wrong.documentContractRegistry=[];
  assert.throws(()=>migrateState(wrong),/类型错误：documentContractRegistry/);
  // A save or backup that has the allocation-basis contract on its documents but lost the table is rejected, not
  // silently given an empty table (which would drop the contract guard of preflight for those documents).
  const lost=structuredClone(s);delete lost.documentContractRegistry;
  assert.throws(()=>migrateState(lost),/缺少(数据表|核心字段)：documentContractRegistry/,'当前版本的状态缺少已声明数据表即为损坏');
  const legacyLost=structuredClone(lost);legacyLost.stateRegistryVersion=2;
  assert.throws(()=>migrateState(legacyLost),/缺少已启用的数据表：documentContractRegistry/,'旧版本存档的单据已启用分摊依据契约时不得补空表');
  const pack=JSON.parse(JSON.stringify(await makeBackup(s,admin)));delete pack.snapshot.documentContractRegistry;
  await assert.rejects(verifyBackup(pack),/documentContractRegistry/);
  // An older save without such documents (registry version 2 or earlier) gets an empty table.
  for(const version of [undefined,1,2]){
    const older=seed(modules);delete older.documentContractRegistry;if(version===undefined)delete older.stateRegistryVersion;else older.stateRegistryVersion=version;
    const migrated=migrateState(older);assert.deepEqual(migrated.documentContractRegistry,{});assert.equal(migrated.stateRegistryVersion,3);
  }
  assert.deepEqual(seed(modules).documentContractRegistry,{},'新种子含空登记表');
  const restored=await restore(s,JSON.parse(JSON.stringify(await makeBackup(s,admin))));
  assert.deepEqual(restored.documentContractRegistry,s.documentContractRegistry,'恢复保留登记表');
});

test('WP-FIX STATE-07 (review r1): a registry-version-2 save may lack only the tables declared in version 3; any other missing table is still corruption',()=>{
  const added=Object.entries(stateRegistry).filter(([,e])=>e.sinceRegistryVersion===3).map(([k])=>k).sort();
  assert.deepEqual(added,['dataEpoch','documentContractRegistry'],'版本 3 新增的声明须标明 sinceRegistryVersion:3');
  // The keys the reviewer reproduced, then every other non-legacy-required table declared before version 3.
  for(const [key,pattern] of [['budgetEvents',/缺少数据表：budgetEvents/],['mrpRuns',/缺少数据表：mrpRuns/],['creditLimitsByPartner',/缺少核心字段：creditLimitsByPartner/]]){
    const v2=seed(modules);v2.stateRegistryVersion=2;delete v2[key];
    assert.throws(()=>migrateState(v2),pattern,'版本 2 存档缺少版本 2 已声明的 '+key+' 须拒绝，不得补空表');
  }
  for(const [key,entry] of Object.entries(stateRegistry)){
    if(entry.requiredLegacy||entry.defaultKind==='undefined'||entry.sinceRegistryVersion===3||key==='stateRegistryVersion')continue;
    const v2=seed(modules);v2.stateRegistryVersion=2;delete v2[key];
    assert.throws(()=>migrateState(v2),/缺少(数据表|核心字段)：/,'版本 2 存档缺少 '+key+' 须拒绝');
  }
  // A version-2 save lacking only the version-3 tables migrates; a pre-registry (version 1 / unversioned) save still gets
  // the legacy defaults for a missing optional table without activation evidence.
  const v2=seed(modules);v2.stateRegistryVersion=2;delete v2.documentContractRegistry;delete v2.dataEpoch;
  const migrated=migrateState(v2);assert.deepEqual(migrated.documentContractRegistry,{});assert.equal(migrated.stateRegistryVersion,3);
  for(const version of [undefined,1]){
    const v1=seed(modules);delete v1.budgetEvents;if(version===undefined)delete v1.stateRegistryVersion;else v1.stateRegistryVersion=version;
    assert.deepEqual(migrateState(v1).budgetEvents,[]);
  }
});

test('WP-FIX STATE-08: opening the page or a read-only action neither writes nor notifies other tabs',async()=>{
  const key='cb-f3-state08',value=demoState();
  const messages=()=>browser.channel.messages.filter(m=>m.data?.key===key).length,mirror=()=>browser.localStorage.writes.filter(k=>k===key).length;
  await storage.writeState(key,value,{ifAbsent:true});
  assert.equal(messages(),1);assert.equal(mirror(),1);
  // Opening a second tab finds the state present: nothing is written, nobody is notified.
  const opened=await storage.writeState(key,{...value,revision:value.revision+5},{ifAbsent:true});
  assert.equal(opened.revision,value.revision,'已有数据时返回已存数据');
  assert.equal(messages(),1,'打开页面不得通知其他标签页');assert.equal(mirror(),1,'打开页面不得改写本地镜像');
  await storage.writeState(key,{...value,revision:value.revision+1},{expectedRevision:value.revision});
  assert.equal(messages(),2,'真正的写入仍通知其他标签页');
});

test('WP-FIX STATE-08: every page access to sessionStorage/localStorage is guarded, so a full or blocked browser storage does not break the page',async()=>{
  const helper=await import('../src/ui/browser-storage.mjs');
  const failing=fakeWebStorage({failWrites:true,failReads:true});
  const saved={session:globalThis.sessionStorage,local:globalThis.localStorage};
  Object.assign(globalThis,{sessionStorage:failing,localStorage:failing});
  try{
    assert.doesNotThrow(()=>helper.sessionStore.set('cb-erp-view-v13:X','1'));
    assert.equal(helper.sessionStore.get('cb-erp-view-v13:X'),null);
    assert.doesNotThrow(()=>helper.sessionStore.remove('x'));assert.deepEqual(helper.sessionStore.keys(),[]);
    assert.doesNotThrow(()=>helper.localStore.set('cb-erp-user','u2'));assert.equal(helper.localStore.get('cb-erp-user'),null);
    assert.equal(helper.readJSON(helper.sessionStore,'erp-list-PR',{}).constructor,Object);
    // The business-state adapter turns a blocked legacy mirror into a business message, never a raw browser error.
    await assert.rejects(storage.readState('cb-f3-state08-missing'),/浏览器本地存储不可用/);
  }finally{Object.assign(globalThis,{sessionStorage:saved.session,localStorage:saved.local});}
  // No page module touches the browser storage objects directly; only the guarded helper and the business adapter do.
  const allowed=new Set(['ui/browser-storage.mjs','adapters/storage.mjs']),offenders=[];
  const walk=dir=>{for(const entry of fs.readdirSync(new URL('../src/'+dir,import.meta.url),{withFileTypes:true})){
    const relative=(dir?dir+'/':'')+entry.name;
    if(entry.isDirectory())walk(relative);
    else if(/\.(mjs|jsx|js)$/.test(entry.name)&&!allowed.has(relative)){
      const source=read('../src/'+relative);for(const m of source.matchAll(/\b(sessionStorage|localStorage)\b/g))offenders.push(relative+':'+source.slice(0,m.index).split('\n').length);
    }
  }};
  walk('');
  assert.deepEqual(offenders,[],'页面直接访问浏览器存储');
});
