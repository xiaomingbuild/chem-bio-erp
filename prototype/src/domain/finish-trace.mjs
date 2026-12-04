// WP-FIX AUD-1-quality-production-11 (QA-16; §7.4, §12; §14.4 U12): a completion's genealogy edges carry what the package
// batch takes from each source — the source's quality state when it was completed, and the cost transferred in. A source
// report has no batch identity; its quality state is its process record (reviewed, or a registered deviation awaiting
// quality disposition). The cost is transferred when the order's cost run is confirmed: each output batch's share of that
// run is split over the edges into the batch from that order's sources by quantity, so the package batch's book value is
// the sum of what its sources transferred and nothing is counted twice. Until then an edge records 0 and 待成本计算.
import {allocate} from './core.mjs';

export function sourceQualityState(s, sourceId) {
  const d = s.docs?.[sourceId];
  if (d?.code === 'PLAN') return '期初在制（已核对）';
  if (d?.processDeviation) return '生产偏差' + (d.processDeviation.status ? '：' + d.processDeviation.status : '');
  if (d?.processReview?.status) return '过程复核' + d.processReview.status;
  return '过程记录待核对';
}
// WP-FIX AUD-2-quality-production-1 (§7.4, §12, §14.4 U12): the share of a completed FIN that belongs to one work order. A
// completion that merges reports of other work orders (another tank) charges each allocation row's output, sample and loss to
// that row's own work order; any other completion belongs wholly to the order named in its header. null = not this order's.
export function finishOrderShare(d, order, qtyOf) {
  const rows = (d.finishSourceAllocations || []).filter(row => !row.implicit);
  if (!rows.some(row => row.workOrder && row.workOrder !== d.fields?.['工单'])) {
    if (d.fields?.['工单'] !== order) return null;
    return {
      crossOrder: false,
      sample: Number(d.fields['留样数量'] || 0),
      loss: Number(d.fields['损耗数量'] || 0),
      lines: d.lines.map(l => ({line: l, qty: qtyOf(l)}))
    };
  }
  const mine = rows.filter(row => (row.workOrder || d.fields['工单']) === order);
  if (!mine.length) return null;
  const total = key => mine.reduce((n, row) => n + Number(row[key] || 0), 0);
  return {
    crossOrder: true,
    sample: total('sampleQty'),
    loss: total('lossQty'),
    lines: d.lines
      .map(l => ({
        line: l,
        qty: mine.filter(row => row.outputLine === l.id).reduce((n, row) => n + Number(row.outputQty || 0), 0)
      }))
      .filter(x => x.qty > 0)
  };
}
export const finishEdgeFacts = (s, allocation) => ({
  quality: sourceQualityState(s, allocation.source),
  amount: 0,
  costStatus: '待成本计算'
});
const orderOf = (s, e) =>
  e.order || s.docs?.[e.from]?.fields?.['工单'] || (s.docs?.[e.from]?.code === 'PLAN' ? e.from : '');
export function recordTransferredCost(s, run) {
  for (const row of run.allocations || []) {
    const edges = (s.genealogy || []).filter(
      e => e.to === row.batch && s.docs?.[e.source]?.code === 'FIN' && orderOf(s, e) === run.order && Number(e.qty) > 0
    );
    if (!edges.length || !Number.isSafeInteger(row.amount)) continue;
    const shares = allocate(
      row.amount,
      edges.map(e => Number(e.qty))
    );
    edges.forEach((e, i) => Object.assign(e, {amount: shares[i], costRun: run.id, costStatus: '已转入'}));
  }
}
