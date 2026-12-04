import {requireAccess} from './authorization.mjs';
import {
  copy,
  requireThat as check,
  cents,
  allocate,
  nextId,
  periodOf,
  assertPeriod,
  journal,
  pairJournal,
  validateAccountLines,
  audit,
  validDate,
  notApprover,
  docApprovers
} from './core.mjs';
import {capturePartnerReference, copyPartnerReference} from './partner-identity.mjs';
import {organizationContext} from './organization.mjs';
import {bindCapitalBudget, actualizeCapitalBudget} from './budget.mjs';
const net = a => a.original - a.depreciation - a.impairment;
export const assetNetValue = net;
export function assertAssetPeriod(s, period) {
  assertPeriod(s, period);
  check(!s.assetPeriods?.[period]?.closed, '资产子账本期已结账');
}
// WP-FIX CST-10 (§12.5 FA-02/03, §14.4 U27): capitalising equipment outside a construction project still needs an
// acceptance of its own. An executor other than the maker and the approvers records, after approval, the acceptance date
// and evidence and the separate evidence and date that the asset reached its usable state; the acceptance date is never
// defaulted to the document date and the two evidences may not be the same text.
export function assetAcceptanceAction(state, payload, user) {
  const s = copy(state),
    d = s.docs[payload?.document];
  check(d?.code === 'FA', '请选择转固单');
  user = requireAccess(s, user, 'execute', d, 'FA');
  check(user.role === '执行员', '直接转固的验收由资产执行岗位登记');
  check(!d.fields['在建项目'], '经在建项目转固的资产按到货验收批次办理，不在此登记');
  const requestId = String(payload.requestId || '').trim();
  check(requestId, '验收登记缺少本次办理标识');
  const facts = {
      date: validDate(payload.date),
      evidence: String(payload.evidence || '').trim(),
      readyDate: validDate(payload.readyDate),
      readyEvidence: String(payload.readyEvidence || '').trim()
    },
    fingerprint = JSON.stringify(facts);
  if (d.assetAcceptance?.requestId === requestId) {
    check(
      d.assetAcceptance.fingerprint === fingerprint && d.assetAcceptance.by === user.id,
      '同一验收登记标识对应不同内容'
    );
    return state;
  }
  check(d.status === '已批准', '转固单批准后、执行前登记验收');
  check(!(s.assetCards || []).some(a => a.source === d.id), '该转固单已形成资产卡片');
  check(user.id !== d.maker, '验收须由不同于转固经办人的执行人登记');
  notApprover(docApprovers(d), user);
  check(facts.evidence && facts.readyEvidence, '请分别填写验收依据和达到预定可使用状态的依据');
  check(facts.evidence !== facts.readyEvidence, '验收依据与可使用依据须为各自独立的记录，不能填写同一内容');
  check(facts.readyDate >= facts.date, '可使用日期不得早于验收日期');
  check(facts.readyDate <= d.date, '可使用日期不得晚于转固日期');
  assertAssetPeriod(s, periodOf(facts.date));
  d.assetAcceptance = {requestId, ...facts, by: user.id, on: s.accessDate || d.date, fingerprint};
  d.version++;
  audit(s, d.id, user, '登记转固验收与可使用依据', facts.evidence + ' · ' + facts.readyEvidence);
  s.revision++;
  return s;
}
// WP-FIX CST-10 R1: the page entry of the acceptance, named by the capitalisation that waits for it, and what keeps the
// current user from it ('' when the user may register now; the action re-checks everything).
export const ASSET_ACCEPTANCE_ENTRY = '转固单详情「登记验收与可使用依据」';
export function assetAcceptanceBlock(state, d, user) {
  if (d?.code !== 'FA' || d.fields?.['在建项目']) return '经在建项目转固的资产按到货验收批次办理';
  if (d.assetAcceptance) return '验收与可使用依据已登记';
  if (d.status !== '已批准') return '转固单批准后、执行前登记验收';
  if (user?.role !== '执行员') return '直接转固的验收由资产执行岗位登记';
  if (user.id === d.maker) return '验收须由不同于转固经办人的执行人登记';
  if (docApprovers(d).includes(user.id)) return '转固单审批人不能登记验收';
  return '';
}
export function registerAssets(s, d) {
  const existing = s.assetCards.filter(a => a.source === d.id);
  if (existing.length) return existing;
  const direct = !d.fields['在建项目'],
    accepted = direct ? d.assetAcceptance : null;
  const readyDate = direct && accepted ? accepted.readyDate : d.fields['可使用日期'];
  validDate(readyDate);
  validDate(d.date);
  check(readyDate <= d.date, '可使用日期不得晚于转固日期');
  check(d.fields['验收依据']?.trim() && d.fields['可使用依据']?.trim(), '转固须分别提供验收依据和达到可使用状态的依据');
  assertAssetPeriod(s, periodOf(d.date));
  if (!d.fields['在建项目']) capturePartnerReference(s, d);
  const accountingAux = d.fields['在建项目'] ? undefined : d.fields['供应商'] || '演练设备供应方';
  const partnerAux = d.partnerId ? {auxiliaryId: d.partnerId, auxiliaryRole: '供应商'} : {};
  validateAccountLines(
    s,
    [
      {account: '1601 固定资产', aux: accountingAux, ...partnerAux},
      {account: d.fields['在建项目'] ? '1604 在建工程' : '220202 应付货款', aux: accountingAux, ...partnerAux}
    ],
    d.date,
    d.org
  );
  const cards = d.lines.map(l => {
    const original = cents(l.value),
      months = Number(l.life) * 12,
      residual = Number(l.residual);
    check(
      l.name && original > 0 && Number.isInteger(months) && months > 0 && residual >= 0 && residual <= 100,
      '资产名称、原值、年限或残值率无效'
    );
    // WP-FIX AUD-1-sales-finance-cost-13 (§12.5 FA-04, CST-06; decision §7.1): the using department decides the cost centre and
    // the depreciation account; it is a required entry, never a code default.
    const department = String(l.department || d.fields['使用部门'] || d.fields['领用部门'] || '').trim();
    return {
      id: nextId(s, 'ASSET'),
      source: d.id,
      line: l.id,
      name: l.name,
      org: d.org,
      department,
      original,
      depreciation: 0,
      impairment: 0,
      months,
      depreciatedMonths: 0,
      residual,
      date: readyDate,
      status: '在用',
      method: '直线法',
      history: [],
      depreciationPeriods: [],
      version: 1,
      acceptance: direct ? accepted?.evidence : d.fields['验收依据'],
      readyEvidence: direct ? accepted?.readyEvidence : d.fields['可使用依据'],
      ...(direct ? {acceptanceDate: accepted?.date, acceptedBy: accepted?.by} : {}),
      purchase: d.fields['采购来源'] || d.source || null
    };
  });
  const total = cards.reduce((n, a) => n + a.original, 0);
  check(total === cents(d.fields['资产原值']), '卡片原值合计与转固金额不符');
  if (d.fields['在建项目']) {
    const project = (s.capitalProjects || []).find(p => p.id === d.fields['在建项目']);
    check(project && project.org === d.org && project.open >= total, '在建项目可转固金额不足');
    let acceptance = (s.capitalProjectEvents || []).find(
      e => e.id === d.fields['采购验收批次'] && e.project === project.id && e.type === '到货验收'
    );
    if (!acceptance && project.opening) {
      const date = d.fields['采购验收日期'];
      validDate(date);
      check(d.fields['验收依据']?.trim(), '期初在建项目转固须补充本次验收日期和依据');
      check(date <= d.date, '转固日期不能早于采购验收日期');
      acceptance = {
        id: nextId(s, 'CIPEVENT'),
        source: d.id,
        project: project.id,
        amount: total,
        date,
        period: periodOf(date),
        org: project.org,
        type: '到货验收',
        evidence: d.fields['验收依据'],
        openingEvidence: true
      };
      s.capitalProjectEvents.push(acceptance);
    }
    check(acceptance, '请关联本次转固对应的到货验收记录');
    check(d.fields['验收依据'] === acceptance.evidence, '验收依据必须与所选到货验收记录一致');
    check(readyDate >= acceptance.date, '可使用日期不得早于验收日期');
    const alreadyTransferred = (s.capitalProjectEvents || [])
      .filter(e => e.type === '验收转固' && e.acceptanceEvent === acceptance.id)
      .reduce((n, e) => n - e.amount, 0);
    check(
      d.date >= acceptance.date && total <= acceptance.amount - alreadyTransferred,
      '转固日期早于验收日期，或金额超过该验收批次剩余金额'
    );
    project.open -= total;
    s.capitalProjectEvents.push({
      id: nextId(s, 'CIPEVENT'),
      source: d.id,
      project: project.id,
      acceptanceEvent: acceptance.id,
      amount: -total,
      date: d.date,
      period: periodOf(d.date),
      org: d.org,
      type: '验收转固'
    });
    pairJournal(s, d, total, '采购验收转固', '1601 固定资产', '1604 在建工程');
  } else {
    // F-FA-N03 重复归集: equipment bought through the purchase chain already has its payable.
    const purchase = s.docs[String(d.fields['采购来源'] || '').trim()];
    check(
      !purchase || !['PO', 'RCV', 'SET', 'AP', 'PAY'].includes(purchase.code),
      '采购来源已通过采购单据确认应付，不能在转固时再次确认设备应付；请经在建项目验收转固'
    );
    check(
      accepted?.date && accepted.evidence && accepted.readyEvidence && accepted.by,
      '不经在建项目的直接转固须先由独立执行人登记验收和达到可使用状态的依据，不能按单据日期一键转固（入口：' +
        ASSET_ACCEPTANCE_ENTRY +
        '）'
    ); // WP-FIX CST-10
    const acceptanceDate = accepted.date;
    validDate(acceptanceDate);
    check(readyDate >= acceptanceDate, '可使用日期不得早于验收日期'); // WP-FIX CST-10: never the document date
    const supplier = d.fields['供应商'] || '演练设备供应方';
    const payable = {
      id: nextId(s, 'APFA'),
      source: d.id,
      supplier,
      amount: total,
      open: total,
      org: d.org,
      date: d.date,
      type: '资产采购'
    };
    copyPartnerReference(d, payable);
    s.payables.push(payable);
    pairJournal(s, d, total, '资产验收入账', '1601 固定资产', '220202 应付货款', {aux: supplier, ...partnerAux});
  }
  s.assetCards.push(...cards);
  s.assetEvents.push({
    id: nextId(s, 'AE'),
    source: d.id,
    type: '转固',
    assets: cards.map(a => a.id),
    amount: total,
    period: periodOf(d.date),
    org: d.org,
    acceptanceEvent: d.fields['采购验收批次'] || null
  });
  return cards;
}
// Months from start (inclusive) to end (exclusive), as YYYY-MM.
function monthsBetween(start, end) {
  const index = value => Number(value.slice(0, 4)) * 12 + Number(value.slice(5, 7)) - 1,
    months = [];
  for (let month = index(start); month < index(end); month++)
    months.push(String(Math.floor(month / 12)).padStart(4, '0') + '-' + String((month % 12) + 1).padStart(2, '0'));
  return months;
}
// The earliest month the cards still owe depreciation: from the later of their start and the ledger opening,
// skipping months already depreciated or closed (the same sequence depreciateAssets enforces).
export function nextDepreciationPeriod(s, assetIds) {
  const due = (s.assetCards || [])
    .filter(a => assetIds.includes(a.id) && a.status !== '已处置')
    .map(a => {
      const start = [periodOf(a.date), s.openingPeriod || '2026-09'].sort().at(-1);
      return [start, ...monthsBetween(start, '2100-01').slice(1, 241)].find(
        month =>
          !(a.depreciationPeriods || []).includes(month) &&
          !s.assetPeriods?.[month]?.closed &&
          !s.periods?.[month]?.closed
      );
    })
    .filter(Boolean)
    .sort();
  return due[0] || null;
}
// WP-FIX CST-06 (§12.4 CL03, §12.5 FA-04; Q07/Q11): the expense account of depreciation follows the using department or cost
// centre, read from its published 部门与成本中心 record (content.depreciationAccount). The account is enterprise policy: a
// department without it, or marked 待企业确认, stops the depreciation run instead of defaulting to 6602 管理费用.
export function depreciationAccountFor(s, a, period) {
  const end = new Date(Date.UTC(Number(period.slice(0, 4)), Number(period.slice(5, 7)), 0)).toISOString().slice(0, 10);
  const rows = (s.configuration || [])
    .filter(
      r =>
        r.type === 'department' &&
        r.status === '有效' &&
        (!r.org || r.org === a.org) &&
        r.content?.name === a.department &&
        (!r.effective || r.effective <= end)
    )
    .sort((x, y) => String(x.effective).localeCompare(String(y.effective)) || x.version - y.version);
  const rule = rows.at(-1),
    account = String(rule?.content?.depreciationAccount || '').trim();
  if (!String(a.department || '').trim())
    return {
      account: null,
      reason: '资产卡片没有使用部门，折旧费用去向无法确定：请通过资产变动登记使用部门后计提（不默认任何部门）'
    }; // WP-FIX AUD-1-sales-finance-cost-13
  if (!rule) return {account: null, reason: `使用部门「${a.department}」没有有效的部门与成本中心记录`};
  if (!account || account === '待企业确认')
    return {
      account: null,
      rule,
      reason: `使用部门「${a.department}」的折旧费用去向科目待企业确认（Q07/Q11），请在“部门与成本中心”发布后计提`
    };
  return {
    account,
    rule,
    costCenter: rule.content.costCenter || '',
    departmentRule: {rule: rule.id, version: rule.version}
  };
}
export function depreciationPreview(s, period, assetIds) {
  assertPeriod(s, period);
  check(!s.assetPeriods?.[period]?.closed, '资产子账本期已结账');
  return s.assetCards
    .filter(a => a.status === '在用' && periodOf(a.date) <= period && (!assetIds || assetIds.includes(a.id)))
    .map(a => {
      const taken = (a.depreciationPeriods || []).includes(period),
        remaining = Math.max(
          0,
          a.original - a.depreciation - a.impairment - cents(((a.original / 100) * a.residual) / 100)
        );
      const remainingMonths = a.months - a.depreciatedMonths;
      const target = depreciationAccountFor(s, a, period);
      return {
        id: a.id,
        name: a.name,
        department: a.department,
        account: target.account,
        accountNote: target.reason || '',
        ...(target.account ? {costCenter: target.costCenter, departmentRule: target.departmentRule} : {}),
        original: a.original,
        accumulated: a.depreciation,
        impairment: a.impairment,
        net: net(a),
        amount: taken || remainingMonths <= 0 ? 0 : Math.min(remaining, Math.round(remaining / remainingMonths)),
        period,
        status: taken ? '本期已计提' : remaining === 0 ? '已提足' : '待计提',
        version: a.version
      };
    });
}
export function depreciateAssets(s, {period, assetIds, source, maker = 'u1'}) {
  const rows = depreciationPreview(s, period, assetIds);
  check(rows.length, '没有可计提的资产卡片');
  check(
    rows.some(r => r.status === '待计提'),
    '本期已计提折旧或资产已经提足'
  );
  for (const r of rows.filter(r => r.status === '待计提' && r.amount)) check(r.account, `${r.id} ${r.accountNote}`); // WP-FIX CST-06
  for (const r of rows.filter(r => r.status === '待计提')) {
    const a = s.assetCards.find(a => a.id === r.id);
    // Only months that can still be depreciated are required: a closed asset or
    // ledger period (late capitalisation, or a card that was fully depreciated
    // then revalued) is left to the catch-up policy instead of deadlocking.
    const missing = monthsBetween([periodOf(a.date), s.openingPeriod || '2026-09'].sort().at(-1), period).filter(
      month =>
        !(a.depreciationPeriods || []).includes(month) &&
        !s.assetPeriods?.[month]?.closed &&
        !s.periods?.[month]?.closed
    );
    check(!missing.length, `${a.id} 须按期间顺序计提，先处理 ${missing.join('、')}`);
    a.depreciation += r.amount;
    a.depreciatedMonths++;
    a.depreciationPeriods.push(period);
    a.version++;
    // WP-FIX CST-06 (F8c): the depreciation event keeps the cost centre and the department record version its account came from.
    const e = {
      id: nextId(s, 'AE'),
      source: source || a.id,
      type: '折旧',
      asset: a.id,
      department: a.department,
      amount: r.amount,
      period,
      org: a.org,
      ...(r.account ? {account: r.account, costCenter: r.costCenter, departmentRule: copy(r.departmentRule)} : {})
    };
    s.assetEvents.push(e);
    if (r.amount)
      journal(s, {
        source: a.id,
        type: '资产折旧',
        period,
        org: a.org,
        maker,
        lines: [
          {account: r.account, debit: r.amount / 100, aux: a.id, department: a.department},
          {account: '1602 累计折旧', credit: r.amount / 100, aux: a.id}
        ]
      });
  }
  return rows;
}
const assetChangeKinds = ['部门变动', '拆分', '减值', '原值调整', '处置'];
// WP-FIX CST-13: the source account of an original-value adjustment. It must be a published, active account other than the
// fixed-asset accounts themselves, and an increase may not be credited to a profit-and-loss account.
function originalAdjustmentAccount(s, p, a, date) {
  const account = String(p.sourceAccount || '').trim(),
    code = account.split(' ')[0];
  check(account, '原值调整须指定来源科目（如在建工程、应付账款），不能默认记入期间费用');
  check(!['1601', '1602', '1603', '1606'].includes(code), '原值调整来源科目不能是固定资产及其累计折旧、减值或清理科目');
  const rule = (s.configuration || []).find(
    r => r.type === 'account' && r.key === code && r.status === '有效' && (!r.org || r.org === a.org)
  );
  check(rule, '原值调整来源科目不存在或已停用：' + account);
  check(!(cents(p.amount) > 0 && rule.content?.category === '损益'), '原值增加不能贷记损益类科目，请指定实际来源科目');
  const aux = String(p.sourceAux || '').trim();
  validateAccountLines(s, [{account, aux: aux || undefined}], date, a.org);
  return {account, aux};
}
// A change may not be dated before a month whose depreciation already used the
// old card values; disposal also needs every earlier open month depreciated, so
// leaving use never silently drops depreciation of months the card was in use.
// Latest executed change of this card, or the split that created a child card.
function lastChangeDate(s, a) {
  return (
    (s.assetRequests || [])
      .filter(r => r.status === '已执行' && (r.asset === a.id || r.id === a.source))
      .map(r => r.date)
      .sort()
      .at(-1) || ''
  );
}
// Card values an approval relies on. Depreciation progress alone does not make
// it stale: execution re-checks amounts against the current card.
const assetBasis = a =>
  JSON.stringify({
    status: a.status,
    original: a.original,
    impairment: a.impairment,
    department: a.department,
    months: a.months,
    residual: a.residual,
    parent: a.parent || null
  });
function assetChangeTiming(s, a, kind, date) {
  const period = periodOf(date),
    later = (a.depreciationPeriods || []).filter(month => month > period),
    latest = lastChangeDate(s, a);
  check(date >= a.date, '变动日期不能早于资产可使用日期');
  check(date >= (s.openingPeriod || '2026-09') + '-01', '变动日期不能早于账簿启用期间');
  check(!later.length, `${a.id} 已计提 ${later.join('、')} 折旧，变动日期不能早于已计提期间`);
  check(!latest || date >= latest, `${a.id} 已有 ${latest} 执行的变动或拆分，后续变动日期不能更早`);
  const depreciable =
    a.depreciatedMonths < a.months &&
    a.original - a.depreciation - a.impairment - cents(((a.original / 100) * a.residual) / 100) > 0;
  const missing = depreciable
    ? monthsBetween([periodOf(a.date), s.openingPeriod || '2026-09'].sort().at(-1), period).filter(
        month =>
          !(a.depreciationPeriods || []).includes(month) &&
          !s.assetPeriods?.[month]?.closed &&
          !s.periods?.[month]?.closed
      )
    : [];
  check(!missing.length, `${a.id} ${kind === '处置' ? '处置' : kind || '变动'}前须先计提 ${missing.join('、')} 折旧`);
}
function executeAssetChange(s, request) {
  const a = s.assetCards.find(a => a.id === request.asset);
  check(a?.status === '在用', '资产已停用或拆分');
  check(
    request.assetBasis ? request.assetBasis === assetBasis(a) : a.version === request.assetVersion,
    '资产在送审后已变化，请重新申请'
  );
  assertAssetPeriod(s, request.period);
  const p = request.payload;
  assetChangeTiming(s, a, request.kind, request.date);
  if (request.kind === '部门变动') {
    check(
      s.configuration.some(r => r.type === 'department' && r.status === '有效' && r.content.name === p.department),
      '目标部门不存在或已停用'
    );
    request.before = {department: a.department};
    a.department = p.department;
  } else if (request.kind === '拆分') {
    check(
      Array.isArray(p.parts) && p.parts.length >= 2 && p.parts.every(r => r.name && Number(r.weight) > 0),
      '请填写至少两张卡片和有效拆分比例'
    );
    const original = allocate(
        a.original,
        p.parts.map(p => p.weight)
      ),
      depreciation = allocate(
        a.depreciation,
        p.parts.map(p => p.weight)
      ),
      impairment = allocate(
        a.impairment,
        p.parts.map(p => p.weight)
      );
    const cards = p.parts.map((part, i) => ({
      ...copy(a),
      id: nextId(s, 'ASSET'),
      name: part.name,
      original: original[i],
      depreciation: depreciation[i],
      impairment: impairment[i],
      parent: a.id,
      source: request.id,
      version: 1,
      history: [request.id]
    }));
    s.assetCards.push(...cards);
    a.status = '已拆分';
    a.children = cards.map(a => a.id);
    request.children = a.children;
  } else if (request.kind === '减值') {
    const amount = cents(p.amount);
    check(amount > 0 && amount <= net(a), '减值金额超过资产净值');
    a.impairment += amount;
    // WP-FIX CST-13 (§12.5): an impairment is an asset impairment loss (6701), not an administrative expense.
    pairJournal(
      s,
      {id: request.id, org: a.org, date: request.date, maker: request.maker, fields: {期间: request.period}},
      amount,
      '资产减值',
      '6701 资产减值损失',
      '1603 固定资产减值准备',
      {aux: a.id}
    );
  } else if (request.kind === '原值调整') {
    const delta = cents(p.amount);
    check(delta !== 0 && a.original + delta >= a.depreciation + a.impairment, '原值调整后不得低于累计折旧和减值');
    // WP-FIX CST-13 (§12.5): the counter account is the named source of the adjustment (an improvement capitalised from
    // 在建工程, a supplier price change, …); an increase never credits an expense account.
    const counter = originalAdjustmentAccount(s, p, a, request.date);
    a.original += delta;
    const n = Math.abs(delta) / 100,
      assetLine = {account: '1601 固定资产', aux: a.id},
      sourceLine = {account: counter.account, aux: counter.aux || a.id};
    journal(s, {
      source: request.id,
      type: '资产原值调整',
      period: request.period,
      org: a.org,
      date: request.date,
      maker: request.maker,
      lines:
        delta > 0
          ? [
              {...assetLine, debit: n},
              {...sourceLine, credit: n}
            ]
          : [
              {...sourceLine, debit: n},
              {...assetLine, credit: n}
            ]
    });
    request.sourceAccount = counter.account;
  } else if (request.kind === '处置') {
    // F-FA-N07: disposal removes the card from use and its balances from the
    // sub-ledger into 1606; settling proceeds and gain/loss is a pending policy.
    const net = a.original - a.depreciation - a.impairment;
    request.before = {
      original: a.original,
      depreciation: a.depreciation,
      impairment: a.impairment,
      net,
      department: a.department
    };
    journal(s, {
      source: request.id,
      type: '资产处置转清理',
      period: request.period,
      org: a.org,
      date: request.date,
      maker: request.maker,
      lines: [
        ...(net ? [{account: '1606 固定资产清理', debit: net / 100, aux: a.id}] : []),
        ...(a.depreciation ? [{account: '1602 累计折旧', debit: a.depreciation / 100, aux: a.id}] : []),
        ...(a.impairment ? [{account: '1603 固定资产减值准备', debit: a.impairment / 100, aux: a.id}] : []),
        {account: '1601 固定资产', credit: a.original / 100, aux: a.id}
      ]
    });
    // Whether the disposal month itself is depreciated is policy P-FIN-06; record it.
    const monthDepreciation = (a.depreciationPeriods || []).includes(request.period)
      ? '已计提'
      : '未计提（当月口径待确认 P-FIN-06）';
    request.before.monthDepreciation = monthDepreciation;
    a.status = '已处置';
    a.disposedPeriod = request.period;
    a.disposal = {request: request.id, date: request.date, net, reason: p.reason, monthDepreciation};
  } else throw Error('资产变动类型无效');
  a.version++;
  a.history.push(request.id);
  request.status = '已执行';
  s.assetEvents.push({
    id: nextId(s, 'AE'),
    source: request.id,
    asset: a.id,
    type: request.kind,
    period: request.period,
    org: a.org,
    amount: ['原值调整', '减值'].includes(request.kind)
      ? cents(p.amount)
      : request.kind === '处置'
        ? request.before.original
        : 0,
    reason: p.reason,
    before: request.before,
    children: request.children
  });
}
export function assetAction(state, action, payload, user) {
  const s = copy(state);
  let source;
  user = requireAccess(
    s,
    user,
    ['approve', 'reject', 'approveCapital'].includes(action)
      ? 'approve'
      : ['request', 'capital', 'cancel'].includes(action)
        ? 'create'
        : 'execute',
    null,
    'ASSETS'
  );
  if (['capital', 'approveCapital', 'executeCapital'].includes(action)) {
    if (action === 'capital') {
      user = requireAccess(s, user, 'create', {org: s.organization}, 'ASSETS');
      check(user.role === '经办员', '需要资产经办权限');
      validDate(payload.date);
      assertAssetPeriod(s, periodOf(payload.date));
      check(
        payload.name?.trim() && payload.supplier?.trim() && payload.department?.trim() && payload.evidence?.trim(),
        '请填写项目、供应商、部门和到货依据'
      );
      const amount = cents(payload.amount);
      check(amount > 0, '在建采购金额须大于零');
      const id = nextId(s, 'CIP'),
        partnerDocument = {
          id,
          code: 'FA',
          org: s.organization,
          date: payload.date,
          status: '草稿',
          fields: {供应商: payload.supplier}
        };
      capturePartnerReference(s, partnerDocument);
      const r = {
        id,
        name: payload.name,
        supplier: payload.supplier,
        department: payload.department,
        evidence: payload.evidence,
        arrivalDate: payload.date,
        arrivalEvidence: payload.evidence,
        date: payload.date,
        period: periodOf(payload.date),
        amount,
        acceptedAmount: 0,
        open: 0,
        status: '待审核',
        org: s.organization,
        maker: user.id
      };
      copyPartnerReference(partnerDocument, r);
      s.capitalProjectEvents.push({
        id: nextId(s, 'CIPEVENT'),
        source: r.id,
        project: r.id,
        amount: 0,
        date: payload.date,
        period: periodOf(payload.date),
        org: r.org,
        type: '到货登记',
        evidence: payload.evidence
      });
      s.capitalProjects.push(r);
      bindCapitalBudget(s, r, payload, user);
      source = r.id; // WP-FIX PUR-20: a named project is budget-bound
    } else {
      const r = s.capitalProjects.find(r => r.id === payload.project);
      check(r, '在建项目不存在');
      source = r.id;
      user = requireAccess(s, user, action === 'approveCapital' ? 'approve' : 'execute', r, 'ASSETS');
      if (action === 'approveCapital') {
        check(user.role === '审核员' && user.id !== r.maker && r.status === '待审核', '需要独立审核员批准在建采购');
        r.status = '已批准';
        r.reviewer = user.id;
      } else {
        check(user.role === '执行员', '需要资产执行权限');
        check(['已批准', '在建'].includes(r.status), '在建采购须先批准');
        check(payload.requestId?.trim(), '登记到货验收需要唯一请求标识');
        const amount = cents(payload.amount),
          fingerprint = JSON.stringify({
            project: r.id,
            amount,
            date: payload.date,
            evidence: payload.evidence?.trim(),
            maker: user.id
          });
        const prior = (s.capitalProjectEvents || []).find(
          e => e.type === '到货验收' && e.requestId === payload.requestId
        );
        if (prior) {
          check(prior.fingerprint === fingerprint, '相同验收请求内容不同');
          return s;
        }
        notApprover(r.reviewer, user);
        validDate(payload.date);
        check(payload.date >= r.arrivalDate, '验收日期不能早于到货日期');
        check(payload.evidence?.trim(), '请填写独立的到货验收依据');
        assertAssetPeriod(s, periodOf(payload.date));
        check(amount > 0 && r.acceptedAmount + amount <= r.amount, '本次验收金额须大于零且不能超过未验收金额');
        r.status = '在建';
        r.acceptedAmount += amount;
        r.open += amount;
        r.lastAcceptanceDate = payload.date;
        const payable = {
          id: nextId(s, 'APCIP'),
          source: r.id,
          supplier: r.supplier,
          amount,
          open: amount,
          org: r.org,
          date: payload.date,
          type: '在建采购'
        };
        copyPartnerReference(r, payable);
        s.payables.push(payable);
        const acceptance = {
          id: nextId(s, 'CIPEVENT'),
          requestId: payload.requestId,
          fingerprint,
          source: r.id,
          project: r.id,
          amount,
          date: payload.date,
          period: periodOf(payload.date),
          org: r.org,
          type: '到货验收',
          evidence: payload.evidence,
          maker: user.id
        };
        s.capitalProjectEvents.push(acceptance);
        actualizeCapitalBudget(s, r, acceptance, user); // WP-FIX PUR-20
        pairJournal(
          s,
          {id: r.id, org: r.org, date: payload.date, maker: r.maker, fields: {期间: periodOf(payload.date)}},
          amount,
          '在建采购验收',
          '1604 在建工程',
          '220202 应付货款',
          {
            sourceEvent: acceptance.id,
            aux: r.supplier,
            auxiliaryId: r.partnerId,
            auxiliaryRole: '供应商',
            department: r.department
          }
        );
      }
    }
  } else if (action === 'request') {
    check(user.role === '经办员', '需要资产经办权限');
    const a = s.assetCards.find(a => a.id === payload.asset);
    check(a?.status === '在用', '请选择在用资产');
    check(!user.scope || user.scope === a.org, '不在资产数据权限范围');
    check(payload.reason?.trim(), '请填写变动依据');
    check(assetChangeKinds.includes(payload.kind), '资产变动类型无效');
    const date = validDate(payload.date || '2026-09-30');
    assertAssetPeriod(s, periodOf(date));
    assetChangeTiming(s, a, payload.kind, date);
    if (payload.kind === '原值调整') originalAdjustmentAccount(s, payload, a, date); // WP-FIX CST-13: the source account is named when requested
    const r = {
      id: nextId(s, 'ACHANGE'),
      asset: a.id,
      kind: payload.kind,
      date,
      period: periodOf(date),
      org: a.org,
      payload: copy(payload),
      assetVersion: a.version,
      assetBasis: assetBasis(a),
      status: '待审核',
      maker: user.id
    };
    s.assetRequests.push(r);
    source = r.id;
  } else if (action === 'depreciate') {
    check(user.role === '执行员', '需要资产核算执行权限');
    const ids = payload.assetIds || s.assetCards.filter(a => !user.scope || a.org === user.scope).map(a => a.id);
    check(
      ids.every(id => s.assetCards.some(a => a.id === id && (!user.scope || a.org === user.scope))),
      '不在资产数据权限范围'
    );
    depreciateAssets(s, {...payload, assetIds: ids, maker: user.id});
    source = 'ASSET-' + payload.period;
  } else if (action === 'close') {
    const context = organizationContext(s, s.organization),
      fullBookScope =
        !user.scopeExplicit &&
        !user.booksExplicit &&
        !user.warehouses?.length &&
        (!user.scope || user.scope === s.organization) &&
        (!context?.book || user.books?.includes(context.book));
    check(user.role === '执行员' && fullBookScope, '资产子账期间结账为全组织操作，需要完整组织及账簿权限');
    const pending = depreciationPreview(s, payload.period).filter(a => a.status === '待计提');
    check(!pending.length, '仍有未计提折旧的资产');
    check(
      !s.assetRequests.some(r => r.period === payload.period && !['已执行', '已驳回', '已撤回'].includes(r.status)),
      '仍有未处理资产变动'
    );
    s.assetPeriods[payload.period] = {closed: true};
    source = 'ASSET-' + payload.period;
  } else {
    const r = s.assetRequests.find(r => r.id === payload.request);
    check(r, '资产变动申请不存在');
    source = r.id;
    check(!user.scope || user.scope === r.org, '不在资产权限范围');
    if (action === 'approve' || action === 'reject') {
      check(user.role === '审核员' && user.id !== r.maker, '需要独立资产审核人');
      check(r.status === '待审核', '申请不在待审核状态');
      if (action === 'reject') check(payload.reason?.trim(), '请填写驳回原因');
      r.status = action === 'approve' ? '已批准' : '已驳回';
      r.reviewer = user.id;
      r.reviewNote = payload.reason;
    }
    // A repeated execution with the same request returns the recorded result; the change is applied once.
    else if (
      action === 'execute' &&
      payload.requestId &&
      r.status === '已执行' &&
      r.executeRequest === payload.requestId
    )
      return state;
    else if (action === 'execute') {
      check(user.role === '执行员' && r.status === '已批准', '需要已批准变动与执行权限');
      notApprover(r.reviewer, user);
      executeAssetChange(s, r);
      if (payload.requestId) r.executeRequest = payload.requestId;
    }
    // An unexecuted request (including one approved against a superseded asset
    // version) is withdrawn with its history; it never changes the card.
    else if (action === 'cancel') {
      check(user.role === '经办员' && user.id === r.maker, '仅申请人可撤回资产变动');
      check(['待审核', '已批准'].includes(r.status), '只能撤回尚未执行的资产变动');
      check(payload.reason?.trim(), '请填写撤回依据');
      r.cancelledFrom = r.status;
      r.status = '已撤回';
      r.cancelReason = payload.reason.trim();
      r.cancelledBy = user.id;
    } else throw Error('不支持的资产操作');
  }
  audit(
    s,
    source,
    user,
    {
      capital: '登记在建采购',
      approveCapital: '批准在建采购',
      executeCapital: '确认在建采购',
      request: '申请资产变动',
      approve: '批准资产变动',
      reject: '驳回资产变动',
      execute: '执行资产变动',
      cancel: '撤回资产变动',
      depreciate: '计提资产折旧',
      close: '资产子账结账'
    }[action],
    payload.reason || payload.period || source
  );
  s.revision++;
  return s;
}
