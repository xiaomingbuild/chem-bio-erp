import {copy, quantity, requireThat as check} from './core.mjs';
import {productionRoutes} from './production.mjs';

export const productionImportKinds = ['工单', '生产材料', '在制费用'];
export function productionImportChecks(s, rows) {
  const results = [],
    orders = new Map(rows.filter(r => r.kind === '工单').map(r => [r.key, r]));
  const add = (key, ok, message) => results.push({key, ok, message});
  for (const r of rows.filter(r => ['生产材料', '在制费用'].includes(r.kind))) {
    const order = orders.get(r.order);
    add(r.kind + '|' + r.key, !!order && order.department === r.department, '成本明细须关联本作业工单且部门相同');
  }
  for (const r of orders.values()) {
    const lots = rows.filter(l => l.kind === '生产材料' && l.order === r.key),
      used = quantity(lots.reduce((n, l) => n + l.usedQty, 0));
    add(
      r.key + ' 在制依据',
      r.wipQty === 0 || (lots.length > 0 && used >= r.wipQty),
      '期初工序在制须有已实投材料数量与成本依据'
    );
    const route = productionRoutes.find(x => x.key === r.route);
    if (route?.needsEquipment) {
      const others = [
        ...s.reservations,
        ...rows
          .filter(o => o.kind === '工单' && o.key !== r.key)
          .map(o => ({equipment: o.equipment, start: o.plannedStart, end: o.plannedEnd}))
      ];
      add(
        r.key + ' 设备预约',
        !others.some(o => o.equipment === r.equipment && o.start < r.plannedEnd && o.end > r.plannedStart),
        '导入工单预约与已有或同批工单设备时间冲突'
      );
    }
  }
  return results;
}
export function commitOpeningProduction(s, job, rows, ids, user) {
  const date = job.period + '-01',
    orders = rows.filter(r => r.kind === '工单');
  for (const r of orders) {
    const id = ids.get('工单|' + r.key);
    check(!s.docs[id] && !s.workOrders[id], '期初工单已经存在');
    const doc = {
      id,
      code: 'PLAN',
      org: job.org,
      date,
      legacyDate: r.date,
      legacyKey: r.key,
      importJob: job.id,
      source: id + '-SOURCE',
      owner: user.name,
      maker: job.maker,
      reviewer: job.reviewer,
      status: '已完成',
      approval: '已批准',
      execution: '期初工单已承接',
      version: 1,
      events: [],
      attachments: [],
      lines: [],
      inputs: [],
      fields: {
        产品: r.item,
        计划数量: r.qty,
        历史完工数量: r.completedQty,
        期初在制数量: r.wipQty,
        生产路线: r.route,
        领用部门: r.department,
        设备: r.equipment || '',
        开始时间: r.plannedStart || '',
        结束时间: r.plannedEnd || '',
        承接依据: r.reason
      }
    };
    s.docs[id] = doc;
    s.workOrders[id] = {
      route: r.route,
      issued: 0,
      used: 0,
      output: r.wipQty,
      material: 0,
      expense: 0,
      returned: 0,
      materialLots: [],
      opening: {
        source: doc.source,
        period: job.period,
        date,
        planned: r.qty,
        completed: r.completedQty,
        wip: r.wipQty,
        used: 0
      }
    };
    if (r.equipment)
      s.reservations.push({
        id: id + '-RESERVATION',
        order: id,
        equipment: r.equipment,
        start: r.plannedStart,
        end: r.plannedEnd,
        status: '期初预约',
        source: doc.source
      });
  }
  for (const r of rows.filter(r => r.kind === '生产材料')) {
    const id = ids.get('生产材料|' + r.key),
      order = ids.get('工单|' + r.order),
      w = s.workOrders[order],
      batch = id + '-BATCH';
    check(w, '生产材料缺少期初工单');
    const b = {
      id: batch,
      org: job.org,
      date,
      source: id + '-SOURCE',
      importJob: job.id,
      legacyKey: r.key,
      batchNo: r.batch,
      item: r.item,
      qty: 0,
      cost: 0,
      unit: 'kg',
      location: r.location,
      owner: r.owner,
      quality: r.quality,
      account: r.account,
      freeze: 0,
      openingProduction: true,
      expires: r.expires,
      purpose: r.purpose
    };
    s.batches.push(b);
    s.openingStocks.push(copy(b));
    const lot = {
      id,
      source: id + '-SOURCE',
      line: r.key,
      batch,
      item: r.item,
      qty: r.qty,
      amount: r.amount,
      initialAmount: r.amount,
      used: r.usedQty,
      usedValue: r.usedAmount,
      returned: 0,
      returnedValue: 0,
      period: job.period,
      date,
      importJob: job.id,
      org: job.org,
      opening: true,
      uses: r.usedQty
        ? [{source: id + '-OPEN-USE', qty: r.usedQty, amount: r.usedAmount, period: job.period, date, opening: true}]
        : [],
      returns: [],
      adjustments: []
    };
    w.materialLots.push(lot);
    w.issued = quantity(w.issued + r.qty);
    w.used = quantity(w.used + r.usedQty);
    w.opening.used = quantity(w.opening.used + r.usedQty);
    w.material += r.amount;
    s.docs[order].inputs.push({source: lot.source, batch, qty: r.qty, used: r.usedQty});
    s.docs[order].lines.push({id: r.key, item: r.item, batch, unit: 'kg', qty: r.qty, source: lot.source});
    if (r.usedQty) s.genealogy.push({from: batch, to: order, qty: r.usedQty, source: lot.source, opening: true});
  }
  for (const r of rows.filter(r => r.kind === '在制费用')) {
    const id = ids.get('在制费用|' + r.key),
      order = ids.get('工单|' + r.order);
    check(s.workOrders[order], '在制费用缺少期初工单');
    s.costs.push({
      id,
      source: id + '-SOURCE',
      order,
      period: job.period,
      date,
      type: '费用分配',
      element: r.element,
      amount: r.amount,
      department: r.department,
      org: job.org,
      opening: true,
      importJob: job.id
    });
    s.workOrders[order].expense += r.amount;
  }
}
export function openingCompletionBalance(s, order) {
  const w = s.workOrders[order];
  check(w?.opening, '该工单没有期初在制来源');
  const completed = Object.values(s.docs).filter(
    d => d.code === 'FIN' && d.status === '已完成' && d.fields['工单'] === order && d.fields['来源批'] === order
  );
  return quantity(w.opening.wip - completed.reduce((n, d) => n + Number(d.fields['来源数量'] || 0), 0));
}
