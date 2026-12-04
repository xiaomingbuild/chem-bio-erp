import {activeWarehouseRules} from './warehouse-configuration.mjs';
import {
  resourceCapacity,
  resourcePublicationFingerprint,
  validateResourceIdentity,
  publishResourceIdentity,
  resourceApprovalBasis,
  resolveResourceReference,
  requireResourceReference
} from './resource-references.mjs';
import {requireThat as check, validDate} from './core.mjs';
import {ruleAt} from './configuration.mjs';

// Tanks and vessels are booked by production plans; warehouses and locations stay mastered by the versioned
// warehouse configuration (CFG), so a resource record only references them.
export const bookableResourceTypes = ['储罐', '器具'];
const text = value => String(value ?? '').trim();
function configuredStorage(s, org, on) {
  const rows = activeWarehouseRules(s, org, on);
  return new Set(rows.flatMap(row => [row.content?.name, ...(row.content?.locations || [])]).filter(Boolean));
}

// F-RM-N03: capacity is a positive number in a configured unit and the calibration of a bookable vessel is valid
// on the business date. Volume units and the temperature pairing of tank tables are not configured (pending the
// metering policy, F-RM-N05 / F-TANK), so only units with a current conversion rule can be selected.
export function validateResourceMeasurement(s, d, on) {
  validateResourceIdentity(s, d);
  const capacity = d.resourceContractVersion === 1 ? resourceCapacity(s, d, d.fields['生效日期']) : null;
  const volume = d.fields['容积'];
  check(
    text(volume) !== '' && Number.isFinite(Number(volume)) && Number(volume) > 0,
    '容积须为大于零的数字；零容量资源不能送审、批准或发布'
  );
  const unit = text(d.fields['容量单位']);
  check(unit, '请选择容量单位');
  const rule = capacity
    ? {id: capacity.basis.id || 'SI-volume', version: capacity.basis.version || 1, content: {factor: capacity.factor}}
    : ruleAt(s, 'unit', '*:' + unit, on, d.org);
  check(
    rule && Number(rule.content?.factor) > 0,
    `容量单位 ${unit} 没有当前有效的计量换算规则；体积单位及温度修正须先确认计量口径`
  );
  const type = text(d.fields['资源类型']),
    calibration = text(d.fields['检定有效期']);
  if (bookableResourceTypes.includes(type)) {
    check(calibration, '储罐或器具须填写检定有效期');
    check(text(d.fields['检定证书号']), '储罐或器具须填写检定证书号');
    check(text(d.fields['标定版本']), '储罐或器具须填写标定版本');
    const certificateOn = capacity ? [on, d.fields['生效日期']].sort().at(-1) : on;
    check(
      validDate(calibration) >= certificateOn,
      `检定有效期 ${calibration} 早于${capacity ? '业务/生效日期' : '业务日期'} ${certificateOn}，过期计量器具不能送审、批准或发布`
    );
  } else if (calibration) validDate(calibration);
  const storage = ['仓库', '库位'].includes(type) ? configuredStorage(s, d.org, on) : null;
  check(d.lines.length > 0, '请登记至少一个库位或资源');
  const names = new Set();
  const lines = d.lines.map((line, index) => {
    const name = text(line.name);
    check(name, `第${index + 1}行：请填写库位/资源`);
    check(!names.has(name), `第${index + 1}行：同一资源档案中库位/资源重复`);
    names.add(name);
    check(text(line.capacity) !== '' && Number(line.capacity) > 0, `第${index + 1}行：额定容量须大于零`);
    if (storage)
      check(storage.has(name), `第${index + 1}行：${name} 不是仓库配置中有效的仓库或库位；库位主数据由仓库配置维护`);
    if (capacity) {
      check(Number(line.capacity) <= capacity.rated, `第${index + 1}行：额定容量不能超过资源额定容量`);
      check(
        Number(line.effectiveCapacity) > 0 &&
          Number(line.effectiveCapacity) <= Number(line.capacity) &&
          Number(line.effectiveCapacity) <= capacity.effective,
        `第${index + 1}行：有效容量须大于零且不超过额定/资源有效容量`
      );
    }
    return {
      line: line.id,
      name,
      capacity: Number(line.capacity),
      ...(capacity ? {effectiveCapacity: Number(line.effectiveCapacity)} : {})
    };
  });
  return {
    on,
    volume: Number(volume),
    unit,
    unitRule: rule.id,
    unitVersion: rule.version,
    type,
    calibration: calibration || null,
    certificate: text(d.fields['检定证书号']) || null,
    calibrationVersion: text(d.fields['标定版本']) || null,
    bookable: bookableResourceTypes.includes(type),
    lines,
    ...(capacity
      ? {
          capacity,
          certificateVersion: d.fields['证书版本'],
          resourceSpecification: d.fields['资源规格'],
          evidence: d.fields['规格依据']
        }
      : {})
  };
}

const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
export function reviewResourceCalibration(s, d, values, user) {
  check(d.code === 'RM' && d.status === '已批准', '计量复核只适用于已批准的仓储资源版本');
  check(user.role === '审核员' && user.id !== d.maker, '计量复核须由不同于经办人的独立审核岗位办理');
  const measurement = validateResourceMeasurement(s, d, [s.accessDate, d.date].filter(Boolean).sort().at(-1));
  check(measurement.bookable, '当前资源类型无需计量负责人复核');
  check(text(values.reason), '请填写检定证书与标定版本复核依据');
  const basis = resourceApprovalBasis(d, measurement);
  if (d.calibrationReview?.requestId === values.requestId) {
    check(
      d.calibrationReview.reviewer === user.id &&
        d.calibrationReview.reason === text(values.reason) &&
        same(d.calibrationReview.basis, basis),
      '同一计量复核标识对应不同内容'
    );
    return false;
  }
  check(text(values.requestId), '计量复核缺少本次操作标识');
  if (d.calibrationReview) (d.calibrationReviewHistory ||= []).push(structuredClone(d.calibrationReview));
  d.calibrationReview = {
    status: '已通过',
    requestId: text(values.requestId),
    reviewer: user.id,
    reviewerName: user.name,
    on: s.accessDate || d.date,
    reason: text(values.reason),
    basis
  };
  d.execution = '计量已核验';
  d.result = '检定证书与标定版本已由独立计量岗位复核，可发布资源版本';
  return true;
}
export function requireResourceCalibrationReview(s, d) {
  const measurement = validateResourceMeasurement(s, d, [s.accessDate, d.date].filter(Boolean).sort().at(-1));
  if (!measurement.bookable) return null;
  const review = d.calibrationReview;
  check(review?.status === '已通过' && review.reviewer !== d.maker, '缺少当前资源版本的独立计量复核');
  const basis = resourceApprovalBasis(d, measurement);
  check(same(review.basis, basis), '检定证书、标定版本或有效期已变化，请重新办理计量复核');
  return review;
}

// F-RM-N06: publication registers bookable vessels for planning without switching their physical state: a new vessel
// enters the equipment register as 待清洗, an existing one only moves its resource reference to this version.
export function registerPublishedResource(s, d, record) {
  if (d.resourceContractVersion === 1) requireResourceCalibrationReview(s, d);
  publishResourceIdentity(s, d, record);
  record.measurementCheck = structuredClone(d.measurementCheck || null);
  record.calibrationReview = structuredClone(d.calibrationReview || null);
  if (d.resourceContractVersion === 1) record.resourcePublicationFingerprint = resourcePublicationFingerprint(record);
  if (!bookableResourceTypes.includes(text(d.fields['资源类型']))) return [];

  return d.lines.map(line => {
    const physical = text(line.name),
      prior = s.equipment.find(
        row =>
          row.id === physical &&
          (!row.resource || (s.published || []).some(p => p.source === row.resource && p.org === d.org))
      );
    const id = d.resourceContractVersion === 1 ? prior?.id || `${d.org}::${physical}` : physical,
      reference = {
        resource: d.id,
        resourceVersion: record.version,
        resourceType: d.fields['资源类型'],
        capacity: Number(line.capacity),
        capacityUnit: d.fields['容量单位'],
        ...(d.resourceContractVersion === 1
          ? {
              org: d.org,
              resourceIdentity: d.resourceIdentity,
              resourceVersion: d.resourceVersion,
              resourceContractVersion: 1,
              name: physical,
              effectiveCapacity: Number(line.effectiveCapacity),
              capacityDimension: d.fields['容量维度']
            }
          : {})
      };
    const existing = s.equipment.find(row => row.id === id);
    if (existing) {
      if (existing.resource && existing.resource !== d.id)
        (existing.resourceHistory ||= []).push({
          resource: existing.resource,
          resourceVersion: existing.resourceVersion
        });
      Object.assign(existing, reference);
      return {id, registered: false};
    }
    s.equipment.push({id, clean: false, state: '待清洗', ...reference});
    return {id, registered: true};
  });
}

// Planning may book only equipment whose resource record is published and not deactivated.
export function equipmentResourceBlock(s, equipment, context = {}) {
  if (!equipment) return '设备不存在';
  const assigned = (s.published || []).find(row => row.code === 'RM' && row.source === equipment.resource);
  if (assigned?.status === '停用') return `设备资源档案 ${equipment.resource} 已停用，不能用于新计划`;
  if (equipment.resourceContractVersion === 1 || context.contractVersion === 1) {
    try {
      const reference = resolveResourceReference(s, {
        ...context,
        resource: equipment.resourceIdentity || equipment.resource
      });
      requireResourceReference(s, reference, {...context, requiresCalibration: true});
      return '';
    } catch (error) {
      return error.message;
    }
  }
  if (!equipment.resource) return '设备没有已发布的仓储资源档案，不能用于新计划';
  const record = (s.published || []).filter(row => row.code === 'RM' && row.source === equipment.resource).at(-1);
  if (!record) return '设备引用的资源档案尚未发布';
  if (record.status !== '有效') return `设备资源档案 ${equipment.resource} 已停用，不能用于新计划`;
  return '';
}
