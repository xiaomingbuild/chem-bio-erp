import {copy, requireThat as check, validDate, validDateTime} from './core.mjs';
import {ruleAt} from './configuration-rules.mjs';
import {preUnloadArrival} from './pre-unload.mjs';
import {sameCustomerRestriction} from './partner-identity.mjs';

export function inspectionDefinition(s, d) {
  const b = s.batches.find(b => b.id === d.fields.批次) || (s.arrivals || []).find(row => row.id === d.fields.批次);
  check(b, '请选择实际检验批次');
  check(b.org === d.org, '检验批次与单据组织不一致');
  if ((s.arrivals || []).some(row => row.id === b.id)) preUnloadArrival(s, d);
  if (d.source) {
    const matched = d.sourceBatch
      ? d.fields.批次 === d.sourceBatch && (d.sourceItem || b.item) === b.item
      : (s.moves || []).some(move => move.document === d.source && move.batch === b.id && move.qty > 0);
    check(matched, '来源检验单只能检验来源业务生成的原批次，不能改为其他批次');
  }
  const key = b.item + ':' + d.fields.标准版本 + ':' + d.fields.方法版本;
  const rule = ruleAt(s, 'inspection', key, d.date, d.org);
  check(rule, '该物料、标准版本与方法版本没有有效检验规则；请先发布受控标准');
  return applicableInspectionLayers({id: rule.id, version: rule.version, ...copy(rule.content)}, b);
}
// WP-FIX QA-09 (§8.1): an inspection standard is the enterprise base layer of its product; a market layer (目标市场) and a
// customer layer (客户附加要求) add their own tests when the batch belongs to that market or is restricted to that
// customer. A test named in more than one applicable layer is a conflict for review, never resolved by taking a limit.
export const qualitativeResults = ['未检出', '检出', '阴性', '阳性', '符合', '不符合'];
export const isQualitative = test => test?.resultType === '定性';
// WP-FIX QA-09 R1: a qualitative line is entered by choosing from the controlled result list and has no limits, so the
// line editor offers that list and the generic numeric line check leaves its result and limits to validateInspection.
// Returns the input for field `key` of an inspection line, or null for the ordinary numeric input.
export function inspectionResultInput(line, key) {
  if (!isQualitative(line)) return null;
  if (key === 'result') return {type: 'qualitative', options: qualitativeResults};
  return ['low', 'high'].includes(key) ? {type: 'none'} : null;
}
// WP-FIX QA-09 R1: a finished batch takes the target market (目标市场) of the sales orders its work order was planned for
// when they name one market; mixed or missing markets leave the batch without a market, so no market layer applies.
export function productionBatchMarket(s, plan) {
  const markets = [
    ...new Set(
      (plan?.demandAllocations || [])
        .filter(row => row.kind === '销售订单')
        .map(row => String(s.docs[row.order]?.fields?.['目标市场'] || '').trim())
    )
  ];
  return markets.length === 1 ? markets[0] : '';
}
export function applicableInspectionLayers(definition, b) {
  const layers = (definition.layers || []).filter(layer =>
    layer.level === '市场'
      ? b.market && layer.target === b.market
      : layer.level === '客户'
        ? b.customer && layer.target === b.customer
        : false
  );
  if (!layers.length) return definition;
  const tests = [...definition.tests],
    applied = [];
  for (const layer of layers) {
    for (const test of layer.tests || []) {
      check(
        !tests.some(row => row.item === test.item),
        `检验项目「${test.item}」在基础标准与${layer.level}层「${layer.target}」重复定义，须经质量评审确定适用要求后再检验`
      );
      tests.push({...copy(test), layer: layer.level + ':' + layer.target});
    }
    applied.push({level: layer.level, target: layer.target});
  }
  return {...definition, tests, appliedLayers: applied};
}
export function inspectionLinePassed(line) {
  if (isQualitative(line)) return String(line.result ?? '').trim() !== '' && line.result === line.expected;
  return Number(line.result) >= Number(line.low) && Number(line.result) <= Number(line.high);
}
const inspectionResultFieldNames = [
  '检验类型',
  '批次',
  '样品编号',
  '标准版本',
  '方法版本',
  '检验结果来源',
  'LIMS检验单号',
  '取样人',
  '取样时间',
  '检验人',
  '检验完成时间',
  '报告附件',
  '报告版本',
  '定级结果',
  '留样编号',
  '原始证据',
  '批次有效期'
];
function inspectionResultFacts(d) {
  return {
    date: d.date,
    fields: Object.fromEntries(inspectionResultFieldNames.map(key => [key, d.fields?.[key] ?? ''])),
    lines: (d.lines || []).map(line => ({
      id: line.id,
      item: line.item || '',
      method: line.method || '',
      low: line.low,
      high: line.high,
      unit: line.unit || '',
      result: line.result,
      ...(isQualitative(line) ? {resultType: '定性', expected: line.expected} : {})
    }))
  };
}
export function requireInspectionResultSnapshot(d) {
  const approved = d.snapshot && {
    date: d.snapshot.date,
    fields: Object.fromEntries(inspectionResultFieldNames.map(key => [key, d.snapshot.fields?.[key] ?? ''])),
    lines: (d.snapshot.lines || []).map(line => ({
      id: line.id,
      item: line.item || '',
      method: line.method || '',
      low: line.low,
      high: line.high,
      unit: line.unit || '',
      result: line.result,
      ...(isQualitative(line) ? {resultType: '定性', expected: line.expected} : {})
    }))
  };
  check(
    approved && JSON.stringify(approved) === JSON.stringify(inspectionResultFacts(d)),
    '检验来源、取样记录、结果或报告已偏离送审版本，须退回重审'
  );
}
function validateInspectionResultSource(s, d) {
  const f = d.fields || {};
  check(
    f['检验结果来源'] === 'LIMS结果引用（原型记录）',
    '检验结果须引用 LIMS；本原型不允许把手工模拟结果标记为真实 LIMS 回写'
  );
  for (const key of ['样品编号', 'LIMS检验单号', '取样人', '检验人', '报告附件', '原始证据'])
    check(String(f[key] || '').trim(), `请填写${key}`);
  check(Number.isInteger(Number(f['报告版本'])) && Number(f['报告版本']) > 0, '报告版本须为正整数');
  const sampledAt = validDateTime(f['取样时间']),
    completedAt = validDateTime(f['检验完成时间']);
  check(sampledAt.slice(0, 10) >= d.date, '取样时间不能早于检验单业务日期');
  check(completedAt >= sampledAt, '检验完成时间不能早于取样时间');
  check(
    !Object.values(s.docs || {}).some(
      row =>
        row.id !== d.id &&
        row.code === 'QC' &&
        row.org === d.org &&
        !['已取消', '已作废'].includes(row.status) &&
        row.fields?.['LIMS检验单号'] === f['LIMS检验单号']
    ),
    '该 LIMS 检验单号已被其他有效检验单引用'
  );
  if (f['检验类型'] === '成品') check(String(f['定级结果'] || '').trim(), '成品检验须填写 LIMS 定级结果');
}
export function validateInspection(s, d, {snapshot = false, executing = false} = {}) {
  inspectionDefinition(s, d);
  const rule = snapshot ? inspectionDefinition(s, d) : d.inspectionSnapshot || inspectionDefinition(s, d);
  const b = s.batches.find(b => b.id === d.fields.批次) || (s.arrivals || []).find(row => row.id === d.fields.批次);
  check(
    rule.item === b?.item && rule.standard === d.fields.标准版本 && rule.methodVersion === d.fields.方法版本,
    '检验资料与批准标准快照不一致'
  );
  // F-SEED-N06: every seed stage is tested against the standard of its own stage, not a shake-flask standard reused.
  if (b?.seed) check(rule.stage === b.seed.stage, `检验标准不是种子阶段「${b.seed.stage}」的受控标准`);
  if (executing) validateInspectionResultSource(s, d);
  check(d.lines.length === rule.tests.length, '检验项目数量与受控标准不一致');
  const seen = new Set();
  for (const line of d.lines) {
    const expected = rule.tests.find(t => t.item === line.item);
    check(expected && !seen.has(line.item), '存在缺失、重复或未批准的检验项目');
    seen.add(line.item);
    if (isQualitative(expected)) {
      // WP-FIX QA-09: qualitative tests record a controlled result text against the expected result
      check(
        isQualitative(line) &&
          line.method === expected.method &&
          (line.unit || '') === (expected.unit || '') &&
          line.expected === expected.expected,
        '定性检验项目的方法与判定要求必须引用受控标准；不得在单据内改写'
      );
      if (executing)
        check(
          qualitativeResults.includes(line.result),
          '请填写有效定性检验结果（' + qualitativeResults.join('、') + '）'
        );
      else
        check(
          line.result == null || line.result === '' || qualitativeResults.includes(line.result),
          '定性检验结果只能为：' + qualitativeResults.join('、')
        );
      continue;
    }
    check(!isQualitative(line), '定量检验项目不能按定性结果登记');
    check(
      line.method === expected.method &&
        line.unit === expected.unit &&
        Number(line.low) === Number(expected.low) &&
        Number(line.high) === Number(expected.high),
      '检验方法、单位或上下限必须引用受控标准；不得在单据内改写'
    );
    if (executing)
      check(
        line.result !== '' && line.result != null && Number.isFinite(Number(line.result)),
        '请填写有效原始检验结果'
      );
  }
  if (d.fields.批次有效期) validDate(d.fields.批次有效期);
  if (snapshot) d.inspectionSnapshot = copy(rule);
  return rule;
}
export function releaseInspection(s, d, b) {
  check(d?.code === 'REL', '质量放行校验仅适用于批次放行单');
  check(b && b.id === d.fields['批次'], '放行单与批次不一致');
  check(b.org === d.org, '放行批次与单据组织不一致');
  const inspectionId = String(d.fields['检验版本'] || '').trim();
  const inspection = s.docs[inspectionId];
  check(inspection?.code === 'QC' && inspection.status === '已完成', '放行单必须引用已完成的检验单');
  check(d.source === inspection.id, '放行单来源必须是其引用的检验单');
  // WP-FIX F7a R1 (PUR-16): a partial unload leaves the permit 部分消费; the unloaded batch is released by the same inspection.
  const preArrival = inspection.preUnloadArrival
    ? (s.arrivals || []).find(row => row.id === inspection.preUnloadArrival)
    : null;
  check(
    (inspection.fields['批次'] === b.id ||
      (preArrival?.id === inspection.fields['批次'] &&
        preArrival.stockBatch === b.id &&
        b.arrival === preArrival.id &&
        ['已消费', '部分消费'].includes(preArrival.permit?.status))) &&
      inspection.org === d.org,
    '检验单、放行单与批次必须属于同一组织和批次'
  );
  check(inspection.quality === '合格待放行', '只有合格待放行的检验单可以生成放行');
  check(inspection.date <= d.date, '放行日期不能早于检验日期');
  return inspection;
}
function releaseFacts(d) {
  const keys = ['批次', '检验版本', '用途', '限定客户', '放行数量', '批记录', '偏差结案'];
  return {
    date: d.date,
    fields: Object.fromEntries(keys.map(key => [key, d.fields?.[key] ?? ''])),
    lines: (d.lines || []).map(line => ({
      id: line.id,
      name: line.name || '',
      evidence: line.evidence || '',
      pass: line.pass === true
    }))
  };
}
export function requireReleaseSnapshot(d) {
  const approved = d.snapshot && {
    date: d.snapshot.date,
    fields: Object.fromEntries(Object.keys(releaseFacts(d).fields).map(key => [key, d.snapshot.fields?.[key] ?? ''])),
    lines: (d.snapshot.lines || []).map(line => ({
      id: line.id,
      name: line.name || '',
      evidence: line.evidence || '',
      pass: line.pass === true
    }))
  };
  check(
    approved && JSON.stringify(approved) === JSON.stringify(releaseFacts(d)),
    '放行范围、前置证据或检查结果已偏离送审版本，须退回重审'
  );
}
export function validateRelease(s, d, b) {
  const inspection = releaseInspection(s, d, b);
  if (b.productionDeviation) {
    const disposition = s.docs[b.productionDeviation.mrb];
    check(
      disposition?.code === 'MRB' &&
        disposition.productionDeviation === b.productionDeviation.execution &&
        disposition.status === '已完成',
      '生产偏差质量处置尚未独立关闭，不能放行该产出批次'
    );
  }
  check(
    d.lines.length > 0 &&
      d.lines.every(line => line.pass === true && String(line.name || '').trim() && String(line.evidence || '').trim()),
    '放行检查须逐项通过并填写检查依据'
  );
  check(
    String(d.fields['批记录'] || '').trim() && String(d.fields['偏差结案'] || '').trim(),
    '请填写本批复核记录和偏差结案依据'
  );
  const policy = ruleAt(s, 'quality', b.item, d.date, d.org) || ruleAt(s, 'quality', 'default', d.date, d.org);
  check(!policy?.content.expiryRequired || b.expires, '当前质量规则要求批次有效期，请先补充检验资料');
  check(!b.expires || b.expires >= d.date, '批次已过有效期，不能放行');
  const qty = Number(d.fields['放行数量']),
    purpose = String(d.fields['用途'] || '').trim(),
    customer = String(d.fields['限定客户'] || '').trim();
  check(Number.isFinite(qty) && qty > 0, '放行数量须为有效正数');
  check(qty <= Number(b.qty), '放行数量不能超过批次在库数量'); // WP-FIX QA-15: a release may cover part of the batch (range release)
  check(purpose, '请明确本批放行用途');
  check(
    !b.customer || sameCustomerRestriction(b, d, {leftName: b.customer, rightName: customer}),
    '放行限定客户不得放宽或改写来源批次限制'
  );
  check(!b.purpose || b.purpose === purpose, '放行用途不得改写来源批次限制');
  return {
    batch: b.id,
    qty,
    purpose,
    customer,
    customerRestriction: d.customerRestriction || null,
    inspection: inspection.id,
    policy: policy ? {id: policy.id, version: policy.version} : null
  };
}

export function purchaseDispositionSource(s, d) {
  if (d?.code !== 'MRB' || d.materialReturn) return null;
  const b = s.batches.find(row => row.id === d.fields['批次']),
    qc = s.docs[d.purchaseInspectionSource || d.source || d.fields['检验版本']];
  const receipt = s.docs[qc?.source];
  // Generic deviations may arise outside a laboratory inspection. This guard
  // binds only purchase-inspection-derived tasks, not all inventory MRBs.
  if (!d.purchaseInspectionSource && !(qc?.code === 'QC' && receipt?.code === 'RCV')) return null;
  check(receipt?.code === 'RCV', '采购处置原实收单缺失');
  check(
    qc?.code === 'QC' && qc.status === '已完成' && qc.quality === '不合格',
    '采购质量处置须引用已完成的不合格检验单'
  );
  check(
    d.source === qc.id && d.fields['检验版本'] === qc.id && qc.source === receipt.id && qc.fields['批次'] === b?.id,
    '采购处置、原检验和实收批次来源不一致'
  );
  check(d.org === qc.org && d.org === b.org && d.org === receipt.org, '采购处置来源组织不一致');
  check(qc.date <= d.date, '处置日期不能早于原检验日期');
  return {receipt, inspection: qc, batch: b};
}
export function validatePurchaseDisposition(s, d, {approved = false} = {}) {
  const source = purchaseDispositionSource(s, d);
  if (!source) return null;
  check(source.batch.quality === '不合格', '原采购批次已不处于不合格待处置状态');
  check(['让步', '退货', '报废', '返工'].includes(d.fields['处置方式']), '请选择实际质量处置方式');
  check(
    String(d.fields['原因'] || '').trim() && String(d.fields['风险依据'] || '').trim(),
    '采购质量处置须填写原因及本批风险依据'
  );
  if (d.fields['处置方式'] === '让步') {
    check(d.fields['让步安全结论'] === '不涉及禁售安全问题', '未完成安全评估或涉及禁售安全问题，不能让步');
    requireConcessionScope(d, '采购让步须明确限定客户', s);
  }
  if (approved) {
    const fields = [
      '批次',
      '检验版本',
      '处置数量',
      '处置方式',
      '让步范围',
      '限定对象',
      '限定客户',
      '原因',
      '风险依据',
      '让步安全结论'
    ];
    check(
      d.snapshot?.date === d.date && fields.every(key => d.fields[key] === d.snapshot.fields[key]),
      '采购质量处置及风险依据已偏离送审版本，须退回重审'
    );
  }
  return source;
}

// WP-FIX QA-01 / UI-05 (§8.3 QL02, MRB N03): every concession — purchase, production deviation, manual containment or a
// disposition derived from a failed finished-goods or rework inspection — names a safety conclusion that rules out a banned
// or safety problem, the customer it is restricted to and the risk basis. Checked at submission, approval and execution,
// so an incomplete concession never reaches the approvers or the executor.
export const concessionSafeConclusion = '不涉及禁售安全问题';
// WP-FIX PUR-12 (v1.1 G-采购-06 限定用途或客户): a concession is limited to a customer (限定客户, the default and the
// earlier rule), or to a use, a product or one work order (让步范围 + 限定对象). A raw material conceded for a use,
// product or work order can be issued to production that matches; a customer-limited one only ships to that customer.
export const concessionScopes = ['客户', '用途', '产品', '工单'];
export function concessionScope(d) {
  const kind = String(d?.fields?.['让步范围'] || '').trim() || '客户';
  return {kind, target: String(kind === '客户' ? d?.fields?.['限定客户'] || '' : d?.fields?.['限定对象'] || '').trim()};
}
export function requireConcessionScope(d, customerMessage = '让步须明确限定客户', s = null) {
  const scope = concessionScope(d);
  check(concessionScopes.includes(scope.kind), '让步范围须为客户、用途、产品或工单');
  if (scope.kind === '客户') {
    check(scope.target, customerMessage);
    return scope;
  }
  check(scope.target, '让步须指定限定对象（让步范围为' + scope.kind + '）');
  check(!String(d.fields['限定客户'] || '').trim(), '让步范围为' + scope.kind + '时不得同时限定客户');
  if (scope.kind === '工单' && s) check(s.docs[scope.target]?.code === 'PLAN', '让步限定的工单不存在：' + scope.target);
  return scope;
}
export function requireConcessionConditions(d) {
  if (d?.code !== 'MRB' || d.fields?.['处置方式'] !== '让步') return;
  check(
    d.fields['让步安全结论'] === concessionSafeConclusion,
    '未完成安全评估或涉及禁售安全问题，不能让步；请先登记安全结论'
  );
  requireConcessionScope(d);
  check(String(d.fields['风险依据'] || '').trim(), '让步须保留风险评估依据');
}
