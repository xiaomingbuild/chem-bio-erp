import {lineAmount, allocate, quantity, requireThat as check} from './core.mjs';

// Keep prior factual amounts. Any difference from today's cumulative allocation
// belongs to the remaining quantity; the final portion consumes the exact residue.
export function portionWithCarry(total, whole, before, qty, priorAmount) {
  check(whole > 0 && before >= 0 && qty > 0 && quantity(before + qty) <= whole, '金额分配数量超出来源');
  check(priorAmount >= 0 && priorAmount <= total, '历史已分配金额超过来源，请先核对更正');
  const idealBefore = before ? allocate(total, [before, quantity(whole - before)])[0] : 0;
  const idealAfter = allocate(total, [quantity(before + qty), quantity(whole - before - qty)])[0];
  const carry = idealBefore - priorAmount;
  // Allocate the actual residue as one amount. Rounding an ideal portion and a
  // negative correction separately can manufacture -1 cent from a zero balance.
  const net = carry
    ? allocate(total - priorAmount, [qty, quantity(whole - before - qty)])[0]
    : idealAfter - idealBefore;
  const adjustment = net - (idealAfter - idealBefore);
  return {net, roundingAdjustment: adjustment};
}

// New transactions round each quantity × original price × exchange result once
// to base-currency cents, then sum those line values. Fulfilment follows saved
// monetary facts; old shipments keep their recorded total instead of being repriced.
export function fulfilmentLineValue(document, line) {
  if (document.code === 'RCV' && Number.isSafeInteger(line.receiptValue)) return line.receiptValue;
  if (document.code === 'SHIP') {
    if (document.lines.every(l => Number.isSafeInteger(l.shippedValue))) {
      check(
        document.lines.reduce((n, l) => n + l.shippedValue, 0) === document.shippedAmount,
        '出库保存的行金额与原总额不一致，请核对原始记录'
      );
      return line.shippedValue;
    }
    if (Number.isSafeInteger(document.shippedAmount)) {
      const weights = document.lines.map(l => lineAmount(l.qty, l.price, document.fields['汇率'] || 1));
      if (weights.every(n => n === 0)) {
        check(document.shippedAmount === 0, '历史出库缺少原金额分配依据');
        return 0;
      }
      return allocate(document.shippedAmount, weights)[document.lines.findIndex(l => l.id === line.id)];
    }
  }
  return lineAmount(line.qty, line.price, document.fields['汇率'] || 1);
}
