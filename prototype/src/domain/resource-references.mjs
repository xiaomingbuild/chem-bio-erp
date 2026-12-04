import {evaluateResourceFit} from './resource-adaptation.mjs';
import {requireThat as check, validDate} from './core.mjs';
import {configurationSnapshot, stableConfigurationValue} from './configuration-rules.mjs';
import {
  copy,
  text,
  identity,
  effective,
  version,
  resourceFingerprint,
  resourceCandidates,
  resolveResourceReference,
  requireResourceReference,
  resourceReferenceContexts
} from './resource-resolution.mjs';
export {
  resourceFingerprint,
  resourcePublicationFingerprint,
  resourceCandidates,
  resolveResourceReference,
  requireResourceReference,
  resourceReferenceContexts
} from './resource-resolution.mjs';
export const resourceDimensions = ['质量', '体积'];
export const resourceVolumeUnits = [
  {unit: 'm³', factor: 1},
  {unit: 'L', factor: 0.001}
];
const approvedFields = fields => Object.fromEntries(Object.entries(fields || {}).filter(([key]) => key !== '包装方式'));
export function resourceSubmissionFingerprint(row) {
  return resourceFingerprint({...row, fields: approvedFields(row.fields)});
}
export function resourceCapacity(s, d, on) {
  const dimension = text(d.fields['容量维度']),
    unit = text(d.fields['容量单位']);
  check(resourceDimensions.includes(dimension), '请选择明确的容量维度：质量或体积');
  const rated = Number(d.fields['容积']),
    usable = Number(d.fields['有效容量']);
  check(Number.isFinite(rated) && rated > 0, '额定容量须大于零');
  check(
    text(d.fields['有效容量']) && Number.isFinite(usable) && usable > 0 && usable <= rated,
    '有效容量须大于零且不得超过额定容量'
  );
  if (dimension === '体积') {
    const standard = resourceVolumeUnits.find(row => row.unit === unit);
    check(standard, '体积容量仅支持明确的 m³ 或 L，不能按质量单位换算');
    return {
      dimension,
      unit,
      rated,
      effective: usable,
      baseUnit: 'm³',
      factor: standard.factor,
      basis: {kind: '同维度单位定义', name: '立方米/升', statement: '1 L = 0.001 m³；不含任何质量或密度换算'}
    };
  }
  check(!resourceVolumeUnits.some(row => row.unit === unit), '质量容量不能使用体积单位；没有批准换算依据不得混算');
  const source = configurationSnapshot(s, {
    type: 'unit',
    key: '*:' + unit,
    org: d.org,
    date: on,
    factory: d.org,
    resource: d.fields['资源名称'],
    ...(d.fields['产线'] ? {line: d.fields['产线']} : {})
  });
  check(source.content.base === 'kg', '质量容量须引用以 kg 为基准的有效计量规则');
  return {
    dimension,
    unit,
    rated,
    effective: usable,
    baseUnit: 'kg',
    factor: Number(source.content.factor),
    basis: source
  };
}
export function validateResourceIdentity(s, d) {
  if (d.resourceContractVersion !== 1) return;
  check(text(d.org) && text(d.fields['资源名称']), '资源须有明确组织与名称');
  check(['仓库', '库位', '储罐', '器具'].includes(d.fields['资源类型']), '请选择已有资源类别');
  validDate(d.fields['生效日期']);
  check(text(d.fields['资源规格']) && text(d.fields['规格依据']), '资源规格与依据须完整');
  check(['演示资料', '正式资料'].includes(d.fields['资料属性']), '请标明资源依据为演示资料或正式资料');
  if (['储罐', '器具'].includes(d.fields['资源类型'])) check(text(d.fields['证书版本']), '请填写计量证书版本');
  if (d.resourceRevisionOf) {
    const old = (s.published || []).find(p => p.code === 'RM' && p.source === d.resourceRevisionOf && p.org === d.org);
    check(old, '资源修订须引用本组织已发布版本');
    check(
      d.resourceIdentity === identity(old) && d.fields['资源名称'] === old.fields['资源名称'],
      '资源修订须保留稳定身份及名称'
    );
    check(d.resourceVersion === version(old) + 1, '资源修订版本须承接前版本');
    check(d.fields['生效日期'] > effective(s, old), '资源修订生效日期须晚于原版本');
    check(
      !(s.published || []).some(
        p =>
          p.code === 'RM' &&
          p.org === d.org &&
          identity(p) === d.resourceIdentity &&
          version(p) >= d.resourceVersion &&
          p.source !== d.id
      ),
      '资源已发布另一修订，请重新承接最新版本'
    );
  } else {
    check(
      !(s.published || []).some(
        p => p.code === 'RM' && p.org === d.org && p.fields['资源名称'] === d.fields['资源名称'] && p.source !== d.id
      ),
      '同名资源已存在，请通过明确的资源修订入口办理'
    );
    check(
      d.resourceIdentity === d.id && d.resourceVersion === 1,
      '新资源须由新建入口建立稳定身份及版本，不能冒用其他身份'
    );
  }
  for (const line of d.lines || []) {
    const name = text(line.name);
    if (!name) continue;
    const registered = (s.published || []).find(
      row =>
        row.code === 'RM' &&
        row.org === d.org &&
        row.source !== d.id &&
        identity(row) !== d.resourceIdentity &&
        (row.lines || []).some(existing => text(existing.name) === name)
    );
    check(!registered, '物理资源「' + name + '」已属于另一稳定资源身份，停用或历史身份也不得借新母档复用');
  }
  if (!['草稿', '已退回'].includes(d.status)) {
    check(
      d.snapshot?.resourceFingerprint === resourceSubmissionFingerprint(d),
      '资源组织、身份、规格、证书或附件已偏离审批版本，请退回重审'
    );
    check(
      stableConfigurationValue({fields: approvedFields(d.fields), lines: d.lines}) ===
        stableConfigurationValue({fields: approvedFields(d.snapshot?.fields), lines: d.snapshot?.lines}),
      '资源规格、容量或证书已偏离审批版本，请退回重审'
    );
  }
}
export function prepareResourceRevision(s, source, d) {
  const old = (s.published || []).find(p => p.code === 'RM' && p.source === source && p.org === d.org);
  check(d.code === 'RM' && d.status === '草稿' && old, '请从本组织已发布资源建立修订草稿');
  d.fields = copy(old.fields);
  d.lines = copy(old.lines);
  d.attachments = copy(old.attachments || []);
  d.resourceContractVersion = 1;
  d.resourceRevisionOf = old.source;
  d.resourceIdentity = identity(old);
  d.resourceVersion = version(old) + 1;
  for (const key of ['measurementCheck', 'calibrationReview', 'resourceApprovalFingerprint']) delete d[key];
  return d;
}
export function publishResourceIdentity(s, d, record) {
  if (d.resourceContractVersion !== 1) return record;
  validateResourceIdentity(s, d);
  d.resourceIdentity ||= d.id;
  d.resourceVersion ||= 1;
  Object.assign(record, {
    resourceContractVersion: 1,
    resourceIdentity: d.resourceIdentity,
    resourceVersion: d.resourceVersion,
    ...(d.resourceRevisionOf ? {resourceRevisionOf: d.resourceRevisionOf} : {}),
    attachments: copy(d.attachments || [])
  });
  record.resourceFingerprint = resourceFingerprint(record);
  return record;
}
export function resourcePhysicalCandidates(s, context) {
  return resourceCandidates(s, context).flatMap(row =>
    (row.lines || []).map(line => {
      const selected = {...context, resource: row.source, physicalName: line.name};
      let block = '';
      try {
        const ref = resolveResourceReference(s, selected);
        requireResourceReference(s, ref, {
          ...context,
          executionDate: [s.accessDate, context.date].filter(Boolean).sort().at(-1),
          requiresCalibration: true
        });
      } catch (error) {
        block = error.message;
      }
      return {...row, physicalName: line.name, physicalLine: line.id, block};
    })
  );
}
export function resourceApprovalBasis(d, measurement) {
  if (d.resourceContractVersion !== 1)
    return {
      measurement,
      fields: {检定证书号: d.fields['检定证书号'], 标定版本: d.fields['标定版本'], 检定有效期: d.fields['检定有效期']}
    };
  const {on, ...content} = measurement;
  return {measurement: content, fingerprint: resourceFingerprint({...d, fields: approvedFields(d.fields)})};
}

export function previewResourceReferences(s, d) {
  const contexts = resourceReferenceContexts(s, d);
  check(contexts.length, '请先选择本组织已发布资源');
  return {
    context: {org: d.org, date: d.date},
    references: contexts.map(context => {
      const parent = s.docs[d.source || d.fields['工单']],
        inherited =
          d.code === 'EQ' &&
          parent?.code === 'PLAN' &&
          parent.org === d.org &&
          parent.resourceReferences?.find(row => row.slot === context.slot && row.identity === context.resource);
      const reference = inherited
        ? {...copy(inherited), context: copy(context), inheritedFrom: parent.id}
        : {slot: context.slot, ...resolveResourceReference(s, context)};
      if (d.resourceFitContractVersion === 1) {
        requireResourceReference(s, reference, {
          ...context,
          executionDate: [s.accessDate, context.date].filter(Boolean).sort().at(-1)
        });
        if (inherited) {
          check(inherited.adaptation, '来源生产计划缺少批准适配依据，须先补证重审');
          evaluateResourceFit(s, d, reference, {frozen: inherited.adaptation});
        } else reference.adaptation = evaluateResourceFit(s, d, reference);
      }
      return reference;
    })
  };
}
export function saveResourcePreview(s, d, provided) {
  if (d.resourceReferenceContractVersion !== 1) return;
  if (provided !== undefined) {
    d.resourcePreview = copy(provided);
    return;
  }
  try {
    d.resourcePreview = previewResourceReferences(s, d);
    delete d.resourcePreviewError;
  } catch (error) {
    delete d.resourcePreview;
    d.resourcePreviewError = error.message;
  }
}
export function requireDocumentResourceReferences(s, d, {executing = false} = {}) {
  if (d.resourceReferenceContractVersion !== 1) return;
  const contexts = resourceReferenceContexts(s, d);
  if (!contexts.length) {
    check(['草稿', '已退回'].includes(d.status) || !d.resourceReferences?.length, '业务已移除审批资源来源，须退回重审');
    return;
  }
  if (['草稿', '已退回'].includes(d.status)) {
    const preview = previewResourceReferences(s, d);
    check(d.resourcePreview, '请先预览并保存资源及证书来源');
    check(
      stableConfigurationValue(d.resourcePreview) === stableConfigurationValue(preview),
      '资源或计量证书版本已变化，请重新预览后提交；原输入已保留'
    );
    d.resourceReferences = copy(preview.references);
  } else {
    const approved =
      d.code === 'SHIP' ? d.shipmentWeighingReview?.basis?.resourceReferences : d.snapshot?.resourceReferences;
    if (d.code === 'SHIP' && !approved) {
      if (!executing) return;
      check(false, '发货须先完成装车计量独立复核');
    }
    check(
      stableConfigurationValue(d.resourceReferences) === stableConfigurationValue(approved) && !!approved,
      '资源来源已偏离审批/计量复核快照，须退回重审'
    );
  }
  for (const context of contexts) {
    const reference = d.resourceReferences?.find(row => row.slot === context.slot);
    check(reference, '缺少审批资源来源：' + context.slot);
    check(
      stableConfigurationValue(reference.context) === stableConfigurationValue(context),
      '业务所选物理设备或资源上下文已偏离审批来源'
    );
    requireResourceReference(s, reference, {
      ...context,
      executionDate: executing ? [s.accessDate, d.date].filter(Boolean).sort().at(-1) : d.date
    });
    if (d.resourceFitContractVersion === 1) {
      check(reference.adaptation, '缺少批准的资源适配来源');
      evaluateResourceFit(s, d, reference, {frozen: reference.adaptation});
    }
  }
}

export function captureShipmentResourceReferences(s, d) {
  if (d.resourceReferenceContractVersion !== 1 || d.code !== 'SHIP') return;
  const current = previewResourceReferences(s, d);
  check(
    d.resourcePreview && stableConfigurationValue(d.resourcePreview) === stableConfigurationValue(current),
    '资源或计量证书版本已变化，请重新确认资源来源预览'
  );
  d.resourceReferences = copy(current.references);
  for (const reference of d.resourceReferences) {
    requireResourceReference(s, reference, {
      ...reference.context,
      executionDate: [s.accessDate, d.date, reference.context.date].filter(Boolean).sort().at(-1)
    });
    if (d.resourceFitContractVersion === 1) evaluateResourceFit(s, d, reference, {frozen: reference.adaptation});
  }
}
