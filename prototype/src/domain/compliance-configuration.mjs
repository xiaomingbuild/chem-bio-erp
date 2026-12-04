import {copy, requireThat as check, validDate, audit} from './core.mjs';
import {requireAccess, recordAllowed} from './authorization.mjs';
import {
  configurationFingerprint,
  resolveConfiguration,
  stableConfigurationValue as stable
} from './configuration-rules.mjs';
import {effectiveMaterialChoices, narrowMaterialChoices} from './material-coding.mjs';

export const complianceActivities = ['采购', '销售', '出口'];
export const complianceContractCodes = ['MD', 'CMP', 'PR', 'PO', 'SO', 'SHIP', 'EXPORT'];
const text = x => String(x ?? '').trim();
const same = (a, b) => stable(a) === stable(b);
const approvedContext = ({executionDate, ...context}) => context;
const unique = xs =>
  Array.isArray(xs) &&
  new Set(xs).size === xs.length &&
  xs.every(x => typeof x === 'string' && text(x) === x && x.length > 0);
const currentDate = (s, c) => {
  const dates = [s.accessDate, c.executionDate, c.businessDate].filter(Boolean);
  dates.forEach(validDate);
  return dates.sort().at(-1);
};
export function normalizedClassificationCode(value) {
  const code = text(value).normalize('NFKC').toUpperCase();
  check(code && !/\s/u.test(code), '监管分类编码不能为空或包含内部空白');
  return code;
}
export function compliancePolicyKey(code, activity) {
  check(complianceActivities.includes(activity), '监管活动仅支持采购、销售、出口');
  return JSON.stringify([normalizedClassificationCode(code), activity]);
}
export function normalizeLicenseNumber(number) {
  const value = String(number ?? '')
    .normalize('NFKC')
    .replace(/\p{White_Space}/gu, '')
    .toUpperCase();
  check(value, '证照编号不能为空');
  return value;
}
export function licenseIdentity(org, type, number) {
  check(text(org) && text(type), '证照身份缺少组织或类别');
  return JSON.stringify([org, type, normalizeLicenseNumber(number)]);
}
export function hasComplianceContract(s, d) {
  return (
    d?.complianceContractVersion === 1 ||
    (s.events || []).some(e => e.document === d?.id && e.complianceContractVersion === 1)
  );
}
export function markComplianceContract(s, d, user) {
  if (!complianceContractCodes.includes(d.code)) return;
  d.complianceContractVersion = 1;
  const e = audit(s, d.id, user, '启用合规引用契约', '新业务采用明确分类及实际证照版本');
  e.complianceContractVersion = 1;
  e.org = d.org;
  e.code = d.code;
}

// WP-FIX PUR-15: post-event filing deadlines belong to the published policy of a classification and direction (activity),
// not to a user-entered line. `filings` lists them ([] = none required); 待企业确认 blocks the business event.
export const complianceFilingPending = '待企业确认';
export function validatePolicyFilings(filings) {
  if (filings === undefined || filings === complianceFilingPending) return true;
  check(
    Array.isArray(filings) && new Set(filings.map(x => x?.id)).size === filings.length,
    '事后备案要求须为不重复的明确列表；无需备案时为空列表'
  );
  for (const [index, row] of filings.entries())
    check(
      text(row.id) && text(row.name) && Number.isInteger(Number(row.days)) && Number(row.days) > 0 && text(row.basis),
      `第${index + 1}项事后备案须有稳定标识、名称、时限（天，正整数）和法规依据`
    );
  return true;
}
// The filing deadlines of a frozen policy source; unconfirmed deadlines stop the business event (§7.1).
export function requirePolicyFilings(policy, label) {
  const filings = policy?.content?.filings;
  check(
    filings !== complianceFilingPending,
    `${label}：合规参数「${policy?.content?.classificationName || policy?.id || ''}」的${policy?.content?.activity || ''}后备案时限${complianceFilingPending}，不能办理`
  );
  return Array.isArray(filings) ? filings : null;
}
export function validateCompliancePolicy(s, r) {
  const c = r.content || {};
  check(r.type === 'compliancePolicy' && r.contractVersion === 1, '合规参数须使用严格配置审核契约');
  validatePolicyFilings(c.filings);
  check(
    c.classificationCode === normalizedClassificationCode(c.classificationCode) &&
      r.key === compliancePolicyKey(c.classificationCode, c.activity),
    '合规参数编码或活动与唯一配置键不一致'
  );
  check(text(c.classificationName) && text(c.basis), '请填写监管分类名称及要求依据');
  check(unique(c.requiredTypes), '所需证照类别须为不重复的明确列表；免证须明确空列表和依据');
  check(
    Object.keys(r.scope || {}).every(k => ['product', 'use', 'market'].includes(k)),
    '合规参数仅支持产品身份、用途和市场范围'
  );
  if (r.scope?.product)
    check(
      effectiveMaterialChoices(s, {org: r.org, date: r.effective}).some(x => x.id === r.scope.product),
      '产品范围须为本组织已发布物料身份'
    );
  const others = (s.configuration || []).filter(
    x =>
      x.id !== r.id &&
      x.type === 'compliancePolicy' &&
      x.org === r.org &&
      (['有效', '已批准', '待审核'].includes(x.status) || (x.status === '停用' && !!x.publishedFingerprint))
  );
  check(
    !others.some(
      x =>
        normalizedClassificationCode(x.content.classificationCode) === c.classificationCode &&
        x.content.classificationName !== c.classificationName
    ),
    '同一监管分类编码的名称不一致'
  );
  return true;
}
function policyContext(context) {
  const {org, businessDate, activity, classificationCode, productIdentity, use, market} = context;
  check(org && businessDate, '合规解析须明确组织和业务日期');
  validDate(businessDate);
  return {
    type: 'compliancePolicy',
    key: compliancePolicyKey(classificationCode, activity),
    org,
    date: businessDate,
    ...(productIdentity ? {product: productIdentity} : {}),
    ...(use ? {use} : {}),
    ...(market ? {market} : {})
  };
}
function matchingScope(r, context) {
  return Object.entries(r.scope || {}).every(([k, v]) => context[k] === v);
}
function verifyPolicySource(s, source, context, {current = true} = {}) {
  const r = (s.configuration || []).find(
    r => r.id === source?.id && r.org === context.org && r.type === 'compliancePolicy'
  );
  check(r, '合规参数来源不存在或不属于本组织');
  validateCompliancePolicy(s, r);
  const fingerprint = configurationFingerprint(r),
    pc = policyContext(context);
  check(
    (current ? r.status === '有效' : ['有效', '停用'].includes(r.status)) &&
      r.contractVersion === 1 &&
      r.approvedFingerprint === fingerprint &&
      r.publishedFingerprint === fingerprint,
    '合规参数已停用或批准发布指纹失效'
  );
  check(
    source.version === r.version &&
      source.fingerprint === fingerprint &&
      source.provenance === '批准发布版本' &&
      same(source.context, pc) &&
      same(source.scope, r.scope || {}) &&
      same(source.content, r.content) &&
      same(source.attachments, r.attachments || []) &&
      source.evidence === r.evidence,
    '合规参数来源版本、上下文或完整内容被改写'
  );
  check(
    r.key === pc.key && matchingScope(r, pc) && r.effective <= pc.date && (!r.ended || pc.date < r.ended),
    '原合规参数不适用本业务上下文'
  );
  const now = currentDate(s, context);
  check(
    !current ||
      !(s.configuration || []).some(
        x =>
          x.type === r.type &&
          x.key === r.key &&
          x.org === r.org &&
          x.retiredAt &&
          x.retiredAt <= now &&
          matchingScope(x, pc)
      ),
    '适用合规参数已强制停用，不得回填或回落宽范围'
  );
  return source;
}
function resolvePolicy(s, context) {
  const result = resolveConfiguration(s, policyContext(context));
  check(result.ok, result.message);
  verifyPolicySource(s, result.source, context);
  return copy(result.source);
}
// Only an unpublished first identity may choose a generic classification policy.
// Reserved numbering is not publication, and never supplies a guessed product scope.
function firstMaterialClassification(s, d) {
  const identity = d.materialIdentity || d.id;
  return (
    !d.materialRevisionOf &&
    !(s.published || []).some(p => p.code === 'MD' && p.org === d.org && (p.materialIdentity || p.source) === identity)
  );
}
function resolveInitialClassification(s, context) {
  const generic = {
    ...s,
    configuration: (s.configuration || []).filter(r => r.type !== 'compliancePolicy' || !r.scope?.product)
  };
  const result = resolveConfiguration(generic, policyContext(context));
  check(result.ok, result.message);
  verifyPolicySource(s, result.source, context);
  return copy(result.source);
}
export function previewRegulatoryClassification(s, d) {
  check(d.code === 'MD', '分类预览仅用于物料档案');
  const code = normalizedClassificationCode(d.fields?.['监管类别']),
    activities = d.fields?.['监管活动'];
  check(
    unique(activities) && activities.length && activities.every(x => complianceActivities.includes(x)),
    '请明确物料监管活动'
  );
  const bootstrap = firstMaterialClassification(s, d);
  const sources = activities.map(activity => {
    const context = {
      org: d.org,
      businessDate: d.date,
      classificationCode: code,
      activity,
      ...(d.fields['用途'] ? {use: d.fields['用途']} : {}),
      ...(d.fields['目标市场'] ? {market: d.fields['目标市场']} : {}),
      ...(!bootstrap ? {productIdentity: d.materialIdentity || d.id} : {})
    };
    const source = bootstrap ? resolveInitialClassification(s, context) : resolvePolicy(s, context);
    return {activity, context: copy(context), source};
  });
  check(new Set(sources.map(x => x.source.content.classificationName)).size === 1, '多活动监管分类名称不一致');
  return {
    classificationCode: code,
    classificationName: sources[0].source.content.classificationName,
    sourceMode: bootstrap ? '首次身份通用分类' : '已有身份适用分类',
    activities: copy(activities),
    sources
  };
}
function materialSource(s, context, frozen) {
  const choices = effectiveMaterialChoices(s, {org: context.org, date: context.businessDate});
  check(
    choices.some(x => x.id === context.productIdentity),
    '业务物料身份不存在、已停用或日期不适用'
  );
  const p = frozen
    ? (s.published || []).find(x => x.code === 'MD' && x.org === context.org && x.source === frozen.source)
    : (s.published || []).find(
        x =>
          x.code === 'MD' &&
          x.org === context.org &&
          x.source === choices.find(x => x.id === context.productIdentity)?.source
      );
  check(
    p && p.status === '有效' && (p.materialIdentity || p.source) === context.productIdentity,
    '合规分类物料来源失效'
  );
  const origin = s.docs[p.source];
  check(
    origin?.code === 'MD' &&
      origin.id === p.source &&
      origin.org === context.org &&
      origin.status === '已完成' &&
      origin.approval === '已批准' &&
      origin.execution === '已执行',
    '物料来源须为本组织实际已完成、已批准且已执行的档案'
  );
  check(
    origin.materialIdentity === context.productIdentity &&
      p.materialIdentity === origin.materialIdentity &&
      origin.snapshot?.materialIdentity === origin.materialIdentity &&
      Number.isInteger(origin.materialVersion) &&
      origin.materialVersion > 0 &&
      p.materialVersion === origin.materialVersion &&
      origin.snapshot.materialVersion === origin.materialVersion,
    '物料身份或发布版本与原批准档案不一致'
  );
  check(
    same(p.fields, origin.fields) &&
      same(origin.fields, origin.snapshot.fields) &&
      same(p.lines || [], origin.lines || []) &&
      same(origin.lines || [], origin.snapshot.lines),
    '物料发布内容与原批准档案不一致'
  );
  check(
    same(p.regulatoryClassificationSources, origin.snapshot.regulatoryClassificationSources) &&
      same(p.regulatoryClassificationSources, origin.regulatoryClassificationSources),
    '物料分类缺少原批准版本或发布引用已被改写'
  );
  const source = {
    source: p.source,
    identity: p.materialIdentity || p.source,
    version: p.materialVersion || p.version,
    org: p.org,
    fields: copy(p.fields),
    classification: copy(p.regulatoryClassificationSources)
  };
  if (frozen) check(same(source, frozen), '物料分类来源内容或版本已变化');
  const cls = source.classification;
  check(
    cls &&
      cls.classificationCode === normalizedClassificationCode(context.classificationCode) &&
      cls.activities.includes(context.activity),
    '物料未声明本分类或本监管活动'
  );
  check(
    unique(cls.activities) &&
      cls.sources.length === cls.activities.length &&
      new Set(cls.sources.map(x => x.activity)).size === cls.activities.length,
    '物料监管活动来源不完整'
  );
  for (const entry of cls.sources) {
    check(
      cls.activities.includes(entry.activity) &&
        entry.context.activity === entry.activity &&
        entry.context.org === context.org &&
        entry.context.classificationCode === cls.classificationCode,
      '物料监管分类上下文不一致'
    );
    verifyPolicySource(
      s,
      entry.source,
      {...entry.context, executionDate: currentDate(s, context)},
      {current: entry.activity === context.activity}
    );
    check(entry.source.content.classificationName === cls.classificationName, '物料监管分类名称不一致');
  }
  return source;
}
export function resolveComplianceRequirements(s, context) {
  try {
    for (const key of ['org', 'businessDate', 'productIdentity', 'use', 'market', 'activity', 'classificationCode'])
      check(text(context?.[key]), '合规上下文缺少：' + key);
    const material = materialSource(s, context),
      policy = resolvePolicy(s, context);
    return {ok: true, context: copy(context), material, policy, requiredTypes: copy(policy.content.requiredTypes)};
  } catch (e) {
    return {ok: false, code: e.code || 'COMPLIANCE_BLOCKED', message: e.message};
  }
}
function requireLicenseFile(a) {
  check(text(a.name) && Number.isInteger(a.size) && a.size > 0, '证照附件须为有实际内容和正确大小的文件');
  const match = typeof a.data === 'string' && /^data:[^,;]+(?:;[^,;]+)*;base64,([A-Za-z0-9+/]*={0,2})$/.exec(a.data);
  check(match && match[1].length % 4 === 0, '证照附件文件编码无效');
  let bytes;
  try {
    bytes = atob(match[1]);
  } catch {
    check(false, '证照附件文件无法解码');
  }
  check(bytes.length === a.size && btoa(bytes) === match[1], '证照附件声明大小与实际字节不符或编码不规范');
}
function attachmentReferences(d, refs) {
  check(
    Array.isArray(refs) && refs.length > 0 && new Set(refs.map(x => x.id)).size === refs.length,
    '证照依据须引用不重复的所属附件'
  );
  return refs.map(ref => {
    const a = (d.attachments || []).find(a => a.id === ref.id);
    check(
      a && ref.version !== undefined && a.version === ref.version && a.org === d.org && a.document === d.id,
      '附件不存在、版本变化或不属于本合规记录'
    );
    requireLicenseFile(a);
    return copy(a);
  });
}
function validateLicenseRow(s, d, row, types) {
  check(text(row.id) && types.includes(row.type) && text(row.basis), '证照行须有稳定标识、已批准要求中的类别和依据');
  check(row.holderOrg === d.org, '持证组织须为本合规记录所属企业');
  licenseIdentity(d.org, row.type, row.number);
  check(
    unique(row.products) &&
      row.products.length &&
      row.products.every(id => effectiveMaterialChoices(s, {org: d.org, date: d.date}).some(x => x.id === id)),
    '证照产品范围须引用本组织已发布物料身份'
  );
  for (const key of ['uses', 'markets', 'activities'])
    check(unique(row[key]) && row[key].length, '证照须明确非重复的' + key + '范围');
  check(
    row.activities.every(x => complianceActivities.includes(x)),
    '证照包含未知监管活动'
  );
  check(validDate(row.validFrom) <= validDate(row.validTo), '证照有效起止日期错误');
  return {
    ...copy(row),
    identity: licenseIdentity(d.org, row.type, row.number),
    attachmentSources: attachmentReferences(d, row.attachments)
  };
}
export function captureLicenseEvidence(s, d, policySources) {
  check(d.code === 'CMP', '实际证照仅由合规记录维护');
  check(Array.isArray(policySources) && policySources.length, '证照须关联已批准政策来源');
  const types = new Set();
  for (const entry of policySources) {
    check(entry.context?.org === d.org, '证照政策组织不一致');
    verifyPolicySource(s, entry.source, entry.context);
    entry.source.content.requiredTypes.forEach(t => types.add(t));
  }
  const rows = d.licenseEvidence || [];
  check(Array.isArray(rows) && new Set(rows.map(x => x.id)).size === rows.length, '证照行标识重复');
  const evidence = rows.map(row => validateLicenseRow(s, d, row, [...types]));
  check(new Set(evidence.map(x => x.identity)).size === evidence.length, '同一合规记录不得重复登记同一证照身份');
  // This is the submission content snapshot, not a claim that CMP is already approved.
  return {
    document: d.id,
    org: d.org,
    contentVersion: d.version,
    policies: copy(policySources),
    checkLines: copy(d.lines || []),
    evidence
  };
}
function licensedSource(s, id, org) {
  const d = s.docs[id],
    p = (s.published || []).find(x => x.source === id && x.code === 'CMP' && x.org === org && x.status === '有效');
  check(
    d?.code === 'CMP' &&
      d.org === org &&
      d.status === '已完成' &&
      d.approval === '已批准' &&
      d.execution === '已执行' &&
      p,
    '实际证照合规记录尚未批准发布'
  );
  const snap = d.licenseContentSnapshot;
  check(
    snap &&
      same(snap, d.snapshot?.licenseContentSnapshot) &&
      same(snap, p.licenseContentSnapshot) &&
      snap.document === id &&
      snap.org === org,
    '实际证照批准内容与发布版本不一致'
  );
  check(same(d.lines || [], snap.checkLines), '证照检查义务已偏离批准正文');
  check(
    same(
      d.licenseEvidence,
      snap.evidence.map(({identity, attachmentSources, ...row}) => row)
    ),
    '实际证照内容已偏离原批准版本'
  );
  for (const row of snap.evidence) {
    check(same(attachmentReferences(d, row.attachments), row.attachmentSources), '证照所属附件内容已被改写');
    check(row.identity === licenseIdentity(org, row.type, row.number), '证照身份被改写');
  }
  return {d, p, snap};
}
function revocations(s, org) {
  const docs = Object.values(s.docs || {}).filter(x => x.code === 'CMP' && x.org === org),
    events = (s.events || []).filter(x => x.licenseRevocation && x.org === org),
    rows = [];
  for (const d of docs)
    for (const row of d.licenseRevocations || []) {
      const matching = events.filter(e => e.document === d.id && e.licenseRevocation.requestId === row.requestId);
      check(matching.length === 1 && same(matching[0].licenseRevocation, row), '撤销事实缺少唯一审计或已被改写');
      rows.push(row);
    }
  for (const e of events)
    check(
      docs.some(d => d.id === e.document && (d.licenseRevocations || []).some(r => same(r, e.licenseRevocation))),
      '证照撤销事实被删除，不得恢复许可'
    );
  return rows;
}
function coversLicense(row, c) {
  return (
    row.holderOrg === c.org &&
    row.products.includes(c.productIdentity) &&
    row.uses.includes(c.use) &&
    row.markets.includes(c.market) &&
    row.activities.includes(c.activity)
  );
}
function licenseCurrent(s, row, c) {
  const now = currentDate(s, c);
  check(
    row.validFrom <= c.businessDate && c.businessDate <= row.validTo && row.validFrom <= now && now <= row.validTo,
    '证照尚未生效或已过期，回填日期不可继续执行'
  );
  check(
    !revocations(s, c.org).some(x => x.identity === row.identity),
    '实际证照已撤销（包含其他合规记录中的同号身份）'
  );
}
export function previewComplianceEvidence(s, context) {
  const requirements = resolveComplianceRequirements(s, context);
  check(requirements.ok, requirements.message);
  const selected = [];
  for (const type of requirements.requiredTypes) {
    const candidates = [];
    for (const id of context.complianceDocuments || []) {
      const {snap} = licensedSource(s, id, context.org);
      for (const row of snap.evidence)
        if (row.type === type && coversLicense(row, context)) {
          licenseCurrent(s, row, context);
          candidates.push({
            document: id,
            contentVersion: snap.contentVersion,
            row: copy(row),
            snapshotFingerprint: stable(snap)
          });
        }
    }
    check(
      candidates.length === 1,
      candidates.length
        ? '同类实际证照存在多项，请明确选择唯一来源：' + type
        : '缺少覆盖当前产品、用途、市场和活动的实际证照：' + type
    );
    selected.push(candidates[0]);
  }
  return {
    contractVersion: 1,
    context: copy(context),
    material: requirements.material,
    policy: requirements.policy,
    requiredTypes: requirements.requiredTypes,
    licenses: selected
  };
}
export function requireComplianceEvidence(s, snapshot, context) {
  check(
    snapshot?.contractVersion === 1 && same(approvedContext(snapshot.context), approvedContext(context)),
    '合规来源缺失或业务上下文与批准版本不一致'
  );
  materialSource(s, context, snapshot.material);
  verifyPolicySource(s, snapshot.policy, context);
  check(same(snapshot.requiredTypes, snapshot.policy.content.requiredTypes), '证照要求偏离批准参数');
  check(
    snapshot.licenses.length === snapshot.requiredTypes.length &&
      new Set(snapshot.licenses.map(x => x.row.type)).size === snapshot.requiredTypes.length,
    '批准证照来源不完整'
  );
  for (const selected of snapshot.licenses) {
    check(
      snapshot.requiredTypes.includes(selected.row.type) && context.complianceDocuments?.includes(selected.document),
      '实际证照与所选来源不一致'
    );
    const {snap} = licensedSource(s, selected.document, context.org);
    check(
      snap.contentVersion === selected.contentVersion &&
        stable(snap) === selected.snapshotFingerprint &&
        snap.evidence.some(row => same(row, selected.row)),
      '实际证照版本或来源内容已改变'
    );
    check(coversLicense(selected.row, context), '实际证照不适用于当前业务');
    licenseCurrent(s, selected.row, context);
  }
  return snapshot;
}
export function revokeLicense(state, payload, user) {
  const d = state.docs[payload.document];
  check(d?.code === 'CMP', '撤销须明确本组织实际合规记录');
  user = requireAccess(state, user, 'approve', d, 'CMP');
  check(user.role === '审核员' && user.id !== d.maker, '证照撤销须由非起草人的独立审核岗位办理');
  check(text(payload.requestId) && text(payload.reason) && text(payload.basis), '撤销须填写请求标识、原因和依据');
  const date = validDate(payload.date);
  const all = revocations(state, d.org),
    requestFingerprint = stable({payload, user: user.id}),
    prior = all.find(x => x.requestId === payload.requestId);
  if (prior) {
    check(prior.requestFingerprint === requestFingerprint, '同一撤销请求不得提交不同内容');
    return copy(state);
  }
  check(date === currentDate(state, {businessDate: d.date}), '撤销日期须为当前业务控制日期，不允许回填或未来延期');
  check(
    Number.isInteger(payload.expectedVersion) && payload.expectedVersion === d.version,
    '合规记录修订已变化，请刷新后撤销'
  );
  const {snap} = licensedSource(state, d.id, d.org),
    row = snap.evidence.find(x => x.id === payload.line);
  check(row, '所选证照行不存在');
  check(!all.some(x => x.identity === row.identity), '同一证照身份已经撤销');
  const attachments = attachmentReferences(d, payload.attachments);
  const entry = {
    document: d.id,
    line: row.id,
    identity: row.identity,
    contentVersion: snap.contentVersion,
    sourceFingerprint: stable(row),
    date,
    reason: payload.reason,
    basis: payload.basis,
    attachments,
    actor: user.id,
    requestId: payload.requestId,
    requestFingerprint,
    expectedVersion: payload.expectedVersion
  };
  const s = copy(state),
    target = s.docs[d.id];
  (target.licenseRevocations ||= []).push(entry);
  const event = audit(s, d.id, user, '撤销实际证照', row.type + ' · ' + row.number + ' · ' + payload.reason);
  event.org = d.org;
  event.licenseRevocation = copy(entry);
  target.licenseControlRevision = (target.licenseControlRevision || 0) + 1;
  target.version++;
  s.revision = (s.revision || 0) + 1;
  return s;
}

// Configuration trial evaluates the same explicit dimensions and actual certificate checks,
// but labels the draft and never inserts it into the published rule collection.
export function simulateCompliancePolicy(s, r, sample) {
  const inputs = copy(sample || {});
  let licenses = [],
    message = '';
  try {
    validateCompliancePolicy(s, r);
    const context = {
      ...inputs,
      org: r.org,
      classificationCode: r.content.classificationCode,
      activity: r.content.activity
    };
    for (const key of ['businessDate', 'productIdentity', 'use', 'market'])
      check(text(context[key]), '试算缺少明确输入：' + key);
    const pc = policyContext(context);
    check(
      pc.date >= r.effective && (!r.ended || pc.date < r.ended) && matchingScope(r, pc),
      '试算业务日期或范围不适用于当前草稿'
    );
    materialSource(s, context);
    for (const type of r.content.requiredTypes) {
      const matched = [];
      for (const id of context.complianceDocuments || []) {
        const {snap} = licensedSource(s, id, r.org);
        for (const row of snap.evidence)
          if (row.type === type && coversLicense(row, context)) {
            licenseCurrent(s, row, context);
            matched.push({document: id, line: row.id, type, contentVersion: snap.contentVersion});
          }
      }
      check(
        matched.length === 1,
        matched.length ? '试算命中多个同类证照，请明确来源：' + type : '试算缺少实际有效证照：' + type
      );
      licenses.push(matched[0]);
    }
  } catch (e) {
    message = e.message;
  }
  return {
    ok: !message,
    inputs,
    source: {
      id: r.id,
      version: r.version,
      fingerprint: configurationFingerprint(r),
      provenance: '当前草稿试算，未产生批准或许可事实'
    },
    requiredTypes: copy(r.content?.requiredTypes || []),
    licenses,
    message: message || '所选上下文满足当前草稿要求；实际业务仍须引用已批准发布版本'
  };
}

// Document adapters bind each physical business row to its actual origin and explicit context.
// No defaults are inferred from a certificate or a policy; incomplete drafts stay editable.
export function requireMaterialClassification(s, d) {
  if (d.code !== 'MD' || !hasComplianceContract(s, d)) return;
  check(text(d.fields['目标市场']) && text(d.fields['用途']), '物料须明确用途和目标市场');
  check(text(d.fields['生效日期']), '新物料分类须在草稿明确生效日期并送审冻结');
  validDate(d.fields['生效日期']);
  if (['草稿', '已退回'].includes(d.status)) {
    const current = previewRegulatoryClassification(s, d);
    check(
      d.regulatoryClassificationPreview && same(current, d.regulatoryClassificationPreview),
      '物料监管分类来源与已保存预览不同，请明确重新预览并保存'
    );
    d.regulatoryClassificationSources = copy(current);
  } else {
    const cls = d.regulatoryClassificationSources;
    check(cls && same(cls, d.snapshot?.regulatoryClassificationSources), '物料分类来源已偏离送审版本');
    check(
      same(d.fields, d.snapshot.fields) && same(d.lines || [], d.snapshot.lines || []),
      '物料完整内容或生效日期已偏离送审版本，须退回重审'
    );
    check(
      cls.classificationCode === normalizedClassificationCode(d.fields['监管类别']) &&
        same(cls.activities, d.fields['监管活动']),
      '物料分类或活动被改写'
    );
    for (const entry of cls.sources)
      verifyPolicySource(s, entry.source, {...entry.context, executionDate: currentDate(s, {businessDate: d.date})});
  }
}
function selectedDocuments(line, header) {
  const value =
    line?.complianceDocuments ?? (line?.complianceSource ? [line.complianceSource] : header?.['合规来源'] || []);
  check(Array.isArray(value) && unique(value), '实际合规来源须为明确且不重复的记录列表');
  return value;
}
// WP-FIX MD-02: one product may have several material identities. A line uses the identity it (or its source line) selected,
// else the identity frozen on its approved source document, else the one matching the context use and market.
function complianceMaterialCandidates(s, d, choices, line, original, {origin, originLine, use, market}) {
  const possible = choices.filter(x => x.name === line.item);
  if (possible.length <= 1) return possible;
  const selected = line.materialIdentity || original?.materialIdentity;
  if (selected) return possible.filter(x => x.id === selected);
  const source = origin !== d.id ? s.docs[origin] : null,
    frozen =
      source?.org === d.org && ['已批准', '已完成'].includes(source.status)
        ? (source.materialReferences || []).find(r => r.line === originLine && r.item === line.item)
        : null;
  if (frozen) return possible.filter(x => x.id === frozen.id);
  return narrowMaterialChoices(possible, {fields: {用途: text(use), 目标市场: text(market)}}, null);
}
export function complianceDocumentContexts(s, d) {
  if (!hasComplianceContract(s, d) || ['MD'].includes(d.code)) return [];
  let owner = d,
    lines = d.lines || [],
    activity = ['PR', 'PO'].includes(d.code) ? '采购' : '销售',
    market = ['PR', 'PO', 'CMP'].includes(d.code)
      ? d.fields['适用市场']
      : d.code === 'SO'
        ? d.fields['目标市场']
        : undefined,
    use = d.fields['用途'];
  if (d.code === 'CMP') {
    activity = d.fields['业务方向'];
    market = d.fields['适用市场'];
    lines = [{id: 'CMP-MATERIAL', item: d.fields['物料']}];
  }
  if (d.code === 'SHIP' || d.code === 'EXPORT') {
    owner = s.docs[d.code === 'SHIP' ? d.fields['销售订单'] || d.source : d.fields['订单']];
    check(
      owner?.code === 'SO' && owner.org === d.org && ['已批准', '已完成'].includes(owner.status),
      '请填写订单并关联本组织已批准的销售订单'
    );
    use = owner.fields['用途'];
    market = d.code === 'EXPORT' ? d.fields['目的市场'] : owner.fields['目标市场'];
    activity = d.code === 'EXPORT' ? '出口' : '销售';
    if (d.code === 'EXPORT') lines = owner.lines;
  }
  const choices = effectiveMaterialChoices(s, {org: d.org, date: d.date});
  return lines.map((line, index) => {
    let original = line,
      origin = d.id,
      originLine = line.id;
    if (d.code === 'PO' && d.source) {
      const parent = s.docs[d.source];
      if (parent?.code === 'PR') {
        original = parent.lines.find(x => x.id === line.sourceLine);
        check(parent.org === d.org && original?.item === line.item, `第${index + 1}行：采购来源行与实际物料不一致`);
        origin = parent.id;
        originLine = original.id;
      }
    }
    if (d.code === 'SHIP') {
      original = owner.lines.find(x => x.id === (line.sourceLine || line.id));
      check(original?.item === line.item, `第${index + 1}行：发货须保留销售来源行`);
      origin = owner.id;
      originLine = original.id;
    }
    if (d.code === 'EXPORT') {
      origin = owner.id;
      originLine = line.id;
    }
    const candidates = complianceMaterialCandidates(s, d, choices, line, original, {origin, originLine, use, market});
    check(candidates.length === 1, `第${index + 1}行：物料须唯一引用本组织有效身份`);
    const material = candidates[0],
      context = {
        org: d.org,
        businessDate: d.date,
        productIdentity: material.id,
        classificationCode:
          (!['草稿', '已退回'].includes(d.status) &&
            d.complianceReferences?.rows?.[index]?.context?.classificationCode) ||
          normalizedClassificationCode(material.fields['监管类别']),
        activity,
        use: text(use),
        market: text(market),
        complianceDocuments: copy(selectedDocuments(original, d.fields))
      };
    for (const key of ['use', 'market'])
      check(context[key], `第${index + 1}行：合规上下文缺少${key === 'use' ? '用途' : '市场'}`);
    const inherited =
      ['PO', 'SHIP'].includes(d.code) && origin !== d.id
        ? s.docs[origin]?.complianceReferences?.rows?.find(x => x.line === originLine)
        : null;
    if (inherited) {
      check(
        inherited.item === line.item &&
          inherited.context.productIdentity === material.id &&
          inherited.context.activity === activity &&
          inherited.context.use === context.use &&
          inherited.context.market === context.market,
        '派生业务用途或市场与原批准合规来源不一致'
      );
      context.businessDate = inherited.context.businessDate;
      context.classificationCode = inherited.context.classificationCode;
      context.complianceDocuments = copy(inherited.context.complianceDocuments);
    }
    return {line: line.id, item: line.item, origin, originLine, context};
  });
}
export function previewDocumentCompliance(s, d) {
  if (!hasComplianceContract(s, d)) return null;
  if (d.code === 'MD') return previewRegulatoryClassification(s, d);
  const rows = complianceDocumentContexts(s, d);
  if (d.code === 'CMP') {
    const requirements = rows.map(row => {
      const result = resolveComplianceRequirements(s, row.context);
      check(result.ok, result.message);
      check(
        normalizedClassificationCode(d.fields['监管类别']) === result.material.classification.classificationCode,
        '合规记录分类与实际物料批准分类不一致'
      );
      return {...row, material: result.material, policy: result.policy};
    });
    return {contractVersion: 1, document: d.id, code: d.code, org: d.org, date: d.date, rows: requirements};
  }
  return {
    contractVersion: 1,
    document: d.id,
    code: d.code,
    org: d.org,
    date: d.date,
    rows: rows.map(row => {
      const inherited =
        ['PO', 'SHIP'].includes(d.code) && row.origin !== d.id
          ? s.docs[row.origin]?.complianceReferences?.rows?.find(x => x.line === row.originLine)?.evidence
          : null;
      const evidence = inherited
        ? requireComplianceEvidence(s, inherited, {
            ...row.context,
            executionDate: currentDate(s, {...row.context, executionDate: d.date})
          })
        : previewComplianceEvidence(s, row.context);
      return {...row, evidence: copy(evidence)};
    })
  };
}
export function saveComplianceDraft(s, d, patch, {editable = true} = {}) {
  if (!hasComplianceContract(s, d)) return;
  if (!editable) {
    if (d.code === 'CMP')
      check(
        !Object.hasOwn(patch, 'licenseEvidence') || same(patch.licenseEvidence, d.licenseEvidence),
        '证照正文已送审，修改须退回重审'
      );
    if (d.code === 'MD') requireMaterialClassification(s, d);
    if (d.code === 'CMP') {
      check(same(d.attachments, d.snapshot?.complianceAttachments), '证照所属附件已送审，修改须退回重审');
    }
    return;
  }
  if (d.code === 'CMP' && Object.hasOwn(patch, 'licenseEvidence')) d.licenseEvidence = copy(patch.licenseEvidence);
  if (d.code === 'MD' && Object.hasOwn(patch, 'regulatoryClassificationPreview'))
    d.regulatoryClassificationPreview = copy(patch.regulatoryClassificationPreview);
  if (Object.hasOwn(patch, 'compliancePreview')) d.compliancePreview = copy(patch.compliancePreview);
}
export function requireDocumentCompliance(s, d) {
  if (!hasComplianceContract(s, d)) return null;
  check(d.complianceContractVersion === 1, '新合规契约标记不可移除或降级');
  if (d.code === 'MD') {
    requireMaterialClassification(s, d);
    return d.regulatoryClassificationSources;
  }
  const draft = ['草稿', '已退回'].includes(d.status),
    contexts = complianceDocumentContexts(s, d);
  if (draft) {
    const current = previewDocumentCompliance(s, d);
    check(d.compliancePreview, '请填写并保存合规来源预览');
    check(same(d.compliancePreview, current), '合规来源版本或适用上下文已变化，请明确重新预览并保存');
    if (d.code !== 'CMP') current.rows.forEach((row, i) => requirePolicyFilings(row.evidence?.policy, `第${i + 1}行`));
    return current;
  }
  const refs = d.complianceReferences;
  check(
    refs &&
      same(refs, d.snapshot?.complianceReferences) &&
      refs.document === d.id &&
      refs.code === d.code &&
      refs.org === d.org &&
      refs.rows.length === contexts.length,
    '合规引用缺失或已偏离原批准版本'
  );
  check(refs.date === d.date, '合规引用偏离原批准业务日期');
  for (const [i, row] of refs.rows.entries()) {
    const actual = contexts[i];
    check(
      same(
        {line: row.line, item: row.item, origin: row.origin, originLine: row.originLine, context: row.context},
        actual
      ),
      '合规业务行、来源行或用途市场条款已偏离批准版本'
    );
    const context = {...row.context, executionDate: currentDate(s, {...row.context, executionDate: d.date})};
    if (d.code === 'CMP') {
      materialSource(s, context, row.material);
      verifyPolicySource(s, row.policy, context);
    } else requireComplianceEvidence(s, row.evidence, context);
    if (d.code !== 'CMP') requirePolicyFilings(row.evidence?.policy, `第${i + 1}行`); // WP-FIX PUR-15: the business event, not the licence record
  }
  if (d.code === 'CMP') {
    check(
      same(d.licenseContentSnapshot, d.snapshot.licenseContentSnapshot) &&
        same(
          d.licenseEvidence,
          d.licenseContentSnapshot.evidence.map(({identity, attachmentSources, ...row}) => row)
        ),
      '实际证照正文已偏离原批准版本'
    );
    check(same(d.attachments, d.snapshot.complianceAttachments), '证照所属附件已偏离送审版本');
    for (const row of d.licenseContentSnapshot.evidence) {
      check(same(attachmentReferences(d, row.attachments), row.attachmentSources), '证照附件内容发生变化');
      licenseCurrent(s, row, {...contexts[0].context, executionDate: currentDate(s, contexts[0].context)});
    }
  }
  return refs;
}
export function captureDocumentCompliance(s, d) {
  if (!hasComplianceContract(s, d)) return;
  const refs = requireDocumentCompliance(s, d);
  if (d.code === 'MD') return;
  d.complianceReferences = copy(refs);
  if (d.code === 'CMP')
    d.licenseContentSnapshot = captureLicenseEvidence(
      s,
      d,
      refs.rows.map(row => ({context: row.context, source: row.policy}))
    );
}
export function complianceSnapshotFields(s, d) {
  if (!hasComplianceContract(s, d)) return {};
  if (d.code === 'MD')
    return {
      complianceContractVersion: 1,
      materialIdentity: d.materialIdentity,
      materialVersion: d.materialVersion,
      regulatoryClassificationSources: copy(d.regulatoryClassificationSources)
    };
  return {
    complianceContractVersion: 1,
    complianceReferences: copy(d.complianceReferences),
    ...(d.code === 'CMP'
      ? {licenseContentSnapshot: copy(d.licenseContentSnapshot), complianceAttachments: copy(d.attachments || [])}
      : {})
  };
}
export function compliancePublishedFields(s, d) {
  if (!hasComplianceContract(s, d)) return {};
  return d.code === 'MD'
    ? {complianceContractVersion: 1, regulatoryClassificationSources: copy(d.regulatoryClassificationSources)}
    : d.code === 'CMP'
      ? {
          complianceContractVersion: 1,
          licenseContentSnapshot: copy(d.licenseContentSnapshot),
          complianceReferences: copy(d.complianceReferences)
        }
      : {};
}

export function requireComplianceSourceAccess(s, d, user) {
  if (!hasComplianceContract(s, d)) return;
  const documents = new Set(),
    rules = new Set();
  const classification = d.regulatoryClassificationPreview || d.regulatoryClassificationSources;
  for (const entry of classification?.sources || []) rules.add(entry.source.id);
  const refs = d.compliancePreview || d.complianceReferences;
  for (const row of refs?.rows || []) {
    const fact = row.evidence || row;
    documents.add(fact.material?.source);
    rules.add(fact.policy?.id);
    for (const license of fact.licenses || []) documents.add(license.document);
  }
  for (const id of documents) if (id) check(recordAllowed(s, user, s.docs[id]), '合规来源超出当前岗位的数据权限');
  for (const id of rules)
    if (id)
      check(
        recordAllowed(
          s,
          user,
          s.configuration.find(r => r.id === id)
        ),
        '合规参数来源超出当前岗位的数据权限'
      );
}
