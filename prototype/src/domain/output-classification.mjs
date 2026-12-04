import {copy, requireThat as check} from './core.mjs';
import {configurationFingerprint, configurationSnapshot, stableConfigurationValue} from './configuration-rules.mjs';

export const outputClassificationKey = (product, route) => `${product}:${route}`;

export function validateOutputClassificationConfiguration(rule) {
  const c = rule.content || {},
    outputs = c.outputs || [];
  check(
    c.product && c.route && rule.key === outputClassificationKey(c.product, c.route),
    '产出分类策略编码须为 产品:生产路线'
  );
  check(
    outputs.length &&
      outputs.every(row => row.item?.trim() && ['联产品', '副产品'].includes(row.classification) && row.basis?.trim()),
    '产出分类须逐项明确物料、联副产品分类及依据'
  );
  check(new Set(outputs.map(row => row.item)).size === outputs.length, '产出分类物料不能重复');
  check(
    Array.isArray(c.requiredConfirmations) && ['工艺', '财务'].every(role => c.requiredConfirmations.includes(role)),
    '产出分类策略须要求工艺与财务确认'
  );
  check(c.costPolicyKey && ['相对售价', '按数量'].includes(c.allocationMethod), '产出分类策略须关联成本政策和分配方法');
  check(
    c.allocationBase?.trim() && c.allocationSource?.trim() && c.basis?.trim(),
    '产出分类策略须保留分配基础、来源和批准依据'
  );
  return true;
}

export function outputClassificationSnapshot(s, {product, route, date, org}) {
  const key = outputClassificationKey(product, route);
  const classification = configurationSnapshot(s, {type: 'outputClassification', key, org, date, product});
  validateOutputClassificationConfiguration({key, content: classification.content});
  const costing = configurationSnapshot(s, {
    type: 'costing',
    key: classification.content.costPolicyKey,
    org,
    date,
    product
  });
  check(costing.content.joint === classification.content.allocationMethod, '产出分类策略与成本政策的分配方法不一致');
  return {classification, costing};
}

export function requireFrozenOutputPolicy(s, reference, date) {
  check(reference?.classification && reference?.costing, '联产单缺少送审时冻结的产出分类与成本政策');
  for (const [type, snapshot] of [
    ['outputClassification', reference.classification],
    ['costing', reference.costing]
  ]) {
    const rule = s.configuration.find(row => row.id === snapshot.id);
    check(
      rule && rule.type === type && rule.version === snapshot.version,
      `${type === 'costing' ? '成本' : '产出分类'}政策版本不存在`
    );
    check(
      configurationFingerprint(rule) === snapshot.fingerprint &&
        rule.approvedFingerprint === snapshot.fingerprint &&
        rule.publishedFingerprint === snapshot.fingerprint,
      `${type === 'costing' ? '成本' : '产出分类'}政策内容或发布证据已变化`
    );
    check(
      snapshot.context?.type === type && snapshot.context.key === rule.key && snapshot.context.org === rule.org,
      `${type === 'costing' ? '成本' : '产出分类'}政策上下文已变化`
    );
    check(
      stableConfigurationValue(snapshot.content) === stableConfigurationValue(rule.content) &&
        stableConfigurationValue(snapshot.scope || {}) === stableConfigurationValue(rule.scope || {}) &&
        snapshot.evidence === rule.evidence &&
        stableConfigurationValue(snapshot.attachments || []) === stableConfigurationValue(rule.attachments || []),
      `${type === 'costing' ? '成本' : '产出分类'}政策快照已变化`
    );
    check(!rule.retiredAt || date < rule.retiredAt, `${type === 'costing' ? '成本' : '产出分类'}政策已强制停用`);
  }
  return copy(reference);
}

export function simulateOutputClassification(rule) {
  validateOutputClassificationConfiguration(rule);
  return {
    description: `${rule.content.product} · ${rule.content.route}：${rule.content.outputs.map(row => `${row.item}=${row.classification}`).join('；')}；${rule.content.allocationMethod}；工艺与财务确认`
  };
}
// WP-FIX QA-14 (§10.1 BP-01, §14.4 U21): a completion may label an output 联产品 or 副产品 only as the published output
// classification policy of the order's product and route defines it. Without a published policy every output other than
// the main product is refused; residues follow the residue route instead of being stocked as a by-product.
export function requireCompletionOutputClasses(s, {product, route, lines, date, org}) {
  const others = (lines || []).filter(line => (line.outputClass || '主产品') !== '主产品');
  if (!others.length) return null;
  let policy;
  try {
    policy = outputClassificationSnapshot(s, {product, route, date, org});
  } catch (error) {
    check(
      false,
      `产品「${product}」路线「${route}」没有已发布的产出分类政策（${error.message}），完工不能登记联产品或副产品`
    );
  }
  for (const line of others) {
    const defined = policy.classification.content.outputs.find(row => row.item === line.item);
    check(
      defined,
      `产出「${line.item}」不在已发布的产出分类政策中，不能按${line.outputClass}入库；残余物请按残余物登记待判`
    );
    check(
      defined.classification === line.outputClass,
      `产出「${line.item}」在已发布的产出分类政策中为${defined.classification}，不能按${line.outputClass}入库`
    );
  }
  return {id: policy.classification.id, version: policy.classification.version};
}
