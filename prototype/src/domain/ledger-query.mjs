// Shared existing helpers extracted without rule or state-schema changes.
import {cents} from './core.mjs';

export const code = a => String(a || '').split(' ')[0];

export const sum = (rows, key) => rows.reduce((n, r) => n + Number(r[key] || 0), 0);

export function journalLines(s, {period = '2026-09', includeUnposted = false, org = s.organization} = {}) {
  return s.vouchers
    .filter(
      v => v.org === org && v.period <= period && v.status !== '已作废' && (includeUnposted || v.status === '已记账')
    )
    .flatMap(v =>
      v.lines.map(l => ({
        ...l,
        id: v.id + ':' + l.id,
        voucher: v.id,
        source: v.source,
        type: v.type,
        status: v.status,
        date: v.date || s.docs[v.source]?.date || `${v.period}-28`,
        period: v.period,
        accountCode: code(l.account),
        debit: cents(l.debit),
        credit: cents(l.credit)
      }))
    );
}

export function ledgerSummary(s, options = {}) {
  const period = options.period || '2026-09',
    org = options.org || s.organization,
    lines = journalLines(s, {...options, period, org});
  const openings = s.openingLedger.filter(l => l.org === org),
    by = new Map();
  function row(l) {
    const key = code(l.account);
    if (!by.has(key)) by.set(key, {id: key, account: l.account, opening: 0, debit: 0, credit: 0, ending: 0});
    return by.get(key);
  }
  for (const l of openings) row(l).opening += l.debit - l.credit;
  for (const l of lines) {
    const r = row(l);
    if (l.period < period) r.opening += l.debit - l.credit;
    else {
      r.debit += l.debit;
      r.credit += l.credit;
    }
  }
  return [...by.values()]
    .map(r => ({
      ...r,
      ending: r.opening + r.debit - r.credit,
      direction: r.opening + r.debit - r.credit >= 0 ? '借' : '贷'
    }))
    .sort((a, b) => a.id.localeCompare(b.id));
}

export function cashFlowRows(s, options = {}) {
  return journalLines(s, options)
    .filter(l => l.period === (options.period || '2026-09') && l.accountCode === '1002')
    .map(l => ({
      ...l,
      category: l.cashFlow || '待指定现金流项目',
      inflow: l.debit,
      outflow: l.credit,
      net: l.debit - l.credit
    }));
}

export function reportValues(s, options = {}) {
  const rows = ledgerSummary(s, options),
    balance = prefix => rows.filter(r => r.id.startsWith(prefix)).reduce((n, r) => n + r.ending, 0);
  const profitAccounts = (s.configuration || []).filter(
    r => r.type === 'account' && r.status === '有效' && r.content?.category === '损益'
  );
  const profitCodes = new Set(profitAccounts.map(r => r.content.code || r.key)),
    profitBalance = rows.filter(r => profitCodes.has(r.id)).reduce((n, r) => n + r.ending, 0);
  const cash = cashFlowRows(s, options),
    currentProfit = -profitBalance;
  const cashProjects = new Map();
  for (const l of cash) {
    const key = (l.cashFlowActivity || '未分类') + ' / ' + l.category;
    if (!cashProjects.has(key)) cashProjects.set(key, {id: 'PROJECT:' + key, name: key, amount: 0});
    cashProjects.get(key).amount += l.net;
  }
  const assets = balance('1') + balance('5'),
    liabilities = -balance('2'),
    equity = -balance('4') + currentProfit;
  const operatingLines = journalLines(s, options).filter(
    l => l.period === (options.period || '2026-09') && l.type !== '损益结转'
  );
  const movement = prefix =>
      operatingLines.filter(l => l.accountCode.startsWith(prefix)).reduce((n, l) => n + l.debit - l.credit, 0),
    profitMovement = operatingLines
      .filter(l => profitCodes.has(l.accountCode))
      .reduce((n, l) => n + l.debit - l.credit, 0);
  return {
    balanceSheet: [
      {id: 'A', name: '资产合计', amount: assets},
      {id: 'L', name: '负债合计', amount: liabilities},
      {id: 'E', name: '所有者权益（含未结转损益）', amount: equity},
      {id: 'CHECK', name: '资产－负债－权益', amount: assets - liabilities - equity}
    ],
    income: [
      {id: 'REV', name: '营业收入', amount: -movement('6001')},
      {id: 'COGS', name: '营业成本', amount: movement('6401')},
      {id: 'EXP', name: '期间费用', amount: movement('6602')},
      {id: 'PROFIT', name: '本期损益', amount: -profitMovement}
    ],
    cashFlow: [
      ...cashProjects.values(),
      {id: 'IN', name: '现金流入', amount: sum(cash, 'inflow')},
      {id: 'OUT', name: '现金流出', amount: sum(cash, 'outflow')},
      {id: 'NET', name: '现金净增加额', amount: sum(cash, 'net')}
    ]
  };
}
