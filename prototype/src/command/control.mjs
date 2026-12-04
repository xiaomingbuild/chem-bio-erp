import {closeCountRound} from '../domain/count-blind.mjs';
import {validDate} from '../domain/core.mjs';
import {costRunInUse} from '../domain/production.mjs';
import {followExternalCount} from '../domain/third-party-storage.mjs';
import {releaseCountFreeze} from '../domain/inventory-controls.mjs';
import {holdStock, prepareStock} from '../domain/inventory.mjs';
import {
  requireRecallScope,
  recallClosureFacts,
  requireRecallClosure,
  recallCommand,
  requireRecallQuantityBalance
} from '../domain/recall.mjs';
import {deactivatePartnerRole} from '../domain/partner-identity.mjs';
import {releaseMrpReservations} from '../domain/mrp.mjs';
import {releaseDocumentBudget} from '../domain/budget.mjs';
// Existing command branches, moved without business-rule changes. Early state returns preserve replay semantics.
export function handleDeactivate(context, services) {
  const {d, s, user, values} = context;
  const {ensure} = services;

  // Master data stays referable by history; deactivation only blocks new commitments.
  ensure(['MD', 'BP', 'SUP', 'CUS', 'RM', 'PRC'].includes(d.code) && d.status === '已完成', '仅已生效的主数据可停用'); // F-RM-N06 / F-PRC-N06: resources and price versions are withdrawn the same way
  ensure(user.role === '审核员' && user.id !== d.maker, '主数据停用须由非起草人的审核岗位办理');
  ensure(!d.deactivated, '该主数据已停用');
  ensure(values.reason?.trim(), '请填写停用依据');
  const on = validDate(values.date || s.accessDate || '2026-09-30');
  d.deactivated = {by: user.id, on, reason: values.reason.trim()};
  d.execution = '已停用';
  for (const p of s.published.filter(p => p.source === d.id))
    Object.assign(p, {
      status: '停用',
      deactivatedOn: on,
      deactivatedBy: user.id,
      deactivationReason: values.reason.trim()
    });
  deactivatePartnerRole(s, d, {on, reason: values.reason.trim()});
}

export function handleCancel(context, services) {
  const {d, modules, s, user, values} = context;
  const {cancellable, ensure, releaseCancelledSources, replaceQualityTask} = services;

  ensure(cancellable(d, s) && d.maker === user.id, '仅经办人可取消尚未执行的草稿、待审核或已批准生产及财务单据');
  ensure(values.reason?.trim(), '请填写取消原因');
  const cancelledFromStatus = d.status;
  d.status = '已取消';
  d.execution = '未执行已取消';
  d.cancelReason = values.reason.trim();
  d.cancelledBy = user.id;
  d.cancelledOn = s.accessDate || d.date;
  d.cancelledFromStatus = cancelledFromStatus;
  if (d.code === 'COUNT') {
    closeCountRound(s, d, '取消：' + d.cancelReason);
    releaseCountFreeze(s, d, '盘点取消：' + d.cancelReason);
    followExternalCount(s, d, {cancelled: true});
  } // F-COUNT-N02 / F-3PL-N06
  // Trial runs of a withdrawn cost document can no longer be reviewed or
  // confirmed; withdraw them with the document instead of leaving them open.
  if (d.code === 'WIP')
    for (const r of (s.costRuns || []).filter(
      r => (r.source === d.id || r.id === d.costReview?.run) && r.status === '已试算' && !costRunInUse(s, r, d.id)
    )) {
      r.status = '已撤销';
      r.reason = '成本计算单已取消：' + d.cancelReason;
    }
  if (d.code === 'PLAN') releaseMrpReservations(s, d, '生产计划取消：' + d.cancelReason);
  if (d.budgetContractVersion === 1) releaseDocumentBudget(s, d, user, '单据取消：' + d.cancelReason);
  releaseCancelledSources(s, d);
  replaceQualityTask(s, modules, d);
}

export function handleException(context, services) {
  const {d, user, values} = context;
  const {ensure} = services;

  ensure(values.reason?.trim(), '请填写异常说明');
  d.exception = {reason: values.reason, owner: user.name, status: '待处理', origin: '人工登记'};
}

export function handleRecover(context, services) {
  const {d, user, values} = context;
  const {ensure} = services;

  ensure(d.exception, '当前没有异常');
  ensure(values.reason?.trim(), '请填写恢复依据');
  // F-*-X4: the executing role recovers an unfinished checkpoint within its grant; the system administrator holds
  // no business duty (F-AUTH-N03/N04), so it cannot clear the exception that blocks closing.
  ensure(user.role === '执行员', '需要异常处理权限：业务异常由执行员按授权解除');
  d.exception = null;
}

export function handleRecoverRecall(context, services) {
  const {d, s, user, values} = context;
  const {addBatch, batch, clone, ensure, ensureNotApprover, q} = services;

  ensure(d.code === 'TRACE' && user.role === '执行员', '需要召回执行权限');
  ensureNotApprover(d, user);
  const rc = s.recalls.find(r => r.source === d.id);
  ensure(String(values.requestId || '').trim(), '召回追回缺少本次办理标识');
  const n = q(values.qty),
    evidence = String(values.reason || '').trim(),
    fingerprint = JSON.stringify({qty: n, evidence});
  const prior = (rc?.recoveries || []).find(row => row.requestId === values.requestId);
  if (prior) {
    ensure(prior.fingerprint === fingerprint, '相同办理标识对应不同追回内容');
    return s;
  }
  ensure(rc?.active, '没有进行中召回');
  requireRecallScope(rc); // F-TRACE-N04
  ensure(evidence, '请填写追回交接、客户回收或入库证据');
  ensure(n > 0 && rc.recovered + n <= rc.shipped, '追回数量超过未追回量');
  const b = addBatch(s, d, 'ZH' + s.batches.length, batch(s, d.fields['批次']).item, n, '召回隔离区', d.fields['批次']);
  b.quality = '不合格';
  const root = batch(s, d.fields['批次']);
  b.reportVersion = root.reportVersion;
  b.inspection = d.id;
  b.inspectionExternalId = root.inspectionExternalId;
  prepareStock(s, b);
  holdStock(s, b, d.id, {ranges: clone(b.ranges), reason: '召回追回：' + evidence, kind: '召回'});
  rc.recovered = q(rc.recovered + n);
  rc.batches.push(b.id);
  rc.scope = [...new Set([...(rc.scope || []), b.id])];
  rc.recoveries.push({
    requestId: values.requestId,
    fingerprint,
    batch: b.id,
    qty: n,
    evidence,
    executor: user.id,
    date: s.accessDate || d.date
  });
  d.fields['追回数量'] = rc.recovered;
}

export function handleCloseRecall(context, services) {
  const {d, s, user, values} = context;
  const {ensure, q} = services;

  ensure(d.code === 'TRACE' && user.role === '审核员', '需质量审核权限');
  const rc = s.recalls.find(r => r.source === d.id);
  ensure(rc?.active, '没有进行中召回');
  const reason = String(values.reason || '').trim(),
    customerEvidence = String(values.customerEvidence || '').trim(),
    financialEvidence = String(values.financialEvidence || '').trim(),
    capaEvidence = String(values.capaEvidence || '').trim(),
    unrecovered = q(rc.shipped - rc.recovered);
  ensure(reason, '请填写召回数量核对、未清责任及结案依据');
  ensure(customerEvidence, '请填写客户通知、回执或未响应持续责任证据');
  ensure(financialEvidence, '请填写价值调整、对账结果或无财务影响依据');
  ensure(capaEvidence, '请填写CAPA措施及有效性验证证据');
  ensure(unrecovered >= 0, '召回数量闭合异常');
  requireRecallClosure(rc); // F-TRACE-N04/N05/N07: approved scope, every customer notified and answered or unresponsive, value handed over
  const balance = requireRecallQuantityBalance(s, rc); // WP-FIX QA-08 (TR08): quantity conservation including line-side and in-process stock
  rc.closure = {
    reviewer: user.id,
    date: s.accessDate || d.date,
    reason,
    customerEvidence,
    financialEvidence,
    capaEvidence,
    unrecovered,
    quantityCheck: {
      controlled: rc.controlled,
      transit: rc.transitQty || 0,
      outside: rc.outsideQty || 0,
      shipped: rc.shipped,
      recovered: rc.recovered,
      ...(balance ? {lineSide: rc.lineSideQty || 0, wip: rc.wipQty || 0, balance} : {})
    }
  };
  Object.assign(rc.closure, recallClosureFacts(rc)); // F-TRACE-N05/N07
  rc.active = false;
  d.fields['未追回原因'] = unrecovered ? reason : '已全部追回；' + reason;
  d.fields['CAPA证据'] = capaEvidence;
  d.recall = '已结案';
}

export function handleApproveRecallScope(context, services) {
  const {d, s, type, user, values} = context;

  if (recallCommand(s, d, type, values, user)) return s; // F-TRACE-N04/N05/N07; a repeated identical request changes nothing
}
