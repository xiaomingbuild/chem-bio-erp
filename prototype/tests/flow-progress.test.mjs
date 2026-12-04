import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {srcTree,hasCode,declarator} from './helpers/source-ast.mjs';
import {nodeProgress,progressOverrides,submitLabel,approveLabel,actionFeedback} from '../src/flow-progress.mjs';

const read=relative=>fs.readFileSync(new URL(relative,import.meta.url),'utf8');
const modules=JSON.parse(read('../src/modules.json'));
const byCode=Object.fromEntries(modules.map(m=>[m.code,m]));
const state=()=>({recalls:[],workOrders:{},arrivals:[],events:[],docs:{}});
const doc=(code,status,extra={})=>({code,status,fields:{},lines:[],approvalPlan:{steps:['u2'],index:0},...extra});
const at=(code,status,extra,s=state())=>nodeProgress(byCode[code],doc(code,status,extra),s);
const step=(...args)=>at(...args)?.step??null;

test('UX-FLOW-01 contract: every module and base status maps to one of its own nodes or deliberately to none',()=>{
  assert.equal(modules.length,59);
  for(const m of modules)for(const status of ['草稿','已退回','待审核','已批准']){
    const p=at(m.code,status);
    if(!p)continue;
    assert.ok(m.nodes.includes(p.node),`${m.code} ${status} returns a node of its own module`);
    assert.ok(p.node.id.endsWith('-'+p.step));
    assert.ok(['C','A','E','D'].includes(p.view));
    if(p.view==='A')assert.equal(status,'待审核',`${m.code} only routes 待审核 to the approval page`);
    if(p.view==='C')assert.ok(['草稿','已退回'].includes(status),`${m.code} only routes drafts to the edit page`);
    if(p.button)assert.ok(m.nodes.includes(p.button));
    if(p.source==='generic')assert.equal(p.node.kind,{草稿:'operation',已退回:'operation',待审核:'approval',已批准:'operation'}[status],`${m.code} ${status} generic kind`);
  }
});

test('UX-FLOW-01 snapshot: per-module draft / pending / approved steps change only deliberately',()=>{
  const expected={MD:'N02C N04A N05E',BP:'N02C N04A N06E',RM:'N02C N04A N06E',PRC:'N02C N04A N06E',REC:'N02C N04A N05E',RD:'N02C N04A N05E',PLAN:'N02C N04A N05E',PR:'N02C N04A N06E',SRC:'N02C N04A N06E',CTR:'N02C N04A N05E',PO:'N02C N04A N05D',SUP:'N02C N04A N06E',CMP:'N02C N04A -',RCV:'N02C - N05E',SET:'N02C N05A N06E',AP:'N02C N04A N05E',PAY:'N02C N04A N05E',STK:'N02C N04A N05E',ISS:'N02C N04A N05E',FIN:'N02C N04A N05E',MOV:'N02C N04A N05E',COUNT:'N02C N05A N07E',TANK:'N02C N04A N05E',WARN:'N02C N04A N05E',PKG:'N02C N04A -','3PL':'N02C N04A N05E',HAZ:'- - N05E',QC:'N02C N06A -',REL:'N02C N04A -',MRB:'N02C N04A N06E',SAMPLE:'- - -',TRACE:'- N01A N02E',SEED:'N02C N04A N05E',EXEC:'- - N02E',CONT:'N02C N04A N05E',EQ:'N02C N04A N05E',OUT:'N02C N04A N06E',RECOV:'N02C N04A N05E',ENV:'N02C N04A N05E',CUS:'N02C N04A N05E',SO:'N02C N04A N06E',CREDIT:'N02C N04A N05E',SHIP:'N02C N04A N05E',AR:'N02C N04A N05E',RET:'N02C N04A N06E',EXPORT:'N02C N04A N05E',CO:'- - -',ALLOC:'N02C N04A N05E',WIP:'N02C N04A N05E',JOINT:'N02C N04A N05E',LOSS:'N02C N04A N05E',VAR:'N02C N04A N06E',VOUCH:'N02C N04A N05E',CLOSE:'- - N07E',FA:'- - N06E',CASH:'- - -',AUTH:'N02C N04A N05E',EVENT:'- N04A N05E',MIG:'- - -'};
  const actual=Object.fromEntries(modules.map(m=>[m.code,['草稿','待审核','已批准'].map(status=>{const p=at(m.code,status);return p?p.step+p.view:'-';}).join(' ')]));
  assert.deepEqual(actual,expected);
});

test('UX-FLOW-01 overrides reference existing bare steps of real modules',()=>{
  for(const [code,rules] of Object.entries(progressOverrides)){
    const m=byCode[code];assert.ok(m,code+' is a module');
    for(const rule of rules){
      for(const key of ['step','button'])if(rule[key]){assert.match(rule[key],/^N\d{2}$/);assert.ok(m.nodes.some(n=>n.id.endsWith('-'+rule[key])),`${code} ${rule[key]} exists`);}
      if(rule.step)assert.ok(['C','A','E','D'].includes(rule.view));
    }
  }
});

test('UX-FLOW-01 keeps flow text in modules.json only',()=>{
  const source=read('../src/flow-progress.mjs');
  assert.doesNotMatch(source,/F-[A-Z0-9]+-N\d{2}/,'only bare step ids');
  const repeated=modules.flatMap(m=>m.nodes.map(n=>n.action)).filter(action=>action&&action.length>3&&source.includes(action));
  assert.deepEqual(repeated,[],'no node action text is restated');
});

test('UX-FLOW-01 known answers follow the real application sub-states',()=>{
  assert.equal(step('PR','草稿'),'N02');assert.equal(step('PR','待审核'),'N04');assert.equal(step('PR','已批准'),'N06');
  assert.equal(step('PO','已批准'),'N05');
  assert.equal(step('PO','已批准',{orderDispatch:{status:'待供方确认'}}),'N06');
  assert.equal(step('PO','已批准',{orderDispatch:{status:'供方差异待处理'}}),'N06');
  assert.equal(step('PO','已批准',{orderDispatch:{status:'供方已确认'}}),null);
  assert.equal(step('RCV','已批准'),'N05');
  assert.equal(step('RCV','待审核'),null,'the receipt approval is not RCV-N04, which is the QC pre-unload permit');
  assert.equal(step('RCV','待审核',{fields:{收货模式:'先检后卸'}}),null);
  assert.equal(step('CLOSE','草稿'),null);assert.equal(step('CLOSE','待审核'),null);
  const s=state();s.arrivals.push({id:'ARR-1',status:'待许可'});
  assert.equal(step('RCV','已批准',{preUnloadArrival:'ARR-1'},s),'N04');
  assert.equal(step('ISS','已批准'),'N05');assert.equal(step('ISS','待领料签收'),'N06');
  assert.equal(step('SHIP','已批准'),'N05');
  assert.equal(step('SHIP','已批准',{shipmentWeighingReview:{status:'已退回'}}),'N05');
  assert.equal(step('SHIP','已批准',{shipmentWeighingReview:{status:'待复核'}}),'N06');
  assert.equal(step('SHIP','已批准',{shipmentWeighingReview:{status:'已通过'}}),'N07');
  assert.equal(step('SHIP','待门岗复核'),'N08');assert.equal(step('SHIP','待卸回'),null);
  assert.equal(step('MRB','待审核'),'N04');
  assert.equal(step('MRB','待审核',{approvalPlan:{steps:['u2','u4'],index:1}}),'N05');
  assert.equal(step('MRB','已批准'),'N06');assert.equal(step('MRB','待关闭复核'),'N07');
  assert.equal(step('SET','待审核'),'N05');assert.equal(step('SET','已批准'),'N06');
  assert.equal(step('QC','草稿'),'N02');assert.equal(step('QC','待审核'),'N06');assert.equal(step('QC','已批准'),null);
  assert.equal(step('TRACE','草稿'),null);assert.equal(step('TRACE','待审核'),'N01');assert.equal(step('TRACE','已批准'),'N02');
  const recall=state();recall.recalls.push({source:'TRACE-1',active:true,scopeApproval:{status:'待批准'}});
  assert.equal(nodeProgress(byCode.TRACE,{...doc('TRACE','已完成'),id:'TRACE-1'},recall).step,'N04');
  assert.equal(step('EXEC','已批准'),'N02');
  assert.equal(step('EXEC','已批准',{weighingReview:{status:'待复核'}}),'N04');
  assert.equal(step('EXEC','已批准',{weighingReview:{status:'已通过'},processReview:{status:'待复核'}}),'N06');
  assert.equal(step('EXEC','已批准',{weighingReview:{status:'已通过'},processReview:{status:'已通过'}}),'N05');
  for(const status of ['已完成','已取消'])assert.equal(step('PR',status),null);
  assert.equal(at('BP','待审核').button.id.endsWith('-N05'),true,'review first, approval button carries the approval node');
});

test('UX-FLOW-01 labels derive from modules.json and fall back when no node applies',()=>{
  const pr=structuredClone(byCode.PR);pr.nodes.find(n=>n.id.endsWith('-N02')).action='SENTINEL-提交';
  const draft=nodeProgress(pr,doc('PR','草稿'),state());
  // 因规则变更更新预期 (WP-FIX UI-13, decision of 2026-10-17 §7.1): the node text still derives from modules.json and is shown
  // in 当前环节, but the submit and approve buttons read 提交 / 批准 whatever the node says.
  assert.equal(draft.node.action,'SENTINEL-提交');assert.equal(submitLabel(draft),'提交');
  const mrb=structuredClone(byCode.MRB);mrb.nodes.find(n=>n.id.endsWith('-N05')).action='SENTINEL-批准';
  const mrbProgress=nodeProgress(mrb,doc('MRB','待审核',{approvalPlan:{steps:['u2','u4'],index:1}}),state());
  assert.equal(mrbProgress.node.action,'SENTINEL-批准');assert.equal(approveLabel(mrbProgress),'批准');
  assert.equal(submitLabel(null),'提交');assert.equal(approveLabel(null),'批准');
  assert.equal(submitLabel(at('PR','已批准')),'提交','execute progress never relabels submit');
  const bp=at('BP','待审核');
  assert.equal(approveLabel(bp),'批准','review-first modules label 批准 (the approval node stays in the status fields)');assert.ok(bp.button.action);
  assert.notEqual(approveLabel(bp),bp.node.action,'not with the pending review step');
  const trimmed=structuredClone(byCode.PR);trimmed.nodes=trimmed.nodes.filter(n=>!n.id.endsWith('-N06'));
  assert.equal(nodeProgress(trimmed,doc('PR','已批准'),state()),null,'a missing node falls back instead of throwing');
});

test('UX-FLOW-01 success messages name every created document and the step now pending',()=>{
  const p=at('PR','待审核');
  assert.equal(actionFeedback('已提交审核',[],p),'已提交审核；当前环节：'+p.node.action+'（'+p.node.role+'）');
  assert.equal(actionFeedback('确认收货成功',['QC-1','SET-1'],null),'确认收货成功，已生成 QC-1、SET-1');
  assert.equal(actionFeedback('已驳回'),'已驳回');
  // WP-04 R1-pre: the page facts below are checked on the syntax tree (tests/helpers/source-ast.mjs), not the text.
  const source=srcTree('main.jsx');
  assert.ok(hasCode(source,'created=Object.keys(result.docs).filter(key=>!s.docs[key])'),
    'every new document of the command result is reported');
  assert.ok(hasCode(source,'message.success(actionFeedback(...$$),...$$)'),'the page reports through actionFeedback');
  assert.ok(hasCode(source,'message.success(actionFeedback(({...$$})[type] || "处理成功", created, nextProgress));'),
    'the call passes the created documents and the recomputed step');
  assert.ok(hasCode(source,declarator('nextProgress=nextDoc&&nodeProgress(...$$)')),
    'the step is recomputed for the next document');
});
