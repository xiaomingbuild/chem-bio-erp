// WP-04 R0-pre (dependency cycles): published-resource resolution of resource-references.mjs,
// below resource-adaptation.
// Declarations moved verbatim; the original module re-exports every public name, so imports and results
// are unchanged.
import {stableConfigurationValue, configurationSnapshot, configurationFingerprint} from './configuration-rules.mjs';
import {requireThat as check, validDate} from './core.mjs';

const copy = value => (value === undefined ? undefined : structuredClone(value));
const text = value => String(value ?? '').trim();
const identity = row => row.resourceIdentity || row.source || row.id;
const effective = (s, row) => row.fields?.['生效日期'] || s.docs?.[row.source]?.date || '0000-01-01';
const names = row => [row.fields?.['资源名称'], ...(row.lines || []).map(line => line.name)].filter(Boolean);
const version = row => Number(row.resourceVersion || row.version || 1);
export function resourceFingerprint(row) {
  return stableConfigurationValue({
    org: row.org,
    identity: row.resourceIdentity,
    revisionOf: row.resourceRevisionOf,
    version: row.resourceVersion,
    fields: row.fields,
    lines: row.lines,
    attachments: row.attachments || []
  });
}
export function resourcePublicationFingerprint(row) {
  return stableConfigurationValue({
    content: resourceFingerprint(row),
    measurement: row.measurementCheck,
    review: row.calibrationReview
  });
}
export function resourceCandidates(s, {org, date, type} = {}) {
  check(text(org) && text(date), '资源解析缺少组织或业务日期');
  validDate(date);
  const all = (s.published || []).filter(row => row.code === 'RM' && row.org === org),
    stopped = new Set(all.filter(row => row.status === '停用').map(identity));
  const eligible = all.filter(
    row =>
      row.status === '有效' &&
      !stopped.has(identity(row)) &&
      effective(s, row) <= date &&
      (!type || row.fields['资源类型'] === type)
  );
  const groups = new Map();
  for (const row of eligible) {
    const key = identity(row),
      prior = groups.get(key);
    if (!prior || version(row) > version(prior)) groups.set(key, row);
    else if (version(row) === version(prior) && row.source !== prior.source)
      check(false, '同一资源身份命中冲突版本：' + key);
  }
  return [...groups.values()];
}
export function resolveResourceReference(s, context) {
  const {org, date, resource, type} = context || {};
  check(text(resource), '请选择明确资源');
  const rows = resourceCandidates(s, {org, date, type}).filter(
    row => identity(row) === resource || row.source === resource || names(row).includes(resource)
  );
  check(
    rows.length,
    context.slot === '地磅'
      ? `地磅 ${resource} 没有已发布的计量资源档案，不能出结算磅单`
      : '没有本组织业务日期适用的已发布资源：' + resource
  );
  check(rows.length === 1, '资源名称命中多个身份，请明确来源：' + resource);
  const row = rows[0];
  if (row.resourceContractVersion === 1)
    check(
      row.resourceFingerprint === resourceFingerprint(row) &&
        row.resourcePublicationFingerprint === resourcePublicationFingerprint(row),
      '资源发布内容、计量复核或依据已变，原批准已失效'
    );
  let physical;
  if (context.physicalName) {
    const exact = (row.lines || []).filter(line => line.name === context.physicalName),
      lines = exact.length
        ? exact
        : row.fields['资源名称'] === context.physicalName && (row.lines || []).length === 1
          ? row.lines
          : [];
    check(lines.length === 1, '所选物理设备没有唯一的资源明细来源');
    const line = lines[0];
    physical = {
      ...(context.equipmentId ? {equipmentId: context.equipmentId} : {}),
      lineId: line.id,
      name: line.name,
      capacity: Number(line.capacity),
      effectiveCapacity: line.effectiveCapacity == null ? null : Number(line.effectiveCapacity),
      unit: row.fields['容量单位'],
      dimension: row.measurementCheck?.capacity?.dimension || row.fields['容量维度'] || null
    };
  }
  return {
    ...(physical ? {physical} : {}),
    identity: identity(row),
    source: row.source,
    version: version(row),
    org: row.org,
    name: row.fields['资源名称'],
    type: row.fields['资源类型'],
    effective: effective(s, row),
    fingerprint: resourcePublicationFingerprint(row),
    fields: copy(row.fields),
    lines: copy(row.lines),
    attachments: copy(row.attachments || []),
    measurement: copy(row.measurementCheck),
    review: copy(row.calibrationReview),
    certificate: {
      number: row.fields['检定证书号'],
      version: row.fields['证书版本'] || row.fields['标定版本'],
      calibrationVersion: row.fields['标定版本'],
      validUntil: row.fields['检定有效期']
    },
    context: copy(context),
    provenance: row.resourceContractVersion === 1 ? '批准发布版本' : '历史计量依据待核对'
  };
}
export function requireResourceReference(
  s,
  reference,
  {org, date, executionDate, requiresCalibration = false, type, dimension} = {}
) {
  check(reference && text(org) && text(date), '业务缺少冻结资源来源或明确组织日期');
  validDate(date);
  const now = executionDate || date;
  validDate(now);
  check(reference.org === org, '资源审批来源组织与业务不一致');
  const source = (s.published || []).find(
    row => row.code === 'RM' && row.org === org && row.source === reference.source
  );
  check(source && source.status === '有效', '资源审批来源已停用或失效');
  check(resourcePublicationFingerprint(source) === reference.fingerprint, '资源审批来源内容、证书或依据被改写');
  const expected = resolveResourceReference(
    {...s, published: [source]},
    {
      org,
      date,
      resource: source.source,
      equipmentId: reference.context?.equipmentId,
      physicalName: reference.context?.physicalName
    }
  );
  for (const key of [
    'physical',
    'identity',
    'source',
    'version',
    'name',
    'type',
    'effective',
    'fields',
    'lines',
    'attachments',
    'measurement',
    'review',
    'certificate'
  ])
    check(
      stableConfigurationValue(reference[key]) === stableConfigurationValue(expected[key]),
      '资源冻结来源明细、证书或复核被改写：' + key
    );
  if (type) check(reference.type === type, '业务引用资源类别不符：' + type);
  if (dimension) {
    const actual =
      reference.measurement?.capacity?.dimension ||
      reference.fields['容量维度'] ||
      (reference.fields['容量单位'] === 'kg' ? '质量' : undefined);
    check(actual === dimension, '资源容量维度不符；没有批准转换依据不得将 kg 与 m³ 混算');
  }
  check(
    !(s.published || []).some(
      row => row.code === 'RM' && row.org === org && identity(row) === reference.identity && row.status === '停用'
    ),
    '资源身份已停用，旧快照不得绕过当前限制'
  );
  check(reference.effective <= date, '资源尚未在业务日期生效');
  const unitBasis = reference.measurement?.capacity?.basis,
    legacyUnit =
      source.resourceContractVersion !== 1 &&
      !(s.configuration || []).some(row => row.id === reference.measurement?.unitRule)
        ? configurationSnapshot(s, {
            type: 'unit',
            key: '*:' + reference.fields['容量单位'],
            org,
            date: now,
            factory: org,
            resource: reference.name
          })
        : null,
    unitId = unitBasis?.id || legacyUnit?.id || reference.measurement?.unitRule;
  if (unitId && unitId !== 'SI-volume') {
    const unit = (s.configuration || []).find(row => row.id === unitId && row.type === 'unit' && row.org === org);
    check(
      unit && unit.status === '有效' && (!unit.retiredAt || unit.retiredAt > now),
      '资源冻结计量依据已停用或失效，不能继续用于当前业务'
    );
    if (unitBasis?.fingerprint)
      check(configurationFingerprint(unit) === unitBasis.fingerprint, '资源冻结计量依据内容被改写，须重新批准资源版本');
  }
  if (requiresCalibration) {
    check(
      reference.review?.status === '已通过' &&
        text(reference.certificate?.number) &&
        text(reference.certificate?.version),
      '资源缺少独立计量复核或证书版本'
    );
    check(
      validDate(reference.certificate.validUntil) >= now,
      '冻结计量证书检定有效期在当前执行日期已到期，请按有效版本重新确认业务'
    );
  }
  return reference;
}
// The caller supplies the document's actual fields. No implicit organization, current date or guessed device.
export function resourceReferenceContexts(s, d) {
  const context = (slot, resource, requiresCalibration = true) => ({
    slot,
    org: d.org,
    date: d.date,
    resource,
    requiresCalibration
  });
  if (['PLAN', 'EQ'].includes(d.code)) {
    const selected = d.fields['设备'];
    if (!selected) return [];
    const equipment = (s.equipment || []).find(row => row.id === selected && (!row.org || row.org === d.org));
    check(equipment, '设备不存在或不属于当前组织');
    return [
      {
        ...context('设备', equipment.resourceIdentity || equipment.resource),
        equipmentId: equipment.id,
        physicalName: equipment.name || equipment.id
      }
    ];
  }
  if (['RCV', 'SHIP'].includes(d.code))
    return d.fields['地磅编号']
      ? [
          {
            ...context('地磅', d.fields['地磅编号']),
            date: String(d.fields['毛重时间'] || '').slice(0, 10) || d.date,
            type: '器具',
            dimension: '质量',
            physicalName: d.fields['地磅编号']
          }
        ]
      : [];
  if (d.code === 'TANK')
    return ['来源罐', '目标罐']
      .filter(slot => d.fields[slot])
      .map(slot => ({...context(slot, d.fields[slot]), physicalName: d.fields[slot]}));
  return [];
}
export {copy, text, identity, effective, version};
