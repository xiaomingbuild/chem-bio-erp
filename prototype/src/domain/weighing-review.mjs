// WP-04 R4a: moved verbatim from erp-store.mjs (declarations in their original order).
import {ensure, q, sum} from './context.mjs';
import {processBasis, weighingBasis} from './document-edit.mjs';
import {executionBaseQuantities, weighingControl} from './weighing-control.mjs';
import {validDateTime} from './core.mjs';

export function validateWeighingEntry(s, d) {
  ensure(d.code === 'EXEC' && d.status === '已批准', '称量复核只适用于已批准且未报工的生产工单');
  const work = s.workOrders[d.fields['工单']];
  ensure(work, '工单尚未下达');
  ensure(String(d.fields['秤号'] || '').trim(), '请填写秤号');
  const weighedAt = validDateTime(d.fields['称量时间']);
  ensure(weighedAt.slice(0, 10) >= d.date, '称量时间不能早于报工业务日期');
  ensure(String(d.fields['批记录证据'] || '').trim(), '请填写批记录证据');
  const weighed = q(d.fields['称量数量']),
    input = q(d.fields['实投数量']);
  ensure(weighed > 0 && weighed === input && weighed === q(sum(d.lines, 'qty')), '称量数量、实投数量与投料明细须一致');
  // WP-FIX QA-12: quantities are compared with issued stock in the base unit (kg) by the line's unit rule.
  const base = executionBaseQuantities(s, d),
    requested = new Map();
  for (const line of base.lines) {
    ensure(line.qty > 0, '投料明细数量须大于零');
    const key = `${line.item}\u0000${line.batch}`;
    requested.set(key, q((requested.get(key) || 0) + line.qty));
  }
  for (const [key, qty] of requested) {
    const [item, batch] = key.split('\u0000');
    const matching = (work.materialLots || []).filter(row => row.batch === batch && row.item === item);
    const available = matching
      .filter(row => row.opening === true || s.docs[row.source]?.issueReceipt?.status === '已签收')
      .reduce((total, row) => total + row.qty - row.returned - row.used, 0);
    ensure(
      qty <= q(available),
      matching.some(row => row.opening !== true && s.docs[row.source]?.issueReceipt?.status !== '已签收')
        ? '称量批次存在尚未由车间签收的领料'
        : '称量批次累计数量超过对应已领未投数量'
    );
  }
  // WP-FIX QA-03: planned charge, configured tolerance and scale range/division are checked before the input is posted.
  return {...weighingBasis(d), ...weighingControl(s, d)};
}
export function requireWeighingReview(s, d) {
  const basis = validateWeighingEntry(s, d),
    review = d.weighingReview;
  ensure(review?.status === '已通过', '生产投料须先由不同人员完成称量复核');
  ensure(JSON.stringify(review.basis) === JSON.stringify(basis), '称量数据已偏离复核版本，请重新提交独立复核');
  ensure(review.submittedBy !== review.reviewedBy, '称量执行人与复核人必须分离');
  return review;
}
export function validateProcessEntry(s, d) {
  ensure(d.code === 'EXEC' && d.status === '已批准', '过程记录确认只适用于已批准且未报工的生产工单');
  requireWeighingReview(s, d);
  const startedAt = validDateTime(d.fields['实际用罐开始时间']),
    endedAt = validDateTime(d.fields['实际用罐结束时间']);
  ensure(endedAt >= startedAt, '实际用罐结束时间不能早于开始时间');
  const output = q(d.fields['工序产出量']);
  ensure(output > 0 && output === q(sum(d.lines, 'output')), '工序产出量须大于零并与过程明细合计一致');
  ensure(String(d.fields['批记录证据'] || '').trim(), '请填写批记录证据');
  ensure(
    (d.lines || []).length > 0 &&
      d.lines.every(line => String(line.phase || '').trim() && String(line.operator || '').trim()),
    '过程明细须记录工序和实际操作人'
  );
  return processBasis(d);
}
export function requireProcessReview(s, d) {
  const review = d.processReview;
  ensure(['已通过', '偏差已登记'].includes(review?.status), '生产报工须先由不同人员确认过程记录与转序');
  const basis = validateProcessEntry(s, d);
  ensure(JSON.stringify(review.basis) === JSON.stringify(basis), '过程记录已偏离确认版本，请重新提交班长确认');
  ensure(review.submittedBy !== review.reviewedBy, '过程记录提交人与确认人必须分离');
  if (review.status === '偏差已登记')
    ensure(
      String(review.deviationReason || '').trim() && String(review.containmentEvidence || '').trim(),
      '过程偏差须保留偏差描述和现场遏制证据'
    );
  return review;
}
