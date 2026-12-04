// WP-FIX F8c (§7 / §7.1 decision of 2026-10-17; enterprise-confirm items Q07, Q10, Q11): finance and cost policies are
// versioned configuration records, never code values. Scope decision of 2026-10-19: this batch delivers the data
// structures and the blocking only. A policy that is missing, marked 待企业确认 or names a mode the prototype has not
// implemented stops the business path with a clear message. The full algorithms (foreign-currency posting and FX
// gain/loss, FIFO issue costing, auxiliary two-step allocation, cutoff withdrawal and reverse close) wait for Q10/Q11.
import {enterpriseParameter, enterprisePending, parameterReference} from './enterprise-parameters.mjs';
import {ruleAt} from './configuration-rules.mjs';
import {requireThat as check} from './core.mjs';

const pendingValue = value => value === enterprisePending;
const oneOf = (value, list, message) => check(pendingValue(value) || list.includes(value), message);
const basisRequired = c => check(String(c.basis || '').trim(), '请填写企业批准依据或待确认说明');

// ---------------------------------------------------------------- SAL-17 currency and exchange-rate policy (Q10/Q11)
// One record per foreign currency (key = the currency code). rateSource: where the rate of a foreign document comes
// from; fxDifference: how exchange differences are handled. Only the modes listed as implemented run.
export const currencyRateSources = ['订单汇率', '业务日录入汇率', '外部牌价'];
export const implementedRateSources = ['订单汇率', '业务日录入汇率'];
export const currencyDifferenceModes = ['只登记不记账', '按记账汇率计算汇兑损益'];
export const implementedDifferenceModes = ['只登记不记账'];
export function validateCurrencyPolicy(r, s) {
  const c = r.content || {};
  check(String(c.currency || '').trim() && r.key === c.currency, '外币政策编码须为币种代码，并与币种一致');
  check(String(c.baseCurrency || '').trim() && c.baseCurrency !== c.currency, '外币政策须注明本位币，且不能与外币相同');
  // WP-FIX F8c R1: the policy's base currency must be the book currency of the organisation (checked again at use).
  if (s) {
    const book = ruleAt(s, 'organization', 'default', r.effective, r.org)?.content?.currency;
    if (book) check(c.baseCurrency === book, `外币政策的本位币 ${c.baseCurrency} 须与账簿本位币 ${book} 一致`);
  }
  oneOf(c.rateSource, currencyRateSources, '入账汇率来源须为订单汇率、业务日录入汇率、外部牌价或待企业确认');
  oneOf(c.fxDifference, currencyDifferenceModes, '汇兑差额处理须为只登记不记账、按记账汇率计算汇兑损益或待企业确认');
  basisRequired(c);
  return true;
}
const bookCurrency = (s, date, org) => {
  const book = ruleAt(s, 'organization', 'default', date, org);
  check(book?.content?.currency, '组织缺少有效账簿币种配置');
  return book.content.currency;
};
// The published policy of a foreign currency. Throws when it is missing or still 待企业确认.
export function currencyPolicy(s, {currency, date, org, purpose = '外币业务'}) {
  const base = bookCurrency(s, date, org);
  if (currency === base) return {base: true, currency, baseCurrency: base};
  const found = enterpriseParameter(s, 'currencyPolicy', currency, date, org);
  check(
    found,
    `外币 ${currency} 尚未配置币种与汇率政策（配置类型 currencyPolicy，编码 ${currency}；Q10/Q11），${purpose}缺少本位币折算依据，不能办理`
  );
  check(
    !found.pending,
    `外币 ${currency} 的币种与汇率政策待企业确认（Q10/Q11，配置 ${found.record?.id || ''}），${purpose}缺少本位币折算依据，不能办理`
  );
  check(
    found.content.baseCurrency === base,
    `外币 ${currency} 政策的本位币 ${found.content.baseCurrency} 与账簿本位币 ${base} 不一致，不能折算`
  );
  check(
    implementedRateSources.includes(found.content.rateSource),
    `外币 ${currency} 政策的入账汇率来源「${found.content.rateSource}」尚未实现（Q10/Q11 确认后启用），${purpose}不能办理`
  );
  check(
    implementedDifferenceModes.includes(found.content.fxDifference),
    `外币 ${currency} 政策的汇兑损益处理「${found.content.fxDifference}」尚未实现（Q10/Q11 确认后启用），${purpose}不能办理`
  );
  return {base: false, currency, baseCurrency: base, rule: found.rule, content: found.content};
}
// The fields a foreign-currency fact keeps: original currency and amount, base currency, rate, rate source, base amount
// and the policy version. orderRate is the rate frozen on the order; enteredRate the rate entered with the fact.
export function foreignCurrencyBasis(s, {currency, amount, date, org, orderRate, enteredRate, purpose}) {
  const policy = currencyPolicy(s, {currency, date, org, purpose});
  if (policy.base) return null;
  const source = policy.content.rateSource,
    rate = Number(source === '订单汇率' ? orderRate : enteredRate);
  check(
    Number.isFinite(rate) && rate > 0,
    source === '订单汇率'
      ? `${purpose}的订单没有有效汇率，请在订单填写汇率`
      : `请填写${purpose}的汇率（入账汇率来源：业务日录入汇率）`
  );
  return {
    originalCurrency: currency,
    originalAmount: Number(amount),
    baseCurrency: policy.baseCurrency,
    rate,
    rateSource: source,
    baseAmount: Math.round(Number(amount) * rate * 100) / 100,
    fxDifference: policy.content.fxDifference,
    policy: parameterReference(policy.rule)
  };
}
// Posting a foreign-currency fact to the base-currency books (receipt, allocation, clearing) needs a policy whose
// exchange-difference mode posts; none is implemented yet, so the path stops and says why.
export function requireForeignPosting(s, {currency, date, org, purpose}) {
  const policy = currencyPolicy(s, {currency, date, org, purpose});
  if (policy.base) return policy;
  check(
    policy.content.fxDifference !== '只登记不记账',
    `外币 ${currency} 政策（配置 ${policy.rule.id} V${policy.rule.version}）为只登记不记账：${purpose}不能按本位币记账或核销，缺少受控折算依据（汇兑损益口径待企业确认 Q10/Q11）`
  );
  check(false, `外币 ${currency} ${purpose}的本位币记账与汇兑损益计算尚未实现（Q10/Q11 确认后启用）`);
}
// Revenue of a foreign-currency order is valued at the rate frozen on the order (shipment value = qty × price × rate), as
// before this batch. The basis records the currencies, the rate and the policy version. A saved state from before F8c —
// one without any currencyPolicy record (saved states are not upgraded) — keeps that valuation and records policy null.
// WP-FIX F8c R1: in a state that has currency policies, a currency without one stops like a pending policy, a policy that
// is pending, or whose rate source is not the order rate, stops the submission.
export function revenueCurrencyBasis(s, order, date, org) {
  const currency = order?.fields?.['币种'] || 'CNY',
    base = bookCurrency(s, date, org);
  if (currency === base) return null;
  const rate = Number(order.fields['汇率']);
  if (!(s.configuration || []).some(r => r.type === 'currencyPolicy')) {
    check(Number.isFinite(rate) && rate > 0, '外币订单没有有效汇率，收入不能送审');
    return {
      originalCurrency: currency,
      baseCurrency: base,
      rate,
      rateSource: '订单汇率',
      fxDifference: null,
      policy: null
    };
  }
  const policy = currencyPolicy(s, {currency, date, org, purpose: '外币收入'});
  check(
    policy.content.rateSource === '订单汇率',
    `外币收入按订单汇率折算；外币 ${currency} 政策的入账汇率来源为「${policy.content.rateSource}」，收入不能送审（Q10/Q11）`
  );
  check(Number.isFinite(rate) && rate > 0, '外币订单没有有效汇率，收入不能送审');
  return {
    originalCurrency: currency,
    baseCurrency: policy.baseCurrency,
    rate,
    rateSource: '订单汇率',
    fxDifference: policy.content.fxDifference,
    policy: parameterReference(policy.rule)
  };
}

// ---------------------------------------------------------------- CST-11 issue-cost method (costing.inventory, Q11)
export const costingInventoryMethods = ['批次实际成本', '月末加权平均', '先进先出'];
export const implementedInventoryMethods = ['批次实际成本', '月末加权平均'];
export function costingMethodBlock(policy, purpose) {
  const method = policy?.content?.inventory;
  if (pendingValue(method))
    return `存货计价方法待企业确认（Q11，成本政策 ${policy.id} V${policy.version}），${purpose}暂停办理`;
  if (method && !implementedInventoryMethods.includes(method))
    return `成本政策 ${policy.id} V${policy.version} 选择的存货计价方法「${method}」尚未实现（先进先出计价待企业确认 Q11 后启用），${purpose}暂停办理`;
  return null;
}
export function requireCostingMethod(policy, purpose) {
  const block = costingMethodBlock(policy, purpose);
  check(!block, block);
  return policy;
}
// Issues and shipments are valued at the issued lot's cost: an unimplemented or unconfirmed method stops them at
// submission, approval and execution. A state without a costing policy keeps its earlier path (the cost run requires one).
// WP-FIX F8c R1: the costing policy may have product-scoped versions (scope.product with an override, as costInputs and
// monthly valuation resolve them), so the policy is resolved for every product the document values: each issued or
// shipped item and, for an issue, the work order's product (whose cost run uses that product's policy).
export function requireIssueCostingMethod(s, {org, date, products, context = {}, purpose}) {
  for (const product of [...new Set((products || []).filter(Boolean))]) {
    const policy = ruleAt(s, 'costing', 'default', date, org, {...context, product, factory: org});
    if (policy) requireCostingMethod(policy, purpose);
  }
}
export function requireOutboundCostingMethod(s, d, on) {
  if (!['ISS', 'SHIP'].includes(d.code)) return;
  const items = (d.lines || []).map(line => line.item);
  if (d.code === 'SHIP')
    return requireIssueCostingMethod(s, {org: d.org, date: on || d.date, products: items, purpose: '销售出库'});
  const order = s.docs?.[d.fields?.['工单']],
    context = order ? {resource: order.fields?.['设备'] || order.fields?.['资源'], line: order.fields?.['产线']} : {};
  requireIssueCostingMethod(s, {
    org: d.org,
    date: on || d.date,
    products: [order?.fields?.['产品'], ...items],
    context,
    purpose: '领料出库'
  });
}

// ---------------------------------------------------------------- CST-11 cost objects and auxiliary allocation (Q11)
export const costObjectTypes = ['工单', '产品批次', '项目', '辅助生产车间'];
export const implementedCostObjectTypes = ['工单'];
export const auxiliaryAllocationModes = ['不分配', '直接分配', '两步分配'];
export const implementedAuxiliaryAllocationModes = ['不分配'];
export function validateCostObjectPolicy(r) {
  const c = r.content || {};
  check(r.key === 'default', '成本对象政策编码须为 default');
  check(
    pendingValue(c.objectTypes) ||
      (Array.isArray(c.objectTypes) &&
        c.objectTypes.length > 0 &&
        new Set(c.objectTypes).size === c.objectTypes.length &&
        c.objectTypes.every(x => costObjectTypes.includes(x))),
    '成本对象类型须从工单、产品批次、项目、辅助生产车间中选择，或填写待企业确认'
  );
  oneOf(c.auxiliaryAllocation, auxiliaryAllocationModes, '辅助生产分配方式须为不分配、直接分配、两步分配或待企业确认');
  basisRequired(c);
  return true;
}
export function requireCostObject(s, {type, date, org}) {
  const found = enterpriseParameter(s, 'costObject', 'default', date, org);
  check(found, '成本对象类型尚未配置（配置类型 costObject，编码 default；Q11），成本计算不能办理');
  check(
    !found.pending,
    `成本对象类型或辅助生产分配方式待企业确认（Q11，配置 ${found.record?.id || ''}），成本计算不能办理`
  );
  const c = found.content;
  check(
    c.objectTypes.includes(type),
    `${type}不在已批准的成本对象类型（${c.objectTypes.join('、')}）内，成本计算不能办理`
  );
  check(implementedCostObjectTypes.includes(type), `成本对象类型「${type}」尚未实现（Q11）`);
  check(
    implementedAuxiliaryAllocationModes.includes(c.auxiliaryAllocation),
    `辅助生产分配方式「${c.auxiliaryAllocation}」尚未实现（两步分配等算法待企业确认 Q11 后启用），成本计算不能办理`
  );
  return {type, auxiliaryAllocation: c.auxiliaryAllocation, policy: parameterReference(found.rule)};
}

// ---------------------------------------------------------------- CST-11 cutoff withdrawal and reverse close (Q11)
export const periodReopenModes = ['不允许', '经授权允许'];
export function validatePeriodReopenPolicy(r) {
  const c = r.content || {};
  check(r.key === 'default', '撤回截止与反关账政策编码须为 default');
  oneOf(c.cutoffWithdrawal, periodReopenModes, '撤回截止须为不允许、经授权允许或待企业确认');
  oneOf(c.reverseClose, periodReopenModes, '反关账须为不允许、经授权允许或待企业确认');
  basisRequired(c);
  return true;
}
// Called by financeAction for withdrawCutoff and reopen. The execution is not implemented: every path ends in a
// refusal that names the reason (missing reason, wrong period state, policy missing / pending / 不允许 / not yet built).
export function requirePeriodReopen(s, {kind, period, org, reason}) {
  const label = kind === 'reopen' ? '反关账' : '撤回截止',
    field = kind === 'reopen' ? 'reverseClose' : 'cutoffWithdrawal';
  check(String(reason || '').trim(), `请填写${label}原因`);
  const p = s.periods?.[period] || {};
  if (kind === 'reopen') check(p.closed, `${period} 尚未结账，不需要反关账`);
  else {
    check(p.quantity, `${period} 数量尚未截止，不需要撤回截止`);
    check(!p.closed, `${period} 已结账，须先反关账`);
  }
  const on = new Date(Date.UTC(Number(period.slice(0, 4)), Number(period.slice(5, 7)), 0)).toISOString().slice(0, 10);
  const found = enterpriseParameter(s, 'periodReopen', 'default', on, org);
  check(found, `${label}政策尚未配置（配置类型 periodReopen，编码 default；Q11），不能${label}`);
  const mode = found.pending ? found.record.content?.[field] : found.content[field];
  check(
    !found.pending,
    `${label}的授权口径待企业确认（Q11，配置 ${found.record?.id || ''}${pendingValue(mode) ? '' : `；${label}为「${mode}」，同一记录的其他口径仍待确认`}），不能${label}`
  );
  check(mode !== '不允许', `企业政策不允许${label}（配置 ${found.rule.id} V${found.rule.version}）`);
  check(false, `${label}的执行尚未实现（授权口径与影响范围待企业确认 Q11 后启用）`);
}

// ---------------------------------------------------------------- CST-09 recovery valuation mode (Q07/Q11)
export const recoveryValueModes = ['数量控制（不计价）', '来源成本冲减', '独立计价'];
export const implementedRecoveryValueModes = ['数量控制（不计价）'];
export function recoveryValueBlock(mode) {
  if (pendingValue(mode)) return '回收物价值处理模式尚未支持：回收计价口径待企业确认（Q07/Q11），回收物不能入库或再投';
  if (!implementedRecoveryValueModes.includes(mode))
    return `回收物价值处理模式尚未支持：回收计价口径「${mode}」尚未实现（计价口径待企业确认 Q07/Q11 后启用），当前禁止使用`;
  return null;
}

// ---------------------------------------------------------------- SIM records for a new demo state
// Saved states are not upgraded: without a currency policy a foreign fact stops; without a cost-object policy the cost
// run stops; without a reopen policy withdrawal and reverse close stop — each with a 待企业确认 or 尚未配置 message.
export function f8cSimConfigurations() {
  return [
    [
      'currencyPolicy',
      'USD',
      '美元币种与汇率政策（SIM 演练）',
      {
        currency: 'USD',
        baseCurrency: 'CNY',
        rateSource: '订单汇率',
        fxDifference: '只登记不记账',
        basis:
          'SIM 演练：外币收款按订单汇率折算登记，只登记不记账，不计算汇兑损益；正式入账汇率来源与汇兑损益口径待企业确认（Q10/Q11）'
      },
      '有效',
      'SIM 演练外币政策；入账汇率来源与汇兑损益口径待企业确认（Q10/Q11）'
    ],
    [
      'costObject',
      'default',
      '成本对象与辅助生产分配（SIM 演练）',
      {
        objectTypes: ['工单'],
        auxiliaryAllocation: '不分配',
        basis: 'SIM 演练：成本对象只有工单，辅助生产不分配；正式成本对象与辅助生产分配方法待企业确认（Q11）'
      },
      '有效',
      'SIM 演练成本对象；正式口径待企业确认（Q11）'
    ],
    [
      'periodReopen',
      'default',
      '撤回截止与反关账政策（待企业确认）',
      {
        cutoffWithdrawal: enterprisePending,
        reverseClose: enterprisePending,
        basis: '撤回数量截止与反关账的授权口径、影响范围待企业确认（Q11）；确认前一律拦截'
      },
      enterprisePending,
      '未经企业确认：撤回截止与反关账被拦截'
    ]
  ];
}
