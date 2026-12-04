// WP-FIX F7b: controls applied when released stock leaves for production or for a customer.
//  - QA-10 (ISS N03, §9): first-expiry-first-out. Eligible lots of the same item and organisation are ordered by expiry
//    (a lot without an expiry date comes last); taking a later lot while an earlier-expiring eligible lot could cover the
//    line requires a stated reason on the line (fefoReason).
//  - SAL-14 (§11.1 SH-01): the shipment checks the remaining shelf life against the published requirement, the COA of
//    the batch against its current inspection report version and the published COA template, and the label version
//    against the published label record. Enterprise values are configuration records (§7.1); a record marked
//    待企业确认 stops the shipment, no record means the control is not configured and the line says so.
//  - SAL-13 (§11.1 SO-01): an order made before the customer-trade contract still needs a valid customer admission when
//    it is shipped.
import {requireThat as check, validDate} from './core.mjs';
import {ruleAt} from './configuration-rules.mjs';
import {enterprisePending} from './enterprise-parameters.mjs';
import {hasPartnerTradeContract} from './partner-trade-scope.mjs';

const pendingRecord = (s, type, keys, on, org) =>
  (s.configuration || []).find(
    r =>
      r.type === type &&
      keys.includes(r.key) &&
      r.org === org &&
      (r.status === enterprisePending || Object.values(r.content || {}).includes(enterprisePending)) &&
      (!r.effective || r.effective <= on)
  );
const published = (s, type, keys, on, org) => {
  for (const key of keys) {
    const rule = ruleAt(s, type, key, on, org);
    if (rule) return rule;
  }
  return null;
};
const days = (from, to) => Math.round((Date.parse(to + 'T00:00:00Z') - Date.parse(from + 'T00:00:00Z')) / 86400000);

// QA-10: the lots a FEFO choice compares — same item and organisation, released (or released under concession), stock in
// hand; the caller passes the usable quantity of each lot for the line's purpose.
export function fefoOrder(lots) {
  return [...lots].sort(
    (a, b) =>
      (a.expires ? 0 : 1) - (b.expires ? 0 : 1) || String(a.expires || '').localeCompare(String(b.expires || ''))
  );
}
// QA-10 R1: the line field (issue and shipping line editors) where the maker states why an earlier-expiring lot is skipped.
export const FEFO_REASON_LABEL = '跳过先到期原因';
export function requireFefoChoice(s, {line, batch, item, org, need, usable, eligible = () => true, label = '发料'}) {
  if (!batch?.expires && !s.batches.some(b => b.item === item && b.org === org && b.expires)) return null; // no lot of this item carries an expiry
  const earlier = s.batches.filter(
    b =>
      b.id !== batch.id &&
      b.item === item &&
      b.org === org &&
      ['已放行', '让步放行'].includes(b.quality) &&
      b.qty > 0 &&
      b.expires &&
      (!batch.expires || b.expires < batch.expires) &&
      eligible(b) &&
      usable(b) >= need
  );
  if (!earlier.length) return null;
  const first = fefoOrder(earlier)[0];
  check(
    String(line.fefoReason || '').trim(),
    `${label}批次 ${batch.id} 晚于同物料更早到期的可用批次 ${first.id}（有效期 ${first.expires}）；按先到期先出，跳过更早到期批次须填写原因（在明细行「${FEFO_REASON_LABEL}」填写，草稿修改后重新送审）`
  );
  return {skipped: first.id, skippedExpires: first.expires, reason: String(line.fefoReason).trim()};
}

// WP-FIX AUD-1-quality-production-10 (v1.0 §9, §11.1 SH-01): a customer's or a target market's remaining shelf-life
// requirement is its own record, keyed 物料:客户 or 物料:目标市场; the most specific published record applies.
// WP-FIX AUD-1-sales-finance-cost-5 (SAL-14 carry-over): a customer's or a market's requirement for all its items is keyed by
// the customer or the market alone, after the item-specific forms and before the item and '*'.
export const shelfLifeKeyLabel =
  '业务编码（物料:客户、物料:目标市场、客户、目标市场、物料，或 * 表示全部物料；发货按此顺序取最具体的要求）';
export const shelfLifeKeys = (item, {customer = '', market = ''} = {}) =>
  [customer && item + ':' + customer, market && item + ':' + market, customer, market, item, '*'].filter(Boolean);
// SAL-14: shelf life, COA and label of one shipment line. Returns the record kept on the line.
export function shipmentQualityDocuments(s, d, line, b) {
  const on = validDate(d.date),
    org = d.org,
    market = d.fields?.['目标市场'] || '',
    record = {};
  // Remaining shelf life.
  const lifeKeys = shelfLifeKeys(b.item, {customer: d.partnerNameSnapshot || d.fields?.['客户'] || '', market});
  check(!pendingRecord(s, 'shipmentShelfLife', lifeKeys, on, org), '发货剩余效期要求待企业确认，不能出库');
  const life = published(s, 'shipmentShelfLife', lifeKeys, on, org);
  if (b.expires) {
    const remaining = days(on, b.expires);
    record.shelfLife = {
      expires: b.expires,
      remainingDays: remaining,
      ...(life
        ? {rule: life.id, version: life.version, minRemainingDays: Number(life.content.minRemainingDays)}
        : {note: '未配置剩余效期要求'})
    };
    if (life)
      check(
        remaining >= Number(life.content.minRemainingDays),
        `批次 ${b.id} 剩余效期 ${remaining} 天，低于发货要求 ${life.content.minRemainingDays} 天`
      );
  } else record.shelfLife = {note: life ? '批次未维护有效期，按质量规则不要求有效期' : '未配置剩余效期要求'};
  // COA of the current inspection report.
  check(!pendingRecord(s, 'coaTemplate', [b.item], on, org), '该产品 COA 模板待企业确认，不能出库');
  const template = published(s, 'coaTemplate', [b.item], on, org);
  if (template) {
    check(
      Number.isInteger(Number(b.reportVersion)) && Number(b.reportVersion) > 0 && String(b.inspection || '').trim(),
      `批次 ${b.id} 没有有效检验报告版本，不能出具 COA`
    );
    if (b.coaBasis)
      check(
        Number(b.coaBasis.reportVersion) === Number(b.reportVersion) && b.coaBasis.inspection === b.inspection,
        `批次 ${b.id} 的 COA 引用的检验报告已被替代，须按当前有效报告重新出具`
      );
    record.coa = {
      template: template.id,
      templateVersion: template.version,
      inspection: b.inspection,
      reportVersion: Number(b.reportVersion),
      issued: b.coaBasis ? '放行时按模板确定' : '发货时按当前有效报告出具'
    };
  } else record.coa = {note: '未配置 COA 模板'};
  // Label version.
  const labelKeys = [market ? b.item + ':' + market : '', b.item].filter(Boolean);
  check(!pendingRecord(s, 'labelTemplate', labelKeys, on, org), '该产品标签版本待企业确认，不能出库');
  const label = published(s, 'labelTemplate', labelKeys, on, org);
  if (label) {
    check(
      String(line.labelVersion || '').trim() === String(label.content.version).trim(),
      `批次 ${b.id} 的标签版本须为已发布的 ${label.content.version}（当前 ${line.labelVersion || '未填写'}）`
    );
    record.label = {rule: label.id, version: label.content.version};
  } else record.label = {note: '未配置标签版本'};
  return record;
}
// The COA a quality release issues from the published template (null when no template is published).
export function releaseCertificate(s, d, b) {
  const template = published(s, 'coaTemplate', [b.item], d.date, d.org);
  if (!template) return null;
  return {
    template: template.id,
    templateVersion: template.version,
    items: [...template.content.items],
    inspection: b.inspection,
    reportVersion: Number(b.reportVersion),
    release: d.id,
    date: d.date
  };
}

// SAL-13: a shipment of an order that predates the customer-trade contract re-checks the customer admission.
export function requireLegacyShipmentAdmission(s, d, order) {
  if (!order || hasPartnerTradeContract(s, order)) return null;
  const customer = d.fields?.['客户'] || order.fields?.['客户'],
    partnerId = d.partnerId || order.partnerId;
  const rows = (s.published || []).filter(
    p =>
      p.code === 'CUS' &&
      p.org === d.org &&
      p.status !== '停用' &&
      (partnerId && p.partnerId ? p.partnerId === partnerId : p.fields?.['客户'] === customer)
  );
  check(rows.length, `客户 ${customer} 尚未完成客户准入，旧单据发货时同样须有有效准入`);
  const p = rows.at(-1),
    expiry = p.fields?.['有效期'] || p.fields?.['证照有效期'];
  if (expiry) check(String(expiry) >= d.date, `客户 ${customer} 的准入资格已于 ${expiry} 到期，须重新评审后再发货`);
  return {source: p.source || p.id, version: p.version || 1};
}

// WP-FIX QA-02 (§8.3, §13.1; Q13): quality release is independent of production review. The duties a release may not be
// combined with are a configuration record (qualityReleaseDuty): once published, an approver or executor of the release
// who reviewed the weighing or process record of a production report the batch comes from is refused. While the record
// is 待企业确认 the release lists the conflicting persons instead of deciding the authorisation matrix in code.
export function productionReviewersOf(s, batchId) {
  const reports = new Set(),
    seen = new Set([batchId]),
    queue = [batchId];
  while (queue.length) {
    const id = queue.shift();
    for (const e of (s.genealogy || []).filter(row => row.to === id && !seen.has(row.from))) {
      seen.add(e.from);
      if (s.docs[e.from]?.code === 'EXEC') reports.add(e.from);
      else queue.push(e.from);
    }
  }
  return [...reports].flatMap(id => {
    const r = s.docs[id];
    return [
      r.weighingReview?.reviewedBy && {duty: '称量复核', user: r.weighingReview.reviewedBy, report: id},
      r.processReview?.reviewedBy && {duty: '过程复核', user: r.processReview.reviewedBy, report: id}
    ].filter(Boolean);
  });
}
export function qualityReleaseDutyCheck(s, d, b, user) {
  const pending = (s.configuration || []).find(
    r =>
      r.type === 'qualityReleaseDuty' &&
      r.key === 'default' &&
      r.org === d.org &&
      (r.status === enterprisePending || r.content?.enforcement === enterprisePending)
  );
  const rule = ruleAt(s, 'qualityReleaseDuty', 'default', d.date, d.org),
    record = rule && rule.content?.enforcement !== enterprisePending ? rule : null;
  if (!record && !pending) return null;
  const duties = (record || pending).content.conflictingDuties || [],
    actors = new Set([...(d.approvalPlan?.approvals || []).map(row => row.user), user.id]);
  const conflicts = productionReviewersOf(s, b.id).filter(row => duties.includes(row.duty) && actors.has(row.user));
  if (record) {
    check(
      !conflicts.length,
      '质量放行须由独立于生产复核的岗位办理：' +
        conflicts.map(row => row.user + ' 复核过 ' + row.report + ' 的' + row.duty).join('；')
    );
    return {rule: record.id, version: record.version, status: '已校验'};
  }
  return {rule: pending.id, status: enterprisePending, question: 'Q13', conflicts};
}
