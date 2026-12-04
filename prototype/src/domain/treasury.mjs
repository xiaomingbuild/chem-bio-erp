import {requireAccess} from './authorization.mjs';
import {prepaymentRoom} from './context.mjs';
import {ruleAt} from './configuration.mjs';
import {options} from './document-model.mjs';
import {
  copy,
  requireThat as check,
  cents,
  nextId,
  periodOf,
  validDate,
  assertPeriod,
  journal,
  pairJournal,
  audit,
  notApprover,
  docApprovers
} from './core.mjs';
import {
  capturePartnerReference,
  copyPartnerReference,
  creditLimitFor,
  requirePartnerReference,
  samePartnerReference
} from './partner-identity.mjs';
import {creditExposure, shipmentTasks, shipmentTaskGuarantee} from './sales-credit.mjs';
import {paymentSeparationCheck} from './post-authorization.mjs'; // WP-FIX F8b
import {requireForeignPosting} from './finance-policy.mjs'; // WP-FIX SAL-17 (Q10/Q11)
const sum = (rows, key) => rows.reduce((n, r) => n + Number(r[key] || 0), 0);
const partyOf = (s, ar) => ar.customer || s.docs[ar.order]?.fields['客户'];
const docFor = (source, org, date, maker) => ({id: source, org, date, maker, fields: {期间: periodOf(date)}});
// Records predating explicit currency were stored in CNY minor units. This is
// a fixed legacy contract, never a lookup of today's possibly changed book.
export function incomingCurrency(record) {
  if (record?.currency) return record.currency;
  check(!record?.currencyVersion, '到账币种缺失，请补齐原到账依据');
  return 'CNY';
}
export const incomingCurrencyOptions = options['币种'];
function incomingCurrencyBasis(s, currency, date, org) {
  check(incomingCurrencyOptions.includes(currency), '请选择有效到账币种');
  const book = ruleAt(s, 'organization', 'default', date, org);
  check(book?.content.currency, '到账组织缺少有效账簿币种配置');
  // WP-FIX SAL-17: a foreign receipt follows its currency policy (configuration currencyPolicy); none posts yet, so the
  // refusal names the missing, pending or 只登记不记账 policy instead of a fixed CNY-only rule.
  if (currency !== book.content.currency) requireForeignPosting(s, {currency, date, org, purpose: '客户到账'});
  check(
    currency === 'CNY' && book.content.currency === 'CNY',
    '非本位币到账缺少批准的本位币折算依据，不能登记或自动换汇'
  );
  return {id: book.id, version: book.version, currency: book.content.currency};
}
function cashMapping(s, key, date, org) {
  const r = ruleAt(s, 'cashflow', key, date, org);
  check(r, '本次资金业务没有有效现金流映射，请在管理配置维护');
  return {
    cashFlow: r.content.project,
    cashFlowActivity: r.content.activity,
    cashFlowRule: r.id,
    cashFlowVersion: r.version
  };
}
export function fundBalance(s, fund) {
  const f = typeof fund === 'string' ? s.funds.find(f => f.id === fund) : fund;
  check(f, '到账流水不存在');
  const reserved = (s.paymentInstructions || [])
    .filter(
      i =>
        i.kind === '退款' &&
        i.fund === f.id &&
        (!['失败', '已取消', '已驳回', '成功'].includes(i.status) || i.refundStatus === '待处理')
    )
    .reduce((n, i) => n + i.amount, 0);
  // F-PKG-N06: a deposit kept as a confirmed damage deduction (retained) is no longer refundable.
  return {
    amount: f.amount,
    allocated: f.allocated,
    used: sum(
      s.allocations.filter(a => a.fund === f.id),
      'used'
    ),
    refunded: f.refunded || 0,
    reserved,
    free: f.amount - f.allocated - (f.refunded || 0) - reserved - (f.retained || 0)
  };
}
export function registerIncoming(
  s,
  {number, customer, amount, currency, org = s.organization, date = '2026-09-30', source, maker = 'u1'}
) {
  date = validDate(date);
  assertPeriod(s, periodOf(date));
  check(number?.trim() && customer, '请填写银行流水和客户');
  check(Number.isSafeInteger(amount) && amount > 0, '到账金额须大于零');
  check(incomingCurrencyOptions.includes(currency), '请选择有效到账币种');
  const partyDocument = {id: source || number, code: 'CASH', org, date, fields: {客户: customer}};
  capturePartnerReference(s, partyDocument);
  const prior = s.funds.find(f => f.id === number);
  if (prior) {
    check(
      samePartnerReference(prior, partyDocument, {leftName: prior.customer, rightName: customer}) &&
        prior.amount === amount &&
        prior.org === org &&
        prior.date === date &&
        prior.source === (source || number) &&
        incomingCurrency(prior) === currency,
      '相同流水号对应不同客户、金额、币种、日期、来源或组织'
    );
    return prior;
  }
  const currencyBasis = incomingCurrencyBasis(s, currency, date, org);
  const f = {
    id: number,
    source: source || number,
    customer,
    amount,
    currency,
    currencyVersion: 1,
    currencyBasis,
    allocated: 0,
    refunded: 0,
    org,
    date,
    version: 1,
    status: '已到账'
  };
  copyPartnerReference(partyDocument, f);
  s.funds.push(f);
  const event = {
    id: nextId(s, 'BANK'),
    number,
    source: f.source,
    kind: '客户到账',
    direction: 1,
    amount,
    currency,
    currencyVersion: 1,
    currencyBasis: copy(currencyBasis),
    customer,
    org,
    date,
    period: periodOf(date)
  };
  copyPartnerReference(partyDocument, event);
  s.cashEvents.push(event);
  const mapping = cashMapping(s, 'receipt', date, org);
  event.cashFlowMapping = copy(mapping);
  f.cashFlowMapping = copy(mapping);
  journal(s, {
    source: event.id,
    type: '客户到账',
    org,
    date,
    maker,
    period: event.period,
    lines: [
      {
        account: '1002 银行存款',
        debit: amount / 100,
        aux: customer,
        auxiliaryId: f.partnerId,
        auxiliaryRole: '客户',
        ...mapping
      },
      {account: '2203 合同负债', credit: amount / 100, aux: customer, auxiliaryId: f.partnerId, auxiliaryRole: '客户'}
    ]
  });
  return f;
}
// WP-FIX SAL-11 (v1.0 §11.2, §14.4 U09): prepayment may be allocated to one shipment task of the order (`shipment`);
// the task's guarantee uses it before the order's shared prepayment. A request above the free balance is refused with
// the available amount and the shortfall.
export function allocateIncoming(s, {fund, order, shipment, amount, source, fundVersion, orderVersion}) {
  const task = shipment ? s.docs[shipment] : null;
  if (shipment) {
    check(task?.code === 'SHIP' && !['已完成', '已取消'].includes(task.status), '请选择未出库的发货任务');
    const parent = task.fields['销售订单'] || task.source;
    check(!order || order === parent, '发货任务不属于所选销售订单');
    order = parent;
  }
  const f = s.funds.find(f => f.id === fund),
    so = s.docs[order];
  check(f && so?.code === 'SO', '请选择到账流水和销售订单');
  requirePartnerReference(s, so);
  requirePartnerReference(s, {...f, code: 'CASH', fields: {客户: f.customer}});
  check(f.purpose !== '押金', '该到账已登记为器具押金，押金不得当作货款保障（F-PKG-N03）');
  check(
    samePartnerReference(so, f, {leftName: so.fields['客户'], rightName: f.customer}) && so.org === f.org,
    '到账客户或组织与订单不一致'
  );
  const currency = incomingCurrency(f);
  check(currency === (so.fields['币种'] || 'CNY'), '到账币种与销售订单币种不一致，不能自动换汇分配');
  check(currency === 'CNY', '非本位币分配缺少受控折算依据，不能计入本位币保障');
  check(source, '缺少预收分配来源标识');
  const existing = s.allocations.find(a => a.source === source);
  if (existing) {
    check(
      existing.amount === amount &&
        existing.fund === fund &&
        existing.order === order &&
        (existing.shipment || undefined) === (shipment || undefined) &&
        incomingCurrency(existing) === currency,
      '同一分配请求内容不一致'
    );
    return existing;
  }
  check(fundVersion === undefined || fundVersion === (f.version || 1), '到账余额版本已变化，请刷新后重新分配');
  check(orderVersion === undefined || orderVersion === so.version, '销售订单版本已变化，请重新核对');
  check(amount > 0 && Number.isSafeInteger(amount), '预收可分配余额不足：分配金额须为大于零的整分');
  const free = fundBalance(s, f).free;
  check(
    free >= amount,
    `预收可分配余额不足：可用 ${Math.max(0, free) / 100}，缺口 ${(amount - Math.max(0, free)) / 100}`
  );
  const a = {
    id: nextId(s, 'FUNDALLOC'),
    source,
    fund,
    order,
    ...(shipment ? {shipment} : {}),
    amount,
    currency,
    currencyVersion: 1,
    fundVersion: f.version || 1,
    orderVersion: so.version,
    used: 0,
    org: f.org
  };
  copyPartnerReference(f, a);
  s.allocations.push(a);
  f.allocated += amount;
  f.version = (f.version || 0) + 1;
  so.pre = (so.pre || 0) + amount;
  so.credit = Math.max(0, (so.credit || 0) - amount);
  if (so.fields['结算方式'] === '严格款到') so.shortfall = Math.max(0, (so.shortfall || 0) - amount);
  for (const child of shipmentTasks(s, so).filter(child => !['已完成', '已取消'].includes(child.status)))
    child.guarantee = shipmentTaskGuarantee(s, so, child);
  return a;
}
export function releaseIncoming(s, {allocation, amount, reason, requestId}) {
  check(reason?.trim(), '请填写解除保障原因');
  const a = s.allocations.find(a => a.id === allocation);
  check(a, '预收分配不存在');
  check(amount > 0 && amount <= a.amount - a.used, '只能解除尚未核销的保障余额');
  const so = s.docs[a.order],
    customer = so.fields['客户'];
  const commitment =
    so.commitment ?? Math.round(so.lines.reduce((n, l) => n + Number(l.qty) * Number(l.price), 0) * 100);
  const secured =
    sum(
      s.allocations.filter(z => z.order === a.order),
      'amount'
    ) - amount;
  if (['已批准', '已完成'].includes(so.status)) {
    check(so.fields['结算方式'] !== '严格款到' || secured >= commitment, '严格款到订单仍需保障，不能解除');
    const other = creditExposure(s, so).total; // WP-FIX SAL-06 / SAL-18: one exposure measure per legal entity and customer
    check(other + Math.max(0, commitment - secured) <= creditLimitFor(s, so), '解除预收后客户信用不足');
  }
  a.amount -= amount;
  const f = s.funds.find(f => f.id === a.fund);
  f.allocated -= amount;
  so.pre = Math.max(0, (so.pre || 0) - amount);
  so.credit = ['已批准', '已完成'].includes(so.status) ? Math.max(0, commitment - secured) : so.credit || 0;
  s.fundReleases.push({id: nextId(s, 'RELEASE'), requestId, allocation, amount, reason});
}
export function clearIncoming(s, d, rows) {
  check(rows.length, '请选择核销明细');
  validDate(d.date);
  check(!d.fields?.['期间'] || d.fields['期间'] === periodOf(d.date), '核销期间与日期不一致');
  assertPeriod(s, d.fields?.['期间'] || periodOf(d.date));
  const prior = s.cashMatches.filter(m => m.source === d.id);
  if (prior.length) {
    check(prior[0].fingerprint === JSON.stringify(rows), '同一核销请求内容已变化');
    return prior;
  }
  // Check every row before consuming the first one, including direct domain calls.
  for (const row of rows) {
    const ar = s.receivables.find(a => a.id === row.receivable || a.source === row.receivable),
      fund = s.funds.find(f => f.id === row.fund);
    if (ar && fund) {
      const currency = incomingCurrency(fund);
      check(
        currency === (ar.currency || s.docs[ar.order]?.fields['币种'] || 'CNY'),
        '到账币种与应收币种不一致，不能自动换汇核销'
      );
      check(currency === 'CNY', '非本位币核销缺少受控折算依据');
    }
  }
  const matches = [];
  for (const r of rows) {
    const ar = s.receivables.find(a => a.id === r.receivable || a.source === r.receivable),
      f = s.funds.find(f => f.id === r.fund);
    check(ar && f, '应收或到账流水不存在');
    const type = (ar.typeEvents || []).filter(e => e.date <= d.date).at(-1)?.type || ar.initialType || ar.type;
    check(type === '无条件应收', '核销日期的合同资产尚未满足收款权条件');
    check(f.purpose !== '押金', '该到账已登记为器具押金，不能用于应收核销（F-PKG-N03）');
    check(
      d.date >= (ar.date || s.docs[ar.source]?.date || s.openingPeriod + '-01') &&
        d.date >= (f.date || s.docs[f.source]?.date || s.openingPeriod + '-01'),
      '核销日期不能早于应收或到账日期'
    );
    check(
      ar.org === d.org &&
        f.org === d.org &&
        samePartnerReference(ar, f, {leftName: partyOf(s, ar), rightName: f.customer}),
      '核销客户或组织不一致'
    );
    const currency = incomingCurrency(f),
      targetCurrency = ar.currency || s.docs[ar.order]?.fields['币种'] || 'CNY';
    check(currency === targetCurrency, '到账币种与应收币种不一致，不能自动换汇核销');
    check(currency === 'CNY', '非本位币核销缺少受控折算依据');
    const n = r.amount;
    check(Number.isSafeInteger(n) && n > 0 && n <= ar.open, '核销金额超过应收余额');
    let rest = n,
      creditReleased = 0;
    if (ar.order) {
      const available = sum(
        s.allocations.filter(a => a.order === ar.order && a.fund === f.id).map(a => ({balance: a.amount - a.used})),
        'balance'
      );
      // WP-FIX SAL-01 (v1.1 §9.3 同一金额不并计): the order's credit occupation is released once, when the money is
      // allocated to the order. Clearing an allocation made earlier releases nothing more; a clearing that allocates the
      // missing part itself records that one release, which a later reversal restores.
      if (available < n) {
        const so = s.docs[ar.order],
          before = so?.credit || 0;
        allocateIncoming(s, {fund: f.id, order: ar.order, amount: n - available, source: nextId(s, 'AUTOALLOC')});
        creditReleased = before - (so?.credit || 0);
      }
      for (const a of s.allocations.filter(a => a.order === ar.order && a.fund === f.id)) {
        const take = Math.min(rest, a.amount - a.used);
        a.used += take;
        rest -= take;
      }
    } else {
      check(ar.importJob, '无销售来源的应收必须有期初导入证据');
      check(fundBalance(s, f).free >= n, '到账可核销余额不足');
      s.allocations.push({
        id: nextId(s, 'FUNDALLOC'),
        source: d.id,
        fund: f.id,
        receivable: ar.id,
        amount: n,
        currency,
        currencyVersion: 1,
        used: n,
        org: f.org
      });
      f.allocated += n;
      f.version = (f.version || 0) + 1;
      rest = 0;
    }
    check(rest === 0, '到账可核销余额不足');
    ar.open -= n;
    ar.version = (ar.version || 0) + 1;
    const m = {
      id: nextId(s, 'CASHMATCH'),
      source: d.id,
      receivable: ar.id,
      fund: f.id,
      order: ar.order,
      customer: f.customer,
      amount: n,
      creditReleased,
      org: d.org,
      date: d.date,
      period: periodOf(d.date),
      fingerprint: JSON.stringify(rows)
    };
    copyPartnerReference(f, m);
    s.cashMatches.push(m);
    matches.push(m);
    const arDoc = s.docs[ar.source];
    if (arDoc) arDoc.clearingStatus = ar.open ? '部分核销' : '已核销';
    journal(s, {
      source: m.id,
      type: '应收核销',
      period: m.period,
      org: d.org,
      date: d.date,
      maker: d.maker,
      lines: [
        {account: '2203 合同负债', debit: n / 100, aux: f.customer, auxiliaryId: f.partnerId, auxiliaryRole: '客户'},
        {account: '1122 应收账款', credit: n / 100, aux: f.customer, auxiliaryId: f.partnerId, auxiliaryRole: '客户'}
      ]
    });
  }
  return matches;
}
// F-AR-N07 + X5: an executed receivable clearing is corrected by a linked
// reversal (request, independent review, execution), never by editing the match.
const pendingReversal = r => ['待审核', '已批准'].includes(r.status);
function clearingActive(s, match, exclude) {
  const pending = (s.clearingReversals || [])
    .filter(r => r.match === match.id && r.id !== exclude && pendingReversal(r))
    .reduce((n, r) => n + r.amount, 0);
  return match.amount - (match.reversed || 0) - pending;
}
function clearingReversal(s, action, payload, user) {
  if (action === 'requestUnclear') {
    check(['经办员', '执行员'].includes(user.role), '需要往来经办权限');
    check(payload.reason?.trim(), '请填写冲回依据');
    const m = (s.cashMatches || []).find(m => m.id === payload.match);
    check(m, '原核销记录不存在');
    requireAccess(s, user, 'create', m, 'FUNDS');
    const date = validDate(payload.date),
      period = periodOf(date),
      amount = Number(payload.amount);
    assertPeriod(s, period);
    check(date >= m.date, '冲回日期不能早于原核销日期');
    check(
      Number.isSafeInteger(amount) && amount > 0 && amount <= clearingActive(s, m),
      '冲回金额超过原核销尚未冲回或已申请冲回的余额'
    );
    const r = {
      id: nextId(s, 'UNCLEAR'),
      match: m.id,
      receivable: m.receivable,
      fund: m.fund,
      order: m.order,
      customer: m.customer,
      amount,
      date,
      period,
      org: m.org,
      reason: payload.reason.trim(),
      maker: user.id,
      status: '待审核',
      version: 1
    };
    copyPartnerReference(m, r);
    s.clearingReversals.push(r);
    return r;
  }
  const r = s.clearingReversals.find(r => r.id === payload.reversal);
  check(r, '核销冲回申请不存在');
  requireAccess(
    s,
    user,
    action === 'executeUnclear'
      ? 'execute'
      : ['approveUnclear', 'rejectUnclear'].includes(action)
        ? 'approve'
        : 'create',
    r,
    'FUNDS'
  );
  check(payload.version === undefined || payload.version === r.version, '核销冲回申请已更新，请刷新后重试');
  const m = s.cashMatches.find(m => m.id === r.match);
  if (action === 'approveUnclear' || action === 'rejectUnclear') {
    check(user.role === '审核员' && user.id !== r.maker, '需要独立往来复核人');
    check(r.status === '待审核', '申请不在待审核状态');
    if (action === 'rejectUnclear') {
      check(payload.reason?.trim(), '请填写驳回依据');
      r.status = '已驳回';
      r.reviewNote = payload.reason.trim();
    } else {
      check(r.amount <= clearingActive(s, m, r.id), '原核销余额已变化，请驳回后由申请人按当前余额重新申请');
      r.status = '已批准';
    }
    r.reviewer = user.id;
  } else if (action === 'cancelUnclear') {
    check(user.id === r.maker && pendingReversal(r), '仅申请人可撤回未执行的冲回申请');
    check(payload.reason?.trim(), '请填写撤回依据');
    r.status = '已撤回';
    r.cancelReason = payload.reason.trim();
  } else if (action === 'executeUnclear') {
    check(user.role === '执行员', '需要往来执行权限');
    if (r.status === '已执行') return r;
    check(r.status === '已批准', '冲回申请未批准');
    notApprover(r.reviewer, user);
    check(r.maker !== user.id, '申请人不能执行本人提出的冲回申请');
    assertPeriod(s, r.period);
    check(r.amount <= clearingActive(s, m, r.id), '原核销余额已变化，请由申请人撤回本申请后按当前余额重新申请');
    const ar = s.receivables.find(a => a.id === r.receivable),
      f = s.funds.find(f => f.id === r.fund);
    check(ar && f, '核销对应的应收或到账不存在');
    check(ar.open + r.amount <= ar.amount, '冲回后应收余额将超过应收原额');
    let rest = r.amount;
    if (m.order) {
      for (const a of s.allocations
        .filter(a => a.order === m.order && a.fund === m.fund)
        .slice()
        .reverse()) {
        const n = Math.min(rest, a.used);
        a.used -= n;
        rest -= n;
      }
      // Restore only the credit exposure this clearing actually released; the
      // funds stay allocated to the order as its guarantee.
      // A clearing recorded before creditReleased existed restores the reversed amount (the stricter credit view).
      // WP-FIX F4 review r1 (SAL-01, v1.1 §9.3 三部分按同一订单行互斥、同一金额不并计): the allocation stays on the order as
      // its prepayment guarantee, so the restore is capped at the order's uncovered gap (commitment − guarantee − credit).
      const released = m.creditReleased ?? m.amount,
        so = s.docs[m.order];
      const gap = so
        ? Math.max(
            0,
            (so.commitment ?? Math.round(so.lines.reduce((n, l) => n + Number(l.qty) * Number(l.price), 0) * 100)) -
              sum(
                s.allocations.filter(a => a.order === so.id),
                'amount'
              ) -
              (so.credit || 0)
          )
        : 0;
      const restore = Math.min(r.amount, released - (m.creditRestored || 0), gap);
      if (so && restore > 0) {
        so.credit = (so.credit || 0) + restore;
        m.creditRestored = (m.creditRestored || 0) + restore;
      }
    } else {
      for (const a of s.allocations
        .filter(a => a.receivable === ar.id && a.fund === m.fund)
        .slice()
        .reverse()) {
        const n = Math.min(rest, a.used);
        a.used -= n;
        a.amount -= n;
        f.allocated -= n;
        rest -= n;
      }
      f.version = (f.version || 0) + 1;
    }
    check(rest === 0, '原核销分配记录不完整，不能冲回');
    ar.open += r.amount;
    ar.version = (ar.version || 0) + 1;
    m.reversed = (m.reversed || 0) + r.amount;
    (m.reversals ||= []).push({source: r.id, amount: r.amount, date: r.date, period: r.period, reason: r.reason});
    const arDoc = s.docs[ar.source];
    if (arDoc) arDoc.clearingStatus = ar.open === ar.amount ? '未核销' : '部分核销';
    journal(s, {
      source: r.id,
      type: '应收核销冲回',
      period: r.period,
      org: r.org,
      date: r.date,
      maker: r.maker,
      lines: [
        {
          account: '1122 应收账款',
          debit: r.amount / 100,
          aux: r.customer,
          auxiliaryId: r.partnerId,
          auxiliaryRole: '客户'
        },
        {
          account: '2203 合同负债',
          credit: r.amount / 100,
          aux: r.customer,
          auxiliaryId: r.partnerId,
          auxiliaryRole: '客户'
        }
      ]
    });
    r.status = '已执行';
    r.executor = user.id;
  } else throw Error('不支持的核销冲回操作');
  r.version++;
  return r;
}
const activeInstruction = i => !['成功', '失败', '已取消', '已驳回'].includes(i.status);
// Unsent or unresolved instructions keep their payable share; other clearings
// and approvals may only use the remainder.
function reservedPayable(s, payable, exclude) {
  return (s.paymentInstructions || [])
    .filter(i => i.id !== exclude && activeInstruction(i))
    .flatMap(i => i.allocations || [])
    .filter(a => a.payable === payable)
    .reduce((n, a) => n + a.amount, 0);
}
// GAP-FIX F9b (F-PAY-N02/N05): a supplier instruction carries the supplier-role account version current at request
// and is re-checked at approval and bank result; instruction-level account and currency fields stay P-FIN-02.
const supplierAccountVersion = (s, org, partySource, party) =>
  String(
    s.published
      ?.filter(
        p =>
          p.code === 'BP' &&
          p.org === org &&
          (partySource?.partnerId ? p.partnerId === partySource.partnerId : p.fields?.['主体名称'] === party) &&
          (!p.fields?.['角色标签'] || p.fields['角色标签'] === '供应商')
      )
      .at(-1)?.fields?.['账户版本'] || ''
  ).trim();
export function createPayment(s, payload, user, {approved = false} = {}) {
  const number = String(payload.number || '').trim();
  check(number, '请填写唯一付款指令号');
  const fingerprint = JSON.stringify({...payload, simulate: undefined});
  const document = Object.values(s.docs || {}).find(
    d =>
      d.code === 'PAY' &&
      d.id !== payload.source &&
      String(d.fields?.['银行指令'] || '').trim() === number &&
      !['草稿', '已退回', '已取消', '已作废'].includes(d.status)
  );
  check(!document, `该指令号已由付款单 ${document?.id} 使用，请使用新的指令号`);
  const old = s.paymentInstructions.find(i => i.number === number);
  if (old) {
    check(!['已驳回', '已取消'].includes(old.status), '该指令号已用于已驳回或已撤销的指令，请使用新的指令号重新申请');
    check(old.fingerprint === fingerprint, '该指令号已经对应其他付款内容');
    return old;
  }
  const kind = payload.kind || '付款',
    amount = Number(payload.amount),
    org = payload.org || s.organization,
    date = validDate(payload.date || '2026-09-30');
  assertPeriod(s, periodOf(date));
  check(Number.isSafeInteger(amount) && amount > 0, '付款金额须为正数');
  check(!user.scope || user.scope === org, '不在付款组织范围');
  // F-PAY-N01 / P-FIN-01: a prepayment from the workbench names its contract or order and stays within that source's
  // unpaid amount (a payment document was checked at its own submission). Whether the workbench may prepay at all is P-FIN-01.
  if (kind === '预付' && s.docs?.[payload.source]?.code !== 'PAY') {
    check(
      payload.prepaymentSource,
      '预付须引用同一供应商的有效采购合同或订单（来源单）；无来源预付待企业确认（P-FIN-01）'
    );
    const room = prepaymentRoom(s, {source: payload.prepaymentSource, supplier: payload.party, org});
    check(amount <= room.unpaid, `预付超过来源未付余额 ${(room.unpaid / 100).toFixed(2)}`);
  }
  const rows = (payload.allocations || []).map(a => ({
    payable: s.payables.find(p => p.id === a.payable || p.source === a.payable)?.id || a.payable,
    amount: Number(a.amount)
  }));
  let partySource;
  if (kind === '退款') {
    const f = s.funds.find(f => f.id === payload.fund);
    check(f && f.org === org && f.customer === payload.party, '退款客户或组织与到账不一致');
    partySource = f;
    check(payload.reason?.trim() && payload.evidence?.trim(), '请填写退款原因和来源依据');
    check(date >= f.date, '退款日期不能早于原到账日期');
    check(fundBalance(s, f).free >= amount, '退款超过未分配的自由余额；请先处理订单保障');
  } else {
    check(kind === '付款' || kind === '预付', '付款性质无效');
    check(payload.party, '请选择供应商');
    partySource = {
      id: payload.source || number,
      code: 'PAY',
      org,
      date,
      status: '草稿',
      fields: {供应商: payload.party}
    };
    capturePartnerReference(s, partySource);
    // WP-FIX PUR-09 (F-PAY-N01「账号未核验拦截」): a supplier payment names a verified (published) account version of the
    // supplier role; without one no instruction is created.
    check(
      supplierAccountVersion(s, org, partySource, payload.party),
      `供应商 ${payload.party} 没有已核验的收款账户版本（客商档案供应商角色的账户版本），不能付款`
    );
    check(kind === '预付' || sum(rows, 'amount') === amount, '付款分配合计与指令金额不一致');
    check(sum(rows, 'amount') <= amount, '核销分配超过付款指令金额');
    const totals = {};
    for (const r of rows) {
      check(r.amount > 0 && Number.isSafeInteger(r.amount), '分配金额须大于零');
      totals[r.payable] = (totals[r.payable] || 0) + r.amount;
    }
    for (const [id, n] of Object.entries(totals)) {
      const p = s.payables.find(p => p.id === id || p.source === id);
      check(
        p && p.org === org && samePartnerReference(p, partySource, {leftName: p?.supplier, rightName: payload.party}),
        '应付供应商或组织不一致'
      );
      check(p.type !== '制造费用', '制造费用应付以演练供方生成，来源模型待确认（P-FIN-03），不能付款');
      check(!p.date || date >= p.date, '付款日期不能早于应付确认日期');
      check(
        !p.currency || p.currency === 'CNY',
        '外币应付的指令层币种、汇率与汇兑差额口径待确认（P-FIN-02），不能按人民币指令付款'
      );
      check(
        !(s.bankConflicts || []).some(
          c =>
            c.status === '待核对' &&
            (s.paymentInstructions || []).find(i => i.id === c.instruction)?.allocations?.some(a => a.payable === p.id)
        ),
        '原付款回执矛盾，请先核对原指令'
      );
      check(
        !s.paymentInstructions.some(i => i.status === '结果未知' && i.allocations.some(a => a.payable === p.id)),
        '原付款结果未知，请先查询原指令，不能另发付款'
      );
      const reserved = s.paymentInstructions
        .filter(activeInstruction)
        .flatMap(i => i.allocations)
        .filter(a => a.payable === p.id)
        .reduce((n, a) => n + a.amount, 0);
      check(n <= p.open - reserved, '付款超过应付可用余额');
      for (const r of rows) if (r.payable === id) r.payable = p.id;
    }
  }
  for (const row of rows) {
    const payable = s.payables.find(p => p.id === row.payable);
    row.cashFlowMapping = cashMapping(
      s,
      ['资产采购', '在建采购'].includes(payable?.type) ? 'capitalPayment' : 'goodsPayment',
      date,
      org
    );
    row.cashFlow = row.cashFlowMapping.cashFlow;
  }
  const i = {
    id: nextId(s, 'PAYMENT'),
    number,
    source: payload.source || number,
    kind,
    party: payload.party,
    amount,
    org,
    date,
    period: periodOf(date),
    fund: payload.fund,
    reason: payload.reason?.trim() || '',
    evidence: payload.evidence?.trim() || '',
    fundVersion: kind === '退款' ? s.funds.find(f => f.id === payload.fund)?.version : undefined,
    accountVersion:
      kind === '退款' ? undefined : supplierAccountVersion(s, org, partySource, payload.party) || undefined,
    prepaymentSource:
      kind === '预付' && s.docs?.[payload.source]?.code !== 'PAY' ? payload.prepaymentSource : undefined,
    allocations: rows,
    cashFlowMapping: cashMapping(s, kind === '退款' ? 'refund' : 'goodsPayment', date, org),
    status: approved ? '已批准' : '待审核',
    maker: user.id,
    version: 1,
    bankVersion: 0,
    fingerprint,
    history: []
  };
  copyPartnerReference(partySource, i);
  s.paymentInstructions.push(i);
  return i;
}
function refundSource(s, i, date) {
  const f = s.funds.find(f => f.id === i.fund);
  check(f, '退款到账来源尚未恢复，请承接到账事实后重新核对');
  check(
    f.org === i.org && samePartnerReference(f, i, {leftName: f.customer, rightName: i.party}),
    '退款与到账的客户或组织不一致'
  );
  check(!date || date >= f.date, '退款核对日期不能早于到账来源记账日期');
  check(f.amount - f.allocated - (f.refunded || 0) >= i.amount, '到账余额已改变，请处理旧订单保障后重新核对退款');
  return f;
}
function settleSuccessfulPayment(s, i, date = i.date, actualDate = date) {
  check(!s.cashEvents.some(e => e.source === i.id && e.direction === -1), '原付款指令已经形成银行出账');
  const period = periodOf(date);
  i.paymentDate = date;
  i.paymentPeriod = period;
  const event = {
    id: nextId(s, 'BANK'),
    number: i.number,
    source: i.id,
    kind: i.kind,
    direction: -1,
    amount: i.amount,
    party: i.party,
    org: i.org,
    date,
    actualDate,
    period
  };
  copyPartnerReference(i, event);
  s.cashEvents.push(event);
  if (i.kind === '退款') {
    let f;
    try {
      f = refundSource(s, i, date);
    } catch (error) {
      i.refundStatus = '待处理';
      delete i.refundDate;
      i.clearingStatus = '待处理';
      i.clearingError = error.message;
      s.clearingFailures.push({
        id: nextId(s, 'CLEARFAIL'),
        kind: '退款',
        instruction: i.id,
        fund: i.fund,
        amount: i.amount,
        error: error.message,
        status: '待处理',
        date,
        period,
        org: i.org
      });
    }
    if (f) {
      f.refunded = (f.refunded || 0) + i.amount;
      i.refundStatus = '已核对';
      i.refundDate = date;
      i.clearingStatus = '已核销';
    }
    // Known bank debits are durable even when the restored customer source is
    // absent or occupied. A separate suspense balance can be resolved later.
    const mapping = i.cashFlowMapping || cashMapping(s, 'refund', i.date, i.org);
    event.cashFlowMapping = copy(mapping);
    journal(s, {
      source: event.id,
      type: f ? '客户退款' : '客户退款待核对',
      period,
      org: i.org,
      date,
      maker: i.maker,
      lines: [
        {
          account: f ? '2203 合同负债' : '122101 待核对客户退款',
          debit: i.amount / 100,
          aux: i.party,
          auxiliaryId: i.partnerId,
          auxiliaryRole: '客户'
        },
        {
          account: '1002 银行存款',
          credit: i.amount / 100,
          aux: i.party,
          auxiliaryId: i.partnerId,
          auxiliaryRole: '客户',
          ...mapping
        }
      ]
    });
  } else {
    const pre = {
      id: nextId(s, 'PREPAY'),
      source: i.id,
      supplier: i.party,
      amount: i.amount,
      open: i.amount,
      org: i.org,
      date
    };
    copyPartnerReference(i, pre);
    s.prepayments.push(pre);
    const flowGroups = {};
    const add = (mapping, amount) => {
      const key = JSON.stringify(mapping);
      flowGroups[key] ||= {...mapping, amount: 0};
      flowGroups[key].amount += amount;
    };
    for (const row of i.allocations) {
      const key = ['资产采购', '在建采购'].includes(s.payables.find(p => p.id === row.payable)?.type)
        ? 'capitalPayment'
        : 'goodsPayment';
      add(row.cashFlowMapping || cashMapping(s, key, i.date, i.org), row.amount);
    }
    const unallocated = i.amount - sum(i.allocations, 'amount');
    if (unallocated) add(i.cashFlowMapping || cashMapping(s, 'goodsPayment', i.date, i.org), unallocated);
    i.cashFlowSnapshot = copy(Object.values(flowGroups));
    event.cashFlowSnapshot = copy(i.cashFlowSnapshot);
    journal(s, {
      source: event.id,
      type: '银行付款',
      period,
      org: i.org,
      date,
      maker: i.maker,
      lines: [
        {
          account: '1123 预付账款',
          debit: i.amount / 100,
          aux: i.party,
          auxiliaryId: i.partnerId,
          auxiliaryRole: '供应商'
        },
        ...Object.values(flowGroups).map(({amount, ...mapping}) => ({
          account: '1002 银行存款',
          credit: amount / 100,
          aux: i.party,
          auxiliaryId: i.partnerId,
          auxiliaryRole: '供应商',
          ...mapping
        }))
      ]
    });
    if (i.allocations.length) {
      // A confirmed external bank fact survives a subsequent clearing failure.
      const bankCommitted = copy(s);
      try {
        clearPrepayment(s, pre, i.allocations, {id: i.id + '-CLEAR', org: i.org, date, maker: i.maker});
        i.clearingStatus = '已核销';
      } catch (error) {
        Object.assign(s, bankCommitted);
        const retained = s.paymentInstructions.find(p => p.id === i.id);
        retained.clearingStatus = '待处理';
        retained.clearingError = error.message;
        s.clearingFailures.push({
          id: nextId(s, 'CLEARFAIL'),
          instruction: i.id,
          prepayment: pre.id,
          allocations: copy(i.allocations),
          error: error.message,
          status: '待处理',
          date,
          period,
          org: i.org
        });
      }
    }
  }
}
export function clearPrepayment(s, pre, allocations, d) {
  const existing = s.paymentMatches.filter(m => m.source === d.id);
  if (existing.length) {
    check(existing[0].fingerprint === JSON.stringify(allocations), '相同核销来源内容不同');
    return existing;
  }
  const result = [];
  for (const r of allocations) {
    const p = s.payables.find(p => p.id === r.payable),
      amount = r.amount;
    check(
      p && samePartnerReference(p, pre, {leftName: p?.supplier, rightName: pre.supplier}) && p.org === pre.org,
      '预付与应付客商或组织不一致'
    );
    check(p.type !== '制造费用', '制造费用应付以演练供方生成，来源模型待确认（P-FIN-03），不能核销');
    check(amount > 0 && amount <= pre.open && amount <= p.open, '预付核销超过可用余额');
    p.open -= amount;
    pre.open -= amount;
    const payableDoc = s.docs[p.source];
    if (payableDoc) payableDoc.financial = p.open ? '部分付款' : '已付款';
    const m = {
      id: nextId(s, 'PAYMATCH'),
      source: d.id,
      payment: pre.source,
      prepayment: pre.id,
      payable: p.id,
      amount,
      org: d.org,
      date: d.date,
      fingerprint: JSON.stringify(allocations)
    };
    copyPartnerReference(pre, m);
    s.paymentMatches.push(m);
    result.push(m);
    pairJournal(s, {...d, id: m.id}, amount, '应付核销', '220202 应付货款', '1123 预付账款', {
      aux: p.supplier,
      auxiliaryId: pre.partnerId || p.partnerId,
      auxiliaryRole: '供应商'
    });
  }
  return result;
}
export function paymentResult(
  s,
  i,
  {eventId, result, sequence = 1, evidence = '模拟银行查证回执', date = i.date, period = periodOf(date)},
  {externalFact = false} = {}
) {
  validDate(date);
  check(date >= i.date, '银行实际日期不能早于付款指令日期');
  check(['成功', '失败', '结果未知'].includes(result), '请选择模拟银行结果');
  check(eventId && Number.isInteger(sequence) && sequence > 0, '缺少有效回执标识和版本');
  if (i.status === '已批准' && i.bankVersion === 0) {
    // WP-FIX AUD-1-purchase-warehouse-5 (§6.1 PAY-01, §6.3 PY02): the verified account is re-checked before the original
    // instruction is sent; a supplier account version changed after approval stops the payment.
    // A recovered external fact (the bank already processed the instruction) is recorded, not re-sent: no re-check.
    check(
      externalFact || !i.accountVersion || i.accountVersion === supplierAccountVersion(s, i.org, i, i.party),
      '收款账户版本已变化，请驳回后按客商当前核验账户重新申请（F-PAY-N05）'
    );
    const own = new Set((i.allocations || []).map(a => a.payable));
    check(
      !(s.bankConflicts || []).some(
        c =>
          c.status === '待核对' &&
          c.instruction !== i.id &&
          (s.paymentInstructions || [])
            .find(old => old.id === c.instruction)
            ?.allocations?.some(a => own.has(a.payable))
      ),
      '原付款回执矛盾，请先核对原指令，不能发送替代付款'
    );
  }
  check(period === periodOf(date), '银行实际日期与记账期间不一致');
  const fingerprint = JSON.stringify({instruction: i.id, result, sequence, evidence, date, period});
  const old = s.bankCallbacks.find(e => e.id === eventId);
  if (old) {
    check(old.fingerprint === fingerprint, '同一银行回执对应不同内容');
    return i;
  }
  check(['已批准', '结果未知', '已发送', '成功', '失败'].includes(i.status), '付款指令尚未批准');
  const terminal = ['成功', '失败'].includes(i.status),
    contradictory = terminal && result !== i.status && sequence > i.bankVersion;
  const ignored = sequence <= i.bankVersion || terminal;
  const callback = {
    id: eventId,
    instruction: i.id,
    result,
    sequence,
    evidence,
    date,
    period,
    fingerprint,
    ignored,
    contradictory
  };
  s.bankCallbacks.push(callback);
  if (contradictory) {
    let conflict = s.bankConflicts.find(
      c => c.instruction === i.id && c.original === i.status && c.result === result && c.status === '待核对'
    );
    if (!conflict) {
      conflict = {
        id: nextId(s, 'BANKCONFLICT'),
        instruction: i.id,
        number: i.number,
        original: i.status,
        result,
        callback: eventId,
        callbacks: [eventId],
        amount: i.amount,
        party: i.party,
        org: i.org,
        date,
        period,
        firstPeriod: period,
        latestSequence: sequence,
        status: '待核对'
      };
      s.bankConflicts.push(conflict);
    } else {
      conflict.callbacks.push(eventId);
      conflict.firstPeriod ||= conflict.period;
      if (sequence > conflict.latestSequence) {
        conflict.callback = eventId;
        conflict.date = date;
        conflict.period = period;
        conflict.latestSequence = sequence;
      }
    }
    callback.conflict = conflict.id;
  }
  if (ignored) return i;
  assertPeriod(s, period);
  i.bankVersion = sequence;
  i.status = result;
  i.actualResultDate = date;
  i.version++;
  i.history.push({result, eventId, sequence, evidence, date, period});
  if (result === '成功') settleSuccessfulPayment(s, i, date);
  const d = s.docs[i.source];
  if (d?.code === 'PAY') {
    d.financial = i.status;
    d.execution = i.status === '成功' ? '已执行' : i.status;
    d.status = i.status === '成功' ? '已完成' : i.status === '失败' ? '执行失败' : '待查证';
    d.version++;
  }
  return i;
}
export function treasuryAction(state, action, payload, user) {
  const s = copy(state);
  check(user?.id, '请选择办理人');
  user = requireAccess(
    s,
    user,
    ['approve', 'reject', 'resolveBankConflict', 'approveUnclear', 'rejectUnclear'].includes(action)
      ? 'approve'
      : ['createPayment', 'requestUnclear', 'cancelUnclear'].includes(action)
        ? 'create'
        : 'execute',
    null,
    'FUNDS'
  );
  if (action === 'release') check(payload.requestId?.trim(), '解除保障需要唯一操作标识');
  check(
    action === 'release' ||
      !(s.recoveryQueue || []).some(r => r.status !== '已承接' && (!user.scope || r.org === user.scope)),
    '存在恢复后待承接的资金事实，请先到运行与数据管理复核'
  );
  const bankConflict = (s.bankConflicts || []).find(c => c.id === payload.conflict);
  const related = [
    payload.org || s.organization,
    s.funds.find(f => f.id === payload.fund)?.org,
    s.docs[payload.order]?.org,
    bankConflict?.org,
    s.allocations.find(a => a.id === payload.allocation)?.org,
    s.prepayments.find(p => p.id === payload.prepayment)?.org,
    ...(payload.rows || []).flatMap(r => [
      s.funds.find(f => f.id === r.fund)?.org,
      s.receivables.find(a => a.id === r.receivable || a.source === r.receivable)?.org
    ])
  ].filter(Boolean);
  check(!user.scope || related.every(org => org === user.scope), '不在资金业务组织权限范围');
  const actionPermission = ['approve', 'reject', 'resolveBankConflict', 'approveUnclear', 'rejectUnclear'].includes(
    action
  )
    ? 'approve'
    : ['createPayment', 'requestUnclear', 'cancelUnclear'].includes(action)
      ? 'create'
      : 'execute';
  const allocation = s.allocations.find(a => a.id === payload.allocation);
  const records = [
    s.paymentInstructions?.find(i => i.id === payload.instruction),
    bankConflict,
    bankConflict && s.paymentInstructions?.find(i => i.id === bankConflict.instruction),
    s.prepayments.find(p => p.id === payload.prepayment),
    s.docs[payload.order],
    allocation,
    allocation && s.docs[allocation.order],
    ...(payload.allocations || payload.rows || []).flatMap(r => [
      s.payables.find(p => p.id === r.payable || p.source === r.payable),
      s.receivables.find(a => a.id === r.receivable || a.source === r.receivable)
    ]),
    s.funds.find(f => f.id === payload.fund)
  ];
  for (const record of records.filter(Boolean)) requireAccess(s, user, actionPermission, record, 'FUNDS');
  const fingerprint = JSON.stringify({action, payload});
  if (payload.requestId && s.treasuryRequests[payload.requestId]) {
    check(s.treasuryRequests[payload.requestId] === fingerprint, '重复请求内容不同');
    return s;
  }
  let source = payload.source;
  if (action === 'incoming') {
    check(['经办员', '执行员'].includes(user.role), '需要到账登记权限');
    const f = registerIncoming(s, {...payload, maker: user.id});
    source = f.source;
  } else if (['allocate', 'release', 'clear', 'preclear', 'createPayment'].includes(action)) {
    check(['经办员', '执行员'].includes(user.role), '需要资金办理权限');
    if (action === 'allocate') allocateIncoming(s, payload);
    if (action === 'release') releaseIncoming(s, payload);
    if (action === 'clear') {
      check(payload.requestId, '缺少核销操作标识');
      clearIncoming(
        s,
        docFor(payload.requestId, payload.org || s.organization, payload.date || '2026-09-30', user.id),
        payload.rows
      );
    }
    if (action === 'preclear') {
      const p = s.prepayments.find(p => p.id === payload.prepayment);
      check(p, '预付不存在');
      check(payload.requestId, '缺少核销操作标识');
      const totals = {};
      for (const r of payload.rows || []) {
        const payable = s.payables.find(x => x.id === r.payable);
        if (payable) totals[payable.id] = (totals[payable.id] || 0) + Number(r.amount);
      }
      for (const [id, n] of Object.entries(totals)) {
        const payable = s.payables.find(x => x.id === id);
        check(
          n <= payable.open - reservedPayable(s, id),
          '应付余额已被在途或结果未知付款指令占用，请先查证、撤销或驳回原指令再核销预付'
        );
      }
      clearPrepayment(s, p, payload.rows, docFor(payload.requestId, p.org, payload.date || '2026-09-30', user.id));
      for (const f of (s.clearingFailures || []).filter(f => f.prepayment === p.id && f.status === '待处理')) {
        f.status = '已处理';
        f.resolution = payload.requestId;
        const i = s.paymentInstructions.find(i => i.id === f.instruction);
        if (i) {
          i.clearingStatus = p.open ? '部分核销' : '已核销';
          i.clearingError = null;
        }
      }
    }
    if (action === 'createPayment') {
      const i = createPayment(s, payload, user);
      source = i.id;
    }
  } else if (
    ['requestUnclear', 'approveUnclear', 'rejectUnclear', 'cancelUnclear', 'executeUnclear'].includes(action)
  ) {
    if (
      action === 'executeUnclear' &&
      (s.clearingReversals || []).find(r => r.id === payload.reversal)?.status === '已执行'
    )
      return state;
    source = clearingReversal(s, action, payload, user).id;
  } else {
    const i = s.paymentInstructions?.find(i => i.id === payload.instruction);
    check(i, '付款指令不存在');
    check(!user.scope || user.scope === i.org, '不在付款组织范围');
    check(payload.version === undefined || payload.version === i.version, '付款指令已更新，请刷新后重试');
    source = i.id;
    if (action === 'resolveBankConflict') {
      check(user.role === '审核员' && user.id !== i.maker, '需要独立财务复核人');
      check(
        bankConflict && bankConflict.instruction === i.id && bankConflict.status === '待核对',
        '矛盾回执不在待核对状态'
      );
      check(payload.evidence?.trim(), '请填写银行原始凭据及核对结论');
      check(['维持原结果', '确认银行成功'].includes(payload.decision), '请选择回执核对结论');
      if (payload.decision === '确认银行成功') {
        check(
          bankConflict.original === '失败' && bankConflict.result === '成功' && i.status === '失败',
          '当前回执不能直接确认为银行成功'
        );
        const bookDate = validDate(payload.bookDate || bankConflict.date);
        check(bookDate >= bankConflict.date, '承接日期不能早于银行实际日期');
        assertPeriod(s, periodOf(bookDate));
        settleSuccessfulPayment(s, i, bookDate, bankConflict.date);
        const confirmed = s.paymentInstructions.find(row => row.id === i.id);
        confirmed.status = '成功';
        confirmed.actualResultDate = bankConflict.date;
        confirmed.bankVersion = Math.max(confirmed.bankVersion, bankConflict.latestSequence);
        confirmed.version++;
        confirmed.history.push({
          result: '成功',
          eventId: bankConflict.callback,
          sequence: bankConflict.latestSequence,
          evidence: payload.evidence,
          date: bankConflict.date,
          period: bankConflict.period,
          resolution: bankConflict.id
        });
        const d = s.docs[confirmed.source];
        if (d?.code === 'PAY') {
          d.financial = '成功';
          d.execution = '已执行';
          d.status = '已完成';
          d.version++;
        }
      }
      const resolved = s.bankConflicts.find(c => c.id === bankConflict.id);
      resolved.status = '已核对';
      resolved.decision = payload.decision;
      resolved.evidence = payload.evidence;
      resolved.reviewer = user.id;
      resolved.reviewDate = validDate(payload.bookDate || bankConflict.date);
    } else if (action === 'resolveRefund') {
      check(user.role === '执行员', '需要资金执行员核对退款');
      check(i.kind === '退款' && i.status === '成功', '只能核对已成功退款');
      check(payload.reason?.trim(), '请填写退款核对依据');
      if (i.refundStatus === '已核对') return s;
      check(i.refundStatus === '待处理', '本退款没有待核对异常');
      const date = validDate(payload.date),
        period = periodOf(date);
      assertPeriod(s, period);
      check(date >= i.paymentDate, '核对日期不能早于银行记账日期');
      const f = refundSource(s, i, date);
      f.refunded = (f.refunded || 0) + i.amount;
      i.refundStatus = '已核对';
      i.refundDate = date;
      i.clearingStatus = '已核销';
      i.clearingError = null;
      i.version++;
      journal(s, {
        source: i.id + '-REFUND-CLEAR',
        type: '退款来源核对',
        period,
        org: i.org,
        date,
        maker: user.id,
        lines: [
          {account: '2203 合同负债', debit: i.amount / 100, aux: i.party},
          {account: '122101 待核对客户退款', credit: i.amount / 100, aux: i.party}
        ]
      });
      for (const f of (s.clearingFailures || []).filter(
        f => f.instruction === i.id && f.kind === '退款' && f.status === '待处理'
      )) {
        f.status = '已处理';
        f.resolution = payload.reason;
        f.resolvedDate = date;
      }
    } else if (action === 'approve') {
      check(user.role === '审核员' && user.id !== i.maker, '需要独立付款审核人');
      check(i.status === '待审核', '指令不在待审核状态');
      check(
        !i.accountVersion || i.accountVersion === supplierAccountVersion(s, i.org, i, i.party),
        '收款账户版本已变化，请驳回后按客商当前核验账户重新申请（F-PAY-N05）'
      );
      if (i.kind === '退款') {
        check(i.reason && i.evidence, '退款指令缺少来源依据');
        refundSource(s, i, i.date);
      }
      const totals = {};
      for (const a of i.allocations || []) totals[a.payable] = (totals[a.payable] || 0) + a.amount;
      for (const [id, n] of Object.entries(totals)) {
        const p = s.payables.find(p => p.id === id);
        check(
          p && p.org === i.org && samePartnerReference(p, i, {leftName: p?.supplier, rightName: i.party}),
          '付款来源应付已不存在或客商、组织已变化，请驳回后重新申请'
        );
        check(
          !s.paymentInstructions.some(
            other => other.id !== i.id && other.status === '结果未知' && other.allocations?.some(a => a.payable === id)
          ),
          '同一应付存在结果未知的原付款指令，请先查询原指令'
        );
        check(
          n <= p.open - reservedPayable(s, id, i.id),
          '应付可用余额已低于本指令金额（可能已被预付核销、红冲或其他付款占用），请驳回后按当前余额重新申请'
        );
      }
      i.status = '已批准';
      i.reviewer = user.id;
      i.version++;
    } else if (action === 'reject') {
      check(user.role === '审核员' && user.id !== i.maker, '需要独立付款审核人');
      check(i.status === '待审核', '指令不在待审核状态');
      check(payload.reason?.trim(), '请填写驳回依据');
      i.status = '已驳回';
      i.reviewer = user.id;
      i.rejectReason = payload.reason.trim();
      i.version++;
      i.history.push({result: '已驳回', reason: i.rejectReason, reviewer: user.id});
    } else if (action === 'cancel') {
      check(
        user.id === i.maker &&
          ['待审核', '已批准'].includes(i.status) &&
          i.bankVersion === 0 &&
          !s.cashEvents.some(e => e.source === i.id && e.direction === -1),
        '只能取消本人尚未发送的指令'
      );
      check(payload.reason?.trim(), '请填写取消原因');
      i.status = '已取消';
      i.version++;
    } else if (action === 'result') {
      check(user.role === '执行员', '需要出纳执行权限');
      notApprover([i.reviewer, ...docApprovers(s.docs?.[i.source])], user);
      check(i.maker !== user.id, '申请人不能执行本人提出的付款指令');
      const repeated = (s.bankCallbacks || []).some(e => e.id === payload.eventId);
      if (!repeated) {
        i.dutySeparation = paymentSeparationCheck(s, {
          account: user.id,
          payables: (i.allocations || []).map(a => a.payable),
          documents: [i.source, i.prepaymentSource].filter(Boolean),
          on: payload.date || i.date,
          org: i.org
        });
        i.executedBy = user.id;
      }
      /* WP-FIX PUR-19 (Q13) */ paymentResult(s, i, payload);
      if (repeated) return s;
    } else throw Error('不支持的资金操作');
  }
  if (payload.requestId) s.treasuryRequests[payload.requestId] = fingerprint;
  audit(
    s,
    source,
    user,
    {
      incoming: '确认到账',
      allocate: '分配预收',
      release: '解除保障',
      clear: '应收核销',
      preclear: '预付核销',
      createPayment: '创建付款指令',
      approve: '批准付款',
      reject: '驳回付款指令',
      requestUnclear: '申请应收核销冲回',
      approveUnclear: '批准应收核销冲回',
      rejectUnclear: '驳回应收核销冲回',
      cancelUnclear: '撤回应收核销冲回',
      executeUnclear: '执行应收核销冲回',
      result: '查询模拟银行结果',
      resolveBankConflict: '核对矛盾银行回执',
      resolveRefund: '核对已成功退款来源',
      cancel: '取消付款'
    }[action],
    payload.evidence || payload.reason || payload.number || payload.instruction || '资金处理完成'
  );
  s.revision++;
  return s;
}
