import {copy, validDateTime, requireThat as check} from './core.mjs';
import {requireAccess} from './authorization.mjs';
import {users} from './context.mjs';
import {inspectionDefinition} from './quality.mjs';
import {
  resolveConfiguration,
  configurationFingerprint,
  stableConfigurationValue as signature
} from './configuration-rules.mjs';

const text = value => typeof value === 'string' && value.trim().length > 0;
const same = (a, b) => signature(a) === signature(b);
function json(value, seen = new Set()) {
  if (value === null || ['string', 'boolean'].includes(typeof value)) return;
  if (typeof value === 'number') {
    check(Number.isFinite(value), '方案证据必须是有限 JSON 数据');
    return;
  }
  check(
    value &&
      typeof value === 'object' &&
      (Array.isArray(value) || Object.getPrototypeOf(value) === Object.prototype) &&
      !seen.has(value),
    '方案证据必须是可备份的 JSON 数据'
  );
  seen.add(value);
  for (const entry of Object.values(value)) json(entry, seen);
  seen.delete(value);
}
function qc(state, id, user, action = 'read') {
  const d = state.docs[id];
  check(d?.code === 'QC', '取样方案须关联同一实际请验单');
  return {d, user: requireAccess(state, user, action, d, 'QC')};
}
function object(state, d) {
  const batch =
    state.batches.find(row => row.id === d.fields.批次) || (state.arrivals || []).find(row => row.id === d.fields.批次);
  check(batch && batch.org === d.org, '请验对象不存在或组织不符');
  return {
    id: d.id,
    org: d.org,
    date: d.date,
    source: d.source || '',
    sourceBatch: d.sourceBatch || '',
    sourceItem: d.sourceItem || '',
    preUnloadArrival: d.preUnloadArrival || '',
    sampleRequest: d.sampleRequest || '',
    batch: {
      id: batch.id,
      org: batch.org,
      item: batch.item,
      kind: state.batches.some(row => row.id === batch.id) ? 'batch' : 'arrival',
      seedStage: batch.seed?.stage || ''
    },
    standard: d.fields.标准版本,
    method: d.fields.方法版本
  };
}
function projects(rule) {
  check(Array.isArray(rule.content?.tests) && rule.content.tests.length > 0, '检验标准须有受控项目');
  const names = new Set();
  return rule.content.tests.map(row => {
    if (row.resultType === '定性') {
      check(
        text(row.item) && !names.has(row.item) && text(row.method) && text(row.expected),
        '检验项目缺失、重复或判定要求无效'
      );
      names.add(row.item);
      return {item: row.item, method: row.method, unit: row.unit || '', resultType: '定性', expected: row.expected};
    } // WP-FIX QA-09
    check(
      text(row.item) &&
        !names.has(row.item) &&
        text(row.method) &&
        text(row.unit) &&
        typeof row.low === 'number' &&
        typeof row.high === 'number' &&
        Number.isFinite(row.low) &&
        Number.isFinite(row.high) &&
        row.low <= row.high,
      '检验项目缺失、重复或范围无效'
    );
    names.add(row.item);
    return {item: row.item, method: row.method, unit: row.unit, low: row.low, high: row.high};
  });
}
function available(state, d, rule) {
  const now = [state.accessDate, d.date].filter(Boolean).sort().at(-1),
    fp = rule && configurationFingerprint(rule);
  check(
    rule?.type === 'inspection' && rule.org === d.org && rule.contractVersion === 1 && rule.status === '有效',
    '请验计划须引用本组织受控发布的检验标准'
  );
  check(text(rule.id) && Number.isSafeInteger(rule.version) && rule.version > 0, '检验标准缺少实际版本标识');
  json(sourceOf(rule, d));
  check(rule.approvedFingerprint === fp && rule.publishedFingerprint === fp, '检验标准原批准或发布内容已变化');
  check(
    rule.effective <= d.date && (!rule.ended || now < rule.ended) && (!rule.retiredAt || now < rule.retiredAt),
    '检验标准尚未生效、已过期或已停用'
  );
  check(Object.keys(rule.scope || {}).length === 0, '取样方案当前仅支持明确物料、标准及方法的无附加范围规则');
  // A retained ordinary version is not permission to bypass a later forced stop
  // of that same standard. Resolve current safety before filtering to its snapshot.
  const current = resolveConfiguration(state, {type: 'inspection', key: rule.key, org: d.org, date: now});
  check(
    !['RETIRED', 'APPROVAL_INVALID', 'CONFLICT', 'CONTEXT_INCOMPLETE', 'INVALID_DATE'].includes(current.code),
    current.message
  );
}
function sourceOf(rule, d) {
  return {
    id: rule.id,
    version: rule.version,
    fingerprint: configurationFingerprint(rule),
    content: copy(rule.content),
    scope: copy(rule.scope || {}),
    attachments: copy(rule.attachments || []),
    evidence: rule.evidence || '',
    context: {org: d.org, date: d.date, key: rule.key},
    provenance: '批准发布版本'
  };
}
export function inspectionPlanPreview(state, id, user) {
  const {d} = qc(state, id, user),
    identity = object(state, d);
  inspectionDefinition(state, d);
  const key = identity.batch.item + ':' + identity.standard + ':' + identity.method;
  const result = resolveConfiguration(state, {type: 'inspection', key, org: d.org, date: d.date});
  check(result.ok, result.message);
  available(state, d, result.rule);
  check(
    result.rule.content.item === identity.batch.item &&
      result.rule.content.standard === identity.standard &&
      result.rule.content.methodVersion === identity.method,
    '检验标准与请验物料、标准或方法不一致'
  );
  if (identity.batch.seedStage)
    check(result.rule.content.stage === identity.batch.seedStage, '取样方案必须采用该种子阶段标准');
  return {contractVersion: 1, identity, source: sourceOf(result.rule, d), projects: projects(result.rule)};
}
export function inspectionPlanBlankResults(preview) {
  check(
    preview?.contractVersion === 1 && Array.isArray(preview.projects) && preview.projects.length,
    '请先核对取样方案'
  );
  return preview.projects.map((row, index) => ({id: 'L' + (index + 1), ...copy(row), result: null}));
}
export function requireInspectionPlanSourceContract(state, id, preview, user, {fresh = false} = {}) {
  json(preview);
  const {d} = qc(state, id, user);
  check(
    preview?.contractVersion === 1 && same(preview.identity, object(state, d)),
    '请验对象、业务日期或标准方法已偏离计划'
  );
  const rule = state.configuration.find(row => row.id === preview.source?.id);
  available(state, d, rule);
  check(
    same(preview.source, sourceOf(rule, d)) && same(preview.projects, projects(rule)),
    '取样方案来源版本、附件或项目已偏离原发布标准'
  );
  // Validate the original source linkage and seed-stage guards against that exact
  // retained version, even after a normal newer version becomes available.
  const frozenState = {
    ...state,
    configuration: state.configuration.filter(
      row => row.type !== 'inspection' || row.org !== rule.org || row.key !== rule.key || row.id === rule.id
    )
  };
  const definition = inspectionDefinition(frozenState, d);
  check(
    definition.id === rule.id &&
      definition.item === preview.identity.batch.item &&
      definition.standard === preview.identity.standard &&
      definition.methodVersion === preview.identity.method,
    '取样方案标准内容与实际请验对象不符'
  );
  if (preview.identity.batch.seedStage)
    check(definition.stage === preview.identity.batch.seedStage, '取样方案种子阶段不符');
  if (fresh)
    check(same(preview, inspectionPlanPreview(state, id, user)), '标准或对象已变化，请显式刷新方案预览；原输入保留');
  return true;
}
function files(rows) {
  check(Array.isArray(rows) && rows.length > 0, '请上传本次取样方案依据文件');
  const ids = new Set();
  for (const file of rows) {
    check(
      text(file.id) &&
        !ids.has(file.id) &&
        text(file.name) &&
        Number.isSafeInteger(file.version) &&
        file.version > 0 &&
        Number.isSafeInteger(file.size) &&
        file.size > 0 &&
        /^data:[^,]*;base64,[A-Za-z0-9+/]+={0,2}$/.test(file.data || ''),
      '方案附件须有唯一标识、版本、文件名和实际内容'
    );
    const encoded = file.data.slice(file.data.indexOf(',') + 1);
    let bytes;
    try {
      check(encoded.length % 4 === 0, '附件编码不完整');
      bytes = atob(encoded);
      check(btoa(bytes) === encoded, '附件编码无效');
    } catch {
      check(false, '方案附件没有有效文件字节');
    }
    check(bytes.length === file.size, '方案附件声明大小与实际文件不一致');
    ids.add(file.id);
  }
}
function eventInput(state, d, input) {
  check(text(input.requestId) && input.expectedVersion === d.version, '方案操作缺少请求标识或单据版本已更新');
  const at = validDateTime(input.at);
  check(
    at.slice(0, 10) >= d.date && at.slice(0, 10) <= (state.accessDate || d.date),
    '方案办理时间须在业务日期与当前业务日之间'
  );
  return at;
}
function editable(d) {
  check(['草稿', '已退回'].includes(d.status), '只能在结果送审前或明确退回后办理取样方案');
}
function requestIntegrity(plan) {
  json(plan);
  check(
    plan?.contractVersion === 1 &&
      Number.isSafeInteger(plan.round) &&
      plan.round > 0 &&
      plan.request &&
      plan.request.round === plan.round,
    '取样方案轮次或请求缺失'
  );
  const r = plan.request;
  check(
    text(r.requestId) && text(r.requester) && text(r.confirmer) && r.confirmer !== r.requester && text(r.basis),
    '取样方案缺少请求、独立确认人或依据'
  );
  validDateTime(r.at);
  files(r.attachments);
  check(plan.requestFingerprint === signature(r), '取样方案请求或依据已变化');
  return r;
}
// Preparation-only pure constructors. No dispatcher, audit, persistence or retry
// mutation is installed here. Phase two must wrap these in the real command boundary.
export function inspectionPlanRequestContract(state, id, input, user) {
  json(input);
  const context = qc(state, id, user, 'save'),
    d = context.d;
  editable(d);
  check(context.user.id === d.maker && context.user.role === '经办员', '取样方案须由本单经办人提交');
  check(!['待确认', '已确认'].includes(d.inspectionPlan?.stage), '原方案须明确退回或重开后再提交');
  const at = eventInput(state, d, input);
  check(text(input.basis), '请填写本次取样方案依据');
  files(input.attachments);
  const person = users.find(row => row.id === input.confirmer);
  check(person, '请选择已有具名方案确认人');
  const reviewer = requireAccess(state, person, 'approve', d, 'QC');
  check(reviewer.role === '审核员' && reviewer.id !== d.maker, '方案确认人须是独立授权审核员');
  requireInspectionPlanSourceContract(state, id, input.preview, user, {fresh: true});
  const round = (d.inspectionPlan?.round || 0) + 1;
  check(Number.isSafeInteger(round) && round > 0, '方案轮次无效');
  const request = {
    round,
    requestId: input.requestId,
    requester: context.user.id,
    confirmer: reviewer.id,
    at,
    basis: input.basis,
    attachments: copy(input.attachments),
    preview: copy(input.preview)
  };
  return {contractVersion: 1, round, stage: '待确认', request, requestFingerprint: signature(request)};
}
export function inspectionPlanConfirmationContract(state, id, input, user) {
  json(input);
  const context = qc(state, id, user, 'approve'),
    d = context.d;
  editable(d);
  check(d.inspectionPlan?.stage === '待确认', '当前没有待确认取样方案');
  const request = requestIntegrity(d.inspectionPlan);
  check(
    context.user.role === '审核员' &&
      context.user.id === request.confirmer &&
      context.user.id !== d.maker &&
      request.requester === d.maker,
    '仅具名独立确认人可确认本轮方案'
  );
  const at = eventInput(state, d, input);
  check(at >= request.at && text(input.reason), '确认时间不能早于请验提交，且须填写确认依据');
  requireInspectionPlanSourceContract(state, id, request.preview, user, {fresh: true});
  return {
    ...copy(d.inspectionPlan),
    stage: '已确认',
    confirmation: {
      requestId: input.requestId,
      requestFingerprint: d.inspectionPlan.requestFingerprint,
      user: context.user.id,
      at,
      reason: input.reason
    }
  };
}
export function requireConfirmedInspectionPlanContract(state, id, user) {
  const {d} = qc(state, id, user),
    plan = d.inspectionPlan;
  check(plan?.stage === '已确认', '请先独立确认取样方案，再提交检验结果');
  const request = requestIntegrity(plan),
    c = plan.confirmation;
  check(
    request.requester === d.maker &&
      c &&
      c.user === request.confirmer &&
      c.user !== d.maker &&
      c.requestFingerprint === plan.requestFingerprint &&
      text(c.requestId) &&
      text(c.reason) &&
      validDateTime(c.at) >= request.at,
    '方案确认与原独立请求不一致'
  );
  check(
    request.at.slice(0, 10) >= d.date && c.at.slice(0, 10) <= (state.accessDate || d.date),
    '方案请求或确认超出本单可办理时间'
  );
  requireInspectionPlanSourceContract(state, id, request.preview, user);
  const actual = (d.lines || []).map(({item, method, unit, low, high}) => ({item, method, unit, low, high}));
  check(same(actual, request.preview.projects), '结果项目与已确认取样方案不一致，须明确重开方案');
  return copy(request.preview);
}
