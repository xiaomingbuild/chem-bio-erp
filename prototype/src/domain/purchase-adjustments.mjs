import {
  copy,
  requireThat as check,
  quantity,
  allocate,
  nextId,
  periodOf,
  assertPeriod,
  validDate,
  journal,
  audit,
  notApprover
} from './core.mjs';
import {requireAccess} from './authorization.mjs';
import {cumulativeShare, adjustReceiptValue, purchaseReceiptRows, purchaseReceipt} from './purchasing.mjs';
import {stockSnapshot, recordStockChanges, inventoryMove, takeBatchValue, inventoryStatus} from './inventory.mjs';
import {reconcilePurchaseBudget} from './budget.mjs';
const sum = (rows, key) => rows.reduce((n, r) => n + Number(r[key] || 0), 0);
export function purchaseReturnQualityDate(s, b) {
  if (!b) return null;
  const sourceDocs = Object.values(s.docs).filter(
    d =>
      d.status === '已完成' &&
      d.date &&
      ((d.code === 'REL' && d.fields?.批次 === b.id && d.quality === '已放行') ||
        (d.code === 'MRB' &&
          d.fields?.处置方式 === '让步' &&
          (d.fields?.批次 === b.id || (s.genealogy || []).some(e => e.source === d.id && e.to === b.id))))
  );
  const dates = [...sourceDocs.map(d => d.date), ...(b.qualityReviewedAt ? [b.qualityReviewedAt] : [])].filter(date => {
    try {
      return !!validDate(date);
    } catch {
      return false;
    }
  });
  return dates.sort().at(-1) || null;
}

function credit(s, r) {
  const p = r.payload,
    i = s.invoices.find(i => i.id === p.invoice);
  check(i, '原采购发票不存在');
  check(r.date >= i.date, '红冲日期不能早于原发票');
  const line = i.lines.find(l => l.id === p.invoiceLine),
    qty = quantity(p.qty);
  check(line && qty > 0, '请选择发票行和正数量');
  const match = p.match && s.invoiceMatches.find(m => m.id === p.match);
  let result;
  if (match) {
    check(match.invoice === i.id && match.invoiceLine === line.id, '匹配记录与原发票行不一致');
    check(r.date >= match.date, '红冲日期不能早于匹配日期');
    const prior = quantity(
      sum(
        (s.purchaseCredits || []).filter(c => c.match === match.id),
        'qty'
      )
    );
    check(qty <= quantity(match.qty - prior), '红冲数量超过原匹配剩余数量');
    const net = cumulativeShare(match.net, match.qty, prior, qty),
      tax = cumulativeShare(match.tax, match.qty, prior, qty),
      provisional = cumulativeShare(match.provisional, match.qty, prior, qty),
      gross = net + tax;
    const ap = s.payables.find(a => a.invoiceId === i.id);
    check(ap && ap.amount >= gross, '应付来源余额不足');
    check(
      !(s.paymentInstructions || []).some(
        p =>
          ['待审核', '已批准', '已发送', '结果未知'].includes(p.status) &&
          p.allocations?.some(a => a.payable === ap.id || a.payable === ap.source)
      ),
      '存在在途或结果未知付款，请先查证原指令再办理红冲'
    );
    const reducedOpen = Math.min(ap.open, gross),
      paidCredit = gross - reducedOpen;
    let remaining = paidCredit;
    for (const m of (s.paymentMatches || [])
      .filter(m => m.payable === ap.id)
      .slice()
      .reverse()) {
      const active = m.amount - sum(m.reversals || [], 'amount'),
        amount = Math.min(active, remaining);
      if (!amount) continue;
      check(r.date >= m.date, '红冲日期不能早于被恢复的付款核销日期');
      m.reversals ||= [];
      m.reversals.push({source: r.id, amount, date: r.date, period: r.period, reason: p.reason});
      remaining -= amount;
      if (!remaining) break;
    }
    check(!remaining, '已付款部分缺少可追溯的核销来源');
    const adjustment = adjustReceiptValue(s, {
      receipt: match.receipt,
      receiptLine: match.receiptLine,
      delta: provisional - net,
      source: r.id,
      period: r.period,
      date: r.date
    });
    if (paidCredit)
      s.prepayments.push({
        id: nextId(s, 'PREPAY'),
        source: r.id,
        supplier: i.supplier,
        amount: paidCredit,
        open: paidCredit,
        date: r.date,
        period: r.period,
        org: i.org,
        origin: '采购红冲已付款余额',
        invoice: i.id
      });
    journal(s, {
      source: r.id,
      type: '采购发票红冲',
      date: r.date,
      period: r.period,
      org: i.org,
      maker: r.maker,
      lines: [
        ...(reducedOpen ? [{account: '220202 应付货款', debit: reducedOpen / 100, aux: i.supplier}] : []),
        ...(paidCredit ? [{account: '1123 预付账款', debit: paidCredit / 100, aux: i.supplier}] : []),
        ...(tax ? [{account: '222101 进项税额', credit: tax / 100, aux: i.supplier}] : []),
        {account: '220201 应付暂估', credit: provisional / 100, aux: i.supplier},
        ...adjustment.map(e => ({
          account: e.account,
          debit: e.amount > 0 ? e.amount / 100 : 0,
          credit: e.amount < 0 ? -e.amount / 100 : 0,
          aux: e.destination,
          department: e.department || ''
        }))
      ]
    });
    ap.amount -= gross;
    ap.open -= reducedOpen;
    const estimate = s.estimates.find(e => e.source === match.receipt);
    check(estimate, '原实收暂估记录不存在');
    estimate.open += provisional;
    if (s.docs[i.source])
      s.docs[i.source].financial = ap.open === 0 ? '已结清' : ap.open < ap.amount ? '部分付款' : '未付款';
    line.matchedAmount -= gross;
    i.matchedAmount -= gross;
    result = {
      match: match.id,
      receipt: match.receipt,
      receiptLine: match.receiptLine,
      batch: match.batch,
      net,
      tax,
      gross,
      provisional,
      paidCredit,
      reducedOpen
    };
  } else {
    const prior = line.unmatchedCredited || 0;
    check(qty <= quantity(line.qty - line.matched - prior), '未匹配红冲数量超过发票余额');
    const net = cumulativeShare(line.net, line.qty, line.matched + prior, qty),
      tax = cumulativeShare(line.tax, line.qty, line.matched + prior, qty);
    line.unmatchedCredited = quantity(prior + qty);
    result = {net, tax, gross: net + tax, provisional: 0, paidCredit: 0, reducedOpen: 0};
  }
  line.credited = quantity((line.credited || 0) + qty);
  i.status = i.lines.every(l => l.credited === l.qty) ? '已红冲' : '部分红冲';
  i.version++;
  const event = {
    id: nextId(s, 'PURCHASE-CREDIT'),
    source: r.id,
    invoice: i.id,
    invoiceLine: line.id,
    org: i.org,
    date: r.date,
    period: r.period,
    qty,
    reason: p.reason,
    ...result
  };
  s.purchaseCredits.push(event);
  return event;
}
function returnStock(s, r, {mrb} = {}) {
  const p = r.payload,
    row = purchaseReceiptRows(s).find(l => l.receipt === p.receipt && l.line === p.receiptLine),
    qty = quantity(p.qty);
  check(row && qty > 0, '请选择实际收货行和正数量');
  check(r.date >= row.date, '退货日期不能早于实收');
  check(qty <= row.remaining, '退货超过未票数量；已匹配部分请先办理原发票红冲');
  if (row.opening) check(qty <= row.returnable, '期初暂估已结转损益或尚未退库的生产材料不能办理实物退货');
  check(
    [...(s.purchaseCredits || []), ...(s.purchaseReturns || []), ...s.invoiceMatches]
      .filter(e => e.receipt === row.receipt && e.receiptLine === row.line)
      .every(e => r.date >= e.date),
    '退货日期不能早于该实收行已有的匹配或更正'
  );
  const fromLineSide = row.opening && row.destinationKind === '工单材料',
    origin = s.batches.find(b => b.id === row.batch);
  const qualityAllowed = b => {
    if (!!mrb && b?.id === mrb.fields?.批次) return true;
    if (!['已放行', '让步放行'].includes(b?.quality)) return false;
    const releasedAt = purchaseReturnQualityDate(s, b);
    check(releasedAt || row.opening, '来源批缺少可追溯的质量放行依据，须先完成质量复核');
    check(!releasedAt || r.date >= releasedAt, '退货日期不能早于来源批质量放行日期');
    return true;
  };
  const releasedReturns = (s.materialReturns || [])
    .filter(
      item =>
        item.originBatch === row.batch &&
        item.org === row.org &&
        item.date <= r.date &&
        item.review?.date <= r.date &&
        (item.status === '已放行' || (!!mrb && item.batch === mrb.fields?.批次 && item.status === '不合格待处置')) &&
        (!fromLineSide || item.materialLot === row.materialLot)
    )
    .map(item => s.batches.find(b => b.id === item.batch))
    .filter(qualityAllowed);
  const originEligible = qualityAllowed(origin);
  let candidates = fromLineSide ? releasedReturns : [...(originEligible ? [origin] : []), ...releasedReturns];
  if (!p.preferredBatch)
    check(
      candidates.filter(b => b.qty > inventoryStatus(s, b).frozen).length <= 1,
      '同一实收行有多个可退批次，请明确指定本次退货来源批次'
    );
  if (p.preferredBatch) {
    const selected = candidates.find(b => b.id === p.preferredBatch);
    check(selected, '质量处置批次与原采购实收行不一致或尚未复核');
    candidates = [selected];
  }
  check(
    candidates.length &&
      candidates.reduce((total, b) => total + quantity(b.qty - inventoryStatus(s, b).frozen), 0) >= qty,
    fromLineSide
      ? '线边退料须先完成独立质量复核，且隔离批在库量足够'
      : '原批或已复核退料批在库量不足；已移转或耗用部分须先处理原去向'
  );
  const before = stockSnapshot(s),
    returned = [],
    provisional = allocate(row.openValue, [qty, quantity(row.remaining - qty)])[0];
  let outstanding = qty,
    cost = 0;
  for (const batch of candidates) {
    if (!outstanding) break;
    const taken = Math.min(outstanding, batch.qty);
    if (!taken) continue;
    const amount = takeBatchValue(batch, taken);
    inventoryMove(
      s,
      {id: r.id, date: r.date, org: r.org, fields: {}},
      batch,
      -taken,
      '采购退货',
      mrb && p.approvedRanges ? {requestedRanges: p.approvedRanges} : {}
    );
    returned.push({
      batch: batch.id,
      qty: taken,
      cost: amount,
      account: batch.account || (batch.item === '生物多糖A' || batch.item === '生物多糖B' ? '1405 库存商品' : '1403 原材料')
    });
    outstanding = quantity(outstanding - taken);
    cost += amount;
  }
  check(outstanding === 0, '原来源库存不足以完成采购退货');
  const variance = cost - provisional;
  const estimate = s.estimates.find(e => e.source === row.receipt);
  check(estimate && estimate.open >= provisional, '退货暂估余额不足');
  estimate.open -= provisional;
  journal(s, {
    source: r.id,
    type: '采购实物退货',
    date: r.date,
    period: r.period,
    org: r.org,
    maker: r.maker,
    lines: [
      {account: '220201 应付暂估', debit: provisional / 100, aux: row.supplier},
      ...returned.map(entry => ({account: entry.account, credit: entry.cost / 100, aux: entry.batch})),
      ...(variance
        ? [
            {
              account: '6602 管理费用',
              debit: variance > 0 ? variance / 100 : 0,
              credit: variance < 0 ? -variance / 100 : 0,
              aux: row.receipt
            }
          ]
        : [])
    ]
  });
  recordStockChanges(s, before, {source: r.id, period: r.period, org: r.org});
  const event = {
    id: nextId(s, 'PURCHASE-RETURN'),
    source: r.id,
    receipt: row.receipt,
    receiptLine: row.line,
    batch: returned[0].batch,
    batches: returned,
    qty,
    cost,
    provisional,
    variance,
    date: r.date,
    period: r.period,
    org: r.org,
    reason: p.reason,
    ...(mrb ? {mrb: mrb.id} : {})
  };
  s.purchaseReturns.push(event);
  return event;
}
export function returnApprovedQualityStock(s, d, b, qty, user, approvedRanges) {
  check(d.code === 'MRB' && d.status === '已批准', '采购质量退货需要已批准的质量处置单');
  check(d.fields?.批次 === b.id && d.fields?.处置方式 === '退货', '质量处置单与退货批次或处置方式不一致');
  check(b.originReceipt && b.originLine, '批次缺少采购实收来源，请通过原来源办理退货，不得转为无来源损失');
  const source = purchaseReceipt(s, b.originReceipt);
  check(source, '原采购实收不存在');
  requireAccess(s, user, 'execute', source, 'MRB');

  return returnStock(
    s,
    {
      id: d.id,
      date: d.date,
      period: periodOf(d.date),
      org: d.org,
      maker: d.maker,
      payload: {
        receipt: b.originReceipt,
        receiptLine: b.originLine,
        preferredBatch: b.id,
        qty,
        ...(approvedRanges ? {approvedRanges} : {}),
        reason: d.fields.原因 || d.fields.风险依据
      }
    },
    {mrb: d}
  );
}
function apply(s, r, user, operation) {
  assertPeriod(s, r.period, r.kind === '退货');
  const start = s.valueEvents.length,
    stockStart = (s.stockValueChanges || []).length;
  const openBefore = new Map((s.payables || []).map(p => [p.id, p.open])),
    prepayStart = (s.prepayments || []).length;
  const result = r.kind === '红冲' ? credit(s, r) : returnStock(s, r);
  const impacts = [
    ...s.valueEvents
      .slice(start)
      .map(e => ({destination: e.destination, kind: e.kind, amount: e.amount, account: e.account})),
    ...(s.stockValueChanges || []).slice(stockStart).map(e => ({batch: e.batch, amount: e.amount, org: e.org}))
  ];
  for (const impact of impacts) requireAccess(s, user, operation, impact, 'INVMATCH');
  // How the credit lands — reducing the open payable or becoming a supplier prepayment — is part of what is approved.
  const settlement = [
    ...(s.payables || [])
      .filter(p => openBefore.has(p.id) && openBefore.get(p.id) !== p.open)
      .map(p => ({payable: p.id, open: p.open - openBefore.get(p.id)})),
    ...(s.prepayments || []).slice(prepayStart).map(p => ({prepayment: p.supplier, amount: p.amount}))
  ];
  return {...result, impacts, settlement};
}
const effects = result => JSON.stringify({impacts: result.impacts, settlement: result.settlement || []});
export function purchaseAdjustmentAction(state, action, payload, user) {
  const s = copy(state);
  const operation = ['request', 'cancel'].includes(action)
    ? 'create'
    : ['approve', 'reject'].includes(action)
      ? 'approve'
      : 'execute';
  user = requireAccess(s, user, operation, null, 'INVMATCH');
  let r = s.purchaseAdjustmentRequests.find(r => r.id === payload.id);
  if (action === 'request') {
    check(['经办员', '执行员'].includes(user.role), '需要采购往来经办权限');
    check(['红冲', '退货'].includes(payload.kind), '请选择红冲或退货');
    check(payload.requestId && payload.reason?.trim(), '申请标识与办理依据必填');
    const fingerprint = JSON.stringify(payload),
      old = s.purchaseAdjustmentRequests.find(r => r.requestId === payload.requestId);
    if (old) {
      check(old.fingerprint === fingerprint, '重复申请标识内容不同');
      return s;
    }
    const original =
      payload.kind === '红冲' ? s.invoices.find(i => i.id === payload.invoice) : purchaseReceipt(s, payload.receipt);
    check(original, '原始业务不存在');
    requireAccess(s, user, operation, original, 'INVMATCH');
    const match = s.invoiceMatches.find(m => m.id === payload.match);
    if (match) requireAccess(s, user, operation, match, 'INVMATCH');
    const date = payload.date || '2026-09-30';
    check(validDate(date), '业务日期无效');
    r = {
      id: nextId(s, 'PURCHASE-ADJUST'),
      requestId: payload.requestId,
      fingerprint,
      kind: payload.kind,
      invoice: payload.invoice,
      receipt: payload.receipt || match?.receipt,
      match: payload.match,
      org: original.org,
      date,
      period: periodOf(date),
      payload: copy(payload),
      maker: user.id,
      status: '待审核',
      policy: {
        id: 'SIM-PURCHASE-CORRECTION-V1',
        basis: '演练规则：红冲撤销原匹配影响；退货按执行时批次库存价值转出，与暂估差额计入费用。'
      }
    };
    r.preview = apply(copy(s), r, user, operation);
    r.impacts = copy(r.preview.impacts);
    r.settlement = copy(r.preview.settlement);
    s.purchaseAdjustmentRequests.push(r);
  } else {
    check(r, '采购更正申请不存在');
    requireAccess(s, user, operation, r, 'INVMATCH');
    if (action === 'approve' || action === 'reject') {
      check(user.role === '审核员' && user.id !== r.maker, '需要独立采购往来审核人');
      check(r.status === '待审核', '申请不在待审核状态');
      if (action === 'reject') check(payload.reason?.trim(), '请填写驳回依据');
      // Approval freezes the value effects reviewed; a changed source is re-applied by a new request.
      if (action === 'approve') {
        const now = apply(copy(s), r, user, operation);
        check(
          effects(now) === effects({impacts: r.impacts, settlement: r.settlement ?? now.settlement}),
          '采购更正来源余额或价值去向已变化，须驳回后重新申请'
        );
        r.approvedImpacts = copy(now.impacts);
        r.approvedSettlement = copy(now.settlement);
      }
      r.status = action === 'approve' ? '已批准' : '已驳回';
      r.reviewer = user.id;
      r.reviewNote = payload.reason;
    } else if (action === 'execute') {
      check(user.role === '执行员', '需要采购更正执行权限');
      if (r.status === '已执行') return s;
      check(r.status === '已批准', '更正申请未批准');
      notApprover(r.reviewer, user);
      r.result = apply(s, r, user, operation);
      check(
        effects(r.result) ===
          effects({
            impacts: r.approvedImpacts || r.impacts,
            settlement: r.approvedSettlement ?? r.settlement ?? r.result.settlement
          }),
        '采购更正实际影响与批准版本不一致，须撤回后重新申请'
      );
      r.impacts = copy(r.result.impacts);
      r.status = '已执行';
      r.executor = user.id;
      // WP-FIX PUR-04: a red credit reverses the invoice's budget actual (and a return re-opens the order's receipts).
      const invoiceDocument = s.docs[s.invoices.find(i => i.id === r.invoice)?.source] || purchaseReceipt(s, r.receipt);
      if (invoiceDocument?.code) reconcilePurchaseBudget(s, invoiceDocument, user);
    }
    // Generic X5: the applicant withdraws an unexecuted correction with its history kept.
    else if (action === 'cancel') {
      check(user.id === r.maker && ['待审核', '已批准'].includes(r.status), '仅申请人可撤回未执行的采购更正');
      check(payload.reason?.trim(), '请填写撤回依据');
      r.cancelledFrom = r.status;
      r.status = '已撤回';
      r.cancelReason = payload.reason.trim();
    } else throw Error('不支持的采购更正动作');
  }
  audit(
    s,
    r.id,
    user,
    {
      request: '申请采购更正',
      approve: '批准采购更正',
      reject: '驳回采购更正',
      execute: '执行采购更正',
      cancel: '撤回采购更正'
    }[action],
    payload.reason || r.payload.reason
  );
  s.revision++;
  return s;
}
