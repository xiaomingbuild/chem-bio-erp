// F-PLAN-N01: firm demand (approved sales-order lines not yet shipped and not covered by another live plan) and
// forecasts entered by the planner are summarised into a net-demand plan draft. How forecasts are netted against firm
// orders (time buckets, offset window, per customer), stock or safety-stock deduction and lot rounding are enterprise
// planning policy not yet confirmed: the system applies none of them. Every forecast row states, entered by the
// planner with no default, how much of it counts and why; firm lines count at the quantity the planner selects.
import {requireThat as check, quantity, validDate} from './core.mjs';
import {physicalQuantity} from './configuration.mjs';
import {orderQuantityLimit} from './order-balance.mjs';

export const demandPolicyNote =
  '预测抵消口径（时间桶、抵消窗口、是否按客户）、成品与安全库存扣减、批量取整属企业计划政策，待确认；系统不自动抵消，每条预测由计划员填写计入数量和依据。';
const live = d => d && !['已取消', '已作废'].includes(d.status);
const orderOf = line => line.order;
function shipped(s, order, line) {
  return quantity(
    Object.values(s.docs)
      .filter(x => x.code === 'SHIP' && x.status === '已完成' && (x.fields?.['销售订单'] || x.source) === order.id)
      .flatMap(x => x.lines)
      .filter(row => (row.sourceLine || row.id) === line.id)
      .reduce((n, row) => n + physicalQuantity(row), 0)
  );
}
function planned(s, order, line, exclude) {
  return quantity(
    Object.values(s.docs)
      .filter(p => p.code === 'PLAN' && p.id !== exclude && live(p))
      .flatMap(p => p.demandAllocations || [])
      .filter(a => a.kind === '销售订单' && a.order === order.id && a.line === line.id)
      .reduce((n, a) => n + Number(a.qty || 0), 0)
  );
}
// Unplanned balance of one order line in base kg: ordered (after any closure) less shipped less other live plans.
export function salesLineBalance(s, order, line, exclude) {
  const ordered = quantity(orderQuantityLimit(s, order, line)),
    out = shipped(s, order, line),
    covered = planned(s, order, line, exclude);
  return {ordered, shipped: out, planned: covered, open: quantity(Math.max(0, ordered - out - covered))};
}
export function openSalesDemand(s, {org, product, from, to, exclude}) {
  check(String(product || '').trim(), '请选择需求产品');
  validDate(from);
  validDate(to);
  check(from <= to, '需求区间开始日期不能晚于结束日期');
  return Object.values(s.docs)
    .filter(o => o.code === 'SO' && ['已批准', '已完成'].includes(o.status) && o.org === org)
    .flatMap(o =>
      o.lines
        .filter(line => line.item === product)
        .map(line => ({o, line, due: String(line.due || o.fields['交期'] || '')}))
        .filter(({due}) => due >= from && due <= to)
        .map(({o, line, due}) => ({
          order: o.id,
          line: line.id,
          customer: o.fields['客户'],
          due,
          ...salesLineBalance(s, o, line, exclude)
        }))
    )
    .filter(row => row.open > 0);
}
// The planner's selection, normalised so that a repeated request can be recognised before balances move.
export function demandRequest(payload) {
  const orders = (payload.orders || [])
    .map(row => ({
      order: String(row.order || ''),
      line: String(row.line || ''),
      qty: row.qty === '' || row.qty == null ? NaN : Number(row.qty)
    }))
    .sort((a, b) => (a.order + a.line).localeCompare(b.order + b.line));
  const forecasts = (payload.forecasts || []).map(row => ({
    source: String(row.source || '').trim(),
    qty: row.qty,
    counted: row.counted,
    basis: String(row.basis || '').trim()
  }));
  return {product: payload.product, from: payload.from, to: payload.to, orders, forecasts};
}
export function summarizeDemand(s, payload) {
  const request = demandRequest(payload),
    org = payload.org;
  const open = openSalesDemand(s, {org, product: request.product, from: request.from, to: request.to});
  check(
    new Set(request.orders.map(row => row.order + '|' + row.line)).size === request.orders.length,
    '同一销售订单行不能重复选择'
  );
  const firm = request.orders.map(row => {
    const balance = open.find(entry => entry.order === row.order && entry.line === row.line);
    check(balance, `销售订单 ${row.order} 行 ${row.line} 不在本区间的未计划需求中`);
    check(
      Number.isFinite(row.qty) && row.qty > 0 && quantity(row.qty) <= balance.open,
      `销售订单 ${row.order} 行 ${row.line} 计入数量须大于零且不超过未计划余额 ${balance.open} kg`
    );
    return {
      order: row.order,
      line: row.line,
      customer: balance.customer,
      due: balance.due,
      open: balance.open,
      qty: quantity(row.qty)
    };
  });
  check(new Set(request.forecasts.map(row => row.source)).size === request.forecasts.length, '预测来源不能重复');
  const forecast = request.forecasts.map(row => {
    check(row.source, '请填写预测来源');
    check(
      row.qty !== '' && row.qty != null && Number.isFinite(Number(row.qty)) && Number(row.qty) > 0,
      `预测「${row.source}」数量须大于零`
    );
    check(
      row.counted !== '' && row.counted != null && Number.isFinite(Number(row.counted)),
      `预测「${row.source}」须由计划员明确填写计入净需求的数量；预测抵消口径待企业确认，系统不预设`
    );
    const qty = quantity(row.qty),
      counted = quantity(row.counted);
    check(counted >= 0 && counted <= qty, `预测「${row.source}」计入数量须在 0 至预测数量之间`);
    check(row.basis, `请填写预测「${row.source}」的计入依据`);
    const other = Object.values(s.docs).find(
      p =>
        p.code === 'PLAN' &&
        live(p) &&
        p.org === org &&
        p.fields?.['产品'] === request.product &&
        (p.demandAllocations || []).some(a => a.kind === '预测' && a.source === row.source)
    );
    check(!other || !counted, `预测「${row.source}」已由计划 ${other?.id} 计入，不能重复计入`);
    return {source: row.source, qty, counted, basis: row.basis};
  });
  const firmQty = quantity(firm.reduce((n, row) => n + row.qty, 0)),
    forecastQty = quantity(forecast.reduce((n, row) => n + row.qty, 0)),
    countedQty = quantity(forecast.reduce((n, row) => n + row.counted, 0));
  const net = quantity(firmQty + countedQty);
  check(net > 0, '没有可计入的需求，不建立计划草稿');
  return {
    org,
    product: request.product,
    from: request.from,
    to: request.to,
    firm,
    forecast,
    firmQty,
    forecastQty,
    countedQty,
    net,
    fingerprint: JSON.stringify(request)
  };
}
export function demandAllocationsOf(summary) {
  return [
    ...summary.firm.map(row => ({
      kind: '销售订单',
      order: row.order,
      line: row.line,
      customer: row.customer,
      due: row.due,
      qty: row.qty
    })),
    ...summary.forecast
      .filter(row => row.counted > 0)
      .map(row => ({kind: '预测', source: row.source, qty: row.counted}))
  ];
}
// Submission and approval re-read every source: a closed, shipped or doubly planned order line, or a forecast counted
// by another live plan, sends the planner back to summarise again. A cancelled plan frees its share by not being live.
export function validateDemandAllocations(s, d) {
  if (d.code !== 'PLAN' || !d.demandSnapshot) return;
  const snapshot = d.demandSnapshot;
  check(d.fields['产品'] === snapshot.product, '计划产品与需求汇总产品不一致，请重新汇总');
  check(d.fields['需求来源'] === snapshot.number, '需求来源须为需求汇总快照 ' + snapshot.number + '，不能改写');
  for (const a of d.demandAllocations || []) {
    if (a.kind === '销售订单') {
      const order = s.docs[orderOf(a)],
        line = order?.lines?.find(row => row.id === a.line);
      check(
        order?.code === 'SO' &&
          ['已批准', '已完成'].includes(order.status) &&
          order.org === d.org &&
          line?.item === snapshot.product,
        `需求汇总引用的销售订单 ${a.order} 已取消、关闭或已变更，请重新汇总`
      );
      const balance = salesLineBalance(s, order, line, d.id);
      check(
        Number(a.qty) <= balance.open,
        `销售订单 ${a.order} 行 ${a.line} 未计划余额不足（当前未计划 ${balance.open} kg，本计划占用 ${a.qty} kg），请重新汇总`
      );
    } else {
      const other = Object.values(s.docs).find(
        p =>
          p.code === 'PLAN' &&
          p.id !== d.id &&
          live(p) &&
          p.org === d.org &&
          p.fields?.['产品'] === d.fields['产品'] &&
          (p.demandAllocations || []).some(x => x.kind === '预测' && x.source === a.source)
      );
      check(!other, `预测「${a.source}」已由计划 ${other?.id} 计入，不能重复计入`);
    }
  }
}
