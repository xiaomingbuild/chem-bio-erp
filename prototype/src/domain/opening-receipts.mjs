import {quantity, allocate, requireThat as check} from './core.mjs';
import {ruleAt} from './configuration-rules.mjs';
export const estimateStockQty = r => quantity(r.qty - (r.expenseQty || 0) - (r.workQty || 0));
export function existingProductionSource(s, job, key) {
  const records = (s.importRows || []).filter(
    r =>
      r.kind === '生产材料' &&
      r.key === key &&
      r.org === job.org &&
      s.importJobs?.some(j => j.id === r.job && j.status === '已导入' && j.period === job.period)
  );
  if (records.length !== 1) return;
  const raw = records[0],
    found = Object.entries(s.workOrders).flatMap(([order, w]) =>
      (w.materialLots || []).filter(l => l.id === raw.importedId).map(l => ({raw, order, lot: l, batch: l.batch}))
    );
  return found.length === 1 ? found[0] : undefined;
}
export function openingReceiptLines(s, job, r, {batch, material} = {}) {
  const stockQty = estimateStockQty(r),
    expenseAccount = r.expenseAccount ? ruleAt(s, 'account', r.expenseAccount, job.cutoff, job.org)?.name : undefined;
  if (!r.workQty)
    return [
      {
        id: 'OPEN-L1',
        item: r.item,
        qty: r.qty,
        unit: 'kg',
        batch,
        receiptValue: r.amount,
        openingStockQty: stockQty,
        expenseQty: r.expenseQty || 0,
        expenseAccount
      }
    ];
  check(material?.batch && material?.order && material?.lot, '生产材料暂估缺少明确工单与领料行');
  const parts = [
    ...(stockQty
      ? [{qty: stockQty, batch, openingStockQty: stockQty, expenseQty: 0, destinationKind: '期初在库'}]
      : []),
    {
      qty: r.workQty,
      batch: material.batch,
      order: material.order,
      materialLot: material.lot,
      openingWorkQty: r.workQty,
      openingStockQty: 0,
      expenseQty: 0,
      destinationKind: '工单材料'
    },
    ...(r.expenseQty
      ? [{qty: r.expenseQty, openingStockQty: 0, expenseQty: r.expenseQty, expenseAccount, destinationKind: '历史损益'}]
      : [])
  ];
  const values = allocate(
    r.amount,
    parts.map(p => p.qty)
  );
  return parts.map((p, i) => ({id: 'OPEN-L' + (i + 1), item: r.item, unit: 'kg', ...p, receiptValue: values[i]}));
}
export function openingWorkPosition(s, line, returned = 0) {
  const w = s.workOrders[line.order],
    lot = w?.materialLots?.find(l => l.id === line.materialLot && l.batch === line.batch);
  check(lot, '未票生产材料原领料行不存在');
  check(line.openingWorkQty > 0 && line.openingWorkQty <= lot.qty, '未票生产材料关联数量超过原领料行');
  const returnedFromWork = quantity((line.openingWorkQty * lot.returned) / lot.qty),
    inOrder = quantity(line.openingWorkQty - returnedFromWork),
    returnedPool = quantity(returnedFromWork - returned);
  check(returnedPool >= 0, '未票生产材料采购退货超过已退回仓库的来源量');
  return {lot, inOrder, returnedPool};
}
