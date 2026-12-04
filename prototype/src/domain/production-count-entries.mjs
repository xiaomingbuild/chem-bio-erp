// WP-04 R0-pre (dependency cycles): production count source and entries of production-count.mjs,
// below count-blind.
// Declarations moved verbatim; the original module re-exports every public name, so imports and results
// are unchanged.
import {quantity, requireThat as check, validDate, copy, periodOf} from './core.mjs';
import {finishOrderShare} from './finish-trace.mjs';
import {physicalQuantity, ruleAt} from './configuration-rules.mjs';
import {stableConfigurationValue as stable} from './configuration-rules.mjs';
import {requireCommonPlanRouteSource} from './production-route.mjs';
import {requireCostingMethod} from './finance-policy.mjs'; // WP-FIX CST-11 (Q11)

const text = v => String(v ?? '').trim(),
  today = s => s.accessDate || '2026-09-30';
const sum = (rows, key) => quantity(rows.reduce((n, r) => n + Number(r[key] || 0), 0));
const nonnegative = (v, label) => {
  check(
    v !== null && v !== undefined && text(v) !== '' && Number.isFinite(Number(v)) && Number(v) >= 0,
    label + '须明确填写非负数'
  );
  return quantity(v);
};
const attachment = a =>
  !!(text(a?.id) && text(a.name) && Number(a.size) > 0 && /^data:[^,]*;base64,[A-Za-z0-9+/=]+$/.test(a.data || ''));
export const isProductionCount = d =>
  (d.countScope?.rows || d.countBlind?.objects || []).some(o => ['materialLot', 'workOrder'].includes(o.sourceKind));
export function productionPeriodEnd(period) {
  check(/^\d{4}-(0[1-9]|1[0-2])$/.test(period), '成本期间无效');
  return new Date(Date.UTC(Number(period.slice(0, 4)), Number(period.slice(5, 7)), 0)).toISOString().slice(0, 10);
}
function actualDate(s, row, label) {
  const date = row.date || s.docs[row.source]?.date;
  check(date, label + '缺少实际发生日期，不能按会计期间推造');
  return validDate(date);
}
function originValid(s, row, label) {
  if (row.opening) return;
  const returned =
    label === '退料' &&
    row.review &&
    (s.materialReturns || []).find(
      r => r.id === row.review && r.source === row.source && r.batch === row.batch && r.qty === row.qty
    );
  const source = s.docs[row.source],
    expectedCode = label === '领料' ? 'ISS' : label === '实投' ? 'EXEC' : null;
  check(
    returned || (source?.status === '已完成' && (!expectedCode || source.code === expectedCode)),
    label + '缺少有效实际来源'
  );
}
// Quantity-only semantic projection: price, amount, adjustments and accounting revisions never enter this digest.
export function productionPhysicalSource(s, order, on) {
  validDate(on);
  const parent = s.docs[order],
    w = s.workOrders[order];
  check(parent?.code === 'PLAN' && w, '生产实盘工单不存在');
  check(
    Array.isArray(w.materialLots) && w.materialLots.length,
    '缺少可按实际日期核对的领料来源，不能用当前累计数冒充历史实盘'
  );
  const lots = [];
  for (const lot of w.materialLots) {
    const date = actualDate(s, lot, '领料');
    if (date > on) continue;
    originValid(s, lot, '领料');
    check(lot.opening || s.docs[lot.source]?.issueReceipt?.status === '已签收', '领料尚未经车间实际签收');
    check(Array.isArray(lot.uses) || !Number(lot.used), '实投缺少逐次实际来源');
    check(Array.isArray(lot.returns) || !Number(lot.returned), '退料缺少逐次实际来源');
    const events = (rows, label) =>
      (rows || []).flatMap(e => {
        const date = actualDate(s, e, label);
        if (date > on) return [];
        originValid(s, e, label);
        return [{source: e.source, date, qty: nonnegative(e.qty, label), ...(e.opening ? {opening: true} : {})}];
      });
    lots.push({
      id: lot.id,
      source: lot.source,
      line: lot.line,
      batch: lot.batch,
      item: lot.item,
      date,
      qty: nonnegative(lot.qty, '领料量'),
      opening: !!lot.opening,
      receiptStatus: lot.opening ? '期初已核对' : s.docs[lot.source].issueReceipt.status,
      uses: events(lot.uses, '实投'),
      returns: events(lot.returns, '退料')
    });
  }
  // WP-FIX AUD-2-quality-production-1 (U12): a merged completion contributes only this order's allocation rows.
  const outputs = Object.values(s.docs)
    .filter(d => d.code === 'FIN' && d.status === '已完成' && validDate(d.date) <= on)
    .map(d => [d, finishOrderShare(d, order, physicalQuantity)])
    .filter(([, share]) => share)
    .map(([d, share]) => ({
      id: d.id,
      date: d.date,
      org: d.org,
      source: d.source,
      sample: nonnegative(share.sample, '留样量'),
      loss: nonnegative(share.loss, '损耗量'),
      ...(share.crossOrder ? {crossOrder: true} : {}),
      lines: share.lines.map(({line: l, qty}) => ({
        id: l.id,
        batch: l.batch,
        qty,
        sources: (l.sources || []).map(x => ({source: x.source, line: x.line, qty: x.qty}))
      }))
    }));
  check(
    outputs.every(o => o.org === parent.org),
    '完工来源组织不一致'
  );
  const opening =
    w.opening && validDate(w.opening.date) <= on
      ? {source: w.opening.source, date: w.opening.date, used: w.opening.used, wip: w.opening.wip}
      : null;
  const used = sum(
      lots.flatMap(l => l.uses),
      'qty'
    ),
    completed = quantity(outputs.reduce((n, o) => n + sum(o.lines, 'qty'), 0)),
    loss = quantity(
      (opening ? Number(opening.used) - Number(opening.wip) : 0) + outputs.reduce((n, o) => n + o.sample + o.loss, 0)
    );
  const wip = quantity(used - completed - loss);
  check(wip >= 0, '实投减完工、留样及损耗后的在制余额为负，须核对原业务来源');
  const lineRows = lots.map(l => ({
    id: 'line:' + order + ':' + l.id,
    lot: l.id,
    qty: quantity(l.qty - sum(l.uses, 'qty') - sum(l.returns, 'qty'))
  }));
  check(
    lineRows.every(l => l.qty >= 0),
    '线边来源余额为负'
  );
  const data = {
    order,
    org: parent.org,
    on,
    parentDate: parent.date,
    parentStatus: parent.status,
    lots,
    outputs,
    opening
  };
  return {data, fingerprint: stable(data), used, completed, loss, wip, lineRows};
}
export function productionCountStart(s, d, objects) {
  const rows = objects.filter(o => ['materialLot', 'workOrder'].includes(o.sourceKind));
  if (!rows.length) return null;
  const sources = Object.fromEntries(
    [...new Set(rows.map(o => o.order))].map(order => {
      const route = requireCommonPlanRouteSource(s, {order, org: d.org, date: d.date}),
        physical = productionPhysicalSource(s, order, d.date);
      return [order, {route, physicalFingerprint: physical.fingerprint}];
    })
  );
  for (const o of rows) {
    o.processes = copy(sources[o.order].route.definition.steps);
    o.materialLots = (s.workOrders[o.order].materialLots || []).map(l => ({id: l.id, item: l.item, batch: l.batch}));
  }
  return {version: 1, date: d.date, sources};
}
function requireProductionRound(s, d) {
  const r = d.countBlind,
    basis = r?.productionBasis;
  check(basis?.version === 1 && basis.date === d.date, '本轮生产实盘缺少实际来源依据，请关闭本轮重新准备');
  for (const [order, source] of Object.entries(basis.sources)) {
    const route = requireCommonPlanRouteSource(s, {order, org: d.org, date: d.date});
    check(stable(route) === stable(source.route), '共同路线来源已变化，须重新实盘');
    check(
      productionPhysicalSource(s, order, d.date).fingerprint === source.physicalFingerprint,
      '盘点截止内实物来源已变化，须更正原业务并重新实盘'
    );
  }
  return basis;
}
export function productionComponents(s, d, object, input, actual) {
  if (!['materialLot', 'workOrder'].includes(object.sourceKind)) {
    check(!input?.length, '普通库存对象不能混入生产组分');
    return undefined;
  }
  const basis = requireProductionRound(s, d),
    route = basis.sources[object.order]?.route;
  check(route, '生产对象不在本轮工单来源');
  check(Array.isArray(input) && input.length > 0, '每个生产对象须明确记录互斥组分，零余额也须实测记录');
  const keys = new Set(),
    ids = new Set(),
    lots = s.workOrders[object.order].materialLots || [];
  const policy = ruleAt(s, 'costing', 'default', productionPeriodEnd(periodOf(d.date)), d.org, {
    product: s.docs[object.order].fields.产品,
    factory: d.org
  });
  check(policy, '缺少生产实盘采用的有效成本政策');
  requireCostingMethod(policy, '生产实盘'); // WP-FIX CST-11 (Q11)
  const rows = input.map(c => {
    check(text(c.id) && !ids.has(c.id), '生产组分身份不能为空或重复');
    ids.add(c.id);
    check(route.definition.steps.includes(c.process), '组分工序不属于共同批准路线');
    const lot = text(c.materialLot);
    check(!lot || lots.some(l => l.id === lot), '组分材料来源不属于本工单');
    const key = stable([c.process, lot]);
    check(!keys.has(key), '相同工序与材料来源不能重复计算组分');
    keys.add(key);
    const materialCompletion = nonnegative(c.materialCompletion, '材料完工程度'),
      processingCompletion = nonnegative(c.processingCompletion, '加工完工程度');
    check(materialCompletion <= 1 && processingCompletion <= 1, '材料和加工完工程度须分别在0到1之间');
    check(text(c.materialBasis) && text(c.processingBasis), '材料与加工完工程度须分别填写依据');
    check(
      Array.isArray(c.attachments) && c.attachments.length && c.attachments.every(attachment),
      '每个组分须关联实际证据附件'
    );
    if (object.sourceKind === 'materialLot')
      check(
        input.length === 1 && lot === object.source && materialCompletion === 1 && processingCompletion === 0,
        '线边须只引用本领料行；材料完整、未发生加工，不得计入加工成本'
      );
    else if (policy.content.wip === '按实际投料') check(materialCompletion === 1, '按实际投料政策的材料完成度须为1');
    return {
      id: text(c.id),
      process: c.process,
      materialLot: lot,
      actual: nonnegative(c.actual, '组分实测量'),
      materialCompletion,
      processingCompletion,
      materialBasis: text(c.materialBasis),
      processingBasis: text(c.processingBasis),
      attachments: c.attachments.map(a => ({id: a.id, name: a.name, size: a.size, data: a.data}))
    };
  });
  check(sum(rows, 'actual') === quantity(actual), '互斥组分合计须等于该对象实盘量');
  return rows;
}
export function requireProductionEntries(s, d) {
  if (!isProductionCount(d)) return;
  requireProductionRound(s, d);
  const r = d.countBlind;
  for (const o of r.objects.filter(o => ['materialLot', 'workOrder'].includes(o.sourceKind))) {
    const e = r.entries.find(e => e.object === o.id);
    check(e, '生产对象尚未明确实盘');
    check(stable(productionComponents(s, d, o, e.components, e.actual)) === stable(e.components), '生产组分证据已变化');
  }
}
export {text, today};
