import {copy, requireThat as check, validDate} from './core.mjs';
import {
  configurationFingerprint,
  resolveConfiguration,
  stableConfigurationValue as signature
} from './configuration-rules.mjs';
import {effectiveMaterialChoices} from './material-coding.mjs';
import {requireResourceReference} from './resource-references.mjs';

export const firstUseProduct = 'FIRST_USE';
export const cleaningScopeDimensions = [
  'factory',
  'resource',
  'previousProduct',
  'nextProduct',
  'previousCategory',
  'nextCategory'
];
const text = value => typeof value === 'string' && value.trim().length > 0;
const positive = value => Number.isSafeInteger(value) && value > 0;
const physicalKey = value => text(value) && value.split('::').length === 2 && value.split('::').every(text);
function json(value, seen = new Set()) {
  check(
    value !== undefined && typeof value !== 'function' && typeof value !== 'symbol' && typeof value !== 'bigint',
    '清洗依据须为可备份的 JSON 数据'
  );
  if (value === null || typeof value !== 'object') {
    check(typeof value !== 'number' || Number.isFinite(value), '清洗依据包含无效数字');
    return;
  }
  check(
    !seen.has(value) && (Array.isArray(value) || Object.getPrototypeOf(value) === Object.prototype),
    '清洗依据包含非 JSON 对象或循环引用'
  );
  seen.add(value);
  for (const child of Object.values(value)) json(child, seen);
  seen.delete(value);
}
function attachments(rows, label) {
  check(Array.isArray(rows) && rows.length > 0, label + '须附可核查文件');
  const ids = new Set();
  for (const row of rows) {
    check(
      text(row.id) &&
        !ids.has(row.id) &&
        text(row.name) &&
        positive(row.version) &&
        positive(row.size) &&
        /^data:[^,]*;base64,[A-Za-z0-9+/]+={0,2}$/.test(row.data || ''),
      label + '附件须有唯一标识、版本、文件名、大小和实际内容'
    );
    const encoded = row.data.slice(row.data.indexOf(',') + 1);
    let decoded;
    try {
      check(encoded.length % 4 === 0, label + '附件编码不完整');
      decoded = atob(encoded);
      check(btoa(decoded) === encoded, label + '附件编码不规范');
    } catch {
      check(false, label + '附件没有有效文件字节');
    }
    check(decoded.length === row.size, label + '附件声明大小与实际文件字节不一致');
    ids.add(row.id);
  }
}
// Business wall-clock minutes are encoded deterministically; never substitute machine time.
export function cleaningTime(value) {
  check(typeof value === 'string' && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(value), '清洗时间须精确到分钟');
  validDate(value.slice(0, 10));
  const hour = Number(value.slice(11, 13)),
    minute = Number(value.slice(14, 16));
  check(hour < 24 && minute < 60, '清洗时间无效');
  return Date.parse(value + ':00Z');
}
export function validateCleaningStandardRule(rule) {
  json(rule);
  check(rule.type === 'cleaningMatrix' && rule.key === 'matrix', '清洗矩阵须使用固定类型和业务编码');
  check(text(rule.id) && text(rule.org) && positive(rule.version), '清洗标准缺少组织或来源版本');
  validDate(rule.effective);
  if (rule.ended) check(validDate(rule.ended) > rule.effective, '清洗标准结束日期须晚于生效日期');
  const scope = rule.scope;
  check(scope && typeof scope === 'object' && !Array.isArray(scope), '清洗标准须明确适用范围');
  check(
    Object.keys(scope).every(key => cleaningScopeDimensions.includes(key) && text(scope[key])),
    '清洗矩阵含不支持或空白的范围维度'
  );
  check(physicalKey(scope.resource), '清洗标准须明确单个物理设备身份');
  check(
    (text(scope.previousProduct) || text(scope.previousCategory)) &&
      (text(scope.nextProduct) || text(scope.nextCategory)),
    '清洗标准须明确前后产品或存货分类'
  );
  check(
    scope.nextProduct !== firstUseProduct && scope.nextCategory !== firstUseProduct,
    '首次使用不能作为后产品或后分类'
  );
  if (scope.previousProduct === firstUseProduct || scope.previousCategory === firstUseProduct)
    check(
      scope.previousProduct === firstUseProduct && scope.previousCategory === firstUseProduct,
      '首次使用须同时明确前产品与前分类'
    );
  const c = rule.content;
  check(c && text(c.sopNumber) && text(c.sopVersion) && text(c.basis), '清洗标准须有 SOP 编号、版本和依据');
  attachments(rule.attachments, '清洗标准');
  check(c.reviewRequired === true, '清洗须独立质量复核，不能取消');
  check(Array.isArray(c.checks) && c.checks.length > 0, '清洗标准须有检查项目');
  const ids = new Set();
  for (const row of c.checks) {
    check(
      text(row.id) && !ids.has(row.id) && text(row.name) && text(row.criterion),
      '检查项目须有唯一标识、名称和判定依据'
    );
    ids.add(row.id);
    check(
      Object.keys(row).every(k => ['id', 'name', 'criterion'].includes(k)),
      '清洗标准不能预置实际结果或操作人'
    );
  }
  const v = c.validity;
  check(
    v &&
      positive(v.durationMinutes) &&
      ['actualEnd', 'reviewedAt'].includes(v.origin) &&
      ['useStart', 'entireUseWindow'].includes(v.coverage) &&
      text(v.basis),
    '清洗有效期须明确正整数分钟、起算点、覆盖窗口和依据'
  );
  check(v.durationMinutes <= Number.MAX_SAFE_INTEGER / 60000, '清洗有效期超出可计算范围');
  return true;
}
// Structural contracts only. Live material/resource approval and current availability
// must be checked by the phase-two consumer before these facts can authorize a command.
export function validateCleaningContextContract(context) {
  json(context);
  check(text(context.org) && text(context.factory), '清洗上下文缺少组织和工厂');
  validDate(context.date);
  check(Number.isSafeInteger(context.useRevision) && context.useRevision >= 0, '设备使用轮次无效');
  check(
    physicalKey(context.resource) &&
      context.physical?.key === context.resource &&
      text(context.physical.source) &&
      positive(context.physical.version) &&
      text(context.physical.fingerprint),
    '清洗上下文缺少物理设备来源'
  );
  for (const side of ['previous', 'next']) {
    const ref = context[side];
    check(ref && text(ref.identity) && text(ref.category), '清洗上下文缺少前后产品稳定身份与分类');
    if (side === 'previous' && ref.identity === firstUseProduct) {
      check(
        ref.category === firstUseProduct &&
          context.previousMode === 'firstUse' &&
          context.useRevision === 0 &&
          !context.lastUse,
        '已使用或未知历史设备不能声明首次使用'
      );
      check(text(context.previousEvidence?.basis), '首次使用须明确核对依据');
      attachments(context.previousEvidence?.attachments, '首次使用核对');
    } else {
      check(
        ref.identity !== firstUseProduct &&
          ref.category !== firstUseProduct &&
          text(ref.source) &&
          positive(ref.version) &&
          text(ref.fingerprint) &&
          ref.classification?.key === ref.category &&
          text(ref.classification.id) &&
          positive(ref.classification.version) &&
          text(ref.classification.fingerprint),
        '清洗产品与分类须有完整来源版本'
      );
    }
    check(
      context[side + 'Product'] === ref.identity && context[side + 'Category'] === ref.category,
      '清洗解析上下文与产品来源不一致'
    );
  }
  if (context.previousMode === 'actualUse') {
    check(
      text(context.lastUse?.document) &&
        text(context.lastUse?.order) &&
        context.lastUse.product === context.previous.identity &&
        context.lastUse.physical === context.resource,
      '最近实际使用与前产品、物理设备不一致'
    );
    cleaningTime(context.lastUse.actualEnd);
  } else if (context.previousMode === 'historicalVerification') {
    check(!context.lastUse?.product, '已有明确实际前产品来源，不得改为历史核对替换');
    check(
      context.previous.identity !== firstUseProduct && text(context.previousEvidence?.basis),
      '历史残留须明确本次核对依据'
    );
    attachments(context.previousEvidence.attachments, '历史残留核对');
  } else
    check(
      context.previousMode === 'firstUse' && context.previous.identity === firstUseProduct,
      '前产品来源须明确实际使用、历史核对或首次使用'
    );
  if (context.plannedStart) cleaningTime(context.plannedStart);
  return true;
}
export function cleaningRequirementsContract(rule, context) {
  validateCleaningStandardRule(rule);
  validateCleaningContextContract(context);
  check(
    rule.org === context.org && rule.contractVersion === 1 && rule.status === '有效',
    '清洗标准须来自本组织批准发布版本'
  );
  const fingerprint = configurationFingerprint(rule);
  check(
    rule.approvedFingerprint === fingerprint && rule.publishedFingerprint === fingerprint,
    '清洗标准原批准或发布指纹失效'
  );
  check(
    rule.effective <= context.date &&
      (!rule.ended || context.date < rule.ended) &&
      (!rule.retiredAt || context.date < rule.retiredAt),
    '清洗标准在业务日期不适用'
  );
  // Validates an already selected rule. This does not resolve precedence or select a rule.
  check(
    Object.entries(rule.scope).every(([key, value]) => context[key] === value),
    '已选清洗标准与完整业务上下文不符'
  );
  return {
    contractVersion: 1,
    rule: copy(rule),
    source: {
      id: rule.id,
      version: rule.version,
      fingerprint,
      scope: copy(rule.scope),
      content: copy(rule.content),
      attachments: copy(rule.attachments),
      evidence: rule.evidence || ''
    },
    context: copy(context),
    requirements: copy(rule.content.checks),
    actual: {
      rows: rule.content.checks.map(row => ({id: row.id, pass: null, result: '', operator: ''})),
      actualStart: '',
      actualEnd: '',
      attachments: []
    }
  };
}
export function resolveCleaningStandard(state, context) {
  validateCleaningContextContract(context);
  const resolved = resolveConfiguration(state, {
    type: 'cleaningMatrix',
    key: 'matrix',
    org: context.org,
    date: context.date,
    factory: context.factory,
    resource: context.resource,
    previousProduct: context.previousProduct,
    nextProduct: context.nextProduct,
    previousCategory: context.previousCategory,
    nextCategory: context.nextCategory
  });
  check(resolved.ok, resolved.message);
  validateCleaningStandardRule(resolved.rule);
  return cleaningRequirementsContract(resolved.rule, context);
}
export function simulateCleaningStandard(rule, context = {}) {
  validateCleaningStandardRule(rule);
  const supplied = Object.keys(context).length > 0;
  if (!supplied)
    return {
      ok: true,
      selected: rule.id,
      checks: rule.content.checks.length,
      description: `${rule.content.sopNumber} / ${rule.content.sopVersion}；${rule.content.checks.length} 项检查；有效 ${rule.content.validity.durationMinutes} 分钟`
    };
  const missing = [
    'org',
    'factory',
    'date',
    'resource',
    'previousProduct',
    'nextProduct',
    'previousCategory',
    'nextCategory'
  ].filter(key => context[key] === undefined || context[key] === null || context[key] === '');
  check(!missing.length, '清洗试算缺少实际上下文：' + missing.join('、'));
  const mismatch = Object.entries(rule.scope)
    .filter(([key, value]) => context[key] !== value)
    .map(([key]) => key);
  check(!mismatch.length, '清洗试算上下文不适用当前版本：' + mismatch.join('、'));
  return {
    ok: true,
    selected: rule.id,
    scope: copy(rule.scope),
    checks: copy(rule.content.checks),
    description: `命中 ${rule.id} v${rule.version}；${rule.content.sopNumber} / ${rule.content.sopVersion}；${rule.content.checks.length} 项检查`
  };
}
function materialSource(state, org, date, identity, expected) {
  const choice = effectiveMaterialChoices(state, {org, date}).find(row => row.id === identity);
  check(choice, '清洗上下文引用的物料身份已停用或在业务日期不可用：' + identity);
  if (expected) {
    check(
      choice.source === expected.source && choice.version === expected.version,
      '清洗上下文引用的物料版本已变化：' + identity
    );
  }
  const classification = choice.classSnapshot,
    category = classification?.key || classification?.context?.key,
    rule = (state.configuration || []).find(row => row.id === classification?.id);
  check(
    category &&
      classification?.id &&
      Number.isSafeInteger(classification.version) &&
      classification.version > 0 &&
      classification.fingerprint,
    '物料缺少已批准的存货分类来源：' + identity
  );
  check(
    rule &&
      rule.type === 'materialClass' &&
      rule.key === category &&
      rule.org === org &&
      rule.status === '有效' &&
      configurationFingerprint(rule) === classification.fingerprint,
    '物料存货分类来源已失效或被改写：' + identity
  );
  return {
    identity: choice.id,
    name: choice.name,
    category,
    source: choice.source,
    version: choice.version,
    fingerprint: signature({
      identity: choice.id,
      source: choice.source,
      version: choice.version,
      fields: choice.fields,
      codingSnapshot: choice.codingSnapshot,
      classSnapshot: choice.classSnapshot
    }),
    classification: {...copy(classification), key: category}
  };
}
export function cleaningProductForPlan(state, plan) {
  check(plan?.code === 'PLAN' && plan.org && plan.date, '清洗目标须来自生产计划');
  const frozen = (plan.materialReferences || []).find(
    row => row.line === 'product' && row.item === plan.fields?.['产品']
  );
  check(frozen, '生产计划缺少已批准的目标物料来源');
  return materialSource(state, plan.org, plan.date, frozen.id, frozen);
}
function physicalSource(state, plan, equipment) {
  const reference = (plan.resourceReferences || []).find(
    row => row.slot === '设备' && row.physical?.equipmentId === equipment.id
  );
  check(reference, '生产计划缺少已批准的物理设备来源');
  requireResourceReference(state, reference, {
    org: plan.org,
    date: plan.date,
    executionDate: [state.accessDate, plan.date].filter(Boolean).sort().at(-1)
  });
  const key = `${reference.identity}::${reference.physical.lineId}`;
  check(
    reference.physical.name === equipment.name || reference.physical.equipmentId === equipment.id,
    '物理设备来源与当前设备不一致'
  );
  return {
    key,
    source: reference.source,
    version: reference.version,
    fingerprint: reference.fingerprint,
    identity: reference.identity,
    lineId: reference.physical.lineId,
    name: reference.physical.name
  };
}
function previousSource(state, plan, equipment, evidence) {
  const revision = equipment.useRevision || 0,
    last = equipment.lastUse;
  if (last?.cleaningProduct) {
    check(
      evidence?.mode === undefined || evidence.mode === 'actualUse',
      '已有明确实际使用记录，不能改为首次或历史核对'
    );
    return {
      mode: 'actualUse',
      material: materialSource(state, plan.org, plan.date, last.cleaningProduct.identity, last.cleaningProduct),
      lastUse: {
        document: last.document,
        order: last.order,
        product: last.cleaningProduct.identity,
        physical: last.physical,
        actualEnd: last.actualEnd
      }
    };
  }
  if (evidence?.mode === 'firstUse') {
    check(revision === 0 && !last, '已使用或存在未知历史的设备不能声明首次使用');
    return {
      mode: 'firstUse',
      material: {identity: firstUseProduct, category: firstUseProduct},
      evidence: {basis: evidence.basis, attachments: copy(evidence.attachments || [])}
    };
  }
  check(evidence?.mode === 'historicalVerification', '设备没有可核查的最近实际产品；须明确首次使用或历史残留核对');
  check(!last?.product, '已有明确实际前产品来源，不能以历史核对替换');
  const material = materialSource(state, plan.org, plan.date, evidence.previousIdentity);
  return {
    mode: 'historicalVerification',
    material,
    evidence: {basis: evidence.basis, attachments: copy(evidence.attachments || [])}
  };
}
export function cleaningContextForPlan(state, plan, equipment, evidence) {
  check(plan?.code === 'PLAN' && ['已批准', '已完成'].includes(plan.status), '清洗上下文须来自已批准生产计划');
  check(equipment && equipment.id === plan.fields?.['设备'], '清洗设备与生产计划不一致');
  const physical = physicalSource(state, plan, equipment),
    next = cleaningProductForPlan(state, plan),
    previous = previousSource(state, plan, equipment, evidence);
  const context = {
    org: plan.org,
    factory: plan.org,
    date: plan.date,
    resource: physical.key,
    physical,
    useRevision: equipment.useRevision || 0,
    previousMode: previous.mode,
    previous: previous.material,
    next,
    previousProduct: previous.material.identity,
    previousCategory: previous.material.category,
    nextProduct: next.identity,
    nextCategory: next.category,
    plannedStart: plan.fields['开始时间']
  };
  if (previous.lastUse) context.lastUse = previous.lastUse;
  if (previous.evidence) context.previousEvidence = previous.evidence;
  validateCleaningContextContract(context);
  return context;
}
export function previewCleaningRequirement(state, document) {
  check(document?.code === 'EQ' && document.source, '清洗标准预览须来自生产计划设备任务');
  const plan = state.docs?.[document.source],
    equipment = (state.equipment || []).find(row => row.id === document.fields?.['设备']);
  return resolveCleaningStandard(
    state,
    cleaningContextForPlan(state, plan, equipment, document.cleaningPreviousEvidence)
  );
}
export function saveCleaningPreview(state, document, provided) {
  if (document.cleaningContractVersion !== 1) return;
  if (provided !== undefined) {
    document.cleaningPreview = copy(provided);
    return document.cleaningPreview;
  }
  try {
    document.cleaningPreview = previewCleaningRequirement(state, document);
    delete document.cleaningPreviewError;
  } catch (error) {
    delete document.cleaningPreview;
    document.cleaningPreviewError = error.message;
  }
  return document.cleaningPreview;
}
export function captureCleaningRequirement(state, document) {
  if (document.cleaningContractVersion !== 1) return;
  const current = previewCleaningRequirement(state, document);
  requireCleaningPreviewContract(document.cleaningPreview, current);
  document.cleaningRequirement = copy(current);
  document.cleaningActual = copy(current.actual);
  return document.cleaningRequirement;
}
export function requireCleaningRequirement(state, document) {
  if (document.cleaningContractVersion !== 1) return;
  check(document.cleaningRequirement, '设备清洗缺少审批冻结标准');
  validateCleaningRequirementContract(document.cleaningRequirement);
  const current = previewCleaningRequirement(state, document);
  for (const key of ['rule', 'source', 'context', 'requirements'])
    check(
      signature(document.cleaningRequirement[key]) === signature(current[key]),
      '清洗标准、设备轮次或目标来源已变化，须退回重新审核'
    );
  return document.cleaningRequirement;
}
export function validateCleaningRequirementContract(requirement) {
  json(requirement);
  check(
    requirement?.contractVersion === 1 && requirement.rule && requirement.source && requirement.context,
    '清洗冻结契约或完整原标准缺失'
  );
  const expected = cleaningRequirementsContract(requirement.rule, requirement.context);
  for (const key of ['source', 'requirements'])
    check(signature(requirement[key]) === signature(expected[key]), '清洗冻结要求或来源已偏离原批准标准');
  return true;
}
export function requireCleaningPreviewContract(saved, current) {
  check(saved && current, '请先明确预览清洗标准');
  try {
    validateCleaningRequirementContract(saved);
    validateCleaningRequirementContract(current);
  } catch (error) {
    check(false, error.message + '；请显式刷新预览，原输入保留');
  }
  for (const key of ['contractVersion', 'rule', 'source', 'context', 'requirements'])
    check(
      signature(saved[key]) === signature(current[key]),
      '清洗标准、设备轮次或目标已变化，请显式刷新预览；原输入保留'
    );
  return true;
}
export function validateCleaningActualContract(requirement, actual) {
  validateCleaningRequirementContract(requirement);
  json(actual);
  check(
    text(actual.id) && text(actual.requestId) && positive(actual.expectedVersion) && text(actual.user),
    '清洗实际须有标识、请求、版本和办理人'
  );
  check(
    actual.standardFingerprint === requirement.source.fingerprint &&
      actual.useRevision === requirement.context.useRevision,
    '清洗实际与标准或设备轮次不一致'
  );
  const start = cleaningTime(actual.actualStart),
    end = cleaningTime(actual.actualEnd);
  check(start < end, '清洗结束须晚于开始');
  if (requirement.context.lastUse)
    check(start > cleaningTime(requirement.context.lastUse.actualEnd), '清洗实际须晚于最近设备使用');
  if (requirement.context.plannedStart)
    check(end <= cleaningTime(requirement.context.plannedStart), '清洗实际完成晚于计划开始');
  check(Array.isArray(actual.rows) && actual.rows.length === requirement.requirements.length, '清洗检查实际项目不完整');
  const ids = new Set();
  for (const expected of requirement.requirements) {
    const rows = actual.rows.filter(row => row.id === expected.id);
    check(rows.length === 1 && !ids.has(expected.id), '清洗检查实际项目重复或错配');
    ids.add(expected.id);
    const row = rows[0];
    check(row.pass === true && text(row.result) && text(row.operator), '清洗检查须逐项通过并填写实际结果、操作人');
  }
  attachments(actual.attachments, '清洗实际');
  return true;
}
export function cleaningValidityContract(validity, {actualEnd, reviewedAt}) {
  check(
    validity &&
      positive(validity.durationMinutes) &&
      ['actualEnd', 'reviewedAt'].includes(validity.origin) &&
      ['useStart', 'entireUseWindow'].includes(validity.coverage) &&
      text(validity.basis),
    '清洗有效期依据不完整'
  );
  const end = cleaningTime(actualEnd),
    review = cleaningTime(reviewedAt);
  check(review >= end, '质量复核不得早于清洗完成');
  const until = (validity.origin === 'actualEnd' ? end : review) + validity.durationMinutes * 60000;
  check(Number.isSafeInteger(until) && until <= 253402300799999, '清洗有效截止超出范围');
  check(review < until, '质量复核时清洗已过期，不能放行');
  return {releasedAt: reviewedAt, validUntil: new Date(until).toISOString().slice(0, 16), coverage: validity.coverage};
}
export function cleaningReleaseContract(requirement, actual, review, {maker, org, currentUseRevision}) {
  validateCleaningActualContract(requirement, actual);
  json(review);
  check(
    text(maker) && org === requirement.context.org && review.org === org && review.role === '审核员',
    '清洗质量复核须由本组织审核员办理'
  );
  check(
    text(review.user) &&
      review.user !== maker &&
      review.user !== actual.user &&
      !actual.rows.some(row => row.operator === review.user),
    '清洗质量复核须独立于制单、实际办理和操作人'
  );
  check(
    text(review.id) &&
      text(review.requestId) &&
      positive(review.expectedVersion) &&
      review.decision === '通过' &&
      text(review.reason),
    '清洗复核须有请求版本及明确通过依据'
  );
  check(
    review.attempt === actual.id &&
      review.standardFingerprint === requirement.source.fingerprint &&
      review.useRevision === actual.useRevision &&
      currentUseRevision === actual.useRevision,
    '清洗复核尝试、标准或当前设备轮次不符'
  );
  const validity = cleaningValidityContract(requirement.source.content.validity, {
    actualEnd: actual.actualEnd,
    reviewedAt: review.reviewedAt
  });
  if (requirement.context.plannedStart)
    check(cleaningTime(review.reviewedAt) <= cleaningTime(requirement.context.plannedStart), '质量复核晚于计划开始');
  return {
    attempt: actual.id,
    review: review.id,
    standard: requirement.source.id,
    standardVersion: requirement.source.version,
    standardFingerprint: requirement.source.fingerprint,
    context: copy(requirement.context),
    useRevision: actual.useRevision,
    reviewer: review.user,
    ...validity
  };
}
export function requireCleaningWindowContract(release, {org, physical, nextProduct, useRevision, start, end}) {
  json(release);
  check(
    release.context?.org === org &&
      release.context.resource === physical &&
      release.context.nextProduct === nextProduct &&
      release.useRevision === useRevision,
    '清洗放行不可跨组织、物理设备、后产品或使用轮次借用'
  );
  check(
    text(release.attempt) && text(release.review) && text(release.standardFingerprint),
    '清洗放行缺少实际、复核或标准依据'
  );
  const from = cleaningTime(start),
    to = cleaningTime(end),
    released = cleaningTime(release.releasedAt),
    until = cleaningTime(release.validUntil);
  check(to >= from && from >= released && from < until, '实际使用未在清洗放行有效期内开始');
  check(['useStart', 'entireUseWindow'].includes(release.coverage), '清洗放行缺少有效期覆盖依据');
  if (release.coverage === 'entireUseWindow') check(to <= until, '整个使用窗口须处于清洗有效期内');
  return true;
}
export function requireCleaningReleaseForPlan(
  state,
  plan,
  equipment,
  {start = plan?.fields?.['开始时间'], end = plan?.fields?.['结束时间']} = {}
) {
  check(plan?.cleaningContractVersion === 1, '生产计划未启用清洗标准契约');
  const next = cleaningProductForPlan(state, plan),
    physical = physicalSource(state, plan, equipment),
    release = equipment?.cleaningRelease;
  check(release, '设备缺少当前使用轮次的清洗独立复核放行');
  const rule = (state.configuration || []).find(row => row.id === release.standard);
  check(
    rule && rule.type === 'cleaningMatrix' && rule.org === plan.org && rule.status === '有效',
    '清洗放行引用的标准已停用或不存在'
  );
  check(
    configurationFingerprint(rule) === release.standardFingerprint && rule.version === release.standardVersion,
    '清洗放行引用的标准内容或版本已变化'
  );
  const on = [state.accessDate, plan.date, String(start || '').slice(0, 10)].filter(Boolean).sort().at(-1);
  check(!rule.retiredAt || rule.retiredAt > on, '清洗放行引用的标准已强制停用');
  requireCleaningWindowContract(release, {
    org: plan.org,
    physical: physical.key,
    nextProduct: next.identity,
    useRevision: equipment.useRevision || 0,
    start,
    end
  });
  return release;
}
