import {withBlindCount} from './helpers/blind-count-fixture.mjs';
import {productionRouteAction} from '../src/domain/production-route.mjs';
import {withProductionRouteEvidence,publishFixtureRoute} from './helpers/production-route-fixture.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {seed,create,save,command,users} from '../src/erp-store.mjs';
import {issueMaterials,consumeMaterials} from '../src/domain/production.mjs';
import {inventoryStatus} from '../src/domain/inventory.mjs';
import {countScopeCandidates,countScopeVisibleCandidates,captureCountScope,requireCountScope,normalizeCountSelection,countSelectionDraft,requireCountExecution} from '../src/domain/count-scope.mjs';
const modules=JSON.parse(fs.readFileSync(new URL('../src/modules.json',import.meta.url)));
export function countFixture(){
 const s=seed(modules),base={org:s.organization,date:'2026-09-25',maker:'u1',fields:{},lines:[]};
 s.docs['SIM-W1']={...base,id:'SIM-W1',code:'PLAN',fields:{产品:'生物多糖A',领用部门:'演练复配车间'}};s.workOrders['SIM-W1']={route:'复配加工',recipe:{source:'SIM-RECIPE',lines:[{item:'葡萄糖',unit:'kg'}]},issued:0,used:0,returned:0,material:0,output:0,materialLots:[]};
 const issue={...base,id:'SIM-ISS',fields:{工单:'SIM-W1'},lines:[{id:'L1',item:'葡萄糖',batch:'RM20260901',qty:100,unit:'kg'}]};s.docs[issue.id]=issue;issueMaterials(s,issue);issue.issueReceipt={status:'已签收'};
 const actual={...base,id:'SIM-EXEC',code:'EXEC',fields:{工单:'SIM-W1',产品:'生物多糖A',生产路线:'复配加工',实投数量:80,称量数量:80,工序产出量:60},lines:[{id:'L1',item:'葡萄糖',batch:'RM20260901',qty:80,output:60,phase:'混合'}]};s.docs[actual.id]=actual;consumeMaterials(s,actual);
 s.batches.push({id:'SIM-OUTSIDE',org:s.organization,freeze:0,qty:40,cost:40000,unit:'kg',item:'葡萄糖',location:'演练外仓',quality:'待检',owner:'演练代管客户'});
 return s;
}
test('GAP06 enumerates disjoint remaining warehouse/line/WIP/outside positions without changing stock or permissions',()=>{
 const s=countFixture(),before=structuredClone(s),rows=countScopeCandidates(s,s.organization,'2026-09-30');assert.deepEqual(s,before);
 const source=rows.find(r=>r.id==='stock:RM20260901'),line=rows.find(r=>r.type==='线边'),wip=rows.find(r=>r.type==='在制'),outside=rows.find(r=>r.id==='stock:SIM-OUTSIDE');
 assert.deepEqual([source.qty,line.qty,wip.qty],[400,20,80]);assert.equal(source.qty+line.qty+wip.qty,500);assert.equal(line.available,0);assert.equal(wip.available,0);assert.equal(outside.type,'在外');assert.equal(outside.owner,'演练代管客户');assert.ok(outside.restricted.includes('待检'));assert.equal(outside.available,0);assert.equal(new Set(rows.map(r=>r.id)).size,rows.length);
});
test('GAP06 same-cutoff snapshot freezes identities and source metadata, not new inventory',()=>{
 const s=countFixture(),d=structuredClone(s.docs['COUNT-202609-0001']),line=countScopeCandidates(s,s.organization,d.date).find(r=>r.type==='线边');d.lines=[{id:'L1',batch:'RM20260901',actual:400}];d.countSelection=[line.id,'wip:SIM-W1'];d.countSelectionVersions=countSelectionDraft(s,d,d.countSelection).versions;
 const before=structuredClone(s),scope=captureCountScope(s,d);assert.deepEqual(s,before);assert.deepEqual(scope.rows.map(r=>r.qty),[400,20,80]);assert.equal(scope.cutoff.stateRevision,s.revision);assert.equal(scope.cutoff.moveIndex,s.moves.length);assert.equal(requireCountScope(d),scope);
 d.countScope.rows[1].qty++;assert.throws(()=>requireCountScope(d),/快照已变化/);
});
test('GAP06 foreign organization, duplicates, forged position types and historical cutoff refuse',()=>{
 const s=countFixture(),d=structuredClone(s.docs['COUNT-202609-0001']);d.lines=[{id:'L1',batch:'RM20260901'}];
 assert.throws(()=>normalizeCountSelection(['wip:SIM-W1','wip:SIM-W1']),/重复/);
 assert.throws(()=>normalizeCountSelection([{id:'wip:SIM-W1',qty:1000}]),/标识/);
 for(const id of ['wip:MISSING','line:SIM-W1:RM20260901','stock:SIM-W1']){d.countSelection=[id];assert.throws(()=>captureCountScope(s,d),/来源不存在/);}
 s.docs['SIM-W1'].org='演练另一个法人';d.countSelection=['wip:SIM-W1'];assert.throws(()=>captureCountScope(s,d),/本组织/);s.docs['SIM-W1'].org=s.organization;
 d.countSelection=['wip:SIM-W1'];d.date='2026-09-24';assert.throws(()=>captureCountScope(s,d),/晚于盘点业务日期/);
 d.date='2026-09-25';d.countSelection=[];d.lines.push({id:'L2',batch:'RM20260901'});assert.throws(()=>captureCountScope(s,d),/重复计量/);
});
test('GAP06 read-only candidates preserve restriction and source after later movement; approval snapshot cannot be replaced',()=>{
 const s=countFixture(),d=structuredClone(s.docs['COUNT-202609-0001']);d.lines=[{id:'L1',batch:'SIM-OUTSIDE'}];captureCountScope(s,d);d.snapshot={countScope:structuredClone(d.countScope)};
 const frozen=structuredClone(d.countScope);s.batches.find(b=>b.id==='SIM-OUTSIDE').qty=30;assert.deepEqual(requireCountScope(d),frozen);assert.equal(inventoryStatus(s,s.batches.find(b=>b.id==='SIM-OUTSIDE')).available,0);
 d.countScope.rows[0].qty=30;const {fingerprint,...scope}=d.countScope;d.countScope.fingerprint=JSON.stringify(scope);assert.throws(()=>requireCountScope(d),/审批快照/);
});

test('GAP06 stale source selection and non-inventory completion cannot masquerade as an ordinary stock count',()=>{
 const s=countFixture(),d=structuredClone(s.docs['COUNT-202609-0001']);d.lines=[];d.countSelection=['wip:SIM-W1'];d.countSelectionVersions=countSelectionDraft(s,d,d.countSelection).versions;captureCountScope(s,d);assert.throws(()=>requireCountExecution(d),/生产实盘及独立复核/);
 s.workOrders['SIM-W1'].materialLots[0].used=79;assert.throws(()=>captureCountScope(s,d),/来源版本已变化/);
});

test('GAP06 physical WIP excludes actual completed FIN loss for ordinary non-opening production',()=>{
 let s=seed(modules);const org=s.organization,order='SIM-W1';s.docs[order]={id:order,code:'PLAN',org,date:'2026-09-25',maker:'u1',owner:users[0].name,status:'已完成',fields:{产品:'生物多糖A',生产路线:'复配加工',设备:'',领用部门:'演练复配车间'},lines:[],events:[]};s.workOrders[order]={route:'复配加工',recipe:{source:'SIM-RECIPE',lines:[{item:'葡萄糖',unit:'kg'}]},issued:0,used:0,returned:0,material:0,output:0,materialLots:[]};
 const issue={id:'SIM-ISS',org,date:'2026-09-25',maker:'u1',fields:{工单:order},lines:[{id:'L1',item:'葡萄糖',batch:'RM20260901',qty:100,unit:'kg'}]};s.docs[issue.id]=issue;issueMaterials(s,issue);issue.issueReceipt={status:'已签收'};
 const report=create(s,modules,'EXEC',users[0]);s=save(report.s,modules,report.id,{fields:{工单:order,产品:'生物多糖A',生产路线:'复配加工',设备:'',实投数量:80,称量数量:80,工序产出量:60,实际用罐开始时间:'2026-09-25T08:00',实际用罐结束时间:'2026-09-25T08:05',秤号:'SC-01',称量时间:'2026-09-25T08:00',批记录证据:'TEST真实报工作为在制盘点前置'},lines:[{id:'L1',item:'葡萄糖',batch:'RM20260901',qty:80,planned:80,output:60,phase:'混合',operator:'TEST操作员'}]},users[0]);s=withProductionRouteEvidence(s,modules,report.id);
 for(const [action,user,extra] of [['submit',users[0]],['approve',users[1]],['submitWeighing',users[2]],['reviewWeighing',users[1],{reviewedAt:'2026-09-25T08:05'}],['submitProcess',users[2]],['reviewProcess',users[1],{reviewedAt:'2026-09-25T08:10'}],['execute',users[2]]])s=command(s,modules,report.id,action,user,{requestId:'COUNT-REAL-'+action,reason:'TEST独立核对实际报工',...extra});
 const made=create(s,modules,'FIN',users[0]);s=save(made.s,modules,made.id,{fields:{工单:'SIM-W1',来源批:report.id,仓库:'成品库 C-02',来源数量:80,留样数量:0,损耗数量:20},lines:[{id:'L1',item:'生物多糖A',outputClass:'主产品',batch:'SIM-FG',qty:60,unit:'kg',location:'成品库 C-02'}]},users[0]);
 s=command(s,modules,made.id,'submit',users[0]);while(s.docs[made.id].status==='待审核'){const p=s.docs[made.id].approvalPlan;s=command(s,modules,made.id,'approve',users.find(u=>u.id===p.steps[p.index]));}s=command(s,modules,made.id,'execute',users[2]);
 const rows=countScopeCandidates(s,s.organization,'2026-09-30');assert.equal(rows.find(r=>r.id==='wip:SIM-W1')?.qty||0,0,'实投80已经60入库和20已确认损耗，物理在制必须为0');assert.equal(s.batches.find(b=>b.id==='SIM-FG').qty,60);
});

// Only the two production COUNT command scenarios declare and supplement their original SIM source.
function productionCountFixture(){
 let s=countFixture();const plan=s.docs['SIM-W1'];Object.assign(plan,{status:'已完成',approval:'已批准',execution:'已执行',version:1});plan.fields.生产路线='复配加工';
 Object.assign(s.docs['SIM-ISS'],{code:'ISS',status:'已完成',approval:'已批准',execution:'已执行'});Object.assign(s.docs['SIM-EXEC'],{status:'已完成',approval:'已批准',execution:'已执行'});
 const published=publishFixtureRoute(s,plan,{scope:{contract:plan.id},template:'复配加工',date:'2026-09-25'});
 return productionRouteAction(published.s,'confirmLegacySupplement',{order:plan.id,config:published.id,date:'2026-09-25',reason:'SIM原已批准复配工单共同路线，独立核对供本次生产盘点',requestId:'G06-COUNT-ROUTE'},users[1]);
}
const measuredProductionEntry=()=>({object:'wip:SIM-W1',actual:80,components:[{id:'SIM-G06-WIP',process:'混合',materialLot:'',actual:80,materialCompletion:1,processingCompletion:0.5,materialBasis:'SIM现场确认80kg均已投料；原报工60kg仅为阶段产出，尚无FIN入库',processingBasis:'SIM现场逐组分记录本次加工完成度50%，非账面推算',attachments:[{id:'SIM-G06-OBSERVATION',name:'SIM生产实盘记录.txt',size:4,data:'data:text/plain;base64,VEVTVA=='}]}]});
test('GAP06 commands save a draft without side effects, submit one scope, reject altered approvals and non-stock execution',()=>{
 let s=productionCountFixture(),made=create(s,modules,'COUNT',users[0]);s=made.s;const d=s.docs[made.id],ids=['stock:RM20260901','wip:SIM-W1'],count=countSelectionDraft(s,d,ids),before={batches:structuredClone(s.batches),vouchers:structuredClone(s.vouchers)};
 s=save(s,modules,d.id,{fields:{盘点范围:'演练统一盘点',盘点方式:'快照',差异原因:'演练统一范围'},lines:[{id:'L1',batch:'RM20260901',location:'原料库 A-01',book:0,actual:'',reason:''}],count},users[0]);
 assert.deepEqual(s.batches,before.batches);assert.deepEqual(s.vouchers,before.vouchers);assert.equal(s.docs[d.id].countScope,null);
 s=withBlindCount(s,modules,d.id,[{object:'stock:RM20260901',actual:400},measuredProductionEntry()],'演练统一范围');
 s=command(s,modules,d.id,'submit',users[0]);assert.deepEqual(s.docs[d.id].countScope.rows.map(r=>r.qty),[400,80]);
 const forged=structuredClone(s);forged.docs[d.id].countScope.rows[1].qty=70;assert.throws(()=>command(forged,modules,d.id,'approve',users[1]),/快照已变化/);
 s=command(s,modules,d.id,'approve',users[1]);const missing=structuredClone(s);delete missing.docs[d.id].countScope;assert.throws(()=>command(missing,modules,d.id,'execute',users[2]),/快照缺失/);
 const approved=structuredClone(s);assert.throws(()=>command(s,modules,d.id,'execute',users[2]),/生产实盘及独立复核/);assert.deepEqual(s,approved);
 assert.throws(()=>save(s,modules,d.id,{count:{selection:[],versions:{}}},users[2]),/范围已送审/);
});
test('GAP06 a warehouse-limited actor cannot submit unseen production scope',()=>{
 let s=productionCountFixture(),made=create(s,modules,'COUNT',users[0]);s=made.s;const d=s.docs[made.id],count=countSelectionDraft(s,d,['wip:SIM-W1']);s=save(s,modules,d.id,{lines:[],count},users[0]);
 s=withBlindCount(s,modules,d.id,[measuredProductionEntry()]);
 assert.throws(()=>command(s,modules,d.id,'submit',{...users[0],warehouses:['原料库']}),/授权组织或仓库/);
});

test('GAP06 read candidates hide unauthorized production and warehouse positions',()=>{
 const s=countFixture(),actor={...users[0],warehouses:['原料库']};const rows=countScopeVisibleCandidates(s,s.organization,'2026-09-30',actor);assert.ok(rows.some(r=>r.id==='stock:RM20260901'));assert.ok(rows.every(r=>r.type!=='线边'&&r.type!=='在制'&&r.id!=='stock:SIM-OUTSIDE'));assert.equal(countScopeVisibleCandidates(s,'其他法人','2026-09-30',actor).length,0);
});
