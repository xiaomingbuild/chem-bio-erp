import {pendingInvoiceTax, pendingReturnSettlements} from './sales.mjs';
import {goodsInTransitBalance} from './sales-goods-in-transit.mjs';
import {cashFlowRows} from './ledger-query.mjs';
import {code} from './ledger-query.mjs';
import {journalLines} from './ledger-query.mjs';
import {ledgerSummary} from './ledger-query.mjs';
import {reportValues} from './ledger-query.mjs';
import {sum} from './ledger-query.mjs';
import {monthlyValuationStatus} from './monthly-valuation.mjs';
import {requireAccess, visibleState} from './authorization.mjs';
import {
  copy,
  requireThat as check,
  cents,
  nextId,
  periodOf,
  journal,
  audit,
  assertPeriod,
  notApprover,
  docApprovers
} from './core.mjs';
import {costObjectStatus, materialPosition} from './production.mjs';
import {stockAt} from './inventory.mjs';
import {ruleAt} from './configuration.mjs';
import {reconciliationCloseCheck} from './bank-reconciliation.mjs';
import {inventoryProvisionAt} from './inventory-impairment.mjs';
import {requirePeriodReopen} from './finance-policy.mjs'; // WP-FIX CST-11 (Q11)

export function reportTemplate(s, {period = '2026-09', org = s.organization} = {}) {
  const date = new Date(Date.UTC(Number(period.slice(0, 4)), Number(period.slice(5, 7)), 0)).toISOString().slice(0, 10),
    rule = ruleAt(s, 'template', 'LEDGER', date, org);
  const configured = s.configuration.some(r => r.type === 'template' && r.key === 'LEDGER' && r.org === org);
  return {
    id: rule?.id || 'SIM-REPORT-DEFAULT',
    version: rule?.version || 1,
    date,
    content: copy(
      rule?.content || {title: '示例化工生物财务报表', columns: ['项目', '金额'], footer: '编制 / 复核 / 日期'}
    ),
    error: configured && !rule ? '本期没有有效财务报表模板，请发布适用版本后生成报表' : ''
  };
}
export function receivablesAt(s, period, org = s.organization) {
  return s.receivables
    .filter(a => a.org === org && periodOf(a.date || s.docs[a.source]?.date) <= period)
    .map(a => {
      const futureTax = sum(
        (s.salesInvoices || []).filter(i => i.period > period).flatMap(i => i.lines.filter(l => l.receivable === a.id)),
        'tax'
      );
      const futureCredits = sum(
        (s.salesAdjustments || []).filter(e => e.receivable === a.id && e.period > period),
        'gross'
      );
      const matched = (s.cashMatches || [])
        .filter(m => m.receivable === a.id && m.period <= period)
        .reduce(
          (n, m) =>
            n +
            m.amount -
            sum(
              (m.reversals || []).filter(r => r.period <= period),
              'amount'
            ),
          0
        );
      const type = a.typeEvents?.filter(e => e.period <= period).at(-1)?.type || a.initialType || a.type;
      return {
        ...a,
        type,
        amount: a.amount - futureTax + futureCredits,
        open: a.amount - futureTax + futureCredits - matched
      };
    });
}

export function auxiliarySummary(s, options = {}) {
  const period = options.period || '2026-09',
    org = options.org || s.organization,
    by = new Map(),
    dimension = options.dimension || 'aux';
  const accumulate = (l, opening) => {
    if (options.account && !code(l.account).startsWith(options.account)) return;
    const value = l[dimension] || '未指定',
      key = code(l.account) + ':' + value;
    if (!by.has(key)) by.set(key, {id: key, account: l.account, auxiliary: value, opening: 0, debit: 0, credit: 0});
    const r = by.get(key);
    if (opening) r.opening += l.debit - l.credit;
    else {
      r.debit += l.debit;
      r.credit += l.credit;
    }
  };
  for (const l of s.openingLedger.filter(l => l.org === org)) accumulate(l, true);
  for (const l of journalLines(s, {...options, period, org})) accumulate(l, l.period < period);
  return [...by.values()].map(r => ({...r, ending: r.opening + r.debit - r.credit}));
}
export function ledgerDetails(s, options = {}) {
  const period = options.period || '2026-09',
    org = options.org || s.organization,
    dimension = options.dimension || 'aux';
  const matches = l =>
    (!options.account || code(l.account).startsWith(options.account)) &&
    (!options.auxiliary || (l[dimension] || '未指定') === options.auxiliary);
  const previous = journalLines(s, {...options, period, org}).filter(l => l.period < period && matches(l));
  let balance =
    s.openingLedger.filter(l => l.org === org && matches(l)).reduce((n, l) => n + l.debit - l.credit, 0) +
    previous.reduce((n, l) => n + l.debit - l.credit, 0);
  const result = [{id: 'OPEN', date: period + '-01', summary: '期初余额', debit: 0, credit: 0, balance}];
  for (const l of journalLines(s, {...options, period, org})
    .filter(l => l.period === period && matches(l))
    .sort((a, b) => a.date.localeCompare(b.date) || a.id.localeCompare(b.id))) {
    balance += l.debit - l.credit;
    result.push({...l, balance});
  }
  return result;
}

export function reconcileSubledgers(s, {period = '2026-09', org = s.organization, includeUnposted = false} = {}) {
  const rows = ledgerSummary(s, {period, org, includeUnposted}),
    balance = prefix => rows.filter(r => r.id.startsWith(prefix)).reduce((n, r) => n + r.ending, 0);
  const stock = stockAt(s, period, org),
    fg = b => b.account?.startsWith('1405');
  const allAR = receivablesAt(s, period, org),
    assets = s.assetCards.filter(
      a => a.org === org && (a.status === '在用' || (a.status === '已处置' && a.disposedPeriod > period))
    );
  const work = Object.entries(s.workOrders)
    .filter(([id]) => s.docs[id]?.org === org)
    .reduce((n, [id, w]) => {
      const latest = s.costRuns.filter(r => r.order === id && r.status === '已确认' && r.period <= period).at(-1);
      const adjustments = sum(
        s.valueEvents.filter(
          e =>
            e.order === id &&
            e.kind !== 'order' &&
            e.period <= period &&
            e.subsequentCostAdjustment &&
            e.costVersion === latest?.id
        ),
        'amount'
      );
      return (
        n +
        materialPosition(s, id, period).material +
        sum(
          s.costs.filter(c => c.order === id && c.type === '费用分配' && c.period <= period),
          'amount'
        ) -
        (latest?.result.finished || 0) -
        adjustments
      );
    }, 0);
  const funds = s.funds.filter(f => f.org === org && periodOf(f.date || s.docs[f.source]?.date) <= period);
  const within = r => r.org === org && periodOf(r.date || s.docs[r.source]?.date) <= period;
  const payments = (s.paymentMatches || []).filter(m => periodOf(m.date) <= period);
  const payables = s.payables.filter(within).map(p => ({
    ...p,
    open:
      p.amount -
      sum(
        s.invoiceMatches.filter(m => m.invoice === p.invoiceId && m.period > period),
        'gross'
      ) +
      sum(
        (s.purchaseCredits || []).filter(c => c.invoice === p.invoiceId && c.match && c.period > period),
        'gross'
      ) -
      payments
        .filter(m => m.payable === p.id)
        .reduce(
          (n, m) =>
            n +
            m.amount -
            sum(
              (m.reversals || []).filter(r => r.period <= period),
              'amount'
            ),
          0
        )
  }));
  const estimates = s.estimates.filter(within).map(e => ({
    ...e,
    open:
      e.amount -
      sum(
        s.invoiceMatches.filter(m => m.receipt === e.source && m.period <= period),
        'provisional'
      ) +
      sum(
        (s.purchaseCredits || []).filter(c => c.receipt === e.source && c.period <= period),
        'provisional'
      ) -
      sum(
        (s.purchaseReturns || []).filter(r => r.receipt === e.source && r.period <= period),
        'provisional'
      ) -
      sum(
        (e.settlements || []).filter(r => r.period <= period),
        'amount'
      )
  }));
  const prepays = s.prepayments.filter(within).map(p => ({
    ...p,
    open:
      p.amount -
      sum(
        payments.filter(m => m.prepayment === p.id),
        'amount'
      )
  }));
  const futureAssetEvents = s.assetEvents.filter(e => e.org === org && e.period > period);
  const assetOriginal =
    sum(assets, 'original') -
    sum(
      futureAssetEvents.filter(e => ['转固', '原值调整'].includes(e.type)),
      'amount'
    );
  const assetDepreciation =
    sum(assets, 'depreciation') -
    sum(
      futureAssetEvents.filter(e => e.type === '折旧'),
      'amount'
    );
  const assetImpairment =
    sum(assets, 'impairment') -
    sum(
      futureAssetEvents.filter(e => e.type === '减值'),
      'amount'
    );
  const definitions = [
    [
      '1403',
      '原材料',
      sum(
        stock.filter(b => !fg(b)),
        'cost'
      ),
      1,
      'STK'
    ],
    ['1405', '库存商品', sum(stock.filter(fg), 'cost'), 1, 'STK'],
    [
      '1409',
      '存货跌价准备',
      stock.reduce((total, batch) => total + inventoryProvisionAt(s, batch.id, period), 0),
      -1,
      'STOCKOPS'
    ],
    ['5001', '生产成本', work, 1, 'WIP'],
    ['2202', '采购应付及暂估', sum(payables, 'open') + sum(estimates, 'open'), -1, 'AP'],
    [
      '1122',
      '应收账款',
      sum(
        allAR.filter(a => a.type === '无条件应收'),
        'open'
      ) + pendingInvoiceTax(s, {org, period}),
      1,
      'AR'
    ], // WP-FIX SAL-09: tax invoiced before revenue recognition
    [
      '1131',
      '合同资产',
      sum(
        allAR.filter(a => a.type !== '无条件应收'),
        'open'
      ),
      1,
      'AR'
    ], // WP-FIX AUD-1-sales-finance-cost-2 (SAL-16, U36): contract assets reconcile again
    ['1123', '预付账款', sum(prepays, 'open'), 1, 'PAY'],
    [
      '122101',
      '待核对客户退款',
      sum(
        (s.paymentInstructions || []).filter(
          i =>
            i.org === org &&
            i.kind === '退款' &&
            i.status === '成功' &&
            (i.paymentPeriod || i.period) <= period &&
            (!i.refundDate || periodOf(i.refundDate) > period) &&
            i.refundStatus
        ),
        'amount'
      ),
      1,
      'FUNDS'
    ],
    [
      '2203',
      '合同负债',
      funds.reduce(
        (n, f) =>
          n +
          f.amount -
          sum(
            (s.paymentInstructions || []).filter(
              i =>
                i.kind === '退款' &&
                i.fund === f.id &&
                i.status === '成功' &&
                i.refundStatus !== '待处理' &&
                periodOf(i.refundDate || i.paymentDate || i.date) <= period
            ),
            'amount'
          ) -
          (s.cashMatches || [])
            .filter(m => m.fund === f.id && m.period <= period)
            .reduce(
              (n, m) =>
                n +
                m.amount -
                sum(
                  (m.reversals || []).filter(r => r.period <= period),
                  'amount'
                ),
              0
            ),
        0
      ),
      -1,
      'CREDIT'
    ],
    ['1601', '固定资产原值', assetOriginal, 1, 'FA'],
    ['1602', '累计折旧', assetDepreciation, -1, 'FA'],
    ['1603', '减值准备', assetImpairment, -1, 'FA']
  ];
  definitions.push(['1406', '发出商品', goodsInTransitBalance(s, {org, period}), 1, 'SHIP']); // WP-FIX SAL-07
  definitions.push(['122102', '损失残值与赔偿待收', sum((s.lossClaims || []).filter(within), 'open'), 1, 'LOSS']);
  definitions.push([
    '1604',
    '在建工程',
    (s.capitalProjects || [])
      .filter(p => p.org === org && periodOf(p.date) <= period)
      .reduce(
        (n, p) =>
          n +
          p.open -
          sum(
            (s.capitalProjectEvents || []).filter(e => e.project === p.id && e.period > period && !e.openingEvidence),
            'amount'
          ),
        0
      ),
    1,
    'ASSETS'
  ]);
  return definitions.map(([account, name, subledger, sign, route]) => {
    const ledger = balance(account) * sign,
      pending = s.vouchers
        .filter(
          v =>
            v.org === org &&
            v.period <= period &&
            v.status !== '已记账' &&
            v.status !== '已作废' &&
            v.lines.some(l => code(l.account).startsWith(account))
        )
        .map(v => v.id);
    return {id: account, name, subledger, ledger, difference: subledger - ledger, pending: pending.join('、'), route};
  });
}
export function closingChecks(s, {period = '2026-09', org = s.organization, includeTransfer = true} = {}) {
  const results = [],
    add = (id, name, ok, detail, route, source) =>
      results.push({id, name, ok, status: ok ? '通过' : '待处理', detail, route, source});
  const opening = s.openingPeriod || '2026-09',
    monthIndex = value => Number(value.slice(0, 4)) * 12 + Number(value.slice(5, 7)) - 1,
    monthLabel = value =>
      String(Math.floor(value / 12)).padStart(4, '0') + '-' + String((value % 12) + 1).padStart(2, '0');
  const priorOpen = [];
  if (period >= opening)
    for (let month = monthIndex(opening); month < monthIndex(period); month++) {
      const label = monthLabel(month);
      if (!s.periods[label]?.closed) priorOpen.push(label);
    }
  add(
    'openingPeriod',
    '账簿启用期间',
    period >= opening,
    period >= opening ? '本期不早于账簿启用期间 ' + opening : '账簿自 ' + opening + ' 启用，不可关闭 ' + period,
    'CLOSE'
  );
  add(
    'priorPeriods',
    '前期关账顺序',
    !priorOpen.length,
    priorOpen.length ? '先关闭 ' + priorOpen.join('、') : '此前期间已依次关闭',
    'CLOSE'
  );
  const pendingImports = (s.importJobs || []).filter(
    j => j.org === org && j.period <= period && ['待审核', '已批准'].includes(j.status)
  );
  add(
    'imports',
    '期初导入作业',
    !pendingImports.length,
    pendingImports.map(j => j.number + ' ' + j.status).join('；') || '无待审核或已批准未执行导入',
    'MIG'
  );
  const missingOpeningSources = s.estimates.filter(
    e =>
      e.org === org &&
      e.importJob &&
      e.open > 0 &&
      !s.docs[e.source] &&
      !(s.openingReceipts || []).some(r => r.id === e.source)
  );
  add(
    'openingSources',
    '期初暂估来源',
    !missingOpeningSources.length,
    missingOpeningSources.map(e => e.legacyKey || e.id).join('、') || '期初未清暂估均有办理来源',
    'MIG'
  );
  const p = s.periods[period] || {};
  add(
    'quantity',
    '数量截止',
    !!p.quantity,
    p.quantity ? '本期实物移动已截止' : '先核对未完成的实物作业并截止数量',
    'CLOSE'
  );
  const pendingAssets = [...(s.assetRequests || []), ...(s.capitalProjects || [])].filter(
    r => r.org === org && r.period <= period && ['待审核', '已批准'].includes(r.status)
  );
  add(
    'assetChanges',
    '资产采购与变动',
    !pendingAssets.length,
    pendingAssets.map(r => r.id + ' ' + r.status).join('；') || '无未完成资产采购或变动',
    'ASSETS'
  );
  const orderChanges = (s.orderChanges || []).filter(
    r => r.org === org && r.period <= period && ['待审核', '已批准'].includes(r.status)
  );
  add(
    'orderChanges',
    '订单变更办理',
    !orderChanges.length,
    orderChanges.map(r => r.order + ' ' + r.kind + ' ' + r.status).join('；') || '无未完成订单变更',
    orderChanges[0] ? s.docs[orderChanges[0].order]?.code : 'PO',
    orderChanges[0]?.order
  );
  const otherStock = (s.otherStock || []).filter(
    r => r.org === org && r.period <= period && ['待审核', '已批准'].includes(r.status)
  );
  add(
    'otherStock',
    '其他收发办理',
    !otherStock.length,
    otherStock.map(r => r.id + ' ' + r.purpose + ' ' + r.status).join('；') || '无未完成其他收发',
    'STOCKOPS'
  );
  const impairment = (s.inventoryImpairmentAssessments || []).filter(
    r => r.org === org && r.period <= period && ['待审核', '已批准'].includes(r.status)
  );
  add(
    'inventoryImpairment',
    '存货跌价评估',
    !impairment.length,
    impairment.map(r => r.number + ' ' + r.status).join('；') || '无未完成存货跌价评估',
    'STOCKOPS',
    impairment[0]?.id
  );
  // Quantity cutoff: unexecuted movements, material issued but not signed by the workshop, goods
  // waiting at the gate for an unload permit, and shipments waiting for the gate review or for the unload after a gate
  // refusal (WP-FIX SAL-04: an unload after the cutoff could never be booked). A pending inspection of goods already received is not a cutoff item.
  const physical = Object.values(s.docs).filter(
    d =>
      d.org === org &&
      periodOf(d.date) === period &&
      ((['RCV', 'ISS', 'EXEC', 'FIN', 'SHIP', 'COUNT', 'MOV', 'TANK', 'OUT', 'RET', 'MRB', 'RECOV'].includes(d.code) &&
        ['待审核', '已批准', '执行失败', '待查证', '待领料签收', '待计量复核'].includes(d.status)) ||
        (d.code === 'SHIP' && ['待门岗复核', '待卸回'].includes(d.status)) ||
        (d.code === 'QC' && d.status === '待卸货许可') ||
        (d.code === '3PL' && ['待三方对账', '差异待盘点'].includes(d.status)))
  ); // F-TANK-N06 / F-3PL-N06: unreviewed tank moves and unreconciled outside stock
  add(
    'physical',
    '待完成实物作业',
    !physical.length,
    physical.map(d => d.id).join('、') || '无本期未完成实物作业',
    physical[0]?.code || 'STK',
    physical[0]?.id
  );
  // A finance document dated in a closed period can no longer execute; finish
  // or withdraw it (generic X5) before the period closes.
  const financeDocs = Object.values(s.docs).filter(
    d =>
      d.org === org &&
      (d.fields?.['期间'] || periodOf(d.date)) === period &&
      ['SET', 'AP', 'PAY', 'AR', 'CASH', 'CREDIT', 'ALLOC', 'WIP', 'JOINT', 'LOSS', 'VAR', 'VOUCH', 'FA'].includes(
        d.code
      ) &&
      ['待审核', '已批准'].includes(d.status)
  );
  add(
    'financeDocs',
    '待完成财务单据',
    !financeDocs.length,
    financeDocs.map(d => d.id + ' ' + d.status).join('、') || '无本期待审核或已批准未执行的财务单据',
    financeDocs[0]?.code || 'CLOSE',
    financeDocs[0]?.id
  );
  const returnStatusAt = r => {
    if (r.countClosure?.date && periodOf(r.countClosure.date) <= period) return '已盘亏结案';
    const disposed = (r.dispositions || [r.disposition].filter(Boolean))
      .filter(event => event.date && periodOf(event.date) <= period)
      .reduce((qty, event) => qty + Number(event.qty || 0), 0);
    const counted = (r.countAdjustments || [])
      .filter(event => event.date && periodOf(event.date) <= period)
      .reduce((qty, event) => qty + Number(event.delta || 0), 0);
    if (disposed > 0 && Number(r.qty) + counted - disposed <= 0) return '已处置';
    const reviews = [...(r.reviewHistory || []), r.review]
      .filter(review => review?.date && periodOf(review.date) <= period)
      .sort((a, b) => a.date.localeCompare(b.date));
    const review = reviews.at(-1);
    if (!review) return '待质量复核';
    if (review.decision !== '放行') return '不合格待处置';
    const laterGain = (r.countAdjustments || []).some(
      event => event.delta > 0 && periodOf(event.date) <= period && event.date >= review.date
    );
    return laterGain ? '待质量复核' : '已放行';
  };
  const pendingReturns = (s.materialReturns || [])
    .filter(r => r.org === org && r.period <= period)
    .map(r => ({...r, asOfStatus: returnStatusAt(r)}))
    .filter(r => ['待质量复核', '不合格待处置'].includes(r.asOfStatus));
  add(
    'materialReturns',
    '线边退料复核与处置',
    !pendingReturns.length,
    pendingReturns.map(r => r.id + ' ' + r.asOfStatus).join('；') || '无待复核或待处置的线边退料',
    'RETQC',
    pendingReturns[0]?.id
  );
  const transferIssues = (s.transferDifferences || []).filter(
    r => r.org === org && r.period <= period && ['待审核', '已批准'].includes(r.status)
  );
  add(
    'transferDifferences',
    '调拨差异处理',
    !transferIssues.length,
    transferIssues.map(r => r.source + ' ' + r.qty + ' kg ' + r.status).join('；') || '无未解决调拨差异',
    'MOV'
  );
  const adjustments = (s.purchaseAdjustmentRequests || []).filter(
    r => r.org === org && r.period <= period && ['待审核', '已批准'].includes(r.status)
  );
  add(
    'purchaseCorrections',
    '采购更正申请',
    !adjustments.length,
    adjustments.map(r => r.id + ' ' + r.kind + ' ' + r.status).join('；') || '无未完成采购更正',
    'INVMATCH'
  );
  // WP-FIX AUD-1-sales-finance-cost-12 (关账 N01/N05, §12.4): an unexecuted sales correction cannot be executed once the
  // period is closed, and a return still carrying recognised revenue to reverse is an open settlement; both block the close.
  const salesCorrections = (s.salesAdjustmentRequests || []).filter(
      r => r.org === org && r.period <= period && ['待审核', '已批准'].includes(r.status)
    ),
    openReturns = pendingReturnSettlements(s, {org, period});
  add(
    'salesCorrections',
    '销售更正与退货结算',
    !salesCorrections.length && !openReturns.length,
    [
      ...salesCorrections.map(r => r.id + ' ' + r.kind + ' ' + r.status),
      ...openReturns.map(r => r.id + ' ' + r.financial + '（待冲减收入 ' + (r.outstanding / 100).toFixed(2) + ' 元）')
    ].join('；') || '无未完成销售更正或待退货结算',
    'SALESFLOW',
    salesCorrections[0]?.id || openReturns[0]?.id
  );
  const conditions = (s.contractAssetRequests || []).filter(
    r => r.org === org && r.period <= period && ['待审核', '已批准'].includes(r.status)
  );
  add(
    'contractAssets',
    '合同资产条件解除',
    !conditions.length,
    conditions.map(r => r.id + ' ' + r.status).join('；') || '无未完成条件解除申请',
    'SALESFLOW'
  );
  const transformations = (s.stockTransformations || []).filter(
    r => r.org === org && r.period <= period && ['待审核', '已批准'].includes(r.status)
  );
  add(
    'stockTransformations',
    '合批拆包装',
    !transformations.length,
    transformations.map(r => r.id + ' ' + r.status).join('；') || '无未完成合批拆包装',
    'STOCKOPS'
  );
  for (const r of monthlyValuationStatus(s, period, org))
    add(
      'monthly:' + r.id,
      '月末存货计价 ' + r.item,
      r.ready,
      r.error || (r.ready ? r.confirmed : '尚未确认或来源发生变化'),
      'COSTRUN'
    );
  for (const o of costObjectStatus(s, period).filter(o => s.docs[o.id]?.org === org))
    add('cost:' + o.id, '成本对象 ' + o.id, o.ready, o.reason, 'COSTRUN', o.id);
  const errors = Object.values(s.docs).filter(
    d => d.org === org && periodOf(d.date) === period && d.exception?.status === '待处理' && d.status !== '已取消'
  );
  add(
    'exceptions',
    '未解决业务异常',
    !errors.length,
    errors.map(d => d.id + ' ' + d.exception.reason).join('；') || '无未解决异常',
    errors[0]?.code || 'EVENT',
    errors[0]?.id
  );
  const unknown = (s.paymentInstructions || []).filter(
    i => i.org === org && i.period <= period && ['结果未知', '已发送'].includes(i.status)
  );
  const conflicts = (s.bankConflicts || []).filter(
    c => c.org === org && (c.firstPeriod || c.period) <= period && c.status === '待核对'
  );
  add(
    'bank',
    '银行结果查证',
    !unknown.length && !conflicts.length,
    [...unknown.map(i => i.number + ' 结果未知'), ...conflicts.map(c => c.number + ' 回执矛盾')].join('；') ||
      '无待查证指令或矛盾回执',
    'FUNDS'
  );
  // F-CASH-N06: a bank reconciliation in progress, with a hard difference or stale after publishing blocks the close.
  const reconciliation = reconciliationCloseCheck(s, {period, org});
  add('bankReconciliation', '银行对账报告', reconciliation.ok, reconciliation.detail, 'FUNDS', reconciliation.source);
  const clearing = (s.clearingFailures || []).filter(f => f.org === org && f.period <= period && f.status === '待处理');
  add(
    'clearing',
    '付款核销异常',
    !clearing.length,
    clearing.map(f => f.instruction + ' ' + f.error).join('；') || '无待处理核销异常',
    'FUNDS'
  );
  const unclear = (s.clearingReversals || []).filter(
    r => r.org === org && r.period <= period && ['待审核', '已批准'].includes(r.status)
  );
  add(
    'clearingReversals',
    '应收核销冲回',
    !unclear.length,
    unclear.map(r => r.id + ' ' + r.status).join('；') || '无未完成的核销冲回申请',
    'FUNDS'
  );
  const recovery = (s.recoveryQueue || []).filter(
    r => r.org === org && periodOf(r.date) <= period && r.status !== '已承接'
  );
  add(
    'recovery',
    '恢复事实承接',
    !recovery.length,
    recovery.map(r => r.number + ' ' + r.status).join('；') || '无待承接外部事实',
    'OPS'
  );
  const unposted = s.vouchers.filter(
    v => v.org === org && v.period === period && !['已记账', '已作废'].includes(v.status)
  );
  add('posting', '凭证记账', !unposted.length, unposted.map(v => v.id).join('、') || '本期凭证均已记账', 'VOUCH');
  for (const r of reconcileSubledgers(s, {period, org}))
    add(
      'reconcile:' + r.id,
      r.name + '对账',
      r.difference === 0,
      '子账 ' +
        r.subledger / 100 +
        '；总账 ' +
        r.ledger / 100 +
        '；差额 ' +
        r.difference / 100 +
        (r.pending ? '；未记账：' + r.pending : ''),
      r.route
    );
  const eligible = s.assetCards.filter(
    a =>
      a.org === org &&
      a.status === '在用' &&
      periodOf(a.date) <= period &&
      a.depreciatedMonths < a.months &&
      a.original - a.depreciation - a.impairment > Math.round((a.original * a.residual) / 100)
  );
  const depreciation = eligible.filter(a => !a.depreciationPeriods.includes(period));
  add(
    'assets',
    '资产折旧',
    !depreciation.length,
    depreciation.map(a => a.id).join('、') || '本期应提资产已处理',
    'ASSETS'
  );
  // F-CLOSE-N07: sub-ledgers close before the general ledger. Only organisations
  // with asset records up to this period need an asset sub-ledger close.
  const assetActivity =
    s.assetCards.some(a => a.org === org && periodOf(a.date) <= period) ||
    (s.capitalProjects || []).some(p => p.org === org && periodOf(p.date) <= period) ||
    (s.assetRequests || []).some(r => r.org === org && r.period <= period);
  if (assetActivity)
    add(
      'assetPeriod',
      '资产子账结账',
      !!s.assetPeriods?.[period]?.closed,
      s.assetPeriods?.[period]?.closed ? '资产子账本期已结账' : '先完成本期折旧与变动处理，再关闭资产子账',
      'ASSETS'
    );
  if (includeTransfer) {
    const profit = activeProfitTransfer(s, period, org),
      remaining = ledgerSummary(s, {period, org}).filter(r => r.id.startsWith('6') && r.ending !== 0);
    add(
      'profit',
      '损益结转',
      profit?.status === '已记账' && !remaining.length,
      remaining.length
        ? '尚有损益科目余额：' + remaining.map(r => r.account + ' ' + r.ending / 100).join('、')
        : profit?.id || '尚无有效且已记账的损益结转，已冲销版本不计入',
      'CLOSE'
    );
  }
  return results;
}
// F-CLOSE-N03/N07: the cost versions a closing document was submitted with, read from the same cost objects as the
// cost:* checks; a version confirmed after submission makes the approval stale (documents approved before this rule
// carry no versions and are not rechecked).
export function closeCostVersions(s, {period, org}) {
  return costObjectStatus(s, period)
    .filter(o => s.docs[o.id]?.org === org)
    .map(o => ({
      order: o.id,
      run: o.confirmed || null,
      version: (s.costRuns || []).find(r => r.id === o.confirmed)?.version || null
    }));
}
export function requireCloseCostVersions(s, d) {
  if (!d.closeCostVersions) return;
  const now = closeCostVersions(s, {period: d.fields['期间'], org: d.org}),
    changed = now.filter(v => !d.closeCostVersions.some(o => o.order === v.order && o.run === v.run)).map(v => v.order);
  check(
    !changed.length && now.length === d.closeCostVersions.length,
    '结账单送审后成本版本已变化（' + (changed.join('、') || '成本对象增减') + '），请退回或取消后重新提交结账单'
  );
}
export function activeProfitTransfer(s, period, org = s.organization) {
  return s.vouchers.find(
    v =>
      v.org === org &&
      v.period === period &&
      v.type === '损益结转' &&
      v.status !== '已作废' &&
      !s.vouchers.some(r => r.reversalOf === v.id && r.status !== '已作废')
  );
}
export function financeAction(state, action, payload, user) {
  const s = copy(state),
    period = payload.period || '2026-09',
    org = payload.org || s.organization;
  user = requireAccess(
    s,
    user,
    action === 'reverse' ? 'post' : action === 'report' ? 'read' : 'execute',
    {org},
    'LEDGER'
  );
  // F-CLOSE-N08: a report version is a frozen snapshot, published after the period closes; it posts nothing.
  if (action !== 'report' && action !== 'reopen') assertPeriod(s, period);
  else check(/^\d{4}-(0[1-9]|1[0-2])$/.test(period), '请选择有效会计期间');
  check(!user.scope || user.scope === org, '不在账簿组织权限范围');
  let source = payload.source || nextId(s, 'FINANCE');
  if (action === 'report') {
    check(['经办员', '审核员', '记账员', '执行员'].includes(user.role), '需要财务报表权限');
    check(payload.name?.trim(), '请填写报表方案名称');
    const view = visibleState(s, user),
      dataScope = {org, warehouses: copy(user.warehouses || [])};
    const template = reportTemplate(s, {period, org});
    check(!template.error, template.error);
    s.reportSnapshots.push({
      id: source,
      name: payload.name,
      org,
      period,
      dataScope,
      template,
      includeUnposted: !!payload.includeUnposted,
      values: reportValues(view, {period, org, includeUnposted: payload.includeUnposted}),
      periodClosed: !!s.periods[period]?.closed,
      createdAt: new Date().toISOString(),
      maker: user.id,
      revision: s.revision
    });
  } else if (action === 'reverse') {
    check(user.role === '记账员', '需要凭证更正权限');
    const v = s.vouchers.find(v => v.id === payload.voucher);
    check(v && v.org === org && v.status === '已记账', '仅可对已记账凭证作关联冲销');
    check(payload.reason?.trim(), '请填写更正依据');
    check(period >= v.period, '冲销期间不能早于原凭证期间');
    check(!s.vouchers.some(r => r.reversalOf === v.id && r.status !== '已作废'), '原凭证已有有效冲销');
    journal(s, {
      source,
      type: '凭证冲销',
      period,
      org,
      maker: user.id,
      reversalOf: v.id,
      lines: v.lines.map(l => ({...l, summary: payload.reason, debit: l.credit, credit: l.debit}))
    });
  } else if (action === 'transfer') {
    check(!user.warehouses?.length, '损益结转需要完整组织账簿权限');
    check(user.role === '执行员', '需要结转执行权限');
    const blockers = closingChecks(s, {period, org, includeTransfer: false}).filter(r => !r.ok);
    check(!blockers.length, blockers.map(r => r.name + '：' + r.detail).join('；'));
    const existing = activeProfitTransfer(s, period, org);
    if (existing) return s;
    const balances = ledgerSummary(s, {period, org}).filter(r => r.id.startsWith('6') && r.ending);
    const net = sum(balances, 'ending');
    const lines = balances.map(r => ({
      account: r.account,
      debit: r.ending < 0 ? -r.ending / 100 : 0,
      credit: r.ending > 0 ? r.ending / 100 : 0
    }));
    lines.push({account: '4103 本年利润', debit: net > 0 ? net / 100 : 0, credit: net < 0 ? -net / 100 : 0});
    if (lines.length === 1) lines.push({account: '6001 主营业务收入', debit: 0, credit: 0});
    journal(s, {source, type: '损益结转', period, org, maker: user.id, lines});
  } else if (action === 'close') {
    check(!user.warehouses?.length, '月结需要完整组织账簿权限');
    check(user.role === '执行员', '需要月结执行权限');
    const blockers = closingChecks(s, {period, org}).filter(r => !r.ok);
    check(!blockers.length, blockers.map(r => r.name + '：' + r.detail).join('；'));
    // Closing executes an approved 结账单; the domain action cannot bypass its approval and completes it.
    const closeDocument = Object.values(s.docs).find(
      d =>
        d.code === 'CLOSE' &&
        d.org === org &&
        (d.fields?.['期间'] || periodOf(d.date)) === period &&
        ['已批准', '已完成'].includes(d.status)
    );
    check(closeDocument, '关账须有本期已批准的结账单');
    if (closeDocument.status === '已批准') notApprover(docApprovers(closeDocument), user);
    if (closeDocument.status === '已批准') requireCloseCostVersions(s, closeDocument); // F-CLOSE-N07: same check as the 结账单 execution
    (s.periods[period] ||= {}).closed = true;
    if (closeDocument.status === '已批准')
      Object.assign(closeDocument, {
        status: '已完成',
        execution: '已执行',
        financial: '已结账',
        version: closeDocument.version + 1
      });
  } else if (action === 'withdrawCutoff' || action === 'reopen') {
    // WP-FIX CST-11 (Q11): withdrawing a quantity cutoff and reverse close follow the periodReopen policy. The execution
    // is deferred until the enterprise confirms Q11, so every request ends in a refusal stating why.
    check(!user.warehouses?.length, (action === 'reopen' ? '反关账' : '撤回截止') + '需要完整组织账簿权限');
    requirePeriodReopen(s, {kind: action, period, org, reason: payload.reason});
  } else throw Error('不支持的账务动作');
  audit(
    s,
    source,
    user,
    {report: '保存报表版本', reverse: '关联冲销凭证', transfer: '生成损益结转', close: '关闭会计期间'}[action],
    payload.reason || period
  );
  s.revision++;
  return s;
}

export {journalLines, ledgerSummary, reportValues, cashFlowRows};
