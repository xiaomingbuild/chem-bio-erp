import {resolveVoucherLines, captureVoucherAuxiliary} from './voucher-auxiliary.mjs';
import {voucherPostingAccounts} from './voucher-posting.mjs'; // WP-FIX CLOSE-ui-p2-2 (AUD-1-ui-e2e-10, Q11)
import {requireThat, scaled, nextId, validDate} from './core-primitives.mjs';
export {copy, DomainValidationError, requireThat, scaled, quantity, nextId, validDate} from './core-primitives.mjs';
// Shared deterministic quantities, money, identities and journal events.
// Currency amounts in ledgers are integer cents; UI amounts are decimal yuan.
// A successful retry resolves an operation failure, never a separately registered business issue.
export function clearOperationFailure(document) {
  if (document.exception?.origin === '操作失败') document.exception = null;
  document.operationFailure = null;
}
export function validationIssuesOf(error, {headerFields = [], lineFields = []} = {}) {
  if (Array.isArray(error?.issues) && error.issues.length)
    return error.issues.map(issue => ({...issue, message: issue.message || error.message}));
  const message = String(error?.message || '业务校验未通过');
  const lineMatch = message.match(/第\s*(\d+)\s*行/),
    line = lineMatch ? Number(lineMatch[1]) - 1 : null;
  const lineField = lineFields.find(([, label]) => message.includes(label));
  if (line !== null)
    return [
      {
        scope: 'line',
        line,
        field: lineField?.[0] || null,
        label: lineField?.[1] || null,
        code: error?.code || 'LINE_VALIDATION',
        message
      }
    ];
  const field = [...headerFields].sort((a, b) => b.length - a.length).find(name => message.includes(name));
  if (field) return [{scope: 'header', field, code: error?.code || 'FIELD_VALIDATION', message}];
  return [{scope: 'global', code: error?.code || 'DOMAIN_VALIDATION', message}];
}
// Segregation of duties: whoever approved a request does not execute it (same rule as the generic document command).
// reviewers is one approver id or the list of everyone who approved; pages call approverBlock for the same reason text.
export function approverBlock(reviewers, user) {
  return []
    .concat(reviewers ?? [])
    .filter(Boolean)
    .includes(user?.id)
    ? '审批人不能执行本人批准的单据'
    : null;
}
export function notApprover(reviewers, user) {
  const block = approverBlock(reviewers, user);
  requireThat(!block, block);
}
// Everyone who approved a generic document; none of them may carry out any of its execution steps (XD-13).
export const docApprovers = d => (d?.approvalPlan?.approvals || []).map(approval => approval.user);
export const cents = value => scaled(value ?? 0, 2);
export function divideRounded(numerator, denominator) {
  requireThat(denominator !== 0n, '分母不能为零');
  const negative = numerator < 0n !== denominator < 0n;
  const n = numerator < 0n ? -numerator : numerator,
    d = denominator < 0n ? -denominator : denominator;
  const result = ((n + d / 2n) / d) * (negative ? -1n : 1n);
  requireThat(
    result <= BigInt(Number.MAX_SAFE_INTEGER) && result >= BigInt(Number.MIN_SAFE_INTEGER),
    '计算结果超过支持精度范围'
  );
  return Number(result);
}
export function lineAmount(qty, price, exchange = 1) {
  return divideRounded(BigInt(scaled(qty, 6)) * BigInt(scaled(price, 6)) * BigInt(scaled(exchange, 8)), 10n ** 18n);
}
export function allocate(total, weights) {
  requireThat(Number.isSafeInteger(total), '待分配金额须为最小货币单位');
  const ints = weights.map(w => scaled(w, 6));
  requireThat(
    ints.length && ints.every(w => w >= 0) && ints.reduce((a, b) => a + b, 0) > 0,
    '分配动因须非负且合计大于零'
  );
  const denominator = BigInt(ints.reduce((a, b) => a + b, 0));
  let cumulative = 0,
    previous = 0;
  return ints.map(w => {
    cumulative += w;
    const next = divideRounded(BigInt(total) * BigInt(cumulative), denominator);
    const result = next - previous;
    previous = next;
    return result;
  });
}
export const periodOf = value => String(value || '2026-09-30').slice(0, 7);
export function validDateTime(value) {
  const text = String(value || '');
  requireThat(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(text), '请填写有效的实际时间');
  validDate(text.slice(0, 10));
  requireThat(Number(text.slice(11, 13)) < 24 && Number(text.slice(14, 16)) < 60, '实际时间不存在');
  return text;
}
export function audit(s, source, user, action, detail) {
  const d = s.docs?.[source];
  const event = {
    id: nextId(s, 'EV3'),
    document: source,
    code: d?.code || 'CFG',
    org: d?.org || s.organization,
    user: user?.name || '系统规则',
    actor: user?.id,
    permissionVersion: user?.permissionVersion,
    action,
    detail,
    time: new Date().toISOString(),
    version: d?.version
  };
  s.events.push(event);
  if (d) (d.events ||= []).push(event.id);
  return event;
}
export function assertPeriod(s, period, physical = false) {
  requireThat(/^\d{4}-(0[1-9]|1[0-2])$/.test(period), '请选择有效会计期间');
  requireThat(!s.periods[period]?.closed, '期间已经关闭，请在开放期间办理引用调整');
  if (physical) requireThat(!s.periods[period]?.quantity, '数量已截止，不能新增库存移动');
}
export function validateAccountLines(s, lines, on, org) {
  return resolveVoucherLines(s, lines, on, org);
}
export function journal(
  s,
  {
    source,
    sourceEvent = null,
    type,
    period = '2026-09',
    org = s.organization,
    lines,
    maker = 'u1',
    ruleVersion = null,
    date,
    reversalOf
  }
) {
  assertPeriod(s, period);
  const existing = s.vouchers.find(
    v =>
      v.source === source &&
      v.type === type &&
      v.period === period &&
      v.status !== '已作废' &&
      (sourceEvent ? v.sourceEvent === sourceEvent : !v.sourceEvent)
  );
  if (existing) return existing;
  const posting = voucherPostingAccounts(s, {type, lines, ruleVersion, reversalOf, date, period, org});
  lines = posting.lines; // WP-FIX CLOSE-ui-p2-2 (Q11): accounts from the voucher-type configuration
  validateAccountLines(
    s,
    lines,
    date || new Date(Date.UTC(Number(period.slice(0, 4)), Number(period.slice(5, 7)), 0)).toISOString().slice(0, 10),
    org
  );
  const normalized = lines.map((l, i) => ({
    id: `L${i + 1}`,
    summary: l.summary || type,
    account: l.account,
    aux: l.aux || '',
    auxiliaryId: l.auxiliaryId || '',
    auxiliaryRole: l.auxiliaryRole || '',
    department: l.department || '',
    project: l.project || '',
    ...(l.auxiliaryReference ? {auxiliaryReference: structuredClone(l.auxiliaryReference)} : {}),
    debit: cents(l.debit || 0) / 100,
    credit: cents(l.credit || 0) / 100,
    cashFlow: l.cashFlow || '',
    cashFlowActivity: l.cashFlowActivity || '',
    cashFlowRule: l.cashFlowRule || null,
    cashFlowVersion: l.cashFlowVersion || null
  }));
  requireThat(
    normalized.length >= 2 &&
      normalized.every(l => l.account && l.debit >= 0 && l.credit >= 0 && !(l.debit && l.credit)),
    '分录科目、方向或金额不合法'
  );
  const debit = normalized.reduce((n, l) => n + cents(l.debit), 0),
    credit = normalized.reduce((n, l) => n + cents(l.credit), 0);
  requireThat(debit === credit, '凭证借贷不平');
  const v = {
    id: nextId(s, 'JV3'),
    source,
    ...(sourceEvent ? {sourceEvent} : {}),
    type,
    period,
    org,
    date:
      date || new Date(Date.UTC(Number(period.slice(0, 4)), Number(period.slice(5, 7)), 0)).toISOString().slice(0, 10),
    maker,
    amount: debit,
    status: '待审核',
    lines: normalized,
    ruleVersion,
    reversalOf,
    ...(posting.reference ? {postingAccounts: posting.reference} : {})
  };
  captureVoucherAuxiliary(s, v);
  s.vouchers.push(v);
  return v;
}
export function pairJournal(s, doc, signedCents, type, debit, credit, meta = {}) {
  requireThat(Number.isSafeInteger(signedCents), '凭证金额精度无效');
  const n = Math.abs(signedCents) / 100;
  const dr = signedCents >= 0 ? debit : credit,
    cr = signedCents >= 0 ? credit : debit;
  return journal(s, {
    source: doc.id,
    type,
    period: doc.fields?.['期间'] || periodOf(doc.date),
    org: doc.org,
    maker: doc.maker,
    date: doc.date,
    ...meta,
    lines: [
      {account: dr, debit: n, aux: meta.aux, auxiliaryId: meta.auxiliaryId, auxiliaryRole: meta.auxiliaryRole},
      {account: cr, credit: n, aux: meta.aux, auxiliaryId: meta.auxiliaryId, auxiliaryRole: meta.auxiliaryRole}
    ]
  });
}
