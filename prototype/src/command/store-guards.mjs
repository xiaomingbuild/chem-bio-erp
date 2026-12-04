// WP-04 R4a: moved verbatim from erp-store.mjs (declarations in their original order).
import {clone, ensure, log} from '../domain/context.mjs';
import {editable} from '../domain/document-edit.mjs';
import {approverBlock, docApprovers} from '../domain/core.mjs';
import {materialTrace} from '../domain/inventory.mjs';

export const ensureNotApprover = (d, user) =>
  ensure(!approverBlock(docApprovers(d), user), '审批人不能执行本人批准的单据');
export const cutoffPermission = (d, u) =>
  d.code === 'CLOSE' && d.status === '已批准' && u.role === '执行员' && !u.warehouses?.length;
export function invariants(s) {
  ensure(
    s.batches.every(b => b.qty >= 0 && b.freeze >= 0 && b.freeze <= b.qty),
    '库存或冻结数量异常'
  );
  ensure(
    s.funds.every(f => f.allocated + (f.refunded || 0) <= f.amount),
    '资金重复占用'
  );
  ensure(
    s.allocations.every(a => a.used <= a.amount),
    '资金重复核销'
  );
  ensure(s.payables.every(p => p.open >= 0) && s.receivables.every(a => a.open >= 0), '往来余额为负');
  // Voided vouchers stay as audit history; closing checks already exclude them.
  for (const [period, p] of Object.entries(s.periods))
    if (p.closed)
      ensure(
        s.vouchers.filter(v => v.period === period).every(v => ['已记账', '已作废'].includes(v.status)),
        '未记账即关账'
      );
  return true;
}
export function trace(s, id) {
  return materialTrace(s, id);
}
// Commands that record a business fact on an approved document; their failure leaves business unfinished. Pages name
// the command type of every call (transfer receipt and difference handling, contract termination included); an
// unnamed failure is kept as a note, not as a close-blocking exception.
const factOperations = new Set([
  'execute',
  'confirmIssueReceipt',
  'recoverRecall',
  'closeRecall',
  'closeDisposition',
  'permitUnload',
  'rejectUnload',
  'receive',
  'resolve',
  'executeStop',
  'reviewTank',
  'reconcileExternal'
]); // F-TANK-N06 / F-3PL-N06 added
export function recordError(state, id, user, error, operation) {
  const s = clone(state),
    d = s.docs[id];
  const recovering = (s.recoveryQueue || []).some(r => r.type === '实物及关联业务事实' && r.status !== '已承接');
  if (d && !recovering) {
    const failure = {reason: error, owner: user.name, actor: user.id, status: '待处理', origin: '操作失败'};
    d.operationFailure = failure;
    // Only a failed fact-recording command on an approved, live document is a business exception that must be
    // resolved before close; draft validation, reviews, withdrawals, stale versions and access denials stay as notes.
    const denied =
      /权限|授权|(组织|仓库|数据)范围|必须分离|审批人不能执行本人|已被其他窗口修改|已更新，请|刷新后重试|仅经办人|只有经办人|须由|^需要/.test(
        String(error)
      );
    const operational =
      factOperations.has(operation) && !editable(d) && !['已取消', '待审核'].includes(d.status) && !denied;
    if (operational && (!d.exception || d.exception.origin === '操作失败')) d.exception = failure;
  }
  // Recovery blocks writes until the reviewed continuation is applied. Retain
  // the denied attempt in the audit log without changing its source document.
  log(s, recovering && d ? clone(d) : d, user, '操作失败', error);
  s.revision++;
  return s;
}
