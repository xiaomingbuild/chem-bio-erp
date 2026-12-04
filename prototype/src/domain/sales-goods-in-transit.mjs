// WP-FIX SAL-07 (v1.0 §11.3, §12.4; §14.4 U25): goods shipped but not yet recognised as revenue are carried as
// 1406 发出商品. Each shipment keeps its own movements of that balance (issue, cost transferred to 6401 on revenue
// recognition, return of unrecognised goods, unload after a gate refusal), so the subledger is reproducible per period.
// The write-down provision released at shipment keeps its WP-FIX CST-03 accounting (Dr 1409 / Cr 6401).
import {journal, periodOf} from './core.mjs';

export const goodsInTransitAccount = '1406 发出商品';
const sum = rows => rows.reduce((n, row) => n + Number(row.amount || 0), 0);
const ensureRecord = ship => (ship.goodsInTransit ||= {cost: 0, events: []});

export function recordGoodsIssued(s, ship, cost, period) {
  const record = ensureRecord(ship);
  record.cost += cost;
  record.events.push({type: '出库', amount: cost, period, date: ship.date});
}
export function goodsInTransitOpen(ship, period) {
  const events = (ship?.goodsInTransit?.events || []).filter(event => !period || event.period <= period);
  return sum(events);
}
export function goodsInTransitBalance(s, {org, period}) {
  return Object.values(s.docs || {})
    .filter(d => d.code === 'SHIP' && d.org === org && d.goodsInTransit)
    .reduce((n, d) => n + goodsInTransitOpen(d, period), 0);
}
// Revenue recognition: the recognised share of the shipment value takes the same share of the issued cost (cumulative,
// so rounding never strands a remainder), never more than the shipment still carries in 1406.
export function transferRecognisedCost(s, {shipment, amount, source, date, org, maker, customer}) {
  const ship = s.docs[shipment],
    record = ship?.goodsInTransit;
  if (!record || !amount) return 0;
  const value = Number(ship.shippedAmount || 0);
  if (value <= 0) return 0;
  const recognisedBefore = Number(record.recognisedValue || 0),
    recognisedAfter = Math.min(value, recognisedBefore + amount);
  const share = total => Math.round((record.cost * total) / value);
  const cost = Math.min(goodsInTransitOpen(ship), share(recognisedAfter) - share(recognisedBefore));
  record.recognisedValue = recognisedAfter;
  if (cost <= 0) return 0;
  const period = periodOf(date);
  record.events.push({type: '收入确认结转', amount: -cost, period, date, source});
  journal(s, {
    source,
    type: '销售成本结转',
    period,
    org,
    date,
    maker,
    lines: [
      {account: '6401 主营业务成本', debit: cost / 100, aux: customer},
      {account: goodsInTransitAccount, credit: cost / 100, aux: customer}
    ]
  });
  return cost;
}
// A sales return of goods whose revenue is not yet recognised goes back through 1406; the rest (cost already in 6401,
// or a shipment booked before this rule) reverses 6401 as before.
export function returnGoodsInTransit(ship, cost, {period, date, source}) {
  const record = ship?.goodsInTransit;
  if (!record) return 0;
  const take = Math.max(0, Math.min(cost, goodsInTransitOpen(ship)));
  if (take) record.events.push({type: '销售退回', amount: -take, period, date, source});
  return take;
}
export function unloadGoodsInTransit(ship, {period, date, source}) {
  const record = ship?.goodsInTransit;
  if (!record) return 0;
  const open = goodsInTransitOpen(ship);
  if (open) record.events.push({type: '门岗拒绝卸回', amount: -open, period, date, source});
  return open;
}
