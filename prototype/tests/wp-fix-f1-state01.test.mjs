import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {srcTree,hasCode,hasText,callsTo,nodesOf,functionNamed,declarator,pattern,matches}
  from './helpers/source-ast.mjs';
import {users,save,command,create} from '../src/erp-store.mjs';
import {demoSeed} from '../src/demo-state.mjs';
import {migrateState} from '../src/state/migration.mjs';
import {pageView} from '../src/state/page-load.mjs';
import {headers,lineDefaults} from '../src/domain/document-model.mjs';
import {hydrateSourcing} from '../src/domain/sourcing.mjs';
import {initializeResearch} from '../src/domain/research.mjs';
import {prepareDemoComplianceConsumer} from '../src/demo-compliance.mjs';
import {previewPartnerTradeScope} from '../src/domain/partner-trade-scope.mjs';
import {withCommercialConfigurationPreview} from './helpers/commercial-configuration-fixture.mjs';

// WP-FIX F1 STATE-01 (remaining part after U2SRC-01) and UI-01 for browser saves written by the old load code.
// STATE-01 has no §14.4 U number of its own; UI-01 blocks the purchase and sales entry of U01 and U08.
const modules=JSON.parse(fs.readFileSync(new URL('../src/modules.json',import.meta.url)));
const [maker]=users;
const J=value=>JSON.stringify(value);
const frozen=d=>!['草稿','已退回'].includes(d.status);
// The page load path: explicit migrations, then the display view. Review R1: run the module main.jsx delegates to
// (state/page-load.mjs pageView) instead of a copy of it.
const appLoad=stored=>pageView(structuredClone(stored),modules);
const blank=value=>value===''||value===false||value===null||value===undefined||(Array.isArray(value)&&!value.length);

// A model of a save written by the load code before U2SRC-01, which merged page defaults into every document: today's
// demo data passed through those defaults. Review R2: its configuration is today's, so it cannot show what a real old
// save meets elsewhere; the real pre-U2SRC browser save is tests/fixtures/pre-u2src-browser-save.json.gz (wp-fix-f1-r2).
function oldCodeSave(stored){
  const s=migrateState(structuredClone(stored),{hydrate:false});
  for(const d of Object.values(s.docs)){
    const m=modules.find(row=>row.code===d.code);if(!m)continue;
    if(d.code==='SRC'){hydrateSourcing(d);continue;}
    for(const [k,v] of Object.entries(headers(m)))if(d.fields[k]===undefined)d.fields[k]=v;
    d.lines=d.lines.map((l,i)=>({...lineDefaults(m.kind,i),...l}));
  }
  return s;
}

test('WP-FIX STATE-01: loading a draft or returned document adds blank display fields only, never business values',()=>{
  const stored=demoSeed(modules),template=Object.values(stored.docs).find(d=>d.code==='PR'&&d.status==='已退回');
  const checked=[];
  for(const m of modules.filter(row=>row.fields?.length||row.kind)){
    for(const status of ['草稿','已退回']){
      const id=`F1-${m.code}-${status}`;
      stored.docs[id]={...structuredClone(template),id,code:m.code,status,fields:{},lines:[{id:'L1'}],snapshot:undefined};
      checked.push(id);
    }
  }
  const loaded=appLoad(stored);
  for(const id of checked){
    const d=loaded.docs[id];
    for(const [k,v] of Object.entries(d.fields))assert.ok(blank(v),`${id} 表头 ${k} 被加载补入业务值 ${J(v)}`);
    for(const [k,v] of Object.entries(d.lines[0]))if(k!=='id')assert.ok(blank(v),`${id} 明细 ${k} 被加载补入业务值 ${J(v)}`);
  }
  // A purchase request draft, the case named in the issue: no quantity, price, material, batch or 业务记录已核对.
  const pr=loaded.docs['F1-PR-草稿'];
  for(const k of ['qty','price','item','batch'])assert.ok(blank(pr.lines[0][k]),'PR 明细 '+k+' 被补入演示值');
  assert.ok(!Object.values(pr.fields).includes('业务记录已核对'));
});

test('WP-FIX STATE-01: loading leaves submitted, approved and completed sourcing documents unchanged',()=>{
  const stored=demoSeed(modules),src=Object.values(stored.docs).find(d=>d.code==='SRC');
  for(const status of ['待审核','已批准','已完成']){
    const id=`SRC-F1-${status}`,d=structuredClone(src);
    Object.assign(d,{id,status});delete d.fields['定标理由'];delete d.fields['请购来源'];
    d.snapshot={fields:structuredClone(d.fields),lines:structuredClone(d.lines),date:d.date,version:d.version};
    stored.docs[id]=d;
  }
  const loaded=appLoad(stored);
  for(const status of ['待审核','已批准','已完成']){
    const id=`SRC-F1-${status}`;
    assert.equal(J(loaded.docs[id].fields),J(stored.docs[id].fields),id+' 寻源表头被加载改写');
    assert.equal(J(loaded.docs[id].lines),J(stored.docs[id].lines),id+' 寻源明细被加载改写');
  }
});

test('WP-FIX STATE-01: neither loading nor initializeResearch rewrites a completed research project or adds demo agreements',()=>{
  const stored=demoSeed(modules),rd=Object.values(stored.docs).find(d=>d.code==='RD'&&frozen(d));
  assert.ok(rd,'演示数据须有已完成研发项目');
  delete rd.fields['研发方式'];rd.fields['权属协议']='技术合作协议2026-01';rd.fields['试验版本']='V1';
  stored.researchAgreements=[];
  const before=J({fields:rd.fields,lines:rd.lines});
  const loaded=appLoad(stored);
  assert.equal(J({fields:loaded.docs[rd.id].fields,lines:loaded.docs[rd.id].lines}),before,'已完成研发项目被加载改写');
  assert.deepEqual(loaded.researchAgreements,[],'加载不得补入演示研发协议');
  // Commands call initializeResearch on research documents; it links drafts only.
  const direct=structuredClone(stored);initializeResearch(direct);
  assert.equal(J({fields:direct.docs[rd.id].fields,lines:direct.docs[rd.id].lines}),before,'initializeResearch 改写了已完成研发项目');
  assert.deepEqual(direct.researchAgreements,[]);
});

test('WP-FIX STATE-01: a legacy completed research project without a plan record is linked by an audited migration from its approved snapshot',()=>{
  const stored=demoSeed(modules),rd=Object.values(stored.docs).find(d=>d.code==='RD'&&frozen(d));
  stored.researchPlans=stored.researchPlans.filter(row=>row.project!==rd.id);
  const before=J({fields:rd.fields,lines:rd.lines}),events=stored.events.length;
  const loaded=appLoad(stored),plan=loaded.researchPlans.find(row=>row.project===rd.id);
  assert.ok(plan,'旧存档研发项目须由迁移补登方案记录');
  assert.equal(J(plan.snapshot),J({fields:rd.snapshot.fields,lines:rd.snapshot.lines}),'补登方案须取批准快照');
  assert.equal(J({fields:loaded.docs[rd.id].fields,lines:loaded.docs[rd.id].lines}),before);
  const audit=loaded.events.slice(events).filter(e=>e.migration==='STATE-01-research-links');
  assert.equal(audit.length,1,'研发记录迁移须留一条审计');
  assert.match(audit[0].detail,new RegExp(rd.id));
});

test('WP-FIX STATE-01 / UI-01 (U01, U08): today\'s demo data passed through the old load defaults is restored to its approved text by an audited migration, then PR, PO and SO submit (real old save: wp-fix-f1-r2)',()=>{
  const fresh=demoSeed(modules),old=oldCodeSave(fresh);
  const drifted=Object.values(old.docs).filter(d=>frozen(d)&&d.snapshot&&(J(d.fields)!==J(fresh.docs[d.id].fields)||J(d.lines)!==J(fresh.docs[d.id].lines)));
  assert.ok(drifted.some(d=>d.code==='CMP'),'旧代码存档须含被补 days 的证照');
  const events=old.events.length,loaded=appLoad(old);
  for(const d of drifted.filter(d=>J(fresh.docs[d.id].snapshot.lines)===J(fresh.docs[d.id].lines)&&J(fresh.docs[d.id].snapshot.fields)===J(fresh.docs[d.id].fields))){
    assert.equal(J(loaded.docs[d.id].fields),J(fresh.docs[d.id].fields),d.id+' 表头未恢复为批准正文');
    assert.equal(J(loaded.docs[d.id].lines),J(fresh.docs[d.id].lines),d.id+' 明细未恢复为批准正文');
  }
  for(const d of Object.values(loaded.docs).filter(d=>d.code==='CMP'&&d.licenseContentSnapshot?.checkLines))assert.equal(J(d.lines),J(d.licenseContentSnapshot.checkLines),d.id+' 证照检查义务仍偏离批准正文');
  const audit=loaded.events.slice(events).filter(e=>e.migration==='STATE-01-load-default-drift');
  assert.ok(audit.length>0,'恢复批准正文须留审计');
  for(const e of audit){assert.ok(loaded.docs[e.document],'审计须指向单据');assert.equal(e.version,old.docs[e.document].version,'迁移不改版本');}
  assert.ok(audit.some(e=>e.code==='CMP'));
  // The migration runs once: loading the migrated state again changes nothing and adds no audit.
  const again=appLoad(migrateState(structuredClone(loaded)));
  assert.equal(again.events.length,loaded.events.length,'迁移须幂等');
  // Drafts written by the old code keep the values they now hold; nothing is restored without an approved snapshot.
  for(const d of Object.values(old.docs).filter(d=>!frozen(d)))assert.equal(J(loaded.docs[d.id].lines.map(l=>({...l}))),J(d.lines),d.id);
  for(const code of ['PR','PO','SO']){
    const template=Object.values(loaded.docs).find(d=>d.code===code&&d.lines?.length),made=create(loaded,modules,code,maker,'2026-09-30'),id=made.id;
    let s=save(made.s,modules,id,{fields:{...template.fields,业务日期:'2026-09-30',合同版本:''},lines:[{...template.lines[0],id:'L1'}]},maker);
    s=prepareDemoComplianceConsumer(s,modules,id);
    if(['PO','SO'].includes(code)&&s.docs[id].partnerTradeContractVersion===1)s=save(s,modules,id,{partnerTradePreview:previewPartnerTradeScope(s,s.docs[id])},maker);
    s=withCommercialConfigurationPreview(s,modules,id,maker);
    s=command(s,modules,id,'submit',maker);
    assert.equal(s.docs[id].status,'待审核',code+' 用旧代码存档提交失败');
  }
});

test('WP-FIX STATE-01: a submitted document that changed after approval is not restored, only reported',()=>{
  const fresh=demoSeed(modules),old=oldCodeSave(fresh),cmp=Object.values(old.docs).find(d=>d.code==='CMP'&&d.licenseContentSnapshot);
  cmp.lines[0].name='改写后的检查项';
  const loaded=appLoad(old);
  assert.equal(loaded.docs[cmp.id].lines[0].name,'改写后的检查项','偏离不能由默认值解释时不得自动恢复');
  assert.ok(!loaded.events.some(e=>e.migration==='STATE-01-load-default-drift'&&e.document===cmp.id));
});

test('WP-FIX STATE-01: a column that execution writes is never removed, even when it holds the page default',()=>{
  const fresh=demoSeed(modules),old=oldCodeSave(fresh),rcv=Object.values(old.docs).find(d=>d.code==='RCV'&&d.status==='待审核'&&d.snapshot);
  assert.ok(rcv,'演示数据须有待审核收货单');
  const location=lineDefaults('receipt',0).location;
  rcv.lines=rcv.snapshot.lines.map(line=>({...line,location}));
  rcv.snapshot.lines=rcv.snapshot.lines.map(({location:_,...line})=>line);
  const loaded=appLoad(old);
  assert.equal(loaded.docs[rcv.id].lines[0].location,location,'执行写入的列不能当作加载默认值移除');
  assert.ok(!loaded.events.some(e=>e.migration==='STATE-01-load-default-drift'&&e.document===rcv.id));
});

// Guard: the creation default (options['研发方式'][0]) is unchanged; only the load path stopped filling it.
test('WP-FIX STATE-01: a new research project still starts as 合作研发 — a creation default, not a load default',()=>{
  const made=create(demoSeed(modules),modules,'RD',maker,'2026-09-30');
  assert.equal(made.s.docs[made.id].fields['研发方式'],'合作研发');
  const stored=structuredClone(made.s);stored.docs[made.id].fields['研发方式']='';
  assert.equal(appLoad(stored).docs[made.id].fields['研发方式'],'','加载不得补入研发方式');
});

test('WP-FIX STATE-01: missing demo configuration added on load is recorded in the audit',()=>{
  const stored=demoSeed(modules);
  stored.configuration=stored.configuration.filter(row=>!(row.type==='pricePolicy'&&row.key==='采购'));
  const events=stored.events.length,loaded=appLoad(stored);
  const added=loaded.configuration.find(row=>row.type==='pricePolicy'&&row.key==='采购');
  assert.ok(added,'旧存档缺少的配置仍按原规则补登');
  const audit=loaded.events.slice(events).filter(e=>e.migration==='STATE-01-domain-configuration');
  assert.equal(audit.length,1);assert.match(audit[0].detail,new RegExp(added.id));
  assert.equal(appLoad(demoSeed(modules)).events.length,demoSeed(modules).events.length,'全新演示数据加载不得产生迁移审计');
});

test('WP-FIX STATE-01: the page writes only what an action produced; a read-only action writes nothing and display fields never reach storage',async()=>{
  const {runTransaction}=await import('../src/state/transaction.mjs');
  const stored=demoSeed(modules);let writes=[];
  const io={read:async()=>migrateState(structuredClone(stored),{hydrate:true}),write:async(value,options)=>{writes.push({value,options});return value;}};
  const readOnly=await runTransaction(io,async s=>s);
  assert.equal(readOnly.written,false);assert.equal(writes.length,0,'只读操作（如备份）不得写回加载结果');
  const changed=await runTransaction(io,s=>({...s,revision:s.revision+1}));
  assert.equal(changed.written,true);assert.equal(writes.length,1);assert.equal(writes[0].options.expectedRevision,stored.revision);
  const source=fs.readFileSync(new URL('../src/main.jsx',import.meta.url),'utf8');
  // WP-04 R1-pre: the page facts below are checked on the syntax tree (tests/helpers/source-ast.mjs), not the text.
  const tree=srcTree('main.jsx');
  const asyncFunction=(name,params)=>{const node=functionNamed(tree,name);
    const signature=pattern(`function f(${params}) {}`).node.params;
    return node?.type==='FunctionDeclaration'&&node.async&&matches(signature,node.params)?node:null;};
  const transact=asyncFunction('transact','fn, operation');
  assert.ok(transact,'main.jsx transact() not found');
  assert.ok(hasCode(transact,'runTransaction({read:loadStored,...$$},...$$)'),'页面事务须读取存储状态而不是页面展示状态');
  assert.ok(!hasCode(transact,'await load()'),'页面事务不得读取页面展示状态');
  // The text rule /hydrate\(|hydrateDocuments/: a call of any name ending in hydrate, or the name hydrateDocuments
  // anywhere.
  const pageFill=node=>callsTo(node,name=>name.endsWith('hydrate')).length>0
    ||[...nodesOf(node)].some(({node:n})=>n.type==='Identifier'&&n.name.includes('hydrateDocuments'))
    ||hasText(node,'hydrateDocuments');
  const loadStored=asyncFunction('loadStored','');
  assert.ok(loadStored&&!pageFill(loadStored),'存储状态不得含页面展示补全');
  const boot=[...nodesOf(tree)].map(hit=>hit.node).find(n=>n.type==='TryStatement'
    &&n.block.body[0]?.type==='VariableDeclaration'&&n.block.body[0].kind==='const'
    &&n.block.body[0].declarations[0].id.name==='initial');
  assert.ok(boot&&!hasCode(boot.block,declarator('initial=await load()'))&&!hasCode(boot.block,'initial=await load()'),
    '首次保存不得写入页面展示状态');
  const failure=asyncFunction('saveFailure','error, operation');
  assert.ok(failure&&!hasCode(failure,'await load()'),'错误记录不得写回页面展示状态');
});
