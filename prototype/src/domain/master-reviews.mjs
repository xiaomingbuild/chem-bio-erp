import {requireThat as check, validDate} from './core.mjs';

// F-BP-N04 / F-PRC-N04 / F-SUP-N04: an independent review recorded on the submitted version of a master document,
// following the G-SRC-06 technical review (domain/sourcing.mjs reviewSourcing): the reviewer registers one conclusion
// and its basis per review row of the submitted snapshot; a new submission invalidates the earlier review; approval and
// publication require a current review whose rows all pass. Which licences, inspection methods or key materials an
// enterprise requires stays policy: nothing is preset and every conclusion is chosen by the reviewer.
const text = value => String(value ?? '').trim();
const sameJSON = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const definitions = {
  BP: {
    type: 'reviewPartnerQualification',
    title: '经营与运输资格审查',
    action: '保存资格审查',
    subject: '资格项',
    pass: '适用',
    note: '逐项核对送审版本的证照编号、有效期与经营或运输适用范围；不推定企业已获许可。任一项不适用须驳回补正，重新送审后须重新审查。',
    columns: [
      {key: 'decision', label: '审查结论', options: ['适用', '不适用']},
      {key: 'evidence', label: '核对的许可范围及依据', required: true}
    ],
    rows: v => [
      {
        id: 'business',
        label: '经营资格',
        reference: `信用代码 ${text(v.fields['信用代码']) || '—'}；证照有效期 ${text(v.fields['证照有效期']) || '—'}；适用品种 ${text(v.fields['适用品种']) || '—'}`,
        valid: v.fields['证照有效期']
      },
      ...(v.partnerTradeScope?.contractVersion === 1
        ? (v.partnerTradeScope.rows || []).map(row => ({
            id: 'trade:' + text(row.id),
            label: `交易范围 ${text(row.id) || '—'}`,
            reference: `物料 ${text(row.material?.id) || '—'} V${text(row.material?.version) || '—'}；用途 ${text(row.use) || '—'}；市场 ${text(row.market) || '不限'}；${text(row.effective) || '—'} 至 ${text(row.until) || '—'}；依据 ${text(row.evidence) || '—'}；附件 ${text(row.attachment?.id) || '—'}`,
            valid: row.until
          }))
        : []),
      ...(v.fields['角色标签'] === '承运商'
        ? [
            {
              id: 'transport',
              label: '运输资格',
              reference: `运输资格编号 ${text(v.fields['运输资格编号']) || '—'}；有效期 ${text(v.fields['运输资格有效日期']) || '—'}`,
              valid: v.fields['运输资格有效日期']
            }
          ]
        : [])
    ]
  },
  PRC: {
    type: 'reviewPriceQuality',
    title: '质量指标确认',
    action: '保存质量确认',
    subject: '物料指标',
    pass: '适用',
    note: '按物料和指标逐项登记对应的检验项目、方法及质量标准版本。质量确认与商务扣补价分别留存；确认后指标和区间随送审版本冻结，批准后不可改写。',
    columns: [
      {key: 'inspection', label: '检验项目', required: true},
      {key: 'method', label: '检验方法', required: true},
      {key: 'standard', label: '质量标准版本', required: true},
      {key: 'decision', label: '确认结论', options: ['适用', '不适用']},
      {key: 'evidence', label: '确认依据', required: true}
    ],
    rows: v => {
      const rows = new Map();
      for (const line of v.lines || []) {
        const indicator = text(line.index);
        if (!indicator) continue;
        const id = text(line.item) + '｜' + indicator,
          row = rows.get(id) || {id, label: text(line.item) + ' · ' + indicator, tiers: []};
        if (text(line.low) || text(line.high))
          row.tiers.push(
            `${text(line.low)}～${text(line.high)}${line.boundary ? '（' + line.boundary + '）' : ''} 扣补 ${text(line.adjust) || 0}`
          );
        rows.set(id, row);
      }
      return [...rows.values()].map(row => ({
        id: row.id,
        label: row.label,
        reference: row.tiers.length ? row.tiers.join('；') : '未设扣补区间'
      }));
    }
  },
  SUP: {
    type: 'reviewSupplierSample',
    title: '样品与试验确认',
    action: '保存技术确认',
    subject: '适用物料',
    pass: '通过',
    note: '逐个适用物料确认样品报告与试验结论。是否关键原料由确认人选择，选「是」时须填写小试依据。任一物料不通过须驳回，删去该物料或补正后重新送审，不做部分准入。',
    columns: [
      {key: 'keyMaterial', label: '关键原料', options: ['是', '否']},
      {key: 'trialReport', label: '小试依据', requiredWhen: row => row.keyMaterial === '是'},
      {key: 'decision', label: '技术结论', options: ['通过', '不通过']},
      {key: 'evidence', label: '样品与试验依据', required: true}
    ],
    rows: v =>
      (v.lines || []).map((line, index) => ({
        id: line.id,
        label: text(line.scope) || '第' + (index + 1) + '行',
        reference: `${text(line.name)} ${text(line.number)}；有效期 ${text(line.valid)}；样品报告 ${text(v.fields['样品报告']) || '—'}`
      }))
  }
};
export const masterReviewTypes = Object.values(definitions).map(definition => definition.type);
export function masterReviewDefinition(d) {
  return definitions[d?.code] || null;
}
export function masterReviewRows(d) {
  const definition = masterReviewDefinition(d);
  return definition ? definition.rows(d.snapshot || d) : [];
}
const currentSnapshot = d =>
  d.snapshot &&
  d.snapshot.date === d.date &&
  sameJSON(d.snapshot.fields, d.fields) &&
  sameJSON(d.snapshot.lines, d.lines) &&
  sameJSON(d.snapshot.attachments || [], d.attachments || []);
export function masterReviewCurrent(d) {
  return !!d.masterReview && sameJSON(d.masterReview.snapshot, d.snapshot);
}

// Returns false when the same reviewer saves the same conclusions on the same snapshot again (repeated click).
export function reviewMasterData(d, type, values, user, on) {
  const definition = masterReviewDefinition(d);
  check(definition && definition.type === type, '该单据没有此项复核');
  check(d.status === '待审核', definition.title + '须针对待审核单据办理');
  check(user.role === '审核员' && user.id !== d.maker, definition.title + '须由独立审核岗位办理，经办人不能自审');
  check(currentSnapshot(d), '单据内容已偏离送审版本，请退回补正后重新送审');
  const rows = definition.rows(d.snapshot);
  check(
    rows.length,
    d.code === 'PRC' ? '本价格版本未设质量指标，无需质量确认' : '送审版本没有可审查的' + definition.subject
  );
  const input = values?.lines;
  check(
    Array.isArray(input) && input.length === rows.length && new Set(input.map(row => row?.line)).size === input.length,
    '请逐项登记' + definition.subject + '的' + definition.title + '结论'
  );
  const lines = rows.map(row => {
    const entry = input.find(item => item.line === row.id);
    check(entry, '请逐项登记' + definition.subject + '的' + definition.title + '结论');
    const result = {line: row.id};
    for (const column of definition.columns) {
      const value = text(entry[column.key]);
      if (column.options) check(column.options.includes(value), `${row.label}：请选择${column.label}`);
      else if (column.required || column.requiredWhen?.(entry)) check(value, `${row.label}：请填写${column.label}`);
      result[column.key] = value;
    }
    return result;
  });
  if (d.masterReview?.reviewer === user.id && masterReviewCurrent(d) && sameJSON(d.masterReview.lines, lines))
    return false;
  if (d.masterReview) (d.masterReviewHistory ||= []).push(structuredClone(d.masterReview));
  d.masterReview = {
    type,
    title: definition.title,
    reviewer: user.id,
    reviewerName: user.name,
    version: d.snapshot.version,
    on: validDate(on),
    snapshot: structuredClone(d.snapshot),
    lines
  };
  return true;
}

// Approval (F-BP-N05 / F-PRC-N05 / F-SUP-N05) and publication recheck the review against the current version.
export function requireMasterReview(d, on) {
  const definition = masterReviewDefinition(d);
  if (!definition) return null;
  const rows = definition.rows(d.snapshot || d);
  if (!rows.length) return null;
  const review = d.masterReview;
  check(
    review && review.reviewer !== d.maker && masterReviewCurrent(d),
    '缺少当前送审版本的独立' + definition.title + '，请先由审核岗位登记'
  );
  const failed = rows.filter(row => review.lines.find(item => item.line === row.id)?.decision !== definition.pass);
  check(
    !failed.length,
    definition.title +
      '存在未' +
      definition.pass +
      '项（' +
      failed.map(row => row.label).join('、') +
      '），请驳回补正后重新送审'
  );
  if (on)
    for (const row of rows.filter(row => row.valid))
      check(validDate(row.valid) >= on, `${row.label}有效期 ${row.valid} 已早于业务日期 ${on}，不能批准或启用`);
  return review;
}
export function masterReviewBlock(d, on) {
  try {
    requireMasterReview(d, on);
    return '';
  } catch (error) {
    return error.message;
  }
}

// F-BP-N02 / F-BP-N04 input: licence evidence and, for a carrier, its transport qualification are part of the
// submitted version; a supplier or customer record is not asked for transport data.
export function validatePartnerSubmission(d) {
  if (d.code !== 'BP') return;
  check((d.attachments || []).length > 0, '客商准入须上传至少一份证照附件');
  if (d.fields['角色标签'] !== '承运商') return;
  check(text(d.fields['运输资格编号']), '承运商须填写运输资格编号');
  check(text(d.fields['运输资格有效日期']), '承运商须填写运输资格有效期');
  check(validDate(text(d.fields['运输资格有效日期'])) >= d.date, '承运商运输资格有效期已早于业务日期');
}
