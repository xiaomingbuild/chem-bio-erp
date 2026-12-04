import {resolveUser, visibleState, operationAllowed, moduleAllowed} from './domain/authorization.mjs';
import {inventoryStatus} from './domain/inventory.mjs';
import {operationalReport} from './domain/operational-reports.mjs';
import {physicalQuantity} from './domain/configuration.mjs';
import {cents, quantity} from './domain/core.mjs';
import {materialBaseUnit} from './domain/master-data-configuration.mjs';

const total = (rows, key = 'value') => quantity(rows.reduce((n, r) => n + Number(r[key] || 0), 0));
const validDate = s => /^\d{4}-\d{2}-\d{2}$/.test(s || '');
const hours = (start, end) => {
  const a = Date.parse(start),
    b = Date.parse(end);
  return Number.isFinite(a) && Number.isFinite(b) && b >= a ? (b - a) / 3600000 : null;
};
export function dashboardModel(raw, actor, {period = '2026-09', organization = '', includeUnposted = true} = {}) {
  const user = resolveUser(raw, actor),
    empty = {
      groups: [],
      trend: [],
      progress: [],
      organizations: [],
      period,
      asOf: raw.accessDate || '2026-09-30',
      organization
    };
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(period)) return {...empty, restricted: '请选择有效业务期间'};
  if (!operationAllowed(user, 'read') || !moduleAllowed(user, 'DASH'))
    return {...empty, restricted: '当前账号没有驾驶舱查询权限'};
  // Aggregate inference can reveal fields hidden on source pages. Until per-field
  // aggregate policies exist, omit the dashboard for such accounts entirely.
  if (user.hiddenFields?.length)
    return {...empty, restricted: '当前账号存在字段隐藏限制，经营汇总暂不展示，请使用已授权业务页面。'};
  let s = visibleState(raw, user);
  const qualityStockAllowed = ['QC', 'REL', 'STOCKOPS', 'STK'].some(code => moduleAllowed(user, code));
  const organizations = [
    ...new Set(
      [
        ...Object.values(s.docs)
          .filter(d => moduleAllowed(user, d.code))
          .map(d => d.org),
        ...(qualityStockAllowed ? s.batches : []).map(b => b.org),
        ...(['AR', 'SALESFLOW'].some(code => moduleAllowed(user, code)) ? s.receivables : []).map(r => r.org),
        ...(['AP', 'INVMATCH'].some(code => moduleAllowed(user, code)) ? s.payables : []).map(r => r.org),
        ...(['FUNDS', 'CASH', 'PAY'].some(code => moduleAllowed(user, code)) ? s.cashEvents || [] : []).map(r => r.org),
        ...(['VOUCH', 'LEDGER'].some(code => moduleAllowed(user, code)) ? s.vouchers || [] : []).map(r => r.org)
      ].filter(Boolean)
    )
  ].sort();
  if (organization && !organizations.includes(organization))
    return {...empty, organizations, restricted: '所选组织不在当前数据范围内'};
  if (organization) s = visibleState(s, {...user, scope: organization});
  const docs = Object.values(s.docs),
    latestPostedDate = [
      s.accessDate,
      ...docs.filter(d => d.status === '已完成').map(d => d.date),
      ...(s.deliveries || []).map(r => r.date),
      ...(s.cashEvents || []).map(r => r.date),
      ...(s.salesAdjustments || []).map(r => r.date),
      ...(s.salesCredits || []).map(r => r.date),
      ...s.vouchers.filter(v => v.status === '已记账').map(v => v.date)
    ]
      .filter(validDate)
      .sort()
      .at(-1);
  const asOf = latestPostedDate || '2026-09-30',
    at = r => String(r.date || '').slice(0, 7) === period;
  const allowed = (...codes) => codes.some(code => moduleAllowed(user, code));
  const link = id => {
    const d = s.docs[id];
    if (d) return moduleAllowed(user, d.code) ? {code: d.code, id: d.id} : null;
    return (s.salesAdjustments || []).some(row => row.id === id) && moduleAllowed(user, 'SALESFLOW')
      ? {code: 'SALESFLOW', view: 'L?source=' + encodeURIComponent(id)}
      : null;
  };
  const docRow = (d, value = 1, note = '', unit) => ({
    id: d.id,
    label:
      d.fields?.产品 ||
      d.fields?.客户 ||
      d.fields?.供应商 ||
      {'QC': '质量检验', 'REL': '批次放行', 'MRB': '不合格品处置', 'TRACE': '追溯召回'}[d.code] ||
      d.code,
    date: d.date,
    status: d.status,
    value,
    note,
    unit,
    target: link(d.id)
  });
  const batchRow = (b, value = 1, note = '', unit) => ({
    id: b.id,
    label: b.item,
    status: b.quality,
    value,
    note,
    unit,
    batch: {
      id: b.id,
      item: b.item,
      quality: b.quality,
      qty: b.qty,
      location: b.location,
      org: b.org,
      expires: b.expires
    },
    target: allowed('TRACE')
      ? {code: 'TRACE', view: 'Q?batch=' + encodeURIComponent(b.id)}
      : allowed('STOCKOPS')
        ? {code: 'STOCKOPS', view: 'L?batch=' + encodeURIComponent(b.id)}
        : {code: 'DASH', view: 'L?batch=' + encodeURIComponent(b.id)}
  });
  const groups = [
    ['business', '经营'],
    ['production', '生物制造'],
    ['quality', '质量'],
    ['inventory', '库存'],
    ['funds', '资金']
  ].map(([key, title]) => ({key, title, metrics: []}));
  const add = (
    group,
    key,
    title,
    unit,
    rows,
    formula,
    {scope = 'period', value = total(rows), emptyReason = '', emptyLabel = '', route, breakdown} = {}
  ) =>
    groups
      .find(g => g.key === group)
      .metrics.push({
        key,
        title,
        unit,
        rows,
        formula,
        scope,
        value,
        emptyReason,
        emptyLabel,
        route,
        ...(breakdown ? {breakdown} : {})
      });
  const completed = code => docs.filter(d => d.code === code && d.status === '已完成' && at(d));
  // WP-FIX AUD-1-master-org-integration-9 (MD-01, §2.3, §13.4 异质指标不合并): stock and output are in each material's base unit;
  // the kg metric keeps its key and adds only kg materials, other base units (e.g. L) are listed as their own metric.
  const baseUnitOf = (item, owner) => {
    try {
      return materialBaseUnit(s, item, owner, asOf);
    } catch {
      return '单位待核对';
    }
  };
  const addByUnit = (group, key, title, rows, formula, options) => {
    const units = [...new Set(rows.map(r => r.unit))].filter(unit => unit !== 'kg'),
      split = units.length ? '；非 kg 基本单位的物料按单位单列，不计入本合计' : '';
    add(
      group,
      key,
      title,
      'kg',
      rows.filter(r => r.unit === 'kg'),
      formula + split,
      options
    );
    for (const unit of units)
      add(
        group,
        key + ':' + unit,
        `${title}（${unit}）`,
        unit,
        rows.filter(r => r.unit === unit),
        `${formula}；按物料基本单位 ${unit} 单列，不与 kg 合并`,
        options
      );
  };
  if (allowed('SO'))
    add(
      'business',
      'orders',
      '已批准销售订单',
      '张',
      docs.filter(d => d.code === 'SO' && ['已批准', '已完成'].includes(d.status) && at(d)).map(d => docRow(d)),
      '按订单业务日期统计，包含已批准及已完成订单；不包含草稿、退回与取消订单。'
    );
  if (allowed('SALESFLOW', 'SHIP'))
    add(
      'business',
      'delivered',
      '客户签收数量',
      'kg',
      (s.deliveries || []).filter(at).map(r => ({
        id: r.id,
        label: '客户签收',
        date: r.date,
        status: r.status,
        value: total(r.lines, 'qty'),
        target: link(r.shipment)
      })),
      '按签收日期汇总实际签收基本数量；出库未签收不计入，历史签收不因后续退货抹除。'
    );
  const revenue = month =>
    operationalReport(s, {view: 'sales-revenue', period: month}).rows.map(r => ({
      id: r.id,
      label: r.value < 0 ? '收入冲减' : '收入确认',
      date: r.date,
      value: r.value / 100,
      target: link(r.source)
    }));
  if (allowed('AR', 'SALESFLOW')) {
    const rows = revenue(period);
    add(
      'business',
      'recognized',
      '已确认收入净额',
      'CNY',
      rows,
      '本期收入确认净额减本期收入调整；不含销项税，与销售收入统计同源。',
      {value: rows.length ? total(rows) : null, emptyReason: '本期暂无收入确认或调整记录', emptyLabel: '无记录'}
    );
  }
  if (allowed('LEDGER', 'VOUCH')) {
    const vouchers = s.vouchers.filter(
      v =>
        v.period === period &&
        v.status !== '已作废' &&
        (includeUnposted || v.status === '已记账') &&
        v.type !== '损益结转'
    );
    const rowsFor = (account, sign) =>
      vouchers.flatMap(v => {
        const lines = v.lines.filter(l => String(l.account).startsWith(account));
        if (!lines.length) return [];
        return [
          {
            id: v.id,
            label: v.type,
            date: v.date,
            status: v.status,
            value: total(lines.map(l => ({value: sign * (cents(l.credit) - cents(l.debit))}))) / 100,
            target: allowed('VOUCH')
              ? {code: 'VOUCH', view: 'Q?source=' + encodeURIComponent(v.id)}
              : allowed('LEDGER')
                ? {code: 'LEDGER', view: 'L?source=' + encodeURIComponent(v.id)}
                : link(v.source),
            note: '凭证 ' + v.id
          }
        ];
      });
    const income = rowsFor('6001', 1),
      cost = rowsFor('6401', -1),
      basis = includeUnposted ? '含未记账、未作废凭证的经营试算' : '仅已记账凭证';
    add('business', 'bookRevenue', '主营收入（凭证）', 'CNY', income, basis + '；6001科目贷方减借方，排除损益结转。', {
      value: income.length ? total(income) : null,
      emptyReason: '该口径下暂无主营收入凭证',
      emptyLabel: '无记录'
    });
    add('business', 'bookCost', '主营成本（凭证）', 'CNY', cost, basis + '；6401科目借方减贷方，排除损益结转。', {
      value: cost.length ? total(cost) : null,
      emptyReason: '该口径下暂无主营成本凭证',
      emptyLabel: '无记录'
    });
    add(
      'business',
      'gross',
      includeUnposted ? '毛利试算' : '已记账毛利',
      'CNY',
      [
        ...income.map(r => ({...r, id: 'R:' + r.id, note: '收入 · ' + r.note})),
        ...cost.map(r => ({...r, id: 'C:' + r.id, value: -r.value, note: '减成本 · ' + r.note}))
      ],
      basis + '；同期间6001主营收入减6401主营成本，非净利润。',
      {
        value: income.length || cost.length ? quantity(total(income) - total(cost)) : null,
        emptyReason: '该口径下暂无收入或成本凭证',
        emptyLabel: '无记录'
      }
    );
  }
  if (allowed('FIN'))
    addByUnit(
      'production',
      'output',
      '完工入库产量',
      operationalReport(s, {view: 'production', period}).rows.map(r => ({
        id: r.id,
        label: r.item,
        date: r.date,
        value: r.quantity,
        unit: baseUnitOf(r.item, r.org || s.docs[r.source]?.org),
        target: link(r.source)
      })),
      '按已完成的完工入库单业务日期累计基本数量；合批、拆包装与调拨不重复计产。'
    );
  const fermentation = completed('EXEC').filter(d => d.fields['生产路线'] === '发酵制造');
  // WP-FIX DSH-01 (§13.4 异质指标不合并): yield and cycle are computed per product (and process stage); a page mixing products
  // shows each product's own figure and no combined value.
  const byProduct = (rows, compute) => {
    const groups = new Map();
    for (const r of rows) {
      const key = r.label + (r.stage ? ' · ' + r.stage : '');
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push(r);
    }
    return [...groups].map(([key, list]) => ({
      key,
      product: list[0].label,
      stage: list[0].stage || '',
      rows: list.map(r => r.id),
      value: compute(list)
    }));
  };
  const single = (breakdown, empty, mixed) =>
    breakdown.length === 1
      ? {value: breakdown[0].value, emptyReason: empty}
      : breakdown.length > 1
        ? {value: null, emptyReason: mixed, emptyLabel: '按产品分列'}
        : {value: null, emptyReason: empty};
  const yieldOf = list => (total(list, 'input') > 0 ? quantity((total(list) / total(list, 'input')) * 100) : null),
    averageOf = list => (list.length ? total(list) / list.length : null);
  if (allowed('EXEC')) {
    const rows = fermentation.flatMap(d =>
      d.lines
        .filter(l => l.phase === '发酵')
        .map(l => ({
          ...docRow(d, Number(l.output) || 0, '实际投入 ' + l.qty + ' kg', 'kg'),
          id: d.id + ':' + l.id,
          input: Number(l.qty) || 0,
          stage: '发酵'
        }))
    );
    const yieldBreakdown = byProduct(rows, yieldOf);
    add(
      'production',
      'yield',
      '发酵工序产出率',
      '%',
      rows,
      '已完成发酵工序的产出合计 ÷ 实投合计 × 100，按产品与工段分别计算、按投入加权；不同产品不合并，非成品总收率或效价收率。',
      {
        ...single(yieldBreakdown, '暂无可计算的发酵实投报工', '本期有多个产品，产出率按产品分别列示，不合并计算'),
        breakdown: yieldBreakdown
      }
    );
    const actual = fermentation.flatMap(d => {
      const start = d.fields['实际用罐开始时间'],
        end = d.fields['实际用罐结束时间'],
        h = hours(start, end);
      return h === null ? [] : [docRow(d, h, '实际用罐开始 ' + start + '；结束 ' + end)];
    });
    const actualBreakdown = byProduct(actual, averageOf);
    add(
      'production',
      'actualCycle',
      '实际发酵周期',
      '小时',
      actual,
      '按本期完成报工、且有有效实际起止时间的记录，按产品分别求算术平均；不使用计划时间代替，不同产品不合并。',
      {
        ...single(
          actualBreakdown,
          '现有报工缺少实际起止时间，暂不能计算',
          '本期有多个产品，实际周期按产品分别列示，不合并计算'
        ),
        breakdown: actualBreakdown
      }
    );
  }
  if (allowed('PLAN')) {
    const rows = docs
      .filter(
        d =>
          d.code === 'PLAN' && d.fields['生产路线'] === '发酵制造' && ['已批准', '已完成'].includes(d.status) && at(d)
      )
      .flatMap(d => {
        const h = hours(d.fields['开始时间'], d.fields['结束时间']);
        return h === null ? [] : [docRow(d, h, '计划开始 ' + d.fields['开始时间'] + '；结束 ' + d.fields['结束时间'])];
      });
    const plannedBreakdown = byProduct(rows, averageOf);
    add(
      'production',
      'plannedCycle',
      '计划发酵周期',
      '小时',
      rows,
      '按本期批准/下达的发酵计划，计划结束减计划开始后按产品分别求平均；可能跨月，不代表实际周期，不同产品不合并。',
      {
        ...single(plannedBreakdown, '暂无有效计划起止时间', '本期有多个产品，计划周期按产品分别列示，不合并计算'),
        breakdown: plannedBreakdown
      }
    );
  }
  const stock = s.batches.filter(b => Number(b.qty) > 0 && !b.transit),
    qualityAccess = allowed('QC', 'REL');
  if (qualityAccess) {
    const qualityGroups = [
      ['released', '已放行批次', ['已放行', '让步放行']],
      ['pendingQC', '待检批次', ['待检', '检验中']],
      ['pendingRelease', '待放行批次', ['合格待放行']],
      ['rejected', '不合格批次', ['不合格']]
    ];
    const classified = new Set(qualityGroups.flatMap(([, , states]) => states));
    for (const [key, title, states] of qualityGroups)
      add(
        'quality',
        key,
        title,
        '批',
        stock.filter(b => states.includes(b.quality)).map(b => batchRow(b)),
        '当前有实物库存、非在途批次；质量状态分组互斥，不随期间筛选回溯。',
        {scope: 'current'}
      );
    add(
      'quality',
      'otherQuality',
      '其他受控状态批次',
      '批',
      stock.filter(b => !classified.has(b.quality)).map(b => batchRow(b)),
      '当前有库存但不属于放行、待检、待放行或不合格的批次，单列以覆盖总体。',
      {scope: 'current'}
    );
  }
  if (allowed('QC', 'REL', 'MRB', 'TRACE'))
    add(
      'quality',
      'qualityExceptions',
      '质量异常待处理',
      '项',
      docs
        .filter(
          d => ['QC', 'REL', 'MRB', 'TRACE', 'SAMPLE'].includes(d.code) && moduleAllowed(user, d.code) && d.exception
        )
        .map(d => docRow(d, 1, d.exception.reason || d.exception.message || '异常未解除')),
      '当前已登记且未解除的质量业务异常；数量不以审批状态代替。',
      {scope: 'current'}
    );
  if (allowed('STOCKOPS', 'STK')) {
    const positions = stock.map(b => ({b, ...inventoryStatus(s, b, undefined, asOf)}));
    addByUnit(
      'inventory',
      'available',
      '通用可用库存',
      positions
        .filter(r => r.available > 0)
        .map(r => batchRow(r.b, r.available, r.b.location, baseUnitOf(r.b.item, r.b.org))),
      '当前非在途库存，沿用库存控制计算，扣除冻结、预留、未放行、过期及限定客户库存。',
      {scope: 'current'}
    );
    addByUnit(
      'inventory',
      'frozen',
      '冻结库存',
      positions
        .filter(r => r.frozen > 0)
        .map(r => batchRow(r.b, r.frozen, r.b.location, baseUnitOf(r.b.item, r.b.org))),
      '按批内冻结范围并集计算，重叠冻结不重复累加；当前快照。',
      {scope: 'current'}
    );
    const horizon = new Date(Date.parse(asOf + 'T00:00:00Z') + 30 * 86400000).toISOString().slice(0, 10);
    add(
      'inventory',
      'expiring',
      '30日内临期批次',
      '批',
      stock
        .filter(b => validDate(b.expires) && b.expires >= asOf && b.expires <= horizon)
        .map(b => batchRow(b, 1, '有效期至 ' + b.expires)),
      '当前有库存且有效期在业务基准日至未来30日内（含边界）；缺少效期不视为临期。',
      {scope: 'current'}
    );
    add(
      'inventory',
      'expired',
      '已过期批次',
      '批',
      stock.filter(b => validDate(b.expires) && b.expires < asOf).map(b => batchRow(b, 1, '有效期至 ' + b.expires)),
      '有效期早于当前业务基准日，且仍有非在途库存。',
      {scope: 'current'}
    );
  }
  if (allowed('PLAN')) {
    const plans = docs
        .filter(d => d.code === 'PLAN' && d.status !== '已取消')
        .map(d => ({document: d, run: (s.mrpRuns || []).find(row => row.id === d.mrpRunId && row.plan === d.id)}))
        .filter(row => row.run),
      rows = plans.flatMap(({document, run}) =>
        run.shortages
          .filter(line => line.uncovered > 0)
          .map(line => ({
            ...docRow(document, line.uncovered, `MRP ${run.id} · V${run.version} · 业务日 ${run.businessDate}`, 'kg'),
            id: run.id + ':' + line.line,
            label: line.item
          }))
      );
    add(
      'inventory',
      'shortage',
      '当前MRP未承接缺料',
      'kg',
      rows,
      '汇总未取消计划当前不可变 MRP 运行版本中的未承接缺料；计划送审和下达仍重新核对输入、供给及占用。',
      {
        scope: 'current',
        value: plans.length ? total(rows) : null,
        emptyReason: '尚无 MRP 运行版本，请先在生产计划计算净需求',
        route: 'PLAN'
      }
    );
  }
  const balanceRows = (rows, name, kind) =>
    rows
      .filter(r => r.open > 0)
      .map(r => ({
        id: r.id,
        label: name,
        date: r.date,
        value: r.open / 100,
        status: r.type || '未结清',
        note: validDate(r.due) ? '到期日 ' + r.due : '未维护到期日；不判断逾期',
        target:
          kind === 'AR' && allowed('SALESFLOW')
            ? {code: 'SALESFLOW', view: 'L?source=' + encodeURIComponent(r.id)}
            : kind === 'AP' && allowed('INVMATCH')
              ? {code: 'INVMATCH', view: 'L?source=' + encodeURIComponent(r.id)}
              : link(r.source)
      }));
  if (allowed('AR', 'SALESFLOW')) {
    const ars = s.receivables.filter(r => r.type === '无条件应收'),
      undated = ars.filter(r => r.open > 0 && !validDate(r.due));
    add(
      'funds',
      'ar',
      '应收余额',
      'CNY',
      balanceRows(ars, '应收款', 'AR'),
      '当前无条件应收未结余额，含已开票税额；不含附条件合同资产，不按所选月份回溯。',
      {scope: 'current'}
    );
    add(
      'funds',
      'overdueAR',
      '逾期应收',
      'CNY',
      balanceRows(
        ars.filter(r => validDate(r.due) && r.due < asOf),
        '逾期应收',
        'AR'
      ),
      '仅当前未结且到期日早于业务基准日的应收；未维护到期日另列，不视为未逾期。',
      {scope: 'current'}
    );
    add(
      'funds',
      'undatedAR',
      '未维护到期日应收',
      'CNY',
      balanceRows(undated, '未维护到期日应收', 'AR'),
      '当前未结、无有效到期日的无条件应收余额；不能判断是否逾期。',
      {scope: 'current'}
    );
  }
  if (allowed('AP', 'INVMATCH')) {
    const undated = s.payables.filter(r => r.open > 0 && !validDate(r.due));
    add(
      'funds',
      'ap',
      '应付余额',
      'CNY',
      balanceRows(s.payables, '应付款', 'AP'),
      '当前采购及其他应付未结余额，不按所选月份回溯。',
      {scope: 'current'}
    );
    add(
      'funds',
      'overdueAP',
      '逾期应付',
      'CNY',
      balanceRows(
        s.payables.filter(r => validDate(r.due) && r.due < asOf),
        '逾期应付',
        'AP'
      ),
      '仅当前未结且到期日早于业务基准日的应付；未维护到期日另列，不视为未逾期。',
      {scope: 'current'}
    );
    add(
      'funds',
      'undatedAP',
      '未维护到期日应付',
      'CNY',
      balanceRows(undated, '未维护到期日应付', 'AP'),
      '当前未结、无有效到期日的应付余额；不能判断是否逾期。',
      {scope: 'current'}
    );
  }
  for (const [key, title, direction] of [
    ['cashIn', '银行收款', 1],
    ['cashOut', '银行付款', -1]
  ])
    if (allowed('FUNDS', direction === 1 ? 'CASH' : 'PAY'))
      add(
        'funds',
        key,
        title,
        'CNY',
        (s.cashEvents || [])
          .filter(r => at(r) && r.direction === direction)
          .map(r => ({
            id: r.id,
            label: r.kind,
            date: r.date,
            value: r.amount / 100,
            target: allowed('FUNDS') ? {code: 'FUNDS', view: 'L?source=' + encodeURIComponent(r.id)} : link(r.source),
            note: r.number || r.source
          })),
        '按银行业务日期汇总已确认现金事件；付款申请、待查证和失败指令不计入，退款归银行付款。'
      );
  const progress =
    allowed('PLAN') && allowed('FIN')
      ? Object.entries(s.workOrders).flatMap(([id, w]) => {
          const d = s.docs[id];
          if (!d) return [];
          const plan = Number(d.fields['计划数量']) || 0,
            finished = docs
              .filter(r => r.code === 'FIN' && r.status === '已完成' && r.fields['工单'] === id)
              .reduce((n, r) => n + r.lines.reduce((v, l) => v + physicalQuantity(l), 0), 0);
          return [
            {
              id,
              label: d.fields['产品'],
              route: w.route,
              plan,
              finished,
              percent: plan > 0 ? quantity((finished / plan) * 100) : null,
              target: link(id)
            }
          ];
        })
      : [];
  const trend = allowed('AR', 'SALESFLOW')
    ? Array.from({length: 6}, (_, i) => {
        const d = new Date(period + '-01T00:00:00Z');
        d.setUTCMonth(d.getUTCMonth() - 5 + i);
        const month = d.toISOString().slice(0, 7),
          rows = revenue(month);
        return {period: month, value: rows.length ? total(rows) : null, rows};
      })
    : [];
  return {
    groups: groups.filter(g => g.metrics.length),
    trend,
    progress,
    organizations,
    period,
    organization,
    asOf,
    includeUnposted
  };
}
