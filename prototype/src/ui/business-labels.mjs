// WP-FIX CLOSE-ui-p2-4 (AUD-1-ui-e2e-4 residual; UI-09): pages show line numbers, material names and people instead of
// stored line ids, identity keys and account ids. The stored references are unchanged.
import {purchaseReceipt} from '../domain/purchasing.mjs';

// 第 n 行 · 物料, from the position of the line in its document; an unknown id is shown as 未知行.
export function lineLabel(lines, id, {item = true} = {}) {
  const index = (lines || []).findIndex(line => line.id === id);
  if (index < 0) return id ? '未知行' : '—';
  const line = lines[index];
  return `第 ${index + 1} 行` + (item && line.item ? ` · ${line.item}` : '');
}
// A receipt line: 收货单号 第 n 行 · 物料.
export function receiptLineLabel(state, receipt, line, {withReceipt = true} = {}) {
  const document = purchaseReceipt(state, receipt);
  const text = lineLabel(document?.lines, line);
  return withReceipt && receipt ? `${receipt} ${text}` : text;
}
