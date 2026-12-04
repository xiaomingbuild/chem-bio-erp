import {copy, requireThat as check, quantity} from './core.mjs';
import {prepareStock, holdStock, releaseStock} from './inventory.mjs';
import {requireAccess} from './authorization.mjs';
import {requireConcessionScope} from './quality.mjs';
import {enterpriseParameter} from './enterprise-parameters.mjs';

const kind = '质量偏差遏制';
const amount = ranges => quantity(ranges.reduce((n, r) => n + r.end - r.start, 0));
const overlap = (a, b) =>
  a
    .flatMap(x => b.map(y => ({start: Math.max(x.start, y.start), end: Math.min(x.end, y.end)})))
    .filter(r => r.end > r.start);
const facts = d => ({
  batch: d.fields['批次'],
  qty: quantity(d.fields['处置数量']),
  reason: String(d.fields['原因'] || '').trim(),
  org: d.org
});
export const manualDeviation = d =>
  d?.code === 'MRB' && (d.containmentContractVersion === 1 || !!d.containment || !!d.snapshot?.containment);

// The range is selected from actual remaining stock; quantity is never represented
// by a second stock row and unavailable production facts are never erased.
export function containmentPreview(state, d) {
  const s = copy(state),
    f = facts(d),
    b = s.batches.find(row => row.id === f.batch);
  check(f.batch, '请选择批次；遏制范围取该批次当前在库区间');
  check(b && b.org === d.org, `批次 ${f.batch} 不存在或不属于本法人`); // WP-FIX UI-18: messages name the form fields
  check(!b.transit, '在途批次须沿原调拨控制处理，不能登记为在库遏制');
  check(
    Number.isFinite(f.qty) && f.qty > 0 && f.qty <= b.qty,
    `处置数量须大于零且不超过批次当前在库数量 ${b.qty} ${b.unit || 'kg'}（遏制按处置数量登记）`
  );
  check(f.reason, '请填写原因（偏差与遏制原因）');
  prepareStock(s, b);
  let remaining = f.qty;
  const ranges = [];
  for (const r of b.ranges) {
    const n = Math.min(remaining, quantity(r.end - r.start));
    if (n > 0) ranges.push({start: r.start, end: quantity(r.start + n)});
    remaining = quantity(remaining - n);
    if (!remaining) break;
  }
  check(!remaining, '遏制来源实际范围不足');
  return {
    ...f,
    location: b.location,
    owner: b.owner || '本法人',
    item: b.item,
    unit: b.unit || 'kg',
    ranges,
    source: '人工登记 ' + d.id
  };
}
const subtract = (a, b) =>
  a
    .flatMap(x => {
      let parts = [{...x}];
      for (const y of b)
        parts = parts.flatMap(p =>
          y.end <= p.start || y.start >= p.end
            ? [p]
            : [
                ...(y.start > p.start ? [{start: p.start, end: y.start}] : []),
                ...(y.end < p.end ? [{start: y.end, end: p.end}] : [])
              ]
        );
      return parts;
    })
    .filter(r => r.end > r.start);
// WP-FIX UI-17 (§8.2 QC-05, Q06): whether a manual deviation freezes the whole lot or only the disposition quantity is
// the configuration record containmentScope (key MRB). A 待企业确认 record stops a containment of part of a lot until
// the enterprise decides. WP-FIX UI-17 R1 (§7.1, no code default): without any record (a state saved before F7c) the
// scope is not configured, so a containment of part of a lot stops the same way; a containment of the whole lot needs no scope.
export function containmentScopeRule(s, d, b, scope) {
  const found = enterpriseParameter(s, 'containmentScope', 'MRB', d.date, d.org);
  const partial = quantity(scope.qty) < quantity(b.qty);
  if (!found) {
    check(
      !partial,
      `偏差遏制范围（整批或处置数量）尚未配置，按待企业确认处理（Q06，配置类型 containmentScope，编码 MRB）：本次处置数量 ${scope.qty} 小于批次在库 ${b.qty}，不能只冻结部分批次；请先在“业务规则”中登记并发布遏制范围规则`
    );
    return {scope: '整批', record: null};
  }
  check(
    !found.pending || !partial,
    `偏差遏制范围（整批或处置数量）待企业确认（Q06，配置 ${found.record?.id || ''}）：本次处置数量 ${scope.qty} 小于批次在库 ${b.qty}，不能只冻结部分批次；请先发布遏制范围规则`
  );
  return {scope: found.pending ? '整批' : found.content.scope, record: found.pending ? found.record : found.rule};
}
export function captureContainment(s, d, user) {
  if (!manualDeviation(d)) return null;
  if (d.fields['处置方式'] === '让步') {
    requireConcessionScope(d, '人工让步须明确限定客户和风险依据', s);
    check(String(d.fields['风险依据'] || '').trim(), '人工让步须明确限定客户和风险依据'); // WP-FIX PUR-12
    check(d.fields['让步安全结论'] === '不涉及禁售安全问题', '未完成安全评估或涉及禁售安全问题，不能让步');
  }
  if (d.containment) {
    requireContainment(s, d);
    return d.containment;
  }
  const scope = containmentPreview(s, d),
    b = s.batches.find(row => row.id === scope.batch);
  requireAccess(s, user, 'submit', {...d, lines: [{batch: b.id, location: b.location, qty: scope.qty}]}, 'MRB');
  const within = s.holds
    .filter(
      row =>
        row.active &&
        row.batch === b.id &&
        !/召回/.test(row.kind || '') &&
        amount(overlap(row.ranges, scope.ranges)) > 0
    )
    .map(row => row.id); // WP-FIX QA-06
  // WP-FIX UI-17 (Q06): the configured scope decides whether the rest of the lot is frozen too (see containmentScopeRule).
  const rule = containmentScopeRule(s, d, b, scope);
  const hold = holdStock(s, b, d.id, {ranges: scope.ranges, reason: scope.reason, kind});
  hold.createdBy = user.id;
  const rest = rule.scope === '整批' ? subtract(b.ranges, scope.ranges) : [];
  const batchHold = rest.length
    ? holdStock(s, b, d.id, {ranges: rest, reason: scope.reason + '（整批遏制：处置数量之外的余量）', kind})
    : null;
  if (batchHold) batchHold.createdBy = user.id;
  d.containmentContractVersion = 1;
  d.containment = {
    version: 1,
    ...scope,
    hold: hold.id,
    ...(batchHold ? {batchHold: batchHold.id, batchRanges: copy(rest)} : {}),
    ...(rule.record ? {scopeRule: {id: rule.record.id, version: rule.record.version, scope: rule.scope}} : {}),
    ...(within.length ? {withinHolds: within} : {}),
    registeredOn: d.date,
    registeredBy: user.id
  };
  d.containment.fingerprint = JSON.stringify(d.containment);
  return d.containment;
}
export function requireContainment(s, d, {executing = false} = {}) {
  if (!manualDeviation(d)) return null;
  const c = d.containment;
  check(c, '人工偏差遏制快照缺失，不能绕过冻结登记');
  const {fingerprint, ...body} = c;
  check(fingerprint === JSON.stringify(body), '偏差遏制快照已变化');
  check(
    JSON.stringify(facts(d)) === JSON.stringify({batch: c.batch, qty: c.qty, reason: c.reason, org: c.org}),
    '已登记遏制的批次、数量或原因不可改写；请保留原风险记录'
  );
  check(d.date >= c.registeredOn, '处置日期不能早于偏差遏制登记日期');
  if (['待审核', '已批准', '待关闭复核', '已完成'].includes(d.status))
    check(d.snapshot?.containment, '人工偏差审批遏制快照缺失，须核对送审记录');
  if (d.snapshot?.containment)
    check(JSON.stringify(c) === JSON.stringify(d.snapshot.containment), '偏差遏制范围已偏离批准快照');
  if (d.snapshot && ['待审核', '已批准', '待关闭复核', '已完成'].includes(d.status))
    check(
      d.snapshot.date === d.date &&
        JSON.stringify(d.snapshot.fields) === JSON.stringify(d.fields) &&
        JSON.stringify(d.snapshot.lines) === JSON.stringify(d.lines),
      '人工偏差处置决定已偏离送审版本，须退回重审'
    );
  const b = s.batches.find(row => row.id === c.batch),
    h = s.holds.find(row => row.id === c.hold);
  check(
    b && b.org === c.org && b.location === c.location && (b.owner || '本法人') === c.owner,
    '遏制来源的位置或货权已变化'
  );
  check(h && h.source === d.id && h.kind === kind && h.batch === c.batch, '遏制冻结记录关联已变化');
  if (!d.dispositionExecution) {
    check(
      h.active && amount(h.ranges) === c.qty && JSON.stringify(h.ranges) === JSON.stringify(c.ranges),
      '遏制冻结已解除或范围变化，须核对原偏差'
    );
    prepareStock(s, b);
    check(amount(overlap(b.ranges, c.ranges)) === c.qty, '遏制范围已不在原批次');
  }
  if (executing) {
    // WP-FIX QA-06 (§8.3 QL04, §14.4 U06): the containment range and the disposed quantity are separate. A disposition
    // registered on part of a range another freeze already controlled (recorded at registration as withinHolds and so
    // approved with it) may scrap, rework or concede that part: the moved part leaves that freeze (scrap) or carries it to
    // the split batch, and the rest of the freeze stays in force. A control that appeared after registration, a recall
    // and a return to the supplier still have to be handled through their own business first.
    const others = s.holds.filter(
      row => row.active && row.batch === b.id && row.id !== h.id && amount(overlap(row.ranges, c.ranges)) > 0
    );
    const method = d.fields?.['处置方式'],
      known = new Set(c.withinHolds || []);
    check(
      others.every(row => known.has(row.id) && !/召回/.test(row.kind || '')) &&
        (!others.length || ['报废', '返工', '让步'].includes(method)),
      '本次遏制范围同时受其他冻结控制，须先沿原业务处理，不能直接处置'
    );
  }
  return c;
}
export function beginContainedReturn(s, d) {
  const c = requireContainment(s, d, {executing: true});
  if (!c) return null;
  const b = s.batches.find(row => row.id === c.batch);
  releaseStock(s, b, c.hold, '按已批准的本次质量处置退货');
  return copy(c.ranges);
}
export function assertContainmentEdit(s, d, patch) {
  if (!manualDeviation(d) || (!d.containment && !d.snapshot?.containment && ['草稿', '已退回'].includes(d.status)))
    return;
  const fields = {...d.fields, ...patch.fields},
    date = fields['业务日期'] ?? d.date;
  delete fields['业务日期'];
  requireContainment(s, {...d, date, fields});
}
export function closeContainment(s, d, user) {
  if (!d.containment) return;
  requireContainment(s, d);
  const closed = [];
  const owned = new Set([d.containment.hold, ...(d.containment.batchHold ? [d.containment.batchHold] : [])]); // WP-FIX UI-17: the whole-lot part closes with it
  for (let changed = true; changed;) {
    changed = false;
    for (const h of s.holds) {
      if (h.parentHold && owned.has(h.parentHold) && !owned.has(h.id)) {
        owned.add(h.id);
        changed = true;
      }
    }
  }
  for (const h of s.holds.filter(row => row.active && owned.has(row.id) && row.kind === kind)) {
    const b = s.batches.find(row => row.id === h.batch);
    check(b, '遏制承接批次缺失');
    releaseStock(s, b, h.id, '质量处置独立关闭 ' + d.id);
    h.releasedBy = user.id;
    closed.push(h.id);
  }
  d.containmentClosure = {reviewedBy: user.id, holds: closed, source: d.id};
}
