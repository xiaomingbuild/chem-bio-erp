import {
  copy,
  requireThat as check,
  quantity,
  allocate,
  nextId,
  journal,
  audit,
  assertPeriod,
  notApprover
} from './core.mjs';
import {ruleAt} from './configuration.mjs';
import {requireAccess} from './authorization.mjs';
import {stockAt, stockSnapshot, recordStockChanges, assertStockValuationPeriod} from './inventory.mjs';
import {adjustOrderMaterial} from './production.mjs';
const sum = (rows, key) => rows.reduce((n, r) => n + Number(r[key] || 0), 0);
export const monthEnd = period =>
  new Date(Date.UTC(Number(period.slice(0, 4)), Number(period.slice(5, 7)), 0)).toISOString().slice(0, 10);
const stockAccount = b => b.account || (['生物多糖A', '生物多糖B'].includes(b.item) ? '1405 库存商品' : '1403 原材料');

// Period pool = ending owned stock + this period's net material consumption.
// Internal transfers have zero net movement and are not additional receipts.
export function monthlyValuationInputs(s, period, org = s.organization) {
  const targets = stockAt(s, period, org)
    .filter(b => (!b.owner || b.owner === '本法人') && b.qty > 0)
    .map(b => ({
      id: 'stock:' + b.id,
      batch: b.id,
      item: b.item,
      kind: 'stock',
      qty: b.qty,
      amount: b.cost,
      account: stockAccount(b)
    }));
  const handled = new Set();
  for (const [order, w] of Object.entries(s.workOrders))
    if (s.docs[order]?.org === org)
      for (const lot of w.materialLots || []) {
        if (lot.period !== period) continue;
        handled.add(lot.source);
        const adjustments = (lot.adjustments || []).filter(event => !event.period || event.period <= period),
          returns = Array.isArray(lot.returns)
            ? lot.returns.filter(event => !event.period || event.period <= period)
            : null;
        const issuedValue = lot.initialAmount ?? lot.amount - sum(lot.adjustments || [], 'amount'),
          returnedQty = returns ? sum(returns, 'qty') : lot.returned,
          returnedValue = returns ? sum(returns, 'amount') : lot.returnedValue;
        const qty = quantity(lot.qty - returnedQty),
          amount = issuedValue + sum(adjustments, 'amount') - returnedValue;
        if (qty > 0)
          targets.push({
            id: 'lot:' + lot.id,
            source: lot.source,
            order,
            lot: lot.id,
            batch: lot.batch,
            item: lot.item,
            kind: 'order',
            qty,
            amount,
            account: '5001 生产成本'
          });
      }
  const values = (source, batch) =>
    sum(
      s.valueEvents.filter(
        e =>
          e.destination === source &&
          e.kind === 'expense' &&
          e.period <= period &&
          ((!e.batch && !e.originBatch) || e.batch === batch || e.originBatch === batch)
      ),
      'amount'
    );
  for (const d of Object.values(s.docs).filter(
    d => d.org === org && d.code === 'SHIP' && d.status === '已完成' && d.date.slice(0, 7) === period
  )) {
    handled.add(d.id);
    for (const l of d.lines) {
      const returned = (s.salesReturnLines || []).filter(
          r => r.shipment === d.id && r.sourceLine === l.id && r.period <= period
        ),
        qty = quantity(Number(l.qty) * (l.unitFactor || 1) - sum(returned, 'qty'));
      const same = d.lines.filter(r => r.batch === l.batch),
        delta = allocate(
          values(d.id, l.batch),
          same.map(r => Number(r.qty))
        )[same.indexOf(l)];
      if (qty > 0)
        targets.push({
          id: 'ship:' + d.id + ':' + l.id,
          source: d.id,
          line: l.id,
          batch: l.batch,
          item: l.item,
          kind: 'expense',
          qty,
          amount: l.issuedCost + delta - sum(returned, 'cost'),
          account: '6401 主营业务成本'
        });
    }
  }
  for (const r of s.otherStock || [])
    if (r.org === org && r.period === period && r.status === '已执行' && !r.origin) {
      handled.add(r.id);
      const qty = quantity(r.qty - (r.returned || 0));
      if (qty > 0)
        targets.push({
          id: 'other:' + r.id,
          source: r.id,
          batch: r.batch,
          item: r.item,
          kind: 'expense',
          qty,
          amount: r.cost + values(r.id, r.batch) - (r.returnedValue || 0),
          account: '6602 管理费用'
        });
    }
  const groups = new Map();
  for (const e of s.stockValueChanges || [])
    if (e.org === org && e.period === period && !handled.has(e.source)) {
      const key = e.source + ':' + e.item;
      if (!groups.has(key)) groups.set(key, {id: key, source: e.source, item: e.item, qty: 0, amount: 0, changes: []});
      const r = groups.get(key);
      r.qty = quantity(r.qty + e.qty);
      r.amount += e.amount;
      r.changes.push(e);
    }
  for (const g of groups.values())
    if (g.qty < 0) {
      const moves = s.moves.filter(m => m.document === g.source && m.item === g.item),
        d = s.docs[g.source];
      if (
        moves.some(m => m.type === '采购退货') ||
        (s.lossAdjustments || []).some(r => r.disposition === g.source && r.classification === '正常损失')
      )
        continue;
      const amount =
        d?.code === 'OUT'
          ? sum(
              d.lines.filter(l => l.item === g.item),
              'lossValue'
            )
          : -g.amount;
      targets.push({
        id: 'expense:' + g.id,
        source: g.source,
        item: g.item,
        batch: g.changes.find(e => e.qty < 0)?.batch,
        kind: 'expense',
        qty: -g.qty,
        amount: amount + values(g.source, g.changes.find(e => e.qty < 0)?.batch),
        account: '6602 管理费用'
      });
    }
  return [...new Set(targets.map(t => t.item))].sort().flatMap(item => {
    const rule = ruleAt(s, 'costing', 'default', monthEnd(period), org, {product: item, factory: org});
    if (rule?.content.inventory !== '月末加权平均') return [];
    const rows = targets.filter(t => t.item === item),
      qty = quantity(sum(rows, 'qty')),
      amount = sum(rows, 'amount');
    check(amount >= 0 && rows.every(r => r.amount >= 0), '月末计价来源价值异常，请先核对 ' + item);
    const allocations = allocate(
      amount,
      rows.map(r => r.qty)
    );
    return {
      id: item,
      item,
      period,
      org,
      rule: rule.id,
      qty,
      amount,
      unitCost: amount / 100 / qty,
      rows: rows.map((r, i) => ({...r, finalAmount: allocations[i], delta: allocations[i] - r.amount}))
    };
  });
}
export function monthlyValuationStatus(s, period, org = s.organization) {
  try {
    return monthlyValuationInputs(s, period, org).map(p => {
      const last = (s.monthlyValuations || [])
        .filter(r => r.org === org && r.item === p.item && r.period === period && r.status === '已确认')
        .at(-1);
      return {...p, confirmed: last?.id, ready: !!last && last.after === JSON.stringify(p)};
    });
  } catch (e) {
    return [{id: 'error', item: '月末存货计价', ready: false, error: e.message}];
  }
}
export function monthlyValuationAction(state, action, payload, user) {
  const s = copy(state),
    org = payload.org || s.organization;
  user = requireAccess(s, user, action === 'review' ? 'approve' : 'execute', {org}, 'COSTRUN');
  check(!user.warehouses?.length, '月末存货计价需要完整组织范围');
  let run = s.monthlyValuations.find(r => r.id === payload.id);
  if (action === 'trial') {
    check(['经办员', '执行员'].includes(user.role), '需要成本试算权限');
    assertPeriod(s, payload.period);
    const input = monthlyValuationInputs(s, payload.period, org).find(p => p.item === payload.item);
    check(input, '本期没有适用月末加权平均的物料池');
    run = {...input, id: nextId(s, 'MONTHVALUE'), input: JSON.stringify(input), status: '已试算', maker: user.id};
    s.monthlyValuations.push(run);
  } else if (action === 'review') {
    // F-CLOSE-N04: the final inventory valuation is approved by an independent cost reviewer.
    check(run && run.org === org, '月末计价版本不存在');
    check(user.role === '审核员' && user.id !== run.maker, '需要独立成本复核人');
    check(run.status === '已试算' && !run.review, '仅可复核未确认且未复核的试算');
    assertPeriod(s, run.period);
    const current = monthlyValuationInputs(s, run.period, org).find(p => p.item === run.item);
    check(JSON.stringify(current) === run.input, '库存、发出或规则已变化，请重新试算');
    run.review = {reviewer: user.id, input: run.input, reason: payload.reason || '月末计价结果复核一致'};
  } else if (action === 'confirm') {
    check(run && run.org === org, '月末计价版本不存在');
    check(user.role === '执行员', '需要成本执行员确认');
    assertPeriod(s, run.period);
    if (run.status === '已确认') return s;
    check(run.review && run.review.input === run.input, '月末计价结果须经独立成本复核后确认');
    notApprover(run.review.reviewer, user);
    const current = monthlyValuationInputs(s, run.period, org).find(p => p.item === run.item);
    check(JSON.stringify(current) === run.input, '库存、发出或规则已变化，请重新试算');
    const before = stockSnapshot(s),
      events = [];
    for (const r of run.rows) {
      if (!r.delta) continue;
      assertStockValuationPeriod(s, r.batch, run.period);
      if (r.kind === 'stock') {
        s.batches.find(b => b.id === r.batch).cost += r.delta;
        events.push({account: r.account, amount: r.delta, destination: r.batch});
      } else if (r.kind === 'order')
        events.push(
          ...adjustOrderMaterial(s, {
            order: r.order,
            batch: r.batch,
            materialLot: r.lot,
            amount: r.delta,
            source: run.id,
            period: run.period
          })
        );
      else {
        const e = {
          id: nextId(s, 'VAL'),
          source: run.id,
          batch: r.batch,
          line: r.line,
          destination: r.source,
          kind: 'expense',
          account: r.account,
          amount: r.delta,
          period: run.period,
          monthly: true
        };
        s.valueEvents.push(e);
        events.push(e);
      }
    }
    const entries = events
      .filter(e => e.amount)
      .map(e => ({
        account: e.account,
        aux: e.destination,
        debit: Math.max(e.amount, 0) / 100,
        credit: Math.max(-e.amount, 0) / 100
      }));
    if (entries.length)
      run.voucher = journal(s, {
        source: run.id,
        type: '月末加权平均补差',
        date: monthEnd(run.period),
        period: run.period,
        org,
        maker: run.maker,
        ruleVersion: run.rule,
        lines: entries
      }).id;
    recordStockChanges(s, before, {source: run.id, period: run.period, org});
    run.status = '已确认';
    run.executor = user.id;
    run.after = JSON.stringify(monthlyValuationInputs(s, run.period, org).find(p => p.item === run.item));
  } else throw Error('不支持的月末计价动作');
  audit(
    s,
    run.id,
    user,
    {trial: '月末存货计价试算', review: '复核月末存货计价', confirm: '确认月末存货补差'}[action],
    run.item + '；' + run.period
  );
  s.revision++;
  return s;
}
