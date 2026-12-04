import {requireThat as check, quantity, validDate} from './core.mjs';
import {physicalQuantity} from './configuration.mjs';
import {validateOrderContract} from './contracts.mjs';
import {orderQuantityLimit, orderTransferAllocation, orderAllocatedQuantity} from './order-balance.mjs';
import {samePartnerReference} from './partner-identity.mjs';
import {fulfilmentTolerance, toleratedQuantity} from './enterprise-parameters.mjs';
import {requireShipmentRelease} from './sales-credit.mjs';

// Validate the whole current document before producing any stock/accounting fact.
export function validateOrderFulfilment(s, d, {executing = false} = {}) {
  if (!['RCV', 'SHIP'].includes(d.code)) return;
  const receipt = d.code === 'RCV',
    field = receipt ? '采购订单' : '销售订单',
    party = receipt ? '供应商' : '客户',
    verb = receipt ? '收货' : '发货';
  const source = d.fields[field] || d.source,
    parent = s.docs[source];
  check(
    parent?.code === (receipt ? 'PO' : 'SO') && ['已批准', '已完成'].includes(parent.status),
    '请选择有效且已批准的来源订单'
  );
  check(!d.source || d.source === source, '收发单来源引用不一致');
  check(d.org === parent.org, '收发单组织必须承接来源订单');
  if (parent.orderClosure)
    check(parent.orderClosure.children.includes(d.id), '来源订单未转数量已终止，仅可继续原有收发任务');
  validDate(d.date);
  check(d.date >= parent.date, verb + '日期不能早于来源订单日期');
  check(
    samePartnerReference(d, parent, {leftName: d.fields[party], rightName: parent.fields[party]}),
    '收发单客商必须承接来源订单'
  );
  if (receipt) check(d.fields['收货模式'] === parent.fields['收货模式'], '收货模式必须承接已批准采购订单');
  check(
    (d.fields['币种'] || 'CNY') === (parent.fields['币种'] || 'CNY') &&
      Number(d.fields['汇率'] || 1) === Number(parent.fields['汇率'] || 1),
    '收发单币种与汇率必须承接来源订单'
  );
  if (parent.fields['合同版本'])
    for (const key of ['合同版本', '付款条件', '质价条款', '用途'])
      check(d.fields[key] === parent.fields[key], '收发单合同版本及条款必须承接来源订单');
  validateOrderContract(s, parent);
  check(d.lines.length && new Set(d.lines.map(l => l.id)).size === d.lines.length, '收发单明细行号不能为空或重复');
  if (executing) check(d.snapshot && d.date === d.snapshot.date, '收发单批准业务日期已改变，请重新审核');
  const current = new Map();
  for (const l of d.lines) {
    const original = parent.lines.find(r => r.id === (l.sourceLine || l.id));
    check(original, verb + '行没有有效订单来源');
    check(l.item === original.item, verb + '物料必须承接来源订单');
    check(String(l.spec || '') === String(original.spec || ''), verb + '规格必须承接来源订单');
    if (original.packageSpec) check(l.packageSpec === original.packageSpec, verb + '包装规格必须承接来源订单');
    if (original.packageRule)
      check(
        l.packageRule === original.packageRule && l.packageVersion === original.packageVersion,
        verb + '包装版本必须承接来源订单'
      );
    if (l.unit === original.unit && l.unit === '袋')
      check(l.unitFactor === original.unitFactor, verb + '袋装换算必须承接来源订单');
    check(
      quantity(Number(l.price) / physicalQuantity({...l, qty: 1})) ===
        quantity(Number(original.price) / physicalQuantity({...original, qty: 1})),
      verb + '单价必须按基本单位承接订单价格'
    );
    check(Number(l.tax || 0) === Number(original.tax || 0), '收发税率必须承接来源订单');
    const qty = physicalQuantity(l);
    check(qty > 0, '收发数量须大于零');
    if (executing) {
      const approved = d.snapshot.lines.find(r => r.id === l.id);
      check(approved, '收发明细不属于送审版本');
      for (const key of [
        'item',
        'spec',
        'unit',
        'unitFactor',
        'unitRule',
        'unitVersion',
        'packageSpec',
        'packageRule',
        'packageVersion',
        'price',
        'tax',
        'sourceLine'
      ])
        check(l[key] === approved[key], '收发批准物料、计量、包装或价格来源已改变，请重新审核');
      check(qty <= physicalQuantity(approved), '本次执行数量超过送审基本数量');
    }
    current.set(original.id, quantity((current.get(original.id) || 0) + qty));
  }
  const done = Object.values(s.docs).filter(
    x => x.id !== d.id && x.code === d.code && x.status === '已完成' && (x.fields[field] || x.source) === source
  );
  // WP-FIX SAL-10 / PUR-07 (§11.2, §6.1 PU-03): the cumulative quantity may exceed the order line only within an
  // approved over-delivery tolerance (configuration overShipmentTolerance; Q10 sales, Q08 receipts). The excess allowed
  // for the line also widens this task's transferred quantity; an order whose remainder was closed gets no tolerance.
  const excess = new Map();
  for (const [line, qty] of current) {
    const original = parent.lines.find(r => r.id === line),
      prior = done
        .flatMap(x => x.lines)
        .filter(r => (r.sourceLine || r.id) === line)
        .reduce((n, r) => n + physicalQuantity(r), 0);
    const limit = orderQuantityLimit(s, parent, original),
      requested = quantity(prior + qty),
      message = '累计' + verb + '超过订单基本数量（含本单同来源多行）';
    if (parent.orderClosure) {
      check(requested <= limit, message);
      continue;
    }
    toleratedQuantity(s, d.code, d.date, d.org, limit, requested, message);
    excess.set(line, quantity(Math.max(0, requested - limit)));
  }
  const transfer = orderTransferAllocation(s, parent, d);
  check(transfer?.lines?.length, '来源收发单缺少可信原转单数量；请从来源订单重新生成任务');
  if (transfer.notBefore) check(d.date >= validDate(transfer.notBefore), verb + '日期不能早于本次订单交接日期');
  const allocated = new Map();
  for (const row of transfer.lines)
    allocated.set(row.sourceLine, quantity((allocated.get(row.sourceLine) || 0) + Number(row.qty)));
  for (const [line, qty] of current)
    check(
      qty <= quantity(Number(allocated.get(line) || 0) + (excess.get(line) || 0)),
      '本次' + verb + '数量超过原转单批准数量；请返回订单重新生成剩余任务'
    );
  for (const original of parent.lines) {
    const allocatedQty = orderAllocatedQuantity(s, parent, original),
      limit = physicalQuantity(original, s, parent.date, parent.org);
    if (allocatedQty > limit && !parent.orderClosure && fulfilmentTolerance(s, d.code, d.date, d.org).percent > 0)
      check(
        allocatedQty <=
          toleratedQuantity(
            s,
            d.code,
            d.date,
            d.org,
            limit,
            allocatedQty,
            '来源订单收发任务分配超额，请核对或取消多余任务'
          ).allowed,
        '来源订单收发任务分配超额，请核对或取消多余任务'
      );
    else check(allocatedQty <= limit, '来源订单收发任务分配超额，请核对或取消多余任务');
  }
  // WP-FIX SAL-05 / SAL-08: a shipment task is approved and executed only while it is fully guaranteed and the customer
  // has no receivable overdue beyond the configured grace days.
  if (!receipt) requireShipmentRelease(s, d, [s.accessDate, d.date].filter(Boolean).sort().at(-1));
}
