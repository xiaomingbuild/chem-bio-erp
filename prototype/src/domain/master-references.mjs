import {requireMaterialClassification} from './compliance-configuration.mjs';
import {materialClassReference, validateMaterialIdentity, requireMaterialReferences} from './material-coding.mjs';
import {ruleAt} from './configuration-rules.mjs';
import {requireThat as check} from './core.mjs';
import {samePartnerReference} from './partner-identity.mjs';
import {validateMaterialMasterConfiguration, validateLegacyMaterialBase} from './master-data-configuration.mjs'; // WP-FIX F8a
import {inactiveMaterialFor} from './material-coding.mjs';
import {creditExposure} from './sales-credit.mjs';

export function masterReferences(s, d) {
  const identity = d.code === 'BP' ? d.fields['主体名称'] : d.fields['产品'];
  const has = value =>
    value === identity ||
    (d.code === 'BP' && d.partnerId && value?.partnerId === d.partnerId) ||
    (Array.isArray(value) && value.some(has)) ||
    (value && typeof value === 'object' && Object.values(value).some(has));
  const rows = Object.values(s.docs)
    .filter(x => x.id !== d.id && !['MD', 'BP'].includes(x.code) && has(x))
    .map(x => ({id: x.id, kind: '业务单据', status: x.status, source: x.id}));
  for (const [key, kind] of [
    ['batches', '库存批次'],
    ['payables', '应付余额'],
    ['receivables', '应收余额'],
    ['contracts', '合同版本']
  ])
    for (const x of s[key] || [])
      if (has(x)) rows.push({id: x.id, kind, status: x.status || x.quality || '保留来源', source: x.source || x.id});
  return rows;
}
const masterLabels = {BP: '客商档案', SUP: '供应商准入', CUS: '客户准入', MD: '物料档案'};
// A deactivated published record of a master identity, for the role the document uses it in. Business partners are
// kept per role (F-BP-N01: 供方、客户、承运主体分开), so a deactivated supplier record does not stop the same company as a
// customer. Any deactivated version counts and a later version does not reactivate it (P-XD-08). Deactivation takes
// effect for every new submission from now on, so a backdated document cannot slip past it.
export function inactiveMaster(s, code, field, name, org, role, partnerId) {
  return (
    s.published.find(
      p =>
        p.code === code &&
        (partnerId && p.partnerId ? p.partnerId === partnerId : p.fields?.[field] === name) &&
        (!org || !p.org || p.org === org) &&
        (code !== 'BP' || !role || !p.fields?.['角色标签'] || p.fields['角色标签'] === role) &&
        p.status === '停用'
    ) || null
  );
}
// F-BP-N06 / F-SUP-N03: deactivated master data blocks new commitments; history keeps the names it was
// created with. A sales order checks the customer admission's validity date here; the admission's own licence,
// deactivation and overdue checks run when it is submitted, approved and enabled (customerAdmissionCheck, F-CUS-N03).
export function validateActiveMasters(s, d) {
  requireMaterialReferences(s, d, {availabilityOnly: true});
  if (d.code === 'MD' && d.masterContractVersion === 1 && !['草稿', '已退回'].includes(d.status))
    validateMasterIdentity(s, d);

  const supplier = d.fields?.['供应商'],
    customer = d.fields?.['客户'];
  const award = d.fields?.['推荐供方'];
  const party = d.code === 'CTR' ? (d.fields?.['合同方向'] === '销售' ? '客户' : '供应商') : undefined;
  const refs =
    d.code === 'PO'
      ? [
          ['BP', '主体名称', supplier, '供应商', d.partnerId],
          ['SUP', '供应商', supplier, undefined, d.partnerId]
        ]
      : d.code === 'SO'
        ? [
            ['BP', '主体名称', customer, '客户', d.partnerId],
            ['CUS', '客户', customer, undefined, d.partnerId]
          ]
        : d.code === 'CTR'
          ? [['BP', '主体名称', d.fields?.['客商'], party, d.partnerId]]
          : d.code === 'SRC'
            ? [
                ['BP', '主体名称', award, '供应商', d.partnerId],
                ['SUP', '供应商', award, undefined, d.partnerId]
              ]
            : [];
  // WP-FIX MD-02: a product name may have several material identities (use, market, spec version); a deactivated identity
  // stops the lines that reference it, or a line without a reference when every identity of that name is deactivated.
  const materials = ['PR', 'PO', 'SO', 'CTR', 'SRC'].includes(d.code)
    ? (d.lines || []).map(line => [line.item, line.id])
    : d.code === 'PLAN'
      ? [[d.fields?.['产品'], 'product']]
      : [];
  for (const [name, line] of materials) {
    if (!name) continue;
    const row = inactiveMaterialFor(s, d, name, line);
    check(
      !row,
      `${name} 的${masterLabels.MD}已于 ${row?.deactivatedOn} 停用（${row?.deactivationReason || ''}），不能用于新业务`
    );
  }
  for (const [code, field, name, role, partnerId] of refs) {
    if (!name) continue;
    const row = inactiveMaster(s, code, field, name, d.org, role, partnerId);
    check(
      !row,
      `${name} 的${masterLabels[code]}已于 ${row?.deactivatedOn} 停用（${row?.deactivationReason || ''}），不能用于新业务`
    );
  }
  if (d.code === 'SO' && customer) {
    const qualification = s.published
      .filter(
        p =>
          p.code === 'CUS' &&
          p.org === d.org &&
          (d.partnerId && p.partnerId ? p.partnerId === d.partnerId : p.fields?.['客户'] === customer) &&
          p.status !== '停用'
      )
      .at(-1);
    check(
      !qualification || String(qualification.fields['有效期'] || '') >= d.date,
      `客户 ${customer} 的准入资格已于 ${qualification?.fields['有效期']} 到期，须重新评审后再销售`
    );
  }
}
export function validateMasterIdentity(s, d) {
  if (d.code === 'MD') requireMaterialClassification(s, d);
  if (d.code === 'MD' && d.masterContractVersion === 1) {
    validateMaterialIdentity(s, d);
    check(Number(d.fields['换算系数']) > 0, '换算系数须大于零');
    const snapshot = materialClassReference(s, d, {frozen: !['草稿', '已退回'].includes(d.status)}),
      c = snapshot.content;
    check(
      (d.fields['用途'] === c.usage && d.fields['目标市场'] === c.market && d.fields['质量模板'] === c.quality) ||
        d.fields['分类覆盖依据']?.trim(),
      '覆盖分类默认规则须填写分类覆盖依据'
    );
    check((c.usages || [c.usage]).includes(d.fields['用途']), '用途不在已发布分类允许范围，请维护分类政策');
    check((c.markets || [c.market]).includes(d.fields['目标市场']), '目标市场不在已发布分类允许范围，请维护分类政策');
    validateMaterialMasterConfiguration(s, d, snapshot);
    d.classSnapshot = snapshot;
    return; // WP-FIX MD-01/MD-04 (Q01/Q03/Q08): units, family, required fields
  }
  if (d.code === 'MD') {
    if (d.fields['存货分类']) {
      const rule = ruleAt(s, 'materialClass', d.fields['存货分类'], d.date, d.org);
      check(rule, '存货分类无有效版本');
      const defaults = rule.content,
        keys = {用途: 'usage', 目标市场: 'market', 质量模板: 'quality'};
      const changed = Object.entries(keys).some(([k, v]) => d.fields[k] !== defaults[v]);
      check(!changed || d.fields['分类覆盖依据']?.trim(), '覆盖分类默认规则须填写分类覆盖依据');
      d.classSnapshot = {id: rule.id, version: rule.version, content: structuredClone(rule.content)};
    }
    validateLegacyMaterialBase(s, d); // WP-FIX MD-01: the published base unit stays; no fixed kg
  }
  if (d.code === 'BP') {
    const name = d.fields['主体名称'],
      credit = d.fields['信用代码'];
    check(String(name || '').trim() && String(credit || '').trim(), '客商名称和信用代码不能为空');
    const byCredit = (s.partners || []).filter(
      p => p.org === d.org && p.creditCode === String(credit).trim().toUpperCase()
    );
    check(byCredit.length <= 1, '同一组织和信用代码存在多个稳定客商身份，须先核对迁移问题');
    check(!d.partnerId || !byCredit.length || byCredit[0].id === d.partnerId, '客商版本不能改挂到另一稳定身份');
  }
  if (d.code === 'SUP') {
    // Supplier qualification belongs to the business-partner identity with the same credit code.
    const name = d.fields['供应商'],
      credit = d.fields['信用代码'];
    const partner = s.published
      .filter(
        p =>
          p.code === 'BP' &&
          p.org === d.org &&
          (d.partnerId && p.partnerId ? p.partnerId === d.partnerId : p.fields['主体名称'] === name)
      )
      .at(-1);
    check(!credit || !partner || partner.fields['信用代码'] === credit, '供应商准入的信用代码与客商档案身份不一致');
    check(
      !credit ||
        !s.published.some(
          p =>
            p.code === 'SUP' &&
            p.org === d.org &&
            p.fields['信用代码'] === credit &&
            p.partnerId &&
            d.partnerId &&
            p.partnerId !== d.partnerId
        ),
      '该信用代码已有其他供应商主体准入'
    );
  }
}

export function captureTransport(s, d) {
  if (!['RCV', 'SHIP'].includes(d.code) || !d.fields['运输方式']) return;
  const rule = ruleAt(s, 'transport', d.fields['运输方式'], d.date, d.org);
  check(rule && rule.content.documents.includes(d.code), '运输方式无当前有效或适用版本');
  check(!rule.content.evidenceRequired || d.fields['运输依据']?.trim(), '当前运输方式要求填写运输依据');
  d.transportSnapshot = {id: rule.id, version: rule.version, content: structuredClone(rule.content)};
}

// F-CUS-N03: an admission is blocked by an incomplete or expired licence line, a deactivated customer record (BP customer
// role or an earlier admission; the prototype's blacklist carrier, P-XD-08) and an unconditional receivable that is
// open past a maintained due date. Receivables without a due date cannot be judged overdue: they are listed apart and
// do not block. Exposure figures (open receivables, credit reserved by sales orders) are shown to the credit reviewer.
// Tolerances, payment terms and further blacklist sources are enterprise policy and are not assumed.
export function customerAdmissionCheck(s, d, on) {
  const customer = d.fields['客户'],
    dated = value => /^\d{4}-\d{2}-\d{2}$/.test(String(value || ''));
  const licences = (d.lines || []).map((line, index) => {
    const missing = ['name', 'number', 'scope'].filter(key => !String(line[key] || '').trim());
    const problem = missing.length
      ? '资质名称、证照编号或适用范围缺项'
      : !dated(line.valid)
        ? '有效期无效'
        : line.valid < on
          ? '已过期'
          : '';
    return {
      line: line.id,
      row: index + 1,
      name: line.name,
      number: line.number,
      valid: line.valid,
      scope: line.scope,
      problem
    };
  });
  const deactivated = [
    inactiveMaster(s, 'BP', '主体名称', customer, d.org, '客户', d.partnerId),
    inactiveMaster(s, 'CUS', '客户', customer, d.org, undefined, d.partnerId)
  ]
    .filter(Boolean)
    .map(row => ({code: row.code, source: row.source, on: row.deactivatedOn, reason: row.deactivationReason || ''}));
  const open = (s.receivables || []).filter(
    row =>
      samePartnerReference(row, d, {leftName: row.customer, rightName: customer}) &&
      row.org === d.org &&
      row.type === '无条件应收' &&
      Number(row.open) > 0
  );
  const overdue = open
    .filter(row => dated(row.due) && row.due < on)
    .map(row => ({id: row.id, source: row.source, due: row.due, open: row.open}));
  const undated = open.filter(row => !dated(row.due)).map(row => ({id: row.id, source: row.source, open: row.open}));
  // WP-FIX SAL-18: the same exposure measure as the order guarantee (legal entity and customer; completed orders keep
  // their credit until collected; open receivables imported at opening count in full).
  const exposure = creditExposure(s, d, {exclude: null}),
    reservedCredit = exposure.orders;
  const blocking = [
    ...(licences.length ? [] : ['未登记资质明细']),
    ...licences.filter(row => row.problem).map(row => `资质第${row.row}行${row.problem}`),
    ...deactivated.map(
      row => `${row.code === 'BP' ? '客商档案客户角色' : '既有客户准入'} ${row.source} 已于 ${row.on} 停用`
    ),
    ...overdue.map(row => `逾期应收 ${row.id}（到期 ${row.due}，未清 ${(row.open / 100).toFixed(2)}）`)
  ];
  return {
    asOf: on,
    customer,
    licences,
    deactivated,
    overdue,
    undated,
    openReceivable: open.reduce((total, row) => total + Number(row.open), 0),
    reservedCredit,
    openingExposure: exposure.opening,
    creditExposure: exposure.total,
    blocking
  };
}
export function requireCustomerAdmission(s, d, on) {
  const result = customerAdmissionCheck(s, d, on);
  check(!result.blocking.length, '客户准入存在阻断项：' + result.blocking.join('；'));
  return result;
}
