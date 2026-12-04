import {resolveConfiguration} from './configuration-rules.mjs';
// GAP-20: requirements come only from the applicable published account configuration.
const copy = value => structuredClone(value);
const fail = (ok, message) => {
  if (!ok) throw new Error(message);
};
const json = value => JSON.stringify(value);
export function applicableVoucherConfigurations(s, type, on, org) {
  const keys = [...new Set((s.configuration || []).filter(r => r.type === type && r.org === org).map(r => r.key))];
  return keys.flatMap(key => {
    const result = resolveConfiguration(s, {type, key, org, date: on});
    return result.ok ? [result.rule] : [];
  });
}
export function auxiliaryRequirements(value) {
  const names = Array.isArray(value)
    ? value
    : String(value || '')
        .split(/[、,，;；+]/)
        .map(v => v.trim())
        .filter(Boolean);
  fail(
    names.every(v => ['客户', '供应商', '客商', '部门', '项目', '无', '可选'].includes(v)),
    '科目辅助核算包含未支持维度，请维护明确的客户、供应商、客商、部门或项目要求'
  );
  fail(
    !(names.some(v => ['无', '可选'].includes(v)) && names.some(v => !['无', '可选'].includes(v))),
    '科目辅助核算的可选/无不能与必填维度混用'
  );
  const party = names.filter(v => ['客户', '供应商', '客商'].includes(v));
  fail(party.length <= 1, '一个客商辅助字段不能同时声明多个角色要求');
  return [...new Set(names.filter(v => !['无', '可选'].includes(v)))];
}
export function voucherAccount(s, line, on, org) {
  const code = String(line.account || '').split(' ')[0],
    result = resolveConfiguration(s, {type: 'account', key: code, org, date: on});
  fail(
    result.ok,
    `凭证科目 ${line.account || '未指定'} 在 ${on} 无有效版本或版本冲突：${result.message || ''}；请修复科目或映射后重试`
  );
  return result.rule;
}
export const accountReference = r => ({id: r.id, key: r.key, org: r.org, version: r.version, content: copy(r.content)});
export function auxiliaryCandidates(s, dimension, on, org) {
  if (['客户', '供应商', '客商'].includes(dimension)) {
    const all = (s.published || []).filter(
      r =>
        r.code === 'BP' &&
        r.org === org &&
        r.fields?.['信用代码'] &&
        ['客户', '供应商'].includes(r.fields['角色标签']) &&
        (dimension === '客商' || r.fields['角色标签'] === dimension)
    );
    const groups = new Map();
    for (const r of all) {
      const id = r.partnerId
        ? `BP:${r.partnerId}:${r.fields['角色标签']}`
        : `BP:${org}:${r.fields['信用代码']}:${r.fields['角色标签']}`;
      if (!groups.has(id)) groups.set(id, []);
      groups.get(id).push(r);
    }
    return [...groups].flatMap(([id, rows]) => {
      if (rows.some(r => r.status === '停用')) return [];
      const ordered = rows.filter(r => r.status === '有效').sort((a, b) => (b.version || 1) - (a.version || 1)),
        r = ordered[0];
      if (!r) return [];
      if (ordered.some(x => x !== r && (x.version || 1) === (r.version || 1) && json(x.fields) !== json(r.fields)))
        return [];
      return [
        {
          id,
          partnerId: r.partnerId || '',
          kind: 'BP',
          source: r.source || id,
          org,
          name: r.fields['主体名称'],
          role: r.fields['角色标签'],
          credit: r.fields['信用代码'],
          version: r.version || 1,
          roleVersion: r.partnerRoleVersion || 1
        }
      ];
    });
  }
  if (dimension === '部门')
    return applicableVoucherConfigurations(s, 'department', on, org).map(r => ({
      id: `department:${r.key}`,
      kind: 'department',
      source: r.id,
      org,
      name: r.content.name || r.name,
      version: r.version,
      content: copy(r.content)
    }));
  if (dimension === '项目')
    return [
      ...(s.capitalProjects || [])
        .filter(r => r.org === org && ['已批准', '在建'].includes(r.status))
        .map(r => ({id: `CIP:${r.id}`, kind: 'CIP', source: r.id, org, name: r.name, version: r.version || 1})),
      ...Object.values(s.docs || {})
        .filter(r => r.code === 'RD' && r.org === org && ['已批准', '已完成'].includes(r.status))
        .map(r => ({id: `RD:${r.id}`, kind: 'RD', source: r.id, org, name: r.fields['项目'], version: r.version || 1}))
    ];
  return [];
}
export const auxiliaryField = dimension =>
  dimension === '部门' ? 'department' : dimension === '项目' ? 'project' : 'aux';
export function resolveVoucherLine(s, line, on, org, {refresh = false} = {}) {
  const account = voucherAccount(s, line, on, org),
    requirements = auxiliaryRequirements(account.content.auxiliary),
    reference = {version: 1, account: accountReference(account), objects: {}};
  const prior = line.auxiliaryReference;
  if (prior && !refresh)
    fail(
      json(prior.account) === json(reference.account),
      '科目版本已变化，请退回重新选择并送审；自动凭证须作废后重新生成'
    );
  for (const dimension of requirements) {
    const field = auxiliaryField(dimension),
      name = String(line[field] || '').trim(),
      frozen = prior?.objects?.[field],
      choices = auxiliaryCandidates(s, dimension, on, org);
    fail(name, `${dimension}为必填辅助核算，请选择真实有效对象`);
    const selected = frozen
      ? choices.filter(r => r.id === frozen.id)
      : choices.filter(
          r =>
            (line.auxiliaryId
              ? r.partnerId === line.auxiliaryId || r.id === line.auxiliaryId
              : r.name === name || r.id === name) &&
            (!line.auxiliaryRole || r.role === line.auxiliaryRole)
        );
    fail(selected.length === 1, `${dimension} ${name} 无唯一同组织有效对象，请按来源类型和身份重新选择`);
    const object = selected[0];
    fail(name === object.name, `${dimension}显示名称与真实身份不一致，请重新选择`);
    if (frozen && !refresh)
      fail(json(frozen) === json(object), `${dimension}对象版本已变化，请退回重新选择并送审；自动凭证须作废后重新生成`);
    reference.objects[field] = copy(object);
  }
  if (prior && !refresh)
    fail(json(prior) === json(reference), '凭证辅助引用缺失、篡改或不符合科目要求，请重新选择并送审');
  return reference;
}
export function resolveVoucherLines(s, lines, on, org, options) {
  return lines.map((line, index) => {
    try {
      return resolveVoucherLine(s, line, on, org, options);
    } catch (error) {
      throw new Error(`第${index + 1}行：${error.message}`);
    }
  });
}
const basis = v => ({
  date: v.date || v.period + '-01',
  period: v.period || v.fields?.['期间'],
  org: v.org,
  lines: v.lines.map(l => ({
    account: l.account,
    aux: l.aux || '',
    auxiliaryId: l.auxiliaryId || '',
    auxiliaryRole: l.auxiliaryRole || '',
    department: l.department || '',
    project: l.project || '',
    debit: l.debit,
    credit: l.credit,
    reference: l.auxiliaryReference
  }))
});
export function captureVoucherAuxiliary(s, v, {refresh = false} = {}) {
  const references = resolveVoucherLines(s, v.lines, v.date || v.period + '-01', v.org, {refresh});
  v.lines = v.lines.map((l, i) => ({...l, auxiliaryReference: references[i]}));
  v.auxiliaryContractVersion = 1;
  v.auxiliarySnapshot = copy(basis(v));
  return v;
}
export function requireVoucherAuxiliary(s, v) {
  if (v.code === 'VOUCH' && v.auxiliaryContractVersion === 1)
    fail(v.snapshot?.auxiliaryContractVersion === 1 && v.snapshot?.auxiliarySnapshot, '凭证送审辅助引用审批快照缺失');
  if (v.snapshot?.auxiliaryContractVersion === 1)
    fail(
      v.auxiliaryContractVersion === 1 && json(v.auxiliarySnapshot) === json(v.snapshot.auxiliarySnapshot),
      '凭证送审辅助引用快照缺失或篡改'
    );
  if (v.auxiliaryContractVersion === 1 || v.auxiliarySnapshot || v.lines.some(l => l.auxiliaryReference)) {
    fail(
      v.auxiliaryContractVersion === 1 && v.auxiliarySnapshot && json(v.auxiliarySnapshot) === json(basis(v)),
      '凭证送审辅助引用或金额已变化，不得审核或记账'
    );
    fail(
      v.lines.every(l => l.auxiliaryReference?.version === 1),
      '凭证送审辅助引用缺失'
    );
    resolveVoucherLines(s, v.lines, v.date || v.period + '-01', v.org);
    return;
  }
  // Historic pending vouchers acquire a verified reference at their first review; posted history is never rewritten.
  captureVoucherAuxiliary(s, v);
}
