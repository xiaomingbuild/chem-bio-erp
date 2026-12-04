import {goodsInTransitAccount, unloadGoodsInTransit} from '../domain/sales-goods-in-transit.mjs';
import {captureShipmentResourceReferences} from '../domain/resource-references.mjs';
import {shipmentReleaseBlocks, restoreOrderAfterUnload} from '../domain/shipment-gate.mjs';
import {validDateTime, journal, periodOf} from '../domain/core.mjs';
import {openProvisionReleases, restoreInventoryProvision} from '../domain/inventory-impairment.mjs';
import {reviewTankMeasurement} from '../domain/tank.mjs';
import {reconcileExternalStock} from '../domain/third-party-storage.mjs';
import {decidePlanPreparation} from '../domain/plan-preparation.mjs';
import {
  approveMrpException,
  approveMrpSubstitution,
  calculateMrpRun,
  requireCurrentMrpRun,
  requestMrpException,
  requestMrpSubstitution,
  shortagePurchaseLines
} from '../domain/mrp.mjs';
// Existing command branches, moved without business-rule changes. Early state returns preserve replay semantics.
export function handleSubmitWeighing(context, services) {
  const {d, s, user, values} = context;
  const {clone, ensure, ensureNotApprover, validateWeighingEntry} = services;

  ensure(d.code === 'EXEC' && user.role === '执行员', '称量记录须由生产执行员提交');
  ensureNotApprover(d, user);
  ensure(String(values.requestId || '').trim(), '称量提交缺少本次操作标识');
  ensure(String(values.reason || '').trim(), '请填写称量记录提交依据');
  const basis = validateWeighingEntry(s, d),
    fingerprint = JSON.stringify(basis);
  if (d.weighingReview?.requestId === values.requestId) {
    ensure(
      d.weighingReview.fingerprint === fingerprint && d.weighingReview.submittedBy === user.id,
      '同一称量提交标识对应不同内容'
    );
    return s;
  }
  if (d.weighingReview) {
    d.weighingReviewHistory ||= [];
    d.weighingReviewHistory.push(clone(d.weighingReview));
  }
  d.weighingReview = {
    status: '待复核',
    requestId: values.requestId,
    fingerprint,
    basis,
    submittedBy: user.id,
    submittedOn: s.accessDate || d.date,
    note: values.reason.trim()
  };
  d.execution = '称量待复核';
  d.result = '称量记录已提交，等待独立复核';
}

export function handleReviewWeighing(context, services) {
  const {d, s, type, user, values} = context;
  const {ensure, validateWeighingEntry} = services;

  if (d.weighingReview?.reviewRequestId === values.requestId) {
    ensure(
      d.weighingReview.status === (type === 'reviewWeighing' ? '已通过' : '已退回') &&
        d.weighingReview.reviewedBy === user.id &&
        d.weighingReview.reviewedAt === values.reviewedAt &&
        d.weighingReview.reviewReason === String(values.reason || '').trim(),
      '同一称量复核标识对应不同处理内容'
    );
    return s;
  }
  ensure(
    d.code === 'EXEC' && d.status === '已批准' && d.weighingReview?.status === '待复核',
    '当前没有待复核的称量记录'
  );
  ensure(
    user.role === '审核员' && user.id !== d.maker && user.id !== d.weighingReview.submittedBy,
    '称量须由不同于经办人与称量执行人的审核员独立复核'
  );
  ensure(String(values.requestId || '').trim(), '称量复核缺少本次操作标识');
  ensure(String(values.reason || '').trim(), '请填写称量复核依据');
  const basis = validateWeighingEntry(s, d);
  ensure(JSON.stringify(basis) === JSON.stringify(d.weighingReview.basis), '称量数据已变化，请重新提交复核');
  const reviewedAt = validDateTime(values.reviewedAt);
  ensure(reviewedAt >= d.fields['称量时间'], '复核时间不能早于称量时间');
  Object.assign(d.weighingReview, {
    status: type === 'reviewWeighing' ? '已通过' : '已退回',
    reviewRequestId: values.requestId,
    reviewedBy: user.id,
    reviewedAt,
    reviewReason: values.reason.trim()
  });
  d.execution = type === 'reviewWeighing' ? '称量已复核' : '称量复核退回';
  d.result =
    type === 'reviewWeighing' ? '称量已由独立审核员复核，可办理投料报工' : '称量复核退回：' + values.reason.trim();
}

export function handleSubmitShipmentWeighing(context, services) {
  const {d, s, user, values} = context;
  const {clone, ensure, ensureNotApprover, validateShipmentWeighing} = services;

  ensure(d.code === 'SHIP' && user.role === '执行员', '装车计量记录须由仓储执行岗位提交');
  ensureNotApprover(d, user);
  ensure(String(values.requestId || '').trim(), '装车计量提交缺少本次操作标识');
  ensure(String(values.reason || '').trim(), '请填写装车计量记录提交依据');
  captureShipmentResourceReferences(s, d);
  const basis = validateShipmentWeighing(s, d),
    fingerprint = JSON.stringify(basis);
  if (d.shipmentWeighingReview?.requestId === values.requestId) {
    ensure(
      d.shipmentWeighingReview.fingerprint === fingerprint && d.shipmentWeighingReview.submittedBy === user.id,
      '同一装车计量提交标识对应不同内容'
    );
    return s;
  }
  if (d.shipmentWeighingReview) {
    d.shipmentWeighingReviewHistory ||= [];
    d.shipmentWeighingReviewHistory.push(clone(d.shipmentWeighingReview));
  }
  d.shipmentWeighingReview = {
    status: '待复核',
    requestId: values.requestId,
    fingerprint,
    basis,
    submittedBy: user.id,
    submittedOn: s.accessDate || d.date,
    note: values.reason.trim()
  };
  d.execution = '装车计量待复核';
  d.result = '装车、磅单和实重记录已提交，等待独立计量复核';
}

export function handleReviewShipmentWeighing(context, services) {
  const {d, s, type, user, values} = context;
  const {ensure, validateShipmentWeighing} = services;

  if (d.shipmentWeighingReview?.reviewRequestId === values.requestId) {
    ensure(
      d.shipmentWeighingReview.status === (type === 'reviewShipmentWeighing' ? '已通过' : '已退回') &&
        d.shipmentWeighingReview.reviewedBy === user.id &&
        d.shipmentWeighingReview.reviewedAt === values.reviewedAt &&
        d.shipmentWeighingReview.reviewReason === String(values.reason || '').trim(),
      '同一装车计量复核标识对应不同处理内容'
    );
    return s;
  }
  ensure(
    d.code === 'SHIP' && d.status === '已批准' && d.shipmentWeighingReview?.status === '待复核',
    '当前没有待复核的装车计量记录'
  );
  ensure(
    user.role === '审核员' && user.id !== d.maker && user.id !== d.shipmentWeighingReview.submittedBy,
    '装车计量须由不同于经办人与装车提交人的审核员独立复核'
  );
  ensure(String(values.requestId || '').trim(), '装车计量复核缺少本次操作标识');
  ensure(String(values.reason || '').trim(), '请填写装车计量复核依据');
  const basis = validateShipmentWeighing(s, d);
  ensure(
    JSON.stringify(basis) === JSON.stringify(d.shipmentWeighingReview.basis),
    '装车计量数据已变化，请重新提交复核'
  );
  const reviewedAt = validDateTime(values.reviewedAt);
  ensure(reviewedAt >= d.fields['皮重时间'], '复核时间不能早于皮重计量时间');
  Object.assign(d.shipmentWeighingReview, {
    status: type === 'reviewShipmentWeighing' ? '已通过' : '已退回',
    reviewRequestId: values.requestId,
    reviewedBy: user.id,
    reviewedAt,
    reviewReason: values.reason.trim()
  });
  d.execution = type === 'reviewShipmentWeighing' ? '装车计量已复核' : '装车计量复核退回';
  d.result =
    type === 'reviewShipmentWeighing'
      ? '装车计量已由独立审核员复核，可办理唯一销售出库'
      : '装车计量复核退回：' + values.reason.trim();
}

export function handleSubmitProcess(context, services) {
  const {d, s, user, values} = context;
  const {clone, ensure, ensureNotApprover, validateProcessEntry} = services;

  ensure(d.code === 'EXEC' && user.role === '执行员', '过程记录须由生产执行员提交');
  ensureNotApprover(d, user);
  ensure(String(values.requestId || '').trim(), '过程记录提交缺少本次操作标识');
  ensure(String(values.reason || '').trim(), '请填写过程记录提交依据');
  const basis = validateProcessEntry(s, d),
    fingerprint = JSON.stringify(basis);
  if (d.processReview?.requestId === values.requestId) {
    ensure(
      d.processReview.fingerprint === fingerprint && d.processReview.submittedBy === user.id,
      '同一过程记录提交标识对应不同内容'
    );
    return s;
  }
  if (d.processReview) {
    d.processReviewHistory ||= [];
    d.processReviewHistory.push(clone(d.processReview));
  }
  d.processReview = {
    status: '待复核',
    requestId: values.requestId,
    fingerprint,
    basis,
    submittedBy: user.id,
    submittedOn: s.accessDate || d.date,
    note: values.reason.trim()
  };
  d.execution = '过程记录待确认';
  d.result = '过程记录已提交，等待独立班长确认转序';
}

export function handleReviewProcess(context, services) {
  const {d, s, type, user, values} = context;
  const {ensure, validateProcessEntry} = services;

  if (d.processReview?.reviewRequestId === values.requestId) {
    const expectedStatus =
      type === 'reviewProcess' ? '已通过' : type === 'reviewProcessDeviation' ? '偏差已登记' : '已退回';
    ensure(
      d.processReview.status === expectedStatus &&
        d.processReview.reviewedBy === user.id &&
        d.processReview.reviewedAt === values.reviewedAt &&
        d.processReview.reviewReason === String(values.reason || '').trim() &&
        (type !== 'reviewProcessDeviation' ||
          d.processReview.containmentEvidence === String(values.qualityEvidence || '').trim()),
      '同一过程记录复核标识对应不同处理内容'
    );
    return s;
  }
  ensure(
    d.code === 'EXEC' && d.status === '已批准' && d.processReview?.status === '待复核',
    '当前没有待确认的过程记录'
  );
  ensure(
    user.role === '审核员' && user.id !== d.maker && user.id !== d.processReview.submittedBy,
    '过程记录须由不同于经办人与执行人的审核员独立确认'
  );
  ensure(String(values.requestId || '').trim(), '过程记录复核缺少本次操作标识');
  ensure(String(values.reason || '').trim(), '请填写过程记录确认或退回依据');
  if (type === 'reviewProcessDeviation')
    ensure(String(values.qualityEvidence || '').trim(), '请填写现场遏制措施与证据');
  const basis = validateProcessEntry(s, d);
  ensure(JSON.stringify(basis) === JSON.stringify(d.processReview.basis), '过程记录已变化，请重新提交确认');
  const reviewedAt = validDateTime(values.reviewedAt);
  ensure(reviewedAt >= d.fields['实际用罐结束时间'], '过程复核时间不能早于实际过程结束时间');
  const status = type === 'reviewProcess' ? '已通过' : type === 'reviewProcessDeviation' ? '偏差已登记' : '已退回';
  Object.assign(d.processReview, {
    status,
    reviewRequestId: values.requestId,
    reviewedBy: user.id,
    reviewedAt,
    reviewReason: values.reason.trim(),
    ...(type === 'reviewProcessDeviation'
      ? {deviationReason: values.reason.trim(), containmentEvidence: values.qualityEvidence.trim()}
      : {})
  });
  d.execution =
    type === 'reviewProcess'
      ? '过程记录已确认'
      : type === 'reviewProcessDeviation'
        ? '偏差已登记待隔离转序'
        : '过程记录退回';
  d.result =
    type === 'reviewProcess'
      ? '过程记录已由独立审核员确认，可办理工序报工'
      : type === 'reviewProcessDeviation'
        ? '过程偏差及遏制证据已登记；报工后自动建立来源锁定的质量处置单，产出批次完成处置前不得放行'
        : '过程记录退回：' + values.reason.trim();
}

export function handleReviewShipmentGate(context, services) {
  const {d, s, type, user, values} = context;
  const {ensure} = services;

  const requestId = String(values.requestId || '').trim(),
    reason = String(values.reason || '').trim(),
    decision = type === 'reviewShipmentGate' ? '放行' : '待卸回';
  const vehicle = String(d.fields?.['车次'] || '').trim(),
    sealNumber = String(values.sealNumber || '').trim(),
    releaseNumber = String(values.releaseNumber || '').trim();
  const reviewedAt = validDateTime(values.reviewedAt),
    gateFacts = {vehicle, sealNumber, releaseNumber: decision === '放行' ? releaseNumber : '', reviewedAt};
  if (d.shipmentGate?.reviewRequestId === requestId) {
    ensure(
      d.shipmentGate.decision === decision &&
        d.shipmentGate.reviewedBy === user.id &&
        d.shipmentGate.reason === reason &&
        JSON.stringify(d.shipmentGate.gateFacts) === JSON.stringify(gateFacts),
      '同一门岗复核标识对应不同处理内容'
    );
    return s;
  }
  ensure(
    d.code === 'SHIP' && d.status === '待门岗复核' && d.shipmentGate?.status === '待复核',
    '当前销售出库没有待门岗复核记录'
  );
  ensure(
    user.role === '审核员' && user.id !== d.maker && user.id !== d.shipmentGate.executedBy,
    '门岗复核须由不同于发货经办人与仓储出库执行人的独立岗位办理'
  );
  ensure(requestId && reason, '请填写门岗复核标识和车辆、铅封、出厂指令核对依据');
  ensure(vehicle, '销售出库缺少本次车辆或车次，不能办理门岗复核');
  ensure(sealNumber, '请记录门岗实际核对的铅封号');
  if (decision === '放行') ensure(releaseNumber, '门岗放行须填写唯一放行编号');
  if (decision === '放行') {
    const blocks = shipmentReleaseBlocks(s, d);
    ensure(!blocks.length, '出厂前复核不通过：' + blocks.join('；') + '。不能放行，须拒绝出厂并转待卸回');
  } // WP-FIX SAL-03
  ensure(reviewedAt >= String(d.fields?.['皮重时间'] || ''), '门岗复核时间不能早于皮重完成时间');
  Object.assign(d.shipmentGate, {
    status: decision === '放行' ? '已放行' : '待卸回',
    decision,
    reviewRequestId: requestId,
    reviewedBy: user.id,
    reviewedByName: user.name,
    reviewedOn: s.accessDate || d.date,
    reason,
    gateFacts
  });
  d.status = decision === '放行' ? '已完成' : '待卸回';
  d.execution = decision === '放行' ? '门岗复核放行' : '门岗拒绝出厂，待仓库卸回';
  d.result =
    decision === '放行'
      ? '门岗已核对有效出库指令、车辆与铅封，交客户签收'
      : '门岗发现不满足出厂条件；保持未交付、未确认收入，待仓库按原批次卸回';
}

export function handleConfirmShipmentUnloadReturn(context, services) {
  const {d, s, user, values} = context;
  const {addVoucher, baseQty, clone, ensure, ensureNotApprover, move, releaseCancelledSources} = services;

  const requestId = String(values.requestId || '').trim(),
    reason = String(values.reason || '').trim();
  if (d.shipmentGate?.unloadReturn?.requestId === requestId) {
    ensure(
      d.shipmentGate.unloadReturn.by === user.id && d.shipmentGate.unloadReturn.reason === reason,
      '同一卸回标识对应不同处理内容'
    );
    return s;
  }
  ensure(
    d.code === 'SHIP' && d.status === '待卸回' && d.shipmentGate?.status === '待卸回',
    '当前销售出库没有待卸回任务'
  );
  ensure(
    user.role === '执行员' && user.id !== d.shipmentGate.reviewedBy,
    '卸回须由仓储执行岗位办理，不能由门岗复核人代办'
  );
  ensureNotApprover(d, user);
  ensure(requestId && reason, '请填写卸回办理标识和原批次、数量交接依据');
  ensure(!(s.deliveries || []).some(row => row.shipment === d.id), '已有客户签收事实的出库不能按门岗待卸回处理');
  ensure(!(s.receivables || []).some(row => row.ship === d.id), '已有收入确认的出库不能按门岗待卸回处理');
  for (const line of d.lines) {
    const b = s.batches.find(row => row.id === line.batch);
    ensure(b, '卸回原批次不存在：' + line.batch);
    move(s, d, b, baseQty(line), '门岗拒绝后原批次卸回');
    b.cost += Number(line.issuedCost || 0);
  }
  if (d.deliveryCost) {
    const type = '销售出库待卸回成本冲回';
    if (s.configuration.some(r => r.type === 'posting' && r.key === 'SHIP:' + type && r.org === d.org))
      addVoucher(
        s,
        d,
        -d.deliveryCost,
        type,
        d.goodsInTransit ? goodsInTransitAccount : '6401 主营业务成本',
        '1405 库存商品'
      );
    else {
      const original = s.vouchers.find(v => v.source === d.id && v.type === '销售成本' && v.status !== '已作废');
      ensure(original, '原销售成本凭证不存在，不能确认卸回冲回');
      journal(s, {
        source: d.id,
        type,
        period: d.fields['期间'] || periodOf(d.date),
        date: d.date,
        org: d.org,
        maker: d.maker,
        reversalOf: original.id,
        ruleVersion: original.ruleVersion,
        lines: original.lines.map(line => ({...line, debit: line.credit, credit: line.debit}))
      });
    }
  }
  unloadGoodsInTransit(d, {period: d.fields['期间'] || periodOf(d.date), date: d.date, source: d.id}); // WP-FIX SAL-07: the 1406 balance of the unloaded goods is cleared
  // WP-FIX CST-03 R1: the write-down provision released at shipment goes back to the unloaded batch (Dr 6401 / Cr 1409).
  for (const release of openProvisionReleases(s, d.id)) {
    const b = s.batches.find(row => row.id === release.batch);
    ensure(b, '卸回原批次不存在：' + release.batch);
    if (
      restoreInventoryProvision(s, {
        batch: b,
        amount: -release.amount,
        source: d.id,
        date: d.date,
        period: d.fields['期间'] || periodOf(d.date),
        org: d.org,
        maker: d.maker,
        account: release.account,
        type: '门岗拒绝卸回',
        reverses: release.id
      })
    )
      release.restoredBy = s.inventoryImpairmentEvents.at(-1).id;
  }
  const arDraft = Object.values(s.docs).find(
    row => row.code === 'AR' && row.source === d.id && ['草稿', '已退回'].includes(row.status)
  );
  if (arDraft) {
    arDraft.status = '已取消';
    arDraft.result = '来源发货门岗拒绝并已卸回，未发生客户交付与收入';
  }
  d.shipmentGate.unloadReturn = {
    requestId,
    by: user.id,
    on: s.accessDate || d.date,
    reason,
    lines: clone(d.shipmentGate.basis.lines)
  };
  d.shipmentGate.status = '已卸回';
  d.deliveryStatus = '未交付已卸回';
  d.status = '已取消';
  d.execution = '已按原批次卸回';
  d.result = '仅冲回库存与销售出库成本；未生成客户签收、收入或应收';
  restoreOrderAfterUnload(s, d, releaseCancelledSources); // WP-FIX SAL-02: the order regains the unloaded quantity and its guarantee is recomputed
}

export function handleConfirmIssueReceipt(context, services) {
  const {d, s, user, values} = context;
  const {ensure, issueReceiptBasis} = services;

  const reason = String(values.reason || '').trim(),
    requestId = String(values.requestId || '').trim(),
    basis = issueReceiptBasis(s, d),
    fingerprint = JSON.stringify(basis);
  if (d.issueReceipt?.requestId === requestId) {
    ensure(
      d.issueReceipt.fingerprint === fingerprint &&
        d.issueReceipt.confirmedBy === user.id &&
        d.issueReceipt.reason === reason,
      '同一领料签收标识对应不同内容'
    );
    return s;
  }
  ensure(
    d.code === 'ISS' && d.status === '待领料签收' && d.issueDispatch?.status === '已发料待签收',
    '当前领料单没有待签收的仓库实发记录'
  );
  ensure(user.role === '经办员' && user.id === d.maker, '领料签收须由原申请经办人代表车间确认');
  ensure(user.id !== d.issueDispatch.executedBy, '仓库发料人与车间签收人必须分离');
  ensure(requestId, '领料签收缺少本次操作标识');
  ensure(reason, '请填写批次、数量及交接凭证核对依据');
  ensure(JSON.stringify(d.issueDispatch.basis) === fingerprint, '当前领料批次、数量或价值已偏离仓库实发记录，不能签收');
  d.issueReceipt = {
    status: '已签收',
    requestId,
    fingerprint,
    basis,
    confirmedBy: user.id,
    confirmedOn: s.accessDate || d.date,
    reason
  };
  d.issueDispatch.status = '已签收';
  d.status = '已完成';
  d.execution = '已签收';
  d.result = '仓库实发已由车间领料人核对签收；余料退回须从线边余料另行办理';
}

export function handleReviewTank(context, services) {
  const {d, s, user, values} = context;

  reviewTankMeasurement(s, d, values, user); // F-TANK-N06: independent review of both ends and the in-pipe quantity
}

export function handleReconcileExternal(context, services) {
  const {d, modules, s, user, values} = context;
  const {derived} = services;

  reconcileExternalStock(s, modules, d, values, user, derived); // F-3PL-N06: book, third party and spot count; differences go to a count
}

export function handleCalculateMRP(context, services) {
  const {d, s, user} = context;
  const {ensure} = services;

  ensure(d.code === 'PLAN' && ['经办员', '执行员'].includes(user.role), '需要计划办理权限');
  calculateMrpRun(s, d, user);
}

export function handlePurchaseMRP(context, services) {
  const {d, modules, s, user} = context;
  const {derived, ensure} = services;

  ensure(d.code === 'PLAN' && user.role === '经办员', '需要计划经办权限');
  const run = requireCurrentMrpRun(s, d),
    lines = shortagePurchaseLines(run);
  ensure(lines?.length, '请先计算需求，且存在缺料');
  ensure(
    !Object.values(s.docs).some(z => z.source === d.id && z.code === 'PR' && z.status !== '已取消'),
    '该计划已经生成缺料采购申请'
  );
  const request = derived(s, modules, d, 'PR', {'用途': '生产缺料补充', '需求日期': d.fields['交期']}, lines);
  request.mrpSource = {plan: d.id, run: run.id, runVersion: run.version};
}

export function handleRequestMrpException(context) {
  const replay = context.s.mrpExceptions.some(row => row.requestId === String(context.values.requestId || '').trim());
  requestMrpException(context.s, context.d, context.values, context.user);
  if (replay) return context.s;
}
export function handleApproveMrpException(context) {
  const current = context.s.mrpExceptions.find(row => row.id === context.values.exception && row.plan === context.d.id),
    replay = current && current.status !== '待批准';
  approveMrpException(context.s, context.d, context.values, context.user);
  if (replay) return context.s;
}
export function handleRequestMrpSubstitution(context) {
  const replay = context.s.mrpSubstitutionVersions.some(
    row => row.requestId === String(context.values.requestId || '').trim()
  );
  requestMrpSubstitution(context.s, context.d, context.values, context.user);
  if (replay) return context.s;
}
export function handleApproveMrpSubstitution(context) {
  const current = context.s.mrpSubstitutionVersions.find(
      row => row.id === context.values.substitution && row.plan === context.d.id
    ),
    replay = current && current.status !== '待批准';
  approveMrpSubstitution(context.s, context.d, context.values, context.user);
  if (replay) return context.s;
}

export function handleAcceptPreparation(context, services) {
  const {d, s, type, user, values} = context;

  decidePlanPreparation(s, d, type === 'acceptPreparation', user, values); // F-PLAN-N06
}
