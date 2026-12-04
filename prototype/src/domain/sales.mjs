import {requireAccess} from './authorization.mjs';
import {
  copy,
  requireThat as check,
  quantity,
  cents,
  allocate,
  nextId,
  periodOf,
  assertPeriod,
  validDate,
  journal,
  audit,
  lineAmount,
  notApprover
} from './core.mjs';
import {physicalQuantity} from './configuration.mjs';
import {fulfilmentLineValue, portionWithCarry} from './commercial-values.mjs';
import {inventoryMove, stockSnapshot, recordStockChanges, activeRecallFor, placeUnderRecall} from './inventory.mjs';
import {exportControlBasis} from './export-trade.mjs';
import {restoreInventoryProvision} from './inventory-impairment.mjs';
import {capturePartnerReference, copyPartnerReference, samePartnerReference} from './partner-identity.mjs';
import {paymentTermDue} from './sales-credit.mjs';
import {revenueCurrencyBasis} from './finance-policy.mjs'; // WP-FIX SAL-17 (Q10/Q11)
import {goodsInTransitAccount, returnGoodsInTransit, transferRecognisedCost} from './sales-goods-in-transit.mjs';
const sum = (rows, key) => rows.reduce((n, r) => n + Number(r[key] || 0), 0);
function prorate(total, whole, before, qty) {
  return (
    allocate(total, [quantity(before + qty), quantity(whole - before - qty)])[0] -
    (before ? allocate(total, [before, quantity(whole - before)])[0] : 0)
  );
}
export function deliveryBalances(s, shipment) {
  const d = s.docs[shipment];
  check(d?.code === 'SHIP' && d.status === '已完成', '请选择已完成的出库单');
  return d.lines.map(l => {
    const delivered = sum(
      (s.deliveries || [])
        .filter(e => e.shipment === shipment)
        .flatMap(e => e.lines)
        .filter(r => r.sourceLine === l.id),
      'qty'
    );
    const returned = sum(
      (s.salesReturnLines || []).filter(r => r.shipment === shipment && r.sourceLine === l.id),
      'undeliveredQty'
    );
    return {...l, qty: physicalQuantity(l), delivered, remaining: quantity(physicalQuantity(l) - delivered - returned)};
  });
}
export function confirmDelivery(s, payload, user) {
  const d = s.docs[payload.shipment];
  check(d?.code === 'SHIP' && d.status === '已完成', '出库尚未完成');
  const deliveryDate = validDate(payload.date);
  assertPeriod(s, periodOf(deliveryDate));
  check(payload.requestId && payload.evidence?.trim(), '交付须有唯一回执标识和签收依据');
  check(payload.date >= d.date, '签收日期不能早于出库日期');
  check(!user.scope || d.org === user.scope, '不在该交付组织权限范围');
  const fingerprint = JSON.stringify(payload),
    prior = s.deliveries.find(e => e.request === payload.requestId);
  if (prior) {
    check(prior.fingerprint === fingerprint, '同一交付回执内容发生变化');
    return prior;
  }
  check(Array.isArray(payload.lines), '交付明细不能为空');
  const lines = payload.lines.map(l => {
    const source = deliveryBalances(s, d.id).find(r => r.id === l.sourceLine),
      qty = quantity(l.qty);
    check(source && qty > 0 && qty <= source.remaining, '交付数量超过已出库未交付数量');
    const original = d.lines.find(r => r.id === l.sourceLine),
      value = fulfilmentLineValue(d, original);
    const priorAmount = sum(
      s.deliveries
        .filter(e => e.shipment === d.id)
        .flatMap(e => e.lines)
        .filter(r => r.sourceLine === l.sourceLine),
      'net'
    );
    return {
      id: nextId(s, 'DL'),
      sourceLine: l.sourceLine,
      batch: source.batch,
      item: source.item,
      qty,
      ...portionWithCarry(value, source.qty, source.delivered, qty, priorAmount)
    };
  });
  check(lines.length && new Set(lines.map(l => l.sourceLine)).size === lines.length, '交付行不能为空或重复');
  const evidenceType = payload.evidenceType || '交付签收',
    bill = evidenceType === '提单' ? billOfLadingEvidence(s, d, payload, lines, deliveryDate) : null;
  check(['交付签收', '提单'].includes(evidenceType), '交付证据类型只能为交付签收或提单');
  const e = {
    id: nextId(s, 'DELIVERY'),
    request: payload.requestId,
    fingerprint,
    shipment: d.id,
    order: d.fields['销售订单'] || d.source,
    customer: d.fields['客户'],
    org: d.org,
    date: deliveryDate,
    period: periodOf(deliveryDate),
    evidence: payload.evidence.trim(),
    evidenceType,
    ...(bill ? {bill} : {}),
    lines,
    net: sum(lines, 'net'),
    recognized: 0,
    status: bill ? '已装船（提单）' : '已签收'
  };
  copyPartnerReference(d, e);
  s.deliveries.push(e);
  d.deliveryStatus = deliveryBalances(s, d.id).every(l => l.remaining === 0) ? '已交付' : '部分交付';
  return e;
}
// WP-FIX SAL-12 (§11.3 SH08–09): the delivery evidence follows the revenue policy of the order. An export order whose
// control transfers on shipment records the bill of lading of its export business as the delivery event — no customer
// signature is invented — and only up to the quantity that bill covers for this shipment. A domestic order has no bill.
function billOfLadingEvidence(s, d, payload, lines, date) {
  const order = d.fields['销售订单'] || d.source,
    number = String(payload.billNumber || payload.evidence || '').trim();
  const exports = Object.values(s.docs).filter(
    x =>
      x.code === 'EXPORT' && x.org === d.org && x.fields?.['订单'] === order && !['已取消', '已作废'].includes(x.status)
  );
  check(exports.length, '只有出口订单可以按提单登记交付；内销须登记客户签收');
  const owner = exports.find(x => (x.exportLogistics?.bills || []).some(b => b.number === number)),
    bill = owner?.exportLogistics.bills.find(b => b.number === number);
  check(bill && bill.shipment === d.id, '请选择本出口业务为该出库登记的提单号');
  check(date >= bill.issuedOn, '按提单登记的交付日期不能早于提单签发日期');
  const used = sum(
    (s.deliveries || []).filter(e => e.bill?.number === number).flatMap(e => e.lines),
    'qty'
  );
  check(
    quantity(used + sum(lines, 'qty')) <= quantity(bill.qty),
    `按提单登记的交付数量超过提单装运数量 ${bill.qty} kg`
  );
  return {export: owner.id, number, issuedOn: bill.issuedOn, qty: bill.qty, carrier: bill.carrier};
}
// WP-FIX SAL-15 (§11.4, §14.4 U25): goods returned after the customer signed for them no longer carry revenue. Per
// shipment, the recognisable amount is the signed value less the value of delivered goods returned, less the revenue
// still standing (recognised less the part already reversed through a return settlement or a return credit note).
function returnedDeliveredValue(s, shipment) {
  const ship = s.docs[shipment];
  if (ship?.code !== 'SHIP') return 0;
  return ship.lines.reduce((n, line) => {
    const qty = quantity(
      sum(
        (s.salesReturnLines || [])
          .filter(r => r.shipment === shipment && r.sourceLine === line.id)
          .map(r => ({qty: quantity(r.qty - (r.undeliveredQty || 0))})),
        'qty'
      )
    );
    return (
      n +
      (qty > 0
        ? prorate(fulfilmentLineValue(ship, line), physicalQuantity(line), 0, Math.min(qty, physicalQuantity(line)))
        : 0)
    );
  }, 0);
}
function returnReversedRevenue(s, shipment) {
  return sum(
    (s.salesAdjustments || []).filter(
      a => a.return && (a.shipment || s.docs[a.return]?.fields?.['原发货单']) === shipment
    ),
    'net'
  );
}
// WP-FIX AUD-1-sales-finance-cost-1/-11 (§14.4 U25, §11.4, 信用 N05): the revenue side of one sales return. `value`
// is the signed (delivered) value returned; `settled` the revenue already reversed for it (return settlement or return
// credit note); `excluded` the part whose revenue never stood because the return came before that revenue was recognised
// (the recognisable amount already leaves it out); `outstanding` is what a return settlement may still reverse.
const deliveredReturnQty = row => quantity(row.qty - (row.undeliveredQty || 0));
function returnLineValue(s, row) {
  const ship = s.docs[row.shipment],
    line = ship?.lines.find(l => l.id === row.sourceLine),
    qty = deliveredReturnQty(row);
  return line && qty > 0
    ? prorate(fulfilmentLineValue(ship, line), physicalQuantity(line), 0, Math.min(qty, physicalQuantity(line)))
    : 0;
}
export function returnRevenueState(s, returnId) {
  const d = s.docs[returnId],
    rows = (s.salesReturnLines || []).filter(r => r.source === returnId);
  const value = rows.reduce((n, r) => n + returnLineValue(s, r), 0),
    settled = sum(
      (s.salesAdjustments || []).filter(a => a.return === returnId),
      'net'
    ),
    excluded = Number(d?.returnRevenue?.excluded || 0);
  return {value, settled, excluded, outstanding: Math.max(0, value - settled - excluded), rows};
}
// Revenue standing for a shipment's returned goods: recognised revenue (less what returns already reversed) above the
// value the customer kept. A return whose value is not covered by it was never recognised.
function shipmentRevenueExcess(s, shipment, {except} = {}) {
  const events = (s.deliveries || []).filter(e => e.shipment === shipment),
    kept = sum(events, 'net') - returnedDeliveredValue(s, shipment),
    standing = sum(events, 'recognized') - returnReversedRevenue(s, shipment);
  const others = [
    ...new Set(
      (s.salesReturnLines || []).filter(r => r.shipment === shipment && r.source !== except).map(r => r.source)
    )
  ].reduce((n, id) => n + returnRevenueState(s, id).outstanding, 0);
  return Math.max(0, standing - kept - others);
}
// The part of a return whose revenue was never recognised is settled without touching revenue: it is recorded on the
// return, the order's credit and commitment are released by it, and the return is settled when nothing is left.
function excludeReturnRevenue(s, d, amount, {at, source, date}) {
  if (!(amount > 0)) return 0;
  const record = (d.returnRevenue ||= {excluded: 0, events: []});
  record.excluded += amount;
  record.events.push({at, source, date, amount});
  const ship = s.docs[d.fields?.['原发货单']],
    order = s.docs[ship?.fields?.['销售订单'] || ship?.source];
  if (order?.code === 'SO') {
    const released = Math.min(amount, Number(order.credit || 0));
    order.commitment = Math.max(0, Number(order.commitment || 0) - amount);
    order.credit = Number(order.credit || 0) - released;
    record.events.at(-1).creditReleased = released;
  }
  return amount;
}
function settleReturnStatus(s, d) {
  const state = returnRevenueState(s, d.id);
  if (state.value > 0 && state.outstanding === 0) d.financial = '已退货结算';
  return state;
}
// The part of a return's outstanding value that no recognised revenue of its shipment stands for any more.
function neverRecognised(s, d) {
  const state = returnRevenueState(s, d.id);
  return (
    state.outstanding - Math.min(state.outstanding, shipmentRevenueExcess(s, d.fields?.['原发货单'], {except: d.id}))
  );
}
// At recognition the recognisable amount has left out every earlier return, so whatever revenue such a return could
// still reverse was never recognised: it is excluded, not reversed later (no double deduction).
function excludeReturnsAtRecognition(s, shipment, {source, date}) {
  for (const id of [...new Set((s.salesReturnLines || []).filter(r => r.shipment === shipment).map(r => r.source))]) {
    const d = s.docs[id];
    if (d?.code !== 'RET') continue;
    excludeReturnRevenue(s, d, neverRecognised(s, d), {at: '收入确认', source, date});
    settleReturnStatus(s, d);
  }
}
// WP-FIX AUD-1-sales-finance-cost-12 (关账 N01/N05): returns that still carry recognised revenue to reverse.
export function pendingReturnSettlements(s, {org, period}) {
  return Object.values(s.docs || {})
    .filter(
      d =>
        d.code === 'RET' &&
        d.status === '已完成' &&
        d.org === org &&
        (!period || periodOf(d.date) <= period) &&
        ['待退货结算', '部分退货结算'].includes(d.financial)
    )
    .map(d => {
      const {value, settled, excluded, outstanding} = returnRevenueState(s, d.id);
      return {
        id: d.id,
        financial: d.financial,
        value,
        settled,
        excluded,
        outstanding: outstanding - neverRecognised(s, d)
      };
    })
    .filter(row => row.outstanding > 0);
}
function recognisableByShipment(s, shipment) {
  const events = (s.deliveries || []).filter(e => e.shipment === shipment),
    returned = returnedDeliveredValue(s, shipment);
  return {
    returned,
    room: Math.max(0, sum(events, 'net') - returned - (sum(events, 'recognized') - returnReversedRevenue(s, shipment)))
  };
}
export function revenueApprovalBasis(s, d) {
  check(d?.code === 'AR', '收入审批依据只适用于应收与收入单');
  const ref = d.fields['交付证据'] || d.source,
    candidates = (s.deliveries || []).filter(e => e.id === ref || e.shipment === ref),
    selected = candidates.filter(e => e.org === d.org && e.date <= d.date),
    net = cents(d.fields['收入金额']);
  check(candidates.length, '请先登记实际交付和签收依据');
  check(selected.length, '交付组织不一致或收入日期早于签收');
  check(net > 0, '收入金额须大于零');
  const right = d.fields['收款权'];
  check(['无条件应收', '附条件合同资产'].includes(right), '请选择收款权类型');
  let rest = net;
  const deliveries = [],
    rooms = new Map();
  for (const e of selected) {
    if (!rooms.has(e.shipment)) rooms.set(e.shipment, recognisableByShipment(s, e.shipment));
    const room = rooms.get(e.shipment),
      available = Math.min(e.net - e.recognized, room.room),
      amount = Math.min(rest, available);
    // The returned value is part of the approved basis only once a return exists, so a later return invalidates the approval.
    if (amount > 0) {
      deliveries.push({
        delivery: e.id,
        shipment: e.shipment,
        date: e.date,
        net: e.net,
        recognized: e.recognized,
        amount,
        ...(room.returned ? {returned: room.returned} : {})
      });
      rest -= amount;
      room.room -= amount;
    }
    if (!rest) break;
  }
  const returned = [...rooms.values()].reduce((n, room) => n + room.returned, 0);
  check(
    rest === 0,
    returned
      ? '收入超过已交付未确认金额（已扣除交付后退回的 ' + (returned / 100).toFixed(2) + ' 元）'
      : '收入超过已交付未确认金额'
  );
  const validSources = new Set([ref, ...selected.map(event => event.shipment)]);
  check(
    d.lines?.length && d.lines.every(line => validSources.has(line.source) && line.right === right),
    '收入明细须与交付来源及收款权一致'
  );
  check(d.lines.reduce((total, line) => total + cents(line.amount), 0) === net, '收入明细金额合计须等于本次收入金额');
  // F-EXPORT-N06: revenue of an export order carries the current finance control-transfer assessment of its exports.
  const exportControl = exportControlBasis(
    s,
    [...new Set(deliveries.map(row => s.deliveries.find(e => e.id === row.delivery)?.order).filter(Boolean))],
    d.org
  );
  // WP-FIX SAL-12: a bill-of-lading delivery carries revenue only when finance assessed that control transferred on the bill.
  const billOrders = new Set(
    deliveries
      .map(row => s.deliveries.find(e => e.id === row.delivery))
      .filter(e => e?.evidenceType === '提单')
      .map(e => e.order)
  );
  for (const order of billOrders)
    check(
      (exportControl || []).some(row => row.order === order && row.evidenceType === '提单'),
      '按提单登记的交付须经财务控制权评估确认以提单为控制权转移证据后才能确认收入'
    );
  // WP-FIX SAL-17 (Q10/Q11): revenue of a foreign-currency order keeps its original and base currency, the order rate and
  // the currency-policy version in the approval basis; a missing or pending policy stops the submission.
  const orderBases = [
    ...new Set(deliveries.map(row => s.deliveries.find(e => e.id === row.delivery)?.order).filter(Boolean))
  ].map(id => revenueCurrencyBasis(s, s.docs[id], d.date, d.org));
  check(
    new Set(orderBases.map(x => JSON.stringify(x))).size <= 1,
    '同一收入单的订单币种或汇率不同，请按订单分别确认收入'
  );
  const currency = orderBases[0] || null;
  return {
    reference: ref,
    org: d.org,
    date: d.date,
    right,
    net,
    deliveries,
    ...(exportControl ? {exportControl} : {}),
    ...(currency ? {currency} : {})
  };
}
export function requireRevenueApprovalBasis(s, d) {
  const approved = d.revenueApprovalBasis;
  let current;
  // WP-FIX SAL-15: a return (or any other change) that leaves the approved amount without basis invalidates the approval.
  try {
    current = revenueApprovalBasis(s, d);
  } catch (error) {
    if (!approved) throw error;
    check(false, '收入审批依据已失效（' + error.message + '），须退回重审');
  }
  // WP-FIX F8c R1 SAL-17: when the currency basis differs, the message names the currency policy and rate. A basis approved
  // before F8c has no currency part; it is not accepted silently, because its approver never saw the rate and policy.
  if (approved && current?.currency && JSON.stringify(approved.currency) !== JSON.stringify(current.currency)) {
    const show = x =>
      `${x.originalCurrency} 汇率 ${x.rate}（${x.rateSource}，政策 ${x.policy ? `${x.policy.rule} V${x.policy.version}` : '无'}）`;
    check(
      approved.currency,
      `送审批准版本未记录外币政策与汇率（WP-FIX F8c 前送审；当前 ${show(current.currency)}），须退回按外币与汇率政策重审`
    );
    check(
      false,
      `外币政策或汇率已偏离送审批准版本（送审：${show(approved.currency)}；当前：${show(current.currency)}），须退回重审`
    );
  }
  check(
    approved && JSON.stringify(approved) === JSON.stringify(current),
    '收入金额、收款权或交付余额已偏离送审批准版本，须退回重审'
  );
  return approved;
}
// WP-FIX SAL-05: the receivable carries the due date of the order's payment term. WP-FIX SAL-16 (§11.1 AR-01, §14.4
// U36): a conditional right (合同资产) first absorbs the prepayment still allocated to the order — Dr 2203 for that
// part, kept as clearing records so a later reversal restores the allocation — and only the rest is a contract asset.
// WP-FIX SAL-09: invoice lines issued before recognition join this one receivable. WP-FIX SAL-07: the recognised
// share of each shipment's cost moves from 1406 发出商品 to 6401.
export function recognizeRevenue(s, d) {
  const prior = s.receivables.find(a => a.source === d.id);
  if (prior) return prior;
  const basis = requireRevenueApprovalBasis(s, d),
    net = basis.net,
    matches = basis.deliveries.map(row => ({delivery: row.delivery, amount: row.amount}));
  for (const row of basis.deliveries) {
    const e = s.deliveries.find(candidate => candidate.id === row.delivery);
    check(e, '批准的交付事件不存在');
    e.recognized += row.amount;
  }
  const first = s.deliveries.find(e => e.id === basis.deliveries[0].delivery),
    type = basis.right,
    order = s.docs[first.order],
    term = paymentTermDue(s, order, d.date);
  const ar = {
    id: nextId(s, 'AR3'),
    source: d.id,
    ship: first.shipment,
    shipment: first.shipment,
    order: first.order,
    customer: first.customer,
    org: d.org,
    date: d.date,
    period: periodOf(d.date),
    type,
    netAmount: net,
    amount: net,
    open: net,
    tax: 0,
    invoicedNet: 0,
    reversedNet: 0,
    initialType: type,
    version: 1,
    deliveries: matches,
    ...(term.due ? {due: term.due} : {}),
    dueBasis: term.basis
  };
  s.receivables.push(ar);
  copyPartnerReference(d, ar);
  const partnerAux = {aux: ar.customer, auxiliaryId: ar.partnerId, auxiliaryRole: '客户'};
  let applied = 0;
  if (type !== '无条件应收' && ar.order) {
    for (const a of s.allocations.filter(row => row.order === ar.order && !row.receivable && row.amount > row.used)) {
      const take = Math.min(net - applied, a.amount - a.used);
      if (take <= 0) continue;
      a.used += take;
      applied += take;
      const m = {
        id: nextId(s, 'CASHMATCH'),
        source: d.id,
        receivable: ar.id,
        fund: a.fund,
        order: ar.order,
        customer: ar.customer,
        amount: take,
        creditReleased: 0,
        kind: '预收冲减合同资产',
        org: d.org,
        date: d.date,
        period: ar.period
      };
      copyPartnerReference(ar, m);
      s.cashMatches.push(m);
    }
    if (applied) {
      ar.open -= applied;
      ar.prepaymentApplied = applied;
    }
  }
  journal(s, {
    source: d.id,
    type: '收入确认',
    period: ar.period,
    org: d.org,
    date: d.date,
    maker: d.maker,
    lines: [
      ...(applied ? [{account: '2203 合同负债', debit: applied / 100, ...partnerAux}] : []),
      ...(net - applied
        ? [
            {
              account: type === '无条件应收' ? '1122 应收账款' : '1131 合同资产',
              debit: (net - applied) / 100,
              ...partnerAux
            }
          ]
        : []),
      {account: '6001 主营业务收入', credit: net / 100, ...partnerAux}
    ]
  });
  attachPendingInvoiceLines(s, ar, new Set(basis.deliveries.map(row => row.shipment)));
  const byShipment = new Map();
  for (const row of basis.deliveries) byShipment.set(row.shipment, (byShipment.get(row.shipment) || 0) + row.amount);
  for (const [shipment, amount] of byShipment)
    transferRecognisedCost(s, {
      shipment,
      amount,
      source: d.id,
      date: d.date,
      org: d.org,
      maker: d.maker,
      customer: ar.customer
    });
  for (const shipment of byShipment.keys()) excludeReturnsAtRecognition(s, shipment, {source: d.id, date: d.date}); // WP-FIX AUD-1-sales-finance-cost-1
  return ar;
}
// WP-FIX SAL-16: invoice tax on a contract asset is an unconditional receivable of its own (the contract asset keeps the
// conditional net only). One tax receivable per contract asset accumulates the invoiced tax.
function taxReceivableFor(s, ar, date) {
  let row = s.receivables.find(item => item.kind === '开票税额' && item.parent === ar.id);
  if (!row) {
    row = {
      id: nextId(s, 'AR3'),
      source: ar.source + ':开票税额',
      kind: '开票税额',
      parent: ar.id,
      ship: ar.ship,
      shipment: ar.ship,
      order: ar.order,
      customer: ar.customer,
      org: ar.org,
      date,
      period: periodOf(date),
      type: '无条件应收',
      netAmount: 0,
      amount: 0,
      open: 0,
      tax: 0,
      invoicedNet: 0,
      reversedNet: 0,
      initialType: '无条件应收',
      version: 1,
      deliveries: [],
      ...(ar.due ? {due: ar.due} : {}),
      dueBasis: ar.dueBasis
    };
    copyPartnerReference(ar, row);
    s.receivables.push(row);
  }
  return row;
}
function addInvoiceTax(s, ar, tax, date) {
  if (!tax) return ar;
  const target = ar.type === '无条件应收' ? ar : taxReceivableFor(s, ar, date);
  target.amount += tax;
  target.open += tax;
  target.tax = (target.tax || 0) + tax;
  target.version++;
  if (target !== ar) ar.version++;
  return target;
}
// WP-FIX SAL-09: lines invoiced before recognition (tax already booked to 1122) join the receivable, within its net.
// WP-FIX F7a R1 (SAL-09, U36): a line above the net still open on the receivable (a partial recognition) is split — the
// part that fits joins this receivable with its share of quantity and tax, the rest stays pending as a line of the same
// invoice (splitFrom) and joins the receivable of the next recognition. No invoice line is left without a way forward.
function splitPendingInvoiceLine(s, invoice, line, net) {
  const qty = quantity((line.qty * net) / line.net),
    tax = Math.round((line.tax * net) / line.net);
  const rest = {
    ...line,
    id: nextId(s, 'SIL'),
    qty: quantity(line.qty - qty),
    net: line.net - net,
    tax: line.tax - tax,
    roundingAdjustment: 0,
    receivable: null,
    pendingRevenue: true,
    splitFrom: line.id
  };
  Object.assign(line, {qty, net, tax, splitInto: rest.id});
  invoice.lines.splice(invoice.lines.indexOf(line) + 1, 0, rest);
  invoice.version = (invoice.version || 1) + 1;
}
function attachPendingInvoiceLines(s, ar, shipments) {
  for (const invoice of (s.salesInvoices || []).filter(
    row => row.org === ar.org && samePartnerReference(row, ar, {leftName: row.customer, rightName: ar.customer})
  ))
    for (const line of [...invoice.lines]) {
      if (line.receivable || !line.pendingRevenue || !shipments.has(line.shipment)) continue;
      if (Number(line.creditedQty || 0) >= Number(line.qty)) continue; // WP-FIX AUD-1-sales-finance-cost-10: credited against a return, never revenue
      const room = (ar.netAmount ?? ar.amount) - (ar.invoicedNet || 0) - (ar.unbilledReversed || 0);
      if (room <= 0) continue;
      if (line.net > room) splitPendingInvoiceLine(s, invoice, line, room);
      ar.invoicedNet += line.net;
      line.receivable = ar.id;
      line.pendingRevenue = false;
      const target = addInvoiceTax(s, ar, line.tax, ar.date);
      if (target !== ar) line.taxReceivable = target.id;
    }
}
// Invoice tax issued before revenue recognition: booked to 1122 at invoicing and carried on the invoice until it joins
// the receivable (ledger subledger 1122 counts it).
export function pendingInvoiceTax(s, {org, period}) {
  return (s.salesInvoices || [])
    .filter(row => row.org === org && (!period || row.period <= period))
    .flatMap(row => row.lines)
    .filter(line => line.pendingRevenue && !line.receivable)
    .reduce((n, line) => n + Number(line.tax || 0) - Number(line.creditedTax || 0), 0);
}
export function salesInvoiceRows(s, shipment) {
  return deliveryBalances(s, shipment).map(l => {
    const issued = s.salesInvoices.flatMap(i => i.lines.filter(r => r.shipment === shipment && r.sourceLine === l.id));
    return {...l, invoiced: quantity(sum(issued, 'qty')), remaining: quantity(l.delivered - sum(issued, 'qty'))};
  });
}
function issueSalesInvoice(s, payload, user) {
  check(payload.number?.trim() && payload.customer, '请填写销售发票号和客户');
  assertPeriod(s, periodOf(payload.date));
  const partyDocument = {
    id: payload.number,
    code: 'SI',
    org: payload.org || s.organization,
    date: payload.date,
    status: '草稿',
    fields: {客户: payload.customer}
  };
  capturePartnerReference(s, partyDocument);
  const existing = s.salesInvoices.find(i => i.number === payload.number && i.org === (payload.org || s.organization));
  check(!existing, '该销售发票号已经登记');
  const lines = [];
  check(payload.lines?.length, '请添加销售发票明细');
  for (const l of payload.lines) {
    const d = s.docs[l.shipment];
    check(
      d &&
        samePartnerReference(d, partyDocument, {leftName: d.fields?.['客户'], rightName: payload.customer}) &&
        d.org === (payload.org || s.organization),
      '出库客户或组织与发票不一致'
    );
    const source = salesInvoiceRows(s, l.shipment).find(r => r.id === l.sourceLine);
    check(source, '销售发票没有有效交付行');
    const inRequest = lines
        .filter(r => r.shipment === l.shipment && r.sourceLine === l.sourceLine)
        .reduce((n, r) => n + r.qty, 0),
      qty = quantity(l.qty);
    check(qty > 0 && qty <= quantity(source.remaining - inRequest), '开票数量超过已交付未开票量');
    const delivered = (s.deliveries || [])
      .filter(e => e.shipment === d.id)
      .flatMap(e => e.lines)
      .filter(r => r.sourceLine === l.sourceLine);
    const priorLines = [...s.salesInvoices.flatMap(i => i.lines), ...lines].filter(
      r => r.shipment === d.id && r.sourceLine === l.sourceLine
    );
    const {net, roundingAdjustment} = portionWithCarry(
      sum(delivered, 'net'),
      source.delivered,
      quantity(source.invoiced + inRequest),
      qty,
      sum(priorLines, 'net')
    );
    // WP-FIX SAL-09 (§11.1 AR-01, §14.4 U36): a delivery may be invoiced before its revenue is recognised. Without a
    // receivable the line waits on the invoice (pendingRevenue) and joins the receivable formed at recognition.
    const recognised = (s.receivables || []).some(a => a.ship === l.shipment && a.kind !== '开票税额');
    const ar = l.receivable || recognised ? s.receivables.find(a => a.id === l.receivable) : null;
    if (ar || recognised) {
      check(
        ar &&
          ar.ship === l.shipment &&
          ar.org === d.org &&
          ar.kind !== '开票税额' &&
          samePartnerReference(ar, partyDocument, {leftName: ar.customer, rightName: payload.customer}),
        '请选择该交付对应收入确认记录'
      );
      check(ar.date <= payload.date, '开票日期不能早于所选收入确认');
      check(
        net <= (ar.netAmount ?? ar.amount) - (ar.invoicedNet || 0) - (ar.unbilledReversed || 0),
        '开票金额超过该笔已确认收入未票余额'
      );
    }
    const taxRate = Number(l.taxRate || 0);
    check(taxRate >= 0 && taxRate <= 100, '税率须在0至100之间');
    const tax = lineAmount(net / 100, taxRate / 100);
    const row = {
      id: nextId(s, 'SIL'),
      shipment: l.shipment,
      sourceLine: l.sourceLine,
      batch: source.batch,
      item: source.item,
      qty,
      net,
      tax,
      taxRate,
      roundingAdjustment,
      receivable: ar?.id || null,
      ...(ar ? {} : {pendingRevenue: true}),
      creditedQty: 0,
      creditedNet: 0,
      creditedTax: 0
    };
    // WP-FIX SAL-16: invoice tax is an unconditional right to collect; on a contract asset it forms its own receivable.
    if (ar) {
      ar.invoicedNet = (ar.invoicedNet || 0) + net;
      const target = addInvoiceTax(s, ar, tax, payload.date);
      if (target !== ar) row.taxReceivable = target.id;
      if (!tax) ar.version++;
    }
    const party = ar || {customer: payload.customer, partnerId: partyDocument.partnerId};
    if (tax)
      journal(s, {
        source: row.id,
        type: '销售开票税额',
        period: periodOf(payload.date),
        org: d.org,
        date: payload.date,
        maker: user.id,
        lines: [
          {
            account: '1122 应收账款',
            debit: tax / 100,
            aux: party.customer,
            auxiliaryId: party.partnerId,
            auxiliaryRole: '客户'
          },
          {
            account: '222102 销项税额',
            credit: tax / 100,
            aux: party.customer,
            auxiliaryId: party.partnerId,
            auxiliaryRole: '客户'
          }
        ]
      });
    lines.push(row);
  }
  const invoice = {
    id: nextId(s, 'SI'),
    number: payload.number,
    customer: payload.customer,
    org: payload.org || s.organization,
    date: payload.date,
    period: periodOf(payload.date),
    lines,
    net: sum(lines, 'net'),
    tax: sum(lines, 'tax'),
    total: sum(lines, 'net') + sum(lines, 'tax'),
    status: '已开票',
    version: 1
  };
  copyPartnerReference(partyDocument, invoice);
  s.salesInvoices.push(invoice);
  return invoice;
}
function reverseRevenue(s, ar, {net, tax, source, date, reason, maker}) {
  const gross = net + tax;
  check(net >= 0 && tax >= 0 && gross > 0, '调整金额须大于零');
  check(net <= (ar.netAmount ?? ar.amount) - (ar.reversedNet || 0), '累计收入调整超过原确认收入');
  check(gross <= ar.amount, '红冲超过剩余应收原额');
  const unpaid = Math.min(gross, ar.open),
    paid = gross - unpaid;
  let remaining = paid;
  for (const match of (s.cashMatches || [])
    .filter(m => m.receivable === ar.id)
    .slice()
    .reverse()) {
    const take = Math.min(remaining, match.amount - (match.reversed || 0));
    if (!take) continue;
    check(match.date && date >= match.date, '红冲日期不能早于被恢复的收款核销日期');
    let allocated = take;
    for (const a of s.allocations
      .filter(a => a.order === ar.order && a.fund === match.fund)
      .slice()
      .reverse()) {
      const n = Math.min(allocated, a.used);
      a.used -= n;
      a.amount -= n;
      allocated -= n;
      const f = s.funds.find(f => f.id === a.fund);
      f.allocated -= n;
    }
    check(allocated === 0, '原核销分配记录不完整');
    match.reversed = (match.reversed || 0) + take;
    (match.reversals ||= []).push({source, amount: take, date, period: periodOf(date)});
    remaining -= take;
  }
  check(remaining === 0, '已收款调整缺少可追溯到账核销');
  ar.open -= unpaid;
  ar.amount -= gross;
  ar.reversedNet = (ar.reversedNet || 0) + net;
  ar.tax = (ar.tax || 0) - tax;
  ar.version++;
  const order = s.docs[ar.order];
  if (order) {
    order.commitment = Math.max(0, (order.commitment || 0) - net);
    order.credit = Math.max(0, (order.credit || 0) - unpaid);
  }
  const partnerAux = {aux: ar.customer, auxiliaryId: ar.partnerId, auxiliaryRole: '客户'};
  journal(s, {
    source,
    type: '销售收入与税额调整',
    period: periodOf(date),
    org: ar.org,
    date,
    maker,
    lines: [
      {account: '6001 主营业务收入', debit: net / 100, ...partnerAux},
      ...(tax ? [{account: '222102 销项税额', debit: tax / 100, ...partnerAux}] : []),
      ...(unpaid
        ? [{account: ar.type === '无条件应收' ? '1122 应收账款' : '1131 合同资产', credit: unpaid / 100, ...partnerAux}]
        : []),
      ...(paid ? [{account: '2203 合同负债', credit: paid / 100, ...partnerAux}] : [])
    ]
  });
  const adjustment = {
    id: source,
    receivable: ar.id,
    net,
    tax,
    gross,
    unpaid,
    refundable: paid,
    org: ar.org,
    date,
    period: periodOf(date),
    reason
  };
  s.salesAdjustments.push(adjustment);
  return adjustment;
}
function creditSalesInvoice(s, payload, user) {
  const invoice = s.salesInvoices.find(i => i.id === payload.invoice);
  check(invoice, '原销售发票不存在');
  check(payload.reason?.trim(), '请填写红冲依据');
  validDate(payload.date);
  assertPeriod(s, periodOf(payload.date));
  check(!user.scope || invoice.org === user.scope, '不在发票组织权限范围');
  check(payload.date >= invoice.date, '红冲日期不能早于原销售发票');
  const lines = [];
  for (const l of payload.lines) {
    let original = invoice.lines.find(r => r.id === l.line);
    const qty = quantity(l.qty);
    check(original && qty > 0 && qty <= quantity(original.qty - original.creditedQty), '红冲数量超过原票未冲量');
    // WP-FIX AUD-1-sales-finance-cost-10 (§14.4 U25+U36, §11.4): a line invoiced before recognition whose goods came back
    // before that revenue was recognised is credited against the return: its tax is reversed, revenue is not touched.
    const pending = !original.receivable && original.pendingRevenue;
    check(
      original.receivable || (pending && payload.return),
      '该发票行尚未确认收入，须先确认收入后按原收入记录办理红冲（签收后退回的货可引用退货单红冲该发票行）'
    );
    if (payload.return) {
      const returned = s.docs[payload.return];
      check(
        returned?.code === 'RET' && returned.status === '已完成' && returned.org === invoice.org,
        '退货红冲需要同组织已完成退货单'
      );
      const physical = (s.salesReturnLines || []).filter(
        r => r.source === returned.id && r.shipment === original.shipment && r.sourceLine === original.sourceLine
      );
      const credited = (s.salesAdjustments || [])
        .filter(
          r => r.return === returned.id && r.shipment === original.shipment && r.sourceLine === original.sourceLine
        )
        .reduce((n, r) => n + (r.qty || 0), 0);
      // WP-FIX AUD-1-sales-finance-cost-1: the returned quantity whose revenue was excluded at recognition is not credited against revenue again.
      const state = returnRevenueState(s, returned.id),
        excludedQty = state.value
          ? quantity((physical.reduce((n, r) => n + deliveredReturnQty(r), 0) * state.excluded) / state.value)
          : 0;
      if (pending)
        check(
          qty <=
            quantity(
              sum(
                physical.map(r => ({qty: deliveredReturnQty(r)})),
                'qty'
              ) - credited
            ),
          '红冲数量超过所选退货行已签收退回的未结算量'
        );
      else
        check(
          qty <= quantity(sum(physical, 'qty') - excludedQty - credited),
          excludedQty > 0
            ? `红冲数量超过所选退货行未结算量（其中 ${excludedQty} kg 退货在收入确认前发生，确认收入时已扣除）`
            : '红冲数量超过所选退货行未结算量'
        );
    }
    if (pending) {
      if (qty < quantity(original.qty - original.creditedQty)) {
        splitPendingInvoiceLine(s, invoice, original, prorate(original.net, original.qty, original.creditedQty, qty));
        original = invoice.lines.find(r => r.id === l.line);
      }
      const net = original.net - original.creditedNet,
        tax = original.tax - original.creditedTax,
        id = nextId(s, 'SALESADJ'),
        partnerAux = {aux: invoice.customer, auxiliaryId: invoice.partnerId, auxiliaryRole: '客户'};
      if (tax)
        journal(s, {
          source: id,
          type: '销售开票税额红冲',
          period: periodOf(payload.date),
          org: invoice.org,
          date: payload.date,
          maker: user.id,
          lines: [
            {account: '222102 销项税额', debit: tax / 100, ...partnerAux},
            {account: '1122 应收账款', credit: tax / 100, ...partnerAux}
          ]
        });
      s.salesAdjustments.push({
        id,
        receivable: null,
        pendingInvoice: true,
        net: 0,
        invoiceNet: net,
        tax,
        gross: tax,
        unpaid: tax,
        refundable: 0,
        org: invoice.org,
        date: payload.date,
        period: periodOf(payload.date),
        reason: payload.reason,
        invoice: invoice.id,
        invoiceLine: original.id,
        return: payload.return,
        shipment: original.shipment,
        sourceLine: original.sourceLine,
        qty: quantity(original.qty - original.creditedQty)
      });
      lines.push({id, line: original.id, qty: quantity(original.qty - original.creditedQty), net, tax});
      original.creditedQty = original.qty;
      original.creditedNet += net;
      original.creditedTax += tax;
      continue;
    }
    const net = prorate(original.net, original.qty, original.creditedQty, qty),
      tax = prorate(original.tax, original.qty, original.creditedQty, qty),
      ar = s.receivables.find(a => a.id === original.receivable);
    // WP-FIX SAL-16: the tax of a contract-asset invoice line is reversed on its own unconditional tax receivable.
    const taxReceivable = original.taxReceivable && s.receivables.find(a => a.id === original.taxReceivable);
    if (taxReceivable) check(tax <= taxReceivable.open, '开票税额应收已部分收款，红冲前须先办理核销冲回');
    const id = nextId(s, 'SALESADJ'),
      adjustment = reverseRevenue(s, ar, {
        net,
        tax: taxReceivable ? 0 : tax,
        source: id,
        date: payload.date,
        reason: payload.reason,
        maker: user.id
      });
    if (taxReceivable && tax) {
      taxReceivable.open -= tax;
      taxReceivable.amount -= tax;
      taxReceivable.tax -= tax;
      taxReceivable.version++;
      Object.assign(adjustment, {tax, gross: adjustment.gross + tax, unpaid: adjustment.unpaid + tax});
      journal(s, {
        source: id + '-TAX',
        type: '销售开票税额红冲',
        period: periodOf(payload.date),
        org: ar.org,
        date: payload.date,
        maker: user.id,
        lines: [
          {
            account: '222102 销项税额',
            debit: tax / 100,
            aux: ar.customer,
            auxiliaryId: ar.partnerId,
            auxiliaryRole: '客户'
          },
          {
            account: '1122 应收账款',
            credit: tax / 100,
            aux: ar.customer,
            auxiliaryId: ar.partnerId,
            auxiliaryRole: '客户'
          }
        ]
      });
    }
    Object.assign(adjustment, {
      invoice: invoice.id,
      invoiceLine: original.id,
      return: payload.return,
      shipment: original.shipment,
      sourceLine: original.sourceLine,
      qty
    });
    original.creditedQty = quantity(original.creditedQty + qty);
    original.creditedNet += net;
    original.creditedTax += tax;
    lines.push({id, line: original.id, qty, net, tax});
  }
  check(lines.length, '请选择红冲行');
  const credit = {
    id: nextId(s, 'SCREDIT'),
    invoice: invoice.id,
    number: payload.number,
    lines,
    date: payload.date,
    org: invoice.org,
    reason: payload.reason,
    return: payload.return
  };
  copyPartnerReference(invoice, credit);
  for (const line of lines) {
    const adjustment = s.salesAdjustments.find(row => row.id === line.id);
    if (adjustment) adjustment.credit = credit.id;
  }
  s.salesCredits.push(credit);
  invoice.status = invoice.lines.every(l => l.qty === l.creditedQty) ? '已红冲' : '部分红冲';
  invoice.version++;
  return credit;
}
// F-RET-N01/N03/N05: the original shipment, each line's unique source and the returnable balance are checked when the
// commercial scope is submitted and approved, and again by the warehouse receipt, so an approved return is executable.
export function validateSalesReturnSource(s, d) {
  const ship = s.docs[d.fields['原发货单']];
  check(ship?.code === 'SHIP' && ship.status === '已完成' && ship.org === d.org, '没有同组织的有效原发货单');
  check(d.date >= ship.date, '退货日期不能早于出库');
  check(d.lines.length, '请添加退货明细');
  const requested = new Map();
  for (const l of d.lines) {
    const sources = ship.lines.filter(r => (l.sourceLine ? r.id === l.sourceLine : r.batch === l.batch));
    check(sources.length === 1, '请选择唯一原出库行；同批多行须填写来源行');
    check(
      !l.batch || l.batch === sources[0].batch,
      '原出库批次须与原出库行一致：' + sources[0].id + ' 为 ' + sources[0].batch
    );
    const qty = quantity(l.qty);
    check(qty > 0, '退货基本数量须大于零');
    requested.set(sources[0].id, quantity((requested.get(sources[0].id) || 0) + qty));
  }
  for (const [line, qty] of requested) {
    const original = ship.lines.find(r => r.id === line),
      total = physicalQuantity(original),
      returned = sum(
        (s.salesReturnLines || []).filter(r => r.shipment === ship.id && r.sourceLine === line),
        'qty'
      );
    check(
      qty <= quantity(total - returned),
      '累计退货超过原出库行基本数量（原出库 ' + total + ' kg，已退回 ' + returned + ' kg）'
    );
  }
  return ship;
}
// F-RET-N05: the original sales price shown to the approver is read from the original shipment line (per base kg).
export function salesReturnPrices(s, d) {
  const ship = s.docs[d.fields?.['原发货单']];
  return (d.lines || []).map(l => {
    const sources =
      ship?.code === 'SHIP' ? ship.lines.filter(r => (l.sourceLine ? r.id === l.sourceLine : r.batch === l.batch)) : [];
    if (sources.length !== 1) return {...l, price: null, priceSource: ''};
    return {
      ...l,
      price: quantity(Number(sources[0].price || 0) / physicalQuantity({...sources[0], qty: 1})),
      priceSource: ship.id + ' / ' + sources[0].id
    };
  });
}
export function receiveSalesReturn(s, d) {
  const ship = validateSalesReturnSource(s, d),
    before = stockSnapshot(s),
    received = [],
    stockAccounts = new Map();
  for (const l of d.lines) {
    const sources = ship.lines.filter(r => (l.sourceLine ? r.id === l.sourceLine : r.batch === l.batch));
    check(sources.length === 1, '请选择唯一原出库行；同批多行须填写来源行');
    const original = sources[0],
      qty = quantity(l.qty),
      total = physicalQuantity(original),
      prior = s.salesReturnLines.filter(r => r.shipment === ship.id && r.sourceLine === original.id),
      returned = sum(prior, 'qty');
    check(qty > 0 && qty <= quantity(total - returned), '累计退货超过原出库行基本数量');
    const sameBatch = ship.lines.filter(x => x.batch === original.batch);
    const adjustment = s.valueEvents
      .filter(
        e =>
          e.kind === 'expense' &&
          e.destination === ship.id &&
          ((!e.batch && !e.originBatch) || e.batch === original.batch || e.originBatch === original.batch)
      )
      .reduce(
        (n, e) =>
          n +
          (e.line
            ? e.line === original.id
              ? e.amount
              : 0
            : allocate(
                e.amount,
                sameBatch.map(x => physicalQuantity(x))
              )[sameBatch.indexOf(original)]),
        0
      );
    const cost = portionWithCarry(original.issuedCost + adjustment, total, returned, qty, sum(prior, 'cost')).net,
      id = nextId(s, 'RETURNBATCH');
    const batch = {
      id,
      item: original.item,
      qty: 0,
      unit: 'kg',
      cost: cost,
      location: '退货待检区',
      org: d.org,
      quality: '待检',
      freeze: 0,
      parent: original.batch,
      owner: '本法人',
      account: '1405 库存商品'
    };
    // Returned goods keep the release restrictions of the batch they were shipped from.
    const shipped = s.batches.find(row => row.id === original.batch);
    check(shipped?.account, '库存批次缺少账务科目，请先修复批次账务属性');
    stockAccounts.set(shipped.account, (stockAccounts.get(shipped.account) || 0) + cost);
    for (const key of ['customer', 'purpose', 'expires', 'market', 'spec', 'account'])
      if (shipped?.[key] != null) batch[key] = copy(shipped[key]);
    s.batches.push(batch);
    const movement = inventoryMove(s, d, batch, qty, '销售退回');
    Object.assign(movement, {
      original: ship.id,
      originalBatch: original.batch,
      originalLine: original.id,
      amount: cost
    });
    s.genealogy.push({from: original.batch, to: id, qty, source: d.id});
    const recall = activeRecallFor(s, [original.batch]);
    if (recall) placeUnderRecall(s, recall, batch, '召回后客户退回，已冻结');
    const delivered = deliveryBalances(s, ship.id).find(r => r.id === original.id).delivered;
    const undeliveredQty = Math.min(qty, Math.max(0, total - delivered - sum(prior, 'undeliveredQty')));
    // WP-FIX CST-03 R1: the returned share of the provision released at shipment comes back with the goods (Dr 6401 / Cr 1409).
    const released = Number(original.provisionReleased || 0),
      provisionRestored =
        released > 0
          ? restoreInventoryProvision(s, {
              batch,
              amount: portionWithCarry(released, total, returned, qty, sum(prior, 'provisionRestored')).net,
              source: d.id,
              date: d.date,
              period: periodOf(d.date),
              org: d.org,
              maker: d.maker,
              account: '6401 主营业务成本',
              type: '销售退回'
            })
          : 0;
    const row = {
      id: nextId(s, 'RETURNLINE'),
      source: d.id,
      line: l.id,
      shipment: ship.id,
      sourceLine: original.id,
      batch: id,
      originalBatch: original.batch,
      item: original.item,
      qty,
      cost,
      undeliveredQty,
      org: d.org,
      date: d.date,
      period: periodOf(d.date),
      ...(provisionRestored ? {provisionRestored} : {})
    };
    s.salesReturnLines.push(row);
    received.push(row);
  }
  // WP-FIX SAL-07 (§11.4, §14.4 U25): goods returned before their revenue is recognised go back through 1406 发出商品;
  // only cost already transferred to 6401 (or a shipment booked before this rule) reverses 6401.
  const cost = sum(received, 'cost'),
    transit = returnGoodsInTransit(ship, cost, {period: periodOf(d.date), date: d.date, source: d.id});
  journal(s, {
    source: d.id,
    type: '销售退回成本',
    period: periodOf(d.date),
    org: d.org,
    date: d.date,
    maker: d.maker,
    lines: [
      ...[...stockAccounts].map(([account, value]) => ({account, debit: value / 100})),
      ...(transit ? [{account: goodsInTransitAccount, credit: transit / 100}] : []),
      ...(cost - transit ? [{account: '6401 主营业务成本', credit: (cost - transit) / 100}] : [])
    ]
  });
  recordStockChanges(s, before, {source: d.id, period: periodOf(d.date), org: d.org});
  d.financial = '待退货结算';
  // WP-FIX AUD-1-sales-finance-cost-1/-11: when no revenue recognised for the shipment stands for returned goods, the
  // returned value was never revenue; it is settled here (nothing to reverse) and releases the order's credit. When some
  // does, the return waits for its settlement (up to its value, WP-FIX F4) and the rest is excluded at the next recognition.
  const state = returnRevenueState(s, d.id);
  if (!shipmentRevenueExcess(s, ship.id, {except: d.id}))
    excludeReturnRevenue(s, d, state.value, {at: '退货入库', source: d.id, date: d.date});
  settleReturnStatus(s, d);
  return received;
}
function settleUnbilledReturn(s, payload, user) {
  const d = s.docs[payload.return],
    ar = s.receivables.find(a => a.id === payload.receivable);
  check(d?.code === 'RET' && d.status === '已完成' && ar?.ship === d.fields['原发货单'], '请选择退货对应收入记录');
  check(!user.scope || ar.org === user.scope, '不在退货组织权限范围');
  check(payload.reason?.trim(), '请填写退货结算依据');
  check(payload.date >= d.date && payload.date >= ar.date, '结算日期不能早于退货或收入');
  assertPeriod(s, periodOf(payload.date));
  const net = cents(payload.amount),
    prior = sum(
      (s.salesAdjustments || []).filter(a => a.return === d.id),
      'net'
    );
  // WP-FIX AUD-1-sales-finance-cost-1 (§14.4 U25 不虚冲收入): the part of the return excluded when revenue was recognised
  // (the return came first) was never revenue and cannot be reversed again.
  const state = returnRevenueState(s, d.id),
    value = state.value - state.excluded;
  check(
    !(state.excluded > 0 && net > 0 && value - prior <= 0),
    `退货 ${d.id} 在收入确认前发生，确认收入时已扣除退回的 ${(state.excluded / 100).toFixed(2)} 元，没有可冲减的收入`
  );
  check(
    net > 0 && net <= value - prior,
    '结算超过已签收退货未结算金额' +
      (state.excluded ? `（其中 ${(state.excluded / 100).toFixed(2)} 元在收入确认时已扣除）` : '')
  );
  check(
    net <= (ar.netAmount ?? ar.amount) - (ar.invoicedNet || 0) - (ar.unbilledReversed || 0),
    '已开票部分请办理原销售发票红冲'
  );
  const adjustment = reverseRevenue(s, ar, {
    net,
    tax: 0,
    source: nextId(s, 'SALESADJ'),
    date: payload.date,
    reason: payload.reason,
    maker: user.id
  });
  adjustment.return = d.id;
  ar.unbilledReversed = (ar.unbilledReversed || 0) + net;
  d.financial = prior + net === value ? '已退货结算' : '部分退货结算';
  // WP-FIX AUD-1-sales-finance-cost-1: once no recognised revenue of the shipment stands for the return, its rest was never revenue.
  excludeReturnRevenue(s, d, neverRecognised(s, d), {at: '退货结算', source: adjustment.id, date: payload.date});
  settleReturnStatus(s, d);
  return adjustment;
}
function adjustmentSource(s, kind, payload) {
  return kind === '发票红冲' ? s.salesInvoices.find(i => i.id === payload.invoice) : s.docs[payload.return];
}
function adjustmentBasis(s, kind, payload) {
  if (kind === '发票红冲') {
    const invoice = s.salesInvoices.find(i => i.id === payload.invoice);
    check(invoice, '原销售发票不存在');
    const selected = (payload.lines || []).map(row => {
      const line = invoice.lines.find(item => item.id === row.line),
        ar = line && s.receivables.find(item => item.id === line.receivable);
      check(line && (ar || (!line.receivable && line.pendingRevenue && payload.return)), '红冲来源行或应收不存在');
      // WP-FIX AUD-1-sales-finance-cost-10: a line still waiting for revenue (credited against a return) has no receivable.
      if (!ar)
        return {
          line: line.id,
          requestedQty: quantity(row.qty),
          qty: line.qty,
          creditedQty: line.creditedQty,
          creditedNet: line.creditedNet,
          creditedTax: line.creditedTax,
          net: line.net,
          tax: line.tax,
          receivable: null,
          pendingRevenue: true
        };
      return {
        line: line.id,
        requestedQty: quantity(row.qty),
        qty: line.qty,
        creditedQty: line.creditedQty,
        creditedNet: line.creditedNet,
        creditedTax: line.creditedTax,
        net: line.net,
        tax: line.tax,
        receivable: ar.id,
        receivableVersion: ar.version,
        amount: ar.amount,
        open: ar.open,
        reversedNet: ar.reversedNet || 0,
        invoicedNet: ar.invoicedNet || 0,
        unbilledReversed: ar.unbilledReversed || 0
      };
    });
    const receivables = new Set(selected.map(row => row.receivable).filter(Boolean));
    return {
      kind,
      invoice: invoice.id,
      invoiceVersion: invoice.version,
      status: invoice.status,
      selected,
      return: payload.return
        ? {
            id: payload.return,
            status: s.docs[payload.return]?.status,
            version: s.docs[payload.return]?.version,
            financial: s.docs[payload.return]?.financial,
            lines: (s.salesReturnLines || [])
              .filter(row => row.source === payload.return)
              .map(row => ({
                id: row.id,
                shipment: row.shipment,
                sourceLine: row.sourceLine,
                qty: row.qty,
                undeliveredQty: row.undeliveredQty
              })),
            settled: (s.salesAdjustments || [])
              .filter(row => row.return === payload.return)
              .map(row => ({
                invoiceLine: row.invoiceLine,
                shipment: row.shipment,
                sourceLine: row.sourceLine,
                qty: row.qty || 0,
                net: row.net
              }))
          }
        : null,
      cashMatches: (s.cashMatches || [])
        .filter(row => receivables.has(row.receivable))
        .map(row => ({
          id: row.id,
          receivable: row.receivable,
          fund: row.fund,
          amount: row.amount,
          reversed: row.reversed || 0,
          date: row.date
        })),
      allocations: (s.allocations || [])
        .filter(row =>
          (s.cashMatches || []).some(match => receivables.has(match.receivable) && match.fund === row.fund)
        )
        .map(row => ({id: row.id, order: row.order, fund: row.fund, amount: row.amount, used: row.used}))
    };
  }
  check(kind === '未开票退货结算', '请选择销售红冲或未开票退货结算');
  const returned = s.docs[payload.return],
    ar = s.receivables.find(item => item.id === payload.receivable);
  check(returned && ar, '退货或原收入确认记录不存在');
  return {
    kind,
    return: returned.id,
    returnVersion: returned.version,
    status: returned.status,
    financial: returned.financial,
    receivable: ar.id,
    receivableVersion: ar.version,
    amount: ar.amount,
    open: ar.open,
    reversedNet: ar.reversedNet || 0,
    invoicedNet: ar.invoicedNet || 0,
    unbilledReversed: ar.unbilledReversed || 0,
    returnLines: (s.salesReturnLines || [])
      .filter(row => row.source === returned.id)
      .map(row => ({
        id: row.id,
        shipment: row.shipment,
        sourceLine: row.sourceLine,
        qty: row.qty,
        undeliveredQty: row.undeliveredQty
      })),
    prior: (s.salesAdjustments || [])
      .filter(row => row.return === returned.id)
      .map(row => ({id: row.id, invoiceLine: row.invoiceLine, qty: row.qty || 0, net: row.net})),
    cashMatches: (s.cashMatches || [])
      .filter(row => row.receivable === ar.id)
      .map(row => ({id: row.id, fund: row.fund, amount: row.amount, reversed: row.reversed || 0, date: row.date})),
    allocations: (s.allocations || [])
      .filter(row => (s.cashMatches || []).some(match => match.receivable === ar.id && match.fund === row.fund))
      .map(row => ({id: row.id, order: row.order, fund: row.fund, amount: row.amount, used: row.used}))
  };
}
function adjustmentPreview(s, kind, payload, user) {
  const before = (s.salesAdjustments || []).length;
  const result = kind === '发票红冲' ? creditSalesInvoice(s, payload, user) : settleUnbilledReturn(s, payload, user);
  const rows = s.salesAdjustments.slice(before).map(row => ({
    receivable: row.receivable,
    invoiceLine: row.invoiceLine || '',
    return: row.return || '',
    shipment: row.shipment || '',
    sourceLine: row.sourceLine || '',
    qty: row.qty || 0,
    net: row.net,
    tax: row.tax,
    gross: row.gross,
    unpaid: row.unpaid,
    refundable: row.refundable
  }));
  return {
    kind,
    date: payload.date,
    org: result.org || rows[0]?.org || adjustmentSource(s, kind, payload)?.org,
    rows,
    net: sum(rows, 'net'),
    tax: sum(rows, 'tax'),
    gross: sum(rows, 'gross'),
    unpaid: sum(rows, 'unpaid'),
    refundable: sum(rows, 'refundable')
  };
}
export function salesAdjustmentAction(state, action, payload, user) {
  const s = copy(state);
  const operation = ['request', 'cancel'].includes(action)
    ? 'create'
    : ['approve', 'reject'].includes(action)
      ? 'approve'
      : 'execute';
  user = requireAccess(s, user, operation, null, 'SALESFLOW');
  let request = s.salesAdjustmentRequests.find(row => row.id === payload.id);
  if (action === 'request') {
    check(['经办员', '执行员'].includes(user.role), '需要销售或财务经办权限');
    check(['发票红冲', '未开票退货结算'].includes(payload.kind), '请选择销售红冲或未开票退货结算');
    check(payload.requestId && payload.reason?.trim(), '申请标识与办理依据必填');
    const fingerprint = JSON.stringify(payload),
      old = s.salesAdjustmentRequests.find(row => row.requestId === payload.requestId);
    if (old) {
      check(old.fingerprint === fingerprint, '重复销售更正申请内容不同');
      return s;
    }
    const source = adjustmentSource(s, payload.kind, payload);
    check(source, '销售更正来源不存在');
    requireAccess(s, user, operation, source, 'SALESFLOW');
    const simulated = copy(s),
      preview = adjustmentPreview(simulated, payload.kind, payload, user),
      basis = adjustmentBasis(s, payload.kind, payload);
    request = {
      id: nextId(s, 'SALES-ADJUST'),
      requestId: payload.requestId,
      fingerprint,
      kind: payload.kind,
      org: source.org,
      date: payload.date,
      period: periodOf(payload.date),
      payload: copy(payload),
      maker: user.id,
      status: '待审核',
      version: 1,
      basis,
      preview,
      policy: {
        id: 'SIM-SALES-ADJUST-V1',
        basis:
          '演练控制：红冲或未开票退货结算须冻结来源余额，经独立复核后由执行岗位落账；退货、红冲与退款先后由企业政策另行确认。'
      }
    };
    s.salesAdjustmentRequests.push(request);
  } else {
    check(request, '销售更正申请不存在');
    requireAccess(s, user, operation, request, 'SALESFLOW');
    check(payload.version === undefined || payload.version === request.version, '销售更正申请版本已变化，请刷新后重试');
    if (action === 'approve' || action === 'reject') {
      check(user.role === '审核员' && user.id !== request.maker, '需要独立销售往来复核人');
      check(request.status === '待审核', '申请不在待审核状态');
      if (action === 'reject') check(payload.reason?.trim(), '请填写驳回依据');
      if (action === 'approve') {
        const basis = adjustmentBasis(s, request.kind, request.payload);
        check(JSON.stringify(basis) === JSON.stringify(request.basis), '销售更正来源余额已变化，须退回重提');
        request.approvedBasis = copy(basis);
        request.approvedPreview = copy(request.preview);
      }
      request.status = action === 'approve' ? '已批准' : '已驳回';
      request.reviewer = user.id;
      request.reviewNote = payload.reason || '';
      request.version++;
    } else if (action === 'cancel') {
      check(request.maker === user.id && ['待审核', '已批准'].includes(request.status), '仅申请人可撤回未执行销售更正');
      check(payload.reason?.trim(), '请填写撤回依据');
      request.status = '已撤回';
      request.cancelReason = payload.reason;
      request.version++;
    } else if (action === 'execute') {
      check(user.role === '执行员', '需要销售更正执行权限');
      if (request.status === '已执行') return s;
      check(request.status === '已批准', '销售更正申请未批准');
      notApprover(request.reviewer, user);
      const basis = adjustmentBasis(s, request.kind, request.payload);
      check(
        JSON.stringify(basis) === JSON.stringify(request.approvedBasis),
        '销售更正来源余额已偏离批准版本，须退回重审'
      );
      const preview = adjustmentPreview(s, request.kind, request.payload, user);
      check(
        JSON.stringify(preview) === JSON.stringify(request.approvedPreview),
        '销售更正实际影响与批准预览不一致，须退回重审'
      );
      request.result = preview;
      request.status = '已执行';
      request.executor = user.id;
      request.version++;
    } else throw Error('不支持的销售更正动作');
  }
  audit(
    s,
    request.id,
    user,
    {
      request: '申请销售更正',
      approve: '批准销售更正',
      reject: '驳回销售更正',
      cancel: '撤回销售更正',
      execute: '执行销售更正'
    }[action],
    payload.reason || request.payload.reason
  );
  s.revision++;
  return s;
}
export function salesAction(state, action, payload, user) {
  const s = copy(state),
    accessModule = action === 'delivery' ? 'DELIVERY' : 'SALESFLOW';
  user = requireAccess(
    s,
    user,
    'execute',
    s.docs[payload.shipment || payload.return] || s.salesInvoices.find(i => i.id === payload.invoice),
    accessModule
  );
  check(
    ['经办员', '执行员'].includes(user.role),
    action === 'delivery' ? '需要销售交付办理权限' : '需要销售或财务办理权限'
  );
  const org = payload.org || s.organization;
  check(!user.scope || user.scope === org, '不在销售组织范围');
  const fingerprint = JSON.stringify({action, payload});
  if (payload.requestId && s.salesRequests[payload.requestId]) {
    check(s.salesRequests[payload.requestId] === fingerprint, '重复销售请求内容不同');
    return s;
  }
  let source;
  if (action === 'delivery') source = confirmDelivery(s, payload, user).id;
  else if (action === 'invoice') source = issueSalesInvoice(s, payload, user).id;
  else if (action === 'credit' || action === 'settleReturn')
    throw Error('销售红冲与退货结算须通过申请、独立复核和执行流程办理');
  else throw Error('不支持的销售办理动作');
  if (payload.requestId) s.salesRequests[payload.requestId] = fingerprint;
  audit(
    s,
    source,
    user,
    {delivery: '确认交付', invoice: '登记销售发票', credit: '销售发票红冲'}[action],
    payload.evidence || payload.reason || payload.number
  );
  s.revision++;
  return s;
}
