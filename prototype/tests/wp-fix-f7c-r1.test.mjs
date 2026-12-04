import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {srcTree,hasCode,pageTree} from './helpers/source-ast.mjs';
import * as store from '../src/erp-store.mjs';
import {demoSeed} from '../src/demo-state.mjs';
import {lineDefaults,makeDoc} from '../src/domain/document-model.mjs';
import {inventoryStatus,prepareStock} from '../src/domain/inventory.mjs';
import {captureContainment,containmentPreview} from '../src/domain/quality-containment.mjs';
import {configurationTypes,validateConfiguration} from '../src/domain/configuration.mjs';
import {configSections,configSectionFor} from '../src/navigation.mjs';
import {recallScopeFingerprint} from '../src/domain/recall.mjs';
import {progressHandlers} from '../src/progress-handlers.mjs';
import {nodeProgress} from '../src/flow-progress.mjs';
import {withProductionRouteEvidence} from './helpers/production-route-fixture.mjs';
import {withInspectionEvidence} from './helpers/inspection-fixture.mjs';
import {withReceiptEvidence} from './helpers/receipt-fixture.mjs';
import {withMrpGateReady} from './helpers/mrp-fixture.mjs';

// WP-FIX F7c 独立复核第 1 轮（UI-04、UI-06、UI-17、F7c-R1-TST-01、F7c-R1-P3-01）与 F7b 层补测（F7c-R1-GOV-02：
// 74cc494 复核方不签收 F7b 层的 5 个无行为覆盖声明）。与 §14.4 场景对应的用例在名称中注明原始编号。
const modules=JSON.parse(fs.readFileSync(new URL('../src/modules.json',import.meta.url)));
const {seed,save,users}=store,[maker,reviewer,executor,poster]=users,id=c=>c+'-202609-0001';
const cmd=(s,k,a,u=executor,v={})=>store.command(s,modules,k,a,u,v);
const edit=(s,k,fields,lines)=>save(s,modules,k,{fields,...lines?{lines}:{}},maker);
const child=(s,k,c)=>Object.values(s.docs).filter(d=>d.source===k&&d.code===c).at(-1)?.id;
const source=file=>fs.readFileSync(new URL('../src/'+file,import.meta.url),'utf8');
function submitted(s,k){
  s=withProductionRouteEvidence(s,modules,k);s=withMrpGateReady(s,modules,k);s=withInspectionEvidence(withReceiptEvidence(s,modules,k),modules,k);
  if(s.docs[k]?.code==='EXEC'&&!s.docs[k].fields['实际用罐开始时间'])s=edit(s,k,{实际用罐开始时间:'2026-10-01T08:00',实际用罐结束时间:'2026-10-01T20:00'});
  return cmd(s,k,'submit',maker);
}
function approved(s,k){s=submitted(s,k);while(s.docs[k].status==='待审核'){const p=s.docs[k].approvalPlan;s=cmd(s,k,'approve',users.find(u=>u.id===p.steps[p.index]));}return s;}

// ---------------------------------------------------------------- UI-04 第二入口：页面“添加明细行”
// WP-FIX AUD-1-quality-production-7（最终全面复查第 1 轮）：lineDefaults/headers 经授权层 review-evidence/wp-fix/audit-r1/quality-production/authorized-u3-changes.json 修复，去掉 todo（断言不变）。
test('WP-FIX UI-04 R1 (U10): 生产执行页“添加明细行”与新建执行单不预置工序产量 60',()=>{
  const added=lineDefaults('execution',1);
  assert.equal(String(added.output),'','新增明细工序产量不预置 60');
  const blank=makeDoc(seed(modules),modules.find(m=>m.code==='EXEC'),maker);
  assert.ok(blank.lines.every(line=>String(line.output)===''),'新建执行单明细不预置工序产量');
  assert.equal(String(blank.fields['工序产出量']),'','新建执行单表头不预置工序产出量 60');
  // WP-04 R1-pre: checked on the syntax tree (tests/helpers/source-ast.mjs), not the text.
  // WP-04 R2: the page is main.jsx and the files split from it (helpers/source-ast.mjs pageTree/pageSource).
  assert.ok(hasCode(pageTree(),
    'const next = [...lines, { ...lineDefaults(m.kind, lines.length), ...$$ }, ...$$];'),
    '页面添加明细行取 lineDefaults');
});
// ---------------------------------------------------------------- UI-06 已批准后只有出纳登记银行结果
// WP-FIX AUD-1-purchase-warehouse-3（最终全面复查第 1 轮）：save 守卫经授权层 review-evidence/wp-fix/audit-r1/purchase-warehouse/authorized-u3-changes.json 修复，去掉 todo（断言不变）。
test('WP-FIX UI-06 R1 (U07): 付款单批准后只有出纳（执行员）能登记银行结果，记账员保存银行结果被拒绝',()=>{
  const s=approved(seed(modules),id('PAY'));
  assert.equal(s.docs[id('PAY')].status,'已批准');
  assert.throws(()=>save(s,modules,id('PAY'),{fields:{银行结果:'成功'}},poster),/银行结果只由出纳/);
  assert.equal(save(s,modules,id('PAY'),{fields:{银行结果:'成功'}},executor).docs[id('PAY')].fields['银行结果'],'成功');
  assert.equal(save(s,modules,id('PAY'),{fields:{...s.docs[id('PAY')].fields}},poster).docs[id('PAY')].status,'已批准','记账员原样保存（不改银行结果）不受影响');
});

// ---------------------------------------------------------------- UI-17 没有遏制范围记录时不走代码默认值
function lotFixture(withoutRule){
  const s=seed(modules),lot={id:'LOT-UI17R1',item:'葡萄糖',qty:100,unit:'kg',location:'原料库 A-01',org:s.organization,quality:'已放行',freeze:0,cost:100000,account:'1403 原材料'};
  s.batches.push(lot);prepareStock(s,lot);
  if(withoutRule)s.configuration=s.configuration.filter(r=>r.type!=='containmentScope');
  const d={id:'SIM-UI17R1-MRB',code:'MRB',containmentContractVersion:1,org:s.organization,maker:'u1',status:'草稿',date:'2026-09-30',fields:{批次:lot.id,处置数量:10,原因:'UI-17 R1 局部污染',处置方式:'报废'},lines:[]};
  s.docs[d.id]=d;return {s,d,lot};
}
test('WP-FIX UI-17 R1 (U06): 没有遏制范围配置记录（旧存档）时局部遏制被拦截并提示 Q06，不按处置数量默认处理',()=>{
  const {s,d}=lotFixture(true);
  assert.throws(()=>captureContainment(s,d,users[0]),/偏差遏制范围（整批或处置数量）尚未配置.*Q06/);
  const whole=lotFixture(true);whole.d.fields['处置数量']=100;
  assert.equal(captureContainment(whole.s,whole.d,users[0]).qty,100,'整批数量的遏制不依赖范围规则，可以登记');
  assert.equal(inventoryStatus(whole.s,whole.lot).available,0);
});

// ---------------------------------------------------------------- UI-15 下达领料单库位取 FEFO 批次实际库位
test('WP-FIX UI-15 R1: 先到期批次不在原料库 A-01 时，下达生成的领料单明细与表头库位取该批次实际库位',()=>{
  let s=seed(modules);const lot={id:'RM-UI15-FEFO',item:'葡萄糖',qty:200,unit:'kg',location:'成品库 C-02',org:s.organization,quality:'已放行',freeze:0,cost:4000,account:'1403 原材料',expires:'2026-11-30'};
  s.batches.find(b=>b.id==='RM20260901').expires='2027-06-30';s.batches.push(lot);prepareStock(s,lot);
  s=approved(s,id('PLAN'));s=cmd(s,id('PLAN'),'execute');
  const iss=s.docs[child(s,id('PLAN'),'ISS')];
  assert.equal(iss.lines[0].batch,'RM-UI15-FEFO','按先到期先出取批次');
  assert.equal(iss.lines[0].location,'成品库 C-02','明细库位取批次实际库位，不写死原料库 A-01');
  assert.equal(iss.fields['库位'],'成品库 C-02','表头库位随明细');
});
test('WP-FIX UI-15 R1: 下达领料明细批次库位不一致时表头库位留空，由经办人按明细确认',async()=>{
  const {issueHeaderLocation}=await import('../src/domain/page-business-rules.mjs');
  const s={batches:[{id:'A',location:'原料库 A-01'},{id:'B',location:'成品库 C-02'}]};
  assert.equal(issueHeaderLocation(s,[{batch:'A'},{batch:'B'}]),'');
  assert.equal(issueHeaderLocation(s,[{batch:'B'},{batch:'B'}]),'成品库 C-02');
});

// ---------------------------------------------------------------- P3-01 存活变异补测
test('WP-FIX UI-18 R1: 遏制预览在未选择批次时直接给出“请选择批次”',()=>{
  const s=seed(modules);
  assert.throws(()=>containmentPreview(s,{id:'X',code:'MRB',org:s.organization,fields:{批次:'',处置数量:10,原因:'x'}}),/请选择批次/);
});
test('WP-FIX UI-14 R1: 经办与审核环节显示单据的经办人与当前审核人本人，即使工作台没有给他们派任务',()=>{
  const s=demoSeed(modules),stand={id:'u-sim',name:'SIM 代办',role:'经办员'},standReviewer={id:'u-sim-r',name:'SIM 复核',role:'审核员'};
  const pr=s.docs[id('PR')],prProgress=nodeProgress(modules.find(m=>m.code==='PR'),pr,s);
  assert.equal(progressHandlers(s,{...pr,maker:stand.id},prProgress,[stand]),'SIM 代办（经办员）');
  const iss=s.docs[id('ISS')],issProgress=nodeProgress(modules.find(m=>m.code==='ISS'),iss,s);
  assert.equal(progressHandlers(s,{...iss,approvalPlan:{...iss.approvalPlan,steps:[standReviewer.id],index:0}},issProgress,[standReviewer]),'SIM 复核（审核员）');
});

// ---------------------------------------------------------------- F7c-R1-GOV-02：F7b 层 5 个声明的行为补测
test('WP-FIX F7b QA-05 (GOV-02 补测): 返工处置关闭复核后返工工单为“已关闭”并记录复检结果',()=>{
  let s=seed(modules);const mrb=id('MRB');
  s=edit(s,mrb,{处置方式:'返工',处置数量:10,风险依据:'返工后复检',原因:'含量偏低'});s=approved(s,mrb);s=cmd(s,mrb,'execute');
  const re=s.docs[mrb].reinspection;s=approved(s,re);s=cmd(s,re,'execute');
  assert.equal(s.reworkOrders.find(r=>r.id===s.docs[mrb].reworkOrder).status,'返工中');
  s=cmd(s,mrb,'closeDisposition',reviewer,{requestId:'F7C-R1-QA05',reason:'返工复检完成',qualityEvidence:'复检合格',financialEvidence:'无价值影响',environmentEvidence:'无环保交接',closedOn:'2026-09-30'});
  const order=s.reworkOrders.find(r=>r.id===s.docs[mrb].reworkOrder);
  assert.equal(order.status,'已关闭');
  assert.deepEqual([order.result.inspection,order.result.quality],[re,s.docs[re].quality]);
});
test('WP-FIX F7b QA-02 QA-04 QA-09 SAL-14 (GOV-02 补测): 新增配置类型已登记，演示记录与有效记录能通过配置校验',()=>{
  const s=demoSeed(modules);
  for(const key of ['batchMergeRule','coaTemplate','labelTemplate','shipmentShelfLife','qualityReleaseDuty'])assert.ok(configurationTypes.some(t=>t.key===key),key+' 配置类型');
  for(const type of ['batchMergeRule','coaTemplate','shipmentShelfLife','qualityReleaseDuty']){
    const r=s.configuration.find(row=>row.type===type);assert.ok(r,type+' 演示记录');assert.doesNotThrow(()=>validateConfiguration(s,r),type);
  }
  assert.doesNotThrow(()=>validateConfiguration(s,{type:'labelTemplate',key:'生物多糖A',name:'SIM 标签',org:s.organization,effective:'2026-09-01',content:{version:'L1',basis:'SIM 演练标签'}}));
});
test('WP-FIX F7b CST-06 QA-02 QA-04 QA-09 SAL-14 (GOV-02 补测): 配置校验接受定性检验项目，拒绝无效的部门折旧科目与新类型的不完整内容',()=>{
  const s=demoSeed(modules),inspection=structuredClone(s.configuration.find(r=>r.type==='inspection'&&r.key==='葡萄糖:V1:V1'));
  delete inspection.contractVersion; // 未升级为严格契约的旧式检验规则（validateConfiguration 自身的校验分支）
  inspection.content.tests.push({item:'性状',method:'目测',resultType:'定性',expected:'符合'});
  assert.doesNotThrow(()=>validateConfiguration(s,inspection),'定性项目有判定要求即可，不要求上下限');
  inspection.content.tests.at(-1).expected='';
  assert.throws(()=>validateConfiguration(s,inspection),/定性项目须有判定要求/);
  const department=structuredClone(s.configuration.find(r=>r.type==='department'));
  assert.doesNotThrow(()=>validateConfiguration(s,department));
  assert.throws(()=>validateConfiguration(s,{...department,content:{...department.content,depreciationAccount:'9999 不存在'}}),/部门折旧费用科目须为本组织有效的成本或损益类科目/);
  assert.doesNotThrow(()=>validateConfiguration(s,{...department,content:{...department.content,depreciationAccount:'待企业确认'}}));
  const base={org:s.organization,name:'SIM',effective:'2026-09-01'};
  assert.throws(()=>validateConfiguration(s,{...base,type:'batchMergeRule',key:'生物多糖A',content:{crossOrder:true,basis:''}}),/合批规则的工艺质量批准依据/);
  assert.throws(()=>validateConfiguration(s,{...base,type:'coaTemplate',key:'生物多糖A',content:{item:'生物多糖B',items:['含量'],basis:'b'}}),/COA 模板编码须为适用物料/);
  assert.throws(()=>validateConfiguration(s,{...base,type:'labelTemplate',key:'生物多糖A',content:{version:'',basis:'b'}}),/请填写标签版本号/);
  assert.throws(()=>validateConfiguration(s,{...base,type:'shipmentShelfLife',key:'*',content:{minRemainingDays:-1,basis:'b'}}),/剩余效期天数须为非负整数/);
  assert.throws(()=>validateConfiguration(s,{...base,type:'qualityReleaseDuty',key:'default',content:{conflictingDuties:['放行'],basis:'b'}}),/职责冲突只能选择称量复核、过程复核/);
});
test('WP-FIX F7b QA-08 (GOV-02 补测): 召回范围指纹包含线边余料与在制，二者变化时须补批',()=>{
  const rc={inventory:[],transit:[],outside:[],sold:[],lineSide:[{order:'PLAN-1',lot:'RM20260901',qty:100}],wip:[{report:'EXEC-1',qty:20}]};
  const base=recallScopeFingerprint(rc);
  assert.notEqual(recallScopeFingerprint({...rc,lineSide:[{order:'PLAN-1',lot:'RM20260901',qty:60}]}),base,'线边余料变化');
  assert.notEqual(recallScopeFingerprint({...rc,wip:[{report:'EXEC-1',qty:30}]}),base,'在制变化');
});
test('WP-FIX F7b QA-02 QA-04 QA-09 SAL-14 (GOV-02 补测): 配置中心为新增配置类型提供分区入口',()=>{
  for(const key of ['batchMergeRule','coaTemplate','labelTemplate','shipmentShelfLife'])assert.equal(configSectionFor(key),'rules',key);
  assert.equal(configSectionFor('qualityReleaseDuty'),'access');
  assert.ok(configSections.access.types.includes('qualityReleaseDuty'));
});
