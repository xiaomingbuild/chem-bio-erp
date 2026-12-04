import {countDocumentView} from './domain/count-read-model.mjs';
import {sessionStore, writeJSON} from './ui/browser-storage.mjs';
import {moduleAllowed, operationAllowed, recordAllowed, requireAccess} from './domain/authorization.mjs';
import {approverBlock, docApprovers} from './domain/core.mjs';
import {closingChecks} from './domain/ledger.mjs';
import {purchaseReceiptRows} from './domain/purchasing.mjs';
import {costObjectStatus} from './domain/production.mjs';
import {interfaceHandlerAllowed} from './domain/interface-routing.mjs';
import {moduleDisplayName, groupFor} from './navigation.mjs';
import {planEquipmentBlock} from './erp-store.mjs';
import {recipeCountersignBlock} from './domain/recipe-change.mjs';
import rawModules from './modules.json' with {type: 'json'};
import {warningQueueRows} from './domain/warnings.mjs';
import {packageQueueRows} from './domain/packages.mjs';
import {receiptMeasurementReviewBlock} from './domain/receipt-measurement.mjs';
import {countLossBlock} from './domain/inventory-controls.mjs';
import {canIndependentlyAccount, environmentReceiptSummary} from './domain/business-acceptance.mjs';
import {users} from './domain/context.mjs';
import {currentApprover} from './domain/post-authorization.mjs'; // WP-FIX F8b

export const workbenchProfiles = [
  {value: 'finance', label: '财务任务'},
  {value: 'warehouse', label: '仓库任务'},
  {value: 'production', label: '生产与设备'},
  {value: 'quality', label: '质量任务'},
  {value: 'configuration', label: '管理配置'},
  {value: 'all', label: '全部授权任务'}
];
// 经办员 drafts purchase, sales and production documents, which only the combined view lists.
export const defaultProfile = user =>
  user.role === '系统管理员'
    ? 'configuration'
    : user.role === '执行员'
      ? 'warehouse'
      : user.role === '经办员'
        ? 'all'
        : 'finance';
// UX-FLOW-01: a row is the user's own work unless its action only lets them look or wait; queues whose label never varies by role set it explicitly.
const readOnlyAction = /^(查看|等待)/;
const withActionable = row => ({
  ...row,
  actionable: row.actionable ?? (row.action === '查看交接或撤回' || !readOnlyAction.test(row.action || ''))
});
const pending = d => !['已完成', '已取消', '已作废'].includes(d.status);
const money = n => (Number(n || 0) / 100).toLocaleString('zh-CN', {minimumFractionDigits: 2, maximumFractionDigits: 2});
const moduleNames = Object.fromEntries(rawModules.map(m => [m.code, moduleDisplayName(m.code, rawModules)]));
// G-GAP-60: SEED/OUT/RECOV/ENV summaries follow their current header fields.
const identityFields = {
  SEED: ['工单', '菌株', '阶段'],
  CONT: ['装置', '期间', '主计量源'],
  OUT: ['受托方', '委外工序', '工单'],
  RECOV: ['回收物料', '来源单', '目标路线'],
  ENV: ['去向', '接收方', '分类依据'],
  STK: ['批次', '位置', '动作'],
  TANK: ['罐组', '来源罐', '目标罐'],
  WARN: ['预警类型', '物料', '范围'],
  '3PL': ['保管方', '回执编号', '货主'],
  MRB: ['批次', '处置方式', '处置数量'],
  SAMPLE: ['批次', '留样编号', '位置'],
  TRACE: ['批次', '新报告版本', '改判原因'],
  QC: ['检验类型', '批次', '样品编号'],
  BP: ['主体名称', '角色标签', '信用代码'],
  RM: ['资源名称', '资源类型', '允许物料'],
  AUTH: ['岗位', '组织范围', '规则版本'],
  EVENT: ['来源系统', '对象', '结果状态']
};
const recordSummary = d => {
  const candidates = identityFields[d.code] || [
    '批次',
    '产品',
    '物料',
    '供应商',
    '客户',
    '主体名称',
    '项目',
    '订单',
    '工单',
    ...Object.keys(d.fields || {})
  ];
  const parts = [...new Set(candidates)]
    .filter(key => d.fields?.[key] != null && String(d.fields[key]).trim())
    .slice(0, 3)
    .map(key => key + '：' + d.fields[key]);
  return parts.join(' · ') || d.result || d.source || '业务日期：' + (d.date || '待填写');
};
const docRow = (d, action = '查看与办理') => ({
  id: d.id,
  name: d.id,
  detail: recordSummary(d),
  status: d.status,
  code: d.code,
  view: 'D',
  source: d.id,
  action
});
const route = (code, tab, extra = {}) => ({
  code,
  view: 'L',
  preferences: {...(tab ? {[code + ':tab']: tab} : {}), ...extra}
});
const canAct = (user, role, operation) => user.role === role && operationAllowed(user, operation);
export const canReview = (d, user, state) =>
  ['审核员', '记账员'].includes(user.role) &&
  operationAllowed(user, 'approve') &&
  d.maker !== user.id &&
  currentApprover(state, d) === user.id; // WP-FIX ORG-02: no fixed fallback account
const periodCodes = new Set(['VOUCH', 'CLOSE', 'CO', 'ALLOC', 'WIP', 'JOINT', 'LOSS', 'VAR']);
const costCodes = new Set(['CO', 'ALLOC', 'WIP', 'JOINT', 'LOSS', 'VAR']);
const inTaskPeriod = (d, period) => !periodCodes.has(d.code) || (d.fields?.期间 || d.date?.slice(0, 7)) === period;
const inTaskWarehouse = (state, d, warehouse) => {
  if (!warehouse) return true;
  const batchIds = [
    d.fields?.批次,
    ...(d.lines || []).flatMap(line => [line.batch, line.originBatch, line.sourceBatch])
  ].filter(Boolean);
  const sourceLocations = [
    ...new Set(batchIds.map(id => state.batches.find(batch => batch.id === id)?.location).filter(Boolean))
  ];
  const declaredLocations = ['仓库', '库位', '位置', '调出位置', '调入位置', '暂存位置']
    .map(key => d.fields?.[key])
    .filter(Boolean);
  const lineLocations = (d.lines || []).map(line => line.location).filter(Boolean);
  // A transfer needs attention at both dispatch and receiving locations.
  const relevant =
    d.code === 'MOV'
      ? [
          ...sourceLocations,
          ...declaredLocations,
          ...lineLocations,
          ...(d.lines || []).map(line => line.destination).filter(Boolean)
        ]
      : d.code === 'RCV' && lineLocations.length
        ? lineLocations
        : sourceLocations.length
          ? sourceLocations
          : lineLocations.length
            ? lineLocations
            : declaredLocations;
  return relevant.includes(warehouse);
};
// Same rule as execution: VOUCH is posted by the bookkeeper, everything else by the executor, never by an approver.
// F-REC-N05/N07: the production lead countersigns a submitted recipe; after release the planner takes over affected plans.
const recipeTask = (d, user) =>
  ['待审核', '已批准'].includes(d.status) &&
  recipeCountersignBlock(d) &&
  canAct(user, '执行员', 'execute') &&
  user.id !== d.maker &&
  !approverBlock(docApprovers(d), user)
    ? '办理生产会签'
    : d.status === '已完成' &&
        d.impactAssessment?.status === '待评估' &&
        ['经办员', '执行员'].includes(user.role) &&
        operationAllowed(user, 'execute')
      ? '评估已下达批次'
      : '';
export const canExecute = (d, user) =>
  canAct(user, d.code === 'VOUCH' ? '记账员' : '执行员', 'execute') &&
  !(d.approvalPlan?.approvals || []).some(approval => approval.user === user.id);
const documentTaskRow = (d, user, noun, executeLabel, state) => {
  let action = '查看' + noun,
    view = 'D';
  if (d.status === '待审核' && canReview(d, user, state)) {
    action = '审核' + noun;
    view = 'A';
  } else if (d.status === '已批准' && canExecute(d, user)) {
    action = executeLabel;
    view = 'E';
  } else if (['草稿', '已退回'].includes(d.status) && d.maker === user.id && operationAllowed(user, 'save')) {
    action = '继续填写' + noun;
    view = 'C';
  }
  return {...docRow(d, action), view};
};
function countTaskRow(state, original, user) {
  try {
    user = requireAccess(state, user, 'read', original, 'COUNT');
  } catch {
    return null;
  }
  if (!original.countContractVersion) return documentTaskRow(original, user, '盘点单', '办理盘点', state);
  const d = countDocumentView(state, original, user),
    r = d.countBlind || {};
  if (original.productionHandoff?.stage === '已接收' || d.status === '已完成') return null;
  if (original.productionHandoff?.stage === '待成本接收') {
    const h = original.productionHandoff;
    let action = '';
    if (h.receiver === user.id) {
      try {
        requireAccess(state, user, 'execute', original, 'COSTRUN');
        if (['经办员', '执行员'].includes(user.role)) action = '接收生产实盘';
      } catch {}
    }
    if (!action && d.maker === user.id && operationAllowed(user, 'save')) action = '查看交接或撤回';
    return action
      ? {
          id: d.id,
          name: d.id,
          code: 'COUNT',
          source: d.id,
          view: 'D',
          status: d.status,
          action,
          detail: '生产实盘待成本接收'
        }
      : null;
  }
  if (
    d.status === '已批准' &&
    (original.countScope?.rows || []).some(o => ['materialLot', 'workOrder'].includes(o.sourceKind))
  )
    return user.role === '执行员' && operationAllowed(user, 'execute') && !approverBlock(docApprovers(original), user)
      ? {
          id: d.id,
          name: d.id,
          code: 'COUNT',
          source: d.id,
          view: 'D',
          status: d.status,
          action: '转交生产实盘',
          detail: '批准后转交具名成本接收人'
        }
      : null;

  if (!['草稿', '已退回'].includes(d.status)) return documentTaskRow(d, user, '盘点单', '办理盘点', state);
  let action = '';
  if (r.stage === '盲盘录入' && r.counter === user.id && operationAllowed(user, 'save')) action = '办理本人盲盘';
  else if (
    r.stage === '待实盘复核' &&
    r.reviewer === user.id &&
    user.role === '审核员' &&
    operationAllowed(user, 'approve')
  )
    action = '办理独立实盘复核';
  else if (d.maker === user.id && operationAllowed(user, 'save') && ['范围准备', '已复核'].includes(r.stage))
    action = r.stage === '范围准备' ? '准备盘点范围' : '提交已复核盘点';
  if (!action) return null;
  return {
    id: d.id,
    name: d.id,
    code: 'COUNT',
    source: d.id,
    view: 'D',
    status: d.status,
    action,
    detail: '本轮阶段：' + r.stage
  };
}
const taskGroupNames = {
  warehouse: '仓储管理',
  production: '生产管理',
  quality: '质量管理',
  finance: '财务管理',
  configuration: '管理配置'
};
export function workbenchSourceCount(state, user, profile) {
  if (!operationAllowed(user, 'read')) return 0;
  const areas = profile === 'all' ? Object.keys(taskGroupNames) : [profile];
  const groups = new Set(areas.map(area => taskGroupNames[area]));
  const docs = Object.values(state.docs || {}).filter(
    d => groups.has(groupFor(d.code)) && moduleAllowed(user, d.code)
  ).length;
  const extra = {
    finance: [
      ['invoices', 'INVMATCH'],
      ['paymentInstructions', 'FUNDS'],
      ['vouchers', 'VOUCH'],
      ['costRuns', 'COSTRUN']
    ],
    quality: [['materialReturns', 'RETQC']],
    configuration: [
      ['configuration', 'CFG'],
      ['interfaceEvents', 'OPS'],
      ['importJobs', 'MIG'],
      ['recoveryQueue', 'OPS']
    ]
  };
  const impacts =
    areas.includes('production') && moduleAllowed(user, 'PLAN')
      ? Object.values(state.docs || {}).filter(d => d.code === 'MD' && d.materialImpactAssessment).length
      : 0;
  const renewals =
    areas.includes('finance') && moduleAllowed(user, 'SUP')
      ? Object.values(state.docs || {}).filter(
          d => d.code === 'SUP' && d.renewalTask && !['已续证'].includes(d.renewalTask.status)
        ).length
      : 0;
  return (
    docs +
    impacts +
    renewals +
    areas
      .flatMap(area => extra[area] || [])
      .reduce((count, [key, code]) => count + (moduleAllowed(user, code) ? (state[key] || []).length : 0), 0)
  );
}
export function workbenchEmptyMessage({baseCount, population, search = '', warehouse = '', hidden = 0}) {
  if (population === null) return '当前账号没有任务查询权限';
  if (hidden) return `当前没有需要你办理的事项；另有 ${hidden} 项可查看，可关闭「只看我能办」`;
  if (!baseCount) return population ? '当前范围有业务对象，暂无待办理事项' : '当前授权范围尚无业务对象';
  if (search) return '没有匹配的任务，可清除关键词';
  if (warehouse) return '所选库位暂无待处理任务';
  return '当前条件暂无待处理任务';
}

// Receives the already authorized view. A card and its drawer share the same
// rows, so its count never describes a different query from the opened tasks.
export function workbenchQueues(
  state,
  user,
  profile,
  {period = '2026-09', warehouse = '', search = '', planBlock} = {}
) {
  if (profile === 'all')
    return ['finance', 'warehouse', 'production', 'quality', 'configuration'].flatMap(area =>
      workbenchQueues(state, user, area, {period, warehouse, search})
    );
  const docs = Object.values(state.docs),
    out = [];
  const add = (key, title, rows, code, description) => {
    if (moduleAllowed(user, code) && operationAllowed(user, 'read'))
      out.push({
        key,
        title,
        code,
        description,
        rows: rows.filter(r => moduleAllowed(user, r.code || code)).map(withActionable)
      });
  };
  if (profile === 'warehouse') {
    const inWarehouse = d => inTaskWarehouse(state, d, warehouse);
    const relevant = docs.filter(d => pending(d) && inWarehouse(d));
    add(
      'receipts',
      '待收货',
      relevant.filter(d => d.code === 'RCV').map(d => documentTaskRow(d, user, '收货单', '办理收货', state)),
      'RCV',
      '核对来源、批次、实收数量与入库位置'
    );
    add(
      'issues',
      '待发料',
      relevant
        .filter(d => d.code === 'ISS' && d.status !== '待领料签收')
        .map(d => documentTaskRow(d, user, '领料单', '办理发料', state)),
      'ISS',
      '按工单确认实发数量，完成后交车间领料人签收'
    );
    add(
      'outputs',
      '待完工入库',
      relevant.filter(d => d.code === 'FIN').map(d => documentTaskRow(d, user, '完工入库单', '办理入库', state)),
      'FIN',
      '承接生产报工，登记产出批次和数量'
    );
    add(
      'shipments',
      '待发货',
      relevant.filter(d => d.code === 'SHIP').map(d => documentTaskRow(d, user, '发货单', '办理发货', state)),
      'SHIP',
      '检查订单余额、质量与用途限制'
    );
    add(
      'returns',
      '待退货',
      relevant.filter(d => d.code === 'RET').map(d => documentTaskRow(d, user, '退货单', '办理退货', state)),
      'RET',
      '核对原发货、退回批次与质量状态'
    );
    add(
      'transfers',
      '调拨在途与差异',
      docs
        .filter(d => d.code === 'MOV' && ['在途', '部分接收', '差异待处理'].includes(d.status) && inWarehouse(d))
        .map(d => docRow(d, canAct(user, '执行员', 'execute') ? '接收与处理差异' : '查看调拨差异')),
      'MOV',
      '分次签收，保留未到货数量和差异依据'
    );
    add(
      'counts',
      '待盘点',
      relevant
        .filter(d => d.code === 'COUNT')
        .map(d => countTaskRow(state, d, user))
        .filter(Boolean),
      'COUNT',
      '依据盘点快照录入实盘并处理差异'
    );
    add(
      'warningTasks',
      '预警任务待认领',
      warningQueueRows(state, user, 'claim'),
      'WARN',
      '规则指定的责任人认领后交质量评审'
    ); // F-WARN-N05
    add(
      'packages',
      '周转器具在外与清洗',
      packageQueueRows(state, user, 'warehouse'),
      'PKG',
      '分次登记回收，完好件确认清洗后才可回用'
    ); // F-PKG-N05
    add(
      'environmentReceipts',
      '环保处理回执待登记',
      docs
        .filter(d => d.code === 'ENV' && d.status === '已完成' && environmentReceiptSummary(d).remaining > 0)
        .map(d => ({
          ...docRow(d, user.role === '执行员' && operationAllowed(user, 'execute') ? '登记处理回执' : '查看未回执余额'),
          view: 'D',
          status: environmentReceiptSummary(d).status,
          detail: `交接 ${environmentReceiptSummary(d).total} kg · 待回执 ${environmentReceiptSummary(d).remaining} kg`
        })),
      'ENV',
      '同一环保交接可分次登记处理回执，余额归零后再交财务承接'
    );
    // F-TANK-N06: executed tank transfers wait for an independent metering review.
    add(
      'tankReviews',
      '罐区计量待复核',
      relevant
        .filter(d => d.code === 'TANK' && d.status === '待计量复核')
        .map(d => ({
          ...docRow(
            d,
            user.role === '审核员' &&
              operationAllowed(user, 'approve') &&
              user.id !== d.maker &&
              user.id !== d.tankExecution?.executedBy
              ? '计量复核'
              : '查看计量复核'
          ),
          view: 'D'
        })),
      'TANK',
      '核对两端读数、实际移动与在管量；差异未明不记损耗'
    );
    // WP-FIX AUD-1-purchase-warehouse-7 (PUR-06, U18): a receipt whose measurement difference waits for the independent review.
    add(
      'receiptMeasurementReviews',
      '收货计量待复核',
      docs
        .filter(d => d.code === 'RCV' && d.measurementReview?.status === '待计量复核' && inWarehouse(d))
        .map(d => ({
          ...docRow(
            d,
            receiptMeasurementReviewBlock(state, d, user) || !operationAllowed(user, 'approve')
              ? '查看计量复核'
              : '计量复核'
          ),
          view: 'D',
          detail: (d.measurementReview.differences || []).map(row => row.note).join('；') || recordSummary(d)
        })),
      'RCV',
      '核对发货量、磅单净重、入罐量与实收量，确定结算量；复核前不能结算或匹配发票'
    );
    // WP-FIX AUD-1-purchase-warehouse-8 (PUR-17, U19): a count excess loss held on 1901 waits for the independent loss approval.
    add(
      'countLossApprovals',
      '盘点超定额损失待审批',
      docs
        .filter(d => d.code === 'COUNT' && d.excessLoss?.status === '待损失审批' && inWarehouse(d))
        .map(d => ({
          ...docRow(
            d,
            countLossBlock(state, d, user) || !operationAllowed(user, 'approve') ? '查看损失审批' : '损失审批'
          ),
          view: 'D',
          detail: `超定额 ${d.excessLoss.qty} kg · 定额 ${d.excessLoss.quota} kg · 1901 待处理 ${money(d.excessLoss.value)} 元`
        })),
      'COUNT',
      '判定正常或非正常损失并填写依据，批准后转出待处理财产损溢'
    );
  } else if (profile === 'quality') {
    add(
      'unloadPermits',
      '卸货前检验许可',
      docs
        .filter(d => d.code === 'QC' && d.preUnloadArrival && d.status === '待卸货许可')
        .map(d => ({
          ...docRow(
            d,
            user.role === '审核员' &&
              operationAllowed(user, 'approve') &&
              user.id !== d.maker &&
              user.id !== d.resultRecordedBy
              ? '复核卸货许可'
              : '查看来料检验'
          ),
          view: 'D',
          detail: `${(state.arrivals || []).find(row => row.id === d.preUnloadArrival)?.item || '来料'} · ${d.quality} · 来源收货 ${d.source}`
        })),
      'QC',
      '依据卸货前检验结果签发限定数量许可或拒收，实收前不产生库存'
    );
    // WP-FIX UI-02: a requested sampling plan is the named confirmer's task; everyone else can only look at it.
    add(
      'inspectionPlans',
      '取样方案待确认',
      docs
        .filter(
          d =>
            d.code === 'QC' &&
            d.inspectionPlanContractVersion === 1 &&
            ['草稿', '已退回'].includes(d.status) &&
            d.inspectionPlan?.stage === '待确认'
        )
        .map(d => {
          const request = d.inspectionPlan.request,
            named = users.find(row => row.id === request?.confirmer);
          const canConfirm =
            user.id === request?.confirmer &&
            user.role === '审核员' &&
            user.id !== d.maker &&
            operationAllowed(user, 'approve');
          return {
            ...docRow(d, canConfirm ? '确认取样方案' : '查看待确认取样方案'),
            view: 'D',
            detail: `${d.fields?.['批次'] || '检验对象'} · 第 ${d.inspectionPlan.round || 1} 轮 · 具名确认人 ${named?.name || request?.confirmer || '未指定'}`
          };
        }),
      'QC',
      '具名确认人核对检验对象、受控标准与取样依据后确认或退回方案；确认后才能交接样品'
    );
    // WP-FIX F1 review R2 (UI-02): a sample handed over in the current plan round is the named receiver's task.
    add(
      'sampleReceipts',
      '样品待接收',
      docs
        .filter(
          d =>
            d.code === 'QC' &&
            d.inspectionPlanContractVersion === 1 &&
            ['草稿', '已退回'].includes(d.status) &&
            d.inspectionPlan?.stage === '已确认'
        )
        .flatMap(d => {
          const row = (d.sampleHandoffs || []).find(
            entry => entry.planRound === d.inspectionPlan.round && entry.status !== '已作废'
          );
          if (!row || row.status === '已接收') return [];
          const named = users.find(entry => entry.id === row.receiver);
          const canReceive =
            user.id === row.receiver &&
            user.role === '执行员' &&
            user.id !== row.handedBy &&
            operationAllowed(user, 'execute');
          return [
            {
              ...docRow(d, canReceive ? '登记样品接收' : '查看待接收样品'),
              view: 'D',
              detail: `样品 ${row.sampleId} · 第 ${d.inspectionPlan.round || 1} 轮 · 交出 ${row.handedQty}${row.unit} · 待接收 ${row.balance}${row.unit} · 具名接样人 ${named?.name || row.receiver || '未指定'}`
            }
          ];
        }),
      'QC',
      '具名接样人核对封签与实物后登记实际接收数量；全部接收后才能登记检验结果'
    );
    add(
      'materialReturns',
      '线边退料复核与处置',
      (state.materialReturns || [])
        .filter(row => ['待质量复核', '不合格待处置'].includes(row.status))
        .map(row => {
          const existing = Object.values(state.docs).some(
            d => d.code === 'MRB' && d.materialReturn === row.id && !['已取消', '已作废'].includes(d.status)
          );
          const canStart =
            user.role === '经办员' &&
            moduleAllowed(user, 'MRB') &&
            ['read', 'create', 'save'].every(operation => operationAllowed(user, operation));
          const action =
            row.status === '不合格待处置'
              ? existing && moduleAllowed(user, 'MRB') && operationAllowed(user, 'read')
                ? '查看不合格品处置'
                : canStart
                  ? '发起不合格品处置'
                  : '查看不合格退料'
              : user.role === '审核员' &&
                  user.id !== row.maker &&
                  operationAllowed(user, 'approve') &&
                  moduleAllowed(user, 'QC')
                ? '复核退料质量'
                : '查看隔离批次';
          return {
            id: row.id,
            name: row.id,
            status: row.status,
            detail: row.item + ' · ' + row.qty + ' kg · 原领料 ' + row.issue,
            ...route('RETQC'),
            source: row.id,
            action
          };
        }),
      'RETQC',
      '核对原领料行与质量证据，待检先复核，不合格再发起处置'
    );
    add(
      'warningReviews',
      '预警任务待质量评审',
      warningQueueRows(state, user, 'review'),
      'WARN',
      '交复检、处置或补料；复检不延长原标签有效期'
    ); // F-WARN-N06
  } else if (profile === 'production') {
    add(
      'materialImpacts',
      '物料新版影响待接收',
      docs
        .filter(d => d.code === 'MD' && d.materialImpactAssessment)
        .flatMap(d =>
          d.materialImpactAssessment.rows
            .filter(
              row =>
                row.basis?.lifecycle?.active &&
                !row.closedObservation &&
                (!row.receipt || row.receipt.decision === '待核对')
            )
            .map(row => ({
              id: d.id + ':' + row.object,
              name: row.object,
              status: row.receipt?.decision || '待接收',
              detail: `${d.id} · 物料版本 V${d.materialImpactAssessment.publication.version}`,
              code: 'PLAN',
              view: 'D',
              source: row.object,
              action: '接收物料新版影响',
              actionable: ['经办员', '执行员'].includes(user.role)
            }))
        ),
      'PLAN',
      '逐项核对原批准版本、在制与实物来源；接收不修改原单据'
    );
    add(
      'issueReceipts',
      '领料待签收',
      docs
        .filter(d => d.code === 'ISS' && d.status === '待领料签收')
        .map(d => ({
          ...docRow(
            d,
            d.maker === user.id && user.role === '经办员' && operationAllowed(user, 'save')
              ? '核对并签收领料'
              : '查看待签收领料'
          ),
          view: 'D'
        })),
      'ISS',
      '核对仓库实发批次、数量和交接证据；签收后未投余料另行退库'
    );
    add(
      'equipment',
      '设备清洗与质量复核',
      docs
        .filter(d => d.code === 'EQ' && ['草稿', '已退回', '待审核', '已批准', '待质量复核'].includes(d.status))
        .map(d => {
          const action =
            d.status === '待质量复核' &&
            user.role === '审核员' &&
            operationAllowed(user, 'approve') &&
            user.id !== d.maker &&
            user.id !== d.cleaningAttempts?.at(-1)?.user
              ? '质量复核实际记录'
              : d.status === '待审核' && canReview(d, user, state)
                ? '审核设备作业'
                : d.status === '已批准' && user.role === '执行员' && operationAllowed(user, 'execute')
                  ? '记录清洗实际'
                  : ['草稿', '已退回'].includes(d.status) && d.maker === user.id && operationAllowed(user, 'save')
                    ? '继续设备清洗'
                    : '查看设备作业';
          return {
            ...docRow(d, action),
            view:
              action === '审核设备作业' ? 'A' : action === '记录清洗实际' ? 'E' : action === '继续设备清洗' ? 'C' : 'D'
          };
        }),
      'EQ',
      '清洗实际记录完成后由独立审核员复核设备资格'
    );
    add(
      'recipes',
      '配方会签与发布影响',
      docs.filter(d => d.code === 'REC' && recipeTask(d, user)).map(d => docRow(d, recipeTask(d, user))),
      'REC',
      '生产负责人会签换线、设备与计量能力；配方发布后逐项承接受影响的计划与工单'
    );
    add(
      'plans',
      '生产计划与设备准备',
      docs
        .filter(d => d.code === 'PLAN' && d.status === '已批准')
        .map(d => {
          const equipment = state.equipment.find(row => row.id === d.fields['设备']);
          const task = docs.find(
            row =>
              row.code === 'EQ' &&
              row.source === d.id &&
              !['已完成', '已取消', '已失效'].includes(row.status) &&
              (row.sourceSnapshot?.useRevision || 0) === (equipment?.useRevision || 0)
          );
          const canReadEquipment = moduleAllowed(user, 'EQ') && operationAllowed(user, 'read');
          // The execute page's own equipment check (route-aware; the page passes the full state, reservations included).
          const block = (planBlock || (plan => planEquipmentBlock(state, plan)))(d),
            ready = !block;
          const cleaned =
            ready || Boolean(equipment?.clean && (!equipment.lastClean || equipment.lastClean.reviewedAt));
          // EQ already owns the actionable row while its cleaning task is pending.
          if (
            !cleaned &&
            task &&
            canReadEquipment &&
            ['草稿', '已退回', '待审核', '已批准', '待质量复核'].includes(task.status)
          )
            return null;
          // Cleaned equipment that still blocks (cleaning after the planned start, a booking conflict) is shown on the plan page.
          const release = ready && canAct(user, '执行员', 'execute') && !approverBlock(docApprovers(d), user);
          const action = ready
            ? release
              ? '下达生产计划'
              : '查看已批准计划'
            : cleaned
              ? '查看已批准计划'
              : task?.status === '待质量复核'
                ? '等待设备质量复核'
                : task
                  ? '等待设备清洗'
                  : user.role === '经办员' && canReadEquipment && operationAllowed(user, 'create')
                    ? '建立设备清洗作业'
                    : '查看设备准备状态';
          return {...docRow(d, action), ...(release ? {view: 'E'} : {})};
        })
        .filter(Boolean),
      'PLAN',
      '按已发布配方与设备准备状态办理'
    );
  } else if (profile === 'configuration') {
    add(
      'config',
      '待办理配置',
      state.configuration
        .filter(r => ['草稿', '待审核', '已批准', '已退回'].includes(r.status))
        .map(r => ({
          id: r.id,
          name: r.name,
          status: r.status,
          detail: '版本 ' + r.version + ' · 生效 ' + r.effective,
          ...route('CFG', null, {'CFG:type': r.type}),
          source: r.id,
          action: '查看配置版本',
          actionable: ['草稿', '已退回'].includes(r.status)
            ? r.maker === user.id
            : r.status === '待审核'
              ? user.role === '审核员' && r.maker !== user.id
              : user.role === '系统管理员' && operationAllowed(user, 'config')
        })),
      'CFG',
      '模拟、业务批准和发布分别办理'
    );
    add(
      'integration',
      '同步异常与待查证',
      (state.interfaceEvents || [])
        .filter(r => !['已同步', '已忽略'].includes(r.status))
        .map(r => ({
          id: r.id,
          name: r.id,
          status: r.status,
          detail: r.error || r.document || r.source,
          ...route('OPS', 'interfaces'),
          action: '核对原事件',
          actionable: interfaceHandlerAllowed(state, user, r)
        })),
      'OPS',
      '失败可重试，结果未知先查原事件'
    ); // WP-FIX INT-01: the interface route's exception posts
    add(
      'imports',
      '导入与对账',
      (state.importJobs || [])
        .filter(r => r.status !== '已导入')
        .map(r => ({
          id: r.id,
          name: r.number,
          status: r.status,
          detail: r.period + ' · ' + r.cutoff,
          ...route('MIG'),
          view: 'L?source=' + encodeURIComponent(r.id),
          action: '查看导入与差异',
          actionable:
            r.status === '待审核'
              ? user.role === '审核员' && r.maker !== user.id
              : r.status === '已批准'
                ? user.role === '执行员' && r.reviewer !== user.id
                : ['草稿', '校验中', '校验失败', '已校验', '已驳回'].includes(r.status) &&
                  ['系统管理员', '经办员'].includes(user.role)
        })),
      'MIG',
      '按原始资料校验、审核与承接'
    );
    add(
      'recovery',
      '恢复待承接',
      (state.recoveryQueue || [])
        .filter(r => r.status !== '已承接')
        .map(r => ({
          id: r.id,
          name: r.number,
          status: r.status,
          detail: r.type,
          ...route('OPS', 'recovery'),
          action: '核对与承接',
          actionable:
            r.status === '待审核'
              ? user.role === '审核员' && r.preparer !== user.id
              : r.status === '已批准'
                ? user.role === '执行员' && r.reviewer !== user.id
                : ['经办员', '记账员'].includes(user.role)
        })),
      'OPS',
      '核对已发生事实及当前账簿余额'
    );
  } else {
    add(
      'supplierRenewals',
      '供应商续证待办',
      docs
        .filter(
          d =>
            d.code === 'SUP' &&
            d.renewalTask &&
            !['已续证'].includes(d.renewalTask.status) &&
            ['经办员', '执行员'].includes(user.role) &&
            recordAllowed(state, user, d)
        )
        .map(d => ({
          id: d.id,
          name: d.fields?.['供应商'] || d.id,
          status: d.renewalTask.status,
          detail: `到期 ${d.renewalTask.expiry} · 受影响订单 ${d.renewalTask.affectedOrders.length} 项`,
          code: 'SUP',
          view: 'D',
          source: d.id,
          action: d.renewalTask.received ? '跟踪续证资料' : '接收续证任务'
        })),
      'SUP',
      '按原到期事件接收续证资料并查看受影响未完订单；新版本批准发布前原门禁不解除'
    );
    add(
      'invoiceExceptions',
      '采购发票价税差异待处理',
      (state.purchaseMatchExceptions || [])
        .filter(row => row.status === '待差异处理' && recordAllowed(state, user, state.docs[row.source]))
        .map(row => ({
          id: row.id,
          name: state.invoices.find(i => i.id === row.invoice)?.number || row.invoice,
          status: row.status,
          detail:
            row.supplier +
            ' · ' +
            row.differences.length +
            '条价税差异 · 当前容差 ' +
            (row.tolerance ?? 0) / 100 +
            ' 元',
          ...route('INVMATCH', 'exceptions'),
          source: row.id,
          action: '查看待处理差异',
          actionable: user.role === '审核员' && row.maker !== user.id && operationAllowed(user, 'approve')
        })),
      'INVMATCH',
      '未配置容差按零容差处理；差异不自动过账，须保留发票、结算或实收暂估依据'
    );
    add(
      'invoices',
      '采购发票待匹配',
      state.invoices
        .filter(
          i =>
            !['差异待处理', '已作废'].includes(i.status) &&
            i.lines.some(l => l.qty - l.matched - (l.unmatchedCredited || 0) > 0.0000001)
        )
        .map(i => ({
          id: i.id,
          name: i.number,
          status: i.status,
          detail: i.supplier + ' · 价税合计 ' + money(i.total) + ' 元',
          ...route('INVMATCH', 'invoice'),
          source: i.id,
          action:
            ['经办员', '执行员'].includes(user.role) && operationAllowed(user, 'execute')
              ? '匹配实收来源'
              : '查看发票匹配'
        })),
      'INVMATCH',
      '部分和多对多匹配，数量与计价分别核对'
    );
    add(
      'estimates',
      '实收未票',
      purchaseReceiptRows(state)
        .filter(r => r.remaining > 0)
        .map(r => ({
          id: r.id,
          name: r.receipt + ' · ' + r.line,
          status: r.quality,
          detail: r.item + ' · 未票 ' + r.remaining + ' kg · 暂估 ' + money(r.openValue) + ' 元',
          ...route('INVMATCH', 'receipts'),
          source: r.id,
          action: '核对未票来源',
          actionable: ['经办员', '执行员'].includes(user.role) && operationAllowed(user, 'execute')
        })),
      'INVMATCH',
      '按实收来源核对暂估和未开票量'
    );
    add(
      'bank',
      '付款结果待查证',
      [
        ...(state.paymentInstructions || [])
          .filter(r => ['结果未知', '已发送'].includes(r.status))
          .map(r => ({
            id: r.id,
            name: r.number,
            status: r.status,
            detail: r.party + ' · ' + money(r.amount) + ' 元',
            ...route('FUNDS', 'payments'),
            source: r.id,
            action:
              canAct(user, '执行员', 'execute') &&
              !approverBlock([r.reviewer, ...docApprovers(state.docs[r.source])], user) &&
              r.maker !== user.id
                ? '查询原付款指令'
                : '查看付款指令'
          })),
        ...(state.bankConflicts || [])
          .filter(c => c.status === '待核对')
          .map(c => ({
            id: c.id,
            name: c.number,
            status: '回执矛盾',
            detail: c.original + '后又收到' + c.result + '回执 · ' + money(c.amount) + ' 元',
            ...route('FUNDS', 'payments'),
            source: c.instruction,
            action: user.role === '审核员' && operationAllowed(user, 'approve') ? '核对矛盾回执' : '查看矛盾回执'
          }))
      ],
      'FUNDS',
      '结果未知先查原指令；矛盾回执按原始银行凭据独立核对'
    );
    // F-3PL-N06: outside stock waits for the three-way reconciliation of the finance reviewer.
    add(
      'externalReconciliations',
      '外仓待三方对账',
      docs
        .filter(d => d.code === '3PL' && ['待三方对账', '差异待盘点'].includes(d.status))
        .map(d => ({
          ...docRow(
            d,
            d.status === '待三方对账' &&
              user.role === '记账员' &&
              operationAllowed(user, 'approve') &&
              user.id !== d.maker &&
              user.id !== d.externalExecution?.executedBy
              ? '三方对账'
              : '查看外仓对账'
          ),
          view: 'D'
        })),
      '3PL',
      '系统账面、第三方对账与抽盘三方核对；差异交盘点'
    );
    add(
      'outsourcingAccounting',
      '委外加工费应付待对账',
      docs
        .filter(
          d =>
            d.code === 'OUT' &&
            d.status === '已完成' &&
            Number(d.fields?.['加工费'] || 0) > 0 &&
            d.outsourcingAccounting?.status !== '已确认'
        )
        .map(d => ({
          ...docRow(
            d,
            operationAllowed(user, 'approve') && canIndependentlyAccount(d, user, [d.outsourcingExecution?.by])
              ? '确认加工费应付'
              : '查看委外应付'
          ),
          view: 'D',
          status: d.outsourcingAccounting?.status || '待确认',
          detail: `${d.outsourcingExecution?.payable || '既有应付待核对'} · ${Number(d.fields['加工费']).toFixed(2)} CNY`
        })),
      'OUT',
      '只承接执行时已生成的加工费应付，不新增应付或改变材料成本'
    );
    add(
      'environmentAccounting',
      '环保费用待财务承接',
      docs
        .filter(
          d =>
            d.code === 'ENV' &&
            d.status === '已完成' &&
            Number(d.fields?.['处理费用'] || 0) > 0 &&
            d.environmentFinancial?.status !== '已确认'
        )
        .map(d => {
          const receipt = environmentReceiptSummary(d),
            actors = [d.environmentExecution?.by, ...(d.environmentReceipt?.receipts || []).map(row => row.by)];
          return {
            ...docRow(
              d,
              operationAllowed(user, 'approve') &&
                canIndependentlyAccount(d, user, actors) &&
                receipt.status === '已结清'
                ? '确认环保费用承接'
                : '查看环保费用依据'
            ),
            view: 'D',
            status: d.environmentFinancial?.status || receipt.status,
            detail: `${d.environmentExecution?.payable || '既有应付待核对'} · 回执 ${receipt.received}/${receipt.total} kg`
          };
        }),
      'ENV',
      '处理回执结清后独立确认既有期间费用与应付，不二次过账'
    );
    add(
      'jointCountersigns',
      '联副产财务会签',
      docs
        .filter(d => d.code === 'JOINT' && d.status === '已批准' && !d.jointCountersign?.confirmations?.['财务'])
        .map(d => ({
          ...docRow(
            d,
            user.role === '记账员' &&
              operationAllowed(user, 'approve') &&
              d.maker !== user.id &&
              !docApprovers(d).includes(user.id)
              ? '确认财务分配依据'
              : '查看共同确认'
          ),
          view: 'D',
          status: '待财务确认',
          detail: `${d.fields?.['工单'] || d.id} · 同一冻结版本工艺与财务共同确认`
        })),
      'JOINT',
      '独立记账岗位核对联副产分类、售价与分配依据'
    );
    add(
      'cashFlowAllocations',
      '现金流分类待登记',
      docs
        .filter(d => d.code === 'CASH' && d.status === '已完成' && !d.cashFlowAllocation)
        .map(d => ({
          ...docRow(
            d,
            user.role === '记账员' &&
              operationAllowed(user, 'approve') &&
              d.maker !== user.id &&
              !docApprovers(d).includes(user.id)
              ? '登记现金流分类'
              : '查看现金流依据'
          ),
          view: 'D',
          status: '待分类',
          detail: `${d.fields?.['来源单'] || d.id} · 仅承接实际资金流水，不生成资金事实或凭证`
        })),
      'CASH',
      '独立记账岗位办理全额现金流分类、内部划转配对及既有汇差引用'
    );
    add(
      'vouchers',
      '凭证处理',
      state.vouchers
        .filter(v => v.period === period && !['已记账', '已作废'].includes(v.status))
        .map(v => ({
          id: v.id,
          name: v.id,
          status: v.status,
          detail: v.type + ' · ' + (v.source || ''),
          code: 'VOUCH',
          view: 'Q',
          source: v.id,
          action:
            v.status === '待审核' && user.role === '审核员' && v.maker !== user.id && operationAllowed(user, 'approve')
              ? '审核凭证'
              : v.status === '已审核' && user.role === '记账员' && operationAllowed(user, 'post')
                ? '记账凭证'
                : '查看凭证'
        })),
      'VOUCH',
      '按实际凭证状态办理'
    );
    add(
      'production-counts',
      '生产实盘待接收',
      Object.values(state.docs)
        .filter(
          d =>
            d.code === 'COUNT' &&
            d.productionHandoff?.stage === '待成本接收' &&
            d.productionHandoff.receiver === user.id
        )
        .map(d => countTaskRow(state, d, user))
        .filter(Boolean),
      'COSTRUN',
      '核对独立实盘后明确接收成本来源'
    );
    add(
      'cost',
      '成本待处理',
      costObjectStatus(state, period)
        .filter(r => !r.ready)
        .map(r => ({
          id: r.id,
          name: r.id,
          status: '待处理',
          detail: r.reason,
          ...route('COSTRUN', 'objects', {'COSTRUN:period': period}),
          source: r.id,
          action:
            ['经办员', '执行员'].includes(user.role) && operationAllowed(user, 'execute')
              ? '检查与试算'
              : '查看成本缺项'
        })),
      'COSTRUN',
      '检查领料、实投、加工费用和完工计价'
    );
    add(
      'costReview',
      '成本结果待复核与确认',
      [
        ...(state.costRuns || [])
          .filter(
            r =>
              r.period === period &&
              r.status === '已试算' &&
              state.docs[r.source]?.status !== '已取消' &&
              recordAllowed(state, user, state.docs[r.source] || r)
          )
          .map(r => ({
            id: r.id,
            name: r.id,
            status: r.review ? '已复核待确认' : '待复核',
            detail: r.order + ' · 完工成本 ' + money(r.result.finished) + ' 元',
            ...route('COSTRUN', 'versions', {'COSTRUN:period': period}),
            source: r.id,
            action:
              !r.review && canAct(user, '审核员', 'approve') && r.maker !== user.id
                ? '复核成本结果'
                : r.review &&
                    canAct(user, '执行员', 'execute') &&
                    state.docs[r.source]?.approval === '已批准' &&
                    !approverBlock(docApprovers(state.docs[r.source]), user) &&
                    r.review.reviewer !== user.id
                  ? '确认成本'
                  : '查看试算版本'
          })),
        ...(state.monthlyValuations || [])
          .filter(r => r.period === period && r.status === '已试算' && recordAllowed(state, user, r))
          .map(r => ({
            id: r.id,
            name: r.item + ' 月末计价',
            status: r.review ? '已复核待确认' : '待复核',
            detail: '计价池 ' + money(r.amount) + ' 元',
            ...route('COSTRUN', 'monthly', {'COSTRUN:period': period}),
            source: r.id,
            action:
              !r.review && canAct(user, '审核员', 'approve') && r.maker !== user.id
                ? '复核计价结果'
                : r.review && canAct(user, '执行员', 'execute') && !approverBlock(r.review.reviewer, user)
                  ? '确认存货计价'
                  : '查看计价版本'
          }))
      ],
      'COSTRUN',
      '试算结果经独立成本复核后由执行员确认'
    );
    add(
      'clearingReversals',
      '应收核销冲回',
      (state.clearingReversals || [])
        .filter(r => ['待审核', '已批准'].includes(r.status) && recordAllowed(state, user, r))
        .map(r => ({
          id: r.id,
          name: r.id,
          status: r.status,
          detail: r.customer + ' · ' + money(r.amount) + ' 元',
          ...route('FUNDS', 'reversals'),
          source: r.id,
          action:
            r.status === '待审核' && canAct(user, '审核员', 'approve') && r.maker !== user.id
              ? '复核冲回申请'
              : r.status === '已批准' &&
                  canAct(user, '执行员', 'execute') &&
                  !approverBlock(r.reviewer, user) &&
                  r.maker !== user.id
                ? '执行冲回'
                : '查看冲回申请'
        })),
      'FUNDS',
      '原核销保留，批准后执行关联冲回凭证'
    );
    add(
      'deposits',
      '器具押金待核销',
      packageQueueRows(state, user, 'finance'),
      'PKG',
      '退款交收付款管理独立审批执行，扣款不超押金余额'
    ); // F-PKG-N06
    add(
      'closing',
      '月结待处理',
      closingChecks(state, {period, org: user.scope || state.organization})
        .filter(r => !r.ok)
        .map(r => ({
          id: r.id,
          name: r.name,
          status: r.status,
          detail: r.detail,
          ...route('CLOSE', null, {'CLOSE:period': period}),
          source: r.id,
          action: '查看月结检查',
          actionable: user.role === '记账员'
        })),
      'CLOSE',
      '检查未通过的具体原因'
    );
  }
  return out.map(q => ({
    ...q,
    rows: q.rows.filter(
      r => !search || [q.title, r.name, r.detail, r.status].join(' ').toLowerCase().includes(search.toLowerCase())
    )
  }));
}

export function unifiedWorkbenchTasks(state, user, profile, filters = {}) {
  const queues = workbenchQueues(state, user, profile, filters);
  const exceptionQueues = new Set(['bank', 'integration', 'recovery']);
  const dailyOrder = {
    estimates: 10,
    invoices: 20,
    receipts: 25,
    issues: 25,
    issueReceipts: 26,
    outputs: 25,
    shipments: 25,
    returns: 25,
    cost: 30,
    vouchers: 40
  };
  const result = queues.flatMap(queue =>
    queue.rows.map(row => ({
      ...row,
      category: queue.title,
      unit: queue.key === 'invoices' || queue.key === 'vouchers' ? '张' : queue.key === 'estimates' ? '条' : '项',
      taskStage: exceptionQueues.has(queue.key) ? '异常查证' : queue.key === 'closing' ? '月结检查' : '日常办理',
      taskOrder: exceptionQueues.has(queue.key) ? 0 : queue.key === 'closing' ? 100 : (dailyOrder[queue.key] ?? 25)
    }))
  );
  const seen = new Set(result.map(row => row.code + ':' + row.id));
  const area = {
    finance: '财务管理',
    warehouse: '仓储管理',
    production: '生产管理',
    quality: '质量管理',
    configuration: '管理配置'
  }[profile];
  for (const original of Object.values(state.docs)) {
    const d = original.code === 'COUNT' ? countDocumentView(state, original, user) : original;
    if (
      !pending(d) ||
      !moduleAllowed(user, d.code) ||
      !operationAllowed(user, 'read') ||
      (area && groupFor(d.code) !== area)
    )
      continue;
    if (!inTaskPeriod(d, filters.period || '2026-09')) continue;
    if (
      (profile === 'warehouse' || (profile === 'all' && groupFor(d.code) === '仓储管理')) &&
      !inTaskWarehouse(state, d, filters.warehouse)
    )
      continue;
    if (d.code === 'PLAN' && result.some(row => row.code === 'EQ' && state.docs[row.id]?.source === d.id)) continue;
    if (
      filters.search &&
      !`${d.id} ${JSON.stringify(d.fields)} ${d.status}`.toLowerCase().includes(filters.search.toLowerCase())
    )
      continue;
    if (seen.has(d.code + ':' + d.id)) continue;
    if (d.code === 'COUNT' && d.countContractVersion) {
      const row = countTaskRow(state, d, user);
      if (row)
        result.push({...withActionable(row), category: '盘点交接', unit: '张', taskStage: '日常办理', taskOrder: 25});
      continue;
    }
    const actionable =
      (d.status === '待审核' && canReview(d, user, state)) ||
      (d.status === '已批准' && canExecute(d, user)) ||
      (d.code === 'ISS' &&
        d.status === '待领料签收' &&
        d.maker === user.id &&
        user.role === '经办员' &&
        operationAllowed(user, 'save')) ||
      (d.code === 'EQ' &&
        d.status === '待质量复核' &&
        user.role === '审核员' &&
        operationAllowed(user, 'approve') &&
        user.id !== d.maker &&
        user.id !== d.cleaningAttempts?.at(-1)?.user) ||
      (d.code === 'MRB' &&
        d.status === '待关闭复核' &&
        user.role === '审核员' &&
        operationAllowed(user, 'approve') &&
        user.id !== d.maker &&
        user.id !== d.dispositionExecution?.executedBy) ||
      (['草稿', '已退回'].includes(d.status) && d.maker === user.id && operationAllowed(user, 'save'));
    if (!actionable) continue;
    const view =
      (d.code === 'EQ' && d.status === '待质量复核') ||
      (d.code === 'ISS' && d.status === '待领料签收') ||
      (d.code === 'MRB' && d.status === '待关闭复核')
        ? 'D'
        : d.status === '待审核'
          ? 'A'
          : d.status === '已批准'
            ? 'E'
            : 'C';
    const name = moduleNames[d.code] || d.code;
    const action =
      d.code === 'EQ' && d.status === '待质量复核'
        ? '质量复核设备作业'
        : d.code === 'ISS' && d.status === '待领料签收'
          ? '核对并签收领料'
          : d.code === 'MRB' && d.status === '待关闭复核'
            ? '复核质量处置关闭'
            : d.status === '待审核'
              ? '审核' + name
              : d.status === '已批准'
                ? '办理' + name
                : '继续编辑' + name;
    const isClose = d.code === 'CLOSE';
    result.push({
      ...docRow(d, action),
      actionable: true,
      view,
      category: name,
      unit: '张',
      taskStage: isClose ? '月结检查' : '日常办理',
      taskOrder: isClose ? 100 : d.code === 'VOUCH' ? 40 : costCodes.has(d.code) ? 30 : 25
    });
    seen.add(d.code + ':' + d.id);
  }
  return result.sort((a, b) => a.taskOrder - b.taskOrder);
}

export function openWorkbenchTask(task, navigate) {
  if (task.targetCode && task.targetId) {
    navigate(task.targetCode, task.targetView || 'D', task.targetId);
    return;
  }
  for (const [key, value] of Object.entries(task.preferences || {}))
    writeJSON(sessionStore, 'cb-erp-view-v13:' + key, value);
  const view = task.view || 'L';
  const recordView = ['D', 'E', 'A', 'C'].includes(view);
  const selected =
    task.source && !recordView ? (view.includes('?') ? '&' : '?') + 'source=' + encodeURIComponent(task.source) : '';
  navigate(task.code, view + selected, recordView ? task.source : undefined);
}
