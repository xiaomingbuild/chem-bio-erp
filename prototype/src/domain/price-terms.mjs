import {requireThat as check, validDate} from './core.mjs';
import {contractRecord, contractStatus} from './contracts.mjs';
import {samePartnerReference} from './partner-identity.mjs';

export const tierBoundaries = ['含下限不含上限', '含上限不含下限'];
const text = value => String(value ?? '').trim();
const blank = value => text(value) === '';
const micro = value => Math.round(Number(value) * 1e6);
const canonical = value =>
  JSON.stringify(value, (_, entry) =>
    entry && typeof entry === 'object' && !Array.isArray(entry)
      ? Object.fromEntries(
          Object.keys(entry)
            .sort()
            .map(key => [key, entry[key]])
        )
      : entry
  );
const same = (left, right) => canonical(left) === canonical(right);

// GAP-03 / F-PRC-N01: a submitted price version freezes its signed sales contract and explicit tax basis.
export function capturePriceVersionBasis(s, d) {
  if (d.code !== 'PRC') return null;
  const contractId = text(d.fields['合同版本']);
  check(contractId, '请选择已签署生效的销售合同版本');
  const contract = contractRecord(s, contractId),
    effective = validDate(text(d.fields['有效日期']));
  check(
    contract.org === d.org &&
      contract.direction === '销售' &&
      samePartnerReference(contract, d, {leftName: contract.party, rightName: text(d.fields['适用客户'])}),
    '价目合同须为本组织、当前客户的销售合同版本'
  );
  check(
    contractStatus(s, contract, effective) === '有效',
    `合同版本 ${contractId} 在价目生效日 ${effective} 不是有效版本`
  );
  const currency = text(d.fields['币种']),
    exchange = Number(d.fields['汇率']);
  check(
    contract.currency === currency && contract.exchange === exchange,
    '价目币种与汇率须原样承接合同版本，不得静默换汇'
  );
  const product = text(d.fields['产品']),
    priceItems = [...new Set(d.lines.map(line => text(line.item)).filter(Boolean))];
  check(priceItems.length > 0, '价目版本须至少包含一个明确物料');
  const contractLines = contract.lines.filter(line => priceItems.includes(text(line.item)));
  check(contractLines.length > 0, `合同版本 ${contractId} 没有覆盖价目明细物料 ${priceItems.join('、')} 的签署明细`);
  check(
    priceItems.every(item => contractLines.some(line => text(line.item) === item)),
    `合同版本 ${contractId} 未覆盖全部价目明细物料`
  );
  const basis = text(d.fields['价税口径']),
    rate = Number(d.fields['适用税率']),
    source = text(d.fields['税率来源']);
  check(['含税', '不含税'].includes(basis), '请选择明确的价税口径（含税或不含税）');
  check(
    text(d.fields['适用税率']) !== '' && Number.isFinite(rate) && rate >= 0 && rate <= 100,
    '适用税率须为 0 到 100 的明确数字'
  );
  check(source, '请填写适用税率来源');
  check(
    contractLines.every(line => Number(line.tax) === rate),
    `适用税率 ${rate}% 与合同产品 ${product} 的签署税率不一致`
  );
  const content = {
    contract: {
      id: contract.id,
      key: contract.key,
      number: contract.number,
      name: contract.name,
      version: contract.version,
      previous: contract.previous || null,
      signedContent: contract.signedContent
    },
    product,
    items: priceItems,
    customer: contract.party,
    partnerId: contract.partnerId || d.partnerId || null,
    effectiveDate: effective,
    taxBasis: basis,
    taxRate: rate,
    taxSource: source,
    currency,
    exchange
  };
  const reference = {...content, fingerprint: canonical(content)};
  d.priceBasisReference = reference;
  return reference;
}

export function requirePriceVersionBasis(s, d) {
  if (d.code !== 'PRC') return null;
  const stored = d.priceBasisReference,
    snapshot = d.snapshot?.priceBasisReference;
  check(stored && snapshot, '价格版本缺少送审时冻结的合同及价税依据，须退回重新送审');
  const probe = structuredClone(d);
  delete probe.priceBasisReference;
  const current = capturePriceVersionBasis(s, probe);
  check(
    same(stored, current) && same(snapshot, stored),
    '价格版本的合同、税币口径或税率来源已偏离送审依据，须退回重新送审'
  );
  return stored;
}

// F-PRC-N03: a deduction tier names its indicator and both bounds; within one material and indicator the tiers use one
// boundary convention and do not overlap, so an indicator value falls into at most one tier and the same quantity is
// never deducted twice for the same indicator. A deduction never exceeds the line's base price and, when the price
// version sets one, the deduction cap. The numbers, conventions and the cap are the enterprise's terms: nothing is
// preset, gaps between tiers are shown as 无扣补 rather than blocked.
export function trialPriceTerms(d) {
  const groups = new Map(),
    prices = new Map();
  for (const [index, line] of d.lines.entries()) {
    const row = `第${index + 1}行`,
      item = text(line.item),
      indicator = text(line.index),
      base = Number(line.price),
      adjust = blank(line.adjust) ? 0 : Number(line.adjust);
    check(item, `${row}：请选择物料`);
    check(Number.isFinite(base) && base >= 0, `${row}：基础单价须为非负数字`);
    if (prices.has(item))
      check(micro(prices.get(item)) === micro(base), `${row}：同一物料在一个价格版本内的基础单价须一致`);
    prices.set(item, base);
    check(Number.isFinite(adjust) && adjust >= 0, `${row}：扣补价须为非负数字`);
    if (blank(line.low) && blank(line.high) && !adjust) continue;
    check(indicator, `${row}：扣补区间须注明指标`);
    check(
      !blank(line.low) && !blank(line.high) && Number.isFinite(Number(line.low)) && Number.isFinite(Number(line.high)),
      `${row}：请填写区间下限和上限`
    );
    check(Number(line.low) < Number(line.high), `${row}：区间下限须小于上限`);
    check(tierBoundaries.includes(line.boundary), `${row}：请选择区间归属（含下限或含上限）`);
    check(micro(adjust) <= micro(base), `${row}：扣补价 ${adjust} 超过该行基础单价 ${base}`);
    const key = JSON.stringify([item, indicator]);
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push({
      line: line.id,
      row: index + 1,
      item,
      indicator,
      low: Number(line.low),
      high: Number(line.high),
      boundary: line.boundary,
      adjust,
      price: base
    });
  }
  const capText = text(d.fields['扣减上限']),
    cap = capText === '' ? null : Number(capText);
  if (cap !== null) check(Number.isFinite(cap) && cap >= 0, '扣减上限须为非负数字；不另设上限请留空');
  const rows = [],
    gaps = [],
    worst = new Map();
  for (const tiers of groups.values()) {
    const sorted = [...tiers].sort((a, b) => a.low - b.low || a.high - b.high),
      label = sorted[0].item + ' · ' + sorted[0].indicator;
    check(
      new Set(sorted.map(tier => tier.boundary)).size === 1,
      `${label}：同一指标的区间归属须一致，否则边界值无法唯一归属`
    );
    for (let i = 1; i < sorted.length; i++) {
      const previous = sorted[i - 1],
        next = sorted[i];
      check(
        next.low >= previous.high,
        `第${previous.row}行与第${next.row}行：${label} 的区间重叠，同一指标值会被重复扣减`
      );
      if (next.low > previous.high)
        gaps.push({item: next.item, indicator: next.indicator, low: previous.high, high: next.low});
    }
    const contains = (tier, value) =>
      tier.boundary === '含下限不含上限'
        ? value >= tier.low && value < tier.high
        : value > tier.low && value <= tier.high;
    for (const tier of sorted) {
      const samples = [tier.low, (tier.low + tier.high) / 2, tier.high].map(value => ({
        value,
        hits: sorted.filter(other => contains(other, value)).map(other => other.line)
      }));
      check(
        samples.every(sample => sample.hits.length <= 1),
        `${label}：边界值命中多个区间`
      );
      rows.push({...tier, net: (micro(tier.price) - micro(tier.adjust)) / 1e6, samples});
    }
    worst.set(sorted[0].item, (worst.get(sorted[0].item) || 0) + Math.max(...sorted.map(tier => micro(tier.adjust))));
  }
  const totals = [...worst].map(([item, total]) => ({item, maxDeduction: total / 1e6, price: prices.get(item), cap}));
  for (const total of totals) {
    check(
      micro(total.maxDeduction) <= micro(total.price),
      `${total.item}：各指标最大扣补合计 ${total.maxDeduction} 超过基础单价 ${total.price}`
    );
    if (cap !== null)
      check(
        micro(total.maxDeduction) <= micro(cap),
        `${total.item}：各指标最大扣补合计 ${total.maxDeduction} 超过扣减上限 ${cap}`
      );
  }
  const fingerprint = JSON.stringify({
    cap: capText,
    lines: d.lines.map(line => [
      line.id,
      line.item,
      line.price,
      line.index,
      line.low,
      line.high,
      line.boundary,
      line.adjust
    ])
  });
  return {fingerprint, cap, rows, gaps, totals};
}
// Approval and publication use the trial frozen at submission.
export function requirePriceTrial(d) {
  check(
    d.priceTrial && trialPriceTerms(d).fingerprint === d.priceTrial.fingerprint,
    '送审后价格条款已变化，须退回重新送审试算'
  );
  return d.priceTrial;
}

const effectiveFrom = record => record.effectiveFrom || record.fields?.['有效日期'];
const sameKey = (record, key) =>
  record.code === 'PRC' &&
  record.org === key.org &&
  record.fields?.['产品'] === key.product &&
  (record.partnerId && key.partnerId
    ? record.partnerId === key.partnerId
    : record.fields?.['适用客户'] === key.customer) &&
  record.fields?.['币种'] === key.currency;
export const priceKey = d => ({
  org: d.org,
  product: d.fields['产品'],
  customer: d.fields['适用客户'],
  partnerId: d.partnerId || null,
  currency: d.fields['币种']
});
const dayBefore = value => new Date(Date.parse(value + 'T00:00:00Z') - 86400000).toISOString().slice(0, 10);

// F-PRC-N06: the price version takes effect on its 有效日期 (not earlier than the publication date, never back-dated
// before the current version) and the open version of the same product, customer and currency ends the day before.
// Old records stay as they are, so orders that referenced them keep their version.
export function publishPriceVersion(s, d, on, publish) {
  const from = validDate(text(d.fields['有效日期']));
  check(from >= on, `价目生效日 ${from} 早于发布业务日期 ${on}；已生效价目不追溯，请退回改为发布日或之后`);
  const prior = (s.published || []).filter(record => sameKey(record, priceKey(d)) && record.status === '有效');
  const latest = prior.map(effectiveFrom).sort().at(-1);
  check(
    !latest || from > latest,
    `同一产品、客户与币种已有 ${latest} 生效的价目版本；新版本生效日须晚于该日期，不能同日并存或插入历史`
  );
  const open = prior.filter(record => !record.effectiveTo);
  for (const record of open) record.effectiveTo = dayBefore(from);
  publish(s, d);
  const record = s.published.at(-1);
  Object.assign(record, {
    effectiveFrom: from,
    effectiveTo: null,
    previousVersions: open.map(row => row.source),
    commercialTerms: structuredClone(d.priceTrial?.rows || []),
    qualityTerms: structuredClone(d.masterReview?.lines || []),
    priceBasis: structuredClone(d.priceBasisReference)
  });
  return record;
}
export function effectivePriceVersions(s, {org, customer, partnerId, currency, product}, on) {
  return (s.published || []).filter(
    record =>
      record.code === 'PRC' &&
      record.status === '有效' &&
      record.org === org &&
      (partnerId && record.partnerId ? record.partnerId === partnerId : record.fields?.['适用客户'] === customer) &&
      record.fields?.['币种'] === currency &&
      (!product || record.fields?.['产品'] === product) &&
      effectiveFrom(record) <= on &&
      (!record.effectiveTo || on <= record.effectiveTo)
  );
}
export function priceVersionChain(s, d) {
  const key = priceKey(d);
  return (s.published || [])
    .filter(record => sameKey(record, key))
    .map(record => ({
      source: record.source,
      version: record.version,
      effectiveFrom: effectiveFrom(record),
      effectiveTo: record.effectiveTo || null,
      status: record.status
    }))
    .sort((a, b) => String(a.effectiveFrom).localeCompare(String(b.effectiveFrom)));
}

// F-PRC-N06 downstream: a sales order may reference one price version explicitly. Submission checks it is effective on
// the order date for the order's customer, currency and products and freezes it; the order price is never filled or
// overridden from it (automatic price selection and deviation authority are pending policy).
export function validateOrderPriceReference(s, d, {capture = false} = {}) {
  if (d.code !== 'SO') return null;
  const id = text(d.fields['价目版本']);
  if (!id) {
    if (capture) delete d.priceReference;
    return null;
  }
  const record = (s.published || []).filter(row => row.code === 'PRC' && row.source === id).at(-1);
  check(record, `引用的价目版本 ${id} 尚未发布`);
  check(record.status === '有效', `引用的价目版本 ${id} 已停用，不能用于新订单`);
  check(
    record.org === d.org &&
      samePartnerReference(record, d, {leftName: record.fields['适用客户'], rightName: d.fields['客户']}) &&
      record.fields['币种'] === d.fields['币种'],
    '引用的价目版本与订单客户、币种或组织不一致'
  );
  const basis = record.priceBasis;
  check(basis, '引用的价目版本缺少已冻结的合同及价税依据，不能用于新订单');
  check(d.fields['合同版本'] === basis.contract.id, '订单合同版本与价目冻结的合同依据不一致');
  check(
    d.fields['币种'] === basis.currency && Number(d.fields['汇率']) === basis.exchange,
    '订单币种或汇率与价目冻结依据不一致，不得静默换汇'
  );
  check(
    d.lines.some(line => line.item === record.fields['产品']),
    `引用价目的产品 ${record.fields['产品']} 不在本订单明细中`
  );
  for (const line of d.lines.filter(line => line.item === record.fields['产品']))
    check(Number(line.tax || 0) === basis.taxRate, `订单产品 ${line.item} 税率与价目冻结税率 ${basis.taxRate}% 不一致`);
  check(
    effectiveFrom(record) <= d.date && (!record.effectiveTo || d.date <= record.effectiveTo),
    `引用的价目版本在订单日期 ${d.date} 不在有效期内（${effectiveFrom(record)} 至 ${record.effectiveTo || '持续有效'}），请选择当日有效版本`
  );
  // WP-FIX U2SRC-02: the reference carries the price list's pricing unit (MD-01); a price list without one keeps the earlier shape.
  const reference = {
    document: id,
    version: record.version,
    partnerId: record.partnerId || null,
    product: record.fields['产品'],
    basePrice: record.fields['基础单价'],
    ...(text(record.fields['计价单位']) ? {priceUnit: record.fields['计价单位']} : {}),
    termsVersion: record.fields['条款版本'],
    effectiveFrom: effectiveFrom(record),
    effectiveTo: record.effectiveTo || null,
    priceBasis: structuredClone(basis),
    lines: structuredClone(record.lines || [])
  };
  if (capture) d.priceReference = reference;
  else {
    const submitted = structuredClone(d.priceReference || {}),
      current = structuredClone(reference);
    delete submitted.effectiveTo;
    delete current.effectiveTo;
    check(same(submitted, current), '订单引用的价目版本或合同税币依据已偏离送审版本，请退回重审');
  }
  return reference;
}
