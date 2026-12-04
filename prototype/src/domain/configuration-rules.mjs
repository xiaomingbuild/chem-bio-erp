// Shared existing helpers extracted without rule or state-schema changes.
import {requireThat as check} from './core-primitives.mjs';
import {quantity, validDate, copy} from './core-primitives.mjs';

// Version 1 consumers must provide their own business context. Legacy ruleAt remains
// a named compatibility adapter; it never fabricates an historical approval.
export const configurationScopeDimensions = [
  'factory',
  'line',
  'resource',
  'product',
  'category',
  'use',
  'market',
  'previousProduct',
  'nextProduct',
  'previousCategory',
  'nextCategory',
  'contract'
];
const normalized = value =>
  Array.isArray(value)
    ? value.map(normalized)
    : value && typeof value === 'object'
      ? Object.fromEntries(
          Object.keys(value)
            .sort()
            .filter(k => value[k] !== undefined)
            .map(k => [k, normalized(value[k])])
        )
      : value;
export const stableConfigurationValue = value => JSON.stringify(normalized(value));
export function configurationFingerprint(r) {
  return stableConfigurationValue(
    Object.fromEntries(
      [
        'id',
        'type',
        'key',
        'name',
        'org',
        'scope',
        'effective',
        'ended',
        'content',
        'evidence',
        'attachments',
        'sourceKind',
        'sourceConfirmed',
        'override',
        'previous',
        'version'
      ].map(k => [k, r[k]])
    )
  );
}
const scopeOf = r => r.scope || {};
const sameScope = (a, b) => stableConfigurationValue(scopeOf(a)) === stableConfigurationValue(scopeOf(b));
const overlaps = (a, b) =>
  configurationScopeDimensions.every(k => !scopeOf(a)[k] || !scopeOf(b)[k] || scopeOf(a)[k] === scopeOf(b)[k]);
const narrower = (child, parent) =>
  configurationScopeDimensions.every(k => !scopeOf(parent)[k] || scopeOf(parent)[k] === scopeOf(child)[k]) &&
  configurationScopeDimensions.some(k => scopeOf(child)[k] && !scopeOf(parent)[k]);
const replaces = (child, parent, rows) => {
  const seen = new Set();
  let current = child;
  while (current?.previous && !seen.has(current.id)) {
    seen.add(current.id);
    if (current.previous === parent.id) return sameScope(child, parent) && child.effective > parent.effective;
    current = rows.find(r => r.id === current.previous);
  }
  return false;
};
const covers = (child, parent) =>
  narrower(child, parent) &&
  child.override?.id === parent.id &&
  child.override?.version === parent.version &&
  !!child.override?.reason?.trim();
const dominates = (child, parent, rows) =>
  replaces(child, parent, rows) ||
  covers(child, parent) ||
  rows.some(base => covers(child, base) && replaces(base, parent, rows));
const blocked = (code, message, extra = {}) => ({ok: false, code, message, ...extra});
export function resolveConfiguration(s, context) {
  const {type, key, org, date} = context || {};
  const missing = ['type', 'key', 'org', 'date'].filter(k => !context?.[k]);
  if (missing.length) return blocked('CONTEXT_INCOMPLETE', '配置解析缺少业务上下文：' + missing.join('、'), {missing});
  try {
    validDate(date);
  } catch {
    return blocked('INVALID_DATE', '配置业务日期无效');
  }
  const all = (s.configuration || []).filter(r => r.type === type && r.key === key && r.org === org);
  const needed = [
    ...new Set(
      all
        .filter(r => r.status === '有效' && r.effective <= date && (!r.ended || date < r.ended))
        .flatMap(r => Object.keys(scopeOf(r)))
        .filter(k => !context[k])
    )
  ];
  if (needed.length)
    return blocked('CONTEXT_INCOMPLETE', '配置解析缺少适用范围：' + needed.join('、'), {missing: needed});
  const matching = all.filter(r =>
    configurationScopeDimensions.every(k => !scopeOf(r)[k] || context[k] === scopeOf(r)[k])
  );
  const forced = matching.filter(
    r =>
      r.retiredAt &&
      r.retiredAt <= date &&
      !matching.some(
        x => x.status === '有效' && x.effective <= date && (!x.ended || date < x.ended) && replaces(x, r, all)
      )
  );
  if (forced.length)
    return blocked('RETIRED', '适用配置已停用，须批准替代版本；不得回落默认配置', {ids: forced.map(r => r.id)});
  const candidates = matching.filter(r => r.status === '有效' && r.effective <= date && (!r.ended || date < r.ended));
  if (!candidates.length)
    return blocked(
      all.length ? 'NOT_EFFECTIVE' : 'MISSING',
      all.length ? '没有已发布且业务日期有效的配置' : '缺少配置，请联系配置维护岗位'
    );
  for (const r of candidates)
    if (
      r.contractVersion === 1 &&
      (!r.approvedFingerprint ||
        !r.publishedFingerprint ||
        r.approvedFingerprint !== configurationFingerprint(r) ||
        r.publishedFingerprint !== configurationFingerprint(r))
    )
      return blocked('APPROVAL_INVALID', '配置内容、范围或依据已变化，原批准已失效', {ids: [r.id]});
  const winners = candidates.filter(
    parent => !candidates.some(child => child.id !== parent.id && dominates(child, parent, all))
  );
  if (winners.length !== 1)
    return blocked('CONFLICT', '命中多个有效配置，请处理范围或版本冲突', {ids: winners.map(r => r.id)});
  const rule = winners[0];
  return {
    ok: true,
    rule,
    source: {
      id: rule.id,
      version: rule.version,
      fingerprint: configurationFingerprint(rule),
      scope: copy(scopeOf(rule)),
      context: copy(context),
      content: copy(rule.content),
      evidence: rule.evidence,
      attachments: copy(rule.attachments || []),
      provenance: rule.contractVersion === 1 ? '批准发布版本' : '历史依据待核对'
    }
  };
}
export function configurationSnapshot(s, context, expectedFingerprint) {
  const result = resolveConfiguration(s, context);
  check(result.ok, result.message);
  check(
    !expectedFingerprint || expectedFingerprint === result.source.fingerprint,
    '配置与最后预览不一致，请重新核对后提交'
  );
  return copy(result.source);
}
export function validateConfigurationOverlap(s, r) {
  const rows = s.configuration || [];
  for (const other of rows) {
    if (
      other.id === r.id ||
      other.status !== '有效' ||
      other.type !== r.type ||
      other.key !== r.key ||
      other.org !== r.org ||
      !overlaps(r, other)
    )
      continue;
    if (
      [r.effective, other.effective].sort().at(-1) >= [r.ended || '9999-12-31', other.ended || '9999-12-31'].sort()[0]
    )
      continue;
    check(
      dominates(r, other, rows) || dominates(other, r, rows),
      '配置范围/日期冲突：' + other.id + '；同范围须关联前版本，细范围须明确覆盖依据'
    );
  }
  if (r.override) {
    const parent = rows.find(x => x.id === r.override.id);
    check(
      parent &&
        parent.org === r.org &&
        parent.type === r.type &&
        parent.key === r.key &&
        parent.status === '有效' &&
        parent.effective <= r.effective &&
        (!parent.ended || r.effective < parent.ended) &&
        !parent.retiredAt &&
        covers(r, parent),
      '覆盖来源或范围无效'
    );
    // Safety restrictions are always inherited. Optional omission cannot weaken a parent.
    for (const key of ['releasedOnly', 'makerCannotReview', 'evidenceRequired', 'reviewRequired'])
      if (parent.content[key] === true) check(r.content[key] === true, '子范围不得放宽关键限制：' + key);
  }
  return true;
}

export function ruleAt(s, type, key, on = '2026-09-30', org = s.organization, context = {}) {
  if (
    (s.configuration || []).some(
      r =>
        r.type === type &&
        r.key === key &&
        r.org === org &&
        (r.contractVersion === 1 || Object.keys(r.scope || {}).length)
    )
  ) {
    const result = resolveConfiguration(s, {...context, type, key, org, date: on});
    if (!result.ok && ['MISSING', 'NOT_EFFECTIVE'].includes(result.code)) return undefined;
    check(result.ok, result.message);
    return result.rule;
  }
  const candidates = (s.configuration || []).filter(
    r =>
      r.type === type &&
      r.key === key &&
      r.status === '有效' &&
      r.effective <= on &&
      (!r.ended || on < r.ended) &&
      (!r.retiredAt || on < r.retiredAt) &&
      r.org === org
  );
  candidates.sort((a, b) => b.effective.localeCompare(a.effective) || b.version - a.version);
  if (candidates.length > 1)
    check(candidates[0].effective !== candidates[1].effective, '同一日期命中多个有效规则，请处理配置冲突');
  return candidates[0];
}

export function packageRules(s, item, on, org) {
  const keys = [
    ...new Set(
      (s.configuration || [])
        .filter(row => row.type === 'unit' && row.content.item === item && row.content.unit === '袋')
        .map(row => row.key)
    )
  ];
  return keys
    .map(key => ruleAt(s, 'unit', key, on, org, {product: item}))
    .filter(rule => rule?.content.item === item && rule.content.unit === '袋');
}

export function quantityFactor(s, item, unit, on, org, packageSpec) {
  const bag = unit === '袋',
    candidates = bag ? packageRules(s, item, on, org) : [];
  const rule = bag
    ? packageSpec
      ? candidates.find(row => (row.content.packageSpec || `${row.content.factor}kg/袋`) === packageSpec)
      : candidates.length === 1
        ? candidates[0]
        : null
    : ruleAt(s, 'unit', `${item}:${unit}`, on, org, {product: item}) ||
      ruleAt(s, 'unit', `*:${unit}`, on, org, {product: item});
  if (bag && candidates.length > 1 && !packageSpec) check(false, `${item}有多种袋装规格，请先选择包装规格`);
  check(rule && Number(rule.content.factor) > 0, `${item}的${unit}没有有效计量换算规则`);
  requireConversionBase(s, item, unit, rule, on, org); // WP-FIX MD-01 (Q08): the rule converts to the item's base unit (kg or L per the unit system)
  return {
    factor: Number(rule.content.factor),
    rule: rule.id,
    version: rule.version,
    precision: Number(rule.content.precision ?? 6),
    packageSpec: bag ? rule.content.packageSpec || `${rule.content.factor}kg/袋` : ''
  };
}

export function physicalQuantity(line, s, on, org) {
  if (line.unitPrecision !== undefined) {
    const scale = 10 ** line.unitPrecision,
      value = Number(line.qty || 0) * scale;
    check(
      Math.abs(value - Math.round(value)) < 0.000001,
      '执行数量超过已批准计量版本允许的小数位：' + line.unitPrecision
    );
  }
  const factor =
    line.unitFactor ??
    (s
      ? quantityFactor(s, line.item, line.unit || 'kg', on, org, line.packageSpec).factor
      : {kg: 1, t: 1000, g: 0.001}[line.unit || 'kg']);
  check(Number.isFinite(factor) && factor > 0, '缺少已确认的物料计量规则');
  return quantity(Number(line.qty || 0) * factor);
}
// WP-04 R0-pre (dependency cycles): moved verbatim from master-data-configuration.mjs and enterprise-parameters.mjs,
// which re-export them. quantityFactor needs requireConversionBase, which itself needs ruleAt: both stay in this module.
const text = value => String(value ?? '').trim();
export const unitSystemKey = 'default';
// The inventory base quantity contract of states saved before a unit system was published (configuration-rules
// quantityFactor before WP-FIX F8a). It is the historical contract of those records, not a default for new ones.
export const legacyInventoryBase = 'kg';
export function unitSystemParameter(s, org, on) {
  return enterpriseParameter(s, 'unitSystem', unitSystemKey, on, org);
}
// The base unit stock of an item is kept in: its published material masters' base unit; for an item without a master the
// unit system's mass base; for a saved state without a unit system the historical kg contract.
export function materialBaseUnit(s, item, org, on) {
  const bases = [
    ...new Set(
      (s.published || [])
        .filter(
          p =>
            p.code === 'MD' && p.status === '有效' && p.fields?.['产品'] === item && (!org || !p.org || p.org === org)
        )
        .map(p => text(p.fields['基本单位']))
        .filter(Boolean)
    )
  ];
  check(bases.length <= 1, `${item} 的已发布物料身份基本单位不一致（${bases.join('、')}），请核对主数据`);
  if (bases.length) return bases[0];
  const system = unitSystemParameter(s, org, on);
  return text(system?.rule?.content?.massBase) || legacyInventoryBase;
}
export function requireConversionBase(s, item, unit, rule, on, org) {
  const base = materialBaseUnit(s, item, org, on);
  check(
    rule.content.base === base,
    `${item} 的基本单位为 ${base}，计量规则 ${rule.content.item}:${unit} 换算到 ${rule.content.base}，单位维度或基本单位不一致；请维护该物料到 ${base} 的换算`
  );
  return base;
}
export {text};
export const enterprisePending = '待企业确认';
const pendingContent = content => Object.values(content || {}).some(value => value === enterprisePending);
export function enterpriseParameter(s, type, key, on, org = s.organization) {
  const rule = ruleAt(s, type, key, on, org);
  if (rule) return pendingContent(rule.content) ? {pending: true, record: rule} : {rule, content: rule.content};
  const record = (s.configuration || []).find(
    row =>
      row.type === type &&
      row.key === key &&
      row.org === org &&
      row.status === enterprisePending &&
      (!row.effective || row.effective <= on)
  );
  return record ? {pending: true, record} : null;
}
