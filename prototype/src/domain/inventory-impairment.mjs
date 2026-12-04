import {
  copy,
  requireThat as check,
  cents,
  nextId,
  validDate,
  periodOf,
  assertPeriod,
  journal,
  audit,
  notApprover,
  allocate,
  quantity
} from './core.mjs';
import {stockAt} from './inventory.mjs';
import {requireAccess} from './authorization.mjs';

const text = value => String(value ?? '').trim();

export function initializeInventoryImpairmentState(state) {
  state.inventoryImpairmentAssessments ??= [];
  state.inventoryImpairmentEvents ??= [];
  state.inventoryImpairmentRequests ??= {};
  return state;
}

export function inventoryProvisionAt(state, batch, period = '9999-12') {
  return (state.inventoryImpairmentEvents || [])
    .filter(row => row.batch === batch && row.period <= period)
    .reduce((sum, row) => sum + row.amount, 0);
}

// WP-FIX CST-03 (§12.1 存货减值): when provisioned stock leaves inventory by issue, sale or scrap, the provision moves out
// with it in proportion to quantity (a full issue releases all of it), so it never stays on an empty batch and a later
// assessment of the remaining stock can still reverse it. Call before the stock quantity is reduced. With `post:false`
// the caller carries the debit to 1409 in its own voucher (production issue values the material lot net of provision).
export function releaseInventoryProvision(
  state,
  {batch, qty, source, date, period = periodOf(date), org = batch.org, maker, account, type, post = true, project}
) {
  const provision = inventoryProvisionAt(state, batch.id);
  if (provision <= 0) return 0;
  const out = quantity(qty),
    before = quantity(batch.qty);
  check(out > 0 && out <= before, '跌价准备转出数量超出批次库存');
  const amount = out === before ? provision : allocate(provision, [out, quantity(before - out)])[0];
  if (!amount) return 0;
  initializeInventoryImpairmentState(state);
  const event = {
    id: nextId(state, 'INVIMPEVENT'),
    kind: '转出',
    type,
    source,
    batch: batch.id,
    item: batch.item,
    qty: out,
    period,
    date,
    org,
    amount: -amount,
    account,
    by: maker
  };
  state.inventoryImpairmentEvents.push(event);
  if (post)
    event.voucher = journal(state, {
      source,
      sourceEvent: event.id,
      type: '存货跌价准备转出',
      period,
      date,
      org,
      maker,
      lines: [
        {account: '1409 存货跌价准备', debit: amount / 100, aux: batch.id},
        {account, credit: amount / 100, aux: batch.id, ...(project ? {project} : {})}
      ]
    }).id;
  return amount;
}
// WP-FIX CST-03 R1: a provision released with stock that comes back (a shipment unloaded after the gate refused it, a
// sales return, an unused other-issue return) is restored to the batch that holds the goods again, against the account
// that took the release (Dr that account / Cr 1409), so the returned stock keeps its carrying amount and the release
// does not stay as a credit for an issue or sale that did not stand. Call after the batch holds the returned quantity.
export function restoreInventoryProvision(
  state,
  {batch, amount, source, date, period = periodOf(date), org = batch.org, maker, account, type, reverses, project}
) {
  if (!(amount > 0)) return 0;
  initializeInventoryImpairmentState(state);
  const event = {
    id: nextId(state, 'INVIMPEVENT'),
    kind: '恢复',
    type,
    source,
    batch: batch.id,
    item: batch.item,
    period,
    date,
    org,
    amount,
    account,
    by: maker,
    ...(reverses ? {reverses} : {})
  };
  state.inventoryImpairmentEvents.push(event);
  event.voucher = journal(state, {
    source,
    sourceEvent: event.id,
    type: '存货跌价准备恢复',
    period,
    date,
    org,
    maker,
    lines: [
      {account, debit: amount / 100, aux: batch.id, ...(project ? {project} : {})},
      {account: '1409 存货跌价准备', credit: amount / 100, aux: batch.id}
    ]
  }).id;
  return amount;
}
// The release events of one source document that have not been restored yet (CST-03 R1: shipment unload).
export function openProvisionReleases(state, source) {
  return (state.inventoryImpairmentEvents || []).filter(
    row => row.kind === '转出' && row.source === source && !row.restoredBy
  );
}

function stockFacts(state, assessment) {
  const stock = stockAt(state, assessment.period, assessment.org);
  return assessment.rows.map(row => {
    const batch = stock.find(candidate => candidate.id === row.batch);
    check(batch && batch.qty > 0, '跌价评估批次在所选期间无在库数量');
    return {
      batch: batch.id,
      item: batch.item,
      qty: batch.qty,
      bookCost: batch.cost,
      existingProvision: inventoryProvisionAt(state, batch.id, assessment.period)
    };
  });
}
function inputFingerprint(assessment) {
  return JSON.stringify(
    assessment.rows.map(row => ({
      batch: row.batch,
      item: row.item,
      qty: row.qty,
      bookCost: row.bookCost,
      expectedSellingPrice: row.expectedSellingPrice,
      completionCost: row.completionCost,
      sellingExpense: row.sellingExpense,
      priceSource: row.priceSource,
      costBasis: row.costBasis,
      expenseBasis: row.expenseBasis,
      existingProvision: row.existingProvision,
      targetProvision: row.targetProvision,
      delta: row.delta
    }))
  );
}
function requireFresh(state, assessment) {
  const facts = stockFacts(state, assessment);
  check(
    facts.every(
      (fact, index) =>
        JSON.stringify(fact) ===
        JSON.stringify({
          batch: assessment.rows[index].batch,
          item: assessment.rows[index].item,
          qty: assessment.rows[index].qty,
          bookCost: assessment.rows[index].bookCost,
          existingProvision: assessment.rows[index].existingProvision
        })
    ),
    '跌价评估范围、数量、账面成本或已有准备已变化，请重新评估'
  );
  check(assessment.fingerprint === inputFingerprint(assessment), '跌价评估冻结数据已改变，请重新评估');
}

export function inventoryImpairmentAction(state, action, payload, user) {
  initializeInventoryImpairmentState(state);
  if (['approve', 'reject', 'execute', 'cancel'].includes(action)) {
    const existing = state.inventoryImpairmentAssessments.find(row => row.id === payload.id);
    if (action === 'execute' && existing?.status === '已执行') return state;
  }
  const s = initializeInventoryImpairmentState(copy(state));
  let assessment;
  const accessRecord =
    action === 'create'
      ? {org: payload.org || s.organization}
      : s.inventoryImpairmentAssessments.find(row => row.id === payload.id);
  user = requireAccess(
    s,
    user,
    ['approve', 'reject'].includes(action)
      ? 'approve'
      : action === 'execute'
        ? 'execute'
        : action === 'cancel'
          ? 'save'
          : 'create',
    accessRecord,
    'STOCKOPS'
  );
  if (action === 'create') {
    check(user.role === '经办员', '需要财务经办权限');
    validDate(payload.date);
    const period = payload.period || periodOf(payload.date),
      org = payload.org || s.organization;
    assertPeriod(s, period);
    check(period === periodOf(payload.date), '评估日期与会计期间不一致');
    check(!user.scope || user.scope === org, '不在该组织权限范围');
    const requestId = text(payload.requestId);
    check(requestId, '跌价评估须提供唯一请求标识');
    const prior = s.inventoryImpairmentRequests[requestId];
    if (prior) {
      check(prior.fingerprint === JSON.stringify(payload), '相同评估请求标识对应不同内容');
      return state;
    }
    const requested = payload.rows || [];
    check(
      requested.length > 0 && new Set(requested.map(row => row.batch)).size === requested.length,
      '请选择不重复的在库批次'
    );
    assessment = {
      id: nextId(s, 'INVIMP'),
      number:
        'INVIMP-' +
        period.replace('-', '') +
        '-' +
        String((s.inventoryImpairmentAssessments?.length || 0) + 1).padStart(4, '0'),
      date: payload.date,
      period,
      org,
      status: '待审核',
      maker: user.id,
      requestId,
      reason: text(payload.reason),
      rows: requested.map(row => ({batch: text(row.batch)}))
    };
    check(assessment.reason, '请填写跌价评估依据');
    const facts = stockFacts(s, assessment);
    assessment.rows = requested.map((row, index) => {
      const fact = facts[index],
        expectedSellingPrice = cents(row.expectedSellingPrice),
        completionCost = cents(row.completionCost),
        sellingExpense = cents(row.sellingExpense);
      check(
        expectedSellingPrice >= 0 && completionCost >= 0 && sellingExpense >= 0,
        '预计售价、完工成本和销售费用不能为负数'
      );
      const nrv = expectedSellingPrice - completionCost - sellingExpense;
      check(nrv >= 0, '可变现净值不能为负数，请核对预计售价、完工成本和销售费用');
      check(
        text(row.priceSource) && text(row.costBasis) && text(row.expenseBasis),
        '请填写预计售价、完工成本和销售费用依据'
      );
      const targetProvision = Math.max(fact.bookCost - nrv, 0),
        delta = targetProvision - fact.existingProvision;
      check(fact.existingProvision >= 0 && targetProvision >= 0, '跌价准备余额无效');
      return {
        ...fact,
        expectedSellingPrice,
        completionCost,
        sellingExpense,
        nrv,
        targetProvision,
        delta,
        priceSource: text(row.priceSource),
        costBasis: text(row.costBasis),
        expenseBasis: text(row.expenseBasis)
      };
    });
    assessment.fingerprint = inputFingerprint(assessment);
    s.inventoryImpairmentAssessments.push(assessment);
    s.inventoryImpairmentRequests[requestId] = {fingerprint: JSON.stringify(payload), result: assessment.id};
  } else {
    assessment = s.inventoryImpairmentAssessments.find(row => row.id === payload.id);
    check(assessment, '存货跌价评估不存在');
    check(!user.scope || user.scope === assessment.org, '不在该组织权限范围');
    assertPeriod(s, assessment.period);
    if (action === 'approve') {
      check(user.role === '审核员' && user.id !== assessment.maker, '存货跌价须由独立审核员复核');
      check(assessment.status === '待审核', '评估不在待审核状态');
      requireFresh(s, assessment);
      assessment.status = '已批准';
      assessment.reviewer = user.id;
      assessment.reviewedOn = s.accessDate || assessment.date;
    } else if (action === 'reject') {
      check(user.role === '审核员' && user.id !== assessment.maker, '存货跌价须由独立审核员复核');
      check(assessment.status === '待审核', '评估不在待审核状态');
      check(text(payload.reason), '请填写驳回原因');
      assessment.status = '已驳回';
      assessment.reviewer = user.id;
      assessment.reviewReason = text(payload.reason);
    } else if (action === 'cancel') {
      check(user.role === '经办员' && assessment.maker === user.id, '仅原经办人可撤回未执行评估');
      check(['待审核', '已驳回'].includes(assessment.status), '仅待审核或已驳回评估可撤回');
      assessment.status = '已撤回';
      assessment.cancelReason = text(payload.reason) || '经办人撤回';
    } else if (action === 'execute') {
      check(user.role === '执行员', '跌价计提须由独立执行员办理');
      notApprover([assessment.reviewer, assessment.maker], user);
      check(assessment.status === '已批准', '评估尚未独立批准');
      requireFresh(s, assessment);
      const lines = [];
      for (const row of assessment.rows) {
        if (!row.delta) continue;
        check(row.delta >= -row.existingProvision, '跌价转回超过历史累计计提');
        const event = {
          id: nextId(s, 'INVIMPEVENT'),
          assessment: assessment.id,
          batch: row.batch,
          item: row.item,
          period: assessment.period,
          date: assessment.date,
          org: assessment.org,
          amount: row.delta,
          bookCost: row.bookCost,
          nrv: row.nrv,
          targetProvision: row.targetProvision,
          by: user.id
        };
        s.inventoryImpairmentEvents.push(event);
        if (row.delta > 0)
          lines.push(
            {account: '6701 资产减值损失', debit: row.delta / 100, aux: row.batch},
            {account: '1409 存货跌价准备', credit: row.delta / 100, aux: row.batch}
          );
        else
          lines.push(
            {account: '1409 存货跌价准备', debit: -row.delta / 100, aux: row.batch},
            {account: '6701 资产减值损失', credit: -row.delta / 100, aux: row.batch}
          );
      }
      if (lines.length)
        assessment.voucher = journal(s, {
          source: assessment.id,
          type: '存货跌价计提与转回',
          period: assessment.period,
          date: assessment.date,
          org: assessment.org,
          maker: user.id,
          lines
        }).id;
      assessment.status = '已执行';
      assessment.executor = user.id;
      assessment.executedOn = s.accessDate || assessment.date;
    } else throw Error('存货跌价操作类型无效');
  }
  audit(
    s,
    assessment.id,
    user,
    {
      create: '建立存货跌价评估',
      approve: '独立复核存货跌价',
      reject: '驳回存货跌价评估',
      cancel: '撤回存货跌价评估',
      execute: '执行存货跌价计提与转回'
    }[action],
    payload.reason || assessment.reason
  );
  s.revision++;
  return s;
}
