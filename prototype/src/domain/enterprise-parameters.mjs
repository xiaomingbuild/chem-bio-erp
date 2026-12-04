// WP-FIX F7a (§7 / §7.1 decision of 2026-10-17): enterprise parameters are configuration records, never code values.
// A parameter is in force only as a published record (status 有效). A record whose status, or any content value, is
// 待企业确认 marks the parameter as known but unconfirmed: the business path that needs it stops with a clear message.
// No record at all means the parameter was never configured; each caller states what that means for its rule.
// WP-04 R0-pre: enterprisePending and enterpriseParameter are defined in configuration-rules.mjs (quantityFactor needs
// them below ruleAt) and re-exported here unchanged.
import {requireThat as check} from './core-primitives.mjs';
import {enterpriseParameter} from './configuration-rules.mjs';
export {enterprisePending, enterpriseParameter} from './configuration-rules.mjs';

export const parameterReference = rule => (rule ? {rule: rule.id, version: rule.version, name: rule.name} : null);

// WP-FIX SAL-10 / PUR-07 (Q10 sales, Q08 receipts): the quantity a shipment or receipt may exceed its order by. Without
// a record the tolerance is zero (the order quantity is the limit, as before); a pending record stops any excess.
export const fulfilmentToleranceKeys = {SHIP: '销售', RCV: '采购'};
const toleranceQuestion = {SHIP: 'Q10', RCV: 'Q08'};
export function fulfilmentTolerance(s, code, on, org) {
  const key = fulfilmentToleranceKeys[code],
    found = enterpriseParameter(s, 'overShipmentTolerance', key, on, org);
  if (!found) return {percent: 0, rule: null, pending: false, key};
  if (found.pending) return {percent: 0, rule: found.record, pending: true, key, question: toleranceQuestion[code]};
  const percent = Number(found.content.percent);
  check(
    Number.isFinite(percent) && percent >= 0 && percent <= 100,
    `${key}收发数量容差配置 ${found.rule.id} 无效（须为 0 至 100 的百分比）`
  );
  return {percent, rule: found.rule, pending: false, key};
}
// The quantity allowed for one order line, given the excess requested. Throws only when an excess is actually requested.
export function toleratedQuantity(s, code, on, org, limit, requested, message) {
  if (requested <= limit) return {limit, allowed: limit, tolerance: null};
  const tolerance = fulfilmentTolerance(s, code, on, org);
  check(
    !tolerance.pending,
    `${message}；${tolerance.key}收发数量容差待企业确认（${tolerance.question}，配置 ${tolerance.rule?.id || ''}），不能超过订单数量办理`
  );
  const allowed = Math.round(limit * (1 + tolerance.percent / 100) * 1e6) / 1e6;
  check(
    requested <= allowed,
    tolerance.rule
      ? `${message}（已批准容差 ${tolerance.percent}%，上限 ${allowed} kg，配置 ${tolerance.rule.id} V${tolerance.rule.version}）`
      : message
  );
  return {limit, allowed, tolerance};
}
