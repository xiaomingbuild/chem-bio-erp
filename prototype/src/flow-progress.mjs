// UX-FLOW-01: where a document stands in its module flow. Node text always comes from modules.json nodes[];
// this file only maps application states to bare step ids, so the flow is still described once.
import {masterReviewCurrent} from './domain/master-reviews.mjs';
import {recipeCountersignBlock} from './domain/recipe-change.mjs';
import {planPreparationDecision} from './domain/plan-preparation.mjs';
import {recallScopeStatus} from './domain/recall.mjs';
import {countStrict} from './domain/count-read-model.mjs';
import {users} from './domain/context.mjs';

const DRAFT = ['草稿', '已退回'];
const stepOf = node => node.id.split('-').at(-1);
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const sourcingReviewCurrent = d =>
  !!d.sourcingReview && d.sourcingReview.reviewer !== d.maker && same(d.sourcingReview.snapshot, d.snapshot);
const arrivalOf = (s, d) => (s?.arrivals || []).find(row => row.id === d.preUnloadArrival);
const recallOf = (s, d) => (s?.recalls || []).find(row => row.source === d.id && row.active !== false);
const countStage = (s, d) => (countStrict(s || {}, d) ? d.countBlind?.stage || '范围准备' : '');
// WP-FIX UI-02: a requested sampling plan waits for its named confirmer, not for the 质量员 who prepared it; a
// handed-over sample waits for its named receiver; once received, the results are entered (N05). The status
// therefore moves forward along N02 → N04 → N05 and returns to N02 only when the plan is returned or reopened.
const inspectionPlanStage = d =>
  d.code === 'QC' && d.inspectionPlanContractVersion === 1 ? d.inspectionPlan?.stage || '' : '';
const sampleHandoff = d =>
  (d.sampleHandoffs || []).find(row => row.planRound === d.inspectionPlan?.round && row.status !== '已作废');
const named = (id, duty) => {
  const user = users.find(row => row.id === id);
  return (user ? `${user.name}（${user.role}）` : id || '未指定') + ' · ' + duty;
};
const namedConfirmer = d => named(d.inspectionPlan?.request?.confirmer, '具名方案确认人');
const namedReceiver = d => named(sampleHandoff(d)?.receiver, '具名接样人');

// First matching rule wins; step null means the state deliberately has no flow node. Without a rule the generic one applies.
export const progressOverrides = {
  PR: [{status: '已批准', step: 'N06', view: 'E'}],
  SO: [{status: '已批准', step: 'N06', view: 'E'}],
  OUT: [{status: '已批准', step: 'N06', view: 'E'}],
  PO: [
    {status: '已批准', when: d => !d.orderDispatch, step: 'N05', view: 'D'},
    {
      status: '已批准',
      when: d => ['待供方确认', '供方差异待处理'].includes(d.orderDispatch?.status),
      step: 'N06',
      view: 'D'
    },
    {status: '已批准', step: null}
  ],
  BP: [{status: '待审核', when: d => !masterReviewCurrent(d), step: 'N04', view: 'A', button: 'N05'}],
  PRC: [{status: '待审核', when: d => !masterReviewCurrent(d), step: 'N04', view: 'A', button: 'N05'}],
  SUP: [
    {status: '待审核', when: d => !masterReviewCurrent(d), step: 'N04', view: 'A', button: 'N05'},
    {status: '待审核', step: 'N05', view: 'A'}
  ],
  SRC: [{status: '待审核', when: d => !sourcingReviewCurrent(d), step: 'N04', view: 'A', button: 'N05'}],
  RM: [
    {
      status: '已批准',
      when: d => ['储罐', '器具'].includes(d.fields?.['资源类型']) && !d.calibrationReview,
      step: 'N05',
      view: 'D'
    }
  ],
  REC: [{status: '已批准', when: d => !!recipeCountersignBlock(d), step: 'N05', view: 'E', button: null}],
  PLAN: [
    {
      status: '已完成',
      when: (d, s) => {
        const w = s?.workOrders?.[d.id];
        return !!w && !w.opening && !planPreparationDecision(s, d);
      },
      step: 'N06',
      view: 'D'
    }
  ],
  CMP: [{status: '已批准', step: null}],
  QC: [
    {
      status: DRAFT,
      when: d => inspectionPlanStage(d) === '待确认',
      step: 'N02',
      view: 'D',
      button: null,
      stage: '取样方案待确认',
      assignee: namedConfirmer
    },
    {status: DRAFT, when: d => inspectionPlanStage(d) === '已退回', step: 'N02', view: 'C', stage: '取样方案已退回'},
    {status: DRAFT, when: d => inspectionPlanStage(d) === '已重开', step: 'N02', view: 'C', stage: '取样方案已重开'},
    {
      status: DRAFT,
      when: d => inspectionPlanStage(d) === '已确认' && !sampleHandoff(d),
      step: 'N04',
      view: 'D',
      button: null
    },
    {
      status: DRAFT,
      when: d => inspectionPlanStage(d) === '已确认' && sampleHandoff(d).status !== '已接收',
      step: 'N04',
      view: 'D',
      button: null,
      stage: '样品待接收',
      assignee: namedReceiver
    },
    {status: DRAFT, when: d => inspectionPlanStage(d) === '已确认', step: 'N05', view: 'C', button: null}
  ],
  // RCV-N04 is the QC pre-unload permit; the receipt's own approval has no flow node (节点覆盖分类).
  RCV: [
    {status: '待审核', step: null},
    {status: '已批准', when: (d, s) => ['待检', '待许可'].includes(arrivalOf(s, d)?.status), step: 'N04', view: 'D'}
  ],
  ISS: [{status: '待领料签收', step: 'N06', view: 'D'}],
  MOV: [
    {status: ['在途', '部分接收'], step: 'N06', view: 'D'},
    {status: '差异待处理', step: 'N07', view: 'D'}
  ],
  COUNT: [
    {status: DRAFT, when: (d, s) => countStage(s, d) === '范围准备', step: 'N02', view: 'C', button: null},
    {status: DRAFT, when: (d, s) => countStage(s, d) === '盲盘录入', step: 'N04', view: 'C', button: null},
    {status: DRAFT, when: (d, s) => countStage(s, d) === '待实盘复核', step: 'N05', view: 'C', button: null},
    {status: DRAFT, when: (d, s) => countStage(s, d) === '已复核', step: null},
    {status: '待审核', when: (d, s) => countStage(s, d) === '已复核', step: 'N06', view: 'A'}
  ],
  TANK: [{status: '待计量复核', step: 'N06', view: 'D'}],
  '3PL': [{status: '待三方对账', step: 'N06', view: 'D'}],
  PKG: [{status: '已批准', step: null}],
  HAZ: [{status: [...DRAFT, '待审核'], step: null}],
  REL: [{status: '已批准', step: null}],
  MRB: [{status: '待关闭复核', step: 'N07', view: 'D'}],
  SAMPLE: [{status: [...DRAFT, '待审核', '已批准'], step: null}],
  TRACE: [
    {
      status: '已完成',
      when: (d, s) => {
        const rc = recallOf(s, d);
        return !!rc && recallScopeStatus(rc) !== '已批准';
      },
      step: 'N04',
      view: 'D'
    },
    {
      status: '已完成',
      when: (d, s) =>
        (recallOf(s, d)?.notifications || []).some(row => !['已回执', '未响应待跟进'].includes(row.status)),
      step: 'N05',
      view: 'D'
    },
    {
      status: '已完成',
      when: (d, s) => {
        const rc = recallOf(s, d);
        return !!rc && !rc.valueReview;
      },
      step: 'N07',
      view: 'D'
    },
    {status: '已完成', when: (d, s) => !!recallOf(s, d), step: 'N08', view: 'D'}
  ],
  EXEC: [
    {status: [...DRAFT, '待审核'], step: null},
    {
      status: '已批准',
      when: d => !d.weighingReview || d.weighingReview.status === '已退回',
      step: 'N02',
      view: 'E',
      button: null
    },
    {status: '已批准', when: d => d.weighingReview?.status === '待复核', step: 'N04', view: 'D'},
    {status: '已批准', when: d => d.processReview?.status === '待复核', step: 'N06', view: 'D'},
    {status: '已批准', step: 'N05', view: 'E'}
  ],
  EQ: [{status: '待质量复核', step: 'N06', view: 'D'}],
  SHIP: [
    {
      status: '已批准',
      when: d => !d.shipmentWeighingReview || d.shipmentWeighingReview.status === '已退回',
      step: 'N05',
      view: 'E'
    },
    {status: '已批准', when: d => d.shipmentWeighingReview?.status === '待复核', step: 'N06', view: 'D'},
    {status: '已批准', when: d => d.shipmentWeighingReview?.status === '已通过', step: 'N07', view: 'E'},
    {status: '待门岗复核', step: 'N08', view: 'D'}
  ],
  PAY: [{status: '待查证', step: 'N06', view: 'D'}],
  EXPORT: [
    {status: DRAFT, step: 'N02', view: 'C'},
    {status: '待审核', step: 'N04', view: 'A'},
    {status: '已批准', step: 'N05', view: 'E'}
  ],
  VAR: [
    {status: '已批准', when: d => (d.improvements || []).every(row => row.status === '已登记'), step: 'N06', view: 'E'}
  ],
  // The closing document's own submit/approval has no F-CLOSE node; N03/N04 happen on WIP (节点覆盖分类 ui-without-node).
  CLOSE: [
    {status: [...DRAFT, '待审核'], step: null},
    {status: '已批准', step: 'N07', view: 'E'}
  ],
  EVENT: [{status: DRAFT, step: null}],
  FA: [
    {status: [...DRAFT, '待审核'], step: null},
    {status: '已批准', step: 'N06', view: 'E'}
  ],
  CO: [{status: () => true, step: null}],
  MIG: [{status: () => true, step: null}]
};

function genericStep(module, d) {
  const nodes = module.nodes || [],
    first = nodes.findIndex(n => n.kind === 'approval');
  if (first < 0) return null;
  if (DRAFT.includes(d.status)) {
    const gate = nodes.findIndex(n => n.kind !== 'operation');
    const node = nodes
      .slice(0, gate < 0 ? nodes.length : gate)
      .filter(n => n.kind === 'operation')
      .at(-1);
    return node ? {step: stepOf(node), view: 'C'} : null;
  }
  if (d.status === '待审核') {
    const run = [];
    for (let i = first; i < nodes.length && nodes[i].kind === 'approval'; i++) run.push(nodes[i]);
    return {step: stepOf(run[Math.min(Math.max(d.approvalPlan?.index ?? 0, 0), run.length - 1)]), view: 'A'};
  }
  if (d.status === '已批准') {
    const node = nodes.slice(first + 1).find(n => n.kind === 'operation');
    return node ? {step: stepOf(node), view: 'E'} : null;
  }
  return null;
}

const matches = (rule, d, s) =>
  (typeof rule.status === 'function' ? rule.status(d.status) : [].concat(rule.status).includes(d.status)) &&
  (!rule.when || rule.when(d, s));

// Returns {node, step, view, button, previous, next, source} or null; node and button are the modules.json node objects.
// A rule may add stage (what the node waits for) and assignee (the named person who must act), shown with the node text.
export function nodeProgress(module, d, state) {
  if (!module || !d) return null;
  const rule = (progressOverrides[module.code] || []).find(row => matches(row, d, state));
  const target = rule
    ? rule.step
      ? {step: rule.step, view: rule.view, button: rule.button}
      : null
    : genericStep(module, d);
  if (!target) return null;
  const nodes = module.nodes || [],
    index = nodes.findIndex(n => stepOf(n) === target.step);
  if (index < 0) return null;
  const node = nodes[index];
  const buttonStep =
    target.button === undefined ? (['C', 'A'].includes(target.view) ? target.step : null) : target.button;
  const button = buttonStep ? nodes.find(n => stepOf(n) === buttonStep) || null : null;
  const previous =
    nodes
      .slice(0, index)
      .filter(n => n.kind !== 'system')
      .at(-1) || null;
  const next = nodes.slice(index + 1).find(n => n.kind !== 'system') || null;
  return {
    node,
    step: target.step,
    view: target.view,
    button,
    previous,
    next,
    source: rule ? 'override' : 'generic',
    ...(rule?.stage ? {stage: rule.stage} : {}),
    ...(rule?.assignee ? {assignee: rule.assignee(d, state)} : {})
  };
}

// Success text after a document action: the result, every document it created and the step the document now waits for.
// Status-field text: the node action with the stage it waits for, and the node role or the named person who must act.
export const progressStep = progress => progress.node.action + (progress.stage ? '（' + progress.stage + '）' : '');
export const progressRole = progress => progress.assignee || progress.node.role;
export const actionFeedback = (result, created = [], progress = null) =>
  result +
  (created.length ? '，已生成 ' + created.join('、') : '') +
  (progress ? '；当前环节：' + progressStep(progress) + '（' + progressRole(progress) + '）' : '');
// WP-FIX UI-13 (decision of 2026-10-17, §7.1): the submit and approve buttons read 提交 and 批准; the node action and the
// node role appear only in the 当前环节 / 办理岗位 status fields (progressStep / progressRole above).
export const submitLabel = () => '提交';
export const approveLabel = () => '批准';
