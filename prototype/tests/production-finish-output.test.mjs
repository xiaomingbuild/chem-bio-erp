import {completeDemoReport} from './helpers/production-fixtures.mjs';
import {withProductionRouteEvidence} from './helpers/production-route-fixture.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {command,create,invariants,save,seed,users} from '../src/erp-store.mjs';

const modules=JSON.parse(fs.readFileSync(new URL('../src/modules.json',import.meta.url)));
const [maker,reviewer,executor]=users;
const cmd=(state,id,type,user=executor,values={})=>command(state,modules,id,type,user,values);
function approve(state,id){state=withProductionRouteEvidence(state,modules,id);
  let next=cmd(state,id,'submit',maker);
  while(next.docs[id].status==='待审核'){
    const route=next.docs[id].approvalPlan;
    next=cmd(next,id,'approve',users.find(user=>user.id===route.steps[route.index]));
  }
  return next;
}
function finishDraft(lines,{sourceQty=60,loss=0}={}){
  const actual=completeDemoReport(seed(modules),modules);let state=actual.s;const order=actual.plan,execution=actual.report;
  const created=create(state,modules,'FIN',maker);state=created.s;
  state=save(state,modules,created.id,{fields:{工单:order,来源批:execution,仓库:'成品库 C-02',来源数量:sourceQty,留样数量:0,损耗数量:loss},lines},maker);
  return {state,id:created.id,order,execution};
}

test('split finished output converts every line to base quantity and preserves batch genealogy',()=>{
  let prepared=finishDraft([
    {id:'L1',item:'生物多糖A',batch:'FG-SPLIT-KG',qty:40,unit:'kg',location:'成品库 C-02'},
    {id:'L2',item:'生物多糖A',batch:'FG-SPLIT-T',qty:0.02,unit:'t',location:'成品库 C-02'}
  ]),state=approve(prepared.state,prepared.id);
  state=cmd(state,prepared.id,'execute',executor);
  assert.equal(state.batches.find(batch=>batch.id==='FG-SPLIT-KG').qty,40);
  assert.equal(state.batches.find(batch=>batch.id==='FG-SPLIT-T').qty,20);
  assert.deepEqual(state.genealogy.filter(row=>row.source===prepared.id).map(row=>[row.from,row.to,row.qty]),[
    [prepared.execution,'FG-SPLIT-KG',40],
    [prepared.execution,'FG-SPLIT-T',20]
  ]);
  assert.equal(Object.values(state.docs).filter(document=>document.code==='QC'&&document.source===prepared.id).length,2);
  invariants(state);
});

test('finished output requires an explicit role for another product and base-unit conservation',()=>{
  let wrong=finishDraft([
    {id:'L1',item:'生物多糖A',batch:'FG-CORRECT',qty:40,unit:'kg',location:'成品库 C-02'},
    {id:'L2',item:'生物多糖B',batch:'FG-WRONG',qty:20,unit:'kg',location:'成品库 C-02'}
  ]);
  wrong.state=approve(wrong.state,wrong.id);
  assert.throws(()=>cmd(wrong.state,wrong.id,'execute',executor),/主产品须与已下达工单一致/);

  let duplicated=finishDraft([
    {id:'L1',item:'生物多糖A',batch:'FG-BASE-1',qty:40,unit:'kg',location:'成品库 C-02'},
    {id:'L2',item:'生物多糖A',batch:'FG-BASE-2',qty:0.04,unit:'t',location:'成品库 C-02'}
  ]);
  assert.throws(()=>approve(duplicated.state,duplicated.id),/来源分配合计与单头来源数量不一致/);
  assert.equal(duplicated.state.batches.some(batch=>batch.id.startsWith('FG-BASE-')),false);
});

test('multiple completed reports allocate source and output quantities to each finished batch',()=>{
  const actual=completeDemoReport(seed(modules),modules,{reportQty:40,reportOutput:30});let state=actual.s;const order=actual.plan,first=actual.report;
  const clean=create(state,modules,'EQ',maker);state=clean.s;delete state.docs[clean.id].cleaningContractVersion;state=save(state,modules,clean.id,{fields:{设备:state.docs[first].fields.设备,工单:order,开始时间:'2026-10-01T20:10',结束时间:'2026-10-01T21:00',清洗方案:'TEST-CIP清洗规程'},lines:[{...state.docs['EQ-202609-0001'].lines[0]}]},maker);state=approve(state,clean.id);state=save(state,modules,clean.id,{fields:{实际清洗开始时间:'2026-10-01T20:10',实际清洗完成时间:'2026-10-01T21:00',清洗证据:'TEST两次报工之间实际清洗',复核依据:'TEST独立验收'},lines:[{...state.docs[clean.id].lines[0],pass:true,result:'验收合格',operator:'TEST执行员'}]},executor);state=cmd(state,clean.id,'execute',executor);state=cmd(state,clean.id,'verifyEquipment',reviewer,{reason:'TEST清洗结果独立复核',reviewedAt:'2026-10-01T21:05'});
  const next=create(state,modules,'EXEC',maker),second=next.id;state=save(next.s,modules,second,{fields:{...state.docs[first].fields,业务日期:'2026-09-26',称量时间:'2026-10-02T06:50',实际用罐开始时间:'2026-10-02T07:00',实际用罐结束时间:'2026-10-02T07:30'},lines:structuredClone(state.docs[first].lines)},maker);state=approve(state,second);
  for(const [action,user,extra] of [['submitWeighing',executor],['reviewWeighing',reviewer,{reviewedAt:'2026-10-02T06:55'}],['submitProcess',executor],['reviewProcess',reviewer,{reviewedAt:'2026-10-02T07:35'}]])state=cmd(state,second,action,user,{requestId:'MERGE-'+action,reason:'TEST第二次真实报工独立复核',...extra});state=cmd(state,second,'execute',executor);
  const created=create(state,modules,'FIN',maker);state=created.s;
  state=save(state,modules,created.id,{fields:{业务日期:'2026-09-26',工单:order,来源批:first,仓库:'成品库 C-02',来源数量:80,留样数量:0,损耗数量:20},lines:[
    {id:'L1',item:'生物多糖A',outputClass:'主产品',batch:'FG-MERGED-A',qty:40,unit:'kg',location:'成品库 C-02',sources:[
      {id:'A1',source:first,sourceQty:40,outputQty:30,sampleQty:0,lossQty:10},
      {id:'A2',source:second,sourceQty:10,outputQty:10,sampleQty:0,lossQty:0}
    ]},
    {id:'L2',item:'生物多糖A',outputClass:'主产品',batch:'FG-MERGED-B',qty:20,unit:'kg',location:'成品库 C-02',sources:[
      {id:'B1',source:second,sourceQty:30,outputQty:20,sampleQty:0,lossQty:10}
    ]}
  ]},maker);
  state=cmd(approve(state,created.id),created.id,'execute',executor);
  assert.deepEqual(state.genealogy.filter(row=>row.source===created.id).map(row=>[row.from,row.to,row.qty,row.sourceQty,row.lossQty]),[
    [first,'FG-MERGED-A',30,40,10],
    [second,'FG-MERGED-A',10,10,0],
    [second,'FG-MERGED-B',20,30,10]
  ]);
  assert.deepEqual(state.docs[created.id].finishSourceAllocations.map(row=>[row.source,row.outputBatch,row.sourceQty,row.outputQty,row.lossQty]),[
    [first,'FG-MERGED-A',40,30,10],
    [second,'FG-MERGED-A',10,10,0],
    [second,'FG-MERGED-B',30,20,10]
  ]);
  const extra=create(state,modules,'FIN',maker);state=extra.s;
  state=save(state,modules,extra.id,{fields:{工单:order,来源批:first,仓库:'成品库 C-02',来源数量:1,留样数量:0,损耗数量:0},lines:[{id:'L1',item:'生物多糖A',outputClass:'主产品',batch:'FG-MERGED-OVER',qty:1,unit:'kg',location:'成品库 C-02',sources:[{id:'O1',source:first,sourceQty:1,outputQty:1,sampleQty:0,lossQty:0}]}]},maker);
  state=approve(state,extra.id);
  assert.throws(()=>cmd(state,extra.id,'execute',executor),/累计完工超过报工来源数量/);
  assert.equal(state.batches.some(batch=>batch.id==='FG-MERGED-OVER'),false);
  invariants(state);
});

test('multi-source allocation rejects an unbalanced output batch before approval',()=>{
  const prepared=finishDraft([
    {id:'L1',item:'生物多糖A',outputClass:'主产品',batch:'FG-ALLOC-MISMATCH',qty:60,unit:'kg',location:'成品库 C-02',sources:[{id:'A1',source:'EXEC-202609-0001',sourceQty:60,outputQty:59,sampleQty:0,lossQty:1}]}
  ],{sourceQty:60,loss:0});
  assert.throws(()=>approve(prepared.state,prepared.id),/来源分配产出量与基本数量不一致/);
  assert.equal(prepared.state.batches.some(batch=>batch.id==='FG-ALLOC-MISMATCH'),false);
});
