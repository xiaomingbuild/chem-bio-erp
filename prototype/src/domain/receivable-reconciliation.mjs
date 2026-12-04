import {copy, requireThat as check, cents, nextId, audit} from './core.mjs';
import {requireAccess} from './authorization.mjs';
import {receivablesAt} from './ledger.mjs';
import {resolvePartnerReference, samePartnerReference} from './partner-identity.mjs';

const validPeriod = period => /^\d{4}-(0[1-9]|1[0-2])$/.test(String(period || ''));
const previousPeriod = period => {
  const [year, month] = period.split('-').map(Number),
    date = new Date(Date.UTC(year, month - 2, 1));
  return `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, '0')}`;
};
const isIncluded = (row, scope) => scope === '全部收款权' || row.type === '无条件应收';

export function receivableStatementBasis(
  s,
  {
    org = s.organization,
    customer,
    partnerId,
    partnerRoleVersion,
    partnerNameSnapshot,
    creditCodeSnapshot,
    partnerReference,
    period,
    scope = '无条件应收'
  } = {}
) {
  check(validPeriod(period), '对账期间格式须为YYYY-MM');
  check(customer?.trim(), '请选择对账客户');
  check(['无条件应收', '全部收款权'].includes(scope), '请选择有效对账范围');
  const reference = resolvePartnerReference(s, {org, name: partnerId ? undefined : customer, role: '客户', partnerId});
  const subject = {partnerId: reference.partnerId},
    matches = row =>
      samePartnerReference(row, subject, {
        leftName: row.customer || s.docs[row.order]?.fields['客户'],
        rightName: customer
      });
  const prior = receivablesAt(s, previousPeriod(period), org).filter(row => matches(row) && isIncluded(row, scope));
  const current = receivablesAt(s, period, org).filter(row => matches(row) && isIncluded(row, scope));
  const ids = new Set([...prior, ...current].map(row => row.id));
  const lines = [...ids].sort().map(id => {
    const before = prior.find(row => row.id === id),
      after = current.find(row => row.id === id),
      row = after || before;
    const opening = before?.open || 0,
      ending = after?.open || 0;
    return {
      id,
      source: row.source,
      order: row.order || '',
      right: after?.type || before?.type,
      opening,
      movement: ending - opening,
      ending
    };
  });
  const opening = lines.reduce((total, line) => total + line.opening, 0),
    movement = lines.reduce((total, line) => total + line.movement, 0),
    ending = lines.reduce((total, line) => total + line.ending, 0);
  return {
    org,
    customer,
    partnerId: reference.partnerId,
    partnerRole: '客户',
    partnerRoleVersion: partnerRoleVersion || reference.roleVersion,
    partnerNameSnapshot: partnerNameSnapshot || reference.nameSnapshot,
    creditCodeSnapshot: creditCodeSnapshot || reference.creditCodeSnapshot,
    partnerReferenceVersion: 1,
    partnerReference: copy(partnerReference || reference),
    period,
    scope,
    previousPeriod: previousPeriod(period),
    opening,
    movement,
    ending,
    lines
  };
}

export function receivableStatementAction(state, action, payload, user) {
  const s = copy(state);
  const op = action === 'prepare' ? 'create' : action === 'review' ? 'approve' : 'save';
  user = requireAccess(s, user, op, null, 'SALESFLOW');
  let statement = s.receivableStatements.find(row => row.id === payload.id);
  if (action === 'prepare') {
    check(['经办员', '执行员'].includes(user.role), '需要往来对账经办权限');
    check(payload.requestId, '请提供对账申请标识');
    const fingerprint = JSON.stringify(payload),
      prior = s.receivableStatements.find(row => row.requestId === payload.requestId);
    if (prior) {
      check(prior.requestFingerprint === fingerprint, '同一对账申请标识内容不同');
      return s;
    }
    const basis = receivableStatementBasis(s, payload);
    requireAccess(s, user, op, basis, 'SALESFLOW');
    check(
      !s.receivableStatements.some(
        row =>
          row.org === basis.org &&
          samePartnerReference(row, basis, {leftName: row.customer, rightName: basis.customer}) &&
          row.period === basis.period &&
          row.scope === basis.scope &&
          row.status === '待核对'
      ),
      '该客户期间及范围已有待核对对账单'
    );
    statement = {
      id: nextId(s, 'ARSTMT'),
      requestId: payload.requestId,
      requestFingerprint: fingerprint,
      ...basis,
      basisFingerprint: JSON.stringify(basis),
      maker: user.id,
      status: '待核对',
      version: 1,
      history: []
    };
    s.receivableStatements.push(statement);
  } else {
    check(statement, '客户对账单不存在');
    requireAccess(s, user, op, statement, 'SALESFLOW');
    check(payload.version === undefined || payload.version === statement.version, '对账单已改变，请刷新核对');
    if (action === 'review') {
      check(user.role === '审核员' && user.id !== statement.maker, '需要独立往来复核人');
      check(statement.status === '待核对', '对账单不在待核对状态');
      const current = receivableStatementBasis(s, statement);
      check(JSON.stringify(current) === statement.basisFingerprint, '账面余额已变化，请重新生成对账单');
      check(
        payload.externalBalance !== undefined && payload.externalBalance !== null && payload.externalBalance !== '',
        '请填写客户确认余额'
      );
      const externalBalance = cents(payload.externalBalance);
      check(Number.isSafeInteger(externalBalance) && externalBalance >= 0, '客户对账余额不能为负数');
      check(payload.evidence?.trim(), '请填写客户对账回执或核对依据');
      check(payload.note?.trim(), '请填写核对说明');
      statement.externalBalance = externalBalance;
      statement.difference = externalBalance - statement.ending;
      statement.evidence = payload.evidence.trim();
      statement.note = payload.note.trim();
      statement.reviewer = user.id;
      statement.status = statement.difference === 0 ? '内部核对一致' : '差异待跟踪';
    } else if (action === 'cancel') {
      check(['经办员', '执行员'].includes(user.role) && user.id === statement.maker, '需要原经办人撤回');
      check(statement.status === '待核对', '只能撤回待核对对账单');
      check(payload.reason?.trim(), '请填写撤回原因');
      statement.status = '已撤回';
      statement.note = payload.reason.trim();
    } else throw Error('不支持的客户对账动作');
    statement.version++;
  }
  const label = {prepare: '生成客户对账单', review: '复核客户对账单', cancel: '撤回客户对账单'}[action];
  statement.history.push({
    action: label,
    user: user.id,
    time: new Date().toISOString(),
    evidence: payload.evidence || payload.reason || ''
  });
  audit(s, statement.id, user, label, payload.evidence || payload.reason || '往来对账');
  s.revision++;
  return s;
}
