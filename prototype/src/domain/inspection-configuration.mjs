import {requireThat as check} from './core.mjs';
import {configurationFingerprint} from './configuration-rules.mjs';

const text = value => typeof value === 'string' && value.trim().length > 0;
const closed = new Set(['已完成', '已取消', '已作废', '已关闭', '已结账', '已驳回']);
const linkedCodes = new Set(['QC', 'REL', 'MRB', 'SAMPLE', 'TRACE']);
export function validateInspectionConfiguration(_state, rule) {
  const c = rule.content || {};
  check(rule.type === 'inspection' && rule.contractVersion === 1, '检验标准须采用严格配置审核发布契约');
  check(
    Object.keys(rule.scope || {}).length === 0,
    '检验标准当前仅支持明确组织、物料、标准和方法，不能设置未接入的附加范围'
  );
  check(
    text(c.item) &&
      text(c.standard) &&
      text(c.methodVersion) &&
      rule.key === `${c.item}:${c.standard}:${c.methodVersion}`,
    '检验标准编码须与物料、标准及方法版本一致'
  );
  check(c.stage === undefined || text(c.stage), '已设置的种子阶段不能为空');
  check(Array.isArray(c.tests) && c.tests.length > 0, '请逐项维护受控检验项目');
  validateInspectionTests(c.tests, new Set());
  // WP-FIX QA-09: optional market and customer layers, each adding its own tests.
  check(c.layers === undefined || Array.isArray(c.layers), '检验标准层级须为列表');
  for (const layer of c.layers || []) {
    check(
      ['市场', '客户'].includes(layer.level) && text(layer.target),
      '检验标准附加层须为市场层或客户附加层，并明确适用对象'
    );
    check(Array.isArray(layer.tests) && layer.tests.length > 0, '检验标准附加层须有检验项目');
    validateInspectionTests(layer.tests, new Set());
  }
  return true;
}
const qualitativeResultTexts = ['未检出', '检出', '阴性', '阳性', '符合', '不符合'];
function validateInspectionTests(tests, names) {
  for (const row of tests) {
    check(
      text(row.item) && row.item === row.item.trim() && !names.has(row.item),
      '检验项目名称须明确、无首尾空格且不能重复'
    );
    names.add(row.item);
    if (row.resultType === '定性') {
      // WP-FIX QA-09: qualitative result with a controlled expected value
      check(
        text(row.method) && qualitativeResultTexts.includes(row.expected),
        '定性检验项目须有方法和受控判定要求（' + qualitativeResultTexts.join('、') + '）'
      );
      continue;
    }
    check(text(row.method) && text(row.unit), '检验项目须有方法与单位');
    check(
      typeof row.low === 'number' &&
        typeof row.high === 'number' &&
        Number.isFinite(row.low) &&
        Number.isFinite(row.high) &&
        row.low <= row.high,
      '检验项目上下限须是有限数值，且下限不能大于上限'
    );
  }
}
export function upgradeBootstrapInspectionConfiguration(rule) {
  if (rule.contractVersion === 1) return rule;
  check(
    !rule.contractVersion && !rule.approvedFingerprint && !rule.publishedFingerprint,
    '既有检验标准不能覆盖已有严格契约或批准指纹'
  );
  Object.assign(rule, {contractVersion: 1, scope: {}, attachments: [], sourceKind: '演示资料', sourceConfirmed: false});
  if (!(rule.history || []).some(event => event.action === 'publish'))
    (rule.history ||= []).push({
      action: 'publish',
      user: rule.publisher || 'u5',
      at: rule.effective + 'T00:00',
      basis: '系统内置演练标准初始化发布'
    });
  rule.approvedFingerprint = configurationFingerprint(rule);
  rule.publishedFingerprint = rule.approvedFingerprint;
  return rule;
}
// Never derive history ownership from a draft's copy pointer. Actual publication
// traces and immutable approved content keep retired versions discoverable.
function publishedHistory(state, rule) {
  return (state.configuration || [])
    .filter(row => row.id !== rule.id && row.type === 'inspection' && row.org === rule.org && row.key === rule.key)
    .filter(row => {
      const publication =
        (row.history || []).some(event => event.action === 'publish') ||
        (state.configRuns || []).some(event => event.config === row.id && event.action === 'publish') ||
        (state.events || []).some(event => event.document === row.id && event.action === '配置publish');
      if (!(
        ['有效', '停用', '已停用'].includes(row.status) ||
        row.retiredAt ||
        row.publishedFingerprint ||
        publication
      ))
        return false;
      if (row.contractVersion === 1 || row.approvedFingerprint || row.publishedFingerprint || publication) {
        const fp = configurationFingerprint(row);
        check(
          publication && row.approvedFingerprint === fp && row.publishedFingerprint === fp,
          '既有检验标准缺少真实发布记录或批准内容已变化'
        );
      } else check(!row.contractVersion, '既有检验标准契约版本不受支持');
      return true;
    });
}
const references = part => [
  part?.source,
  part?.sourceBatch,
  part?.purchaseInspectionSource,
  part?.reinspection,
  part?.retestSource,
  part?.fields?.['检验版本'],
  part?.traceSource?.inspection,
  part?.traceSource?.retest
];
export function inspectionConfigurationImpact(state, rule) {
  check(rule?.type === 'inspection', '影响追踪仅适用于检验标准');
  const versions = [rule, ...publishedHistory(state, rule)],
    ids = new Set(versions.map(row => row.id)),
    docs = Object.values(state.docs || {}).filter(d => d.org === rule.org);
  const objects = [...(state.batches || []), ...(state.arrivals || [])].filter(row => row.org === rule.org),
    byObject = new Map(objects.map(row => [row.id, row]));
  const rawHit = part =>
    versions.some(row => {
      const batch = byObject.get(part?.fields?.['批次']);
      return (
        batch &&
        batch.item === row.content?.item &&
        part.fields['标准版本'] === row.content.standard &&
        part.fields['方法版本'] === row.content.methodVersion
      );
    });
  const sourceHit = part =>
    ids.has(part?.inspectionSnapshot?.id) ||
    ids.has(part?.inspectionResult?.rule?.id) ||
    ids.has(part?.inspectionPlan?.request?.preview?.source?.id);
  const affected = new Set(
    docs
      .filter(d => d.code === 'QC' && [d, d.snapshot].filter(Boolean).some(part => rawHit(part) || sourceHit(part)))
      .map(d => d.id)
  );
  const batches = new Set();
  let changed = true;
  while (changed) {
    changed = false;
    const add = id => {
      if (id && !affected.has(id) && docs.some(d => d.id === id)) {
        affected.add(id);
        changed = true;
      }
    };
    for (const d of docs)
      if (d.code === 'QC' && affected.has(d.id))
        for (const part of [d, d.snapshot].filter(Boolean)) {
          const id = part.fields?.['批次'];
          if (byObject.has(id)) batches.add(id);
        }
    for (const batch of objects) if (affected.has(batch.inspection)) batches.add(batch.id);
    for (const d of docs.filter(d => linkedCodes.has(d.code)))
      if ([d, d.snapshot].filter(Boolean).some(part => references(part).some(id => affected.has(id)))) add(d.id);
    // Pending trace/sample actions read the current batch inspection at execution,
    // before traceSource or retainedSamples exists. Keep that real dependency visible.
    for (const d of docs.filter(d => ['TRACE', 'SAMPLE'].includes(d.code) && !closed.has(d.status)))
      if ([d, d.snapshot].filter(Boolean).some(part => affected.has(byObject.get(part.fields?.['批次'])?.inspection)))
        add(d.id);
    for (const sample of (state.retainedSamples || []).filter(row => row.org === rule.org))
      if (affected.has(sample.inspection) || batches.has(sample.batch)) add(sample.document);
    for (const request of (state.sampleRequests || []).filter(row => row.org === rule.org))
      if (
        affected.has(request.originalInspection) ||
        affected.has(request.result?.qc) ||
        affected.has(request.snapshot?.batchInspection)
      ) {
        add(
          (state.retainedSamples || []).find(sample => sample.org === rule.org && sample.id === request.sample)
            ?.document
        );
        add(request.result?.qc);
        for (const d of docs) if (d.sampleRequest === request.id || d.retestSource === request.id) add(d.id);
      }
    for (const arrival of (state.arrivals || []).filter(row => row.org === rule.org))
      if (affected.has(arrival.inspection) || batches.has(arrival.id)) {
        add(arrival.receipt);
        if (arrival.stockBatch && byObject.has(arrival.stockBatch)) batches.add(arrival.stockBatch);
      }
  }
  return {
    open: docs.filter(d => affected.has(d.id) && !closed.has(d.status)).map(d => d.id),
    historical: docs.filter(d => affected.has(d.id) && closed.has(d.status)).map(d => d.id),
    stocks: (state.batches || []).filter(row => row.org === rule.org && batches.has(row.id)).map(row => row.id)
  };
}
