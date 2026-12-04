import {paymentResult} from '../domain/treasury.mjs';
import {depreciateAssets, nextDepreciationPeriod} from '../domain/assets.mjs';
import {periodOf} from '../domain/core.mjs';
import {financeAction, closingChecks} from '../domain/ledger.mjs';
// Existing command branches, moved without business-rule changes. Early state returns preserve replay semantics.
export function handleBankQuery(context, services) {
  const {d, s, user, values} = context;
  const {ensure, ensureNotApprover} = services;

  ensure(d.code === 'PAY' && user.role === '执行员', '需要付款执行权限');
  ensureNotApprover(d, user);
  const i = s.paymentInstructions?.find(i => i.id === d.paymentInstruction);
  ensure(i, '原付款指令不存在');
  paymentResult(s, i, {
    eventId: values.eventId || i.id + '-QUERY-' + (i.bankVersion + 1),
    result: values.result,
    sequence: values.sequence || i.bankVersion + 1,
    evidence: values.reason || '模拟银行查证'
  });
  d.financial = i.status;
  d.execution = i.status;
  d.status = i.status === '成功' ? '已完成' : i.status === '失败' ? '执行失败' : '待查证';
}

export function handleDepreciate(context, services) {
  const {d, s, user, values} = context;
  const {ensure} = services;

  ensure(d.code === 'FA' && d.status === '已完成' && user.role === '执行员', '需要已入账资产及执行权限');
  // The earliest month still owed, never beyond the current business period; a current period already
  // depreciated is reported as such rather than silently posting a future month.
  const assetIds = s.assetCards.filter(a => a.source === d.id).map(a => a.id),
    current = periodOf(s.accessDate || d.date),
    due = nextDepreciationPeriod(s, assetIds);
  depreciateAssets(s, {
    period: values.period || (due && due <= current ? due : current),
    assetIds,
    source: d.id,
    maker: d.maker
  });
}

export function handlePrepareClose(context, services) {
  const {d, s, user} = context;
  const {cutoffPermission, ensure, ensureNotApprover} = services;

  ensure(cutoffPermission(d, user), '仅具有完整账簿范围的执行员可办理已批准结账单');
  ensureNotApprover(d, user);
  const result = financeAction(s, 'transfer', {period: d.fields['期间'], org: d.org}, user);
  Object.assign(s, result);
  // financeAction returns a transactional copy; continue with its updated document.
  s.docs[d.id] = d;
}

export function handleCutoff(context, services) {
  const {d, s, user} = context;
  const {cutoffPermission, ensure, ensureNotApprover} = services;

  ensure(cutoffPermission(d, user), '仅具有完整账簿范围的执行员可办理已批准结账单');
  ensureNotApprover(d, user);
  const p = (s.periods[d.fields['期间']] ||= {});
  ensure(!p.closed, '期间已关闭');
  const physical = closingChecks(s, {period: d.fields['期间'], org: d.org, includeTransfer: false}).filter(
    r =>
      [
        'openingPeriod',
        'priorPeriods',
        'physical',
        'materialReturns',
        'otherStock',
        'stockTransformations',
        'transferDifferences'
      ].includes(r.id) && !r.ok
  );
  ensure(!physical.length, physical.map(r => r.name + '：' + r.detail).join('；'));
  p.quantity = true;
}

export function handleUncondition(context, services) {
  const {} = context;
  const {ensure} = services;

  ensure(false, '合同资产转应收须经申请、独立审批和执行，不允许在收入单直接办理');
}
