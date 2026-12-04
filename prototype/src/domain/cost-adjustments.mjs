import {requireThat as check, cents, quantity, allocate, periodOf, journal, nextId, copy} from './core.mjs';
import {distributeFinishedValue, finishedAllocations, periodCostOutputs} from './production.mjs';
import {stockSnapshot, recordStockChanges} from './inventory.mjs';
import {outputClassificationSnapshot, requireFrozenOutputPolicy} from './output-classification.mjs';

export function jointSource(s, order, period) {
  const run = s.costRuns.filter(r => r.order === order && r.period <= period && r.status === '已确认').at(-1);
  check(run, '先确认来源工单的完工成本');
  // WP-FIX CST-01: only this period's outputs and value are re-allocated; batches completed in earlier periods stay frozen.
  const own = periodCostOutputs(s, run);
  return {run, total: own.total, outputs: own.outputs};
}
export function jointPlan(s, d, expectedPolicy, on = d.date) {
  const period = periodOf(d.date),
    {run, total, outputs} = jointSource(s, d.fields.工单, period),
    lines = d.lines;
  check(run.org === d.org, '联产成本与工单组织不一致');
  const order = s.docs[d.fields.工单],
    product = order?.fields?.['产品'],
    route = s.workOrders[d.fields.工单]?.route || order?.fields?.['生产路线'];
  const policy = expectedPolicy
    ? requireFrozenOutputPolicy(s, expectedPolicy, on)
    : outputClassificationSnapshot(s, {product, route, date: d.date, org: d.org});
  check(
    policy.classification.context.org === d.org &&
      policy.costing.context.org === d.org &&
      policy.classification.context.product === product &&
      policy.costing.context.product === product &&
      policy.classification.content.product === product &&
      policy.classification.content.route === route,
    '冻结的产出分类策略与来源组织、产品或生产路线不一致'
  );
  check(
    d.fields.分配方法 === policy.costing.content.joint &&
      d.fields.分配方法 === policy.classification.content.allocationMethod,
    '分配方法与有效产出分类及成本规则不一致'
  );
  check(cents(d.fields.联合成本) === total, '联合成本须等于来源已确认完工成本');
  check(
    new Set(lines.map(l => l.batch)).size === lines.length && lines.length === outputs.length,
    '必须逐一列全来源工单的完工批次，不得重复'
  );
  for (const l of lines) {
    const o = outputs.find(o => o.batch === l.batch),
      b = s.batches.find(b => b.id === l.batch);
    check(
      o && b && b.item === l.item && quantity(l.qty) === quantity(o.qty),
      '联产明细须与来源完工批次、物料和产量一致'
    );
    const defined = policy.classification.content.outputs.find(row => row.item === l.item);
    check(defined && defined.classification === l.classification, `产出 ${l.item} 的联副产品分类与批准策略不一致`);
  }
  const recovered = lines.filter(l => l.classification === '副产品').reduce((n, l) => n + cents(l.recovery), 0);
  check(
    recovered >= 0 && recovered <= total && cents(d.fields.回收价值) === recovered,
    '回收价值须等于副产品逐项批准价值，且不超过成本池'
  );
  const primary = lines.filter(l => l.classification === '联产品');
  check(primary.length, '至少保留一个联产品');
  const allocated = allocate(
    total - recovered,
    primary.map(l => (policy.costing.content.joint === '按数量' ? Number(l.qty) : Number(l.qty) * Number(l.price)))
  );
  const current = finishedAllocations(s, run);
  const old = lines.map(l => current.find(x => x.batch === l.batch)?.amount || 0);
  let i = 0;
  return {
    run: run.id,
    rule: policy.costing.id,
    policy: copy(policy),
    total,
    recovered,
    period,
    order: d.fields.工单,
    lines: lines.map((l, index) => ({
      ...copy(l),
      amount: l.classification === '副产品' ? cents(l.recovery) : allocated[i++],
      previous: old[index]
    }))
  };
}
export function confirmJoint(s, d) {
  const plan = jointPlan(s, d, d.jointPolicyReference, [d.date, s.accessDate].filter(Boolean).sort().at(-1)),
    events = [];
  for (const l of plan.lines) {
    const delta = l.amount - l.previous;
    events.push(...distributeFinishedValue(s, [{batch: l.batch, qty: l.qty}], delta, d.id, plan.period));
    const row = d.lines.find(x => x.batch === l.batch);
    row.allocated = l.amount / 100;
  }
  const journalLines = events
    .filter(e => e.amount)
    .map(e => ({
      account: e.account,
      aux: e.destination,
      debit: Math.max(e.amount, 0) / 100,
      credit: Math.max(-e.amount, 0) / 100
    }));
  if (journalLines.length)
    journal(s, {
      source: d.id,
      type: '联产成本重分配',
      date: d.date,
      period: plan.period,
      org: d.org,
      maker: d.maker,
      ruleVersion: plan.rule,
      lines: journalLines
    });
  s.jointAllocations.push({...plan, id: d.id, org: d.org});
  const run = s.costRuns.find(r => r.id === plan.run);
  run.jointDeltas ||= [];
  for (const l of plan.lines) run.jointDeltas.push({source: d.id, batch: l.batch, amount: l.amount - l.previous});
  d.calculation = plan;
  d.financial = '来源完工成本已分配；总成本与往来不变';
  for (const l of plan.lines)
    s.costs.push({
      id: d.id + ':' + l.batch,
      source: d.id,
      order: plan.order,
      period: plan.period,
      org: d.org,
      type: '联产分配结果',
      amount: l.amount,
      destination: l.batch
    });
}
export function confirmLoss(s, d) {
  const x = d.fields,
    source = s.docs[x.处置单],
    b = s.batches.find(b => b.id === x.批次),
    period = periodOf(d.date);
  check(
    source?.code === 'MRB' &&
      source.status === '已完成' &&
      source.fields.处置方式 === '报废' &&
      source.scrapValue != null,
    '请选择已执行报废并保留账面价值的质量处置单'
  );
  check(
    source.org === d.org && source.fields.批次 === b?.id && source.date <= d.date,
    '损耗组织、批次和日期须与处置来源一致'
  );
  check(!(s.lossAdjustments || []).some(r => r.disposition === source.id), '该处置损失已经核算，不能重复调整');
  const book = source.scrapValue,
    salvage = cents(x.残值),
    compensation = cents(x.赔偿),
    net = book - salvage - compensation;
  check(
    cents(x.账面金额) === book && net >= 0 && salvage >= 0 && compensation >= 0,
    '账面金额须等于处置来源；残值和赔偿不得超过原损失'
  );
  check(cents(x.调整金额) === net, '调整金额须等于可核算的净损失');
  check(['正常损失', '非正常损失'].includes(x.损失分类), '请明确正常或非正常损失');
  const before = stockSnapshot(s),
    lines = [];
  for (const [kind, amount] of [
    ['残值', salvage],
    ['赔偿', compensation]
  ])
    if (amount) {
      const claim = {
        id: nextId(s, 'LOSSCLAIM'),
        source: d.id,
        disposition: source.id,
        batch: b.id,
        type: kind,
        amount,
        open: amount,
        org: d.org,
        date: d.date,
        period
      };
      s.lossClaims.push(claim);
      lines.push(
        {account: '122102 损失待收回款', aux: claim.id, debit: amount / 100},
        {account: '6602 管理费用', aux: source.id, credit: amount / 100}
      );
    }
  if (x.损失分类 === '正常损失' && net) {
    check(b.qty > 0, '正常损失须有同批剩余存货承接；无余量请核对分类与来源');
    b.cost += net;
    lines.push(
      {
        account: b.account || (['生物多糖A', '生物多糖B'].includes(b.item) ? '1405 库存商品' : '1403 原材料'),
        aux: b.id,
        debit: net / 100
      },
      {account: '6602 管理费用', aux: source.id, credit: net / 100}
    );
  }
  if (lines.length)
    journal(s, {source: d.id, type: '损耗分类与追偿', date: d.date, period, org: d.org, maker: d.maker, lines});
  const result = {
    id: d.id,
    disposition: source.id,
    batch: b.id,
    org: d.org,
    period,
    book,
    salvage,
    compensation,
    net,
    classification: x.损失分类
  };
  s.lossAdjustments.push(result);
  d.calculation = result;
  d.financial = x.损失分类 === '正常损失' ? '正常净损失分配至剩余存货' : '非正常净损失保留期间费用';
  recordStockChanges(s, before, {source: d.id, period, org: d.org});
}
