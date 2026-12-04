import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import * as store from '../src/erp-store.mjs';
import {configAction,configurationCommand,configurationTypes} from '../src/domain/configuration.mjs';
import {configSectionFor} from '../src/navigation.mjs';
import {inventoryStatus} from '../src/domain/inventory.mjs';
import {researchAction} from '../src/domain/research.mjs';
import {integrationAction} from '../src/domain/integration.mjs';
import {withProductionRouteEvidence} from './helpers/production-route-fixture.mjs';
import {withMrpGateReady} from './helpers/mrp-fixture.mjs';
import {withReceiptEvidence} from './helpers/receipt-fixture.mjs';

// WP-FIX 收尾包 qa11-config：AUD-1-quality-production-13 / AUD-1-tokens-and-tests-2 / QA-11（§14.4 U15、U16、U20；§7、§7.1）。
// 企业参数（换线清洗与检测等待时长 Q05/Q06、试验批转商业用途 Q05/Q06、LIMS 接入范围 Q12）都是配置记录：演示为 SIM
// 记录（有版本），标记“待企业确认”或没有记录时正式路径被拦截并说明原因。新模块在用例内动态导入，基线上逐项失败。
const modules=JSON.parse(fs.readFileSync(new URL('../src/modules.json',import.meta.url)));
const {seed,save,create,users}=store,[maker,reviewer,executor,poster,admin]=users;
const plan='PLAN-202609-0001',rd='RD-202609-0001',A='华北食品配料有限公司';
const cmd=(s,k,a,u=executor,v={})=>store.command(s,modules,k,a,u,v);
const approveAll=(s,k)=>{while(s.docs[k].status==='待审核'){const p=s.docs[k].approvalPlan;s=cmd(s,k,'approve',users.find(u=>u.id===p.steps[p.index]));}return s;};
const approveProduction=(s,k)=>approveAll(cmd(withMrpGateReady(withProductionRouteEvidence(s,modules,k),modules,k),k,'submit',maker),k);
const approveQuality=(s,k)=>approveAll(cmd(withReceiptEvidence(s,modules,k),k,'submit',maker),k);
const simRecord=(s,type)=>s.configuration.find(r=>r.type===type&&r.status==='有效');
const markPending=(state,type,field)=>{const s=structuredClone(state);simRecord(s,type).content[field]='待企业确认';return s;};
const withoutRecord=(state,type)=>{const s=structuredClone(state);s.configuration=s.configuration.filter(r=>r.type!==type);return s;};
const simulateRejects=(s,type,key,content,pattern)=>{const draft=configAction(s,'draft',{type,key,name:'CLOSE-qa11 无效配置',content,effective:'2026-09-01'},admin);assert.throws(()=>configAction(draft.s,'simulate',{id:draft.id},admin),pattern);};
// Publishes a new version of a configuration record through the ordinary draft → simulate → submit → approve → publish path.
function publishVersion(state,type,key,content,previous,effective='2026-09-01'){
  const tag='CLOSE-QA11-'+type+'-'+JSON.stringify(content).length;
  let made=configurationCommand(state,'draft',{id:previous,type,key,name:'CLOSE-qa11 '+type+' V2',org:state.organization,effective,evidence:'SIM 测试版本',sourceKind:'演示资料',content,requestId:tag+'draft'},maker),s=made.s;
  for(const [action,user] of [['simulate',maker],['submit',maker],['approve',reviewer],['publish',admin]])s=configurationCommand(s,action,{id:made.id,editRevision:s.configuration.find(r=>r.id===made.id).editRevision,requestId:tag+action},user).s;
  return {s,id:made.id};
}

// ---------------------------------------------------------------- CLOSE-qa11-config-1（U15，Q05/Q06）
test('WP-FIX CLOSE-qa11-config-1 U15 (QA-11) 换线清洗与检测等待时长是配置记录：排程按 SIM 版本预留等待窗口，待企业确认或未配置时不能下达',async()=>{
  const {changeoverWaitLabel}=await import('../src/domain/changeover-wait.mjs');
  assert.ok(configurationTypes.some(t=>t.key==='changeoverWait'&&t.name===changeoverWaitLabel));assert.equal(configSectionFor('changeoverWait'),'rules');
  const base=seed(modules),sim=simRecord(base,'changeoverWait');
  assert.deepEqual([sim.key,sim.version,sim.sourceConfirmed],['*',1,false]);assert.match(sim.name,/SIM/);assert.match(sim.content.basis,/Q05/);
  simulateRejects(base,'changeoverWait','*',{cleaningHours:-1,testingHours:8,basis:'TEST'},/清洗等待时长须为不小于 0 的小时数/);
  simulateRejects(base,'changeoverWait','*',{cleaningHours:4,testingHours:'x',basis:'TEST'},/检测等待时长须为不小于 0 的小时数/);
  simulateRejects(base,'changeoverWait','*',{cleaningHours:4,testingHours:8,basis:''},/批准依据/);
  // Plan 2026-10-01T08:00 → 2026-10-02T08:00 on T-01: the SIM durations follow the production window, each citing the record.
  const s=cmd(approveProduction(base,plan),plan,'execute');
  const waits=s.reservations.filter(r=>r.order===plan&&r.wait);
  const hours=(a,b)=>(Date.parse(b+':00Z')-Date.parse(a+':00Z'))/36e5;
  assert.deepEqual(waits.map(r=>[r.purpose,r.equipment,r.status]),[['换线清洗','发酵罐 T-01','已预约'],['检测等待','发酵罐 T-01','已预约']]);
  assert.equal(waits[0].start,'2026-10-02T08:00');assert.equal(hours(waits[0].start,waits[0].end),sim.content.cleaningHours);
  assert.equal(waits[1].start,waits[0].end);assert.equal(hours(waits[1].start,waits[1].end),sim.content.testingHours);
  assert.ok(waits.every(r=>r.wait.rule===sim.id&&r.wait.version===1),'等待窗口须引用配置记录及版本');
  // The reserved windows occupy the equipment: another plan inside the testing wait is refused as a booking conflict.
  const other=structuredClone(s);other.docs[plan]={...other.docs[plan],id:'PROBE',fields:{...other.docs[plan].fields,开始时间:waits[1].start,结束时间:'2026-10-05T08:00'}};
  assert.equal(store.planEquipmentBlock(other,other.docs[plan]),'设备预约时间冲突');
  // A new published version is taken by later plans.
  const v2=publishVersion(approveProduction(base,plan),'changeoverWait','*',{cleaningHours:6,testingHours:12,basis:'SIM 测试 V2'},sim.id);
  const later=cmd(v2.s,plan,'execute').reservations.filter(r=>r.order===plan&&r.wait);
  assert.deepEqual(later.map(r=>[r.wait.rule,hours(r.start,r.end)]),[[v2.id,6],[v2.id,12]]);
  // Unconfirmed or missing durations block the production path with the question number.
  for(const state of [markPending(base,'changeoverWait','cleaningHours'),withoutRecord(base,'changeoverWait')])
    assert.throws(()=>cmd(approveProduction(state,plan),plan,'execute'),/换线清洗与检测等待时长.*(待企业确认|未配置).*Q05\/Q06.*不能下达设备排程/);
});

// ---------------------------------------------------------------- CLOSE-qa11-config-2（U16，Q05/Q06）
test('WP-FIX CLOSE-qa11-config-2 U16 (QA-11) 试验批独立登记且不进商业可售；转商业须技术转移批准、配置的用途和依据，待企业确认时拦截',async()=>{
  const {trialBatches,trialBatchConversionLabel}=await import('../src/domain/trial-batch.mjs');
  assert.ok(configurationTypes.some(t=>t.key==='trialBatchConversion'&&t.name===trialBatchConversionLabel));assert.equal(configSectionFor('trialBatchConversion'),'rules');
  const base=seed(modules),sim=simRecord(base,'trialBatchConversion');
  assert.equal(sim.key,'*');assert.match(sim.name,/SIM/);assert.ok(Array.isArray(sim.content.purposes)&&sim.content.purposes.length>0);
  simulateRejects(base,'trialBatchConversion','*',{purposes:[],basis:'TEST'},/转商业用途/);
  simulateRejects(base,'trialBatchConversion','*',{purposes:['商业销售'],basis:''},/批准依据/);
  const before=base.batches.length;let s=cmd(approveQuality(base,rd),rd,'execute');
  assert.equal(s.batches.length,before,'试验批不进入商业批次表');
  const run=s.researchTrials.find(r=>r.project===rd&&r.status==='已完成'),batch=trialBatches(s).find(b=>b.trialRun===run.id);
  assert.deepEqual([batch.item,batch.qty,batch.status,batch.project,batch.line],['生物多糖A',60,'试验批',rd,'L1']);
  assert.equal(inventoryStatus(s,structuredClone(batch),A).available,0);
  const convert=(state,payload,user=reviewer)=>researchAction(state,'convertTrialBatch',{id:batch.id,purpose:sim.content.purposes[0],evidence:'SIM 用途依据',...payload},user).s;
  assert.throws(()=>convert(s,{}),/技术转移评审未全部通过/,'技术转移未批准不能转商业');
  const transfer=s.researchTransfers.find(r=>r.trial===run.id);
  for(const user of [reviewer,executor,poster])s=researchAction(s,'reviewTransfer',{id:transfer.id,decision:'通过',evidence:'SIM依据'},user).s;
  assert.throws(()=>convert(s,{purpose:'随意用途'}),/不在已发布的试验批转商业用途内/);
  assert.throws(()=>convert(s,{evidence:''}),/用途依据/);
  assert.throws(()=>convert(s,{},maker),/质量/);
  for(const state of [markPending(s,'trialBatchConversion','basis'),withoutRecord(s,'trialBatchConversion')])
    assert.throws(()=>convert(state,{}),/试验批转商业规则.*(待企业确认|未配置).*Q05\/Q06/);
  const done=convert(s,{}),converted=trialBatches(done).find(b=>b.id===batch.id);
  assert.equal(converted.status,'已批准转商业');
  assert.deepEqual([converted.conversion.purpose,converted.conversion.rule,converted.conversion.version,converted.conversion.transfer,converted.conversion.user],[sim.content.purposes[0],sim.id,1,transfer.id,reviewer.id]);
  assert.equal(done.batches.length,before,'转化批准不自动形成商业库存（入库与计价另行办理）');
  assert.throws(()=>convert(done,{}),/只有未转化的试验批/);
});

// ---------------------------------------------------------------- CLOSE-qa11-config-3（U20，Q12）
test('WP-FIX CLOSE-qa11-config-3 U20 (QA-11) LIMS 入站按接入范围配置记录：旧版本记录为乱序并拒绝，同事件幂等，新版本待改判，未确认时拒收',async()=>{
  const {limsInboundLabel}=await import('../src/domain/lims-inbound.mjs');
  assert.ok(configurationTypes.some(t=>t.key==='limsInbound'&&t.name===limsInboundLabel));assert.equal(configSectionFor('limsInbound'),'rules');
  const base=seed(modules),sim=simRecord(base,'limsInbound');
  assert.deepEqual([sim.key,sim.content.mode],['LIMS','模拟']);assert.match(sim.name,/SIM/);
  simulateRejects(base,'limsInbound','LIMS',{mode:'实时接入',basis:'TEST'},/只能为 模拟，或标记为待企业确认/);
  const root=base.batches.find(b=>b.id==='FG20260901'),payload=v=>({eventId:'CLOSE-LIMS-V'+v,batch:root.id,inspection:root.inspection,reportVersion:v,conclusion:'合格',results:[{item:'含量',result:98}]});
  // Batch FG20260901 is on report version 1: a version-1 push is the version in force, version 2 waits for a rejudge.
  let s=integrationAction(base,'receiveLims',payload(2),admin);
  const fresh=s.externalReceipts.find(r=>r.eventId==='CLOSE-LIMS-V2');
  assert.deepEqual([fresh.interface,fresh.direction,fresh.result,fresh.rule.id],['LIMS','入站','待改判',sim.id]);assert.match(fresh.reason,/改判/);
  assert.deepEqual(s.batches.find(b=>b.id===root.id),base.batches.find(b=>b.id===root.id),'入站结果不直接改写批次结论');
  assert.equal(integrationAction(s,'receiveLims',payload(2),admin),s,'同一事件同一内容重复推送不重复登记');
  assert.throws(()=>integrationAction(s,'receiveLims',{...payload(2),conclusion:'不合格'},admin),/同一 LIMS 事件内容已改变/);
  const same=integrationAction(s,'receiveLims',payload(1),admin).externalReceipts.find(r=>r.eventId==='CLOSE-LIMS-V1');
  assert.equal(same.result,'已忽略');assert.match(same.reason,/当前有效版本/);
  const wrong=integrationAction(s,'receiveLims',{...payload(3),eventId:'CLOSE-LIMS-X',inspection:'OTHER'},admin).externalReceipts.find(r=>r.eventId==='CLOSE-LIMS-X');
  assert.equal(wrong.result,'已拒绝');assert.match(wrong.reason,/检验单不一致/);
  assert.throws(()=>integrationAction(s,'receiveLims',{...payload(2),eventId:'CLOSE-LIMS-NOBATCH',batch:'NOPE'},admin),/批次不存在/);
  for(const state of [markPending(base,'limsInbound','mode'),withoutRecord(base,'limsInbound')])
    assert.throws(()=>integrationAction(state,'receiveLims',payload(2),admin),/LIMS 入站接入范围.*(待企业确认|未配置).*Q12.*不接收/);
  assert.throws(()=>integrationAction(base,'receiveLims',payload(2),maker),/权限|岗位|不能/);
});
