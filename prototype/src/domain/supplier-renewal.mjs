import {copy, requireThat as check, validDate} from './core.mjs';
import {requireAccess} from './authorization.mjs';
import {samePartnerReference} from './partner-identity.mjs';

const text = value => String(value ?? '').trim();
const expiryOf = d =>
  [d.fields?.['证照有效期'], ...(d.lines || []).map(line => line.valid)].filter(Boolean).sort()[0] || '';
const affectedOrders = (s, d) =>
  (Object.values(s.docs) || [])
    .filter(
      row =>
        row.code === 'PO' &&
        row.org === d.org &&
        samePartnerReference(row, d, {leftName: row.fields?.['供应商'], rightName: d.fields['供应商']}) &&
        !['已完成', '已取消', '已作废'].includes(row.status)
    )
    .map(row => ({
      object: row.id,
      status: row.status,
      version: row.version,
      date: row.date,
      contract: row.fields['合同版本'] || '',
      lines: row.lines.map(line => ({id: line.id, item: line.item, qty: line.qty}))
    }));
const scopes = value =>
  String(value || '')
    .split(/[、,，;；|/]/)
    .map(item => item.trim())
    .filter(Boolean);
function replacementFor(s, d, on, orders) {
  return (s.published || [])
    .filter(row => {
      if (
        row.code !== 'SUP' ||
        row.source === d.id ||
        row.org !== d.org ||
        !samePartnerReference(row, d, {leftName: row.fields?.['供应商'], rightName: d.fields['供应商']}) ||
        row.status !== '有效'
      )
        return false;
      const doc = s.docs[row.source],
        effective = row.fields?.['生效日期'] || row.fields?.['有效日期'] || doc?.date || row.date || '';
      if (doc?.code !== 'SUP' || doc.status !== '已完成' || effective > on || expiryOf(row) < on) return false;
      const items = [
        ...new Set([
          ...(d.lines || []).flatMap(line => scopes(line.scope)),
          ...orders.flatMap(order => order.lines.map(line => line.item))
        ])
      ];
      return items.every(item =>
        (row.lines || []).some(line => String(line.valid || '') >= on && scopes(line.scope).includes(item))
      );
    })
    .at(-1);
}

// GAP-05 / F-SUP-N06: business-date progression creates one embedded renewal task for one qualification expiry event.
export function scanSupplierRenewals(s, on, actor) {
  for (const d of Object.values(s.docs).filter(row => row.code === 'SUP' && row.status === '已完成')) {
    const expiry = expiryOf(d);
    if (!expiry || expiry >= on) continue;
    const event = `${d.id}:${expiry}`;
    const orders = d.renewalTask?.event === event ? d.renewalTask.affectedOrders : affectedOrders(s, d),
      replacement = replacementFor(s, d, on, orders);
    if (d.renewalTask?.event === event) {
      if (replacement) {
        d.renewalTask.status = '已续证';
        d.renewalTask.replacement = replacement.source;
      }
      continue;
    }
    d.renewalTask = {
      event,
      source: d.id,
      supplier: d.fields['供应商'],
      certificateVersion: d.version,
      expiry,
      detectedAt: on,
      status: replacement ? '已续证' : '待接收',
      owner: '采购员',
      affectedOrders: orders,
      received: null,
      replacement: replacement?.source || null,
      generatedBy: actor?.id || '系统'
    };
  }
  return s;
}

export function receiveSupplierRenewal(s, d, payload, user) {
  check(d?.code === 'SUP' && d.renewalTask, '该供应商资质没有到期续证任务');
  const actor = requireAccess(s, user, 'read', d, 'SUP');
  check(['经办员', '执行员'].includes(actor.role), '续证任务须由采购经办或执行岗位接收');
  const requestId = text(payload.requestId),
    reason = text(payload.reason);
  check(requestId, '续证任务接收缺少办理标识');
  check(reason, '请填写续证资料跟踪依据');
  const current = validDate(s.accessDate || d.renewalTask.detectedAt),
    at = validDate(text(payload.at) || current);
  check(at >= validDate(d.renewalTask.detectedAt) && at <= current, '续证任务接收日期须在识别日与当前业务日之间');
  const fingerprint = JSON.stringify({event: d.renewalTask.event, reason, at});
  const prior = d.renewalTask.received;
  if (prior?.requestId === requestId) {
    check(prior.fingerprint === fingerprint && prior.by === actor.id, '同一续证任务接收标识对应不同内容');
    return false;
  }
  check(!prior, '续证任务已由其他办理记录接收；如需更新请在新资质版本中留存资料');
  for (const row of d.renewalTask.affectedOrders) requireAccess(s, actor, 'read', s.docs[row.object], 'PO');
  d.renewalTask.received = {
    requestId,
    fingerprint,
    by: actor.id,
    at,
    reason,
    orders: copy(d.renewalTask.affectedOrders)
  };
  d.renewalTask.status = '资料跟踪中';
  return true;
}
