import {routeStepKeys} from './post-authorization.mjs'; // WP-FIX F8b
import {audit, copy, quantity, requireThat as check, validDate} from './core.mjs';
import {
  configurationFingerprint,
  configurationSnapshot,
  quantityFactor,
  resolveConfiguration,
  stableConfigurationValue as stable
} from './configuration-rules.mjs';
import {snapshotUnits} from './snapshot-units.mjs';
import {inactiveMaster} from './master-references.mjs';
import {validateOutsourcingTask} from './outsourcing.mjs';
import {awardLine} from './sourcing.mjs';
import {materialBaseUnit} from './master-data-configuration.mjs';

const text = value => typeof value === 'string' && value.trim() === value && value.length > 0;
const amount = value => {
  const n = Number(value);
  check(Number.isFinite(n) && n >= 0, '价格、成本和阈值须为非负数字');
  return n;
};
const same = (a, b) => stable(a) === stable(b);
export const pricePolicyScenarios = ['采购', '销售'];
export const comparisonSources = ['报价', '合同', '价目'];
export const outsourcingOwnership = ['本企业', '受托方', '按具体合同'];
export const outsourcingFeeBases = ['按收回数量', '按发出数量', '固定金额'];
// WP-FIX U2SRC-02 (Q08): the unit the policy reference price is stated in is an enterprise parameter of the policy.
// An undeclared or unconfirmed unit blocks the comparison; the item's base unit is the stock base unit of its material
// master per the unit system (WP-FIX MD-01: kg, or L for a volume-based material).
export const pricePolicyUnitPending = '待企业确认';
function priceUnitFactor(s, item, unit, on, org) {
  if (unit === materialBaseUnit(s, item, org, on)) return 1;
  check(unit !== '袋', '价格政策计价单位不能是袋：袋装换算随物料包装规格变化，请选择通用计量单位');
  try {
    return quantityFactor(s, item, unit, on, org).factor;
  } catch {
    check(false, `价格政策计价单位 ${unit} 没有有效的计量换算规则`);
  }
}
export function pricePolicyUnit(c) {
  check(
    text(c?.priceUnit) && c.priceUnit !== pricePolicyUnitPending,
    `价格政策的基准价计价单位${pricePolicyUnitPending}，不能比较业务价格；请先在价格政策中维护已确认的计价单位`
  );
  return c.priceUnit;
}

export function validatePricePolicy(s, r) {
  const c = r.content || {};
  check(pricePolicyScenarios.includes(c.scenario) && r.key === c.scenario, '价格例外政策编码须与采购或销售场景一致');
  check(
    Array.isArray(c.comparisonSources) &&
      c.comparisonSources.length > 0 &&
      new Set(c.comparisonSources).size === c.comparisonSources.length &&
      c.comparisonSources.every(value => comparisonSources.includes(value)),
    '请维护不重复的报价比较集合'
  );
  check(c.sameCurrency === true && c.sameTaxBasis === true, '报价比较必须保持同币种及同价税口径');
  check(text(c.costSource) && text(c.costVersion), '毛利成本来源及版本不能为空');
  for (const key of ['maxDeviationPercent', 'minimumMarginPercent']) amount(c[key]);
  check(c.exceptionReasonRequired === true, '价格或毛利例外必须填写理由');
  check(text(c.approvalRoute), '价格例外须引用独立审批路由');
  const route = resolveConfiguration(s, {type: 'approval', key: c.approvalRoute, org: r.org, date: r.effective});
  check(route.ok && routeStepKeys(route.rule.content).length, '价格例外审批路由不存在、冲突或尚未生效'); // WP-FIX ORG-02: posts or historical accounts
  check(text(c.basis), '价格例外政策须填写业务依据');
  if (c.priceUnit !== undefined && c.priceUnit !== pricePolicyUnitPending) {
    check(text(c.priceUnit), '价格政策计价单位不能为空');
    priceUnitFactor(s, '*', c.priceUnit, r.effective, r.org);
  }
  return true;
}

export function validateOutsourcingTerms(s, r) {
  const c = r.content || {};
  check(text(c.process) && r.key === c.process, '委外条款编码须与适用工序一致');
  check(
    Array.isArray(c.trustees) &&
      c.trustees.length > 0 &&
      new Set(c.trustees).size === c.trustees.length &&
      c.trustees.every(text),
    '委外模板须明确受托方范围'
  );
  check(
    outsourcingOwnership.includes(c.materialOwnership) && outsourcingOwnership.includes(c.byproductOwnership),
    '委外模板须明确材料及副产归属'
  );
  check(text(c.residualHandling), '委外模板须明确余料处理');
  check(
    outsourcingFeeBases.includes(c.feeBasis) && text(c.feeUnit) && text(c.currency) && text(c.taxBasis),
    '委外模板须明确计费基础、单位、币种及税口径'
  );
  check(text(c.qualityBasis), '委外模板须明确质量验收依据');
  check(text(c.basis), '委外模板须填写批准依据');
  return true;
}

function approvalSource(s, r) {
  const resolved = resolveConfiguration(s, {
    type: 'approval',
    key: r.content.approvalRoute,
    org: r.org,
    date: r.effective
  });
  check(resolved.ok, '价格例外审批路由不存在、冲突或已失效');
  const route = resolved.rule;
  return {
    id: route.id,
    key: route.key,
    version: route.version,
    fingerprint: configurationFingerprint(route),
    steps: routeStepKeys(route.content)
  }; // WP-FIX ORG-02: post keys, resolved at submission
}

// WP-FIX MD-01 / U2SRC-02 (Q08, §14.4 U14): a price list base price is stated per the price list's own 计价单位 and is
// converted to the policy unit through the configured unit rules; an undeclared unit is never assumed to be the policy's.
function priceListPrice(s, d, c) {
  const unit = pricePolicyUnit(c),
    own = String(d.fields?.['计价单位'] ?? '').trim(),
    item = d.fields?.['产品'] || d.lines?.[0]?.item || '*';
  check(own, '价目单须填写基础单价的计价单位，不能假定与价格政策计价单位相同（Q08）');
  if (own === unit) return amount(d.fields?.['基础单价']);
  check(own !== '袋', '价目单计价单位不能是袋：袋装换算随物料包装规格变化，请选择通用计量单位');
  return quantity(
    (amount(d.fields?.['基础单价']) / priceUnitFactor(s, item, own, d.date, d.org)) *
      priceUnitFactor(s, item, unit, d.date, d.org)
  );
}
function selectedPrice(s, d, c) {
  if (d.code === 'PRC') return priceListPrice(s, d, c); // WP-FIX MD-01 / U2SRC-02 (Q08): the price list states its own price unit
  if (d.code === 'SRC') {
    const selected = (d.lines || []).filter(line => awardLine(line, d));
    check(selected.length, '推荐供方没有可比较报价');
    return selected.reduce((sum, line) => sum + amount(line.price) + amount(line.freight || 0), 0) / selected.length;
  }
  check((d.lines || []).length, '价格政策校验需要业务明细');
  // Each order line is priced per its own unit and compared per the policy price unit through the configured unit rules.
  const unit = pricePolicyUnit(c),
    factors = orderLineFactors(s, d, unit);
  return (
    d.lines.reduce(
      (sum, line, index) =>
        sum +
        (line.unit === unit
          ? amount(line.price)
          : quantity((amount(line.price) / factors[index]) * priceUnitFactor(s, line.item, unit, d.date, d.org))),
      0
    ) / d.lines.length
  );
}
// kg per business unit of each line that is not already in the policy unit, as submit freezes it: a draft is resolved
// exactly as snapshotUnits will resolve it, so the page preview (where changing a unit clears the factor) matches the
// submit check; a submitted line keeps its frozen factor.
function orderLineFactors(s, d, unit) {
  const pending = d.lines.map(line => line.unit !== unit);
  if (!pending.some(Boolean)) return d.lines.map(() => 1);
  const draft = !d.status || ['草稿', '已退回'].includes(d.status),
    resolved = draft ? {...d, fields: {...d.fields}, lines: copy(d.lines)} : d;
  if (draft) snapshotUnits(s, resolved);
  return resolved.lines.map((line, index) => {
    if (!pending[index]) return 1;
    const label = d.lines[index].id || index + 1;
    check(text(d.lines[index].unit), `明细 ${label} 缺少计量单位，不能按价格政策计价单位比较`);
    const factor = Number(
      line.unitFactor ??
        (draft ? undefined : quantityFactor(s, line.item, line.unit, d.date, d.org, line.packageSpec).factor)
    );
    check(
      Number.isFinite(factor) && factor > 0,
      `明细 ${label} 的计量单位 ${line.unit} 没有有效换算规则，不能按价格政策计价单位比较`
    );
    return factor;
  });
}
function actualComparison(s, d, c) {
  pricePolicyUnit(c);
  const selected = selectedPrice(s, d, c),
    comparedLines =
      d.code === 'PRC' ? [] : (d.lines || []).filter(line => d.code !== 'SRC' || Number.isFinite(Number(line.price)));
  const hasExplicitBasis = comparedLines.some(line => text(line.priceBasis) || Object.hasOwn(line, 'tax'));
  const basis = comparedLines.map(line => {
    if (text(line.priceBasis)) return line.priceBasis;
    if (['PO', 'SO'].includes(d.code) && Object.hasOwn(line, 'tax') && Number.isFinite(Number(line.tax)))
      return `税率:${Number(line.tax)}`;
    if (['PO', 'SO'].includes(d.code) && !hasExplicitBasis) return '既有净价口径';
    return '';
  });
  const source = d.code === 'PRC' ? '价目' : d.code === 'SRC' ? '报价' : d.fields?.['合同版本'] ? '合同' : '价目';
  check(c.comparisonSources.includes(source), `当前${source}不在政策允许的比较来源集合中`);
  check(text(d.fields?.['币种']), '交易币种不能为空，不能伪算比较结果');
  check(
    d.code === 'PRC' || (comparedLines.length > 0 && basis.every(text) && new Set(basis).size === 1),
    '报价价税口径缺失或不一致，不能伪算比较结果'
  );
  let reference = Number(c.referencePrice),
    cost = Number(c.referenceCost);
  if (d.code === 'SRC') {
    const comparable = (d.lines || []).filter(
      line => Number.isFinite(Number(line.price)) && line.priceBasis === basis[0]
    );
    check(comparable.length, '没有同口径可比较报价');
    reference = Math.min(...comparable.map(line => Number(line.price) + Number(line.freight || 0)));
  }
  check(Number.isFinite(reference) && reference >= 0, '价格政策缺少可比较基准');
  if (c.scenario === '销售') check(Number.isFinite(cost) && cost >= 0, '销售毛利政策缺少成本基准');
  const deviation =
    reference === 0 ? (selected === 0 ? 0 : Infinity) : (Math.abs(selected - reference) / reference) * 100;
  const margin =
    c.scenario === '销售'
      ? selected === 0
        ? cost === 0
          ? 0
          : -Infinity
        : ((selected - cost) / selected) * 100
      : null;
  const reasons = [];
  if (deviation > Number(c.maxDeviationPercent))
    reasons.push(`价格偏离 ${deviation.toFixed(2)}% 超过 ${c.maxDeviationPercent}%`);
  if (c.scenario === '销售' && margin < Number(c.minimumMarginPercent))
    reasons.push(`毛利率 ${margin.toFixed(2)}% 低于 ${c.minimumMarginPercent}%`);
  // The unit selected and reference are stated in. An order is converted to the policy unit (selectedPrice). An SRC
  // compares its quotes with each other in the demand-line unit without conversion, so it is labelled with that unit, or
  // with none when its quotes span several units (WP-FIX U2SRC-02 R2, U14). A price list base price is converted from its
  // own 计价单位 to the policy unit (priceListPrice, WP-FIX MD-01).
  const quoteUnits = new Set(comparedLines.map(line => line.unit));
  const priceUnit =
    d.code === 'SRC' ? (quoteUnits.size === 1 && text([...quoteUnits][0]) ? [...quoteUnits][0] : null) : c.priceUnit;
  return {
    source,
    selected,
    reference,
    priceUnit,
    cost: c.scenario === '销售' ? cost : null,
    deviation,
    margin,
    exceptionRequired: reasons.length > 0,
    reasons
  };
}

export function simulatePricePolicy(s, r, sample = {}) {
  validatePricePolicy(s, r);
  const d = {
    code: sample.code || (r.content.scenario === '采购' ? 'PO' : 'SO'),
    fields: {币种: sample.currency || 'CNY', 基础单价: sample.price},
    lines: sample.lines || [
      {
        id: 'L1',
        price: sample.price ?? r.content.referencePrice,
        unit: sample.unit || r.content.priceUnit,
        priceBasis: sample.taxBasis || '不含税',
        freight: sample.freight || 0
      }
    ]
  };
  try {
    const result = actualComparison(s, d, r.content);
    return {
      ok: true,
      ...result,
      description: result.exceptionRequired
        ? '需要价格例外审批：' + result.reasons.join('；')
        : '价格与毛利在政策范围内'
    };
  } catch (error) {
    return {ok: false, description: error.message};
  }
}

function priceContext(d) {
  return {
    type: 'pricePolicy',
    key: d.code === 'SO' || d.code === 'PRC' ? '销售' : '采购',
    org: d.org,
    date: d.date,
    ...(d.lines?.[0]?.item ? {product: d.lines[0].item} : {})
  };
}
export function previewPricePolicy(s, d) {
  if (!['PRC', 'SRC', 'PO', 'SO'].includes(d.code)) return null;
  const resolved = resolveConfiguration(s, priceContext(d));
  check(resolved.ok, resolved.message);
  validatePricePolicy(s, resolved.rule);
  const evaluation = actualComparison(s, d, resolved.rule.content),
    route = approvalSource(s, resolved.rule);
  return {
    contractVersion: 1,
    document: d.id,
    context: priceContext(d),
    policy: resolved.source,
    evaluation,
    approvalRoute: route,
    fingerprint: stable({
      document: d.id,
      context: priceContext(d),
      policy: resolved.source,
      evaluation,
      approvalRoute: route
    })
  };
}
export function capturePricePolicy(s, d) {
  if (!['PRC', 'SRC', 'PO', 'SO'].includes(d.code)) return null;
  const current = previewPricePolicy(s, d);
  check(d.pricePolicyPreview, '提交前须运行价格与毛利政策试算');
  check(same(d.pricePolicyPreview, current), '价格政策或业务价格已变化，请重新试算');
  if (current.evaluation.exceptionRequired)
    check(text(d.commercialExceptionReason), '价格或毛利超出政策范围，须填写例外理由');
  d.pricePolicyReference = copy(current);
  return current;
}
export function requirePricePolicy(s, d) {
  if (!['PRC', 'SRC', 'PO', 'SO'].includes(d.code) || !d.pricePolicyReference) return null;
  check(same(d.pricePolicyReference, d.snapshot?.pricePolicyReference), '价格政策引用未冻结在送审快照');
  const current = previewPricePolicy(s, d);
  check(same(current, d.pricePolicyReference), '价格政策、比较口径或业务价格已变化');
  if (current.evaluation.exceptionRequired)
    check(
      text(d.commercialExceptionReason) && d.snapshot?.commercialExceptionReason === d.commercialExceptionReason,
      '价格例外理由缺失或已变化'
    );
  return copy(current);
}
export function pricePolicyApprovalSteps(reference) {
  return reference?.evaluation?.exceptionRequired ? copy(reference.approvalRoute.steps) : [];
}

export function simulateOutsourcingTerms(s, r, sample = {}) {
  validateOutsourcingTerms(s, r);
  const trustee = sample.trustee || r.content.trustees[0];
  return {
    ok: r.content.trustees.includes(trustee),
    description: r.content.trustees.includes(trustee)
      ? `${r.content.process} · ${trustee} · ${r.content.feeBasis} · ${r.content.currency}/${r.content.taxBasis}`
      : `受托方 ${trustee} 不在模板范围`
  };
}
export function outsourcingContractPatch(s, r, date) {
  check(
    r.type === 'outsourcingTerms' &&
      r.status === '有效' &&
      r.effective <= validDate(date) &&
      (!r.ended || date < r.ended),
    '委外条款模板在合同日期无效'
  );
  validateOutsourcingTerms(s, r);
  const source = configurationSnapshot(
    s,
    {type: r.type, key: r.key, org: r.org, date, contract: r.scope?.contract},
    configurationFingerprint(r)
  );
  return {
    fields: {
      合同方向: '采购',
      客商: r.content.trustees[0],
      币种: r.content.currency,
      用途: '委外加工',
      质价条款: `${r.content.feeBasis}；${r.content.taxBasis}；余料：${r.content.residualHandling}`
    },
    outsourcingTerms: {contractVersion: 1, source, content: copy(r.content)}
  };
}
export function validateOutsourcingContract(s, d) {
  if (d.code !== 'CTR' || !d.outsourcingTerms) return null;
  const terms = d.outsourcingTerms,
    c = terms.content || {},
    source = terms.source || {};
  check(terms.contractVersion === 1 && source.id && source.version && source.fingerprint, '委外合同缺少已发布模板来源');
  const rule = (s.configuration || []).find(row => row.id === source.id && row.type === 'outsourcingTerms');
  check(
    rule && rule.version === source.version && configurationFingerprint(rule) === source.fingerprint,
    '委外合同的模板来源不存在或来源内容被改写'
  );
  validateOutsourcingTerms(s, {...rule, content: c});
  check(
    c.process === rule.content.process && c.trustees.every(value => rule.content.trustees.includes(value)),
    '具体合同不得改写工序或扩大模板受托方范围'
  );
  check(
    d.fields?.['合同方向'] === '采购' && c.trustees.includes(d.fields?.['客商']),
    '委外合同方向或签约受托方与模板不一致'
  );
  check(d.fields?.['币种'] === c.currency && d.fields?.['用途'] === '委外加工', '委外合同币种或用途与模板不一致');
  return copy(terms);
}
export function requireOutsourcingContract(s, d) {
  if (d.code !== 'CTR' || !d.outsourcingTerms) return null;
  check(same(d.outsourcingTerms, d.snapshot?.outsourcingTerms), '委外合同条款或模板来源已偏离批准版本');
  return validateOutsourcingContract(s, d);
}
function contractTerms(s, id, on) {
  const d = s.docs[id],
    record = (s.contracts || []).find(row => row.id === id),
    current = (s.contracts || [])
      .filter(row => row.key === record?.key && row.effective <= on)
      .sort((a, b) => b.effective.localeCompare(a.effective) || b.version - a.version)[0],
    stopped = (s.contractStops || []).some(row => row.key === record?.key && row.status === '已执行' && row.date <= on);
  check(
    d?.code === 'CTR' &&
      record &&
      d.status === '已完成' &&
      !stopped &&
      record.effective <= on &&
      record.expires >= on &&
      current?.id === record.id,
    '委外加工须引用业务日期有效的已签署具体合同'
  );
  const terms = d.outsourcingTerms || record.outsourcingTerms;
  check(
    terms?.contractVersion === 1 && same(terms, d.snapshot?.outsourcingTerms) && same(terms, record.outsourcingTerms),
    '委外合同条款来源未冻结或已变化'
  );
  return {document: d, record, terms};
}
function outsourcingReference(s, d) {
  if (d.code !== 'OUT') return null;
  const contract = contractTerms(s, d.fields?.['委外合同'], d.date);
  const c = contract.terms.content;
  check(c.process === d.fields['委外工序'], '委外工序与具体合同条款不一致');
  check(c.trustees.includes(d.fields['受托方']), '受托方不在具体委外合同范围');
  check(!inactiveMaster(s, 'BP', '主体名称', d.fields['受托方'], d.org, '供应商'), '委外合同受托方客商档案已停用');
  return {
    contractVersion: 1,
    contract: contract.document.id,
    contractVersionNumber: contract.document.version,
    template: copy(contract.terms.source),
    terms: copy(c),
    trustee: d.fields['受托方'],
    process: d.fields['委外工序']
  };
}
export function captureOutsourcingTerms(s, d) {
  const value = outsourcingReference(s, d);
  if (value) d.outsourcingTermsReference = value;
  return value;
}
export function requireOutsourcingTerms(s, d) {
  if (d.code !== 'OUT' || !d.outsourcingTermsReference) return null;
  check(same(d.outsourcingTermsReference, d.snapshot?.outsourcingTermsReference), '委外条款未冻结在送审快照');
  if (d.trusteeSnapshot || d.snapshot?.trusteeSnapshot) {
    check(same(d.trusteeSnapshot, d.snapshot?.trusteeSnapshot), '受托方资格依据未冻结在送审快照');
    validateOutsourcingTask(s, d, [s.accessDate, d.date].filter(Boolean).sort().at(-1));
  }
  const before = copy(d.outsourcingTermsReference),
    current = outsourcingReference(s, d);
  check(same(before, current), '委外合同、工序或受托方已偏离批准版本');
  return before;
}
export function markCommercialConfigurationContract(s, d, user) {
  if (['PRC', 'SRC', 'PO', 'SO', 'CTR', 'OUT'].includes(d.code)) {
    d.commercialConfigurationContractVersion = 1;
    const e = audit(s, d.id, user, '启用商业配置契约', '新业务按已发布价格政策或委外条款办理');
    e.commercialConfigurationContractVersion = 1;
  }
}
export function hasCommercialConfigurationContract(d) {
  return (
    d?.commercialConfigurationContractVersion === 1 ||
    (d?.events || []).some(event => event.commercialConfigurationContractVersion === 1)
  );
}
