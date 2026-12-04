// WP-04 R4a: moved verbatim from erp-store.mjs (declarations in their original order).
import {ensure} from './context.mjs';
import {inventoryStatus, inventoryMove, takeBatchValue} from './inventory.mjs';

export function batch(s, id) {
  const b = s.batches.find(b2 => b2.id === id);
  ensure(b, '批次不存在：' + id);
  return b;
}
export function usable(s, id, n, customer, on) {
  const b = batch(s, id),
    status = inventoryStatus(s, b, customer, on || undefined);
  ensure(status.available >= n, '批次可用数量不足：' + id + '；' + status.reasons.join('、'));
  return b;
}
export function takeValue(b, n) {
  return takeBatchValue(b, n);
}
export function move(s, d, b, n, type) {
  if (!n) return;
  return inventoryMove(s, d, b, n, type, {ignoreHolds: /质量|报废|召回/.test(type)});
}
export function addBatch(s, d, id, item, n, location, from) {
  ensure(!s.batches.some(b2 => b2.id === id), '批次已存在，请使用新的批号');
  const source = from && s.batches.find(row => row.id === from),
    account = d.code === 'FIN' ? '1405 库存商品' : source?.account || '1403 原材料';
  const b = {id, item, qty: 0, unit: 'kg', location, org: d.org, quality: '待检', freeze: 0, cost: 0, account};
  s.batches.push(b);
  move(s, d, b, n, '入库');
  if (from) s.genealogy.push({from, to: id, qty: n, source: d.id});
  return b;
}
