// WP-FIX CLOSE-ui-p2-3 (AUD-1-ui-e2e-3 residual; §6.2 PU10–PU11): whether an invoice can be matched to receipts now. The
// purchase-invoice page offers 匹配未票余额 only when at least one open invoice line has a receipt line that the match
// itself would accept: the referenced completed settlement version has approved balance, or receipt-price matching is allowed (no completed
// settlement version the invoice fails to reference, no quality-price terms on the order, no settlement under review,
// measurement difference reviewed). Otherwise it shows the reason, the
// same text the match would refuse with.
import {purchaseReceiptRows, linkedSettlementAllowance, requireReceiptPriceMatchAllowed} from './purchasing.mjs';
import {quantity, requireThat as check} from './core.mjs';

const openLines = invoice =>
  (invoice.lines || []).filter(l => !l.disputeReturned && quantity(l.qty - l.matched - (l.unmatchedCredited || 0)) > 0);
const completedSettlement = (s, invoice, receipt, line) =>
  Object.values(s.docs).some(
    d =>
      d.code === 'SET' &&
      d.status === '已完成' &&
      d.org === invoice.org &&
      d.fields?.['收货单'] === receipt &&
      (d.settlementResult?.rows?.some(row => row.receiptLine === line) ||
        d.lines?.some(row => (row.receiptLine || row.id) === line))
  );
// WP-FIX POST-AUD-2 (CLOSE-ui-p2-3 corrected; PU10–PU11): the same rule, in the same order and with the same refusal text, as
// matchPurchaseInvoice applies to one allocation. An invoice that references a settlement version is matched within that
// version's approved balance; an invoice without one is refused for a receipt line that already has a completed settlement
// (the invoice must reference that version), and otherwise matched at the receipt price only where PUR-05 allows it.
// tests/wp-fix-post-audit.test.mjs runs the real match on the demo to keep both answers equal.
export function requireMatchable(s, invoice, receipt, receiptLine) {
  const allowance = linkedSettlementAllowance(s, invoice, receipt, receiptLine);
  if (allowance !== null) {
    check(allowance.remaining > 0, '匹配数量超过关联采购结算版本的批准余额');
    return;
  }
  check(
    !completedSettlement(s, invoice, receipt, receiptLine),
    '该实收行已有完成的采购结算版本，发票须引用该结算版本匹配'
  );
  requireReceiptPriceMatchAllowed(s, receipt, receiptLine);
}
// '' when the invoice can be matched; otherwise the reason why 匹配未票余额 is not offered.
export function invoiceMatchBlock(s, invoice) {
  if (!invoice || invoice.status === '差异待处理') return invoice ? '发票有待处理的价税差异，处理后再匹配' : '';
  const lines = openLines(invoice);
  if (!lines.length) return '发票已无未匹配余额';
  const rows = purchaseReceiptRows(s).filter(
    r => r.org === invoice.org && r.supplier === invoice.supplier && r.currency === invoice.currency && r.remaining > 0
  );
  let reason = '';
  for (const line of lines)
    for (const row of rows.filter(r => r.item === line.item)) {
      try {
        requireMatchable(s, invoice, row.receipt, row.line);
        return '';
      } catch (e) {
        reason ||= e.message;
      }
    }
  return reason || '没有同供应商、同币种、同物料的未开票实收行';
}
