import {resourceReferenceContexts, resolveResourceReference, requireResourceReference} from './resource-resolution.mjs';
import {requireThat as check, validDate, copy} from './core.mjs';
import {
  configurationSnapshot,
  configurationFingerprint,
  stableConfigurationValue,
  resolveConfiguration
} from './configuration-rules.mjs';
import {effectiveMaterialChoices} from './material-coding.mjs';

export const resourceFitPurposes = ['生产投入承载', '产出能力', '计量称重负荷', '储罐储存承载'];
const text = v => String(v ?? '').trim();
const number = (v, label) => {
  check(v !== '' && v != null && Number.isFinite(Number(v)) && Number(v) >= 0, label + '须为明确的非负数量');
  return Number(v);
};
const stable = stableConfigurationValue;
export const physicalResourceKey = ref => `${ref.identity}::${ref.physical?.lineId}`;
export function resourceFitObjects(s, org) {
  const all = (s.published || []).filter(r => r.code === 'RM' && r.org === org),
    latest = new Map();
  for (const row of all) {
    const id = row.resourceIdentity || row.source,
      old = latest.get(id);
    if (!old || Number(row.resourceVersion || row.version || 1) > Number(old.resourceVersion || old.version || 1))
      latest.set(id, row);
  }
  return [...latest.values()]
    .filter(
      r =>
        r.status === '有效' &&
        !all.some(x => (x.resourceIdentity || x.source) === (r.resourceIdentity || r.source) && x.status === '停用')
    )
    .flatMap(r =>
      (r.lines || []).map(l => ({
        value: `${r.resourceIdentity || r.source}::${l.id}`,
        label: `${l.name} / ${r.fields['资源名称']}`,
        name: l.name,
        source: r.source,
        line: l.id
      }))
    );
}
export function validateResourceFitRule(s, r) {
  check(r.contractVersion === 1, '资源适配必须使用严格配置版本与审核发布契约');
  const c = r.content || {},
    objects = resourceFitObjects(s, r.org),
    materials = effectiveMaterialChoices(s, {org: r.org, date: r.effective});
  check(resourceFitPurposes.includes(c.purpose), '请明确资源用途及计量依据');
  check(c.aggregation === '同维度求和', '资源数量须明确采用同维度求和，不得混加投入与产出');
  check(
    Array.isArray(c.resources) &&
      c.resources.length &&
      new Set(c.resources).size === c.resources.length &&
      c.resources.every(id => objects.some(x => x.value === id)),
    '资源组须引用本组织已有物理资源，不能填任意名称'
  );
  check(
    Array.isArray(c.allowedMaterials) && c.allowedMaterials.every(id => materials.some(x => x.id === id)),
    '允许物料须引用本组织已发布物料身份'
  );
  check(Array.isArray(c.allowedCategories), '允许分类须引用本组织有效存货分类');
  for (const key of c.allowedCategories) categoryReference(s, {org: r.org, date: r.effective}, key);
  check(c.emptyPolicy === '禁止使用', '空允许清单须明确为禁止使用');
  check(
    ['质量', '体积'].includes(c.dimension) &&
      ((['kg', 't', 'g'].includes(c.unit) && c.dimension === '质量') ||
        (['m³', 'L'].includes(c.unit) && c.dimension === '体积')),
    '适配容量单位与维度须一致，kg 与 m³ 不得混算'
  );
  check(number(c.minimum, '容量下限') <= number(c.maximum, '容量上限') && Number(c.maximum) > 0, '容量上下限不合法');
  check(text(c.basis), '请填写资源用途及数量口径依据');
  check(Array.isArray(c.forbiddenPairs), '请明确禁配组合，无禁配时保存空清单并填写依据');
  for (const p of c.forbiddenPairs)
    check(
      Array.isArray(p.materials) &&
        p.materials.length === 2 &&
        p.materials[0] !== p.materials[1] &&
        p.materials.every(id => materials.some(x => x.id === id)) &&
        text(p.basis),
      '禁配组合须选择两个不同的已有物料并说明依据'
    );
  check(c.forbiddenPairs.length || text(c.noForbiddenBasis), '没有禁配组合时须填写确认依据');
  check(
    Object.keys(r.scope || {}).every(k => k === 'factory') && (!r.scope?.factory || r.scope.factory === r.org),
    '资源适配范围由本组织物理资源组及物料清单明确，不接受额外隐式优先级'
  );
  for (const other of s.configuration || []) {
    if (
      other.id === r.id ||
      other.type !== 'resourceFit' ||
      other.org !== r.org ||
      other.key === r.key ||
      !['待审核', '已批准', '有效'].includes(other.status)
    )
      continue;
    const overlap = r.effective < (other.ended || '9999-12-31') && other.effective < (r.ended || '9999-12-31');
    check(
      !(
        overlap &&
        other.content.purpose === c.purpose &&
        other.content.resources?.some(id => c.resources.includes(id))
      ),
      '不同业务编码的资源组在同一用途和日期交叉，无法唯一解析；请修订原规则或分开资源组'
    );
  }
  return true;
}
function context(d, ref, key) {
  return {
    type: 'resourceFit',
    key,
    org: d.org,
    date: d.date,
    factory: d.org,
    resource: ref.physical.name,
    ...(d.fields?.['产品'] ? {product: d.fields['产品']} : {})
  };
}
function compatiblePurposes(d) {
  return ['PLAN', 'EQ'].includes(d.code)
    ? ['生产投入承载', '产出能力']
    : ['RCV', 'SHIP'].includes(d.code)
      ? ['计量称重负荷']
      : ['储罐储存承载'];
}
export function resolveResourceFit(s, d, ref) {
  check(ref.physical?.lineId, '资源适配须明确唯一物理行');
  const key = physicalResourceKey(ref),
    purposes = compatiblePurposes(d);
  const keys = [
    ...new Set(
      (s.configuration || [])
        .filter(
          r =>
            r.type === 'resourceFit' &&
            r.org === d.org &&
            (r.status === '有效' || r.retiredAt) &&
            purposes.includes(r.content?.purpose) &&
            r.content.resources?.includes(key) &&
            r.effective <= d.date
        )
        .map(r => r.key)
    )
  ];
  const hits = [];
  for (const code of keys) {
    const result = resolveConfiguration(s, context(d, ref, code));
    check(result.ok, result.message);
    if (result.rule.content.resources.includes(key) && purposes.includes(result.rule.content.purpose))
      hits.push(result.source);
  }
  check(
    hits.length === 1,
    hits.length ? '同一物理资源命中多个用途/适配规则，请明确唯一用途' : '物理资源没有业务日期适用的已发布适配规则'
  );
  return copy(hits[0]);
}
function requireFrozenRule(s, d, source) {
  const r = (s.configuration || []).find(x => x.id === source?.id && x.org === d.org && x.type === 'resourceFit'),
    now = [s.accessDate, d.date].filter(Boolean).sort().at(-1);
  check(r && r.status === '有效' && (!r.retiredAt || r.retiredAt > now), '已采用资源适配规则已停用或失效');
  check(
    configurationFingerprint(r) === source.fingerprint &&
      stable(source.content) === stable(r.content) &&
      stable(source.scope) === stable(r.scope || {}) &&
      source.evidence === r.evidence,
    '适配依据内容已变化，须重新审批'
  );
  check(
    !(s.configuration || []).some(
      x => x.type === 'resourceFit' && x.org === d.org && x.key === r.key && x.retiredAt && x.retiredAt <= now
    ),
    '资源适配范围已强制停用，旧版本不能绕过'
  );
  return source;
}
function categoryReference(s, d, key, old) {
  const now = [s.accessDate, d.date].filter(Boolean).sort().at(-1);
  if (old) {
    const r = (s.configuration || []).find(
      x => x.id === old.id && x.org === d.org && x.type === 'materialClass' && x.key === key
    );
    check(r && r.status === '有效' && (!r.retiredAt || r.retiredAt > now), '适配采用的存货分类已停用');
    check(
      configurationFingerprint(r) === old.fingerprint &&
        stable(old.content) === stable(r.content) &&
        stable(old.scope) === stable(r.scope || {}),
      '适配采用的存货分类来源已变化'
    );
    check(
      !(s.configuration || []).some(
        x => x.type === 'materialClass' && x.org === d.org && x.key === key && x.retiredAt && x.retiredAt <= now
      ),
      '适配采用的存货分类已强制停用'
    );
    return copy(old);
  }
  return configurationSnapshot(s, {type: 'materialClass', key, org: d.org, date: d.date, factory: d.org});
}
function unitFactor(s, d, unit, item, ref, frozen = []) {
  if (['m³', 'L'].includes(unit))
    return {
      dimension: '体积',
      factor: unit === 'L' ? 0.001 : 1,
      basis: {kind: '同维度体积定义', unit, factor: unit === 'L' ? 0.001 : 1}
    };
  const old = frozen.find(x => x.content?.unit === unit && x.usageItem === item);
  let basis = old;
  if (old) {
    const r = s.configuration.find(r => r.id === old.id && r.org === d.org);
    check(
      r &&
        r.status === '有效' &&
        !r.retiredAt &&
        configurationFingerprint(r) === old.fingerprint &&
        stable(r.content) === stable(old.content),
      '适配采用的计量依据已停用或被改写'
    );
  } else {
    const exact = resolveConfiguration(s, {
      type: 'unit',
      key: item + ':' + unit,
      org: d.org,
      date: d.date,
      factory: d.org,
      product: item,
      resource: ref.physical.name
    });
    check(exact.ok || ['MISSING', 'NOT_EFFECTIVE'].includes(exact.code), exact.message);
    basis = exact.ok
      ? exact.source
      : configurationSnapshot(s, {
          type: 'unit',
          key: '*:' + unit,
          org: d.org,
          date: d.date,
          factory: d.org,
          product: item,
          resource: ref.physical.name
        });
  }
  check(basis.content.base === 'kg' && Number(basis.content.factor) > 0, '容量负荷须有批准的 kg 同维度计量依据');
  return {dimension: '质量', factor: Number(basis.content.factor), basis};
}
function materialSet(s, d, names, frozen = []) {
  const choices = effectiveMaterialChoices(s, {org: d.org, date: d.date});
  return [...new Set(names)].map(name => {
    check(text(name), '实际负荷缺少物料身份');
    const rows = choices.filter(x => x.name === name);
    check(rows.length === 1, '承载物料缺少唯一的本组织已发布身份：' + name);
    const current = rows[0],
      old = frozen.find(x => x.id === current.id);
    if (old) {
      const source = s.published.find(p => p.code === 'MD' && p.source === old.source && p.org === d.org);
      check(
        source &&
          source.fields['产品'] === old.name &&
          source.fields['存货分类'] === old.category &&
          (source.materialIdentity || source.source) === old.id,
        '适配物料冻结来源被改写'
      );
    }
    return copy(
      old || {
        id: current.id,
        name,
        source: current.source,
        version: current.version,
        category: current.fields['存货分类']
      }
    );
  });
}
function tankDemand(s, d, ref, {landing = false} = {}) {
  const slot = ref.slot,
    name = ref.physical.name,
    stocks = (s.batches || []).filter(b => b.org === d.org && b.location === name && Number(b.qty) > 0),
    stock = stocks.reduce((n, b) => n + number(b.qty, '现存量'), 0),
    names = stocks.map(b => b.item);
  const incoming = (d.lines || []).map(l => {
    const b = s.batches.find(b => b.id === l.batch && b.org === d.org);
    check(b, '来源批次不存在或跨组织');
    return {item: b.item, qty: number(l.qty, '调出数量'), location: b.location};
  });
  names.push(...incoming.map(l => l.item));
  if (landing) {
    check(slot === '目标罐', '在管入罐只校验目标罐');
    const pipes = (d.tankExecution?.lines || []).filter(l => l.pipe).map(l => s.batches.find(b => b.id === l.pipe));
    check(pipes.every(Boolean), '在管批来源缺失');
    return {
      names: [...names, ...pipes.map(b => b.item)],
      loads: [
        {
          qty: stock + pipes.reduce((n, b) => n + number(b.qty, '在管量'), 0),
          unit: 'kg',
          basis: '目标当前全批库存 + 本次在管实际余量'
        }
      ]
    };
  }
  check(
    incoming.every(l => l.location === d.fields['来源罐']),
    '来源批次不在所选物理来源罐，无法证明承载集合'
  );
  const readings = (d.tankReadings || []).filter(r => r.tank === slot);
  check(readings.length === 2 && text(d.fields['修正方法及版本']), '储罐容量缺少四读数与修正方法依据');
  const flows = (d.concurrentFlows || []).filter(f => f.tank === slot && f.direction === '流入');
  let flowIn = 0;
  for (const f of flows) {
    const source = s.docs[f.source];
    check(
      source && source.org === d.org && !['草稿', '已退回', '已取消'].includes(source.status),
      '同期流入缺少已提交业务依据'
    );
    flowIn += number(f.qty, '同期流入量');
    const flowNames = (source.lines || [])
      .map(l => l.item || s.batches.find(b => b.id === l.batch)?.item)
      .filter(Boolean);
    check(flowNames.length, '同期流入来源未明确物料集合');
    names.push(...flowNames);
  }
  const sourceReadings = (d.tankReadings || []).filter(r => r.tank === '来源罐'),
    sourceBefore = sourceReadings.find(r => r.phase === '作业前'),
    sourceAfter = sourceReadings.find(r => r.phase === '作业后');
  check(sourceBefore && sourceAfter, '储罐承载须有来源罐作业前后读数，不能以手填转入量替代实际出罐量');
  const sourceMass = r => number(r.volume, '来源罐体积') * number(r.factor, '修正系数') * number(r.density, '密度');
  const flowTotal = direction =>
    (d.concurrentFlows || [])
      .filter(f => f.tank === '来源罐' && f.direction === direction)
      .reduce((n, f) => n + number(f.qty, '同期流量'), 0);
  const sourceOut = Number(
    (sourceMass(sourceBefore) - sourceMass(sourceAfter) + flowTotal('流入') - flowTotal('流出')).toFixed(6)
  );
  check(sourceOut > 0, '来源罐读数没有可证明的正出罐量');
  const transfer = slot === '目标罐' ? sourceOut : 0;
  const before = readings.find(r => r.phase === '作业前'),
    after = readings.find(r => r.phase === '作业后');
  check(before && after && before.readAt < after.readAt, '读数缺少明确的前后时间');
  const mass = r => number(r.volume, '罐容表体积') * number(r.factor, '修正系数') * number(r.density, '密度');
  // Independent proof sets: differences remain in the existing metering review flow.
  return {
    names,
    loads: [
      {qty: stock + transfer + flowIn, unit: 'kg', basis: '当前全批库存 + 全部已知流入保守上界（含待复核在管）'},
      {
        qty: Math.max(mass(before) + transfer + flowIn, mass(after)),
        unit: 'kg',
        basis: '批准读数质量 + 全部已知流入保守上界；不代表测得峰值'
      }
    ],
    readingBasis: copy({readings, flows, method: d.fields['修正方法及版本']})
  };
}
function demand(s, d, ref, purpose, options) {
  if (d.code === 'COUNT') {
    check(
      purpose === '储罐储存承载' &&
        d.countMeasurementDemand?.names?.length &&
        d.countMeasurementDemand.loads?.length === 1,
      '盘点适配须有本轮真实存量及物料集合'
    );
    return copy(d.countMeasurementDemand);
  }
  const parent = d.code === 'EQ' ? s.docs[d.source || d.fields['工单']] : d;
  if (['生产投入承载', '产出能力'].includes(purpose)) {
    check(parent?.code === 'PLAN' && parent.org === d.org, '设备适配须有本组织明确的生产计划来源');
    if (d.code === 'EQ') {
      check(['已批准', '已完成'].includes(parent.status), '设备适配须承接已批准生产计划');
      if (parent.resourceFitContractVersion === 1)
        check(
          parent.resourceReferences?.some(r => r.adaptation && physicalResourceKey(r) === physicalResourceKey(ref)),
          '来源生产计划缺少已批准的同物理行适配快照'
        );
    }
    const rows =
      purpose === '生产投入承载'
        ? parent.lines
        : [{item: parent.fields['产品'], qty: parent.fields['计划数量'], unit: parent.fields['单位'] || 'kg'}];
    check(rows?.length, '计划未明确实际投入物料与数量');
    return {
      names: rows.map(l => l.item),
      loads: rows.map(l => ({
        item: l.item,
        qty: number(l.qty, '计划承载数量'),
        unit: l.unit,
        basis: purpose === '生产投入承载' ? '真实计划投入明细' : '计划产品与计划数量'
      }))
    };
  }
  if (purpose === '计量称重负荷')
    return {
      names: (d.lines || []).map(l => l.item || s.batches.find(b => b.id === l.batch)?.item),
      loads: [
        {qty: number(d.fields['毛重'], '毛重'), unit: 'kg', basis: '本次实际毛重（含车辆/容器），不以净重替代称重负荷'}
      ]
    };
  return tankDemand(s, d, ref, options);
}
export function evaluateResourceFit(s, d, ref, {frozen, landing = false} = {}) {
  const source = frozen ? requireFrozenRule(s, d, frozen.rule) : resolveResourceFit(s, d, ref);
  return evaluateWithSource(s, d, ref, source, {frozen, landing});
}
function evaluateWithSource(s, d, ref, source, {frozen, landing = false} = {}) {
  const c = source.content;
  check(c.resources.includes(physicalResourceKey(ref)), '所选物理行不属于冻结的适配资源组');
  check(
    ref.physical?.effectiveCapacity != null && ref.measurement?.capacity,
    '历史资源有效容量或计量依据待补证，不能猜测承载能力'
  );
  const input = demand(s, d, ref, c.purpose, {landing}),
    materials = materialSet(s, d, input.names, frozen?.materials || []);
  check(materials.length, '承载集合为空，不能默认允许全部物料');
  const categories = c.allowedCategories.map(key => ({
    key,
    source: categoryReference(s, d, key, frozen?.categories?.find(x => x.key === key)?.source)
  }));
  if (frozen) check(categories.length === (frozen.categories || []).length, '适配缺少冻结分类来源，须重新审核');
  check(
    materials.every(m => c.allowedMaterials.includes(m.id) || c.allowedCategories.includes(m.category)),
    '实际承载物料不在批准允许清单，空清单表示禁止使用'
  );
  for (const pair of c.forbiddenPairs)
    check(!pair.materials.every(id => materials.some(m => m.id === id)), '实际物料组合命中禁配：' + pair.basis);
  const units = [],
    convert = (qty, unit, item) => {
      const result = unitFactor(s, d, unit, item || '*', ref, frozen?.units || []);
      check(result.dimension === c.dimension, '承载数量与容量维度不同；无批准转换依据不得将 kg 与 m³ 混算');
      units.push({...result.basis, usageItem: item || '*'});
      return qty * result.factor;
    };
  const min = convert(Number(c.minimum), c.unit),
    max = convert(Number(c.maximum), c.unit),
    capacity = ref.measurement.capacity;
  check(capacity.dimension === c.dimension, '规则容量与资源物理行维度不一致');
  const effective = Number(ref.physical.effectiveCapacity) * Number(capacity.factor);
  check(max <= effective, '规则容量上限超过所选物理行有效容量');
  const loads = input.loads.map(l => ({...l, baseQuantity: convert(l.qty, l.unit, l.item)}));
  const totals =
    c.purpose === '储罐储存承载' ? loads.map(l => l.baseQuantity) : [loads.reduce((n, l) => n + l.baseQuantity, 0)];
  check(
    totals.every(q => q >= min && q <= max && q <= effective),
    '实际承载超出适配容量上下限或物理行有效容量'
  );
  return {
    rule: copy(source),
    physical: physicalResourceKey(ref),
    purpose: c.purpose,
    materials,
    categories,
    loads,
    baseUnit: c.dimension === '质量' ? 'kg' : 'm³',
    minimum: min,
    maximum: max,
    effectiveCapacity: effective,
    units: [...new Map(units.map(x => [(x.id || stable(x)) + '::' + x.usageItem, x])).values()],
    ...(input.readingBasis ? {readingBasis: input.readingBasis} : {})
  };
}
export function resourceFitBlock(s, d, ref) {
  try {
    evaluateResourceFit(s, d, ref);
    return '';
  } catch (error) {
    return error.message;
  }
}

export function resourceFitCategoryChoices(s, org, date) {
  return [
    ...new Set((s.configuration || []).filter(r => r.type === 'materialClass' && r.org === org).map(r => r.key))
  ].flatMap(key => {
    const r = resolveConfiguration(s, {type: 'materialClass', key, org, date, factory: org});
    return r.ok ? [{value: key, label: r.rule.name}] : [];
  });
}
export function resourceFitSimulationDocuments(s, r) {
  return Object.values(s.docs || {}).filter(
    d =>
      d.org === r.org &&
      compatiblePurposes(d).includes(r.content.purpose) &&
      ['PLAN', 'EQ', 'RCV', 'SHIP', 'TANK'].includes(d.code)
  );
}
export function simulateResourceFit(s, r, sample = {}) {
  const original = sample.documentId
    ? s.docs[sample.documentId]
    : resourceFitSimulationDocuments(s, r).find(d => {
        try {
          return resourceReferenceContexts(s, {...d, date: r.effective}).some(c =>
            r.content.resources.includes(physicalResourceKey(resolveResourceReference(s, c)))
          );
        } catch {
          return false;
        }
      });
  const date = sample.date || r.effective;
  validDate(date);
  const result = {
    documentId: original?.id || '',
    date,
    rule: r.id,
    version: r.version,
    provenance: '草稿规则试算，不形成业务事实',
    inputs: null,
    results: []
  };
  try {
    check(original && original.org === r.org, '请选择本组织已有业务单据作为真实负荷样本');
    const d = {...copy(original), date};
    check(compatiblePurposes(d).includes(r.content.purpose), '样本业务不适用于所选资源用途');
    result.inputs = {
      fields: copy(d.fields),
      lines: copy(d.lines),
      tankReadings: copy(d.tankReadings || []),
      concurrentFlows: copy(d.concurrentFlows || [])
    };
    const source = {
      id: r.id,
      version: r.version,
      fingerprint: configurationFingerprint(r),
      content: copy(r.content),
      scope: copy(r.scope || {}),
      evidence: r.evidence,
      attachments: copy(r.attachments || []),
      context: {org: r.org, date},
      provenance: result.provenance
    };
    const contexts = resourceReferenceContexts(s, d);
    check(contexts.length, '样本未选择明确物理资源');
    for (const context of contexts) {
      const ref = {slot: context.slot, ...resolveResourceReference(s, {...context, date})};
      if (!r.content.resources.includes(physicalResourceKey(ref))) continue;
      let evaluation;
      try {
        requireResourceReference(s, ref, {...context, date, executionDate: date});
        evaluation = evaluateWithSource(s, d, ref, source);
        result.results.push({physical: ref.physical.name, ok: true, evaluation});
      } catch (error) {
        result.results.push({physical: ref.physical.name, ok: false, reason: error.message});
      }
    }
    check(result.results.length, '样本物理资源不属于本草稿规则资源组');
    result.ok = result.results.every(x => x.ok);
  } catch (error) {
    result.ok = false;
    result.reason = error.message;
  }
  result.description = `样本 ${result.documentId || '未选择'}；模拟业务日期 ${date}；匹配草稿 ${r.id} V${r.version}；${result.results.map(x => x.physical + '：' + (x.ok ? '通过，实际负荷 ' + x.evaluation.loads.map(l => l.baseQuantity + ' ' + x.evaluation.baseUnit).join(' / ') + '；容量 ' + x.evaluation.minimum + '–' + x.evaluation.maximum + ' ' + x.evaluation.baseUnit : '阻断：' + x.reason)).join('；') || '阻断：' + result.reason}。仅试算，不写入业务事实。`;
  return result;
}
