import {audit, quantity, requireThat as check, validDateTime} from './core.mjs';
import {enterpriseParameter, parameterReference} from './enterprise-parameters.mjs';
import {physicalQuantity} from './configuration-rules.mjs';

const sourceKeys = ['车次', '磅单来源', '磅单号', '地磅编号', '毛重时间', '毛重'];

export function receiptMeasurementSource(document) {
  check(document?.code === 'RCV', '计量来源只适用于采购收货单');
  return Object.fromEntries(
    sourceKeys.map(key => [
      key,
      key === '毛重' ? quantity(Number(document.fields[key])) : String(document.fields[key] || '').trim()
    ])
  );
}

// WP-FIX PUR-06 (v1.0 §6.1 RC-01, WH-02; §14.4 U18): the four receipt quantities are kept apart — supplier shipped
// quantity (发货量), weighbridge net (毛重－皮重), tank intake (罐增量 plus 同期出罐: a tank's net rise is not one truck's
// intake while the tank also discharged) and the received quantity of the lines (实收量). The settlement quantity is
// taken by the published receiptMeasurementBasis record (Q08); a difference between the received quantity and any
// measured reference beyond its tolerance goes to a measurement review instead of rejecting the receipt. With the
// basis pending, a receipt whose quantities disagree stops with a 待企业确认 message.
const optionalQuantity = (fields, key) => {
  const value = fields[key];
  if (value === '' || value == null) return undefined;
  const n = Number(value);
  check(Number.isFinite(n) && n >= 0, `${key}须为非负数字`);
  return quantity(n);
};
export function receiptMeasurementBasis(state, document) {
  if (!state) return null;
  const found = enterpriseParameter(state, 'receiptMeasurementBasis', '*', document.date, document.org);
  if (!found) return {pending: false, configured: false};
  if (found.pending) return {pending: true, record: found.record};
  return {
    pending: false,
    configured: true,
    settlementQuantity: found.content.settlementQuantity,
    tolerancePercent: Number(found.content.tolerancePercent || 0),
    ...parameterReference(found.rule)
  };
}
export function validateReceiptMeasurement(document, {complete = false, receivedQty, state} = {}) {
  check(document?.code === 'RCV', '计量来源只适用于采购收货单');
  const fields = document.fields || {};
  for (const key of sourceKeys.filter(key => key !== '毛重')) check(String(fields[key] || '').trim(), `请填写${key}`);
  const gross = Number(fields.毛重);
  check(Number.isFinite(gross) && gross > 0, '请填写有效的毛重');
  const grossAt = validDateTime(fields.毛重时间);
  check(grossAt.slice(0, 10) <= document.date, '毛重时间不能晚于收货业务日期');
  if (!complete) return receiptMeasurementSource(document);
  check(String(fields.皮重时间 || '').trim(), '请填写皮重时间');
  const tareAt = validDateTime(fields.皮重时间),
    tare = Number(fields.皮重);
  check(tareAt >= grossAt, '皮重时间不得早于毛重时间');
  check(tareAt.slice(0, 10) <= document.date, '皮重时间不能晚于收货业务日期');
  check(fields.皮重 !== '' && fields.皮重 != null && Number.isFinite(tare) && tare >= 0, '请填写有效的皮重');
  check(gross > tare, '毛重必须大于皮重');
  const net = quantity(gross - tare),
    shipped = optionalQuantity(fields, '发货量'),
    rise = optionalQuantity(fields, '罐增量'),
    concurrent = optionalQuantity(fields, '同期出罐');
  check(concurrent === undefined || rise !== undefined, '登记同期出罐须同时登记罐增量');
  const intake = rise === undefined ? undefined : quantity(rise + (concurrent || 0));
  const received = receivedQty === undefined ? undefined : quantity(Number(receivedQty));
  const basis = receiptMeasurementBasis(state, document),
    tolerance = basis?.configured ? basis.tolerancePercent : 0;
  const differences = [];
  if (received !== undefined)
    for (const [key, value] of [
      ['净重', net],
      ['发货量', shipped],
      ['入罐量', intake]
    ]) {
      if (value === undefined) continue;
      const difference = quantity(received - value);
      if (Math.abs(difference) <= quantity((value * tolerance) / 100)) continue;
      const note =
        key === '入罐量' && received === rise && concurrent
          ? `实收按罐液位净增 ${rise} 登记，未计同期出罐 ${concurrent}；本车入罐量为罐增量＋同期出罐＝${intake}`
          : `实收 ${received} 与${key} ${value} 相差 ${difference}`;
      differences.push({quantity: key, value, received, difference, note});
    }
  if (differences.length && basis?.pending)
    check(
      false,
      `收货计量与结算量口径待企业确认（Q08）：配置 ${basis.record.id}；本次${differences.map(row => row.quantity).join('、')}与实收不一致，不能确认实收`
    );
  const measured = {净重: net, 发货量: shipped, 入罐量: intake, 实收量: received};
  let settlement;
  if (basis?.configured) {
    settlement = measured[basis.settlementQuantity];
    check(settlement !== undefined, `结算量口径为${basis.settlementQuantity}，本次未登记该数量`);
  }
  return {
    ...receiptMeasurementSource(document),
    皮重时间: tareAt,
    皮重: quantity(tare),
    净重: net,
    ...(shipped !== undefined ? {发货量: shipped} : {}),
    ...(rise !== undefined ? {罐增量: rise, 同期出罐: concurrent || 0, 入罐量: intake} : {}),
    ...(received !== undefined ? {实收量: received} : {}),
    ...(settlement !== undefined ? {结算量: settlement} : {}),
    basis: basis?.configured
      ? {
          rule: basis.rule,
          version: basis.version,
          settlementQuantity: basis.settlementQuantity,
          tolerancePercent: tolerance
        }
      : null,
    ...(differences.length ? {review: {status: '待计量复核', differences}} : {})
  };
}

export function requireReceiptMeasurementSnapshot(document) {
  check(document?.snapshot?.fields, '收货单缺少送审计量来源快照');
  const approved = receiptMeasurementSource({...document, fields: document.snapshot.fields});
  const current = receiptMeasurementSource(document);
  check(JSON.stringify(current) === JSON.stringify(approved), '毛重或磅单来源已偏离送审版本，请退回后重新核对');
  return current;
}

// WP-FIX PUR-06: a measurement difference is decided by an independent reviewer (not the receipt's maker or executor),
// who records which quantity settles and why. Settlement of the receipt waits for that decision.
export function reviewReceiptMeasurement(state, {receipt, settlementQuantity, reason}, user) {
  const s = structuredClone(state),
    d = s.docs[receipt];
  check(d?.code === 'RCV' && d.measurementReview?.status === '待计量复核', '该收货没有待复核的计量差异');
  check(
    user?.role === '审核员' && user.id !== d.maker && user.id !== d.measurementReview.raisedBy,
    '计量差异须由独立复核岗位处理'
  );
  check(String(reason || '').trim(), '请填写计量复核结论');
  const measured = {
    净重: d.measurementResult.净重,
    发货量: d.measurementResult.发货量,
    入罐量: d.measurementResult.入罐量,
    实收量: d.measurementResult.实收量
  };
  check(measured[settlementQuantity] !== undefined, '请选择本次已登记的结算量');
  d.measurementReview = {
    ...d.measurementReview,
    status: '已复核',
    settlementQuantity,
    settlementQty: measured[settlementQuantity],
    reason: String(reason).trim(),
    reviewer: user.id,
    reviewedOn: s.accessDate || d.date
  };
  d.measurementResult.结算量 = measured[settlementQuantity];
  d.version++;
  applySettlementQuantityToDrafts(s, d); // WP-FIX F7a R1 (PUR-06)
  audit(
    s,
    d.id,
    user,
    '收货计量复核',
    `结算量取${settlementQuantity} ${measured[settlementQuantity]}：${String(reason).trim()}`
  ); // WP-FIX AUD-1-purchase-warehouse-7
  s.revision = (s.revision || 0) + 1;
  return s;
}
// WP-FIX AUD-1-purchase-warehouse-7 (PUR-06, §14.4 U18, §14.5): the page entry of the measurement review. The block says
// why the current user cannot decide (empty when they can); the action repeats nothing for the same request.
export const receiptMeasurementQuantities = ['发货量', '净重', '入罐量', '实收量'];
export function receiptMeasurementReviewBlock(state, d, user) {
  if (d?.code !== 'RCV' || !d.measurementReview) return '该收货没有计量差异';
  if (d.measurementReview.status !== '待计量复核') return '计量差异已复核';
  if (user?.role !== '审核员' || user.id === d.maker || user.id === d.measurementReview.raisedBy)
    return '计量差异须由独立复核岗位（审核员，且不是收货经办人或执行人）处理';
  return '';
}
export function receiptMeasurementAction(state, {receipt, settlementQuantity, reason, requestId}, user) {
  const d = state.docs?.[receipt];
  check(String(requestId || '').trim(), '缺少请求标识');
  if (d?.measurementReview?.requestId === requestId) {
    check(
      d.measurementReview.settlementQuantity === settlementQuantity &&
        d.measurementReview.reason === String(reason || '').trim(),
      '重复请求标识对应不同的复核内容'
    );
    return state;
  }
  const block = receiptMeasurementReviewBlock(state, d, user);
  check(!block, block);
  const s = reviewReceiptMeasurement(state, {receipt, settlementQuantity, reason}, user);
  s.docs[receipt].measurementReview.requestId = requestId;
  return s;
}
// WP-FIX F7a R1 (PUR-06, U18): the settlement quantity decided by the basis or the measurement review is what settles.
// Stock stays at the physical received quantity; the settlement draft, the settleable balance and the invoice-match
// balance of the receipt use the settlement quantity, spread over the receipt lines in proportion to their received
// base quantity (the last line takes the rounding rest). Without a 结算量 differing from 实收量 each line settles its own.
export function receiptSettlementQuantities(receipt) {
  const lines = receipt?.lines || [],
    physical = lines.map(line => physicalQuantity(line));
  const settled = receipt?.measurementResult?.结算量,
    received = receipt?.measurementResult?.实收量,
    total = physical.reduce((n, q) => n + q, 0);
  if (settled === undefined || received === undefined || quantity(settled) === quantity(received) || !(total > 0))
    return Object.fromEntries(lines.map((line, index) => [line.id, physical[index]]));
  let rest = quantity(settled);
  return Object.fromEntries(
    lines.map((line, index) => {
      const qty = index === lines.length - 1 ? rest : quantity((settled * physical[index]) / total);
      rest = quantity(rest - qty);
      return [line.id, qty];
    })
  );
}
export function receiptLineSettlementQuantity(receipt, line) {
  const qty = receiptSettlementQuantities(receipt)[line?.id];
  return qty === undefined ? physicalQuantity(line) : qty;
}
// The settlement draft line in its own unit (the received line's factor), for a draft derived from the receipt.
export function settlementDraftQuantity(receipt, line) {
  const physical = physicalQuantity(line),
    settled = receiptLineSettlementQuantity(receipt, line);
  return settled === physical || !(physical > 0) ? line.qty : quantity((settled * Number(line.qty)) / physical);
}
function applySettlementQuantityToDrafts(s, receipt) {
  for (const draft of Object.values(s.docs).filter(
    doc => doc.code === 'SET' && doc.fields?.['收货单'] === receipt.id && doc.status === '草稿'
  )) {
    let changed = false;
    draft.lines = draft.lines.map(line => {
      const source = receipt.lines.find(row => row.id === (line.receiptLine || line.id));
      if (!source) return line;
      const qty = settlementDraftQuantity(receipt, source);
      if (Number(qty) === Number(line.qty)) return line;
      changed = true;
      return {...line, qty};
    });
    if (changed) draft.version = (draft.version || 1) + 1;
  }
}
export function requireMeasurementReviewed(receipt) {
  check(
    receipt?.measurementReview?.status !== '待计量复核',
    `实收单 ${receipt?.id} 的计量差异待复核，复核确定结算量后再办理结算或发票匹配（收货单详情「收货计量复核」，由独立审核员办理）`
  );
}
