// Shared existing helpers extracted without rule or state-schema changes.
import {administratorDuty} from './authorization.mjs';
import {cents} from './core.mjs';
import {lineAmount} from './core.mjs';
import {periodOf} from './core.mjs';
import {physicalQuantity} from './configuration-rules.mjs';
import {quantity} from './core.mjs';
import {requireThat} from './core.mjs';
import {resolveUser} from './authorization.mjs';
import {resolvePartnerReference, samePartnerReference} from './partner-identity.mjs';

export const users = [
  {id: 'u1', name: '陈敏', role: '经办员'},
  {id: 'u2', name: '王宁', role: '审核员'},
  {id: 'u3', name: '李涛', role: '执行员'},
  {id: 'u4', name: '周洁', role: '记账员'},
  {id: 'u5', name: '赵颖', role: '系统管理员'}
];

export const date = '2026-09-25';

export const org = '示例化工生物 · 一工厂';

export const clone = x => structuredClone(x);

export const money = x => cents(x || 0);

export const q = x => quantity(x || 0);

export const ensure = requireThat;

export function checkClosePeriod(s, d) {
  if (d.code !== 'CLOSE') return;
  const period = d.fields['期间'];
  ensure(
    /^\d{4}-(0[1-9]|1[0-2])$/.test(period) && period >= (s.openingPeriod || '2026-09'),
    '结账期间不能早于账簿启用期间'
  );
  ensure(periodOf(d.date) === period, '结账单业务日期须属于结账期间');
}

export const sum = (rows, key) => rows.reduce((s, r) => s + Number(r[key] || 0), 0);

export const foreignAmount = d => d.lines.reduce((s, l) => s + lineAmount(l.qty || 0, l.price || 0), 0);

export const rate = d => (d.fields?.['币种'] === 'USD' ? Number(d.fields['汇率'] || 0) : 1);

export const amount = d => d.lines.reduce((total, l) => total + lineAmount(l.qty || 0, l.price || 0, rate(d)), 0);

export const baseQty = l => physicalQuantity(l);

export function log(s, d, actor, action, detail) {
  const e = {
    id: 'EV' + String(s.events.length + 1).padStart(6, '0'),
    document: d?.id,
    code: d?.code,
    org: d?.org || org,
    user: actor.name,
    action,
    detail,
    time: /* @__PURE__ */ new Date().toISOString(),
    version: d?.version
  };
  s.events.push(e);
  if (d) (d.events ||= []).push(e.id);
}

export const isPrepayment = d => ['预付款', '合同预付'].includes(d.fields?.['付款性质']);

export function prepaymentRoom(s, {source: sourceId, supplier, org, exclude, partnerId}) {
  const source = s.docs[sourceId];
  let selectedId = partnerId || '';
  if (!selectedId && source?.partnerId)
    try {
      selectedId = resolvePartnerReference(s, {org, name: supplier, role: '供应商'}).partnerId;
    } catch {
      /* The shared validation below emits the business-facing source mismatch. */
    }
  const selected = {partnerId: selectedId, partnerNameSnapshot: supplier};
  ensure(
    source &&
      ['PO', 'CTR'].includes(source.code) &&
      ['已批准', '已完成'].includes(source.status) &&
      source.org === org &&
      samePartnerReference(source, selected, {
        leftName: source.fields['供应商'] || source.fields['客商'],
        rightName: supplier
      }),
    '合同预付须引用同一供应商的有效采购合同或订单'
  );
  const orders = new Set(
    source.code === 'PO'
      ? [source.id]
      : Object.values(s.docs)
          .filter(o => o.code === 'PO' && (o.source === source.id || o.fields?.['合同版本'] === source.id))
          .map(o => o.id)
  );
  const invoiced = (s.invoiceMatches || [])
    .filter(m => !m.reversed && orders.has(s.docs[m.receipt]?.source))
    .reduce((n, m) => n + Number(m.gross || 0), 0);
  const open = i => {
    const advance = (s.prepayments || []).find(p => p.source === i?.id);
    return advance ? advance.open : null;
  };
  const documents = Object.values(s.docs)
    .filter(
      o =>
        o.code === 'PAY' &&
        o.id !== exclude &&
        o.fields['来源单'] === source.id &&
        isPrepayment(o) &&
        !['已取消', '执行失败', '草稿', '已退回'].includes(o.status)
    )
    .reduce((n, o) => {
      const advance = open((s.paymentInstructions || []).find(i => i.id === o.paymentInstruction));
      return n + (advance ?? money(o.fields['申请金额']));
    }, 0);
  const workbench = (s.paymentInstructions || [])
    .filter(
      i =>
        i.kind === '预付' &&
        i.prepaymentSource === source.id &&
        i.id !== exclude &&
        !['已驳回', '已撤回', '已取消', '失败'].includes(i.status)
    )
    .reduce((n, i) => n + (open(i) ?? i.amount), 0);
  const prepaid = documents + workbench,
    unpaid = amount(source) - invoiced - prepaid;
  return {source, invoiced, prepaid, unpaid};
}

export function delegationWindow(text) {
  const value = String(text || '').trim();
  if (!value || value === '长期有效') return {open: true};
  const m = value.match(/^(\d{4})[-/](\d{1,2})[-/](\d{1,2})\s*(?:至|~|～|—|-)\s*(\d{4})[-/](\d{1,2})[-/](\d{1,2})$/);
  if (!m) return null;
  const day = (y, mo, d) => y + '-' + mo.padStart(2, '0') + '-' + d.padStart(2, '0');
  return {from: day(m[1], m[2], m[3]), to: day(m[4], m[5], m[6])};
}

export function delegationActive(s, record) {
  const window = delegationWindow(record.fields?.['代理起止']);
  if (!window) return false;
  if (window.open) return true;
  const on = s.accessDate || '2026-09-30';
  return on >= window.from && on <= window.to;
}

export function effectiveUser(s, user) {
  const a = s.published
    .filter(p => p.code === 'AUTH' && delegationActive(s, p))
    .flatMap(p => p.lines)
    .filter(l => l.user === user.name && !administratorDuty(user.id, l.role, [l.operation]))
    .at(-1);
  return resolveUser(s, a ? {...user, role: a.role, scope: a.scope} : user);
}
