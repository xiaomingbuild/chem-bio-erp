// WP-FIX F7a — sales credit and guarantee rules (v1.0 §11.2, v1.1 G-销售-01; enterprise parameters Q10 by §7.1).
//   SAL-05 receivables carry the due date of the order's payment term; an overdue open receivable stops the order
//          guarantee and the shipment approval and execution, after a configurable number of grace days.
//   SAL-06 credit limits and exposure are kept per legal entity (法人) and business partner.
//   SAL-18 one exposure measure: credit held by the entity's non-cancelled orders (completed orders keep theirs until
//          collected) plus open receivables imported at opening, which carry no order credit.
//   SAL-08 / SAL-11 each shipment task of an order records its own guarantee: prepayment assigned to it, approved
//          credit and the shortfall still to be guaranteed. A strict prepayment task with a shortfall is not shipped.
import {requireThat as check, validDate} from './core.mjs';
import {amount} from './context.mjs';
import {organizationContext, sameLegalEntity} from './organization.mjs';
import {samePartnerReference} from './partner-identity.mjs';
import {orderChildren} from './order-balance.mjs';
import {enterpriseParameter, parameterReference} from './enterprise-parameters.mjs';

const text = value => String(value ?? '').trim();
const sum = (rows, key) => rows.reduce((n, row) => n + Number(row[key] || 0), 0);
const yuan = value => (Number(value || 0) / 100).toFixed(2).replace(/\.00$/, '');
const addDays = (value, days) =>
  new Date(Date.parse(validDate(value) + 'T00:00:00Z') + days * 86400000).toISOString().slice(0, 10);
const entityOf = (s, org) => organizationContext(s, org)?.legalEntity || org;
const sameEntity = (s, left, right) => left === right || sameLegalEntity(s, left, right);

// SAL-06: the stored key of a customer limit for one legal entity.
export const creditLimitKey = (s, org, partnerId) => `${partnerId}@${entityOf(s, org)}`;

// SAL-18: exposure of one customer within one legal entity, excluding the order being reserved.
export function creditExposure(s, d, {exclude = d?.id} = {}) {
  const name = text(d?.fields?.['客户'] || d?.customer);
  const partner = row =>
    samePartnerReference(row, d, {leftName: row.fields?.['客户'] ?? row.customer, rightName: name});
  const orders = Object.values(s.docs || {})
    .filter(
      row =>
        row.code === 'SO' &&
        row.id !== exclude &&
        row.status !== '已取消' &&
        Number(row.credit) > 0 &&
        sameEntity(s, row.org, d.org) &&
        partner(row)
    )
    .reduce((n, row) => n + Number(row.credit), 0);
  const opening = (s.receivables || [])
    .filter(
      row =>
        !row.order && row.type === '无条件应收' && Number(row.open) > 0 && sameEntity(s, row.org, d.org) && partner(row)
    )
    .reduce((n, row) => n + Number(row.open), 0);
  return {orders, opening, total: orders + opening};
}

// SAL-05: due date of a receivable from the order's payment term (configuration `paymentTerm`, key = the term text).
export function paymentTermDue(s, order, date) {
  const term = text(order?.fields?.['付款条件']);
  if (!term) return {due: undefined, basis: {reason: '订单未填写付款条件'}};
  const found = enterpriseParameter(s, 'paymentTerm', term, date, order.org);
  if (!found) return {due: undefined, basis: {term, reason: '付款条件账期未发布（Q10）'}};
  if (found.pending)
    return {
      due: undefined,
      basis: {term, reason: '付款条件账期待企业确认（Q10）', ...parameterReference(found.record)}
    };
  const days = Number(found.content.days);
  check(Number.isInteger(days) && days >= 0, `付款条件「${term}」的账期配置 ${found.rule.id} 无效（须为非负整天数）`);
  return {due: addDays(date, days), basis: {term, days, ...parameterReference(found.rule)}};
}

// SAL-05: an open unconditional receivable of the customer, within the legal entity, past its due date plus the
// configured grace days (configuration `overdueShipmentStop`, key 销售). An overdue item needs the parameter: when it
// is unpublished or pending, the guarantee or shipment stops with a 待企业确认 message rather than guessing a grace.
export function overdueReceivables(s, d, on) {
  const name = text(d?.fields?.['客户'] || d?.customer),
    dated = value => /^\d{4}-\d{2}-\d{2}$/.test(text(value));
  return (s.receivables || []).filter(
    row =>
      row.type === '无条件应收' &&
      Number(row.open) > 0 &&
      dated(row.due) &&
      row.due < on &&
      sameEntity(s, row.org, d.org) &&
      samePartnerReference(row, d, {leftName: row.customer, rightName: name})
  );
}
export function requireNoOverdueReceivable(s, d, on) {
  const candidates = overdueReceivables(s, d, on);
  if (!candidates.length) return null;
  const label = row => `${row.id}（到期 ${row.due}，未清 ${yuan(row.open)} 元）`;
  const found = enterpriseParameter(s, 'overdueShipmentStop', '销售', on, d.org);
  check(
    found && !found.pending,
    `客户存在逾期应收 ${candidates.map(label).join('、')}；逾期停发宽限天数待企业确认（Q10），不能办理订单保障或发货`
  );
  const grace = Number(found.content.graceDays);
  check(Number.isInteger(grace) && grace >= 0, `逾期停发宽限天数配置 ${found.rule.id} 无效（须为非负整天数）`);
  const overdue = candidates.filter(row => addDays(row.due, grace) < on);
  check(
    !overdue.length,
    `客户存在逾期应收 ${overdue.map(label).join('、')}，超过宽限 ${grace} 天，停止订单保障与发货（配置 ${found.rule.id} V${found.rule.version}）`
  );
  return {grace, rule: found.rule.id};
}

// SAL-08 / SAL-11: guarantee of one shipment task. Prepayment allocated to the task itself is used first; prepayment
// allocated to the order is shared among the order's tasks in the order they were created.
const strict = order => order?.fields?.['结算方式'] === '严格款到';
const openAllocation = row => Math.max(0, Number(row.amount || 0));
export function shipmentTasks(s, order) {
  return orderChildren(s, order).filter(row => row.code === 'SHIP' && row.status !== '已取消');
}
export function shipmentTaskGuarantee(s, order, shipment) {
  const tasks = shipmentTasks(s, order),
    rows = (s.allocations || []).filter(row => row.order === order.id && !row.receivable);
  // WP-FIX F7a R1 (SAL-11): prepayment allocated to a task that was cancelled returns to the order's shared pool.
  const active = new Set(tasks.map(task => task.id));
  let pool = sum(
    rows.filter(row => !row.shipment || !active.has(row.shipment)).map(row => ({n: openAllocation(row)})),
    'n'
  );
  for (const task of tasks) {
    const required = amount(task),
      direct = sum(
        rows.filter(row => row.shipment === task.id).map(row => ({n: openAllocation(row)})),
        'n'
      );
    const fromOrder = Math.min(pool, Math.max(0, required - direct));
    pool -= fromOrder;
    if (task.id !== shipment.id) continue;
    const pre = Math.min(required, direct + fromOrder),
      isStrict = strict(order);
    return {
      required,
      pre,
      direct,
      fromOrder,
      credit: isStrict ? 0 : required - pre,
      shortfall: isStrict ? required - pre : 0,
      basis: isStrict ? '严格款到：未到账部分只记待保障缺口，不占信用' : '预收优先，其余由获批信用保障'
    };
  }
  const required = amount(shipment);
  return {
    required,
    pre: 0,
    direct: 0,
    fromOrder: 0,
    credit: strict(order) ? 0 : required,
    shortfall: strict(order) ? required : 0
  };
}
export function recordShipmentGuarantee(s, order, shipment) {
  const guarantee = shipmentTaskGuarantee(s, order, shipment);
  shipment.guarantee = guarantee;
  return guarantee;
}
// Shipment approval and execution: the task is guaranteed in full and the customer has no overdue receivable.
export function requireShipmentRelease(s, shipment, on) {
  const order = s.docs[shipment.fields?.['销售订单'] || shipment.source];
  if (order?.code !== 'SO') return null;
  requireNoOverdueReceivable(s, shipment, on);
  const guarantee = recordShipmentGuarantee(s, order, shipment);
  check(
    !guarantee.shortfall,
    `发货任务 ${shipment.id} 待保障缺口 ${yuan(guarantee.shortfall)} 元（已分配预收 ${yuan(guarantee.pre)} 元，需 ${yuan(guarantee.required)} 元）；严格款到须到账分配后发货`
  );
  return guarantee;
}
