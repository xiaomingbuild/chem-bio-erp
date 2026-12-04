import {copy, quantity, requireThat as check, validDate, audit, docApprovers} from './core.mjs';
import {requireAccess} from './authorization.mjs';

const cents = value => Math.round(Number(value || 0) * 100);
const text = value => String(value || '').trim();
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
function actionDate(state, document, value, label, minimum = document.date) {
  const date = text(value) || state.accessDate || document.date;
  validDate(date);
  check(date >= minimum, `${label}日期不能早于实际业务发生日期`);
  check(date <= (state.accessDate || date), `${label}日期不能晚于当前业务日期`);
  return date;
}

function completedDocument(state, id, code) {
  const document = state.docs[id];
  check(document?.code === code, `${code} 业务单据不存在`);
  check(document.status === '已完成', '仅已完成单据可办理后续承接');
  return document;
}
export function canIndependentlyAccount(document, user, extra = []) {
  const blocked = new Set([document?.maker, ...docApprovers(document), ...extra].filter(Boolean));
  return user?.role === '记账员' && !blocked.has(user.id);
}
function independentAccountant(state, user, document, extra = []) {
  user = requireAccess(state, user, 'approve', document, document.code);
  check(canIndependentlyAccount(document, user, extra), '财务承接人须独立于经办、审核及本次业务执行人');
  check(user.role === '记账员', '本项须由应付或财务记账岗位办理');
  return user;
}
function payableFor(state, document, type) {
  const rows = state.payables.filter(row => row.source === document.id && row.type === type);
  check(
    rows.length === 1,
    rows.length ? '同一来源存在重复应付，须先查明后再承接' : '未找到执行时生成的既有应付，不能补造财务承接'
  );
  return rows[0];
}
function unchangedFacts(state, document, payable) {
  return {
    payable: payable.id,
    amount: payable.amount,
    open: payable.open,
    materialCost: document.lines.map(line => ({
      id: line.id,
      receivedBatch: line.receivedBatch || '',
      outsideBatch: line.outsideBatch || '',
      lossValue: line.lossValue || 0
    })),
    payables: state.payables.length,
    vouchers: state.vouchers.length
  };
}

// GAP-12: accept or return the payable that execution already created. This action never creates or edits AP, stock or cost.
export function outsourcingAccountingAction(state, id, decision, payload, user) {
  const s = copy(state),
    d = completedDocument(s, id, 'OUT');
  user = independentAccountant(s, user, d, [d.outsourcingExecution?.by]);
  check(['确认', '退回'].includes(decision), '请选择确认或退回');
  const requestId = text(payload.requestId),
    reason = text(payload.reason);
  check(requestId, '会计对账缺少本次操作标识');
  check(reason, '请填写会计对账意见');
  const payable = payableFor(s, d, '委外加工'),
    expected = cents(d.fields['加工费']);
  if (decision === '确认') check(payable.amount === expected, '既有加工费应付金额与委外执行金额不一致，须先退回差异');
  const on = actionDate(s, d, payload.at, '会计对账'),
    fingerprint = {decision, requestId, reason, on, payable: payable.id, amount: payable.amount, expected};
  const prior = (d.outsourcingAccountingHistory || []).find(row => row.requestId === requestId);
  if (prior) {
    check(prior.by === user.id && same(prior.fingerprint, fingerprint), '同一会计对账标识对应不同内容');
    return state;
  }
  const facts = unchangedFacts(s, d, payable),
    record = {
      status: decision === '确认' ? '已确认' : '已退回',
      by: user.id,
      on,
      reason,
      ...facts,
      requestId,
      fingerprint
    };
  d.outsourcingAccounting = record;
  d.outsourcingAccountingHistory = [...(d.outsourcingAccountingHistory || []), record];
  check(s.payables.length === facts.payables && s.vouchers.length === facts.vouchers, '会计承接不得新增应付或凭证');
  audit(
    s,
    d.id,
    user,
    decision === '确认' ? '确认委外应付对账' : '退回委外应付对账',
    `${payable.id} · ${(payable.amount / 100).toFixed(2)} 元 · ${reason}`
  );
  s.revision++;
  return s;
}

export function environmentReceiptSummary(document) {
  const total = quantity(
    document.environmentReceipt?.total ??
      (document.lines || []).reduce((sum, line) => sum + Number(line.actual ?? line.qty ?? 0), 0)
  );
  const received = quantity(
    (document.environmentReceipt?.receipts || []).reduce((sum, row) => sum + Number(row.qty || 0), 0)
  );
  return {
    total,
    received,
    remaining: quantity(total - received),
    status: total > 0 && received >= total ? '已结清' : received > 0 ? '部分回执' : '待回执'
  };
}

// GAP-13: receipts settle the completed handover in parts; the physical handover itself is not replayed.
export function environmentReceiptAction(state, id, payload, user) {
  const s = copy(state),
    d = completedDocument(s, id, 'ENV');
  user = requireAccess(s, user, 'execute', d, 'ENV');
  check(user.role === '执行员', '处理回执须由环保执行岗位登记');
  const requestId = text(payload.requestId),
    number = text(payload.number),
    basis = text(payload.basis),
    qty = quantity(payload.qty);
  check(requestId, '处理回执缺少本次操作标识');
  check(number, '请填写处理回执编号');
  check(basis, '请填写处理回执依据');
  const date = actionDate(s, d, payload.date, '处理回执');
  check(qty > 0, '处理回执数量须大于零');
  const fingerprint = {requestId, number, date, qty, basis};
  const receipt = d.environmentReceipt || {total: environmentReceiptSummary(d).total, unit: 'kg', receipts: []};
  const prior = (receipt.receipts || []).find(row => row.requestId === requestId || row.number === number);
  if (prior) {
    check(prior.by === user.id && same(prior.fingerprint, fingerprint), '同一回执标识或编号对应不同内容');
    return state;
  }
  const before = environmentReceiptSummary({...d, environmentReceipt: receipt});
  check(qty <= before.remaining, `累计处理回执超过交接数量；当前待回执 ${before.remaining} kg`);
  const row = {...fingerprint, by: user.id, fingerprint};
  receipt.receipts.push(row);
  Object.assign(receipt, environmentReceiptSummary({...d, environmentReceipt: receipt}));
  d.environmentReceipt = receipt;
  audit(s, d.id, user, '登记环保处理回执', `${number} · ${qty} kg · 剩余 ${receipt.remaining} kg`);
  s.revision++;
  return s;
}

// GAP-14: finance accepts the already-created period expense/AP. Compensation remains blocked until its model is approved.
export function environmentFinancialAction(state, id, decision, payload, user) {
  const s = copy(state),
    d = completedDocument(s, id, 'ENV'),
    receipt = environmentReceiptSummary(d);
  user = independentAccountant(s, user, d, [
    d.environmentExecution?.by,
    ...(d.environmentReceipt?.receipts || []).map(row => row.by)
  ]);
  check(['确认', '退回'].includes(decision), '请选择确认或退回');
  check(receipt.status === '已结清', '环保处理回执尚未结清，不能完成财务承接');
  check(!Number(payload.compensation || 0), '赔偿收付模型尚未确认，不得填造赔偿金额');
  const requestId = text(payload.requestId),
    reason = text(payload.reason),
    evidence = text(payload.evidence),
    allocation = text(payload.allocation);
  check(requestId, '环保财务承接缺少本次操作标识');
  check(reason, '请填写财务意见');
  check(evidence, '请填写处理费依据或附件引用');
  check(allocation, '请填写期间费用归属对象');
  const payable = payableFor(s, d, '环保处理'),
    expected = cents(d.fields['处理费用']);
  if (decision === '确认') check(payable.amount === expected, '既有环保应付金额与执行处理费不一致，须先退回差异');
  const on = actionDate(s, d, payload.at, '财务承接'),
    fingerprint = {
      decision,
      requestId,
      reason,
      evidence,
      allocation,
      on,
      payable: payable.id,
      amount: payable.amount,
      expected
    };
  const prior = (d.environmentFinancialHistory || []).find(row => row.requestId === requestId);
  if (prior) {
    check(prior.by === user.id && same(prior.fingerprint, fingerprint), '同一环保财务承接标识对应不同内容');
    return state;
  }
  const facts = unchangedFacts(s, d, payable),
    record = {
      status: decision === '确认' ? '已确认' : '已退回',
      by: user.id,
      on,
      reason,
      evidence,
      allocation,
      capitalized: false,
      ...facts,
      requestId,
      fingerprint
    };
  d.environmentFinancial = record;
  d.environmentFinancialHistory = [...(d.environmentFinancialHistory || []), record];
  check(s.payables.length === facts.payables && s.vouchers.length === facts.vouchers, '财务承接不得重复生成应付或凭证');
  audit(
    s,
    d.id,
    user,
    decision === '确认' ? '确认环保费用承接' : '退回环保费用承接',
    `${payable.id} · ${(payable.amount / 100).toFixed(2)} 元 · ${allocation}`
  );
  s.revision++;
  return s;
}
