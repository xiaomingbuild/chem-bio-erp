import {copy, requireThat as check, validDate} from './core.mjs';
import {
  resolveConfiguration,
  configurationSnapshot,
  configurationFingerprint,
  stableConfigurationValue,
  ruleAt
} from './configuration-rules.mjs';
import {requireMaterialBaseUnit} from './master-data-configuration.mjs';

// WP-FIX MD-02 (§1.3, Q01): a material identity is the canonical product name with its use, target market and spec
// version. One product may have several identities (e.g. one per market specification); the same combination is one
// identity and changes through a revision.
export const materialIdentityFields = ['产品', '用途', '目标市场', '规格版本'];
export const materialIdentityKey = fields =>
  stableConfigurationValue(materialIdentityFields.map(key => String(fields?.[key] ?? '').trim()));

const text = value => String(value ?? '').trim();
export const materialCodingSegments = ['固定字符', '年份', '年月', '存货分类', '流水'];
export function validateMaterialCodingRule(rule) {
  const c = rule.content;
  check(rule.key === 'MD' && c.objectType === 'MD', '物料编码规则的业务编码和对象类别须为 MD');
  check(Array.isArray(c.segments) && c.segments.length > 0 && c.segments.length <= 8, '请维护1至8个有序编码组成段');
  check(
    c.segments.every(segment => materialCodingSegments.includes(segment.type)),
    '编码组成段不受支持'
  );
  check(c.segments.filter(segment => segment.type === '流水').length === 1, '编码必须且只能包含一个流水段');
  check(
    c.segments
      .filter(segment => segment.type === '固定字符')
      .every(segment => /^[A-Za-z0-9_-]{1,20}$/.test(text(segment.value))),
    '固定字符须为1至20位字母、数字、下划线或短横线'
  );
  check(
    Number.isInteger(c.sequenceDigits) && c.sequenceDigits >= 1 && c.sequenceDigits <= 12,
    '流水位数须为1至12位整数'
  );
  check(['不重置', '按年', '按月'].includes(c.reset), '不支持该流水重置范围');
  check(['组织内物料', '组织内物料类别'].includes(c.uniqueScope), '请选择编码唯一性范围');
  check(['', '-', '_'].includes(c.separator), '编码分隔符仅支持空、短横线或下划线');
  check(
    c.reset !== '按年' || c.segments.some(x => ['年份', '年月'].includes(x.type)),
    '按年重置须包含年份或年月段，防止历史编号碰撞'
  );
  check(c.reset !== '按月' || c.segments.some(x => x.type === '年月'), '按月重置须包含年月段，防止历史编号碰撞');
  check(
    c.uniqueScope !== '组织内物料类别' || c.segments.some(x => x.type === '存货分类'),
    '按类别分配流水须在正式编号中包含存货分类'
  );
  return true;
}
function context(d) {
  return {
    type: 'materialCoding',
    key: 'MD',
    org: d.org,
    date: d.date,
    category: d.fields?.['存货分类'],
    product: d.fields?.['产品'],
    factory: d.org
  };
}
function identity(d) {
  return {
    org: d.org,
    date: d.date,
    product: text(d.fields?.['产品']),
    category: d.fields?.['存货分类'],
    rule: d.fields?.['编码规则']
  };
}
function numberSignature(d) {
  return stableConfigurationValue(identity(d));
}
function existingNumbers(s, org) {
  return [
    ...Object.values(s.docs || {})
      .filter(d => d.code === 'MD' && d.org === org)
      .map(d => ({id: d.materialIdentity || d.id, code: d.materialCode || d.fields?.['物料编码']})),
    ...(s.published || [])
      .filter(r => r.code === 'MD' && r.org === org)
      .map(r => ({id: r.materialIdentity || r.source, code: r.materialCode || r.fields?.['物料编码']}))
  ].filter(r => r.code);
}
function numberAt(rule, d, sequence) {
  const value = String(sequence).padStart(rule.content.sequenceDigits, '0');
  check(value.length <= rule.content.sequenceDigits, '物料编号流水已用尽，请发布新的编号范围');
  return rule.content.segments
    .map(segment =>
      segment.type === '固定字符'
        ? text(segment.value)
        : segment.type === '年份'
          ? d.date.slice(0, 4)
          : segment.type === '年月'
            ? d.date.slice(0, 7).replace('-', '')
            : segment.type === '存货分类'
              ? d.fields['存货分类']
              : value
    )
    .join(rule.content.separator);
}
export function materialCodingChoices(s, d) {
  const keys = [
    ...new Set(s.configuration.filter(r => r.type === 'materialCoding' && r.org === d.org).map(r => r.key))
  ];
  return keys
    .map(key => resolveConfiguration(s, {...context(d), key}))
    .filter(r => r.ok)
    .map(r => r.rule);
}
export function materialClassReference(s, d, {frozen = false} = {}) {
  if (frozen && d.classSnapshot) {
    const rule = s.configuration.find(r => r.id === d.classSnapshot.id);
    check(rule && rule.org === d.org, '分类历史依据待核对');
    check(!rule.retiredAt || rule.retiredAt > (s.accessDate || d.date), '采用的存货分类已停用，请核对替代分类');
    if (d.classSnapshot.fingerprint)
      check(configurationFingerprint(rule) === d.classSnapshot.fingerprint, '分类依据已变化，须重新审核');
    const snapshot = copy(d.classSnapshot),
      key = snapshot.key || snapshot.context?.key;
    check(key === rule.key, '分类历史依据与存货分类不一致');
    snapshot.key = key;
    return snapshot;
  }
  const rule = ruleAt(s, 'materialClass', d.fields['存货分类'], d.date, d.org, {
    product: d.fields['产品'],
    factory: d.org
  });
  check(rule, '存货分类无有效版本');
  const snapshot = configurationSnapshot(s, {
    type: 'materialClass',
    key: rule.key,
    org: d.org,
    date: d.date,
    product: d.fields['产品'],
    factory: d.org
  });
  return {...snapshot, key: rule.key};
}
export function previewMaterialCode(s, d) {
  check(d.code === 'MD' && d.org && text(d.fields?.['产品']), '请先填写产品与所属组织');
  validDate(d.date);
  if (d.materialRevisionOf)
    return {
      code: d.materialCode || '',
      legacy: !d.materialCode,
      identity: d.materialIdentity,
      revisionOf: d.materialRevisionOf,
      message: d.materialCode ? '修订沿用原物料编号' : '历史编号待核对；修订不会补造旧编号'
    };
  check(d.fields['存货分类'], '请先选择存货分类');
  const classification = materialClassReference(s, d);
  const result = resolveConfiguration(s, context(d));
  check(result.ok, result.message);
  const rule = result.rule;
  validateMaterialCodingRule(rule);
  check(d.fields['编码规则'] === rule.id, '请选择当前适用的已发布编码规则；规则已变更时请重新选择并预览');
  const c = rule.content,
    bucket = c.reset === '按月' ? d.date.slice(0, 7) : c.reset === '按年' ? d.date.slice(0, 4) : '全部期间';
  const sequenceKey = [
    'MD-CODE',
    d.org,
    c.uniqueScope,
    c.uniqueScope === '组织内物料类别' ? d.fields['存货分类'] : '全部物料',
    c.reset,
    bucket
  ]
    .map(encodeURIComponent)
    .join(':');
  let sequence = Number(s.sequences[sequenceKey] || 0) + 1;
  check(Number.isSafeInteger(sequence) && sequence > 0, '物料编号序列损坏，请先核对');
  const numbers = existingNumbers(s, d.org);
  let code = numberAt(rule, d, sequence);
  while (numbers.some(r => r.code === code && r.id !== (d.materialIdentity || d.id))) {
    sequence++;
    code = numberAt(rule, d, sequence);
  }
  return {code, sequence, sequenceKey, signature: numberSignature(d), snapshot: copy(result.source), classification};
}
export function reserveMaterialCode(s, d, preview = d.codingPreview, requestId = 'MD:' + d.id) {
  check(d.code === 'MD', '物料编码仅适用于物料档案');
  if (d.masterContractVersion !== 1) return;
  requireMaterialBaseUnit(s, d); // WP-FIX MD-01 (Q08): base unit per the published unit system
  if (d.materialRevisionOf) {
    validateMaterialIdentity(s, d);
    return d.materialNumbering;
  }
  check(text(requestId), '请提供编号请求标识');
  if (d.materialNumbering) {
    check(d.materialNumbering.requestId === requestId, '编号已由原请求分配，不能换请求重新编号');
    check(d.materialNumbering.signature === numberSignature(d), '物料身份或编码规则已变化，不能重用正式编号');
    check(
      d.materialCode === d.materialNumbering.code && d.fields['物料编码'] === d.materialCode,
      '正式物料编号不可改写'
    );
    return d.materialNumbering;
  }
  check(preview?.code && preview?.snapshot, '请先预览并保存当前物料编码依据');
  const current = previewMaterialCode(s, d);
  check(
    stableConfigurationValue(current) === stableConfigurationValue(preview),
    '物料编号或规则与预览不一致，请重新预览后提交；当前输入已保留'
  );
  check(
    !Object.values(s.docs).some(other => other.id !== d.id && other.materialNumbering?.requestId === requestId),
    '编号请求已用于另一物料，不能重用'
  );
  s.sequences[current.sequenceKey] = current.sequence;
  d.materialIdentity = d.id;
  d.materialCode = current.code;
  d.fields['物料编码'] = current.code;
  d.codingSnapshot = copy(current.snapshot);
  d.materialVersion = 1;
  d.materialNumbering = {
    requestId,
    code: current.code,
    signature: current.signature,
    sequence: current.sequence,
    sequenceKey: current.sequenceKey
  };
  return d.materialNumbering;
}
export function validateMaterialIdentity(s, d) {
  if (d.masterContractVersion !== 1) return;
  if (!['草稿', '已退回'].includes(d.status) && d.snapshot) {
    check(
      Object.entries(d.snapshot.fields).every(
        ([key, value]) => stableConfigurationValue(d.fields[key]) === stableConfigurationValue(value)
      ) && stableConfigurationValue(d.lines) === stableConfigurationValue(d.snapshot.lines),
      '物料内容已偏离送审版本，须退回重新审核'
    );
  }
  if (d.materialRevisionOf) {
    const prior = s.published.find(p => p.code === 'MD' && p.source === d.materialRevisionOf && p.org === d.org);
    check(prior, '物料修订须引用本组织已发布档案');
    check(d.materialIdentity === (prior.materialIdentity || prior.source), '物料修订身份不一致');
    check(
      (d.materialCode || '') === (prior.materialCode || prior.fields['物料编码'] || '') &&
        (d.fields['物料编码'] || '') === (d.materialCode || ''),
      '物料修订必须保留原编号，不能重新编排'
    );
    check(d.fields['产品'] === prior.fields['产品'], '不能通过物料修订替换产品身份；不同产品须新建档案');
    check(
      materialIdentityKey(d.fields) === materialIdentityKey(prior.fields),
      '不能通过物料修订改变用途、目标市场或规格版本；不同市场规格须新建物料身份'
    );
    check(d.materialVersion === (prior.materialVersion || 1) + 1, '物料修订版本不连续');
    check(
      !s.published.some(
        p =>
          p.code === 'MD' &&
          p.org === d.org &&
          (p.materialIdentity || p.source) === d.materialIdentity &&
          (p.materialVersion || 1) >= d.materialVersion &&
          p.source !== d.id
      ),
      '物料已有更新发布版本，请从当前版本创建修订'
    );
  } else {
    check(
      !s.published.some(
        p =>
          p.code === 'MD' &&
          p.org === d.org &&
          materialIdentityKey(p.fields) === materialIdentityKey(d.fields) &&
          p.source !== d.id
      ),
      '该产品在相同用途、目标市场和规格版本下已有物料身份，请从已发布档案创建修订'
    );
    check(
      d.materialNumbering && d.materialCode === d.materialNumbering.code && d.fields['物料编码'] === d.materialCode,
      '物料正式编号缺失或已改写，请先预览并提交'
    );
    check(d.materialNumbering.signature === numberSignature(d), '正式编号对应的产品身份或类别已变化');
  }
  if (d.codingSnapshot) {
    const rule = s.configuration.find(r => r.id === d.codingSnapshot.id);
    check(rule && rule.org === d.org, '编码历史依据待核对');
    if (d.codingSnapshot.fingerprint)
      check(configurationFingerprint(rule) === d.codingSnapshot.fingerprint, '编码依据已变化，须重新审核');
  }
  check(
    !existingNumbers(s, d.org).some(row => row.code === d.materialCode && row.id !== d.materialIdentity),
    '正式物料编号已被其他身份占用'
  );
}
export function prepareMaterialRevision(s, sourceId, d) {
  const prior = s.published.find(p => p.code === 'MD' && p.source === sourceId && p.org === d.org);
  check(prior && prior.status === '有效', '请选择本组织已发布物料版本');
  const newer = s.published.some(
    p =>
      p.code === 'MD' &&
      p.org === d.org &&
      (p.materialIdentity || p.source) === (prior.materialIdentity || prior.source) &&
      (p.materialVersion || 1) > (prior.materialVersion || 1)
  );
  check(!newer, '该物料已有新版，请从最新已发布版本创建修订');
  d.fields = copy(prior.fields);
  d.lines = copy(prior.lines);
  d.materialIdentity = prior.materialIdentity || prior.source;
  d.materialRevisionOf = sourceId;
  d.materialVersion = (prior.materialVersion || 1) + 1;
  d.materialCode = prior.materialCode || prior.fields['物料编码'] || '';
  d.fields['物料编码'] = d.materialCode;
  d.masterContractVersion = 1;
  d.codingSnapshot = copy(prior.codingSnapshot);
  d.materialNumbering = copy(s.docs[sourceId]?.materialNumbering);
  return d;
}
export function effectiveMaterialChoices(s, {org, date}) {
  check(org && date, '物料候选须明确组织和业务日期');
  validDate(date);
  const all = (s.published || []).filter(p => p.code === 'MD' && p.org === org);
  // WP-FIX MD-02: deactivation applies to the identity, not to every identity sharing its product name.
  const inactive = new Set(all.filter(p => p.status === '停用').map(p => p.materialIdentity || p.source));
  const eligible = all.filter(
    p =>
      p.status === '有效' &&
      !inactive.has(p.materialIdentity || p.source) &&
      (p.fields['生效日期'] || s.docs[p.source]?.date || '0000-01-01') <= date
  );
  const selected = [];
  for (const p of eligible) {
    const id = p.materialIdentity || p.source;
    const prior = selected.findIndex(r => (r.materialIdentity || r.source) === id);
    if (prior < 0) selected.push(p);
    else if ((p.materialVersion || p.version || 1) > (selected[prior].materialVersion || selected[prior].version || 1))
      selected[prior] = p;
  }
  return selected.map(p => ({
    id: p.materialIdentity || p.source,
    source: p.source,
    version: p.materialVersion || p.version,
    name: p.fields['产品'],
    code: p.materialCode || p.fields['物料编码'] || '',
    org: p.org,
    fields: copy(p.fields),
    codingSnapshot: copy(p.codingSnapshot),
    classSnapshot: copy(p.classSnapshot),
    provenance: p.materialCode ? '已发布物料版本' : '历史编号与依据待核对'
  }));
}
// WP-FIX MD-02: the identity a line uses: the one it selected, else the one matching the document's use and market
// (SO and the material master name the market 目标市场; PR, PO and CMP name it 适用市场).
export function narrowMaterialChoices(possible, d, line) {
  if (possible.length <= 1) return possible;
  if (line?.materialIdentity) return possible.filter(r => r.id === line.materialIdentity);
  let rows = possible;
  for (const [field, keys] of [
    ['用途', ['用途', '产品用途']],
    ['目标市场', ['目标市场', '适用市场']]
  ]) {
    const value = keys.map(key => String(d.fields?.[key] ?? '').trim()).find(Boolean);
    if (value) rows = rows.filter(r => r.fields?.[field] === value);
  }
  return rows;
}
// WP-FIX MD-02: the deactivated identity a line refers to (validateActiveMasters).
export function inactiveMaterialFor(s, d, item, lineId) {
  const rows = (s.published || []).filter(
      p => p.code === 'MD' && p.fields?.['产品'] === item && (!d.org || !p.org || p.org === d.org)
    ),
    identity = p => p.materialIdentity || p.source;
  const dead = id => rows.find(p => identity(p) === id && p.status === '停用') || null;
  const ref = (d.materialReferences || []).find(r => r.line === lineId && r.item === item);
  const line = (d.lines || []).find(row => row.id === lineId);
  if (ref) return dead(ref.id);
  if (line?.materialIdentity) return dead(line.materialIdentity);
  const ids = [...new Set(rows.map(identity))];
  return ids.length && ids.every(dead) ? dead(ids[0]) : null;
}
// WP-FIX AUD-1-master-org-integration-3 (MD-02, §1.3/§3.1): a production plan has one product row; the identity it produces
// is chosen in the plan's 物料身份 field (needed when the product has several identities, including spec-version-only ones).
export const planMaterialRow = d => ({
  id: 'product',
  item: d.fields?.['产品'],
  ...(String(d.fields?.['物料身份'] ?? '').trim() ? {materialIdentity: String(d.fields['物料身份']).trim()} : {})
});
export function planMaterialIdentityChoices(s, d) {
  const item = String(d.fields?.['产品'] ?? '').trim();
  if (!item || !d.org || !/^\d{4}-\d{2}-\d{2}$/.test(String(d.date || ''))) return [];
  return effectiveMaterialChoices(s, {org: d.org, date: d.date}).filter(r => r.name === item);
}
export function captureMaterialReferences(s, d) {
  if (!['PR', 'PO', 'SO', 'PLAN'].includes(d.code)) return;
  const rows = d.code === 'PLAN' ? [planMaterialRow(d)] : d.lines || [],
    choices = effectiveMaterialChoices(s, {org: d.org, date: d.date}),
    source = s.docs[d.source || d.fields?.['采购订单'] || d.fields?.['请购来源']];
  const references = [];
  for (const line of rows) {
    if (!line.item) continue;
    // WP-FIX AUD-1-master-org-integration-3 (MD-02): a plan names its identity in its own 物料身份 field.
    if (d.code === 'PLAN' && line.materialIdentity)
      check(
        choices.some(r => r.name === line.item && r.id === line.materialIdentity),
        `所选物料身份 ${line.materialIdentity} 不是产品「${line.item}」在本组织业务日期有效的身份，请重新选择`
      );
    const possible = narrowMaterialChoices(
      choices.filter(r => r.name === line.item),
      d,
      line
    );
    check(
      possible.length <= 1,
      (d.code === 'PLAN'
        ? '存在多个不同物料身份（用途、目标市场或规格版本不同），请在“物料身份”中选择本计划生产的身份：'
        : '存在多个不同物料身份（用途、目标市场或规格版本不同），请在明细中选择物料身份或填写用途与目标市场：') +
        line.item
    );
    const inherited =
      source?.org === d.org &&
      source.materialReferences?.find(r => r.item === line.item && r.line === (line.sourceLine || line.id));
    if (inherited) {
      check(possible.length, '来源物料已停用或不再适用：' + line.item);
      references.push({...copy(inherited), line: line.id, inheritedFrom: source.id});
      continue;
    }
    if (!possible.length) {
      check(d.masterReferenceContractVersion !== 1, '缺少本组织业务日期适用的已发布物料：' + line.item);
      continue;
    }
    references.push({line: line.id, item: line.item, ...copy(possible[0]), context: {org: d.org, date: d.date}});
  }
  d.materialReferences = references;
  return references;
}

export function requireMaterialReferences(s, d, {availabilityOnly = false} = {}) {
  if (d.masterReferenceContractVersion !== 1 || !['PR', 'PO', 'SO', 'PLAN'].includes(d.code)) return;
  if (['草稿', '已退回'].includes(d.status)) {
    const selected = d.code === 'PLAN' ? [d.fields['产品']] : (d.lines || []).map(row => row.item);
    if (!selected.some(Boolean)) return;
    const preview = previewMaterialReferences(s, d);
    if (availabilityOnly) return;
    check(d.materialPreview, '请先保存并预览当前物料来源版本');
    check(
      stableConfigurationValue(d.materialPreview) === stableConfigurationValue(preview),
      '物料来源版本或适用条件已变化，请重新预览后提交；原输入已保留'
    );
    d.materialReferences = copy(preview.references);
    return;
  }
  check(
    stableConfigurationValue(d.materialReferences) === stableConfigurationValue(d.snapshot?.materialReferences),
    '物料来源已偏离审批快照，须退回重新审核'
  );
  const rows = d.code === 'PLAN' ? [planMaterialRow(d)] : d.lines || [];
  for (const line of rows) {
    if (!line.item) continue;
    const ref = d.materialReferences?.find(r => r.line === line.id && r.item === line.item);
    check(ref && ref.org === d.org, '物料审批来源缺失或与当前业务不一致：' + line.item);
    const source = s.published.find(p => p.code === 'MD' && p.source === ref.source && p.org === d.org);
    check(source && source.status === '有效', '物料来源已失效：' + line.item);
    check(
      effectiveMaterialChoices(s, {org: d.org, date: d.date}).some(r => r.id === ref.id),
      '物料身份已停用或不再适用：' + line.item
    );
  }
}

export function previewMaterialReferences(s, d) {
  check(['PR', 'PO', 'SO', 'PLAN'].includes(d.code), '当前业务不使用物料来源预览');
  const candidate = copy(d),
    references = captureMaterialReferences(s, candidate);
  check(references?.length, '请先选择已发布物料');
  return {context: {org: d.org, date: d.date}, references: copy(references)};
}
export function saveMaterialReferencePreview(s, d, provided) {
  if (d.masterReferenceContractVersion !== 1) return;
  if (provided !== undefined) {
    d.materialPreview = copy(provided);
    if (provided) delete d.materialPreviewError;
    return;
  } // WP-FIX AUD-1-master-org-integration-3: a page preview replaces an earlier block
  try {
    d.materialPreview = previewMaterialReferences(s, d);
    delete d.materialPreviewError;
  } catch (error) {
    delete d.materialPreview;
    d.materialPreviewError = error.message;
  }
}
