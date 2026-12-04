// F-TRACE 召回控制：范围批准（N04）、逐客户通知与回执（N05）、价值交接（N07），以及改判签发时的报告版本核对（N01）。
// Recall grading and approval routing, notice deadlines and regulator reports, and the order of allowance, red-flush or
// loss documents are enterprise policy: the level is recorded, never routed; no deadline is set; value documents are
// only referenced, never created, required by kind or ordered. Whether line-side returns caught by a recall stay
// isolated undecided is P-XD-07: nothing here changes a material-return review or its disposition.
import {copy, requireThat as check, quantity, validDate, cents} from './core.mjs';
import {executionBaseQuantities} from './weighing-control.mjs';
import {requireRecallValuation} from './recall-valuation.mjs';

const text = value => String(value ?? '').trim();
const sum = (rows, key) => quantity((rows || []).reduce((n, row) => n + Number(row[key] || 0), 0));
export const recallControlCommands = new Set([
  'approveRecallScope',
  'rejectRecallScope',
  'notifyRecallCustomer',
  'registerRecallReceipt',
  'reviewRecallValue'
]);
export const recallCategories = [
  ['inventory', '在库'],
  ['lineSide', '线边'],
  ['wip', '在制'],
  ['transit', '在途'],
  ['outside', '在外'],
  ['sold', '已售']
];
export const recallCategoryQty = (rc, key) =>
  ({
    inventory: rc.controlled,
    lineSide: rc.lineSideQty,
    wip: rc.wipQty,
    transit: rc.transitQty,
    outside: rc.outsideQty,
    sold: rc.shipped
  })[key] || 0;
const categoryQty = recallCategoryQty;

// WP-FIX QA-08 (§8.4 TR03, TR08): the recall scope covers material issued to work orders but not yet used (线边) and
// production reports in scope whose input is not yet completed (在制), besides stock, transit, outside and sold goods.
const unusedLot = lot => quantity(lot.qty - (lot.returned || 0) - (lot.used || 0));
function finishedFromReport(s, report) {
  return quantity(
    Object.values(s.docs)
      .filter(d => d.code === 'FIN' && d.status === '已完成')
      .reduce((n, d) => {
        const rows = d.finishSourceAllocations;
        if (Array.isArray(rows))
          return (
            n +
            sum(
              rows.filter(row => row.source === report),
              'sourceQty'
            )
          );
        return n + (d.fields?.['来源批'] === report ? Number(d.fields['来源数量'] || 0) : 0);
      }, 0)
  );
}
// WP-FIX AUD-1-quality-production-1 (QA-12): the report input in kg (a report may be stated in g or t), as completions record it.
const reportRemaining = (s, report) =>
  quantity(executionBaseQuantities(s, s.docs[report]).qty - finishedFromReport(s, report));
// WP-FIX AUD-1-quality-production-2 (§8.4 TR02–TR08, §14.4 U20; QA-15): a rejudged report version replaces the version of
// every lot that carries the same inspection report — a lot split from the batch by a partial release, a concession or a
// rework keeps that report — so no split lot keeps the conclusion of the superseded version (its history records it).
export function rejudgeSplitLots(s, root, source, nextVersion, d) {
  const lots = (s.batches || []).filter(
    b =>
      b !== root &&
      text(source?.inspection) &&
      b.inspection === source.inspection &&
      Number(b.reportVersion) === Number(source.reportVersion)
  );
  for (const b of lots) {
    (b.reportHistory ||= []).push({
      batch: b.id,
      inspection: b.inspection,
      externalId: b.inspectionExternalId,
      reportVersion: Number(b.reportVersion),
      status: '已被替代',
      replacedBy: nextVersion,
      replacement: d.id,
      rejudgedBatch: root.id
    });
    Object.assign(b, {
      reportVersion: nextVersion,
      inspection: root.inspection,
      inspectionExternalId: root.inspectionExternalId,
      quality: '不合格'
    });
  }
  return lots.map(b => b.id);
}
export function recallProductionScope(s, seen) {
  const lineSide = Object.entries(s.workOrders || {}).flatMap(([order, w]) =>
    (w.materialLots || [])
      .filter(lot => seen.has(lot.batch) && unusedLot(lot) > 0)
      .map(lot => ({
        order,
        lot: lot.id,
        batch: lot.batch,
        item: lot.item,
        qty: unusedLot(lot),
        status: '线边余料已锁定，不能投料'
      }))
  );
  const wip = [...seen]
    .map(id => s.docs[id])
    .filter(d => d?.code === 'EXEC' && d.status === '已完成')
    .map(d => ({
      report: d.id,
      order: d.fields['工单'],
      item: d.fields['产品'],
      qty: reportRemaining(s, d.id),
      status: '在制，完工产出随召回冻结'
    }))
    .filter(row => row.qty > 0);
  return {lineSide, wip, lineSideQty: sum(lineSide, 'qty'), wipQty: sum(wip, 'qty')};
}
// TR08: 受影响总量＝已控制的在库、线边、在制＋在外＋已追回＋未追回＋其他有证据去向. Movements after the recall started are
// split into internal transformations (a split, a completion of an in-scope report — they move quantity between scope
// rows), documented outflows (scrap, return, the samples and losses of an in-scope completion: 其他有证据去向) and
// quantity that joined the scope later (a count gain). Stock of the scope that is no longer under a recall hold is
// uncontrolled and fails the balance.
export function recallQuantityBalance(s, rc) {
  const recoveries = new Set((rc.recoveries || []).map(row => row.batch)),
    outsideBatches = new Set((rc.outside || []).map(row => row.batch)),
    stock = (rc.batches || []).filter(id => !recoveries.has(id) && !outsideBatches.has(id)),
    stockSet = new Set(stock);
  const recallHeld = b => {
    const holds = (s.holds || []).filter(h => h.batch === b.id && h.active && /召回/.test(h.kind || ''));
    const ranges = holds.flatMap(h => h.ranges || []).sort((x, y) => x.start - y.start);
    let n = 0,
      end = -Infinity;
    for (const r of ranges) {
      const start = Math.max(r.start, end);
      if (r.end > start) n += r.end - start;
      end = Math.max(end, r.end);
    }
    return quantity(n);
  };
  let held = 0,
    uncontrolled = 0;
  for (const id of stock) {
    const b = (s.batches || []).find(row => row.id === id);
    if (!b || !(b.qty > 0)) continue;
    const h = b.transit ? quantity(b.qty) : Math.min(quantity(b.qty), recallHeld(b));
    held = quantity(held + h);
    uncontrolled = quantity(uncontrolled + b.qty - h);
  }
  const lineSide = sum(
    (rc.lineSide || []).map(row => {
      const lot = (s.workOrders?.[row.order]?.materialLots || []).find(l => l.id === row.lot);
      return {qty: lot ? unusedLot(lot) : 0};
    }),
    'qty'
  );
  const wip = sum(
    (rc.wip || []).map(row => ({qty: Math.max(0, reportRemaining(s, row.report))})),
    'qty'
  );
  const after = (s.moves || []).slice(rc.moveIndex ?? (s.moves || []).length);
  const internal = m =>
    (s.genealogy || []).some(
      e =>
        e.source === m.document &&
        (m.qty < 0
          ? e.from === m.batch && stockSet.has(e.to)
          : e.to === m.batch && (stockSet.has(e.from) || (rc.wip || []).some(row => row.report === e.from)))
    );
  const lineReturn = m =>
    m.qty > 0 && (rc.lineSide || []).some(row => row.batch === m.batch) && /退料/.test(m.type || '');
  let dispositioned = 0,
    joined = 0;
  for (const m of after.filter(m => stockSet.has(m.batch))) {
    if (internal(m) || lineReturn(m)) continue;
    if (m.qty < 0) dispositioned = quantity(dispositioned - m.qty);
    else joined = quantity(joined + m.qty);
  }
  const wipReports = new Set((rc.wip || []).map(row => row.report));
  for (const d of Object.values(s.docs).filter(
    d => d.code === 'FIN' && d.status === '已完成' && (rc.finishedBefore || []).indexOf(d.id) < 0
  ))
    for (const row of (d.finishSourceAllocations || []).filter(row => wipReports.has(row.source)))
      dispositioned = quantity(dispositioned + Number(row.sampleQty || 0) + Number(row.lossQty || 0));
  const affected = quantity(
    (rc.affected ??
      Number(rc.controlled || 0) + Number(rc.transitQty || 0) + Number(rc.outsideQty || 0) + Number(rc.shipped || 0)) +
      joined
  );
  const recovered = quantity(rc.recovered || 0),
    unrecovered = quantity((rc.shipped || 0) - recovered),
    outside = quantity(rc.outsideQty || 0);
  const accounted = quantity(held + lineSide + wip + outside + recovered + unrecovered + dispositioned + uncontrolled);
  return {
    affected,
    joined,
    held,
    uncontrolled,
    lineSide,
    wip,
    outside,
    recovered,
    unrecovered,
    dispositioned,
    accounted,
    balanced: uncontrolled === 0 && accounted === affected
  };
}
export function requireRecallQuantityBalance(s, rc) {
  if (rc.affected === undefined) return null; // recalls created before QA-08 keep their recorded closure facts
  const b = recallQuantityBalance(s, rc);
  check(!b.uncontrolled, `召回范围内仍有 ${b.uncontrolled} kg 库存不在召回冻结控制下，不能关闭`);
  check(
    b.balanced,
    `召回数量不守恒：受影响 ${b.affected} kg ≠ 在库受控 ${b.held} + 线边 ${b.lineSide} + 在制 ${b.wip} + 在外 ${b.outside} + 已追回 ${b.recovered} + 未追回 ${b.unrecovered} + 其他有证据去向 ${b.dispositioned} kg`
  );
  return b;
}

// F-TRACE-N01: the re-grade cites the batch's current valid report and signs a strictly higher integer version;
// a hand-over from a re-test (F-SAMPLE-N06) cites the re-test report itself and signs no second version.
export function validateTraceVersion(s, d) {
  const root = (s.batches || []).find(b => b.id === d.fields?.['批次']);
  check(root, '批次不存在：' + (d.fields?.['批次'] || ''));
  const current = Number(root.reportVersion),
    next = Number(d.fields['新报告版本']);
  if (d.retestSource) {
    check(
      root.inspection === d.retestSource && next === current,
      '复检改判承接须引用批次当前的复检报告 ' +
        d.retestSource +
        ' V' +
        current +
        '，不另签发新版本；批次报告已变化时请重新评估'
    );
    return root;
  }
  check(
    Number.isInteger(current) && current > 0 && text(root.inspectionExternalId),
    '批次缺少当前有效检验报告版本或来源，不能直接改判'
  );
  check(Number.isInteger(next) && next > current, '新报告版本须为大于当前有效版本的正整数');
  return root;
}

// F-TRACE-N04: the scope the quality lead approves — every in-stock, in-transit, outside and sold row with its
// quantity and customer; recovery rows are execution, not scope. A lot or quantity joining later changes it.
export function recallScopeFingerprint(rc) {
  const rows = (list, keys) =>
    (list || [])
      .map(row => keys.map(key => row[key] ?? ''))
      .sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b)));
  return JSON.stringify({
    inventory: rows(rc.inventory, ['batch', 'qty']),
    transit: rows(rc.transit, ['batch', 'qty']),
    outside: rows(rc.outside, ['batch', 'partnerId', 'customer', 'qty']),
    sold: rows(rc.sold, ['document', 'batch', 'partnerId', 'customer', 'qty']),
    ...(rc.lineSide ? {lineSide: rows(rc.lineSide, ['order', 'lot', 'qty']), wip: rows(rc.wip, ['report', 'qty'])} : {})
  });
}
export function recallScopeStatus(rc) {
  const approval = rc?.scopeApproval;
  if (approval?.status === '范围被驳回') return '范围被驳回';
  if (approval?.status !== '已批准') return '待批准';
  return approval.approvedFingerprint === recallScopeFingerprint(rc) ? '已批准' : '范围已扩大待补批';
}
export function recallScopeBlock(rc) {
  const status = recallScopeStatus(rc);
  return status === '已批准'
    ? null
    : status === '范围已扩大待补批'
      ? '召回期间范围已扩大（新增批次或数量），须由质量负责人补批后继续'
      : status === '范围被驳回'
        ? '召回范围被驳回，冻结保持；须补正后重新批准'
        : '召回范围尚待质量负责人批准';
}
export function requireRecallScope(rc) {
  const block = recallScopeBlock(rc);
  check(!block, block);
}
// Notices and replies the closure reads; null when the recall can be closed on these grounds.
export function recallClosureBlock(rc) {
  const scope = recallScopeBlock(rc);
  if (scope) return scope;
  const open = (rc.notifications || []).filter(row => !['已回执', '未响应待跟进'].includes(row.status));
  if (open.length) return '客户通知与回执未登记：' + open.map(row => row.customer).join('、');
  if (!rc.valueReview) return '财务复核人尚未确认价值交接（引用已执行的价值记录或填写无财务影响依据）';
  return null;
}
export function requireRecallClosure(rc) {
  const block = recallClosureBlock(rc);
  check(!block, block);
}
export function recallClosureFacts(rc) {
  const approval = rc.scopeApproval || {};
  return {
    scope: {
      level: approval.level,
      approvedBy: approval.approvedBy,
      approvedOn: approval.approvedOn,
      round: approval.round,
      responsibilities: copy(approval.responsibilities || {})
    },
    notifications: copy(rc.notifications || []),
    unresponsive: (rc.notifications || []).filter(row => row.status === '未响应待跟进').map(row => row.customer),
    valueReview: rc.valueReview
      ? {
          version: rc.valueReview.version,
          references: copy(rc.valueReview.references),
          noImpactBasis: rc.valueReview.noImpactBasis
        }
      : null
  };
}
// After 「冻结并创建召回」: containment is already in force; the commercial scope waits for approval.
export function openRecallScope(s, d, user) {
  const rc = (s.recalls || []).find(r => r.source === d.id);
  if (!rc || rc.scopeApproval) return;
  rc.executedBy = user.id;
  rc.scopeApproval = {status: '待批准', history: []};
  rc.notifications ||= [];
}
function syncNotifications(rc) {
  rc.notifications ||= [];
  const customers = new Map();
  for (const row of rc.sold || []) {
    const key = row.partnerId || `LEGACY:${row.customer}`;
    (customers.get(key) || customers.set(key, []).get(key)).push(row);
  }
  for (const [key, rows] of customers) {
    const customer = rows[0].customer,
      partnerId = rows[0].partnerId || '';
    if (
      !rc.notifications.some(
        n => (partnerId && n.partnerId === partnerId) || (!partnerId && !n.partnerId && n.customer === customer)
      )
    )
      rc.notifications.push({
        partnerId,
        customer,
        shipments: rows.map(r => ({document: r.document, batch: r.batch, qty: r.qty})),
        qty: sum(rows, 'qty'),
        status: '待通知',
        notices: [],
        receipts: []
      });
  }
}
// F-TRACE-N07: executed value records that relate to this recall's shipments or lots.
export function recallValueCandidates(s, rc) {
  const shipments = new Set((rc.sold || []).map(row => row.document)),
    lots = new Set([...(rc.scope || []), ...(rc.batches || [])]);
  const vouchers = id =>
    (s.vouchers || []).filter(v => v.source === id && v.status !== '已作废').map(v => ({id: v.id, status: v.status}));
  const sales = (s.salesAdjustments || [])
    .map(row => ({
      row,
      shipment:
        row.shipment ||
        s.docs?.[row.return]?.fields?.['原发货单'] ||
        (s.receivables || []).find(r => r.id === row.receivable)?.ship
    }))
    .filter(({shipment}) => shipments.has(shipment))
    .map(({row, shipment}) => ({
      kind: row.invoice ? '销售红冲' : '未开票退货结算',
      id: row.id,
      source: shipment,
      amount: row.gross ?? row.net,
      date: row.date,
      vouchers: vouchers(row.id)
    }));
  const docs = Object.values(s.docs || {});
  const mrb = docs
    .filter(d => d.code === 'MRB' && d.dispositionExecution && lots.has(d.fields?.['批次']))
    .map(d => ({
      kind: '质量处置',
      id: d.id,
      source: d.fields['批次'],
      amount: d.scrapValue ?? 0,
      date: d.date,
      method: d.dispositionExecution.method,
      vouchers: vouchers(d.id)
    }));
  const mrbIds = new Set(mrb.map(row => row.id));
  const loss = docs
    .filter(
      d =>
        d.code === 'LOSS' && d.status === '已完成' && (mrbIds.has(d.fields?.['处置单']) || lots.has(d.fields?.['批次']))
    )
    .map(d => ({
      kind: '损失处理',
      id: d.id,
      source: d.fields['处置单'] || d.fields['批次'],
      amount: cents(d.fields['调整金额'] || 0),
      date: d.date,
      vouchers: vouchers(d.id)
    }));
  return [...sales, ...mrb, ...loss];
}

// The recall-control commands of a TRACE document; true when the request repeats an earlier identical one.
export function recallCommand(s, d, type, values, user) {
  check(d.code === 'TRACE', '召回控制只适用于批次追溯与召回');
  const rc = (s.recalls || []).find(r => r.source === d.id);
  check(rc, '该追溯单尚未创建召回');
  const requestId = text(values.requestId);
  check(requestId, '召回办理缺少本次办理标识');
  const on = values.date || s.accessDate || rc.createdAt;
  if (type === 'approveRecallScope' || type === 'rejectRecallScope') {
    check(user.role === '审核员', '召回范围须由质量负责人（审核员）批准或驳回');
    const content = {
      decision: type === 'approveRecallScope' ? '批准' : '驳回',
      fingerprint: text(values.fingerprint),
      level: text(values.level),
      responsibilities: Object.fromEntries(
        recallCategories.map(([key]) => [key, text(values.responsibilities?.[key])])
      ),
      reason: text(values.reason),
      date: on
    };
    const fingerprint = JSON.stringify(content),
      approval = (rc.scopeApproval ||= {status: '待批准', history: []});
    const prior = approval.history.find(h => h.requestId === requestId);
    if (prior) {
      check(prior.fingerprint === fingerprint && prior.by === user.id, '同一召回范围审批标识对应不同内容');
      return true;
    }
    check(rc.active, '召回已结案');
    check(user.id !== rc.executedBy, '执行「冻结并创建召回」的人员不能批准或驳回本召回范围');
    check(recallScopeStatus(rc) !== '已批准', '召回范围已批准且未变化，无需重复审批');
    const current = recallScopeFingerprint(rc);
    check(content.fingerprint === current, '召回范围在打开页面后已变化，请重新核对客户、数量与在途在外清单后再办理');
    validDate(on);
    if (content.decision === '批准') {
      check(content.level, '请录入召回等级（企业分级与审批路由待确认，此处只记录、不驱动路由）');
      for (const [key, label] of recallCategories)
        if (categoryQty(rc, key) > 0) check(content.responsibilities[key], `请填写${label}部分的处置责任人与处置方向`);
      Object.assign(approval, {
        status: '已批准',
        approvedFingerprint: current,
        approvedBy: user.id,
        approvedOn: on,
        level: content.level,
        responsibilities: content.responsibilities,
        round: (approval.round || 0) + 1
      });
      syncNotifications(rc);
    } else {
      check(content.reason, '请填写驳回原因');
      approval.status = '范围被驳回';
      approval.rejectedBy = user.id;
      approval.rejectReason = content.reason;
    }
    approval.history.push({
      requestId,
      fingerprint,
      decision: content.decision,
      by: user.id,
      date: on,
      level: content.level,
      reason: content.reason,
      scope: current
    });
    d.result =
      content.decision === '批准' ? '召回范围已批准（第 ' + approval.round + ' 轮）' : '召回范围被驳回；冻结与撤令保持';
    return false;
  }
  if (type === 'notifyRecallCustomer' || type === 'registerRecallReceipt') {
    check(user.role === '经办员', '客户通知与回执由销售员（经办员）登记');
    const notice = type === 'notifyRecallCustomer';
    const content = notice
      ? {
          partnerId: text(values.partnerId),
          customer: text(values.customer),
          channel: text(values.channel),
          noticeRef: text(values.noticeRef),
          notifiedAt: values.notifiedAt || on
        }
      : {
          partnerId: text(values.partnerId),
          customer: text(values.customer),
          response: text(values.response),
          heldQty: values.heldQty === '' || values.heldQty == null ? null : quantity(values.heldQty),
          evidence: text(values.evidence),
          receivedAt: values.receivedAt || on
        };
    const fingerprint = JSON.stringify(content);
    const prior = (rc.notifications || [])
      .flatMap(row => [...row.notices, ...row.receipts])
      .find(row => row.requestId === requestId);
    if (prior) {
      check(prior.fingerprint === fingerprint && prior.by === user.id, '同一客户通知或回执标识对应不同内容');
      return true;
    }
    check(rc.active, '召回已结案');
    requireRecallScope(rc);
    check(user.id !== rc.scopeApproval.approvedBy, '召回范围批准人不能登记本召回的客户通知或回执');
    const matches = (rc.notifications || []).filter(n =>
      content.partnerId ? n.partnerId === content.partnerId : n.customer === content.customer
    );
    check(
      matches.length === 1,
      matches.length ? '同名客户存在多个稳定身份，请按客商 ID 办理召回通知' : '客户不在已批准的召回已售范围内'
    );
    const row = matches[0];
    check(!content.customer || content.customer === row.customer, '召回通知客户名称偏离稳定身份快照');
    content.partnerId = row.partnerId || '';
    content.customer = row.customer;
    if (notice) {
      check(content.channel && content.noticeRef, '请填写通知渠道与通知编号（只登记通知事实，系统未对外发送）');
      check(validDate(content.notifiedAt) >= rc.createdAt, '通知日期不能早于召回创建日期');
      row.notices.push({requestId, fingerprint, ...content, by: user.id});
      if (row.status !== '已回执') row.status = '已通知（模拟）';
      d.result = '已登记客户通知：' + row.customer;
    } else {
      check(row.notices.length, '请先登记通知，再登记客户回执');
      check(['已确认', '拒绝配合', '未响应'].includes(content.response), '请选择客户回复：已确认、拒绝配合或未响应');
      check(validDate(content.receivedAt) >= row.notices.at(-1).notifiedAt, '回执日期不能早于最近一次通知');
      check(content.evidence, '请填写回执或未响应跟进证据');
      check(
        content.heldQty === null || (content.heldQty >= 0 && content.heldQty <= row.qty),
        '客户自报在手数量不能超过该客户的召回已售数量 ' + row.qty + ' kg'
      );
      const unanswered = content.response === '未响应';
      row.receipts.push({requestId, fingerprint, ...content, by: user.id});
      row.status = unanswered ? '未响应待跟进' : '已回执';
      d.result = '已登记客户回执：' + row.customer + ' · ' + content.response;
    }
    return false;
  }
  if (type === 'reviewRecallValue') {
    check(user.role === '记账员', '召回价值交接须由财务复核人（记账员）办理');
    const references = [
      ...new Map(
        (values.references || []).map(row => [
          text(row.kind) + '\u0000' + text(row.id),
          {kind: text(row.kind), id: text(row.id)}
        ])
      ).values()
    ];
    const content = {references, noImpactBasis: text(values.noImpactBasis), note: text(values.note), date: on};
    const fingerprint = JSON.stringify(content);
    const prior = (rc.valueReviews || []).find(row => row.requestId === requestId);
    if (prior) {
      check(prior.fingerprint === fingerprint && prior.reviewer === user.id, '同一价值交接标识对应不同内容');
      return true;
    }
    check(rc.active, '召回已结案');
    requireRecallScope(rc);
    requireRecallValuation(rc); // WP-FIX AUD-1-quality-production-12 (Q11)
    check(
      user.id !== rc.scopeApproval.approvedBy &&
        user.id !== rc.executedBy &&
        !(rc.recoveries || []).some(row => row.executor === user.id),
      '财务复核人不得参与本召回的创建、范围批准或追回执行'
    );
    check(references.length || content.noImpactBasis, '请勾选已执行的价值记录，或填写无财务影响依据');
    const candidates = recallValueCandidates(s, rc);
    const claimed = new Set(
      (s.recalls || [])
        .filter(other => other !== rc)
        .flatMap(other =>
          (other.valueReviews || []).flatMap(review => review.references.map(ref => ref.kind + '\u0000' + ref.id))
        )
    );
    const snapshot = references.map(ref => {
      const found = candidates.find(row => row.kind === ref.kind && row.id === ref.id);
      check(found, `${ref.kind} ${ref.id} 不是本召回发货单或批次已执行的价值记录`);
      check(!claimed.has(ref.kind + '\u0000' + ref.id), `${ref.kind} ${ref.id} 已被其他召回引用`);
      return copy(found);
    });
    validDate(on);
    const review = {
      version: (rc.valueReviews?.length || 0) + 1,
      requestId,
      fingerprint,
      reviewer: user.id,
      date: on,
      references: snapshot,
      noImpactBasis: content.noImpactBasis,
      note: content.note,
      status: '价值已交接'
    };
    (rc.valueReviews ||= []).push(review);
    rc.valueReview = review;
    d.result = '召回价值已交接（第 ' + review.version + ' 版）';
    return false;
  }
  throw Error('不支持的召回控制操作');
}
