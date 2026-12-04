// F-CASH-N01/N02/N03/N04/N06: bank reconciliation on simulated bank statements. This is separate from the CASH
// 收款核销单 (which carries F-AR-N07). N01 imports a statement file (unique serials per account, value dates, the
// original kept); N02 submits a scope of one account, organisation, period and currency; N03 matches statement lines to
// posted 1002 book items one-to-one on exact keys and builds the balance reconciliation — it never creates cash events,
// vouchers, funds or bank facts; N04 an independent reviewer classifies every unmatched item (in transit with owner and
// clearing date, or a hard difference with owner and handling route); N06 publishes the report, which the period close
// reads. No bank interface is connected; accounts and currencies are a labelled drill placeholder (P-FIN-02 pending).
import {requireThat as check, copy, cents, nextId, validDate, assertPeriod, audit} from './core.mjs';
import {requireAccess, visibleState} from './authorization.mjs';
import {journalLines, ledgerSummary, reportValues} from './ledger-query.mjs';
import {digest} from './fingerprint.mjs';

export const STATEMENT_NOTICE = '模拟银行流水：由出纳导入对账单文件，原型未连接任何银行或银企直连接口。';
export const RECONCILIATION_ACCOUNTS = [
  {
    id: 'DRILL-BANK-CNY',
    name: '演练银行账户（人民币）',
    currency: 'CNY',
    ledgerAccount: '1002 银行存款',
    note: '演练占位：企业银行账户清单与币种待确认（P-FIN-02）；多账户时 1002 是否按账户辅助核算亦待确认，确认前本账户对应 1002 全部记账行。'
  }
];
export const RECONCILIATION_POLICY_NOTE =
  '匹配只按「流水号、金额、方向」精确一对一；日期窗口、金额容差、手续费与一对多合并规则待企业确认，确认前只能由复核人人工合并匹配。是否必须完成银行对账才能关账待企业政策确认（P-FIN-08），当前只阻断进行中、存在硬差异或发布后账面已变化的对账。';
export const HARD_DIFFERENCE_ROUTES = ['登记到账', '付款指令查证', '凭证补记或冲销'];
export const CSV_HEADER = '流水号,交易日期,起息日,方向,金额,对方户名,摘要';
const IN_PROGRESS = ['待复核', '已退回', '对账复核'];
const periodEnd = period =>
  new Date(Date.UTC(Number(period.slice(0, 4)), Number(period.slice(5, 7)), 0)).toISOString().slice(0, 10);
const yuan = n => (n / 100).toFixed(2);
const total = (rows, key = 'amount') => rows.reduce((n, r) => n + Number(r[key] || 0), 0);

export function parseStatementCSV(text) {
  const rows = [];
  let row = [],
    field = '',
    quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (c === '"') {
      if (quoted && text[i + 1] === '"') {
        field += '"';
        i++;
      } else quoted = !quoted;
    } else if (c === ',' && !quoted) {
      row.push(field);
      field = '';
    } else if ((c === '\n' || c === '\r') && !quoted) {
      if (c === '\r' && text[i + 1] === '\n') i++;
      row.push(field);
      field = '';
      if (row.some(v => v.trim())) rows.push(row);
      row = [];
    } else field += c;
  }
  check(!quoted, 'CSV引号未闭合');
  row.push(field);
  if (row.some(v => v.trim())) rows.push(row);
  check(rows.length >= 2, '对账单至少需要表头和一行流水');
  const header = rows.shift().map(v => v.trim().replace(/^﻿/, '')),
    expected = CSV_HEADER.split(',');
  check(
    expected.every(k => header.includes(k)),
    '对账单表头须包含：' + CSV_HEADER
  );
  return rows.map(r => Object.fromEntries(expected.map(k => [k, String(r[header.indexOf(k)] ?? '').trim()])));
}
// Book side: posted 1002 lines of the period grouped by voucher; a cash event voucher carries the bank serial or
// payment instruction number that the statement shows.
function bookItems(s, {period, org}) {
  const by = new Map();
  for (const l of journalLines(s, {period, org}).filter(l => l.accountCode === '1002' && l.period === period)) {
    const item = by.get(l.voucher) || {
      id: 'BOOK:' + l.voucher,
      side: 'book',
      voucher: l.voucher,
      source: l.source,
      date: l.date,
      net: 0
    };
    item.net += l.debit - l.credit;
    by.set(l.voucher, item);
  }
  return [...by.values()]
    .filter(i => i.net)
    .map(i => {
      const event = (s.cashEvents || []).find(e => e.id === i.source);
      return {
        id: i.id,
        side: 'book',
        voucher: i.voucher,
        source: i.source,
        number: event?.number || '',
        date: i.date,
        direction: i.net > 0 ? 1 : -1,
        amount: Math.abs(i.net),
        party: event?.customer || event?.party || ''
      };
    });
}
function unpostedVouchers(s, {period, org}) {
  return [
    ...new Set(
      journalLines(s, {period, org, includeUnposted: true})
        .filter(l => l.accountCode === '1002' && l.period === period && l.status !== '已记账')
        .map(l => l.voucher)
    )
  ].sort();
}
function previousPublished(s, rec) {
  return (s.bankReconciliations || [])
    .filter(r => r.account === rec.account && r.org === rec.org && r.period < rec.period && r.status === '已发布')
    .sort((a, b) => a.period.localeCompare(b.period))
    .at(-1);
}
// N03: exact one-to-one matching and the balance reconciliation table. Pure: reads only.
export function matchReconciliation(s, rec) {
  const statements = rec.statements.map(id => (s.bankStatements || []).find(x => x.id === id));
  check(statements.every(Boolean), '对账单不存在');
  const prior = previousPublished(s, rec),
    carried = (prior?.outstanding || []).filter(i => !i.cleared).map(i => ({...copy(i), carried: prior.id}));
  const bank = [
    ...statements.flatMap(st =>
      st.lines.map(l => ({
        id: st.id + ':' + l.id,
        side: 'bank',
        statement: st.id,
        serial: l.serial,
        date: l.tradeDate,
        valueDate: l.valueDate,
        direction: l.direction,
        amount: l.amount,
        party: l.counterparty,
        memo: l.memo
      }))
    ),
    ...carried.filter(i => i.side === 'bank')
  ];
  const book = [...bookItems(s, rec), ...carried.filter(i => i.side === 'book')];
  const used = new Set(),
    matched = [];
  for (const b of bank) {
    const hit = book.find(
      k => !used.has(k.id) && k.number && k.number === b.serial && k.amount === b.amount && k.direction === b.direction
    );
    if (hit) {
      used.add(hit.id);
      matched.push({
        bank: b.id,
        book: hit.id,
        serial: b.serial,
        amount: b.amount,
        direction: b.direction,
        rule: '流水号、金额、方向一致'
      });
    }
  }
  const pairedBank = new Set(matched.map(m => m.bank));
  const bankOnly = bank
    .filter(b => !pairedBank.has(b.id))
    .map(b => {
      const instruction =
        b.direction < 0 &&
        (s.paymentInstructions || []).find(
          i => i.number === b.serial && i.org === rec.org && ['结果未知', '已发送'].includes(i.status)
        );
      return instruction
        ? {
            ...b,
            suspect: {
              instruction: instruction.id,
              status: instruction.status,
              text: '疑似已出账：对应付款指令结果未知，请到付款指令查证；对账不改变指令结果'
            }
          }
        : b;
    });
  const bookOnly = book.filter(k => !used.has(k.id)),
    unposted = unpostedVouchers(s, rec);
  const bookClosing = ledgerSummary(s, {period: rec.period, org: rec.org}).find(r => r.id === '1002')?.ending || 0,
    bankClosing = rec.bankClosing;
  const side = (rows, direction) => total(rows.filter(r => r.direction === direction));
  const table = {
    bankClosing,
    bookClosing,
    bookOnlyIn: side(bookOnly, 1),
    bookOnlyOut: side(bookOnly, -1),
    bankOnlyIn: side(bankOnly, 1),
    bankOnlyOut: side(bankOnly, -1)
  };
  table.adjustedBank = bankClosing + table.bookOnlyIn - table.bookOnlyOut;
  table.adjustedBook = bookClosing + table.bankOnlyIn - table.bankOnlyOut;
  table.difference = table.adjustedBank - table.adjustedBook;
  const fingerprint = digest({
    statements: statements.map(st => st.fileDigest),
    book: book.map(k => [k.id, k.amount, k.direction]),
    unposted,
    carried: carried.map(i => i.id),
    bookClosing
  });
  return {fingerprint, matched, bankOnly, bookOnly, unposted, table, carriedFrom: prior?.id || null};
}
// Items still open after the reviewer's manual matches.
export function openItems(rec) {
  const manual = new Set((rec.manualMatches || []).flatMap(m => [...m.bankItems, ...m.bookItems]));
  return [...(rec.match?.bankOnly || []), ...(rec.match?.bookOnly || [])].filter(i => !manual.has(i.id));
}
const allowedTypes = item => (item.side === 'book' ? ['银行未达', '硬差异'] : ['企业未达', '硬差异']);
export function reconciliationState(s, rec) {
  const items = openItems(rec).map(i => ({...i, classification: rec.classifications?.[i.id] || null}));
  const hard = items.filter(i => i.classification?.type === '硬差异');
  return {
    items,
    unclassified: items.filter(i => !i.classification),
    hard,
    stale: !!rec.match && matchReconciliation(s, rec).fingerprint !== rec.match.fingerprint
  };
}
// F-CLOSE: the close reads the published report. No reconciliation at all does not block until policy decides.
export function reconciliationCloseCheck(s, {period, org}) {
  const recs = (s.bankReconciliations || []).filter(r => r.org === org && r.period === period && r.status !== '已撤回');
  if (!recs.length)
    return {ok: true, detail: '本期未发起银行对账；是否必须完成对账才能关账待企业政策确认（P-FIN-08），当前不阻断'};
  const issues = [];
  for (const rec of recs) {
    if (IN_PROGRESS.includes(rec.status)) {
      issues.push(rec.id + ' ' + rec.status + '，尚未发布');
      continue;
    }
    const view = reconciliationState(s, rec);
    if (view.stale) issues.push(rec.id + ' 对账报告后账面已变化，须重新匹配、复核并发布');
    if (view.hard.length || rec.match.table.difference) issues.push(rec.id + ' 存在硬差异');
  }
  return {
    ok: !issues.length,
    detail: issues.join('；') || recs.map(r => r.id + ' 已发布').join('；'),
    source: recs.find(r => r.status !== '已发布')?.id || recs[0].id
  };
}
function importStatement(s, p, user) {
  check(['经办员', '执行员'].includes(user.role), '须由出纳（经办员或执行员）导入银行流水');
  const account = RECONCILIATION_ACCOUNTS.find(a => a.id === p.account);
  check(account, '请选择银行账户（演练配置）');
  check(
    p.currency === account.currency,
    '对账单币种 ' + (p.currency || '未填写') + ' 与银行账户币种 ' + account.currency + ' 不一致'
  );
  const period = String(p.period || '');
  assertPeriod(s, period);
  const org = p.org || user.scope || s.organization;
  check(!user.scope || user.scope === org, '不在资金业务组织权限范围');
  const text = String(p.content || '')
    .replace(/^﻿/, '')
    .replace(/\r\n?/g, '\n')
    .trim();
  check(text, '请上传或粘贴对账单 CSV 文件');
  const fileDigest = digest(text),
    same = (s.bankStatements || []).find(
      x => x.account === account.id && x.org === org && x.fileDigest === fileDigest && x.status !== '已撤销'
    );
  if (same) return same;
  check(
    String(p.openingBalance ?? '').trim() !== '' && String(p.closingBalance ?? '').trim() !== '',
    '请填写对账单期初余额和期末余额'
  );
  const opening = cents(p.openingBalance),
    closing = cents(p.closingBalance),
    rows = parseStatementCSV(text),
    errors = [],
    serials = new Set(),
    lines = [];
  const existing = new Map(
    (s.bankStatements || [])
      .filter(x => x.account === account.id && x.status !== '已撤销')
      .flatMap(x => x.lines.map(l => [l.serial, x.id]))
  );
  rows.forEach((r, i) => {
    const at = '第' + (i + 2) + '行：',
      serial = r['流水号'];
    let line;
    try {
      check(serial, at + '流水号必填');
      check(!serials.has(serial), at + '流水号 ' + serial + ' 在文件内重复');
      check(!existing.has(serial), at + '流水号 ' + serial + ' 已在对账单 ' + existing.get(serial) + ' 中导入');
      const tradeDate = validDate(r['交易日期']);
      check(tradeDate.slice(0, 7) === period, at + '交易日期不在对账期间 ' + period);
      const valueDate = validDate(r['起息日']);
      const direction = ['收', '收入', '贷'].includes(r['方向'])
        ? 1
        : ['付', '支出', '借'].includes(r['方向'])
          ? -1
          : 0;
      check(direction, at + '方向须为「收」或「付」');
      check(r['金额'] !== '' && Number(r['金额']) > 0, at + '金额须大于零');
      line = {
        id: 'L' + (i + 1),
        serial,
        tradeDate,
        valueDate,
        direction,
        amount: cents(r['金额']),
        counterparty: r['对方户名'],
        memo: r['摘要']
      };
    } catch (e) {
      errors.push(e.message.startsWith('第') ? e.message : at + e.message);
      return;
    }
    serials.add(serial);
    lines.push(line);
  });
  check(!errors.length, '对账单整批未导入：' + errors.join('；'));
  const movement = lines.reduce((n, l) => n + l.direction * l.amount, 0);
  check(
    opening + movement === closing,
    '对账单余额不平：期初 ' +
      yuan(opening) +
      ' + 收入 − 支出 = ' +
      yuan(opening + movement) +
      '，与期末 ' +
      yuan(closing) +
      ' 相差 ' +
      yuan(closing - opening - movement)
  );
  const statement = {
    id: nextId(s, 'BSTMT'),
    account: account.id,
    accountName: account.name,
    currency: account.currency,
    org,
    period,
    fileName: String(p.fileName || '对账单.csv'),
    fileDigest,
    original: text,
    openingBalance: opening,
    closingBalance: closing,
    lines,
    status: '对账草稿',
    maker: user.id,
    importedAt: p.date || s.accessDate || periodEnd(period),
    version: 1,
    source: STATEMENT_NOTICE
  };
  s.bankStatements.push(statement);
  return statement;
}
function submitReconciliation(s, p, user) {
  check(['经办员', '执行员'].includes(user.role), '须由出纳（经办员或执行员）提交对账范围');
  const ids = [...new Set(p.statements || [])],
    list = ids.map(id => (s.bankStatements || []).find(x => x.id === id));
  check(ids.length && list.every(Boolean), '请选择对账草稿');
  check(
    list.every(x => x.status === '对账草稿'),
    '只能提交对账草稿状态的对账单'
  );
  check(
    list.every(x => x.maker === user.id),
    '只有导入对账单的出纳可以提交对账范围'
  );
  const first = list[0];
  for (const [key, label] of [
    ['account', '账户'],
    ['org', '主体'],
    ['period', '期间'],
    ['currency', '币种']
  ])
    check(
      list.every(x => x[key] === first[key]),
      '对账范围的' + label + '不一致，请剔除或重新导入'
    );
  assertPeriod(s, first.period);
  const ordered = [...list].sort(
    (a, b) =>
      (a.lines[0]?.tradeDate || '').localeCompare(b.lines[0]?.tradeDate || '') || a.openingBalance - b.openingBalance
  );
  for (let i = 1; i < ordered.length; i++)
    check(
      ordered[i].openingBalance === ordered[i - 1].closingBalance,
      '对账单余额不连续：' +
        ordered[i - 1].id +
        ' 期末 ' +
        yuan(ordered[i - 1].closingBalance) +
        '，' +
        ordered[i].id +
        ' 期初 ' +
        yuan(ordered[i].openingBalance)
    );
  const rec = {account: first.account, org: first.org, period: first.period},
    prior = previousPublished(s, rec);
  if (prior)
    check(
      prior.bankClosing === ordered[0].openingBalance,
      '本期对账单期初 ' +
        yuan(ordered[0].openingBalance) +
        ' 与上期已发布对账银行期末 ' +
        yuan(prior.bankClosing) +
        ' 相差 ' +
        yuan(ordered[0].openingBalance - prior.bankClosing)
    );
  const other = (s.bankReconciliations || []).find(
    r =>
      r.account === first.account &&
      r.org === first.org &&
      r.period === first.period &&
      [...IN_PROGRESS, '已发布'].includes(r.status)
  );
  check(
    !other,
    '同一账户同一期间已有对账 ' + (other?.id || '') + '（' + (other?.status || '') + '），请在原对账上重新匹配'
  );
  Object.assign(rec, {
    id: nextId(s, 'BREC'),
    accountName: first.accountName,
    currency: first.currency,
    statements: ordered.map(x => x.id),
    bankOpening: ordered[0].openingBalance,
    bankClosing: ordered.at(-1).closingBalance,
    maker: user.id,
    submittedAt: p.date || s.accessDate || periodEnd(first.period),
    status: '待复核',
    version: 1,
    classifications: {},
    manualMatches: [],
    history: [],
    reports: []
  });
  rec.match = matchReconciliation(s, rec);
  for (const x of list) {
    x.status = '已提交';
    x.reconciliation = rec.id;
    x.version++;
  }
  s.bankReconciliations.push(rec);
  return rec;
}
function reviewer(rec, user) {
  check(user.role === '审核员' && user.id !== rec.maker, '须由不是提交人的资金复核人办理');
}
function current(s, rec, p) {
  check(p.fingerprint === undefined || p.fingerprint === rec.match.fingerprint, '匹配结果已更新，请刷新后重试');
  check(
    matchReconciliation(s, rec).fingerprint === rec.match.fingerprint,
    '匹配后账面或对账单已变化，请出纳重新匹配后再复核'
  );
}
export function reconciliationAction(state, action, payload = {}, user) {
  const s = copy(state);
  check(user?.id, '请选择办理人');
  const op = [
    'classifyItem',
    'manualMatch',
    'completeReview',
    'returnReconciliation',
    'publishReconciliation'
  ].includes(action)
    ? 'approve'
    : 'execute';
  user = requireAccess(s, user, op, null, 'FUNDS');
  check(
    !(s.recoveryQueue || []).some(r => r.status !== '已承接' && (!user.scope || r.org === user.scope)),
    '存在恢复后待承接的资金事实，请先到运行与数据管理复核'
  );
  check(String(payload.requestId || '').trim(), '缺少本次操作标识');
  const fingerprint = JSON.stringify({action, payload: {...payload, requestId: undefined}});
  if (s.reconciliationRequests[payload.requestId]) {
    check(s.reconciliationRequests[payload.requestId] === fingerprint, '同一操作标识对应不同内容');
    return s;
  }
  const rec = payload.reconciliation && (s.bankReconciliations || []).find(r => r.id === payload.reconciliation);
  if (payload.reconciliation) {
    check(rec, '对账不存在');
    requireAccess(s, user, op, rec, 'FUNDS');
    check(payload.version === undefined || payload.version === rec.version, '对账已更新，请刷新后重试');
  }
  let source,
    detail = '';
  if (action === 'importStatement') {
    const statement = importStatement(s, payload, user);
    source = statement.id;
    detail = statement.fileName;
  } else if (action === 'cancelStatement') {
    const x = (s.bankStatements || []).find(r => r.id === payload.statement);
    check(x, '对账单不存在');
    requireAccess(s, user, op, x, 'FUNDS');
    check(x.status === '对账草稿' && x.maker === user.id, '只有导入人可以撤销未提交的对账草稿');
    check(String(payload.reason || '').trim(), '请填写撤销原因');
    Object.assign(x, {
      status: '已撤销',
      cancelReason: String(payload.reason).trim(),
      cancelledBy: user.id,
      version: x.version + 1
    });
    source = x.id;
    detail = x.cancelReason;
  } else if (action === 'submitReconciliation') {
    source = submitReconciliation(s, payload, user).id;
  } else {
    check(rec, '请选择对账');
    source = rec.id;
    if (action === 'rematch') {
      check(['经办员', '执行员'].includes(user.role) && user.id === rec.maker, '只有提交对账的出纳可以重新匹配');
      check([...IN_PROGRESS, '已发布'].includes(rec.status), '当前对账状态不能重新匹配');
      assertPeriod(s, rec.period);
      const next = matchReconciliation(s, rec);
      if (next.fingerprint === rec.match.fingerprint) {
        check(rec.status !== '已发布', '对账报告后账面未变化，无需重新匹配');
        if (rec.status !== '已退回') return state;
      }
      rec.history.push({
        status: rec.status,
        match: rec.match,
        classifications: rec.classifications,
        manualMatches: rec.manualMatches,
        by: user.id,
        reason: payload.reason || '重新匹配'
      });
      const still = new Set([...next.bankOnly, ...next.bookOnly].map(i => i.id));
      rec.classifications = Object.fromEntries(
        Object.entries(rec.classifications || {}).filter(([id]) => still.has(id))
      );
      rec.manualMatches = (rec.manualMatches || []).filter(m =>
        [...m.bankItems, ...m.bookItems].every(id => still.has(id))
      );
      Object.assign(rec, {match: next, status: '待复核', reviewer: null, reviewedAt: null});
    } else if (action === 'withdrawReconciliation') {
      check(user.id === rec.maker, '只有提交人可以撤回对账');
      check(String(payload.reason || '').trim(), '请填写撤回原因');
      check(
        rec.status === '已退回' ||
          (rec.status === '待复核' &&
            !Object.keys(rec.classifications || {}).length &&
            !(rec.manualMatches || []).length),
        '复核已开始的对账不能撤回，请由复核人退回'
      );
      rec.status = '已撤回';
      rec.withdrawReason = String(payload.reason).trim();
      for (const x of (s.bankStatements || []).filter(x => rec.statements.includes(x.id))) {
        x.status = '对账草稿';
        delete x.reconciliation;
        x.version++;
      }
    } else if (action === 'classifyItem') {
      reviewer(rec, user);
      check(rec.status === '待复核', '当前对账不在待复核状态');
      current(s, rec, payload);
      const item = openItems(rec).find(i => i.id === payload.item);
      check(item, '未达项不存在或已匹配');
      check(
        allowedTypes(item).includes(payload.type),
        item.side === 'book'
          ? '企业已记、银行未记的项目只能确认为「银行未达」或「硬差异」'
          : '银行已记、企业未记的项目只能确认为「企业未达」或「硬差异」'
      );
      const owner = String(payload.owner || '').trim(),
        reason = String(payload.reason || '').trim();
      check(owner, '请填写责任人');
      const entry = {type: payload.type, owner, reason, by: user.id, at: s.accessDate || periodEnd(rec.period)};
      if (payload.type === '硬差异') {
        check(reason, '请填写硬差异说明');
        check(HARD_DIFFERENCE_ROUTES.includes(payload.route), '请选择硬差异处理入口');
        entry.route = payload.route;
      } else {
        const clear = validDate(payload.clearDate);
        check(clear >= periodEnd(rec.period), '预计清理日期不能早于对账截止日 ' + periodEnd(rec.period));
        entry.clearDate = clear;
      }
      rec.classifications[item.id] = entry;
      detail = item.id + ' ' + payload.type;
    } else if (action === 'manualMatch') {
      reviewer(rec, user);
      check(rec.status === '待复核', '当前对账不在待复核状态');
      current(s, rec, payload);
      check(String(payload.reason || '').trim(), '请填写人工合并匹配原因');
      const open = new Map(openItems(rec).map(i => [i.id, i])),
        bank = (payload.bankItems || []).map(id => open.get(id)),
        book = (payload.bookItems || []).map(id => open.get(id));
      check(
        bank.length && book.length && bank.every(i => i?.side === 'bank') && book.every(i => i?.side === 'book'),
        '请选择尚未匹配的银行行和账面行'
      );
      check(
        new Set([...payload.bankItems, ...payload.bookItems]).size === bank.length + book.length,
        '同一项目不能重复使用'
      );
      const net = rows => rows.reduce((n, i) => n + i.direction * i.amount, 0);
      check(net(bank) === net(book) && net(bank) !== 0, '人工合并匹配的银行与账面金额、方向须一致');
      rec.manualMatches.push({
        bankItems: [...payload.bankItems],
        bookItems: [...payload.bookItems],
        amount: Math.abs(net(bank)),
        reason: String(payload.reason).trim(),
        by: user.id
      });
      for (const id of [...payload.bankItems, ...payload.bookItems]) delete rec.classifications[id];
    } else if (action === 'completeReview') {
      reviewer(rec, user);
      check(rec.status === '待复核', '当前对账不在待复核状态');
      current(s, rec, payload);
      const open = reconciliationState(s, rec).unclassified;
      check(
        !open.length,
        '尚有 ' + open.length + ' 个未达项或差异未确认：' + open.map(i => i.serial || i.voucher).join('、')
      );
      Object.assign(rec, {status: '对账复核', reviewer: user.id, reviewedAt: s.accessDate || periodEnd(rec.period)});
    } else if (action === 'returnReconciliation') {
      reviewer(rec, user);
      check(['待复核', '对账复核'].includes(rec.status), '当前对账不能退回');
      check(String(payload.reason || '').trim(), '请填写退回原因');
      Object.assign(rec, {
        status: '已退回',
        returnReason: String(payload.reason).trim(),
        returnedBy: user.id,
        reviewer: null
      });
    } else if (action === 'publishReconciliation') {
      check(user.role === '审核员' && user.id !== rec.maker, '须由不是出纳提交人的财务负责人发布');
      check(rec.status === '对账复核', '只能发布已完成复核的对账');
      current(s, rec, payload);
      const view = reconciliationState(s, rec);
      check(!view.unclassified.length, '尚有未确认的未达项或差异');
      check(
        !view.hard.length && !rec.match.table.difference,
        '存在硬差异未清，不能发布：' +
          [
            ...view.hard.map(i => (i.serial || i.voucher) + ' ' + yuan(i.amount)),
            ...(rec.match.table.difference ? ['调节后差额 ' + yuan(rec.match.table.difference)] : [])
          ].join('、')
      );
      const outstanding = view.items.map(i => ({...copy(i), cleared: false}));
      const report = {
        id: nextId(s, 'RECONRPT'),
        name: '银行对账报告 · ' + rec.accountName + ' · ' + rec.period,
        kind: '资金对账',
        org: rec.org,
        period: rec.period,
        reconciliation: rec.id,
        version: rec.reports.length + 1,
        table: copy(rec.match.table),
        outstanding,
        matched: rec.match.matched.length + (rec.manualMatches || []).length,
        values: {cashFlow: reportValues(visibleState(s, user), {period: rec.period, org: rec.org}).cashFlow},
        bookFingerprint: rec.match.fingerprint,
        cutoff: periodEnd(rec.period),
        simulated: true,
        notice: STATEMENT_NOTICE,
        periodClosed: !!s.periods[rec.period]?.closed,
        createdAt: new Date().toISOString(),
        maker: user.id,
        revision: s.revision
      };
      s.reportSnapshots.push(report);
      rec.reports.push(report.id);
      Object.assign(rec, {
        status: '已发布',
        outstanding,
        publishedBy: user.id,
        publishedAt: s.accessDate || periodEnd(rec.period),
        report: report.id
      });
      detail = report.id;
    } else check(false, '不支持的对账动作');
    rec.version++;
  }
  s.reconciliationRequests[payload.requestId] = fingerprint;
  audit(
    s,
    source,
    user,
    {
      importStatement: '导入模拟银行流水',
      cancelStatement: '撤销对账草稿',
      submitReconciliation: '提交资金对账范围',
      rematch: '重新匹配流水及账面',
      withdrawReconciliation: '撤回对账',
      classifyItem: '确认未达项与差异',
      manualMatch: '人工合并匹配',
      completeReview: '完成对账复核',
      returnReconciliation: '退回对账',
      publishReconciliation: '发布对账及现金流报告'
    }[action],
    detail || payload.reason || ''
  );
  s.revision++;
  return s;
}
