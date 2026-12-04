// WP-04 R4a: moved verbatim from erp-store.mjs (declarations in their original order).
import {derived} from './document-create.mjs';
import {ensure, money, q} from './context.mjs';
import {remaining} from './order-state.mjs';
import {physicalQuantity, configuredJournal, ruleAt} from './configuration.mjs';

export function finishSourceAllocations(s, d) {
  const explicit = (d.lines || []).some(line => Array.isArray(line.sources) && line.sources.length > 0);
  if (!explicit) {
    return (d.lines || []).map((line, index) => {
      const outputQty = physicalQuantity(line, s, d.date, d.org),
        sampleQty = index === 0 ? Number(d.fields['留样数量'] || 0) : 0,
        lossQty = index === 0 ? Number(d.fields['损耗数量'] || 0) : 0;
      return {
        id: `${line.id}-S1`,
        outputLine: line.id,
        outputBatch: line.batch,
        source: d.fields['来源批'],
        sourceQty: q(outputQty + sampleQty + lossQty),
        outputQty: q(outputQty),
        sampleQty: q(sampleQty),
        lossQty: q(lossQty),
        implicit: true
      };
    });
  }
  ensure(
    (d.lines || []).every(line => Array.isArray(line.sources) && line.sources.length > 0),
    '启用多来源分配后，每个产出批都须填写来源分配'
  );
  return d.lines.flatMap(line =>
    line.sources.map((row, index) => ({
      id: row.id || `${line.id}-S${index + 1}`,
      outputLine: line.id,
      outputBatch: line.batch,
      source: String(row.source || ''),
      sourceQty: Number(row.sourceQty),
      outputQty: Number(row.outputQty),
      sampleQty: Number(row.sampleQty || 0),
      lossQty: Number(row.lossQty || 0),
      implicit: false
    }))
  );
}
export function validateFinishSourceAllocations(s, d, order) {
  const allocations = finishSourceAllocations(s, d),
    explicit = allocations.some(row => !row.implicit),
    sources = [...new Set(allocations.map(row => row.source))];
  ensure(allocations.length > 0, '完工来源分配不能为空');
  ensure(sources.every(Boolean), '完工来源分配须选择来源报工');
  ensure(
    new Set(allocations.map(row => `${row.outputLine}|${row.source}`)).size === allocations.length,
    '同一产出批不能重复填写同一来源报工'
  );
  for (const row of allocations) {
    ensure(Number.isFinite(row.sourceQty) && row.sourceQty > 0, '来源分配数量须大于零');
    ensure(
      [row.outputQty, row.sampleQty, row.lossQty].every(value => Number.isFinite(value) && value >= 0),
      '来源分配的产出、留样和损耗不得为负'
    );
    ensure(
      q(row.outputQty + row.sampleQty + row.lossQty) === q(row.sourceQty),
      '每条来源分配须满足来源量等于产出、留样和损耗之和'
    );
  }
  for (const line of d.lines) {
    const assigned = allocations
      .filter(row => row.outputLine === line.id)
      .reduce((total, row) => total + row.outputQty, 0);
    ensure(
      q(assigned) === q(physicalQuantity(line, s, d.date, d.org)),
      `产出批次 ${line.batch} 的来源分配产出量与基本数量不一致`
    );
  }
  ensure(
    q(allocations.reduce((total, row) => total + row.sourceQty, 0)) === q(d.fields['来源数量']),
    '来源分配合计与单头来源数量不一致'
  );
  ensure(
    q(allocations.reduce((total, row) => total + row.sampleQty, 0)) === q(d.fields['留样数量']),
    '来源分配留样合计与单头留样数量不一致'
  );
  ensure(
    q(allocations.reduce((total, row) => total + row.lossQty, 0)) === q(d.fields['损耗数量']),
    '来源分配损耗合计与单头损耗数量不一致'
  );
  ensure(sources.includes(d.fields['来源批']), '单头来源批须是来源分配中的主来源');
  const sourceDocs = sources.map(source => s.docs[source]);
  if (sourceDocs.some(source => source?.code === 'PLAN'))
    ensure(
      !explicit && sources.length === 1 && sourceDocs[0]?.id === order.id && s.workOrders[order.id]?.opening,
      '期初在制只能使用单一已核对工单来源'
    );
  else {
    ensure(
      sourceDocs.every(source => source?.code === 'EXEC' && source.status === '已完成'),
      '多来源完工只能引用已完成报工'
    );
    ensure(
      sourceDocs.every(source => source.org === d.org),
      '来源报工须属于同一组织'
    );
    // WP-FIX QA-04 (§7.4, §14.4 U12): reports of other work orders (another tank) join only under a published merge rule of
    // the product that allows cross-order merging; every source keeps its tank, work order and quantities on the allocation.
    const foreign = sourceDocs.filter(source => source.fields['工单'] !== order.id);
    if (foreign.length) {
      const rule = ruleAt(s, 'batchMergeRule', order.fields['产品'], d.date, d.org);
      ensure(
        rule && rule.content?.crossOrder === true,
        '跨工单合并须有该产品已发布且允许跨工单的合批规则（工艺质量批准）；当前来源报工须属于同一工单'
      );
      for (const source of foreign) {
        const other = s.docs[source.fields['工单']];
        ensure(
          other?.code === 'PLAN' && other.status === '已完成' && other.org === d.org && s.workOrders[other.id],
          '跨工单合并的来源工单须为本组织已下达工单：' + source.fields['工单']
        );
        ensure(
          other.fields['产品'] === order.fields['产品'] &&
            (s.workOrders[other.id].route || other.fields['生产路线']) ===
              (s.workOrders[order.id]?.route || order.fields['生产路线']),
          '跨工单合并的来源工单须为同一产品和生产路线：' + other.id
        );
      }
      for (const row of allocations) {
        const source = s.docs[row.source];
        Object.assign(row, {
          workOrder: source.fields['工单'],
          equipment: source.fields['设备'] || '',
          mergeRule: {id: rule.id, version: rule.version}
        });
      }
    } else
      for (const row of allocations)
        if (!row.implicit) {
          const source = s.docs[row.source];
          Object.assign(row, {workOrder: source.fields['工单'], equipment: source.fields['设备'] || ''});
        }
    ensure(
      sourceDocs.every(source => source.date <= d.date),
      '完工日期不能早于任一来源报工日期'
    );
    ensure(
      sourceDocs.every(source => source.fields['产品'] === order.fields['产品']),
      '来源报工产品须与已下达工单一致'
    );
    if (sources.length > 1)
      ensure(
        sourceDocs.every(source => !source.processDeviation?.mrb),
        '存在生产偏差的报工不得与其他来源合并，须先保持独立隔离批'
      );
  }
  return {allocations, sources, sourceDocs, explicit};
}
export function addVoucher(s, d, n, type, debit = '1403 原材料', credit = '2202 应付账款') {
  return configuredJournal(s, d, n, type, debit, credit);
}
export function allocationSource(s, d) {
  const type = String(d.fields['费用来源类型'] || '').trim(),
    reference = String(d.fields['来源单据'] || '').trim(),
    basis = String(d.fields['来源事件'] || '').trim(),
    pool = money(d.fields['费用池']);
  ensure(['供应商发票', '内部成本', '批准预估', '零费用声明'].includes(type), '请选择费用来源类型');
  ensure(basis, '请填写来源事件或批准依据');
  if (pool === 0) ensure(type === '零费用声明', '费用池为 0 时须选择零费用声明并填写批准依据');
  else ensure(type !== '零费用声明', '零费用声明的费用池必须为 0');
  let payable;
  if (type === '供应商发票') {
    ensure(reference, '供应商发票来源须填写来源单据');
    payable = (s.payables || []).find(
      row => row.org === d.org && (row.id === reference || row.invoiceId === reference || row.source === reference)
    );
    ensure(payable, '来源单据没有已登记的供应商发票应付');
    ensure(Number(payable.amount || 0) >= pool, '费用池不得超过来源发票金额');
  }
  if (type === '内部成本') {
    ensure(reference, '内部成本来源须填写来源单据');
    const source = s.docs[reference];
    ensure(source && source.org === d.org && source.status === '已完成', '内部成本来源须是同组织已完成单据');
  }
  return {type, reference, basis, pool, payable: payable?.id || ''};
}
// A cancelled or declined order/receipt/shipment hands its balance back to the source.
export function releaseCancelledSources(s, d) {
  const progress = doc => {
    const left = remaining(s, doc);
    doc.status = left.some(l => l.remaining > 0) ? '已批准' : '已完成';
    doc.execution = doc.orderClosure
      ? '未转数量已终止'
      : left.every(l => l.remaining === 0)
        ? '全部转单'
        : left.some(l => l.remaining < Number(l.qty))
          ? '部分转单'
          : '未执行';
    doc.version++;
  };
  const award = s.docs[d.sourcingOrigin?.award];
  if (award && ['已批准', '已完成'].includes(award.status)) progress(award);
  const parent = s.docs[d.source];
  if (
    parent &&
    {PO: 'PR', RCV: 'PO', SHIP: 'SO'}[d.code] === parent.code &&
    ['已批准', '已完成'].includes(parent.status)
  )
    progress(parent);
}
// A withdrawn system-derived inspection or release leaves the obligation in place: while the batch still awaits it
// and no other live task covers it, a fresh draft is derived from the same source so the quality chain
// (receipt → inspection → release, rework → re-inspection) can still be completed.
export function replaceQualityTask(s, modules, d) {
  if (!['QC', 'REL'].includes(d.code) || !d.source || d.preUnloadArrival) return;
  const b = s.batches.find(row => row.id === d.fields['批次']);
  if (!b || !(b.qty > 0)) return;
  if (d.code === 'QC' && !['待检', '返工中'].includes(b.quality)) return;
  if (d.code === 'REL' && b.quality !== '合格待放行') return;
  if (
    Object.values(s.docs).some(
      row =>
        row.id !== d.id &&
        row.code === d.code &&
        row.source === d.source &&
        row.fields?.['批次'] === b.id &&
        row.status !== '已取消'
    )
  )
    return;
  const parent = s.docs[d.source] || {id: d.source, date: d.date, org: d.org};
  const fields =
    d.code === 'QC'
      ? {'批次': b.id, '检验类型': d.fields['检验类型'] || ''}
      : {'批次': b.id, '检验版本': d.fields['检验版本'], '放行数量': d.fields['放行数量']};
  const replacement = derived(s, modules, parent, d.code, fields);
  replacement.replaces = d.id;
  d.replacedBy = replacement.id;
  if (parent.code === 'MRB' && parent.reinspection === d.id) {
    parent.reinspection = replacement.id;
    if (parent.dispositionExecution) parent.dispositionExecution.reinspection = replacement.id;
  }
}
export const wipParameters = d => ({
  wip: Number(d.fields['在制数量']),
  materialCompletion: Number(d.fields['材料完工程度'] ?? 1),
  processingCompletion: Number(d.fields['加工完工程度'] ?? 0.5)
});
