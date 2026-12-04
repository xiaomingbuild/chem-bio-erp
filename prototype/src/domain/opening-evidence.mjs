import {copy, requireThat as check, nextId, validDate, quantity, audit, notApprover} from './core.mjs';
import {requireAccess, captureOwnership} from './authorization.mjs';
import {normalizeImportRow, importCSV} from './imports.mjs';
import {estimateStockQty, existingProductionSource, openingReceiptLines} from './opening-receipts.mjs';
import {copyPartnerReference, samePartnerReference} from './partner-identity.mjs';

export const needsEstimateEvidence = (s, e) =>
  !!e.importJob && !s.docs[e.source] && !(s.openingReceipts || []).some(r => r.id === e.source);
const evidenceSnapshot = r =>
  JSON.stringify({
    line: r.line,
    reference: r.reference,
    original: r.original,
    estimateSnapshot: r.estimateSnapshot,
    number: r.number,
    date: r.date,
    reason: r.reason,
    files: r.originalFiles,
    inputs: r.inputs
  });
export function inspectEstimateEvidence(s, estimateId, line, reference) {
  const e = s.estimates.find(e => e.id === estimateId);
  check(e && needsEstimateEvidence(s, e), '该期初暂估已有可办理来源或不是导入未清项');
  const job = s.importJobs?.find(j => j.id === e.importJob && j.status === '已导入'),
    original = s.importRows?.find(r => r.id === e.source && r.kind === '暂估' && r.job === e.importJob);
  check(job && original, '原导入作业或暂估原件缺失，不能用补证重建余额');
  check(
    e.amount === original.amount &&
      e.open === original.amount &&
      e.org === job.org &&
      samePartnerReference(e, original, {leftName: e.supplier, rightName: original.supplier}),
    '原暂估余额、组织或供应商已变化，须先核对历史业务'
  );
  check(
    !s.invoiceMatches.some(m => m.receipt === e.source) &&
      !(s.purchaseCredits || []).some(r => r.receipt === e.source) &&
      !(s.purchaseReturns || []).some(r => r.receipt === e.source),
    '原暂估已有执行记录，不能重建来源'
  );
  const left = normalizeImportRow(s, job, line || {}),
    right = normalizeImportRow(s, job, reference || {});
  const errors = [
    ...left.errors.map(x => '来源资料：' + x.message),
    ...right.errors.map(x => '独立核对资料：' + x.message)
  ];
  const r = left.row;
  for (const [key, value] of Object.entries({
    kind: '暂估',
    key: e.legacyKey,
    supplier: e.supplier,
    amount: e.amount,
    date: e.legacyDate || original.date
  }))
    if (r[key] !== value) errors.push('来源资料中的' + key + '与原已入账暂估不一致');
  if (JSON.stringify(left.row) !== JSON.stringify(right.row)) errors.push('补充来源与独立核对资料逐字段不一致');
  const stockQty = estimateStockQty(r);
  let batch, material;
  if (stockQty > 0) {
    const candidates = (s.openingStocks || []).filter(
      b => b.org === e.org && b.legacyKey === r.stock && b.importJob === e.importJob
    );
    batch = candidates[0];
    if (candidates.length !== 1 || batch.item !== r.item || batch.owner !== '本法人')
      errors.push('在库部分须引用原作业中同物料、自有货权的期初库存');
    else {
      const occupied = (s.openingReceipts || [])
        .flatMap(r => r.lines)
        .filter(l => l.batch === batch.id)
        .reduce((n, l) => n + (l.openingStockQty || 0), 0);
      if (quantity(stockQty + occupied) > batch.qty) errors.push('累计在库来源关联数量超过原期初库存');
    }
  }
  if (r.workQty) {
    const source = existingProductionSource(s, job, r.material);
    if (!source || source.raw.item !== r.item || source.raw.owner !== '本法人' || r.workQty > source.raw.qty)
      errors.push('生产材料部分须关联同物料、同启用期间的自有期初领料行');
    else {
      const occupied = (s.openingReceipts || [])
        .flatMap(r => r.lines)
        .filter(l => l.materialLot === source.lot.id)
        .reduce((n, l) => n + (l.openingWorkQty || 0), 0);
      if (quantity(occupied + r.workQty) > source.raw.qty) errors.push('累计生产材料关联数量超过原期初领用量');
      material = {batch: source.batch, lot: source.lot.id, order: source.order};
    }
  }
  return {
    ok: !errors.length,
    errors,
    row: r,
    reference: right.row,
    material,
    batch: batch?.id,
    stockQty,
    job: job.id,
    org: e.org,
    original: copy(original),
    estimate: copy(e)
  };
}
export function estimateEvidenceAction(state, action, payload, user) {
  const s = copy(state);
  const op =
    action === 'request'
      ? 'create'
      : ['approve', 'reject'].includes(action)
        ? 'approve'
        : action === 'cancel'
          ? 'save'
          : 'execute';
  user = requireAccess(s, user, op, null, 'MIG');
  let r = s.estimateEvidenceRequests.find(r => r.id === payload.id);
  if (action === 'request') {
    check(['经办员', '系统管理员'].includes(user.role), '需要期初资料经办权限');
    check(payload.number?.trim(), '请填写补证申请号');
    check(payload.reason?.trim(), '请填写补证依据');
    const fingerprint = JSON.stringify(payload),
      old = s.estimateEvidenceRequests.find(r => r.number === payload.number);
    if (old) {
      requireAccess(s, user, op, old, 'MIG');
      check(old.fingerprint === fingerprint, '同一补证申请号内容不同');
      return s;
    }
    const e = s.estimates.find(e => e.id === payload.estimate);
    requireAccess(s, user, op, e, 'MIG');
    const result = inspectEstimateEvidence(s, payload.estimate, payload.line, payload.reference);
    check(result.ok, result.errors.join('；'));
    const date = validDate(payload.date);
    check(date >= e.date, '补证日期不得早于账簿启用日期');
    check(
      !s.estimateEvidenceRequests.some(r => r.estimate === e.id && ['待审核', '已批准'].includes(r.status)),
      '该暂估已有待办理补证申请'
    );
    r = {
      id: nextId(s, 'OPEN-EVIDENCE'),
      number: payload.number,
      estimate: e.id,
      source: e.source,
      org: e.org,
      batch: result.batch,
      inputs: result.material ? [{batch: result.material.batch, order: result.material.order}] : [],
      date,
      reason: payload.reason,
      line: copy(payload.line),
      reference: copy(payload.reference),
      originalFiles: copy(payload.files || []),
      original: result.original,
      estimateSnapshot: result.estimate,
      normalized: result.row,
      fingerprint,
      status: '待审核',
      maker: user.id,
      version: 1,
      history: []
    };
    requireAccess(s, user, op, r, 'MIG');
    r.approvalSnapshot = evidenceSnapshot(r);
    s.estimateEvidenceRequests.push(r);
  } else {
    check(r, '补证申请不存在');
    requireAccess(s, user, op, r, 'MIG');
    check(payload.version === undefined || r.version === payload.version, '补证申请版本已变化');
    if (action === 'approve' || action === 'reject') {
      check(user.role === '审核员' && user.id !== r.maker, '需要独立期初资料审核人');
      check(r.status === '待审核', '申请不在待审核状态');
      if (action === 'reject') check(payload.reason?.trim(), '请填写驳回依据');
      r.status = action === 'approve' ? '已批准' : '已驳回';
      r.reviewer = user.id;
    } else if (action === 'cancel') {
      check(r.maker === user.id && ['待审核', '已批准'].includes(r.status), '仅原申请人可以撤回待办补证');
      check(payload.reason?.trim(), '请填写撤回依据');
      r.status = '已撤回';
    } else if (action === 'execute') {
      check(user.role === '执行员', '需要期初补证执行权限');
      if (r.status === '已执行') return s;
      check(r.status === '已批准', '补证尚未独立审核批准');
      notApprover(r.reviewer, user);
      check(r.approvalSnapshot === evidenceSnapshot(r), '送审后的补证资料被改变');
      const e = s.estimates.find(e => e.id === r.estimate);
      check(JSON.stringify(e) === JSON.stringify(r.estimateSnapshot), '原暂估资料已变化，请重新核对补证');
      const result = inspectEstimateEvidence(s, r.estimate, r.line, r.reference);
      check(result.ok, result.errors.join('；'));
      requireAccess(
        s,
        user,
        op,
        {
          org: r.org,
          batch: result.batch,
          inputs: result.material ? [{batch: result.material.batch, order: result.material.order}] : []
        },
        'MIG'
      );
      const n = result.row,
        receipt = copyPartnerReference(e, {
          id: r.id + '-RECEIPT',
          source: r.source,
          org: r.org,
          date: e.date,
          legacyDate: e.legacyDate,
          legacyKey: e.legacyKey,
          importJob: e.importJob,
          opening: true,
          evidence: n.reason,
          supplement: r.id,
          fields: {供应商: e.supplier},
          lines: openingReceiptLines(
            s,
            s.importJobs.find(j => j.id === e.importJob),
            n,
            {batch: result.batch, material: result.material}
          )
        });
      s.openingReceipts.push(receipt);
      e.previousSource = e.source;
      e.source = receipt.id;
      e.evidenceRequest = r.id;
      r.result = receipt.id;
      r.status = '已执行';
      r.executor = user.id;
    } else throw Error('不支持的期初补证动作');
    r.version++;
  }
  r.ownershipEvidence = captureOwnership(s, r);
  const label = {
    request: '申请期初暂估补证',
    approve: '批准期初暂估补证',
    reject: '驳回期初暂估补证',
    cancel: '撤回期初暂估补证',
    execute: '补建期初未票来源'
  }[action];
  r.history.push({action: label, user: user.id, reason: payload.reason || r.reason, time: new Date().toISOString()});
  audit(s, r.id, user, label, payload.reason || r.reason);
  s.revision++;
  return s;
}
export function exportEstimateEvidence(state, id, user, reference = false) {
  const s = copy(state),
    r = s.estimateEvidenceRequests?.find(r => r.id === id);
  check(r, '补证申请不存在');
  user = requireAccess(s, user, 'export', r, 'MIG');
  audit(s, r.id, user, '导出期初补证资料', reference ? '独立核对资料' : '补充原件');
  s.revision++;
  return {state: s, csv: importCSV([reference ? r.reference : r.line])};
}
