import {copy, requireThat as check, nextId, journal, audit, assertPeriod} from './core.mjs';
import {requireAccess} from './authorization.mjs';
import {ruleAt} from './configuration.mjs';
import {ledgerSummary} from './ledger.mjs';

export function periodTransferPreview(s, ruleId, period, org = s.organization) {
  const date = new Date(Date.UTC(Number(period.slice(0, 4)), Number(period.slice(5, 7)), 0)).toISOString().slice(0, 10);
  const selected = s.configuration.find(r => r.id === ruleId),
    rule = selected && ruleAt(s, 'periodTransfer', selected.key, date, org);
  check(rule?.id === ruleId, '请选择本期间月末有效的转账定义版本');
  const c = rule.content,
    balances = ledgerSummary(s, {period, org}),
    rows = c.sources.map(account => {
      const balance = balances.find(r => r.id === account),
        basis = balance?.[{期末余额: 'ending', 本期借方发生额: 'debit', 本期贷方发生额: 'credit'}[c.basis]] || 0;
      return {
        id: account,
        account: balance?.account || s.configuration.find(r => r.type === 'account' && r.key === account)?.name,
        basis,
        amount: Math.round((basis * Number(c.ratio)) / 100)
      };
    });
  return {
    period,
    org,
    date,
    rule: rule.id,
    key: rule.key,
    name: rule.name,
    definition: copy(c),
    rows,
    total: rows.reduce((n, r) => n + r.amount, 0)
  };
}
export function periodTransferAction(state, action, payload, user) {
  const s = copy(state);
  const org = payload.org || s.organization;
  user = requireAccess(s, user, 'execute', {org}, 'LEDGER');
  check(!user.warehouses?.length, '自定义转账需要完整组织账簿权限');
  let run = s.periodTransferRuns.find(r => r.id === payload.id);
  if (action === 'trial') {
    check(user.role === '经办员', '需要财务经办员试算权限');
    assertPeriod(s, payload.period);
    const plan = periodTransferPreview(s, payload.rule, payload.period, org);
    run = {
      ...plan,
      id: nextId(s, 'PERIODTRANSFER'),
      fingerprint: JSON.stringify(plan),
      status: '已试算',
      maker: user.id
    };
    s.periodTransferRuns.push(run);
  } else if (action === 'confirm') {
    check(run && run.org === org, '请选择转账试算版本');
    check(user.role === '执行员', '需要财务执行员生成转账凭证');
    check(user.id !== run.maker, '转账试算须由另一财务执行员确认');
    assertPeriod(s, run.period);
    if (run.status === '已生成') return s;
    const other = s.periodTransferRuns.find(
      r =>
        r.key === run.key &&
        r.org === org &&
        r.period === run.period &&
        r.status === '已生成' &&
        !s.vouchers.some(v => v.reversalOf === r.voucher && v.status !== '已作废')
    );
    check(!other, '本期间此定义已生成有效凭证，请到凭证台账办理关联冲销后重新试算');
    const current = periodTransferPreview(s, run.rule, run.period, org);
    check(JSON.stringify(current) === run.fingerprint, '定义或已记账数据已变化，请重新试算');
    const lines = run.rows
      .filter(r => r.amount)
      .map(r => ({
        account: r.account,
        aux: run.name,
        debit: Math.max(-r.amount, 0) / 100,
        credit: Math.max(r.amount, 0) / 100
      }));
    const target = s.configuration.find(
      r => r.type === 'account' && r.key === run.definition.target && r.org === org && r.status === '有效'
    );
    check(target, '目标科目已失效');
    check(lines.length, '本次转账金额为零，未生成凭证');
    lines.push({
      account: target.name,
      aux: run.name,
      debit: Math.max(run.total, 0) / 100,
      credit: Math.max(-run.total, 0) / 100
    });
    const voucher = journal(s, {
      source: run.id,
      type: '自定义期末转账',
      period: run.period,
      date: run.date,
      org,
      maker: run.maker,
      ruleVersion: run.rule,
      lines
    });
    run.voucher = voucher.id;
    run.status = '已生成';
    run.executor = user.id;
  } else throw Error('不支持的转账动作');
  audit(s, run.id, user, action === 'trial' ? '试算自定义转账' : '生成自定义转账凭证', run.name);
  s.revision++;
  return s;
}
