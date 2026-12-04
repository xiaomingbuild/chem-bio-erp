import {
  copy,
  requireThat as check,
  nextId,
  validDate,
  periodOf,
  assertPeriod,
  journal,
  audit,
  notApprover
} from './core.mjs';
import {requireAccess} from './authorization.mjs';

export const isContractAsset = ar => ['合同资产', '附条件合同资产'].includes(ar?.type);
function validate(s, ar, payload) {
  check(ar && isContractAsset(ar), '该笔往来没有待解除条件的合同资产');
  check(ar.open > 0, '合同资产未清余额须大于零');
  check(payload.reason?.trim(), '请填写收款权条件解除依据');
  const date = validDate(payload.date);
  check(date >= ar.date, '条件解除日期不能早于收入或期初启用日期');
  assertPeriod(s, periodOf(date));
  const related = [
    ...(s.salesInvoices || []).filter(i => i.lines.some(l => l.receivable === ar.id)),
    ...(s.salesAdjustments || []).filter(a => a.receivable === ar.id),
    ...(s.cashMatches || []).filter(m => m.receivable === ar.id),
    ...(ar.typeEvents || [])
  ];
  check(
    related.every(e => !e.date || e.date <= date),
    '条件解除日期不能早于该往来已有的开票、调整或核销'
  );
  return date;
}
// Shared by the original AR entry and the request/review/execute workbench.
// Reclassification moves the open balance only and never recognizes revenue again.
export function convertContractAsset(s, ar, payload, user, source) {
  const date = validate(s, ar, payload),
    period = periodOf(date);
  journal(s, {
    source,
    type: '合同资产转应收',
    date,
    period,
    org: ar.org,
    maker: user.id,
    lines: [
      {account: '1122 应收账款', debit: ar.open / 100, aux: ar.customer},
      {account: '1131 合同资产', credit: ar.open / 100, aux: ar.customer}
    ]
  });
  ar.initialType ||= ar.type;
  (ar.typeEvents ||= []).push({
    type: '无条件应收',
    date,
    period,
    reason: payload.reason,
    source,
    amount: ar.open,
    user: user.id
  });
  ar.type = '无条件应收';
  ar.version = (ar.version || 1) + 1;
  const d = s.docs[ar.source];
  if (d) d.financial = '无条件应收';
}
export function contractAssetAction(state, action, payload, user) {
  const s = copy(state);
  const op =
    action === 'request'
      ? 'create'
      : ['approve', 'reject'].includes(action)
        ? 'approve'
        : action === 'cancel'
          ? 'save'
          : 'execute';
  user = requireAccess(s, user, op, null, 'SALESFLOW');
  let r = s.contractAssetRequests.find(r => r.id === payload.id);
  if (action === 'request') {
    check(['经办员', '执行员'].includes(user.role), '需要销售往来经办权限');
    check(payload.requestId, '请提供本次申请标识');
    const fingerprint = JSON.stringify(payload),
      old = s.contractAssetRequests.find(r => r.requestId === payload.requestId);
    if (old) {
      check(old.fingerprint === fingerprint, '同一申请标识内容不同');
      return s;
    }
    const ar = s.receivables.find(a => a.id === payload.receivable);
    requireAccess(s, user, op, ar, 'SALESFLOW');
    const date = validate(s, ar, payload);
    check(
      !s.contractAssetRequests.some(r => r.receivable === ar.id && ['待审核', '已批准'].includes(r.status)),
      '该合同资产已有未完成的转应收申请'
    );
    r = {
      id: nextId(s, 'CONDITION'),
      requestId: payload.requestId,
      fingerprint,
      receivable: ar.id,
      org: ar.org,
      source: ar.source,
      customer: ar.customer,
      amount: ar.open,
      receivableVersion: ar.version || 1,
      date,
      period: periodOf(date),
      reason: payload.reason,
      maker: user.id,
      status: '待审核',
      version: 1,
      history: []
    };
    s.contractAssetRequests.push(r);
  } else {
    check(r, '条件解除申请不存在');
    requireAccess(s, user, op, r, 'SALESFLOW');
    check(payload.version === undefined || payload.version === r.version, '申请已改变，请刷新核对');
    if (action === 'approve' || action === 'reject') {
      check(user.role === '审核员' && user.id !== r.maker, '需要独立销售往来审核人');
      check(r.status === '待审核', '申请不在待审核状态');
      if (action === 'reject') check(payload.reason?.trim(), '请填写驳回依据');
      r.status = action === 'approve' ? '已批准' : '已驳回';
      r.reviewer = user.id;
    } else if (action === 'cancel') {
      check(['经办员', '执行员'].includes(user.role) && r.maker === user.id, '需要原申请人撤回');
      check(['待审核', '已批准'].includes(r.status), '当前申请不能撤回');
      check(payload.reason?.trim(), '请填写撤回依据');
      r.status = '已撤回';
    } else if (action === 'execute') {
      check(user.role === '执行员', '需要销售往来执行权限');
      if (r.status === '已执行') return s;
      check(r.status === '已批准', '申请尚未独立审核批准');
      notApprover(r.reviewer, user);
      const ar = s.receivables.find(a => a.id === r.receivable);
      requireAccess(s, user, op, ar, 'SALESFLOW');
      check(
        ar && (ar.version || 1) === r.receivableVersion && ar.open === r.amount,
        '送审后往来余额或版本改变，请撤回并重新申请'
      );
      convertContractAsset(s, ar, r, user, r.id);
      r.status = '已执行';
      r.executor = user.id;
    } else throw Error('不支持的合同资产办理动作');
    r.version++;
  }
  const label = {
    request: '申请合同资产转应收',
    approve: '批准条件解除',
    reject: '驳回条件解除',
    cancel: '撤回条件解除',
    execute: '执行合同资产转应收'
  }[action];
  r.history.push({action: label, user: user.id, reason: payload.reason || r.reason, time: new Date().toISOString()});
  audit(s, r.id, user, label, payload.reason || r.reason);
  s.revision++;
  return s;
}
