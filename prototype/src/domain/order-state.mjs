// Shared existing helpers extracted without rule or state-schema changes.
import {amount} from './context.mjs';
import {ensure} from './context.mjs';
import {orderChildren} from './order-balance.mjs';
import {orderQuantityLimit} from './order-balance.mjs';
import {orderReservedQuantity} from './order-balance.mjs';
import {physicalQuantity} from './configuration.mjs';
import {q} from './context.mjs';
import {creditLimitFor} from './partner-identity.mjs';
import {creditExposure} from './sales-credit.mjs';
import {awardLine} from './sourcing.mjs';

export function remaining(s, d) {
  if (d.code === 'SRC') {
    const parent = s.docs[d.fields['请购来源']];
    const scope = new Set(d.lines.filter(line => awardLine(line, d)).map(line => line.sourceLine));
    return parent ? remaining(s, parent).filter(line => scope.has(line.id)) : [];
  }
  const active = ['PO', 'SO'].includes(d.code)
    ? orderChildren(s, d)
    : Object.values(s.docs).filter(x => x.source === d.id && x.status !== '已取消' && x.code === {PR: 'PO'}[d.code]);
  return d.lines.map(l => {
    const factor = physicalQuantity({...l, qty: 1}, s, d.date, d.org);
    const consumed = active.reduce(
      (n, x) =>
        n +
        (['PO', 'SO'].includes(d.code)
          ? orderReservedQuantity(s, d, x, l)
          : x.lines
              .filter(z => (z.sourceLine || z.id) === l.id)
              .reduce(
                (total, z) =>
                  total + (x.orderClosure ? orderQuantityLimit(s, x, z) : physicalQuantity(z, s, x.date, x.org)),
                0
              )),
      0
    );
    return {
      ...l,
      closed: d.orderClosure ? q((physicalQuantity(l) - orderQuantityLimit(s, d, l)) / factor) : 0,
      remaining: d.orderClosure ? 0 : q((physicalQuantity(l, s, d.date, d.org) - consumed) / factor)
    };
  });
}

export function refreshPurchaseSource(s, document) {
  const order = document.code === 'RCV' ? s.docs[document.source] : document;
  const request = order?.code === 'PR' ? order : s.docs[order?.source];
  if (request?.code !== 'PR' || !['已批准', '已完成'].includes(request.status)) return;
  const candidates = [
    request,
    ...Object.values(s.docs).filter(
      doc =>
        doc.code === 'SRC' &&
        doc.fields['请购来源'] === request.id &&
        Object.keys(doc.transferRequests || {}).length &&
        ['已批准', '已完成'].includes(doc.status)
    )
  ];
  for (const parent of candidates) {
    const rows = remaining(s, parent),
      complete = rows.length > 0 && rows.every(line => line.remaining === 0);
    const status = complete ? '已完成' : '已批准',
      execution = parent.orderClosure
        ? '未转数量已终止'
        : complete
          ? '全部转单'
          : rows.some(line => line.remaining < Number(line.qty))
            ? '部分转单'
            : '未执行';
    if (parent.status !== status || parent.execution !== execution) {
      parent.status = status;
      parent.execution = execution;
      parent.version++;
    }
  }
}

// WP-FIX SAL-06 / SAL-18: exposure is the legal entity's credit occupation of the customer (creditExposure: other
// non-cancelled orders plus open receivables imported at opening). WP-FIX SAL-08: a strict prepayment order must hold
// prepayment for the shipment tasks being released (strictAmount, default the whole order); a task left with a
// shortfall is recorded on the task and stays unshipped. The order records its pending shortfall.
export function reserve(s, d, n, {strictAmount} = {}) {
  const other = creditExposure(s, d).total;
  const pre = s.allocations.filter(a => a.order === d.id).reduce((a, x) => a + x.amount, 0);
  const strict = d.fields['结算方式'] === '严格款到',
    required = strictAmount ?? n;
  ensure(
    !strict || pre >= required,
    `预收保障不足，请先确认到账并分配到订单（可用 ${pre / 100}，缺口 ${(required - pre) / 100}）`
  );
  const credit = strict ? 0 : Math.max(0, n - pre);
  ensure(other + credit <= creditLimitFor(s, d), '客户可用信用额度不足');
  d.credit = credit;
  d.commitment = n;
  d.pre = Math.min(pre, n);
  if (strict) d.shortfall = Math.max(0, n - pre);
  else delete d.shortfall;
}

// WP-FIX SAL-10: the guarantee covers the larger of the order quantity and the quantity already issued against it
// (an approved over-shipment tolerance lets a shipment exceed the order). `shipment` is the shipment being executed:
// its own lines count in place of its allocation, and for a strict order the prepayment must cover the issued tasks.
function issuedShipments(s, d, current) {
  return orderChildren(s, d).filter(
    child =>
      child.code === 'SHIP' &&
      (child.id === current?.id ||
        (child.status !== '已取消' && child.shipmentGate?.executedBy && !child.shipmentGate?.unloadReturn))
  );
}
function guaranteeQuantity(s, d, l, limit, current) {
  const issued = q(
    issuedShipments(s, d, current)
      .flatMap(child => child.lines)
      .filter(row => (row.sourceLine || row.id) === l.id)
      .reduce((n, row) => n + physicalQuantity(row), 0)
  );
  return Math.max(limit(s, d, l), issued);
}
export function refreshOrderGuarantee(s, d, limit = orderQuantityLimit, {shipment} = {}) {
  if (d.code !== 'SO') return;
  const n = amount({
    ...d,
    lines: d.lines.map(l => ({
      ...l,
      qty: guaranteeQuantity(s, d, l, limit, shipment) / physicalQuantity({...l, qty: 1})
    }))
  });
  const strictAmount =
    d.fields['结算方式'] === '严格款到' && shipment
      ? issuedShipments(s, d, shipment).reduce((total, child) => total + amount(child), 0)
      : undefined;
  reserve(s, d, n, {strictAmount});
}
