import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {seed,users} from '../src/erp-store.mjs';
import {configurationTypes,validateConfiguration} from '../src/domain/configuration.mjs';
import {configurationFingerprint} from '../src/domain/configuration-rules.mjs';
import {configSections} from '../src/navigation.mjs';
import {integrationAction} from '../src/domain/integration.mjs';
import {investigationAction,investigationCandidates,investigationReceipt} from '../src/domain/interface-investigation.mjs';
import {externalInterfaceCatalog} from '../src/domain/external-interface-contract.mjs';
import {dashboardModel} from '../src/dashboard.mjs';
import {workbenchQueues} from '../src/workbench.mjs';
import {importAction,importKinds,importColumns,inspectImport,normalizeImportRow} from '../src/domain/imports.mjs';
import {openingSample} from '../src/import-samples.mjs';
import {withAccountingPartners} from './accounting-fixtures.mjs';

// WP-FIX F8d（可配置机制：接口、看板与迁移，§7 / §7.1；企业确认项 Q11、Q12、Q13）：INT-01、DSH-01（§13.4 缺少的指标）、MIG-01。
// 2026-10-19 范围决定：本批只交付可配置的数据结构和拦截机制。
// - INT-01（§13.2，§14.4 U29）：运行时接口事件记录 §13.2 执行状态（已受理／业务执行中／业务成功／业务失败／结果未知），业务受理与
//   凭证状态（生成／审核／记账）分开；接口类型 → 异常责任岗位、凭证责任岗位为配置记录（interfaceRoute），U8 为 SIM，其余 11 类接口
//   待企业确认（Q12/Q13）。缺前序排队、数量金额对账与降级模式延后（Q12）。
// - DSH-01（§13.4）：10 项经营指标的目录为配置记录（dashboardKpi：显示名称、口径、数据截止、责任数据源）；待企业确认或未实现的指标
//   显示“待企业确认”或“计算未实现”，不计算（Q11/Q13）。
// - MIG-01（§14.2）：期初迁移增加主数据与配置、菌种与种子、在途采购、在途销售四类明细结构和回退计划；企业迁移模板（migrationTemplate）
//   未确认前拦截提交、批准与导入（Q12）。
// 新模块在用例内动态导入，基线上逐项失败。
const modules=JSON.parse(fs.readFileSync(new URL('../src/modules.json',import.meta.url)));
const [maker,reviewer,executor,poster,admin]=users;
const routing=()=>import('../src/domain/interface-routing.mjs');
const kpis=()=>import('../src/domain/dashboard-kpi.mjs');
const migration=()=>import('../src/domain/migration-template.mjs');
const rulesOf=(s,type)=>s.configuration.filter(r=>r.type===type);
const patch=(s,type,key,content,extra={})=>{const rule=rulesOf(s,type).find(r=>r.key===key);assert.ok(rule,type+':'+key);Object.assign(rule.content,content);Object.assign(rule,extra);if(rule.approvedFingerprint){rule.approvedFingerprint=configurationFingerprint(rule);rule.publishedFingerprint=rule.approvedFingerprint;}return s;};
const draft=(s,type,key,content)=>({type,key,name:'F8D 测试配置',content,org:s.organization,effective:'2026-09-01',status:'草稿',version:1});
function atomic(s,fn,pattern){const before=structuredClone(s);assert.throws(fn,pattern);assert.deepEqual(s,before);}

// ---------------------------------------------------------------- 配置类型与演示记录
test('INT-01 DSH-01 MIG-01 (WP-FIX F8d) 接口责任路由、经营指标目录与迁移模板是带版本的配置类型，新演示数据只带 SIM 或待企业确认记录',async()=>{
  const {simInterfaceRoutes}=await routing(),{dashboardKpiCatalogue}=await kpis(),{migrationKinds}=await migration();
  for(const type of ['interfaceRoute','dashboardKpi','migrationTemplate']){
    assert.ok(configurationTypes.some(t=>t.key===type),type+' 是配置类型');
    assert.ok(Object.values(configSections).some(x=>x.types.includes(type)),type+' 在管理配置页可维护');
  }
  assert.equal(typeof simInterfaceRoutes,'function');
  const s=seed(modules),routes=rulesOf(s,'interfaceRoute');
  assert.deepEqual(routes.map(r=>r.key).sort(),externalInterfaceCatalog.map(r=>r.id).sort(),'12 类外部接口各有一条责任路由记录');
  const u8=routes.find(r=>r.key==='U8');
  assert.equal(u8.status,'有效');assert.match(u8.name+u8.content.basis,/SIM/);
  assert.deepEqual([u8.content.exceptionPosts,u8.content.voucherPosts,u8.content.postsVoucher],[['SIM-ADMIN','SIM-EXEC'],['SIM-FIN'],'是']);
  for(const r of routes.filter(r=>r.key!=='U8')){assert.equal(r.status,'待企业确认',r.key+' 接入范围与责任岗位待企业确认（Q12/Q13）');assert.match(r.content.basis,/Q12/);}
  const kpiRows=rulesOf(s,'dashboardKpi');
  assert.equal(dashboardKpiCatalogue.length,10,'§13.4 共 10 项指标');
  assert.deepEqual(kpiRows.map(r=>r.key).sort(),dashboardKpiCatalogue.map(r=>r.key).sort());
  for(const r of kpiRows)assert.ok(r.status==='待企业确认'||/SIM/.test(r.name+r.content.basis),r.key+' 为 SIM 或待企业确认');
  assert.ok(kpiRows.filter(r=>r.status==='待企业确认').length>=6,'§13.4 缺少的指标口径待企业确认');
  const templates=rulesOf(s,'migrationTemplate');
  assert.deepEqual(templates.map(r=>r.key).sort(),[...migrationKinds].sort());
  for(const r of templates)assert.equal(r.status,'待企业确认',r.key+' 迁移模板待企业确认（Q12）');
});
test('INT-01 DSH-01 MIG-01 (WP-FIX F8d) 配置校验：接口编码与目录一致、责任岗位须为已配置岗位；指标编码在 §13.4 目录内；迁移模板列须属于该类型',()=>{
  const s=seed(modules),ok=(type,key,content)=>validateConfiguration(s,draft(s,type,key,content));
  const route={interface:'BANK',scope:'分期接入',masterWriter:'银行',exceptionPosts:['SIM-CASHIER'],voucherPosts:['SIM-FIN'],postsVoucher:'是',basis:'TEST'};
  assert.equal(ok('interfaceRoute','BANK',route),true);
  assert.equal(ok('interfaceRoute','BANK',{...route,scope:'待企业确认',masterWriter:'待企业确认',exceptionPosts:'待企业确认',voucherPosts:'待企业确认',postsVoucher:'待企业确认'}),true,'未确认参数可登记为待企业确认');
  assert.throws(()=>ok('interfaceRoute','XYZ',{...route,interface:'XYZ'}),/接口类型/);
  assert.throws(()=>ok('interfaceRoute','LIMS',route),/编码须为接口类型/);
  assert.throws(()=>ok('interfaceRoute','BANK',{...route,exceptionPosts:['不存在的岗位']}),/岗位/);
  assert.throws(()=>ok('interfaceRoute','BANK',{...route,exceptionPosts:[]}),/异常责任岗位/);
  assert.throws(()=>ok('interfaceRoute','BANK',{...route,postsVoucher:'随便'}),/凭证/);
  assert.throws(()=>ok('interfaceRoute','BANK',{...route,scope:'随便'}),/接入范围/);
  assert.throws(()=>ok('interfaceRoute','BANK',{...route,basis:''}),/依据/);
  const kpi={label:'订单按期足量交付率',definition:'到期订单行中满足批准交期和数量的比例',cutoff:'日终 24:00',owner:'销售',basis:'TEST'};
  assert.equal(ok('dashboardKpi','onTimeDelivery',kpi),true);
  assert.equal(ok('dashboardKpi','onTimeDelivery',{...kpi,definition:'待企业确认',cutoff:'待企业确认'}),true);
  assert.throws(()=>ok('dashboardKpi','profit',kpi),/§13\.4/);
  assert.throws(()=>ok('dashboardKpi','onTimeDelivery',{...kpi,cutoff:''}),/截止/);
  const template={kind:'菌种与种子',columns:['item','tube','parentTube','generation','qty','unit','strainStatus','expires','reason'],owners:['菌种岗位','质量'],basis:'TEST'};
  assert.equal(ok('migrationTemplate','菌种与种子',template),true);
  assert.throws(()=>ok('migrationTemplate','在途采购',template),/编码须为迁移类型/);
  assert.throws(()=>ok('migrationTemplate','菌种与种子',{...template,columns:[...template.columns,'supplier']}),/不属于/);
  assert.throws(()=>ok('migrationTemplate','菌种与种子',{...template,columns:['item']}),/必须迁移/);
  assert.throws(()=>ok('migrationTemplate','菌种与种子',{...template,owners:[]}),/对账责任/);
});

// ---------------------------------------------------------------- INT-01 §13.2 执行状态（§14.4 U29）
const document='PO-202609-0001';
const enqueue=(s,id,u=admin)=>integrationAction(s,'enqueue',{document,eventId:id},u);
const send=(s,id,outcome='成功',u=admin)=>integrationAction(s,'send',{id,outcome},u);
const event=(s,id)=>s.interfaceEvents.find(e=>e.id===id);
let sequence=0;
const investigate=(s,id,action,values={},actor=admin)=>investigationAction(s,action,{id,requestId:'F8D-INV-'+(++sequence),expectedRevision:event(s,id).investigation?.revision||0,...values},actor);
test('INT-01 U29 (WP-FIX F8d) 运行时接口事件按 §13.2 记录执行状态，业务受理与凭证状态分列',async()=>{
  const {interfaceExecutionStatuses,interfacePostingStatuses,interfaceStateOf}=await routing();
  // F8d 之前保存的事件没有 executionStatus：读取时按投递结果映射，不在加载时改写
  assert.deepEqual(['待发送','已同步','已忽略','结果未知','发送失败'].map(status=>interfaceStateOf({status}).executionStatus),['未发送','业务成功','业务成功','结果未知','业务失败']);
  assert.deepEqual(['待发送','已同步','结果未知','发送失败'].map(status=>interfaceStateOf({status}).acceptanceStatus),['未受理','已受理','受理未知','未受理']);
  assert.deepEqual(interfaceExecutionStatuses,['已受理','业务执行中','业务成功','业务失败','结果未知']);
  assert.deepEqual(interfacePostingStatuses,['不涉及','未生成','已生成','已审核','已记账','凭证失败']);
  let s=enqueue(seed(modules),'F8D-OK');
  assert.deepEqual([event(s,'F8D-OK').acceptanceStatus,event(s,'F8D-OK').postingStatus],['未受理','未生成']);
  assert.equal(event(s,'F8D-OK').responsibility.interface,'U8');
  assert.deepEqual(event(s,'F8D-OK').responsibility.exceptionPosts,['SIM-ADMIN','SIM-EXEC']);
  s=send(s,'F8D-OK');
  assert.deepEqual([event(s,'F8D-OK').status,event(s,'F8D-OK').executionStatus,event(s,'F8D-OK').acceptanceStatus,event(s,'F8D-OK').postingStatus],['已同步','业务成功','已受理','未生成'],'业务成功不等于已记账');
  // 失败、结果未知与目标端拒收各自落到 §13.2 状态
  let f=send(enqueue(seed(modules),'F8D-FAIL'),'F8D-FAIL','失败');
  assert.deepEqual([event(f,'F8D-FAIL').executionStatus,event(f,'F8D-FAIL').acceptanceStatus],['业务失败','未受理']);
  let u=send(enqueue(seed(modules),'F8D-UNK'),'F8D-UNK','未知已接收');
  assert.deepEqual([event(u,'F8D-UNK').executionStatus,event(u,'F8D-UNK').acceptanceStatus],['结果未知','受理未知']);
  u=investigate(u,'F8D-UNK','draft',{owner:admin.id,reason:'F8D 原事件查证'});u=investigate(u,'F8D-UNK','assign');u=investigate(u,'F8D-UNK','accept');
  u=integrationAction(u,'query',{id:'F8D-UNK',requestId:'F8D-INV-'+(++sequence),expectedRevision:event(u,'F8D-UNK').investigation.revision,finding:investigationReceipt(u,event(u,'F8D-UNK')).finding,evidence:'F8D 核对原回执'},admin);
  assert.deepEqual([event(u,'F8D-UNK').status,event(u,'F8D-UNK').executionStatus,event(u,'F8D-UNK').acceptanceStatus],['已同步','业务成功','已受理'],'查证后按原回执确定执行状态');
  // 同 T27：同一对象版本内容不同，目标端受理后拒绝
  let r=structuredClone(s);r.docs[document].lines[0].qty=r.externalObjects[0].payload.lines[0].qty+7;
  r=send(enqueue(r,'F8D-CONFLICT-2'),'F8D-CONFLICT-2');
  assert.deepEqual([event(r,'F8D-CONFLICT-2').status,event(r,'F8D-CONFLICT-2').executionStatus,event(r,'F8D-CONFLICT-2').acceptanceStatus],['发送失败','业务失败','已受理'],'目标端受理后拒绝：已受理、业务失败');
});
test('INT-01 U29 (WP-FIX F8d) 凭证生成、审核、记账另列，只在业务成功后由凭证责任岗位登记，不改变业务执行状态',()=>{
  let s=send(enqueue(seed(modules),'F8D-POST'),'F8D-POST');
  const post=(state,postingStatus,actor=poster,requestId='F8D-P-'+(++sequence))=>integrationAction(state,'posting',{id:'F8D-POST',postingStatus,voucher:'U8-V-001',requestId},actor);
  atomic(s,()=>post(s,'已生成',executor),/凭证责任岗位/);
  atomic(s,()=>post(s,'已记账'),/顺序/);
  s=post(s,'已生成');s=post(s,'已审核');
  const once=post(s,'已记账',poster,'F8D-P-SAME');assert.deepEqual(post(once,'已记账',poster,'F8D-P-SAME'),once,'同一请求编号重复登记不产生第二条记录');
  s=once;
  assert.deepEqual([event(s,'F8D-POST').executionStatus,event(s,'F8D-POST').postingStatus],['业务成功','已记账']);
  assert.deepEqual(event(s,'F8D-POST').postingHistory.map(h=>h.postingStatus),['已生成','已审核','已记账']);
  let p=enqueue(seed(modules),'F8D-NOTYET');atomic(p,()=>integrationAction(p,'posting',{id:'F8D-NOTYET',postingStatus:'已生成',voucher:'X',requestId:'F8D-P-X'},poster),/业务成功/);
  let n=patch(seed(modules),'interfaceRoute','U8',{postsVoucher:'否'});n=send(enqueue(n,'F8D-NOVOUCHER'),'F8D-NOVOUCHER');
  assert.equal(event(n,'F8D-NOVOUCHER').postingStatus,'不涉及');
  atomic(n,()=>integrationAction(n,'posting',{id:'F8D-NOVOUCHER',postingStatus:'已生成',voucher:'X',requestId:'F8D-P-Y'},poster),/不涉及凭证/);
});
test('INT-01 (WP-FIX F8d) 接口异常按接口类型路由到配置的责任岗位，不再只限系统管理员或执行员；待企业确认的路由拦截分派',()=>{
  let s=send(enqueue(seed(modules),'F8D-ROUTE'),'F8D-ROUTE','未知未接收');
  assert.deepEqual(investigationCandidates(s,event(s,'F8D-ROUTE')).map(u=>u.id).sort(),['u3','u5'],'SIM 路由：信息化与配置岗、仓储与车间执行岗');
  // 企业把 U8 异常改由财务复核与记账岗处理：记账员成为候选，系统管理员与执行员不再是
  let f=patch(structuredClone(s),'interfaceRoute','U8',{exceptionPosts:['SIM-FIN']});
  assert.deepEqual(investigationCandidates(f,event(f,'F8D-ROUTE')).map(u=>u.id),['u4']);
  f=investigate(f,'F8D-ROUTE','draft',{owner:poster.id,reason:'F8D 财务岗查证'},poster);f=investigate(f,'F8D-ROUTE','assign',{},poster);
  assert.equal(event(f,'F8D-ROUTE').investigation.owner,'u4');
  atomic(f,()=>investigate(f,'F8D-ROUTE','draft',{owner:poster.id,reason:'系统管理员不在路由岗位'},admin),/运行维护岗位/);
  const pending=patch(structuredClone(s),'interfaceRoute','U8',{},{status:'待企业确认'});
  atomic(pending,()=>investigate(pending,'F8D-ROUTE','draft',{owner:admin.id,reason:'路由待确认'}),/待企业确认.*Q12/);
  atomic(pending,()=>enqueue(pending,'F8D-ROUTE-2'),/待企业确认/);
  const excluded=patch(structuredClone(s),'interfaceRoute','U8',{scope:'不接入'});
  atomic(excluded,()=>enqueue(excluded,'F8D-ROUTE-3'),/未纳入接入范围/);
  // 工作台按同一路由判断谁能办理接口异常
  const actionable=(state,actor)=>workbenchQueues(state,actor,'configuration').find(q=>q.key==='integration').rows.find(r=>r.id==='F8D-ROUTE').actionable;
  assert.deepEqual([actionable(s,admin),actionable(s,executor),actionable(s,poster)],[true,true,false]);
  const routed=patch(structuredClone(s),'interfaceRoute','U8',{exceptionPosts:['SIM-FIN']});
  assert.deepEqual([actionable(routed,admin),actionable(routed,executor),actionable(routed,poster)],[false,false,true]);
  // 没有任何路由记录的旧存档沿用原运行维护岗位（系统管理员、执行员）
  const legacy=structuredClone(s);legacy.configuration=legacy.configuration.filter(r=>r.type!=='interfaceRoute');
  assert.deepEqual(investigationCandidates(legacy,event(legacy,'F8D-ROUTE')).map(u=>u.id).sort(),['u3','u5']);
});

// ---------------------------------------------------------------- DSH-01 §13.4 指标目录
test('DSH-01 (WP-FIX F8d) §13.4 十项经营指标有目录与口径配置，待企业确认的指标显示待企业确认且不计算',async()=>{
  const {dashboardKpiCatalogue,dashboardKpiView}=await kpis();
  assert.deepEqual(dashboardKpiCatalogue.map(r=>r.title),['订单按期足量交付率','计划达成与资源负荷','一次检验合格率／放行等待','各段收率与单位消耗','追溯完整率','回收利用','单位成本及毛利','在制与受限库存','研发转化','月结与接口健康']);
  const s=seed(modules),model=dashboardModel(s,admin,{period:'2026-09'}),view=dashboardKpiView(s,model);
  assert.equal(view.length,10);
  const metricKeys=new Set(model.groups.flatMap(g=>g.metrics.map(m=>m.key)));
  for(const row of view){
    assert.ok(row.cutoff,row.key+' 显示数据截止口径');assert.equal(row.asOf,model.asOf);
    if(row.status==='待企业确认'){assert.equal(row.value,null);assert.equal(row.metrics.length,0);assert.match(row.message,/待企业确认.*Q1[13]/);}
    else{assert.equal(row.status,'SIM 演练口径');assert.ok(row.metrics.length>0&&row.metrics.every(k=>metricKeys.has(k)),row.key+' 只引用已有计算');}
  }
  assert.equal(view.find(r=>r.key==='onTimeDelivery').status,'待企业确认');
  assert.equal(view.find(r=>r.key==='stageYield').status,'SIM 演练口径');assert.deepEqual(view.find(r=>r.key==='stageYield').metrics,['yield']);
  // 已确认口径但计算尚未实现：拦截而不是给出数字
  const confirmed=patch(seed(modules),'dashboardKpi','onTimeDelivery',{definition:'到期订单行中按批准交期和数量交付的比例',cutoff:'日终',owner:'销售'},{status:'有效'});
  const row=dashboardKpiView(confirmed,dashboardModel(confirmed,admin,{period:'2026-09'})).find(r=>r.key==='onTimeDelivery');
  assert.deepEqual([row.status,row.value],['计算未实现',null]);assert.match(row.message,/尚未实现/);
  // 只引用当前账号可见的计算：只有质量模块的账号看不到收率、毛利与冻结库存
  const limited=dashboardKpiView(s,dashboardModel(s,{...admin,modules:['QC']},{period:'2026-09'}));
  assert.deepEqual(limited.filter(r=>r.metrics.length).map(r=>r.key),[]);
  assert.deepEqual(limited.find(r=>r.key==='stageYield').status,'无查询权限');
  const none=seed(modules);none.configuration=none.configuration.filter(r=>r.type!=='dashboardKpi');
  const missing=dashboardKpiView(none,dashboardModel(none,admin,{period:'2026-09'}));
  assert.ok(missing.every(r=>r.status==='未配置'&&r.value===null&&/dashboardKpi/.test(r.message)));
});

// ---------------------------------------------------------------- MIG-01 §14.2 迁移类型与回退计划
const withPartners=s=>withAccountingPartners(s,[['演练原料供应方','供应商']]);
const strainRow={kind:'菌种与种子',key:'SEED-OPEN-01',item:'生物多糖A生产菌',tube:'XC-2026-01',parentTube:'XC-2025-09',generation:'3',qty:'2',unit:'支',strainStatus:'可用',expires:'2027-06-30',reason:'SIM-传代记录与检测报告'};
const purchaseRow={kind:'在途采购',key:'PO-OPEN-01',document:'OLD-PO-0901',supplier:'演练原料供应方',item:'葡萄糖',orderedQty:'1000',executedQty:'400',remainingQty:'600',unit:'kg',contractVersion:'V2',date:'2026-08-20'};
const make=(rows,s=withPartners(seed(modules)),number='F8D-MIG')=>importAction(s,'create',{number,period:'2026-09',cutoff:'2026-08-31',lines:rows,reference:rows},admin);
const job=s=>s.importJobs.at(-1);
const act=(s,a,p={},u=admin)=>importAction(s,a,{id:job(s).id,...p},u);
test('MIG-01 (WP-FIX F8d) 期初迁移支持主数据与配置、菌种与种子、在途采购、在途销售四类明细结构',async()=>{
  const {migrationKinds,migrationColumns}=await migration();
  assert.deepEqual(migrationKinds,['主数据与配置','菌种与种子','在途采购','在途销售']);
  for(const kind of migrationKinds)assert.ok(importKinds.includes(kind),kind+' 是期初类型');
  for(const [key] of migrationColumns)assert.ok(importColumns.some(([k])=>k===key),key+' 是导入列');
  const s=make([strainRow,purchaseRow]),j=job(s);
  assert.deepEqual(normalizeImportRow(s,j,strainRow).errors,[]);assert.deepEqual(normalizeImportRow(s,j,purchaseRow).errors,[]);
  assert.ok(normalizeImportRow(s,j,{...strainRow,tube:''}).errors.some(e=>e.field==='tube'),'菌种须有管号');
  assert.ok(normalizeImportRow(s,j,{...strainRow,generation:'0'}).errors.some(e=>e.field==='generation'),'代次为正整数');
  assert.ok(normalizeImportRow(s,j,{...strainRow,parentTube:'XC-2026-01'}).errors.some(e=>e.field==='parentTube'),'父管号不能是自身');
  assert.ok(normalizeImportRow(s,j,{...purchaseRow,remainingQty:'500'}).errors.some(e=>e.field==='remainingQty'),'剩余量须等于订单量减已执行量');
  assert.ok(normalizeImportRow(s,j,{...purchaseRow,supplier:'不存在的供应商'}).errors.some(e=>e.field==='supplier'));
  assert.ok(normalizeImportRow(s,j,{kind:'主数据与配置',key:'CFG-OPEN-01',configType:'unit',configKey:'*:kg',configVersion:'1',effective:'2026-09-01',content:'{bad',signOff:'仓储'}).errors.some(e=>e.field==='content'),'配置内容须为 JSON');
  assert.ok(normalizeImportRow(s,j,{kind:'在途销售',key:'SO-OPEN-01',document:'OLD-SO-0901',customer:'',item:'生物多糖A',orderedQty:'10',executedQty:'0',remainingQty:'10',unit:'kg',contractVersion:'V1',date:'2026-08-20'}).errors.some(e=>e.field==='customer'));
});
test('MIG-01 (WP-FIX F8d) 迁移模板未经企业确认前，含新迁移类型的作业不能提交、批准或导入；须登记回退计划',async()=>{
  const {recordRollbackPlan,rollbackExternalEvents}=await migration();
  assert.ok(rollbackExternalEvents.includes('发货')&&rollbackExternalEvents.includes('付款'));
  let s=make([...openingSample(),strainRow]);
  s=act(s,'validate');
  assert.equal(job(s).status,'校验失败');
  const checks=job(s).validation.checks.filter(c=>c.kind==='迁移模板与回退计划');
  assert.ok(checks.some(c=>!c.ok&&/菌种与种子.*待企业确认.*Q12/.test(c.message)),'模板待企业确认');
  assert.ok(checks.some(c=>!c.ok&&/回退计划/.test(c.message)),'缺少回退计划');
  // 直接把作业推进到已校验也不能绕过：提交、批准、导入都拦截并说明原因
  const forced=structuredClone(s);job(forced).status='已校验';
  atomic(forced,()=>act(forced,'submit'),/菌种与种子.*待企业确认.*Q12/);
  const approved=structuredClone(s);job(approved).status='已批准';job(approved).reviewer=reviewer.id;
  atomic(approved,()=>act(approved,'commit',{},executor),/待企业确认/);
  // 回退计划：说明已对外执行的事件不能靠恢复数据库撤销
  const plan={externallyExecuted:[{event:'发货',handling:'已发货的按销售退回或冲销处理，不恢复数据库'},{event:'付款',handling:'已付款的按银行回单核对后冲销或追回'}],restorePoint:'切换前全量备份 2026-08-31 24:00',owner:'信息化与配置岗',evidence:'SIM-切换方案 V1'};
  atomic(s,()=>recordRollbackPlan(s,{id:job(s).id,plan:{...plan,externallyExecuted:[]}},admin),/已对外执行/);
  atomic(s,()=>recordRollbackPlan(s,{id:job(s).id,plan:{...plan,externallyExecuted:[{event:'随便',handling:'x'}]}},admin),/事件/);
  atomic(s,()=>recordRollbackPlan(s,{id:job(s).id,plan:{...plan,externallyExecuted:[{event:'发货',handling:''}]}},admin),/处理方式/);
  atomic(s,()=>recordRollbackPlan(s,{id:job(s).id,plan},reviewer),/导入经办/);
  s=recordRollbackPlan(s,{id:job(s).id,plan},admin);
  assert.equal(job(s).rollbackPlan.version,1);assert.equal(job(s).rollbackPlan.maker,admin.id);assert.deepEqual(job(s).rollbackPlan.externallyExecuted,plan.externallyExecuted);
  assert.ok(!inspectImport(s,job(s)).checks.some(c=>c.kind==='迁移模板与回退计划'&&!c.ok&&/回退计划/.test(c.message)),'回退计划已登记');
  // 企业确认模板后，导入执行仍未实现：拦截并说明
  let confirmed=structuredClone(s);patch(confirmed,'migrationTemplate','菌种与种子',{columns:['item','tube','parentTube','generation','qty','unit','strainStatus','expires','reason'],owners:['菌种岗位','质量']},{status:'有效'});
  job(confirmed).status='已校验';
  atomic(confirmed,()=>act(confirmed,'submit'),/尚未实现/);
  // 不含新迁移类型的作业不受影响
  let plain=act(make(openingSample(),withPartners(seed(modules)),'F8D-PLAIN'),'validate');
  assert.equal(job(plain).status,'已校验');
});
