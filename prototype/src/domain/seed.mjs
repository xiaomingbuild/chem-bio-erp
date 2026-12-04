import {
  routeForPlan,
  productionRouteForValidation,
  previewProductionRoute,
  hasProductionRouteContract
} from './production-route.mjs';
// F-SEED-N01/N05/N06/N07: preservation-tube ledger, seed-stage batches and their binding to one fermentation work order.
// Real strains, allowed uses, stage names, test items and limits are enterprise master data; the rows created here are
// rehearsal data marked SIM. Seed batches carry no value (the seed value basis is not confirmed) and post no voucher.
import {requireThat as check, quantity, nextId} from './core.mjs';
import {ruleAt} from './configuration.mjs';
import {inventoryStatus, inventoryMove} from './inventory.mjs';
import {productionRoutes} from './production.mjs';
import {upgradeBootstrapInspectionConfiguration} from './inspection-configuration.mjs';

const SIM_TUBES = 'SIM-演练保藏管台账，非企业正式菌种档案';
const SIM_STANDARD = 'SIM-演练菌种阶段检验标准，检验项目与限度须由企业正式质量标准替换';
// Seed-stage batches wait in the quarantine location of the raw-material store until their stage release.
export const SEED_LOCATION = '待检区 A-02';
export const seedPurpose = order => `种子扩培与接种（限工单 ${order}）`;

export function initializeStrainBank(s) {
  if (Array.isArray(s.seedBank)) return s;
  const org = s.organization;
  s.seedBank = [
    {
      id: 'JZ001',
      strain: '生物多糖A生产菌株',
      generation: 1,
      qty: 10,
      unit: '支',
      location: '菌种保藏库 -80℃',
      expires: '2027-06-30',
      allowedProducts: ['生物多糖A'],
      org,
      status: '可用',
      evidence: SIM_TUBES,
      uses: []
    },
    {
      id: 'JZ002',
      strain: '生物多糖B生产菌株',
      generation: 1,
      qty: 4,
      unit: '支',
      location: '菌种保藏库 -80℃',
      expires: '2027-06-30',
      allowedProducts: ['生物多糖B'],
      org,
      status: '可用',
      evidence: SIM_TUBES,
      uses: []
    }
  ];
  for (const [strain, stage] of [
    ['生物多糖A生产菌株', '摇瓶'],
    ['生物多糖A生产菌株', '一级种子'],
    ['生物多糖B生产菌株', '摇瓶']
  ]) {
    const standard = stage + '-V1',
      key = `${strain}:${standard}:V1`;
    const existing = (s.configuration || []).find(r => r.type === 'inspection' && r.key === key && r.org === org);
    if (existing) {
      upgradeBootstrapInspectionConfiguration(existing);
      continue;
    }
    s.configuration.push(
      upgradeBootstrapInspectionConfiguration({
        id: nextId(s, 'CFG'),
        type: 'inspection',
        key,
        name: `${strain}${stage}阶段检验（演练）`,
        org,
        version: 1,
        status: '有效',
        effective: '2026-01-01',
        maker: 'u5',
        reviewer: 'u2',
        publisher: 'u5',
        evidence: SIM_STANDARD,
        history: [],
        content: {
          item: strain,
          standard,
          methodVersion: 'V1',
          stage,
          tests: [{item: '活菌数', method: '平板计数法', low: 1, high: 100, unit: '10^8 CFU/mL'}]
        }
      })
    );
  }
  return s;
}
export function seedRoute(plan) {
  return routeForPlan(plan);
}
// A line source is either a preservation tube of the ledger or a seed-stage batch of an earlier stage.
export function seedSource(s, id, org) {
  const tube = (s.seedBank || []).find(row => row.id === id && row.org === org);
  if (tube) return {kind: 'tube', id: tube.id, tube, strain: tube.strain, generation: Number(tube.generation)};
  const batch = s.batches.find(row => row.id === id && row.org === org && row.seed);
  if (batch)
    return {kind: 'batch', id: batch.id, batch, strain: batch.seed.strain, generation: Number(batch.seed.generation)};
  return null;
}
// The controlled stage standard of a strain and stage, if the quality department has published one.
export function seedStageStandard(s, strain, stage, on, org) {
  const keys = [
    ...new Set(
      (s.configuration || [])
        .filter(r => r.type === 'inspection' && r.content?.item === strain && r.content?.stage === stage)
        .map(r => r.key)
    )
  ];
  return keys.map(key => ruleAt(s, 'inspection', key, on, org)).find(rule => rule?.content?.stage === stage) || null;
}
// Seed batches that may serve a work order: prepared for it (stage batches and their line-side returns).
export function seedLotsFor(s, order) {
  return s.batches.filter(b => b.seed?.workOrder === order);
}

// F-SEED-N01 → N03: the request is bound to an approved fermentation order, the strain's tube allows the order's product,
// generations follow their source and stay within the published rule, tubes are valid and parent stages released.
// Run at submission, approval and execution; at execution the reserved quantity of other requests is no longer counted.
export function validateSeedRequest(s, d, {executing = false} = {}) {
  const x = d.fields || {},
    order = String(x['工单'] || '').trim();
  check(order, '菌种取用须绑定发酵路线工单，请从已批准的生产计划发起或选择工单');
  const plan = s.docs[order];
  check(
    plan?.code === 'PLAN' && ['已批准', '已完成'].includes(plan.status) && plan.org === d.org,
    '菌种取用须绑定本组织已批准或已下达的生产计划'
  );
  const route =
    hasProductionRouteContract(s, d) && ['草稿', '已退回'].includes(d.status)
      ? previewProductionRoute(s, d)?.definition
      : hasProductionRouteContract(s, d)
        ? productionRouteForValidation(s, d)
        : seedRoute(plan);
  check(
    route?.needsSeed,
    `工单 ${order} 的生产路线「${plan.fields['生产路线'] || '未定'}」不启用菌种取用；仅发酵路线办理`
  );
  if (d.sourceSnapshot?.plan === order)
    check(d.sourceSnapshot.product === plan.fields['产品'], '来源计划的产品已变化，请重新从计划发起菌种取用');
  const product = plan.fields['产品'],
    strain = String(x['菌株'] || '').trim(),
    stage = String(x['阶段'] || '').trim(),
    generation = Number(x['代次']);
  check(strain && stage, '请填写菌株和阶段');
  check(Number.isInteger(generation) && generation > 0, '代次须为正整数');
  const rule = ruleAt(s, 'seed', 'default', d.date, d.org);
  check(rule && generation <= Number(rule.content.maxGeneration), '菌种代次超过当前有效规则');
  check((d.lines || []).length > 0, '请添加取用来源与目标种子批');
  const tubes = new Map(),
    targets = new Set();
  for (const [index, line] of d.lines.entries()) {
    const row = `第${index + 1}行：`,
      qty = quantity(line.qty),
      target = String(line.target || '').trim();
    check(qty > 0, row + '取用数量须大于零');
    check(target, row + '请填写目标种子批');
    check(!targets.has(target), row + '目标种子批在本单内重复');
    targets.add(target);
    check(!s.batches.some(b => b.id === target), row + '目标种子批号已存在，请使用新的批号');
    check(
      !Object.values(s.docs).some(
        other =>
          other.id !== d.id &&
          other.code === 'SEED' &&
          ['待审核', '已批准'].includes(other.status) &&
          other.lines.some(l => l.target === target)
      ),
      row + '目标种子批号已被其他在办的菌种取用使用'
    );
    const source = seedSource(s, line.source, d.org);
    check(source, row + '取用来源须为本组织的保藏管或种子阶段批');
    check(source.strain === strain, row + `取用来源 ${source.id} 的菌株为「${source.strain}」，与申请菌株不一致`);
    check(
      source.generation + 1 === generation,
      row + `取用来源 ${source.id} 为第 ${source.generation} 代，本次产出应为第 ${source.generation + 1} 代`
    );
    if (source.kind === 'tube') {
      const tube = source.tube;
      check(String(tube.expires || '') >= d.date, row + `保藏管 ${tube.id} 已于 ${tube.expires} 过期`);
      check(
        (tube.allowedProducts || []).includes(product),
        row + `保藏管 ${tube.id} 未登记可用于产品「${product}」的允许用途`
      );
      tubes.set(tube.id, quantity((tubes.get(tube.id) || 0) + qty));
    } else {
      const parent = source.batch;
      check(
        parent.seed.workOrder === order,
        row + `父阶段批 ${parent.id} 已绑定工单 ${parent.seed.workOrder}，不能用于其他工单`
      );
      check(
        inventoryStatus(s, parent, undefined, d.date).available >= qty,
        row + `父阶段批 ${parent.id} 未放行或可用量不足；不合格或待检种子不得进入下阶段`
      );
    }
  }
  for (const [id, qty] of tubes) {
    const tube = s.seedBank.find(row => row.id === id);
    const reserved = executing
      ? 0
      : Object.values(s.docs)
          .filter(other => other.id !== d.id && other.code === 'SEED' && ['待审核', '已批准'].includes(other.status))
          .flatMap(other => other.lines)
          .filter(l => l.source === id)
          .reduce((n, l) => n + Number(l.qty || 0), 0);
    check(
      quantity(qty + reserved) <= quantity(tube.qty),
      `保藏管 ${id} 余量 ${tube.qty} ${tube.unit || '支'}，已被其他在办取用占用 ${quantity(reserved)}，不足本次取用 ${qty}`
    );
  }
  if (hasProductionRouteContract(s, d)) productionRouteForValidation(s, d);
  return {plan, route, rule, product};
}
// F-SEED-N05: one execution deducts each tube once, moves parent stages, creates one stage batch per line with an
// append-only genealogy edge and derives one stage inspection per batch (F-SEED-N06). Runs inside the command clone,
// so any failed line leaves no tube, batch or genealogy change.
export function executeSeedUse(s, d, {addBatch, deriveInspection}) {
  const {rule} = validateSeedRequest(s, d, {executing: true});
  const x = d.fields,
    order = x['工单'],
    strain = x['菌株'],
    stage = x['阶段'],
    generation = Number(x['代次']);
  for (const [index, line] of d.lines.entries()) check(quantity(line.output) > 0, `第${index + 1}行：请填写实际产出量`);
  const standard = seedStageStandard(s, strain, stage, d.date, d.org),
    results = [];
  for (const line of d.lines) {
    const source = seedSource(s, line.source, d.org),
      qty = quantity(line.qty),
      output = quantity(line.output);
    if (source.kind === 'tube') {
      const tube = source.tube;
      tube.qty = quantity(tube.qty - qty);
      tube.uses.push({document: d.id, line: line.id, qty, date: d.date, workOrder: order});
      if (!tube.qty) tube.status = '已消费';
    } else inventoryMove(s, d, source.batch, -qty, '菌种转移');
    const batch = addBatch(s, d, String(line.target).trim(), strain, output, SEED_LOCATION, source.id);
    batch.seed = {
      strain,
      stage,
      generation,
      workOrder: order,
      document: d.id,
      line: line.id,
      parent: source.id,
      parentKind: source.kind === 'tube' ? '保藏管' : '父阶段批',
      parentQty: qty
    };
    batch.purpose = seedPurpose(order);
    line.batch = batch.id;
    const inspection = deriveInspection(batch, standard);
    results.push({line: line.id, source: source.id, qty, batch: batch.id, output, inspection: inspection.id});
  }
  d.ruleVersion = rule.id;
  d.seedResult = {workOrder: order, strain, stage, generation, standard: standard?.id || '', lines: results};
  return results;
}
