import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {createRequire} from 'node:module';
import {seed,users} from '../src/erp-store.mjs';
import {demoSeed} from '../src/demo-state.mjs';
import {validateConfiguration} from '../src/domain/configuration.mjs';
import {integrationAction} from '../src/domain/integration.mjs';
import {investigationAction,investigationReceipt} from '../src/domain/interface-investigation.mjs';
import {interfaceStateOf} from '../src/domain/interface-routing.mjs';
import {migrationKinds,migrationChecks} from '../src/domain/migration-template.mjs';
import {enterprisePending} from '../src/domain/enterprise-parameters.mjs';
import {activePost,postLabel} from '../src/domain/post-authorization.mjs';

// WP-FIX F8d 独立复核第 1 轮（INT-01 §13.2 / §14.4 U29；MIG-01 §14.2 / Q12）。
// R1-1 (P1) 接口页在有可见接口事件时渲染即报错（posts 在声明前使用）。
// R1-2 (P2) 重复推送或旧版本事件（已忽略）目标端未执行任何业务，却可登记凭证生成、审核、记账：同一对象版本出现两张已记账凭证。
// R1-3 (P3) 迁移模板校验不接受待企业确认，演示数据中的四条待企业确认模板无法通过自身校验，也不能在配置页登记新的待企业确认模板。
const require=createRequire(import.meta.url);
const modules=JSON.parse(fs.readFileSync(new URL('../src/modules.json',import.meta.url)));
const [,,,poster,admin]=users;
const document='PO-202609-0001';
const enqueue=(s,id,u=admin)=>integrationAction(s,'enqueue',{document,eventId:id},u);
const send=(s,id,outcome='成功',u=admin)=>integrationAction(s,'send',{id,outcome},u);
const event=(s,id)=>s.interfaceEvents.find(e=>e.id===id);
let sequence=0;
const post=(s,id,postingStatus)=>integrationAction(s,'posting',{id,postingStatus,voucher:'U8-V-'+id,requestId:'F8D-R1-P-'+(++sequence)},poster);
const investigate=(s,id,action,values={},actor=admin)=>investigationAction(s,action,{id,requestId:'F8D-R1-INV-'+(++sequence),expectedRevision:event(s,id).investigation?.revision||0,...values},actor);
function atomic(s,fn,pattern){const before=structuredClone(s);assert.throws(fn,pattern);assert.deepEqual(s,before);}

// ---------------------------------------------------------------- R1-1 接口页渲染
function renderIntegrationPanel(state,user){
  const {buildSync}=require('esbuild'),React=require('react'),{renderToStaticMarkup}=require('react-dom/server');
  const out=buildSync({entryPoints:[new URL('../src/IntegrationPanel.jsx',import.meta.url).pathname],bundle:true,write:false,format:'cjs',platform:'node',packages:'external',jsx:'automatic',loader:{'.css':'empty'},logLevel:'silent'});
  const panel={exports:{}};new Function('require','module','exports',out.outputFiles[0].text)(require,panel,panel.exports);
  const Grid=({rows,columns})=>React.createElement('table',null,React.createElement('tbody',null,rows.map(row=>React.createElement('tr',{key:row.id},columns.map(([key])=>React.createElement('td',{key},String(row[key]??'')))))));
  const noop=()=>{};
  return renderToStaticMarkup(React.createElement(panel.exports.default,{state,user,transact:noop,setTask:noop,Grid,onSource:noop}));
}
test('INT-01 U29 (WP-FIX F8d R1-1) 接口页在有接口事件时可渲染，并列出 §13.2 执行状态、凭证状态与路由指定的异常责任岗位',()=>{
  const demo=demoSeed(modules);
  assert.ok(demo.interfaceEvents.length>0,'演示数据含接口事件');
  const html=renderIntegrationPanel(demo,admin);
  for(const e of demo.interfaceEvents)assert.match(html,new RegExp(e.id),'事件 '+e.id+' 显示在发送与异常队列');
  let s=enqueue(seed(modules),'F8D-R1-RENDER');s=send(s,'F8D-R1-RENDER');
  const page=renderIntegrationPanel(s,admin),org=event(s,'F8D-R1-RENDER').org;
  const names=['SIM-ADMIN','SIM-EXEC'].map(key=>postLabel(activePost(s,key,undefined,org))||key).join('、');
  assert.ok(page.includes(names),'异常责任岗位按接口责任路由显示：'+names);
  assert.match(page,/业务成功/);assert.match(page,/未生成/);
});

// ---------------------------------------------------------------- R1-2 已忽略事件不登记凭证
test('INT-01 U29 (WP-FIX F8d R1-2) 重复推送同一对象版本：新事件已忽略、凭证不涉及，不能登记凭证；原事件仍可记账，同一对象版本只有一张凭证',()=>{
  let s=send(enqueue(seed(modules),'F8D-R1-E1'),'F8D-R1-E1');
  s=send(enqueue(s,'F8D-R1-E2'),'F8D-R1-E2');
  assert.deepEqual([event(s,'F8D-R1-E1').status,event(s,'F8D-R1-E1').postingStatus],['已同步','未生成']);
  assert.deepEqual([event(s,'F8D-R1-E2').status,event(s,'F8D-R1-E2').executionStatus,event(s,'F8D-R1-E2').postingStatus],['已忽略','业务成功','不涉及'],'重复推送只处理一次，目标端未执行即不涉及凭证');
  atomic(s,()=>post(s,'F8D-R1-E2','已生成'),/已忽略|不涉及凭证/);
  s=post(s,'F8D-R1-E1','已生成');s=post(s,'F8D-R1-E1','已审核');s=post(s,'F8D-R1-E1','已记账');
  // 重复投递校验（同一事件再次投递）不改变凭证状态
  s=send(s,'F8D-R1-E2');assert.equal(event(s,'F8D-R1-E2').postingStatus,'不涉及');
  const posted=s.interfaceEvents.filter(e=>e.object===document&&e.objectVersion===event(s,'F8D-R1-E1').objectVersion&&e.postingStatus==='已记账');
  assert.deepEqual(posted.map(e=>e.id),['F8D-R1-E1'],'同一对象版本只有一笔有效凭证结果');
});
test('INT-01 U29 (WP-FIX F8d R1-2) 旧版本事件在新版本之后到达：已忽略、凭证不涉及，不能登记凭证',()=>{
  let s=enqueue(seed(modules),'F8D-R1-OLD');
  s=structuredClone(s);s.docs[document].version++;s.docs[document].fields={...s.docs[document].fields,remark:'F8D R1 新版本'};
  s=send(enqueue(s,'F8D-R1-NEW'),'F8D-R1-NEW');
  s=send(s,'F8D-R1-OLD');
  assert.deepEqual([event(s,'F8D-R1-OLD').status,event(s,'F8D-R1-OLD').postingStatus],['已忽略','不涉及'],'旧版本不覆盖新版本，也不生成凭证');
  atomic(s,()=>post(s,'F8D-R1-OLD','已生成'),/已忽略|不涉及凭证/);
  assert.equal(event(post(s,'F8D-R1-NEW','已生成'),'F8D-R1-NEW').postingStatus,'已生成');
});
test('INT-01 U29 (WP-FIX F8d R1-2) 结果未知事件查证为已忽略后凭证不涉及；F8d 首版保存的已忽略事件读取为不涉及且不能登记凭证',()=>{
  let s=send(enqueue(seed(modules),'F8D-R1-A'),'F8D-R1-A');
  s=send(enqueue(s,'F8D-R1-U'),'F8D-R1-U','未知已接收');
  assert.equal(event(s,'F8D-R1-U').status,'结果未知');
  s=investigate(s,'F8D-R1-U','draft',{owner:admin.id,reason:'F8D R1 查证'});s=investigate(s,'F8D-R1-U','assign');s=investigate(s,'F8D-R1-U','accept');
  s=integrationAction(s,'query',{id:'F8D-R1-U',requestId:'F8D-R1-Q',expectedRevision:event(s,'F8D-R1-U').investigation.revision,finding:investigationReceipt(s,event(s,'F8D-R1-U')).finding,evidence:'F8D R1 原回执'},admin);
  assert.deepEqual([event(s,'F8D-R1-U').status,event(s,'F8D-R1-U').postingStatus],['已忽略','不涉及']);
  atomic(s,()=>post(s,'F8D-R1-U','已生成'),/已忽略|不涉及凭证/);
  // F8d 首版存档：已忽略事件仍记为未生成；读取时按不涉及显示，登记被拦截
  const saved=structuredClone(s);event(saved,'F8D-R1-U').postingStatus='未生成';
  assert.equal(interfaceStateOf(event(saved,'F8D-R1-U')).postingStatus,'不涉及');
  assert.equal(interfaceStateOf({status:'已忽略',postingStatus:'未生成'}).postingStatus,'不涉及');
  atomic(saved,()=>post(saved,'F8D-R1-U','已生成'),/已忽略/);
  assert.equal(interfaceStateOf({status:'已同步',postingStatus:'未生成'}).postingStatus,'未生成','已同步事件不受影响');
});

// ---------------------------------------------------------------- R1-3 迁移模板可登记为待企业确认
test('MIG-01 (WP-FIX F8d R1-3) 迁移模板的模板列与对账责任可登记为待企业确认，演示数据中的待企业确认模板通过自身校验，且仍拦截迁移',()=>{
  const s=seed(modules),templates=s.configuration.filter(r=>r.type==='migrationTemplate');
  assert.deepEqual(templates.map(r=>r.key).sort(),[...migrationKinds].sort());
  for(const r of templates)assert.equal(validateConfiguration(s,{...structuredClone(r),status:'草稿'}),true,r.key+' 待企业确认模板通过校验');
  const draft=content=>({type:'migrationTemplate',key:content.kind,name:'F8D R1 模板',content,org:s.organization,effective:'2026-09-01',status:'草稿',version:1});
  assert.equal(validateConfiguration(s,draft({kind:'在途销售',columns:enterprisePending,owners:enterprisePending,basis:'Q12 待企业确认'})),true,'可在配置页登记新的待企业确认迁移模板');
  assert.equal(validateConfiguration(s,draft({kind:'在途销售',columns:['document','customer','item','orderedQty','executedQty','remainingQty','unit','contractVersion','date'],owners:enterprisePending,basis:'Q12'})),true,'对账责任可单独待企业确认');
  // 其他值仍须合法
  assert.throws(()=>validateConfiguration(s,draft({kind:'在途销售',columns:'随便',owners:enterprisePending,basis:'Q12'})),/模板列/);
  assert.throws(()=>validateConfiguration(s,draft({kind:'在途销售',columns:enterprisePending,owners:'随便',basis:'Q12'})),/对账责任/);
  assert.throws(()=>validateConfiguration(s,draft({kind:'在途销售',columns:enterprisePending,owners:enterprisePending,basis:''})),/依据/);
  assert.throws(()=>validateConfiguration(s,draft({kind:'其他',columns:enterprisePending,owners:enterprisePending,basis:'Q12'})),/迁移类型/);
  // 待企业确认的模板仍拦截含该类型的迁移作业
  const job={org:s.organization,cutoff:'2026-09-30',lines:[{kind:'在途销售'}]};
  const check=migrationChecks(s,job).find(c=>c.key==='模板 在途销售');
  assert.equal(check.ok,false);assert.match(check.message,/待企业确认/);
});
