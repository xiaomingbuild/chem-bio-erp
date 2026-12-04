import {quantity, requireThat as check} from './core.mjs';
import {physicalQuantity, quantityFactor, ruleAt} from './configuration-rules.mjs';

// WP-FIX QA-03 / QA-12 (§7.2 EX-02, §7.4, §14.4 U11/U14).
// ① Every input line of a report carries a unit; the unit is converted to the stock base unit (kg) by the configured
//   unit rule and frozen on the line at submission. A unit without a rule is rejected — never read as kg.
// ② Before the input is posted, the weighed quantity of each material is compared with its planned charge: the line's
//   approved planned quantity of this report (计划投料量) when given, otherwise the recipe snapshot of the work order scaled
//   to its 计划数量 by the recipe's 基准产量, less what earlier reports already charged (the work order's approved material
//   quantity only when the recipe has no line for the material; it is the issue ceiling, see U10). A recipe that cannot be
//   scaled is never read 1:1 (§7.1): the weighing is blocked and asks for the approved planned charge of this report.
//   A weighing outside the configured tolerance stops before the input is posted.
// ③ The weighing names a scale whose range covers each weighed line and whose division suits the tolerance.
// Tolerance, division/tolerance ratio and scale range/division are enterprise parameters (§14.3 Q08): they come only
// from published configuration records (weighingTolerance, weighingScale). A missing record or one marked 待企业确认
// blocks the weighing with a message; the demo supplies SIM-labelled records.
export const weighingPending = '待企业确认';
const text = value => String(value ?? '').trim();
const finite = value => value !== '' && value !== null && value !== undefined && Number.isFinite(Number(value));

export function validateWeighingTolerance(r) {
  const c = r.content || {};
  check(text(r.key), '称量容差规则编码须为物料名称，或 * 表示全部物料');
  for (const [key, label, minimum] of [
    ['tolerancePercent', '称量容差 %', 0],
    ['divisionToleranceRatio', '容差与分度比例', 1]
  ]) {
    if (c[key] === weighingPending) continue;
    check(
      finite(c[key]) && Number(c[key]) >= minimum && (key !== 'tolerancePercent' || Number(c[key]) < 100),
      `${label}须为不小于 ${minimum} 的数字，或标记为${weighingPending}`
    );
  }
  check(text(c.basis), '称量容差须填写批准依据');
  return true;
}
export function validateWeighingScale(r) {
  const c = r.content || {};
  check(text(r.key), '秤量程规则编码须为秤号');
  for (const [key, label] of [
    ['minimumKg', '最小称量 kg'],
    ['maximumKg', '最大称量 kg'],
    ['divisionKg', '分度值 kg']
  ]) {
    if (c[key] === weighingPending) continue;
    check(finite(c[key]) && Number(c[key]) >= 0, `${label}须为非负数字，或标记为${weighingPending}`);
  }
  if (![c.minimumKg, c.maximumKg, c.divisionKg].includes(weighingPending))
    check(
      Number(c.maximumKg) > Number(c.minimumKg) && Number(c.divisionKg) > 0,
      '最大称量须大于最小称量，分度值须大于零'
    );
  check(text(c.basis), '秤量程与分度须填写检定或批准依据');
  return true;
}

// Unit snapshot of a report input line (QA-12). Reuses the frozen rule while the line keeps its unit.
export function executionLineUnit(s, d, line) {
  const unit = text(line.unit) || 'kg',
    frozen = line.unitRule && s.configuration?.find(r => r.id === line.unitRule);
  if (
    frozen &&
    frozen.content?.unit === unit &&
    (frozen.content.item === line.item || frozen.content.item === '*') &&
    Number(line.unitFactor) > 0
  )
    return {
      unit,
      factor: Number(line.unitFactor),
      rule: line.unitRule,
      version: line.unitVersion,
      precision: line.unitPrecision ?? 6
    };
  let rule;
  try {
    rule = quantityFactor(s, line.item, unit, d.date, d.org, line.packageSpec);
  } catch (error) {
    check(
      false,
      `投料物料 ${line.item} 的单位「${unit}」没有有效计量换算规则，不能投料报工；请改用已配置单位或先维护计量规则`
    );
  }
  return {unit, factor: rule.factor, rule: rule.rule, version: rule.version, precision: rule.precision};
}
export function snapshotExecutionUnits(s, d) {
  if (d.code !== 'EXEC') return;
  for (const line of d.lines || []) {
    const unit = executionLineUnit(s, d, line);
    Object.assign(line, {
      unit: unit.unit,
      unitFactor: unit.factor,
      unitRule: unit.rule,
      unitVersion: unit.version,
      unitPrecision: unit.precision
    });
  }
}
const kg = (value, unit) => quantity(Number(value || 0) * unit.factor);
// Base quantities (kg) of a report: header quantities are stated in the unit of its lines, so one report uses one unit.
export function executionBaseQuantities(s, d) {
  const units = (d.lines || []).map(line => executionLineUnit(s, d, line));
  check(
    new Set(units.map(unit => unit.unit)).size <= 1,
    '同一报工的投料明细须使用同一计量单位；表头实投、称量数量与工序产出量按该单位登记'
  );
  const unit = units[0] || {unit: 'kg', factor: 1};
  return {
    unit: unit.unit,
    factor: unit.factor,
    qty: kg(d.fields?.['实投数量'], unit),
    weighed: kg(d.fields?.['称量数量'], unit),
    output: kg(d.fields?.['工序产出量'], unit),
    lines: (d.lines || []).map((line, index) => ({
      id: line.id,
      item: line.item,
      batch: line.batch,
      unit: units[index].unit,
      factor: units[index].factor,
      qty: kg(line.qty, units[index]),
      output: kg(line.output, units[index]),
      planned: finite(line.planned) && text(line.planned) !== '' ? kg(line.planned, units[index]) : null
    }))
  };
}

function chargedBefore(w, item, d) {
  return quantity(
    (w.materialLots || [])
      .filter(lot => lot.item === item)
      .flatMap(lot => lot.uses || [])
      .filter(use => use.source !== d.id)
      .reduce((n, use) => n + Number(use.qty || 0), 0)
  );
}
// The recipe snapshot gives a planned charge only when it can be scaled to the work order: both the recipe's 基准产量 and
// the order's 计划数量 are known. The ratio is never assumed (no 1:1 default, §7.1); an unscalable recipe returns
// {qty:null} so the caller blocks and asks for the approved planned charge.
function recipeCharge(s, d, w, plan, item) {
  const lines = (w.recipe?.lines || []).filter(line => line.item === item && finite(line.qty));
  if (!lines.length) return null;
  const baseline = Number(w.recipe?.fields?.['基准产量']),
    planned = Number(plan?.fields?.['计划数量']);
  if (!(baseline > 0 && planned > 0)) return {qty: null};
  return {
    qty: quantity(
      (lines.reduce(
        (n, line) => n + physicalQuantity({...line, unit: line.unit || 'kg'}, s, plan?.date || d.date, d.org),
        0
      ) *
        planned) /
        baseline
    )
  };
}
function approvedCharge(s, d, w, plan, item) {
  const lines = (w.approvedMaterials || []).filter(line => line.item === item);
  return lines.length
    ? quantity(lines.reduce((n, line) => n + physicalQuantity(line, s, plan?.date || d.date, d.org), 0))
    : null;
}

// The weighing check of a report; its result is part of the frozen weighing basis.
export function weighingControl(s, d) {
  const w = s.workOrders?.[d.fields?.['工单']],
    plan = s.docs[d.fields?.['工单']];
  check(w, '工单尚未下达');
  const on = [d.date, String(d.fields?.['称量时间'] || '').slice(0, 10)].filter(Boolean).sort().at(-1);
  const base = executionBaseQuantities(s, d),
    items = [];
  // A seed-stage batch (inoculum) is controlled by its seed transfer record (SEED N07), not by the recipe charge.
  const seed = line => !!s.batches.find(b => b.id === line.batch)?.seed;
  for (const line of base.lines.filter(seed))
    items.push({
      item: line.item,
      batch: line.batch,
      weighed: line.qty,
      planned: null,
      source: '种子批按接种记录控制，不按配方称量容差',
      tolerance: null
    });
  for (const item of [...new Set(base.lines.filter(line => !seed(line)).map(line => line.item))]) {
    const rows = base.lines.filter(line => line.item === item && !seed(line));
    const explicit = rows.filter(line => line.planned !== null);
    check(
      !explicit.length || explicit.length === rows.length,
      `投料物料 ${item} 的计划投料量须逐行填写或全部留空（取配方快照）`
    );
    const weighed = quantity(rows.reduce((n, line) => n + line.qty, 0)),
      before = chargedBefore(w, item, d);
    const approved = approvedCharge(s, d, w, plan, item),
      recipe = recipeCharge(s, d, w, plan, item);
    const unscaled = `工单配方快照缺少基准产量（或工单计划数量），不能按比例确定物料 ${item} 的计划投料量（不按 1:1 默认）`;
    let planned, source;
    if (explicit.length) {
      planned = quantity(explicit.reduce((n, line) => n + line.planned, 0));
      source = '本次报工批准计划量';
      const ceiling = approved ?? recipe?.qty ?? null;
      check(
        approved !== null || !recipe || recipe.qty !== null,
        `${unscaled}，也没有该物料的工单批准用量，无法核对本次计划投料量的上限；请补充配方基准产量或工单批准用量`
      );
      // An order without approved materials or recipe quantities (opening 期初续作 orders) is bounded by its issued, unused line-side stock alone.
      check(
        ceiling === null || quantity(before + planned) <= ceiling,
        `投料物料 ${item} 的本次计划投料量 ${planned} kg 加已投 ${before} kg 超过工单批准用量${ceiling === null ? '（工单没有该物料的批准用量）' : ' ' + ceiling + ' kg'}`
      );
    } else {
      check(
        !recipe || recipe.qty !== null,
        `${unscaled}；请在报工明细填写经批准的本次计划投料量，或先补充配方基准产量`
      );
      const charge = recipe ? recipe.qty : approved;
      check(charge !== null, `投料物料 ${item} 在工单配方快照中没有计划量；请在报工明细填写经批准的本次计划投料量`);
      planned = quantity(charge - before);
      source = recipe ? '配方快照按工单计划数量折算（扣除本工单已投）' : '工单批准用量（扣除本工单已投）';
      check(
        planned > 0,
        `投料物料 ${item} 按${recipe ? '配方快照' : '工单批准用量'}已无计划投料余量（计划 ${charge} kg，已投 ${before} kg）；继续投料须填写经批准的本次计划投料量或先办理配方修订`
      );
    }
    const rule =
      ruleAt(s, 'weighingTolerance', item, on, d.org, {product: item}) ||
      ruleAt(s, 'weighingTolerance', '*', on, d.org, {product: item});
    check(rule, `物料 ${item} 没有已发布的称量容差（${weighingPending}，Q08），不能完成投前称量判定`);
    check(
      rule.content.tolerancePercent !== weighingPending && rule.content.divisionToleranceRatio !== weighingPending,
      `称量容差规则 ${rule.id} 的容差或分度比例${weighingPending}（Q08），不能完成投前称量判定`
    );
    const tolerance = quantity((planned * Number(rule.content.tolerancePercent)) / 100);
    items.push({
      item,
      weighed,
      planned,
      source,
      tolerancePercent: Number(rule.content.tolerancePercent),
      tolerance,
      divisionToleranceRatio: Number(rule.content.divisionToleranceRatio),
      rule: {id: rule.id, version: rule.version},
      deviation: quantity(weighed - planned)
    });
  }
  const id = text(d.fields?.['秤号']),
    scaleRule = id && ruleAt(s, 'weighingScale', id, on, d.org);
  check(
    scaleRule,
    `秤 ${id || '（未填写）'} 没有已发布的量程与分度（${weighingPending}，Q08），称量结果不能作为投料依据`
  );
  const c = scaleRule.content;
  check(
    ![c.minimumKg, c.maximumKg, c.divisionKg].includes(weighingPending),
    `秤 ${id} 的量程或分度${weighingPending}（Q08），称量结果不能作为投料依据`
  );
  const scale = {
    id,
    minimum: Number(c.minimumKg),
    maximum: Number(c.maximumKg),
    division: Number(c.divisionKg),
    unit: 'kg',
    rule: scaleRule.id,
    version: scaleRule.version
  };
  for (const line of base.lines)
    check(
      line.qty >= scale.minimum && line.qty <= scale.maximum,
      `称量 ${line.qty} kg 超出秤 ${id} 的量程 ${scale.minimum}–${scale.maximum} kg，请改用适配的秤`
    );
  const controlled = items.filter(row => row.tolerance !== null);
  const tolerance = controlled.length ? Math.min(...controlled.map(row => row.tolerance)) : null,
    ratio = controlled.length ? Math.max(...controlled.map(row => row.divisionToleranceRatio)) : null;
  if (controlled.length)
    check(
      quantity(scale.division * ratio) <= tolerance,
      `秤 ${id} 分度 ${scale.division} kg 与称量容差 ${tolerance} kg 不适配（须满足 分度×${ratio} ≤ 容差），请改用精度适配的秤`
    );
  for (const row of controlled)
    check(
      Math.abs(row.deviation) <= row.tolerance,
      `称量超差：物料 ${row.item} 计划量 ${row.planned} kg（${row.source}），容差 ±${row.tolerance} kg，实称 ${row.weighed} kg；投料前须调整称量，或按偏差退回处理，不能投入`
    );
  return {unit: base.unit, scale, tolerance, divisionToleranceRatio: ratio, items};
}
