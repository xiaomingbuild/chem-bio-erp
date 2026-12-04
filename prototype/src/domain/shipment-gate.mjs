// WP-FIX F4: the gate re-check before goods leave the site (SAL-03), recall marking of shipments waiting at the gate
// (SAL-03) and the order restored after a gate refusal and unload (SAL-02).
import {amount} from './context.mjs';
import {physicalQuantity} from './configuration.mjs';
import {activeRecallFor} from './inventory.mjs';
import {orderQuantityLimit} from './order-balance.mjs';

const releasable = ['已放行', '让步放行'];
// Holds that only control stock at its place in the warehouse (a count, an outside warehouse or a pipeline awaiting
// measurement review); they never concern goods that already left the stock.
const placeBoundHolds = ['盘点冻结', '外仓冻结', '在管待复核'];
// WP-FIX F4 review r1 (SAL-03, §14.4 U06 局部冻结其余按原条件判定): the goods on the truck left the in-stock ranges at the
// issue, so a hold on the stock left behind reaches them only when it freezes the batch as a whole. A partial freeze
// (or one bound to a place) constrains the warehouse stock only. A hold saved before wholeBatch existed counts as a
// whole-batch freeze when it still covers all in-stock quantity.
const wholeBatchHold = (h, b) => !placeBoundHolds.includes(h.kind) && (h.wholeBatch ?? Number(h.qty) >= Number(b.qty));
// v1.1 放行判定“出厂前再次校验”（发运 N08）: at the gate every shipped batch is checked again for its current quality
// status, an open recall and an active whole-batch stock freeze. Returns the reasons the goods may not leave; empty when they may.
export function shipmentReleaseBlocks(s, d) {
  const reasons = [];
  for (const id of [...new Set((d.lines || []).map(line => line.batch))]) {
    const b = (s.batches || []).find(row => row.id === id);
    if (!b) {
      reasons.push(`批次 ${id} 不存在`);
      continue;
    }
    if (!releasable.includes(b.quality)) reasons.push(`批次 ${id} 当前质量状态为“${b.quality || '待检'}”`);
    const recall = activeRecallFor(s, [b.id]);
    if (recall) reasons.push(`批次 ${id} 处于召回 ${recall.id}`);
    const holds = (s.holds || []).filter(
      h => h.batch === b.id && h.active && h.kind && !String(h.kind).startsWith('召回') && wholeBatchHold(h, b)
    );
    if (holds.length) reasons.push(`批次 ${id} 已冻结（${holds.map(h => h.reason).join('、')}）`);
  }
  return reasons;
}
// A recall cancels instructions not yet physically started; a shipment already loaded and waiting at the gate is marked
// so the gate sees why it cannot be released and turns it to unload.
export function markRecallShipments(s, recall, affected) {
  const marked = [];
  for (const d of Object.values(s.docs).filter(
    row =>
      row.code === 'SHIP' &&
      row.status === '待门岗复核' &&
      row.shipmentGate &&
      (row.lines || []).some(line => affected.has(line.batch))
  )) {
    d.shipmentGate.recallHold = {
      recall: recall.id,
      source: recall.source,
      batches: [...new Set(d.lines.map(line => line.batch).filter(id => affected.has(id)))],
      on: recall.createdAt
    };
    d.result = `来源批次进入召回 ${recall.id}：门岗不得放行，须拒绝出厂并转待卸回`;
    d.version++;
    marked.push(d.id);
  }
  return marked;
}
// 发运 X5 未执行释放占用: after the unload the cancelled shipment no longer holds order quantity, so the order line is
// open again (or, for an order whose remainder was terminated, its limit shrinks) and the credit occupation is recomputed
// within the order's current quantity limit. The occupation only goes down here, so no credit-limit check blocks the unload.
export function restoreOrderAfterUnload(s, d, releaseCancelledSources) {
  releaseCancelledSources(s, d);
  const so = s.docs[d.fields?.['销售订单'] || d.source];
  if (so?.code !== 'SO') return;
  const commitment = amount({
    ...so,
    lines: so.lines.map(line => ({...line, qty: orderQuantityLimit(s, so, line) / physicalQuantity({...line, qty: 1})}))
  });
  const pre = (s.allocations || []).filter(a => a.order === so.id).reduce((n, a) => n + a.amount, 0);
  so.commitment = commitment;
  so.pre = Math.min(pre, commitment);
  so.credit = Math.min(so.credit || 0, Math.max(0, commitment - pre));
}
