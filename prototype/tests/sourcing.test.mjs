import {withCommercialConfigurationPreview} from './helpers/commercial-configuration-fixture.mjs';
import {prepareExistingMaterialCompliance,selectFixtureCompliance} from './helpers/compliance-fixture.mjs';
import {sourcingComparison,hydrateSourcing} from '../src/domain/sourcing.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {seed,users,save,command,remaining} from '../src/erp-store.mjs';
import {publishPartnerIdentity} from '../src/domain/partner-identity.mjs';
const modules=JSON.parse(fs.readFileSync(new URL('../src/modules.json',import.meta.url))),[maker,reviewer,executor]=users;
const pr='PR-202609-0001',src='SRC-202609-0001';
const act=(s,id,type,user,values={})=>{
  if(id===src&&type==='approve'&&!s.docs[id].sourcingReview)s=command(s,modules,id,'reviewSourcing',reviewer,{lines:s.docs[id].lines.map(line=>({line:line.id,decision:'适配',evidence:'测试样品报告与规格对照记录'}))});
  return command(s,modules,id,type,user,values);
};
function ready(){const prerequisites=prepareExistingMaterialCompliance(seed(modules),{item:'葡萄糖',activity:'采购',date:'2026-09-25',use:'食品配料',market:'国内'});let s=selectFixtureCompliance(prerequisites.s,pr,{documents:[prerequisites.id],use:'食品配料',market:'国内'});s=act(s,pr,'submit',maker);s=act(s,pr,'approve',reviewer);return save(s,modules,src,{fields:{请购来源:pr}},maker);}
test('Sourcing cannot submit an unapproved, missing or exhausted request or an unquoted recommendation',()=>{
  const s=ready();
  for(const source of ['', 'PR-NOT-EXIST'])assert.throws(()=>act(save(s,modules,src,{fields:{请购来源:source}},maker),src,'submit',maker),/已批准的采购申请/);
  let draft=structuredClone(s);draft.docs[pr].status='草稿';assert.throws(()=>act(draft,src,'submit',maker),/已批准的采购申请/);
  assert.throws(()=>act(save(s,modules,src,{fields:{推荐供方:'江南生物材料有限公司'}},maker),src,'submit',maker),/报价记录/);
  const exhausted=act(s,pr,'execute',executor,{quantities:{L1:100}});assert.throws(()=>act(exhausted,src,'submit',maker),/可转余额/);
});
test('Sourcing rechecks source balance at approval and execution and keeps approved quotes immutable',()=>{
  let s=act(ready(),src,'submit',maker);
  assert.throws(()=>act(act(s,pr,'execute',executor,{quantities:{L1:100}}),src,'approve',reviewer),/可转余额/);
  s=act(s,src,'approve',reviewer);
  assert.throws(()=>act(act(s,pr,'execute',executor,{quantities:{L1:100}}),src,'execute',executor),/可转余额/);
  const tampered=structuredClone(s);tampered.docs[src].lines[0].price=99;assert.throws(()=>act(tampered,src,'execute',executor),/送审版本/);
  const partial=act(s,pr,'execute',executor,{quantities:{L1:17.25}}),done=act(partial,src,'execute',executor);
  assert.equal(done.docs[src].status,'已完成');assert.deepEqual(act(done,src,'execute',executor),done);
});

test('Sourcing rejects missing numbers and changed approval date, and accepts corrected resubmission',()=>{
  let initial=ready();
  initial=save(initial,modules,src,{lines:initial.docs[src].lines.map(line=>({...line,due:'2026-10-01'}))},maker);
  for(const field of ['price','tax'])for(const value of ['',null,'   ']){
    const lines=structuredClone(initial.docs[src].lines);lines[0][field]=value;
    assert.throws(()=>act(save(initial,modules,src,{lines},maker),src,'submit',maker),/报价/);
  }
  let s=act(initial,src,'submit',maker);
  const changed=structuredClone(s);changed.docs[src].date='2026-09-26';
  assert.throws(()=>act(changed,src,'approve',reviewer),/送审版本/);
  s=act(s,src,'reject',reviewer,{reason:'报价交期需供方补正'});
  const lines=structuredClone(s.docs[src].lines);lines[0].price=23.75;lines[0].due='2026-10-05';
  s=save(s,modules,src,{lines},maker);
  s=act(s,src,'submit',maker);s=act(s,src,'approve',reviewer);s=act(s,src,'execute',executor);
  assert.equal(s.docs[src].snapshot.lines[0].price,23.75);
  assert.equal(s.docs[src].status,'已完成');
});

test('Award reason is required before submission and cannot be changed after approval',()=>{
  const initial=ready();
  assert.throws(()=>act(save(initial,modules,src,{fields:{定标理由:'  '}},maker),src,'submit',maker),/定标理由/);
  let s=act(initial,src,'submit',maker);s=act(s,src,'approve',reviewer);
  assert.throws(()=>save(s,modules,src,{fields:{定标理由:'审批后另定供方理由'}},executor),/退回重审/);
  const changed=structuredClone(s);changed.docs[src].fields.定标理由='外部改写';
  assert.throws(()=>act(changed,src,'execute',executor),/送审版本/);
  const done=act(s,src,'execute',executor);
  assert.equal(done.docs[src].fields.定标理由,initial.docs[src].fields.定标理由);
});

test('Sourcing source navigation follows changed and cleared requests without reserving quantity',()=>{
  const initial=ready(),other='PR-202609-0099';
  assert.equal(initial.docs[src].source,pr);
  assert.deepEqual(remaining(initial,initial.docs[pr]).map(l=>l.remaining),[100]);
  const s=structuredClone(initial);s.docs[other]={...structuredClone(s.docs[pr]),id:other};
  const changed=save(s,modules,src,{fields:{请购来源:other}},maker);
  assert.equal(changed.docs[src].source,other);
  assert.deepEqual(changed.docs[src].sourceLines,[]);
  assert.equal(changed.docs[src].lines[0].sourceLine,'');
  assert.throws(()=>act(changed,src,'submit',maker),/请购明细行/);
  const cleared=save(changed,modules,src,{fields:{请购来源:''}},maker);
  assert.equal(cleared.docs[src].source,null);
  const rebound=save(changed,modules,src,{lines:changed.docs[src].lines.map(line=>({...line,sourceLine:'L1',sourceDocument:other}))},maker);
  const submitted=act(rebound,src,'submit',maker);
  const cancelled=structuredClone(submitted);cancelled.docs[other].status='已取消';
  assert.throws(()=>act(cancelled,src,'approve',reviewer),/已批准的采购申请/);
});

test('Duplicate-material request lines cannot borrow each others remaining balance',()=>{
  const initial=ready();
  initial.docs[pr].lines.push({...structuredClone(initial.docs[pr].lines[0]),id:'L2',qty:50,spec:'另一规格'});
  const used=act(initial,pr,'execute',executor,{quantities:{L1:100}});
  assert.throws(()=>act(used,src,'submit',maker),/请购明细行/);
  const lines=structuredClone(used.docs[src].lines);lines[0].sourceLine='L2';
  const corrected=save(used,modules,src,{lines},maker);
  assert.equal(act(corrected,src,'submit',maker).docs[src].status,'待审核');
  for(const sourceLine of ['', 'L9']){
    lines[0].sourceLine=sourceLine;
    assert.throws(()=>act(save(used,modules,src,{lines},maker),src,'submit',maker),/请购明细行/);
  }
  lines[0].sourceLine='L2';lines[0].item='错误物料';
  assert.throws(()=>act(save(used,modules,src,{lines},maker),src,'submit',maker),/物料必须与/);
});

test('Technical rejection blocks award and quote resubmission invalidates previous review',()=>{
  let s=act(ready(),src,'submit',maker);
  assert.throws(()=>command(s,modules,src,'approve',reviewer),/技术适配复核/);
  const values={lines:s.docs[src].lines.map(line=>({line:line.id,decision:'不适配',evidence:'样品不符合请购规格'}))};
  assert.throws(()=>command(s,modules,src,'reviewSourcing',maker,values),/独立审核/);
  assert.throws(()=>command(s,modules,src,'reviewSourcing',reviewer,{lines:[]}),/逐条/);
  assert.throws(()=>command(s,modules,src,'reviewSourcing',reviewer,{lines:[{...values.lines[0],evidence:' '}]}),/依据/);
  s=command(s,modules,src,'reviewSourcing',reviewer,values);
  s=command(s,modules,src,'reviewSourcing',reviewer,values);
  assert.equal(s.docs[src].sourcingReviewHistory?.length||0,0);
  assert.throws(()=>command(s,modules,src,'approve',reviewer),/不适配/);
  s=command(s,modules,src,'reject',reviewer,{reason:'补充合格样品'});
  s=save(s,modules,src,{fields:{定标理由:'新样品符合规格，重新评审'}},maker);
  s=command(s,modules,src,'submit',maker);
  assert.throws(()=>command(s,modules,src,'approve',reviewer),/当前送审版本/);
  values.lines[0]={...values.lines[0],decision:'适配',evidence:'新样品报告V2及规格核对'};
  s=command(s,modules,src,'reviewSourcing',reviewer,values);
  assert.equal(s.docs[src].sourcingReviewHistory.length,1);
  s=command(s,modules,src,'approve',reviewer);
  assert.equal(command(s,modules,src,'execute',executor).docs[src].status,'已完成');
});

test('A single award supplier must cover the quoted scope and duplicate offers are rejected',()=>{
  let s=ready();
  const secondPartner={id:'BP-SECOND-SUPPLIER',code:'BP',org:s.organization,date:'2026-09-25',status:'已完成',fields:{主体名称:'第二候选供方',角色标签:'供应商',信用代码:'91610000SECOND001'}};publishPartnerIdentity(s,secondPartner);
  s.docs[pr].lines.push({...structuredClone(s.docs[pr].lines[0]),id:'L2',qty:80});
  const first=structuredClone(s.docs[src].lines[0]);
  const other={...first,id:'Q2',sourceLine:'L2',supplier:'第二候选供方'};
  assert.throws(()=>act(save(s,modules,src,{lines:[first,other]},maker),src,'submit',maker),/未覆盖/);
  assert.throws(()=>act(save(s,modules,src,{lines:[first,{...first,id:'Q3',price:25}]},maker),src,'submit',maker),/重复报价/);
  const full=[first,other,{...first,id:'Q4',sourceLine:'L2',price:24}];
  s=act(save(s,modules,src,{lines:full},maker),src,'submit',maker);
  s=command(s,modules,src,'reviewSourcing',reviewer,{lines:full.map(line=>({line:line.id,decision:line.id==='Q4'?'不适配':'适配',evidence:'逐项样品与规格核对'}))});
  assert.throws(()=>command(s,modules,src,'approve',reviewer),/不适配/);
});

test('Price comparison normalizes declared VAT and freight without assuming recoverable tax',()=>{
  const s=ready(),d=s.docs[src],base=d.lines[0];
  const result=sourcingComparison({...d,lines:[{...base,price:20,tax:13,priceBasis:'不含税',freight:1.25},{...base,price:22.6,tax:13,priceBasis:'含税',freight:1.25},{...base,priceBasis:''}]});
  assert.equal(result[0].grossPerUnit,23.85);assert.equal(result[1].grossPerUnit,23.85);assert.equal(result[2].comparable,false);
  for(const patch of [{priceBasis:''},{freight:null},{unit:'t'}])assert.throws(()=>act(save(s,modules,src,{lines:[{...base,...patch}]},maker),src,'submit',maker),/口径|运费|单位/);
});

test('Loading legacy sourcing does not invent missing commercial inputs or change approval evidence',()=>{
  const d={fields:{推荐供方:'供方A'},lines:[{id:'L1',supplier:'供方A',price:20,tax:13}],snapshot:{version:2,lines:[{id:'L1',price:20}]}};
  const snapshot=structuredClone(d.snapshot);hydrateSourcing(d);
  assert.equal(d.fields.币种,'');assert.equal(d.lines[0].freight,undefined);assert.equal(d.lines[0].priceBasis,undefined);assert.equal(d.lines[0].sourceLine,undefined);
  assert.deepEqual(d.snapshot,snapshot);assert.equal(sourcingComparison(d)[0].comparable,false);
});


test('USD quotations compare in quoted currency without an invented accounting exchange rate',()=>{
  let s=ready();
  s=save(s,modules,src,{fields:{币种:'USD'}},maker);
  delete s.docs[src].fields['汇率'];
  s=act(s,src,'submit',maker);
  assert.equal(s.docs[src].status,'待审核');
  s=act(s,src,'approve',reviewer);
  assert.equal(s.docs[src].status,'已批准');
  assert.equal(sourcingComparison(s.docs[src])[0].currency,'USD');
  assert.equal(s.docs[src].fields['汇率'],undefined);
  const po='PO-202609-0001';s=selectFixtureCompliance(s,po,{documents:s.docs[pr].lines[0].complianceDocuments,use:s.docs[pr].fields['用途'],market:s.docs[pr].fields['适用市场']});
  s=save(s,modules,po,{fields:{币种:'USD',汇率:''}},maker);
  assert.throws(()=>act(s,po,'submit',maker),/本位币汇率/);
});

function awarded(){return act(act(ready(),src,'submit',maker),src,'approve',reviewer);}
test('Award transfers partial demand to independently approved orders with immutable quote evidence',()=>{
  let s=awarded(),initial=structuredClone(s.docs[src]);
  s=act(s,src,'execute',executor,{requestId:'award-1',quantities:{L1:37.125}});
  const id=s.docs[src].transferRequests['award-1'].child,po=s.docs[id];s=selectFixtureCompliance(s,id,{documents:s.docs[pr].lines[0].complianceDocuments,use:s.docs[pr].fields['用途'],market:s.docs[pr].fields['适用市场']});
  assert.equal(po.status,'草稿');assert.equal(po.maker,maker.id);assert.equal(po.source,pr);
  assert.equal(po.fields['供应商'],initial.fields['推荐供方']);
  assert.deepEqual(po.sourcingOrigin.snapshot,initial.snapshot);
  assert.deepEqual(po.sourcingOrigin.review,initial.sourcingReview);
  assert.equal(po.sourcingOrigin.version,initial.snapshot.version);assert.deepEqual(po.sourcingOrigin.approval,initial.approvalPlan);assert.equal(po.fields['交付说明'],'');
  assert.equal(po.lines[0].qty,37.125);assert.equal(po.lines[0].price,20);
  assert.equal(po.lines[0].location,s.docs[pr].lines[0].location,'定标订单保留请购收货地点');
  assert.equal(remaining(s,s.docs[pr])[0].remaining,62.875);
  assert.equal(s.docs[src].status,'已批准');
  const replay=act(s,src,'execute',executor,{requestId:'award-1',quantities:{L1:37.125}});
  assert.equal(Object.keys(replay.docs).length,Object.keys(s.docs).length);
  assert.throws(()=>act(s,src,'execute',executor,{requestId:'award-1',quantities:{L1:38}}),/同一办理请求/);
  assert.throws(()=>act(s,src,'execute',executor,{requestId:'award-2',quantities:{L1:63}}),/未转余额/);
  for(const patch of [{qty:38},{price:21},{unit:'t'},{sourceLine:'L9'}])assert.throws(()=>save(s,modules,id,{lines:po.lines.map(line=>({...line,...patch}))},maker),/定标/);
  assert.throws(()=>act(s,id,'execute',executor),/批准|权限/);
  s=act(s,src,'execute',executor,{requestId:'award-2',quantities:{L1:62.875}});
  assert.equal(s.docs[src].status,'已完成');assert.equal(remaining(s,s.docs[pr])[0].remaining,0);
  s=act(s,id,'cancel',maker,{reason:'演示取消尚未提交草稿'});
  assert.equal(s.docs[src].status,'已批准');assert.equal(remaining(s,s.docs[pr])[0].remaining,37.125);
  assert.throws(()=>act(s,src,'execute',executor,{requestId:'award-1',quantities:{L1:37.125}}),/原办理请求已取消/);
  s=act(s,src,'execute',executor,{requestId:'award-3',quantities:{L1:37.125}});
  assert.notEqual(s.docs[src].transferRequests['award-3'].child,id);
});

test('Transfers recheck shared PR balance, reject extra lines and retain freight/FX gaps in draft',()=>{
  let s=ready();const quotes=structuredClone(s.docs[src].lines);quotes[0].priceBasis='含税';quotes[0].price=22.6;quotes[0].freight=1.25;
  s=save(s,modules,src,{fields:{币种:'USD'},lines:quotes},maker);
  s=act(act(s,src,'submit',maker),src,'approve',reviewer);
  s=act(s,pr,'execute',executor,{quantities:{L1:60}});
  assert.throws(()=>act(s,src,'execute',executor,{quantities:{L1:41}}),/未转余额/);
  assert.throws(()=>act(s,src,'execute',executor,{quantities:{L9:1}}),/本次定标/);
  for(const [qty,expectedError] of [[NaN,/转单数量超过未转余额或无效/],[Infinity,/转单数量超过未转余额或无效/],[-1,/转单数量超过未转余额或无效/],[0.0000001,/转单数量最多保留六位小数/]])assert.throws(()=>act(s,src,'execute',executor,{quantities:{L1:qty}}),expectedError);
  s=act(s,src,'execute',executor,{requestId:'fx-freight',quantities:{L1:40}});
  const po=s.docs[s.docs[src].transferRequests['fx-freight'].child];s=selectFixtureCompliance(s,po.id,{documents:s.docs[pr].lines[0].complianceDocuments,use:s.docs[pr].fields['用途'],market:s.docs[pr].fields['适用市场']});
  assert.equal(po.lines[0].price,20);assert.equal(po.fields['币种'],'USD');assert.equal(po.fields['汇率'],'');
  assert.equal(po.sourcingOrigin.snapshot.lines[0].freight,1.25);
  assert.throws(()=>act(s,po.id,'submit',maker),/独立运费/);
  assert.equal(save(s,modules,po.id,{fields:{质价条款:'演示待补充'}},maker).docs[po.id].status,'草稿');
});

test('Independent order changes preserve award evidence and recheck shared demand at execution',async()=>{
  const {orderChangeAction}=await import('../src/domain/order-changes.mjs');
  const {validateSourcedOrder}=await import('../src/domain/sourcing.mjs');
  let s=act(awarded(),src,'execute',executor,{requestId:'change-source',quantities:{L1:40}});
  const id=s.docs[src].transferRequests['change-source'].child;s=selectFixtureCompliance(s,id,{documents:s.docs[pr].lines[0].complianceDocuments,use:s.docs[pr].fields['用途'],market:s.docs[pr].fields['适用市场']});
  s=save(s,modules,id,{fields:{收货模式:'先卸后检',付款条件:'月结30日',质价条款:'按已确认规格验收'}},maker);
  s=withCommercialConfigurationPreview(s,modules,id,maker);s=act(act(s,id,'submit',maker),id,'approve',reviewer);
  s=orderChangeAction(s,'request',{order:id,kind:'数量与交期变更',date:'2026-09-26',due:'2026-10-02',quantities:{L1:50},reason:'追加10kg，仍在请购余额内'},maker);
  const change=s.orderChanges.at(-1).id;
  s=orderChangeAction(s,'approve',{id:change},reviewer);
  const competing=act(s,pr,'execute',executor,{quantities:{L1:60}});
  assert.throws(()=>orderChangeAction(competing,'execute',{id:change},executor),/超过请购批准数量/);
  s=orderChangeAction(s,'execute',{id:change},executor);
  assert.equal(s.docs[id].lines[0].qty,50);
  assert.equal(s.docs[id].sourcingOrigin.allocation[0].qty,40);
  assert.doesNotThrow(()=>validateSourcedOrder(s.docs[id],{state:s}));
  assert.throws(()=>orderChangeAction(s,'request',{order:id,kind:'数量与交期变更',date:'2026-09-27',due:'2026-10-03',quantities:{L1:101},reason:'超量'},maker),/超过请购批准数量/);
});

test('Closing an order releases only unallocated PR demand and keeps existing receipt tasks',async()=>{
  const {orderChangeAction}=await import('../src/domain/order-changes.mjs');
  let s=act(awarded(),src,'execute',executor,{requestId:'close-source',quantities:{L1:100}});
  const id=s.docs[src].transferRequests['close-source'].child;s=selectFixtureCompliance(s,id,{documents:s.docs[pr].lines[0].complianceDocuments,use:s.docs[pr].fields['用途'],market:s.docs[pr].fields['适用市场']});
  s=save(s,modules,id,{fields:{收货模式:'先卸后检',付款条件:'月结30日',质价条款:'按已确认规格验收'}},maker);
  s=withCommercialConfigurationPreview(s,modules,id,maker);s=act(act(s,id,'submit',maker),id,'approve',reviewer);
  s=act(s,id,'sendPO',executor,{handoffDate:'2026-09-25'});
  s=act(s,id,'confirmPO',executor,{handoffDate:'2026-09-25',confirmedDate:s.docs[id].fields['承诺交期'],quantities:{L1:100}});
  s=act(s,id,'execute',executor,{requestId:'keep-receipt',quantities:{L1:25.25}});
  const receipt=s.docs[id].transferRequests['keep-receipt'].child,receiptBefore=structuredClone(s.docs[receipt]);
  s=orderChangeAction(s,'request',{order:id,kind:'终止未转数量',date:'2026-09-26',reason:'供应商停止剩余履约，保留已下达收货任务'},maker);
  const change=s.orderChanges.at(-1).id;
  s=orderChangeAction(s,'approve',{id:change},reviewer);
  const beforeCount=Object.keys(s.docs).length;
  s=orderChangeAction(s,'execute',{id:change},executor);
  assert.equal(Object.keys(s.docs).length,beforeCount,'closure must not generate replacement orders');
  assert.deepEqual(s.docs[receipt],receiptBefore);
  assert.equal(remaining(s,s.docs[pr])[0].remaining,74.75);
  assert.equal(remaining(s,s.docs[src])[0].remaining,74.75);
  assert.equal(s.docs[pr].status,'已批准');assert.equal(s.docs[src].status,'已批准');
  assert.equal(remaining(s,s.docs[id])[0].remaining,0);assert.equal(s.docs[id].status,'已完成');
  const replay=orderChangeAction(s,'execute',{id:change},executor);
  assert.equal(remaining(replay,replay.docs[pr])[0].remaining,74.75);
  s=act(s,receipt,'cancel',maker,{reason:'实物未到，取消原未提交收货任务'});
  assert.equal(remaining(s,s.docs[pr])[0].remaining,100);
  assert.equal(s.docs[id].status,'已完成','closed order must not reopen after child cancellation');
  assert.equal(s.docs[id].execution,'未转数量已终止');
});

test('Reducing a fully converted order restores sourcing entry without losing the award snapshot',async()=>{
  const {orderChangeAction}=await import('../src/domain/order-changes.mjs');
  let s=act(awarded(),src,'execute',executor,{requestId:'reduce-source',quantities:{L1:100}});
  const id=s.docs[src].transferRequests['reduce-source'].child,approvedQuote=structuredClone(s.docs[src].snapshot);s=selectFixtureCompliance(s,id,{documents:s.docs[pr].lines[0].complianceDocuments,use:s.docs[pr].fields['用途'],market:s.docs[pr].fields['适用市场']});
  s=save(s,modules,id,{fields:{收货模式:'先卸后检',付款条件:'月结30日',质价条款:'按已确认规格验收'}},maker);
  s=withCommercialConfigurationPreview(s,modules,id,maker);s=act(act(s,id,'submit',maker),id,'approve',reviewer);
  s=orderChangeAction(s,'request',{order:id,kind:'数量与交期变更',date:'2026-09-26',due:'2026-10-02',quantities:{L1:65.125},reason:'减少本订单范围，剩余需求仍保留'},maker);
  const change=s.orderChanges.at(-1).id;s=orderChangeAction(s,'approve',{id:change},reviewer);s=orderChangeAction(s,'execute',{id:change},executor);
  assert.equal(s.docs[src].status,'已批准');assert.equal(s.docs[pr].status,'已批准');
  assert.equal(remaining(s,s.docs[src])[0].remaining,34.875);
  assert.deepEqual(s.docs[src].snapshot,approvedQuote);
  s=act(s,src,'execute',executor,{requestId:'after-reduce',quantities:{L1:34.875}});
  assert.equal(remaining(s,s.docs[pr])[0].remaining,0);assert.equal(s.docs[src].status,'已完成');
});

test('Awarded orders cannot silently substitute specification or packaging after technical review',()=>{
  let s=act(awarded(),src,'execute',executor,{requestId:'spec-source',quantities:{L1:7.125}});
  const id=s.docs[src].transferRequests['spec-source'].child;s=selectFixtureCompliance(s,id,{documents:s.docs[pr].lines[0].complianceDocuments,use:s.docs[pr].fields['用途'],market:s.docs[pr].fields['适用市场']});const original=structuredClone(s.docs[id]);
  for(const changed of [{spec:'工业级，未经技术适配'},{packageSpec:'另一包装'}]){
    assert.throws(()=>save(s,modules,id,{lines:[{...original.lines[0],...changed}]},maker),/规格或包装偏离定标/);
    const forged=structuredClone(s);Object.assign(forged.docs[id].lines[0],changed);
    assert.throws(()=>act(forged,id,'submit',maker),/规格或包装偏离定标/);
  }
  assert.deepEqual(s.docs[id],original,'rejected substitutions leave source state unchanged');
  const unchanged=save(s,modules,id,{fields:{交付说明:'保留原定标规格，送货前联系仓库'}},maker);
  assert.equal(unchanged.docs[id].lines[0].qty,7.125);
});

test('Award hands off a contract draft, preserves signature boundary, and contract orders share PR balance',async()=>{
  const {createContractOrder}=await import('../src/erp-store.mjs');
  let s=awarded();const initial=structuredClone(s.docs[src]);
  s=act(s,src,'execute',executor,{requestId:'contract-1',target:'CTR',quantities:{L1:40}});
  const id=s.docs[src].transferRequests['contract-1'].child,contract=s.docs[id];
  assert.equal(contract.code,'CTR');assert.equal(contract.status,'草稿');assert.equal(contract.maker,maker.id);
  assert.equal(contract.source,src);assert.equal(contract.lines[0].sourceLine,'L1');assert.equal(contract.lines[0].qty,40);
  assert.equal(contract.lines[0].location,s.docs[pr].lines[0].location,'定标合同草稿保留请购收货地点');
  assert.deepEqual(contract.sourcingOrigin.snapshot,initial.snapshot);assert.deepEqual(contract.sourcingOrigin.review,initial.sourcingReview);
  assert.equal(contract.fields['本方签署日期'],'');assert.equal(contract.fields['签署证据'],'');assert.equal(contract.fields['额度控制'],'');
  assert.equal(remaining(s,s.docs[pr])[0].remaining,100,'contract draft is not an executed purchase order');
  assert.deepEqual(act(s,src,'execute',executor,{requestId:'contract-1',target:'CTR',quantities:{L1:40}}),s);
  assert.throws(()=>act(s,src,'execute',executor,{requestId:'contract-1',target:'PO',quantities:{L1:40}}),/承接类型/);
  assert.throws(()=>act(s,id,'execute',executor),/批准/);
  assert.throws(()=>save(s,modules,id,{fields:{客商:'不同供方'}},maker),/合同主体/);
  assert.throws(()=>save(s,modules,id,{lines:[{...contract.lines[0],price:1}]},maker),/价税偏离/);
  s=save(s,modules,id,{fields:{合同名称:'定标采购合同测试',生效日期:'2026-09-25',到期日:'2027-09-25',额度控制:'数量',付款条件:'月结30日',质价条款:'按已确认规格验收',用途:'食品配料',本方签署日期:'2026-09-25',对方签署日期:'2026-09-25',签署证据:'本地自动测试签署记录'},lines:contract.lines.map(line=>({...line,limit:0}))},maker);
  s=act(s,id,'submit',maker);while(s.docs[id].status==='待审核')s=act(s,id,'approve',users.find(u=>u.id===s.docs[id].approvalPlan.steps[s.docs[id].approvalPlan.index])||reviewer);
  s=act(s,id,'execute',executor);
  assert.equal(s.contracts.find(r=>r.id===id).sourcingOrigin.request,pr);
  const {contractPatchForExistingOrder,contractRecord}=await import('../src/domain/contracts.mjs');
  const standalone={...s.docs['PO-202609-0001'],source:null,lines:structuredClone(s.docs[id].lines)};
  assert.throws(()=>contractPatchForExistingOrder(s,standalone,id,'2026-09-26'),/定标合同下单入口/);
  const tampered=structuredClone(s);tampered.contracts.find(r=>r.id===id).sourcingOrigin.request='PR-FORGED';
  assert.throws(()=>contractRecord(tampered,id),/已签合同内容已改变/);

  const first=createContractOrder(s,modules,id,'2026-09-26',{L1:17.125},maker,'contract-order-1');s=first.s;s=selectFixtureCompliance(s,first.id,{documents:s.docs[pr].lines[0].complianceDocuments,use:s.docs[pr].fields['用途'],market:s.docs[pr].fields['适用市场']});
  assert.equal(createContractOrder(s,modules,id,'2026-09-26',{L1:17.125},maker,'contract-order-1').id,first.id);
  assert.throws(()=>createContractOrder(s,modules,id,'2026-09-26',{L1:18},maker,'contract-order-1'),/请求内容已变化/);
  assert.equal(s.docs[first.id].fields['请购来源'],pr);assert.equal(s.docs[first.id].fields['收货模式'],'');assert.equal(s.docs[first.id].fields['交付说明'],'');assert.equal(s.docs[first.id].fields['承诺交期'],s.docs[first.id].lines[0].due);
  assert.equal(s.docs[first.id].source,pr);assert.equal(s.docs[first.id].sourcingOrigin.award,src);assert.equal(s.docs[first.id].sourcingOrigin.allocation[0].qty,17.125);
  assert.equal(s.docs[first.id].lines[0].location,s.docs[pr].lines[0].location,'合同下单保留请购收货地点');
  assert.equal(remaining(s,s.docs[pr])[0].remaining,82.875);
  s=act(s,src,'execute',executor,{requestId:'competing-direct',quantities:{L1:80}});
  assert.throws(()=>createContractOrder(s,modules,id,'2026-09-26',{L1:3},maker),/请购实时未转余额/);
  const second=createContractOrder(s,modules,id,'2026-09-26',{L1:2.875},maker);s=second.s;s=selectFixtureCompliance(s,second.id,{documents:s.docs[pr].lines[0].complianceDocuments,use:s.docs[pr].fields['用途'],market:s.docs[pr].fields['适用市场']});
  assert.equal(remaining(s,s.docs[pr])[0].remaining,0);
  s=act(s,second.id,'cancel',maker,{reason:'取消未提交合同订单'});
  assert.equal(remaining(s,s.docs[pr])[0].remaining,2.875);
});


test('Cancelling a sourced contract draft keeps PR demand and blocks replay of the old handoff',()=>{
  let s=act(awarded(),src,'execute',executor,{requestId:'cancel-contract',target:'CTR',quantities:{L1:13.125}});
  const id=s.docs[src].transferRequests['cancel-contract'].child;
  s=act(s,id,'cancel',maker,{reason:'终止本次起草，不代表取消请购'});
  assert.equal(remaining(s,s.docs[pr])[0].remaining,100);
  assert.throws(()=>act(s,src,'execute',executor,{requestId:'cancel-contract',target:'CTR',quantities:{L1:13.125}}),/已取消/);
  s=act(s,src,'execute',executor,{requestId:'new-contract',target:'CTR',quantities:{L1:13.125}});
  assert.notEqual(s.docs[src].transferRequests['new-contract'].child,id);
});
