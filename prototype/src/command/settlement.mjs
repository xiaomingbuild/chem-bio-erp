import {copyCustomerRestriction} from '../domain/partner-identity.mjs';
import {quantity} from '../domain/core.mjs';

// WP-FIX PUR-13 (§6.1 QS-01, §14.4 U32): a completed settlement is replaced, never edited — reverse first, then replace.
// The revision withdraws the settlement's invoice drafts; an invoice that already formed a payable must first be red-
// credited (the reversal), after which the old version is marked 已替代 and a replacement draft carries the same receipt
// lines. A superseded version no longer reserves the receipt quantity or its quality-deduction range.
const text = value => String(value ?? '').trim();
function formedQuantity(s, invoice) {
  return quantity(
    (s.invoiceMatches || [])
      .filter(m => m.invoice === invoice.id && !m.reversed)
      .reduce(
        (n, m) =>
          n +
          Number(m.qty || 0) -
          (s.purchaseCredits || []).filter(c => c.match === m.id).reduce((t, c) => t + Number(c.qty || 0), 0),
        0
      )
  );
}
export function handleReviseSettlement(context, services) {
  const {d, modules, s, user, values} = context;
  const {clone, derived, ensure} = services;
  ensure(d.code === 'SET', '只有采购结算可以办理结算修订');
  const requestId = text(values.requestId),
    reason = text(values.reason);
  ensure(requestId, '结算修订须提供唯一请求标识');
  if (d.revision?.requestId === requestId) {
    ensure(d.revision.reason === reason && d.revision.by === user.id, '同一结算修订请求对应不同内容');
    return s;
  }
  ensure(reason, '请填写结算修订原因');
  ensure(user.role === '经办员' && user.id === d.maker, '结算修订须由原结算经办人发起');
  ensure(d.status === '已完成', '只有已完成的采购结算可以修订；未执行的结算请退回或撤回后修改');
  const invoices = Object.values(s.docs).filter(
    row =>
      row.code === 'AP' && row.status !== '已取消' && (row.source === d.id || text(row.fields?.['结算版本']) === d.id)
  );
  for (const invoiceDocument of invoices) {
    const invoice = (s.invoices || []).find(row => row.source === invoiceDocument.id && row.status !== '已作废');
    ensure(
      !invoice || formedQuantity(s, invoice) === 0,
      `原结算的发票 ${invoiceDocument.id} 已形成应付，须先对原发票办理红冲（先冲），再修订结算（后替）`
    );
  }
  const withdrawn = [];
  for (const invoiceDocument of invoices.filter(row => row.status !== '已完成')) {
    invoiceDocument.status = '已取消';
    invoiceDocument.cancelReason = '结算修订：' + reason;
    invoiceDocument.version++;
    withdrawn.push(invoiceDocument.id);
  }
  const receipt = s.docs[d.fields['收货单']];
  ensure(receipt?.code === 'RCV', '原结算的实收单不存在');
  const replacement = derived(s, modules, receipt, 'SET', clone(d.fields), clone(d.lines));
  replacement.maker = d.maker;
  replacement.owner = d.owner;
  replacement.date = s.accessDate && s.accessDate > d.date ? s.accessDate : d.date;
  replacement.revisionOf = d.id;
  copyCustomerRestriction(d, replacement);
  d.status = '已替代';
  d.execution = '已修订（先冲后替）';
  d.revision = {
    requestId,
    reason,
    by: user.id,
    on: s.accessDate || d.date,
    replacement: replacement.id,
    withdrawnInvoices: withdrawn
  };
  d.result = `结算已修订：原版本标记已替代，发票草稿 ${withdrawn.join('、') || '—'} 已作废，替代版本 ${replacement.id} 待重新送审`;
}
