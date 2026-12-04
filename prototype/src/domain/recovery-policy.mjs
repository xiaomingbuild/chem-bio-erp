import {copy, requireThat as check, quantity} from './core.mjs';
import {configurationFingerprint, configurationSnapshot, stableConfigurationValue} from './configuration-rules.mjs';
import {recoveryValueBlock} from './finance-policy.mjs';

export const recoveryPolicyKey = (item, sourceRoute, targetRoute) => `${item}:${sourceRoute}:${targetRoute}`;

export function validateRecoveryPolicyConfiguration(rule) {
  const c = rule.content || {};
  check(c.item && c.sourceRoute && c.targetRoute, '回收策略须明确物料、来源路线和目标路线');
  check(
    rule.key === recoveryPolicyKey(c.item, c.sourceRoute, c.targetRoute),
    '回收策略编码须为 物料:来源路线:目标路线'
  );
  check(['质量分数', '体积分数'].includes(c.concentrationType), '回收策略须明确浓度类型');
  check(c.denominator && c.unit, '回收策略须明确折算分母和单位');
  check(Number(c.maxRatio) > 0 && Number(c.maxRatio) <= 1, '最大允许比例须大于0且不超过1');
  check(c.valueMode && c.basis?.trim(), '回收策略须明确价值处理方式和依据');
  check(typeof c.supported === 'boolean', '回收策略须明确当前是否支持');
  return true;
}

// WP-FIX CST-09 (§10.2 RE-01/RE-02, §10.4; enterprise-confirm item Q07/Q11, decision §7.1): the recovered material's own
// identity, the basis of the reuse ratio and the valuation mode are configuration parameters. A policy that has not
// confirmed them (missing or 待企业确认) blocks recovery and reuse with a clear message; the demo policy supplies them as a
// SIM record. Supported reuse bases: the recovered share of the receiving work order's net issued input, or the legacy
// share of the recovered solution mass.
export const RECOVERY_PENDING = '待企业确认';
export const recoveryReuseBases = ['接收工单投料比例', '回收批溶液质量比例'];
export function recoveryParameterBlock(content) {
  const c = content || {};
  if (!String(c.recoveredItem || '').trim() || c.recoveredItem === RECOVERY_PENDING)
    return '回收策略参数待企业确认（Q07）：回收料物料身份未确认，回收料不能按原料身份入库或再投';
  if (String(c.recoveredItem).trim() === String(c.item || '').trim())
    return `回收策略参数无效：回收料须使用独立物料身份，不能与原料「${c.item}」同名`;
  if (!recoveryReuseBases.includes(c.reuseBasis)) return '回收策略参数待企业确认（Q07）：再投比例口径未确认';
  return null;
}
export function recoveryPolicySnapshot(s, {item, sourceRoute, targetRoute, date, org}) {
  const key = recoveryPolicyKey(item, sourceRoute, targetRoute);
  const source = configurationSnapshot(s, {type: 'recoveryPolicy', key, org, date, product: item});
  validateRecoveryPolicyConfiguration({key, content: source.content});
  const c = source.content;
  check(c.supported, '该回收处理模式尚未获得企业规则确认，当前禁止使用');
  check(
    c.sourceRoute === c.targetRoute && sourceRoute === targetRoute,
    '跨线回收利用尚未获得企业规则确认，当前禁止使用'
  );
  check(
    c.concentrationType === '质量分数' && c.denominator === '溶液质量' && c.unit === 'kg',
    '当前仅支持以溶液质量为分母、kg 为单位的质量分数数量控制'
  );
  {
    const value = recoveryValueBlock(c.valueMode);
    check(!value, value);
  } // WP-FIX CST-09 (F8c): the valuation mode is an enumerated policy value
  const block = recoveryParameterBlock(c);
  check(!block, block);
  return source;
}

export function requireRecoveryPolicySnapshot(s, snapshot, date) {
  check(snapshot, '缺少批准回收策略版本');
  const rule = s.configuration.find(row => row.id === snapshot.id);
  check(rule && rule.type === 'recoveryPolicy' && rule.version === snapshot.version, '批准回收策略版本不存在');
  check(
    configurationFingerprint(rule) === snapshot.fingerprint &&
      rule.approvedFingerprint === snapshot.fingerprint &&
      rule.publishedFingerprint === snapshot.fingerprint,
    '批准回收策略内容或发布证据已变化'
  );
  check(
    snapshot.context?.type === 'recoveryPolicy' &&
      snapshot.context.key === rule.key &&
      snapshot.context.org === rule.org,
    '批准回收策略上下文已变化'
  );
  check(
    stableConfigurationValue(snapshot.content) === stableConfigurationValue(rule.content) &&
      stableConfigurationValue(snapshot.scope || {}) === stableConfigurationValue(rule.scope || {}) &&
      snapshot.evidence === rule.evidence &&
      stableConfigurationValue(snapshot.attachments || []) === stableConfigurationValue(rule.attachments || []),
    '批准回收策略快照已变化'
  );
  check(!rule.retiredAt || date < rule.retiredAt, '批准回收策略已强制停用');
  validateRecoveryPolicyConfiguration(rule);
  check(
    rule.content.supported &&
      rule.content.sourceRoute === rule.content.targetRoute &&
      rule.content.concentrationType === '质量分数' &&
      rule.content.denominator === '溶液质量' &&
      rule.content.unit === 'kg',
    '批准回收策略不再支持当前处理模式'
  );
  {
    const value = recoveryValueBlock(rule.content.valueMode);
    check(!value, value);
  } // WP-FIX CST-09 (F8c)
  const block = recoveryParameterBlock(rule.content);
  check(!block, block);
  return copy(snapshot);
}
export function requireRecoveryPolicyForBatch(s, batch, date) {
  check(batch?.recovery?.policy, '回收批缺少批准回收策略版本，不能再投');
  return requireRecoveryPolicySnapshot(s, batch.recovery.policy, date);
}

export function simulateRecoveryPolicy(rule, sample = {}) {
  validateRecoveryPolicyConfiguration(rule);
  const mass = Number(sample.mass ?? 100),
    ratio = Number(sample.ratio ?? rule.content.maxRatio);
  check(ratio > 0 && ratio <= Number(rule.content.maxRatio), '模拟比例超过策略上限');
  const byOrder = rule.content.reuseBasis === '接收工单投料比例',
    approvedReuse = byOrder ? quantity(mass) : quantity(mass * ratio);
  return {
    approvedReuse,
    description: `${rule.content.item} → 回收料「${rule.content.recoveredItem || RECOVERY_PENDING}」 · ${rule.content.sourceRoute} → ${rule.content.targetRoute}；${byOrder ? `回收批 ${mass} kg 可再投，每张接收工单内回收料占净投料不超过 ${ratio}` : `${mass} kg × ${ratio} = ${quantity(mass * ratio)} kg`}；${rule.content.valueMode}`
  };
}
