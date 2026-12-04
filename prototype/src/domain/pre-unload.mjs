import {physicalQuantity} from './configuration-rules.mjs';
import {quantity, requireThat as check} from './core.mjs';
import {receiptMeasurementSource} from './receipt-measurement.mjs';

const findArrival = (s, id) => (s.arrivals || []).find(row => row.id === id);

export function preUnloadArrival(s, inspection) {
  const arrival = findArrival(s, inspection?.fields?.批次);
  if (!arrival) return null;
  const receipt = s.docs[arrival.receipt];
  check(
    inspection.code === 'QC' &&
      inspection.source === receipt?.id &&
      inspection.preUnloadArrival === arrival.id &&
      arrival.inspection === inspection.id,
    '卸货前检验与来料批来源不一致'
  );
  check(
    receipt.code === 'RCV' &&
      receipt.fields.收货模式 === '先检后卸' &&
      receipt.org === arrival.org &&
      inspection.org === arrival.org,
    '来料批与收货任务组织或模式不一致'
  );
  const line = receipt.lines.find(item => item.id === arrival.receiptLine);
  check(
    line &&
      line.batch === arrival.stockBatch &&
      line.item === arrival.item &&
      quantity(physicalQuantity(line)) <= arrival.plannedQty,
    '来料批物料、库存批号或批准数量已变化'
  );
  check(arrival.supplierBatch === receipt.fields.供方批号, '来料批供方批号已变化');
  return {arrival, receipt, line};
}

export function preparePreUnload(s, receipt, makeInspection) {
  check(
    receipt.code === 'RCV' && receipt.status === '已批准' && receipt.fields.收货模式 === '先检后卸',
    '只有已批准的先检后卸任务可登记来料批'
  );
  // A task represents one supplier material lot. Other PO lines can be
  // transferred as separate receipt tasks without inventing a shared permit.
  check(receipt.lines.length === 1, '先检后卸请按来料批分别建立收货任务');
  const line = receipt.lines[0],
    id = 'ARR-' + receipt.id + '-' + line.id;
  check(
    !findArrival(s, id) &&
      !s.batches.some(batch => batch.id === line.batch) &&
      !(s.arrivals || []).some(row => row.stockBatch === line.batch && row.status !== '拒收'),
    '来料批或目标入库批次已经存在'
  );
  const arrival = {
    id,
    receipt: receipt.id,
    receiptLine: line.id,
    order: receipt.source,
    orderLine: line.sourceLine || line.id,
    org: receipt.org,
    item: line.item,
    stockBatch: line.batch,
    supplierBatch: receipt.fields.供方批号,
    gross: Number(receipt.fields.毛重),
    measurementSource: receiptMeasurementSource(receipt),
    plannedQty: quantity(physicalQuantity(line)),
    status: '待检',
    quality: '待检',
    inspection: null,
    permit: null,
    receivedQty: 0,
    date: receipt.date
  };
  s.arrivals.push(arrival);
  const inspection = makeInspection(arrival);
  arrival.inspection = inspection.id;
  inspection.preUnloadArrival = id;
  receipt.preUnloadArrival = id;
  return inspection;
}

export function recordPreUnloadResult(s, inspection, passed, user) {
  const source = preUnloadArrival(s, inspection);
  check(source, '卸货前检验缺少来料批来源');
  const {arrival, receipt} = source;
  check(receipt.status === '已批准' && arrival.status === '待检', '来料批已处理或收货任务已失效');
  arrival.quality = passed ? '合格待许可' : '不合格';
  arrival.status = '待许可';
  arrival.result = {
    inspection: inspection.id,
    passed,
    recordedBy: user.id,
    date: inspection.date,
    evidence: inspection.fields.原始证据,
    version: inspection.version + 1,
    reportVersion: inspection.inspectionResult?.reportVersion
  };
  inspection.resultRecordedBy = user.id;
  return source;
}

export function decidePreUnload(s, inspection, user, {allow, qty, reason, requestId}) {
  const source = preUnloadArrival(s, inspection);
  check(source, '卸货许可缺少有效来料批来源');
  const {arrival, receipt} = source;
  check(
    inspection.status === '待卸货许可' && arrival.status === '待许可' && receipt.status === '已批准',
    '来料检验尚未等待许可决定或收货任务已失效'
  );
  check(
    user.id !== inspection.maker && user.id !== inspection.resultRecordedBy && user.id !== receipt.maker,
    '卸货许可须由未参与经办和结果录入的审核人签发'
  );
  check(String(reason || '').trim(), '请填写卸货许可或拒收依据');
  if (allow) {
    check(inspection.quality === '合格待许可' && arrival.result?.passed === true, '不合格或未完成检验不得签发卸货许可');
    const scope = Number(qty);
    check(
      Number.isFinite(scope) && scope > 0 && quantity(scope) <= arrival.plannedQty,
      '卸货许可数量须大于零且不超过已检来料批数量'
    );
    arrival.permit = {
      id: 'PERMIT-' + inspection.id,
      inspection: inspection.id,
      arrival: arrival.id,
      receipt: receipt.id,
      qty: quantity(scope),
      usedQty: 0,
      status: '有效',
      approvedBy: user.id,
      date: inspection.date,
      evidence: reason,
      inspectionVersion: inspection.version
    };
    arrival.status = '允许卸货';
    arrival.quality = '合格允许卸货';
    inspection.quality = '合格允许卸货';
  } else {
    arrival.status = '拒收';
    arrival.reject = {inspection: inspection.id, reviewer: user.id, date: inspection.date, reason};
    receipt.status = '已取消';
    receipt.cancelReason = '卸货前检验拒收：' + reason;
    receipt.result = '未卸货、未实收，原订单未收数量恢复';
    receipt.version++;
  }
  inspection.status = '已完成';
  inspection.approval = allow ? '许可卸货' : '拒收';
  inspection.preUnloadDecision = {requestId, allow, qty: allow ? quantity(Number(qty)) : null, reason};
  return source;
}

export function consumePreUnload(s, receipt, line, qty) {
  const arrival = findArrival(s, receipt.preUnloadArrival),
    inspection = s.docs[arrival?.inspection];
  check(arrival && inspection, '先检后卸缺少关联来料检验及独立卸货许可，不能确认实收');
  const source = preUnloadArrival(s, inspection);
  check(source?.receipt.id === receipt.id && source.line.id === line.id, '卸货许可未对应本次实收行');
  const permit = arrival.permit;
  check(
    arrival.status === '允许卸货' &&
      arrival.quality === '合格允许卸货' &&
      inspection.status === '已完成' &&
      inspection.quality === '合格允许卸货' &&
      permit?.status === '有效',
    '先检后卸未取得当前有效的独立卸货许可'
  );
  check(
    permit.inspection === inspection.id &&
      permit.arrival === arrival.id &&
      permit.receipt === receipt.id &&
      permit.approvedBy !== inspection.resultRecordedBy &&
      permit.inspectionVersion === arrival.result?.version,
    '卸货许可与检验版本或审核岗位不一致'
  );
  check(Number(receipt.fields.毛重) === arrival.gross, '卸货前登记毛重已变化，须重新核对来料批和检验许可');
  check(
    JSON.stringify(receiptMeasurementSource(receipt)) === JSON.stringify(arrival.measurementSource),
    '卸货前磅单来源已变化，须重新核对来料批和检验许可'
  );
  check(inspection.date <= receipt.date && permit.date <= receipt.date, '实收日期不能早于卸货检验与许可日期');
  // WP-FIX PUR-16: a partial unload consumes only the received quantity; the rest of the permit stays recorded.
  const used = quantity(permit.usedQty || 0);
  check(quantity(qty) > 0 && quantity(qty) <= quantity(permit.qty - used), '本次实收数量超过卸货许可范围');
  permit.usedQty = quantity(used + quantity(qty));
  permit.remainingQty = quantity(permit.qty - permit.usedQty);
  permit.status = permit.remainingQty > 0 ? '部分消费' : '已消费';
  arrival.receivedQty = quantity(qty);
  arrival.status = quantity(qty) < arrival.plannedQty ? '部分实收，余货待处置' : '已实收';
  arrival.quality = '合格待放行';
  inspection.quality = '合格待放行';
  return {arrival, inspection, permit};
}
