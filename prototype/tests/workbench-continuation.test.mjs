import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {users} from '../src/erp-store.mjs';
import {demoSeed} from '../src/demo-state.mjs';
import {unifiedWorkbenchTasks,workbenchQueues,workbenchSourceCount,workbenchEmptyMessage,openWorkbenchTask} from '../src/workbench.mjs';
const modules=JSON.parse(fs.readFileSync(new URL('../src/modules.json',import.meta.url)));

test('one task area includes business documents and special records without repeated object rows',()=>{
  const state=demoSeed(modules),tasks=unifiedWorkbenchTasks(state,users[0],'all',{period:'2026-09'});
  assert.ok(tasks.some(t=>t.code==='PR'));
  assert.ok(tasks.some(t=>t.code==='INVMATCH'&&t.source));
  assert.equal(new Set(tasks.map(t=>t.code+':'+t.id)).size,tasks.length);
});

test('workbench route carries exact source into every specialized workspace',()=>{
  const navigations=[];
  for(const code of ['INVMATCH','FUNDS','COSTRUN','VOUCH','CLOSE']){
    openWorkbenchTask({code,view:code==='VOUCH'?'Q':'L',source:'OBJECT-123'},(...args)=>navigations.push(args));
  }
  assert.deepEqual(navigations.map(([,view])=>view),Array.from({length:5},(_,i)=>(i===3?'Q':'L')+'?source=OBJECT-123'));
  openWorkbenchTask({code:'RCV',view:'D',source:'RCV-42'},(...args)=>navigations.push(args));
  assert.deepEqual(navigations.at(-1),['RCV','D','RCV-42']);
  openWorkbenchTask({code:'PLAN',view:'E',source:'PLAN-202609-0001'},(...args)=>navigations.push(args));
  assert.deepEqual(navigations.at(-1),['PLAN','E','PLAN-202609-0001']);
  openWorkbenchTask({code:'PLAN',targetCode:'EQ',targetView:'A',targetId:'EQ-202609-0002'},(...args)=>navigations.push(args));
  assert.deepEqual(navigations.at(-1),['EQ','A','EQ-202609-0002']);
});

test('purchase invoice variance task deep-links to its exception row instead of reopening matching',()=>{
  const state=demoSeed(modules),invoice=state.invoices.find(row=>row.source&&state.docs[row.source]);
  invoice.status='差异待处理';
  state.purchaseMatchExceptions=[{id:'APX-TEST',invoice:invoice.id,source:invoice.source,status:'待差异处理',supplier:invoice.supplier,differences:[{netDifference:100,taxDifference:0}]}];
  const tasks=unifiedWorkbenchTasks(state,users[0],'finance',{period:'2026-09'});
  const exception=tasks.find(row=>row.id==='APX-TEST');
  assert.equal(exception?.category,'采购发票价税差异待处理');assert.equal(exception?.action,'查看待处理差异');
  assert.equal(tasks.some(row=>row.category==='采购发票待匹配'&&row.id===invoice.id),false);
  const navigation=[],previousStorage=globalThis.sessionStorage,stored=new Map();
  globalThis.sessionStorage={setItem:(key,value)=>stored.set(key,String(value)),getItem:key=>stored.get(key)??null};
  try{
    openWorkbenchTask(exception,(...args)=>navigation.push(args));
    assert.deepEqual(navigation[0].slice(0,2),['INVMATCH','L?source=APX-TEST']);
    assert.equal(globalThis.sessionStorage.getItem('cb-erp-view-v13:INVMATCH:tab'),'"exceptions"');
  }finally{
    if(previousStorage===undefined)delete globalThis.sessionStorage;else globalThis.sessionStorage=previousStorage;
  }
});

test('workbench tasks respect read permission and show actions the current role can take',()=>{
  const state=demoSeed(modules);
  const denied={...users[3],operations:[]};
  assert.deepEqual(unifiedWorkbenchTasks(state,denied,'all',{period:'2026-09'}),[]);
  assert.equal(workbenchSourceCount(state,denied,'all'),0);
  const bookkeeper=unifiedWorkbenchTasks(state,users[3],'warehouse',{period:'2026-09'});
  assert.equal(bookkeeper.find(row=>row.code==='RCV')?.action,'查看收货单');
  assert.equal(bookkeeper.find(row=>row.code==='ISS')?.action,'查看领料单');
  const reviewer=unifiedWorkbenchTasks(state,users[1],'warehouse',{period:'2026-09'});
  const receipt=reviewer.find(row=>row.code==='RCV'&&row.status==='待审核');
  assert.equal(receipt?.action,'审核收货单');
  assert.equal(receipt?.view,'A');
  const executor=unifiedWorkbenchTasks(state,users[2],'warehouse',{period:'2026-09'});
  assert.equal(executor.find(row=>row.code==='RCV'&&row.status==='待审核')?.action,'查看收货单');
  assert.equal(unifiedWorkbenchTasks(state,users[3],'finance',{period:'2026-09'}).find(row=>row.code==='INVMATCH'&&row.category==='采购发票待匹配')?.action,'查看发票匹配');
  assert.equal(unifiedWorkbenchTasks(state,users[2],'finance',{period:'2026-09'}).find(row=>row.code==='INVMATCH'&&row.category==='采购发票待匹配')?.action,'匹配实收来源');
});

test('workbench distinguishes missing objects, handled objects and unmatched filters',()=>{
  assert.equal(workbenchEmptyMessage({baseCount:0,population:0}),'当前授权范围尚无业务对象');
  assert.equal(workbenchEmptyMessage({baseCount:0,population:3}),'当前范围有业务对象，暂无待办理事项');
  assert.equal(workbenchEmptyMessage({baseCount:5,population:3,search:'不存在'}),'没有匹配的任务，可清除关键词');
  assert.equal(workbenchEmptyMessage({baseCount:5,population:3,warehouse:'待检区'}),'所选库位暂无待处理任务');
  const state=demoSeed(modules);
  const finance=workbenchQueues(state,users[0],'finance',{period:'2026-09',search:'凭证处理'});
  assert.ok(finance.find(queue=>queue.key==='vouchers').rows.length>0);
  assert.ok(finance.filter(queue=>queue.key!=='vouchers').every(queue=>queue.rows.length===0));
});

test('finance tasks surface unresolved payment first, follow daily dependency order, and leave month close last',()=>{
  const tasks=unifiedWorkbenchTasks(demoSeed(modules),users[0],'finance',{period:'2026-09'});
  const first=category=>tasks.findIndex(row=>row.category===category);
  assert.equal(tasks[0].category,'付款结果待查证');
  assert.equal(tasks[0].taskStage,'异常查证');
  assert.ok(first('实收未票')<first('采购发票待匹配'));
  assert.ok(first('采购发票待匹配')<first('成本对象'));
  assert.ok(first('成本对象')<first('凭证处理'));
  assert.ok(first('凭证处理')<first('月结待处理'));
  assert.ok(tasks.slice(first('月结待处理')).every(row=>row.taskStage==='月结检查'));
  assert.equal(tasks.find(row=>row.code==='CLOSE')?.taskStage,'月结检查');
});

test('production workbench uses concrete module names and does not repeat equipment work through its plan',()=>{
  const state=demoSeed(modules);
  const plan=state.docs['PLAN-202609-0001'],equipment=state.docs['EQ-202609-0001'];
  plan.status='已批准';equipment.status='待审核';equipment.source=plan.id;
  equipment.sourceSnapshot={useRevision:state.equipment.find(row=>row.id===plan.fields.设备).useRevision};
  const reviewer=unifiedWorkbenchTasks(state,users[1],'production',{period:'2026-09'});
  assert.equal(reviewer.filter(row=>row.id===equipment.id).length,1);
  assert.equal(reviewer.filter(row=>row.id===plan.id).length,0);
  const maker=unifiedWorkbenchTasks(state,users[0],'production',{period:'2026-09'});
  const seed=maker.find(row=>row.code==='SEED');
  assert.equal(seed.category,'菌种管理');
  assert.equal(seed.action,'继续编辑菌种管理');
  assert.match(seed.detail,/菌株：生物多糖A生产菌株/);
  assert.ok(!maker.some(row=>row.category==='业务单据'));
});

test('approval task reflects the actual approval route',()=>{
  const state=demoSeed(modules),receipt=state.docs[state.demoScenarios.pendingReceipt];
  receipt.approvalPlan={steps:['u4'],index:0,approvals:[]};
  const wrongReviewer=unifiedWorkbenchTasks(state,users[1],'warehouse',{period:'2026-09'}).find(row=>row.id===receipt.id);
  assert.equal(wrongReviewer.action,'查看收货单');
  assert.equal(wrongReviewer.view,'D');
  const assignedBookkeeper=unifiedWorkbenchTasks(state,users[3],'warehouse',{period:'2026-09'}).find(row=>row.id===receipt.id);
  assert.equal(assignedBookkeeper.action,'审核收货单');
  assert.equal(assignedBookkeeper.view,'A');
});

test('quality workbench routes an independently assigned MRB closure to its detail evidence',()=>{
  const state=demoSeed(modules),mrb=state.docs['MRB-202609-0001'];
  mrb.status='待关闭复核';mrb.dispositionExecution={method:'报废',qty:10,batch:mrb.fields.批次,executedBy:'u3',executedOn:mrb.date};
  const task=unifiedWorkbenchTasks(state,users[1],'quality',{period:'2026-09'}).find(row=>row.id===mrb.id);
  assert.equal(task.action,'复核质量处置关闭');assert.equal(task.view,'D');
  assert.equal(unifiedWorkbenchTasks(state,users[2],'quality',{period:'2026-09'}).some(row=>row.id===mrb.id),false);
});

test('warehouse filter follows actual batch location in both warehouse and all profiles',()=>{
  const state=demoSeed(modules),shipment=state.docs['SHIP-202609-0002'],receipt=state.demoScenarios.pendingReceipt;
  shipment.status='已批准';
  const warehouse=unifiedWorkbenchTasks(state,users[2],'warehouse',{period:'2026-09',warehouse:'成品库 C-02'});
  const all=unifiedWorkbenchTasks(state,users[1],'all',{period:'2026-09',warehouse:'成品库 C-02'});
  assert.ok(warehouse.some(row=>row.id===shipment.id));
  assert.ok(!warehouse.some(row=>row.id===receipt));
  assert.ok(!all.some(row=>row.id===receipt));
  for(const location of ['原料库 A-01','待检区 A-02']){
    assert.ok(unifiedWorkbenchTasks(state,users[2],'warehouse',{period:'2026-09',warehouse:location}).some(row=>row.id==='MOV-202609-0001'));
  }
  state.docs[receipt].lines[0].location='成品库 C-02';
  assert.ok(unifiedWorkbenchTasks(state,users[1],'warehouse',{period:'2026-09',warehouse:'成品库 C-02'}).some(row=>row.id===receipt));
  assert.ok(!unifiedWorkbenchTasks(state,users[1],'warehouse',{period:'2026-09',warehouse:'待检区 A-02'}).some(row=>row.id===receipt));
});

test('returns are visible under RET-only authorization without exposing shipments',()=>{
  const state=demoSeed(modules),reader={...users[0],modules:['RET'],operations:['read']};
  const rows=unifiedWorkbenchTasks(state,reader,'warehouse',{period:'2026-09'});
  assert.ok(rows.some(row=>row.code==='RET'));
  assert.ok(!rows.some(row=>row.code==='SHIP'));
});

test('period-bound fallback tasks stay in their accounting period and no-read state is explicit',()=>{
  const state=demoSeed(modules),closing=state.docs['CLOSE-202609-0001'];
  closing.date='2026-10-01';closing.fields.期间='2026-10';
  const voucher=state.docs['VOUCH-202609-0001'];voucher.date='2026-10-01';voucher.fields.期间='2026-10';
  assert.ok(!unifiedWorkbenchTasks(state,users[0],'finance',{period:'2026-09'}).some(row=>row.id===closing.id));
  assert.ok(unifiedWorkbenchTasks(state,users[0],'finance',{period:'2026-10'}).some(row=>row.id===closing.id));
  assert.ok(!unifiedWorkbenchTasks(state,users[0],'finance',{period:'2026-09'}).some(row=>row.id===voucher.id));
  assert.ok(unifiedWorkbenchTasks(state,users[0],'finance',{period:'2026-10'}).some(row=>row.id===voucher.id));
  assert.equal(workbenchEmptyMessage({baseCount:0,population:null}),'当前账号没有任务查询权限');
});
