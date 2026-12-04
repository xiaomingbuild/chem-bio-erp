import {physicalQuantity} from './configuration-rules.mjs';
import {quantity} from './core.mjs';
export function orderEffectiveDate(s, d) {
  return [
    d.date,
    d.orderDispatch?.sentOn || d.date,
    d.orderDispatch?.confirmation?.confirmedOn || d.date,
    ...(s.orderChanges || []).filter(r => r.order === d.id && r.status === '已执行').map(r => r.date)
  ]
    .sort()
    .at(-1);
}
// An editable receipt/shipment line is never proof of an order allocation.
// Older transfers can recover their allocation only from the parent request log.
export function orderTransferAllocation(s, parent, child) {
  const target = parent.code === 'PO' ? 'RCV' : parent.code === 'SO' ? 'SHIP' : null;
  if (!target || child.code !== target || child.source !== parent.id) return null;
  const requests = Object.entries(parent.transferRequests || {}).filter(([, row]) => row.child === child.id);
  if (requests.length > 1) return null;
  const recorded = requests[0];
  const requested =
    recorded &&
    Object.entries(recorded[1].quantities || {})
      .filter(([, n]) => Number(n) > 0)
      .map(([lineId, n]) => {
        const line = parent.lines.find(row => row.id === lineId);
        return line
          ? {
              sourceLine: lineId,
              item: line.item,
              qty: physicalQuantity({...line, qty: Number(n)}, s, parent.date, parent.org)
            }
          : null;
      });
  if (requested?.some(row => !row)) return null;
  const allocation = child.transferAllocation;
  if (!allocation)
    return requested?.length
      ? {source: parent.id, requestId: recorded[0], notBefore: recorded[1].notBefore, lines: requested}
      : null;
  if (allocation.source !== parent.id || !Array.isArray(allocation.lines) || !allocation.lines.length) return null;
  if (allocation.requestId && (!recorded || recorded[0] !== allocation.requestId)) return null;
  const lines = allocation.lines.map(row => ({sourceLine: row.sourceLine, item: row.item, qty: Number(row.qty)}));
  if (
    lines.some(
      row =>
        !parent.lines.some(line => line.id === row.sourceLine && line.item === row.item) ||
        !Number.isFinite(row.qty) ||
        row.qty <= 0
    )
  )
    return null;
  if (recorded) {
    const totals = rows =>
      Object.fromEntries(
        [
          ...rows.reduce(
            (map, row) => (map.set(row.sourceLine, quantity((map.get(row.sourceLine) || 0) + row.qty)), map),
            new Map()
          )
        ].sort(([a], [b]) => a.localeCompare(b))
      );
    if (JSON.stringify(totals(lines)) !== JSON.stringify(totals(requested))) return null;
  }
  return {
    source: parent.id,
    requestId: allocation.requestId || '',
    notBefore: recorded?.[1].notBefore || allocation.notBefore,
    lines
  };
}
function postedLegacyChild(s, parent, child) {
  return (
    child.status === '已完成' &&
    child.source === parent.id &&
    child.code === (parent.code === 'PO' ? 'RCV' : 'SHIP') &&
    child.fields?.[parent.code === 'PO' ? '采购订单' : '销售订单'] === parent.id &&
    (s.moves || []).some(
      move => move.document === child.id && move.type === (parent.code === 'PO' ? '入库' : '销售出库')
    )
  );
}
export function orderChildren(s, d) {
  return Object.values(s.docs).filter(
    x => x.status !== '已取消' && (orderTransferAllocation(s, d, x) || postedLegacyChild(s, d, x))
  );
}
export function orderReservedQuantity(s, parent, child, line) {
  const allocation = orderTransferAllocation(s, parent, child);
  if (!allocation && !postedLegacyChild(s, parent, child)) return 0;
  return quantity(
    child.status === '已完成'
      ? child.lines
          .filter(row => (row.sourceLine || row.id) === line.id)
          .reduce((n, row) => n + physicalQuantity(row), 0)
      : allocation.lines.filter(row => row.sourceLine === line.id).reduce((n, row) => n + row.qty, 0)
  );
}
export function orderAllocatedQuantity(s, d, line) {
  return quantity(orderChildren(s, d).reduce((n, child) => n + orderReservedQuantity(s, d, child, line), 0));
}
export function orderQuantityLimit(s, d, line) {
  return d.orderClosure
    ? Math.min(d.orderClosure.limits[line.id] || 0, orderAllocatedQuantity(s, d, line))
    : physicalQuantity(line);
}
