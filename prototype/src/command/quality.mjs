import {closeContainment} from '../domain/quality-containment.mjs';
import {reviewResourceCalibration} from '../domain/resources.mjs';
import {reviewMasterData} from '../domain/master-reviews.mjs';
import {validDate, validDateTime} from '../domain/core.mjs';
import {
  cleaningReleaseContract,
  requireCleaningRequirement,
  validateCleaningActualContract
} from '../domain/cleaning-standard.mjs';
// Existing command branches, moved without business-rule changes. Early state returns preserve replay semantics.
export function handleReviewCalibration(context, services) {
  const {d, s, user, values} = context;

  if (!reviewResourceCalibration(s, d, values, user)) return s;
}

export function handleReviewPartnerQualification(context, services) {
  const {d, s, type, user, values} = context;

  // F-BP-N04 / F-PRC-N04 / F-SUP-N04: independent review of the submitted version; an identical repeated save changes nothing.
  if (!reviewMasterData(d, type, values, user, s.accessDate || d.date)) return s;
}

export function handleCloseDisposition(context, services) {
  const {d, s, user, values} = context;
  const {ensure} = services;

  const requestId = String(values.requestId || '').trim(),
    reason = String(values.reason || '').trim(),
    qualityEvidence = String(values.qualityEvidence || '').trim(),
    financialEvidence = String(values.financialEvidence || '').trim(),
    environmentEvidence = String(values.environmentEvidence || '').trim(),
    closedOn = validDate(values.closedOn || s.accessDate || d.date);
  ensure(d.code === 'MRB' && d.status === '待关闭复核' && d.dispositionExecution, '当前没有待关闭复核的质量处置');
  ensure(
    user.role === '审核员' && user.id !== d.maker && user.id !== d.dispositionExecution.executedBy,
    '质量处置关闭须由不同于经办人与执行人的审核员独立复核'
  );
  ensure(requestId, '质量处置关闭缺少本次操作标识');
  ensure(
    reason && qualityEvidence && financialEvidence && environmentEvidence,
    '请完整填写关闭依据、质量证据、价值影响及环保交接证据'
  );
  ensure(closedOn >= d.dispositionExecution.executedOn, '关闭日期不能早于处置执行日期');
  const execution = d.dispositionExecution,
    affected = (execution.affectedBatches || []).map(id => s.batches.find(row => row.id === id)).filter(Boolean);
  if (execution.method === '让步')
    ensure(
      affected.length && affected.every(row => row.quality === '让步放行'),
      '让步批次尚未形成受限放行结果，不能关闭'
    );
  if (execution.method === '退货')
    ensure(
      d.purchaseReturn && (s.purchaseReturns || []).some(row => row.id === d.purchaseReturn && row.mrb === d.id),
      '采购退货事实缺失，不能关闭质量处置'
    );
  if (execution.method === '报废')
    ensure(
      Number.isFinite(Number(d.scrapValue)) && s.moves.some(row => row.document === d.id && row.type === '质量报废'),
      '报废数量或价值影响未完整记录，不能关闭'
    );
  if (execution.method === '返工') {
    const inspection = s.docs[d.reinspection];
    ensure(
      inspection?.code === 'QC' &&
        inspection.source === d.id &&
        inspection.fields['批次'] === (d.reinspectionBatch || execution.batch) &&
        inspection.status === '已完成',
      '返工须完成同批次复检后才能关闭'
    );
    execution.reinspectionResult = {document: inspection.id, quality: inspection.quality, completedOn: inspection.date};
    const order = (s.reworkOrders || []).find(row => row.id === d.reworkOrder);
    if (order) {
      order.status = '已关闭';
      order.result = {inspection: inspection.id, quality: inspection.quality, closedOn};
    } // WP-FIX QA-05
  }
  const fingerprint = JSON.stringify({reason, qualityEvidence, financialEvidence, environmentEvidence, closedOn});
  d.dispositionClosure = {
    requestId,
    fingerprint,
    reviewedBy: user.id,
    reviewedOn: closedOn,
    reason,
    qualityEvidence,
    financialEvidence,
    environmentEvidence
  };
  closeContainment(s, d, user);
  d.status = '已完成';
  d.execution = '处置已执行并独立复核关闭';
  d.result =
    execution.method === '返工' ? '返工复检结果已核对，质量处置关闭' : '质量、价值影响与环保交接证据已核对，处置关闭';
  if (d.productionDeviation) {
    const origin = s.docs[d.productionDeviation];
    ensure(origin?.processDeviation?.mrb === d.id, '生产偏差来源关联已变化，不能关闭');
    origin.processDeviation.status = '已关闭';
    origin.processDeviation.closedBy = user.id;
    origin.processDeviation.closedOn = closedOn;
  }
}

export function handleVerifyEquipment(context, services) {
  const {d, s, type, user, values} = context;
  const {ensure, publish} = services;

  ensure(d.code === 'EQ' && d.status === '待质量复核' && d.cleaningAttempts?.length, '设备清洗实际尚未提交质量复核');
  if (d.cleaningContractVersion === 1) {
    const requirement = requireCleaningRequirement(s, d),
      actual = d.cleaningAttempts.at(-1),
      equipment = s.equipment.find(row => row.id === d.fields['设备']);
    validateCleaningActualContract(requirement, actual);
    ensure(equipment, '设备不存在');
    ensure(String(values.requestId || '').trim(), '清洗质量复核缺少请求标识');
    ensure(values.reason?.trim(), '请填写实际清洗复核或退回依据');
    const review = {
      id: 'CLEAN-REVIEW-' + d.id + '-' + ((d.qualityReviews?.length || 0) + 1),
      requestId: String(values.requestId).trim(),
      expectedVersion: d.version,
      org: d.org,
      role: user.role,
      user: user.id,
      attempt: actual.id,
      standardFingerprint: actual.standardFingerprint,
      useRevision: actual.useRevision,
      decision: type === 'verifyEquipment' ? '通过' : '退回',
      reason: values.reason.trim(),
      reviewedAt: validDateTime(values.reviewedAt)
    };
    ensure(
      user.role === '审核员' &&
        user.id !== d.maker &&
        user.id !== actual.user &&
        !actual.rows.some(row => row.operator === user.id),
      '质量复核须由独立审核员办理'
    );
    d.qualityReviews ||= [];
    d.qualityReviews.push(review);
    if (type === 'verifyEquipment') {
      const release = cleaningReleaseContract(requirement, actual, review, {
        maker: d.maker,
        org: d.org,
        currentUseRevision: equipment.useRevision || 0
      });
      d.cleaningRelease = release;
      equipment.cleaningRelease = cloneRelease(release);
      equipment.clean = true;
      equipment.state = '可预约';
      equipment.lastClean = {
        document: d.id,
        actualStart: actual.actualStart,
        actualEnd: actual.actualEnd,
        reviewedAt: review.reviewedAt,
        useRevision: actual.useRevision,
        reviewer: user.id,
        release: review.id
      };
      publish(s, d);
      d.status = '已完成';
      d.execution = '已执行';
      d.qualityReviewer = user.id;
      d.result = '设备清洗已按标准复核放行';
    } else {
      equipment.clean = false;
      equipment.state = '待清洗';
      d.status = '已批准';
      d.execution = '清洗记录待补正';
      d.returnedAttempt = true;
      d.result = '质量复核退回：' + values.reason;
    }
    return;
  }
  ensure(
    user.role === '审核员' && user.id !== d.maker && user.id !== d.cleaningAttempts.at(-1).user,
    '质量复核须由独立审核员办理'
  );
  ensure(values.reason?.trim(), '请填写实际清洗复核或退回依据');
  const reviewedAt = validDateTime(values.reviewedAt);
  ensure(
    reviewedAt.slice(0, 10) >= d.date && (!s.accessDate || reviewedAt.slice(0, 10) >= s.accessDate),
    '质量复核时间不能早于业务日期或当前演示日期'
  );
  ensure(reviewedAt >= d.cleaningAttempts.at(-1).actualEnd, '质量复核时间不能早于实际清洗完成时间');
  if (d.qualityReviews?.at(-1)?.reviewedAt)
    ensure(reviewedAt >= d.qualityReviews.at(-1).reviewedAt, '质量复核时间不能早于前次复核记录');
  if (d.source) {
    const plan = s.docs[d.source];
    ensure(
      plan?.code === 'PLAN' &&
        plan.status === '已批准' &&
        plan.org === d.org &&
        plan.fields['设备'] === d.fields['设备'],
      '设备作业与来源计划已不匹配'
    );
  }
  const equipment = s.equipment.find(row => row.id === d.fields['设备']);
  ensure(equipment && !equipment.clean, '设备状态已变化，请核对后复核');
  ensure(
    d.cleaningAttempts.at(-1).useRevision === (equipment.useRevision || 0),
    '设备在清洗后已被使用，旧清洗记录不可放行'
  );
  if (equipment.lastUse)
    ensure(
      d.cleaningAttempts.at(-1).actualStart > (equipment.lastUse.actualEnd || equipment.lastUse.date + 'T23:59'),
      '清洗实际早于设备最近一次使用，不能放行'
    );
  if (d.source)
    ensure(
      d.cleaningAttempts.at(-1).actualEnd <= d.sourceSnapshot.plannedStart &&
        reviewedAt <= d.sourceSnapshot.plannedStart,
      '清洗或质量复核晚于计划开始时间，须调整计划'
    );
  d.qualityReviews ||= [];
  d.qualityReviews.push({
    user: user.id,
    decision: type === 'verifyEquipment' ? '通过' : '退回',
    reason: values.reason,
    reviewedAt,
    attempt: d.cleaningAttempts.length
  });
  if (type === 'verifyEquipment') {
    equipment.clean = true;
    equipment.state = '可预约';
    equipment.lastClean = {
      document: d.id,
      actualStart: d.cleaningAttempts.at(-1).actualStart,
      actualEnd: d.cleaningAttempts.at(-1).actualEnd,
      reviewedAt,
      useRevision: equipment.useRevision || 0,
      reviewer: user.id
    };
    publish(s, d);
    d.status = '已完成';
    d.execution = '已执行';
    d.qualityReviewer = user.id;
    d.result = '设备清洗已复核放行';
  } else {
    d.status = '已批准';
    d.execution = '清洗记录待补正';
    d.returnedAttempt = true;
    d.result = '质量复核退回：' + values.reason;
  }
}

const cloneRelease = value => structuredClone(value);
