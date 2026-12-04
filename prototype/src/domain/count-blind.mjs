import {productionCountStart, productionComponents, requireProductionEntries} from './production-count-entries.mjs';
import {copy, quantity, validDate, requireThat as check} from './core.mjs';
import {requireAccess, resolveUser} from './authorization.mjs';
import {users, log} from './context.mjs';
import {captureCountMethod, releaseCountFreeze} from './inventory-controls.mjs';
import {requireCountScope} from './count-scope.mjs';
import {countStrict, countObjectView} from './count-read-model.mjs';
import {resolveResourceReference, requireResourceReference} from './resource-references.mjs';
import {evaluateResourceFit} from './resource-adaptation.mjs';
const text = v => String(v ?? '').trim(),
  same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const qty = (v, label) => {
  check(text(v) !== '' && v != null && Number.isFinite(Number(v)) && Number(v) >= 0, label + '须为明确的非负数量');
  return quantity(v);
};
const now = s => s.accessDate || '2026-09-30';
const stamp = () => new Date().toISOString();
export const countCommands = new Set([
  'startCount',
  'recordCount',
  'handoffCount',
  'reviewCount',
  'returnCount',
  'reopenCount'
]);
function strict(s, d) {
  check(countStrict(s, d) && d.countContractVersion === 1 && d.countBlind, '新盘点缺少盲盘契约，不能按历史单据办理');
  return d.countBlind;
}
function actor(s, id, d, operation) {
  const raw = users.find(u => u.id === id);
  check(raw, '须指定已有具名人员');
  const user = requireAccess(s, raw, operation, d, 'COUNT');
  check(user.role !== '系统管理员', '系统管理员不能代办实盘或独立复核');
  return user;
}
const frozenBasis = d =>
  JSON.stringify({
    ...(d.countIncludeZeroProduction ? {includeZeroProduction: true} : {}),
    org: d.org,
    date: d.date,
    method: d.fields['盘点方式'],
    selection: d.countSelection,
    versions: d.countSelectionVersions,
    scope: d.countScope,
    lines: d.lines.map(l => ({
      id: l.id,
      batch: l.batch,
      location: l.location,
      book: l.book,
      countSnapshot: l.countSnapshot
    }))
  });
function requireRound(s, d) {
  const r = strict(s, d);
  check(r.stage !== '范围准备' && r.basis === frozenBasis(d), '盘点范围、日期或账面快照已变化，请关闭本轮重新盘点');
  requireCountScope(d);
  return r;
}
export function guardCountSave(s, d, patch) {
  if (!countStrict(s, d)) return;
  const r = strict(s, d);
  if (r.stage === '范围准备')
    check(
      !(patch.lines || d.lines).some(l => l.actual !== '' && l.actual != null),
      '新盘点须由指定人员在开始后录实盘，不能预填实盘量'
    );
  else {
    if (patch.count)
      check(!!patch.count.includeZeroProduction === !!d.countIncludeZeroProduction, '盘点开始后零在制范围选项已锁定');
    if (patch.fields)
      for (const [key, value] of Object.entries(patch.fields))
        check(
          same(value, key === '业务日期' ? d.date : d.fields[key]),
          !['草稿', '已退回'].includes(d.status)
            ? '盘点差异原因已送审，变更须退回重审'
            : '盘点开始后基本资料已锁定；变更须关闭本轮重新盘点'
        );
    check(
      !patch.lines || same(patch.lines, d.lines),
      !['草稿', '已退回'].includes(d.status)
        ? '实盘数量与差异说明已送审，变更须退回重审'
        : '实盘须通过具名盲盘录入，不得普通保存改写'
    );
    check(
      !patch.count ||
        same(
          {selection: patch.count.selection, versions: patch.count.versions},
          {selection: d.countSelection || [], versions: d.countSelectionVersions || {}}
        ),
      !['草稿', '已退回'].includes(d.status) ? '盘点范围已送审，变更须退回重审' : '盘点开始后范围已锁定'
    );
  }
}
function measurement(s, d, input, objects, old) {
  const m = copy(input),
    date = validDate(text(m.measuredAt).slice(0, 10));
  check(
    text(m.id) &&
      /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(text(m.measuredAt)) &&
      Number.isFinite(Date.parse(m.measuredAt)),
    '存量计量须记录号和完整实测时点'
  );
  check(date === d.date && date <= now(s), '实测时点须对应本轮盘点业务日期，不能回填其他日期');
  check(validDate(m.validUntil) >= [now(s), d.date].sort().at(-1), '存量计量记录已失效');
  check(
    text(m.basis) &&
      Array.isArray(m.attachments) &&
      m.attachments.length &&
      m.attachments.every(
        a =>
          text(a?.id) && text(a?.name) && Number(a.size) > 0 && /^data:[^,]*;base64,[A-Za-z0-9+/=]+$/.test(a.data || '')
      ),
    '存量计量须方法依据及所属附件'
  );
  check(
    !['sourceMeasurement', 'confirmedQty', 'sourceOut', 'targetIn'].some(k => Object.hasOwn(m, k)),
    '转罐流量不能作为盘点存量'
  );
  const ref =
    old?.resource ||
    resolveResourceReference(s, {org: d.org, date: d.date, resource: m.resource, physicalName: m.physicalName});
  requireResourceReference(s, ref, {
    org: d.org,
    date: d.date,
    executionDate: [now(s), d.date].sort().at(-1),
    requiresCalibration: true,
    type: '储罐'
  });
  check(ref.physical?.name === m.physicalName, '计量记录与物理罐不一致');
  const sameTank = objects.filter(o => o.location === m.physicalName);
  check(sameTank.length, '计量物理罐不在本轮盘点范围');
  check(
    !(s.moves || [])
      .slice(d.countScope.cutoff.moveIndex)
      .some(move => objects.some(o => o.location === m.physicalName && o.batch === move.batch)),
    '本轮罐内对象已有库存移动，旧时点存量不能覆盖当前范围，请重新开始盘点'
  );
  const resident = s.batches.filter(b => b.org === d.org && b.location === m.physicalName && b.qty > 0);
  check(
    resident.every(b => sameTank.some(o => o.batch === b.id)),
    '整罐实测须覆盖该罐全部批次，不能将部分范围作为整罐'
  );
  check(
    Array.isArray(m.allocations) &&
      m.allocations.length === sameTank.length &&
      new Set(m.allocations.map(a => a.object)).size === sameTank.length &&
      m.allocations.every(a => sameTank.some(o => o.id === a.object)),
    '整罐实测分配须覆盖同罐每个对象且不得重复'
  );
  let measured, load;
  if (m.method === '质量直接称量') {
    check(m.unit === 'kg', '质量直接实测单位须为 kg');
    measured = qty(m.qty, '罐内实存质量');
    load = {qty: measured, unit: 'kg', basis: text(m.basis)};
  } else {
    check(m.method === '罐表温密换算' && m.unit === 'kg', '请选择明确的存量计量方法');
    const volume = qty(m.volume, '罐表体积'),
      density = qty(m.density, '密度'),
      factor = qty(m.factor, '修正系数');
    check(
      density > 0 &&
        factor > 0 &&
        m.temperature != null &&
        text(m.temperature) !== '' &&
        Number.isFinite(Number(m.temperature)) &&
        text(m.tableVersion) &&
        text(m.conversionBasis),
      '体积换算须温度、有效密度、修正系数、罐表版本及批准换算来源'
    );
    measured = quantity(volume * density * factor);
    check(qty(m.qty, '实测质量') === measured, '实测质量须与有依据的罐表温密换算一致');
    load = {qty: volume * factor, unit: 'm³', basis: m.conversionBasis};
  }
  check(
    quantity(m.allocations.reduce((n, a) => n + qty(a.actual, '分配实盘量'), 0)) === measured,
    '各批实测分配合计必须等于整罐存量'
  );
  const demand = {names: sameTank.map(o => o.item), loads: [load]};
  const adaptation = evaluateResourceFit(s, {...d, countMeasurementDemand: demand}, ref, {frozen: old?.adaptation});
  return {...m, qty: measured, resource: ref, adaptation};
}
function requireMeasurements(s, d, r) {
  const measured = new Set();
  for (const original of r.measurements || []) {
    const m = measurement(s, d, {...original, resource: original.resource.source}, r.objects, original);
    for (const a of m.allocations) {
      check(!measured.has(a.object), '同一对象不能重复承接整罐实测');
      measured.add(a.object);
      const entry = r.entries.find(e => e.object === a.object);
      check(
        entry && entry.measurement === m.id && entry.actual === qty(a.actual, '分配实盘量'),
        '实盘记录与冻结的罐量分配不一致'
      );
    }
  }
  for (const o of r.objects) {
    const isTank =
      (s.published || []).some(
        p =>
          p.code === 'RM' &&
          p.org === d.org &&
          p.fields?.['资源类型'] === '储罐' &&
          p.lines?.some(l => l.name === o.location)
      ) || /罐/.test(o.location);
    if (isTank) check(measured.has(o.id), '罐量实盘须关联本轮有效绝对存量记录：' + o.id);
  }
}
export function requireBlindCountEvidence(s, d, {reviewer} = {}) {
  if (!countStrict(s, d)) return;
  const r = requireRound(s, d);
  check(r.stage === '已复核' && r.review?.by === r.reviewer && r.review.by !== r.counter, '实盘须完成指定独立复核');
  check(!reviewer || reviewer.id !== r.counter, '盘点录入人不能审核本人实盘');
  check(
    r.review.fingerprint ===
      JSON.stringify({entries: r.entries, measurements: r.measurements, version: r.recordVersion}),
    '实盘或计量证据已偏离复核版本'
  );
  check(
    d.lines.every(l => r.entries.some(e => e.object === 'stock:' + l.batch && e.actual === Number(l.actual))),
    d.snapshot ? '盘点实盘数量已偏离审批快照，须退回重审' : '普通盘点行与已复核实盘不一致'
  );
  requireMeasurements(s, d, r);
  requireProductionEntries(s, d);
}
export function requireBlindCount(s, d, {reviewer} = {}) {
  if (!countStrict(s, d)) return;
  requireBlindCountEvidence(s, d, {reviewer});
  const r = d.countBlind;
  actor(s, r.counter, d, 'save');
  const current = actor(s, r.reviewer, d, 'approve');
  check(current.role === '审核员', '实盘复核岗位已变化');
}
export function closeCountRound(s, d, reason) {
  if (!countStrict(s, d)) return;
  const r = strict(s, d),
    history = [
      ...(r.history || []),
      {...copy(r), history: undefined, requests: undefined, closedReason: text(reason), closedAt: stamp()}
    ];
  releaseCountFreeze(s, d, '本轮盘点关闭：' + reason);
  d.countBlind = {stage: '范围准备', round: r.round, history, requests: r.requests || {}};
  d.countScope = null;
  d.countFreeze = null;
  delete d.snapshot;
  d.fields['快照时点'] = '';
  d.lines = d.lines.map(l => ({...l, book: '', actual: '', countSnapshot: undefined}));
}
export function countCommand(s, d, type, user, values = {}, expectedVersion, services = {}) {
  let r = strict(s, d);
  user = requireAccess(s, user, ['reviewCount', 'returnCount'].includes(type) ? 'approve' : 'save', d, 'COUNT');
  check(user.role !== '系统管理员', '系统管理员不能代办盘点事实');
  const requestId = text(values.requestId);
  check(requestId, '盘点动作缺少本次办理标识');
  const fingerprint = JSON.stringify({type, user: user.id, values});
  const prior = r.requests?.[requestId];
  if (prior) {
    check(prior === fingerprint, '同一盘点办理标识对应不同内容');
    return s;
  }
  check(expectedVersion === undefined || d.version === expectedVersion, '单据版本已更新，请刷新后重试');
  check(['草稿', '已退回'].includes(d.status), '本轮盘点已送审，不能继续改录');
  if (type === 'startCount') {
    check(user.id === d.maker && r.stage === '范围准备', '仅协调者可明确开始尚未开始的盘点');
    const counter = actor(s, values.counter, d, 'save'),
      reviewer = actor(s, values.reviewer, d, 'approve');
    check(
      counter.id !== user.id && counter.id !== reviewer.id && reviewer.role === '审核员',
      '协调、实盘与独立复核职责须分离'
    );
    check(!d.lines.some(l => l.actual !== '' && l.actual != null), '开始盘点前实盘数量必须为空');
    for (const l of d.lines) {
      const b = s.batches.find(b => b.id === l.batch);
      check(b, '盘点批次不存在');
      const returned = services.returnCountTarget?.(s, d, b);
      l.book = b.qty;
      l.countSnapshot = {
        qty: b.qty,
        cost: b.cost,
        moveIndex: s.moves.length,
        date: d.date,
        ...(returned ? {returnCountVersion: (returned.countAdjustments || []).length} : {})
      };
    }
    captureCountMethod(s, d, user);
    d.fields['快照时点'] = `${d.date} · 开始盘点时第 ${s.moves.length} 笔库存流水后`;
    r = d.countBlind = {
      stage: '盲盘录入',
      round: r.round + 1,
      history: r.history,
      requests: r.requests,
      counter: counter.id,
      reviewer: reviewer.id,
      coordinator: user.id,
      startedAt: stamp(),
      objects: d.countScope.rows.map(countObjectView),
      entries: [],
      measurements: [],
      recordVersion: 0,
      basis: frozenBasis(d)
    };
    const productionBasis = productionCountStart(s, d, r.objects);
    if (productionBasis) r.productionBasis = productionBasis;
  } else if (type === 'reopenCount') {
    check(user.id === d.maker && text(values.reason), '仅协调者可填写依据后关闭本轮重新盘点');
    closeCountRound(s, d, values.reason);
    r = d.countBlind;
  } else {
    r = requireRound(s, d);
    if (['recordCount', 'handoffCount'].includes(type)) {
      check(user.id === r.counter && r.stage === '盲盘录入', '仅指定盘点者可录入或交复核');
      if (type === 'recordCount') {
        check(
          Array.isArray(values.entries) && new Set(values.entries.map(e => e.object)).size === values.entries.length,
          '实盘对象不能重复'
        );
        const entries = values.entries.map(e => {
          const o = r.objects.find(o => o.id === e.object);
          check(o, '实盘对象不在已冻结范围');
          check(e.unit === o.unit, '实盘单位必须与对象基本单位一致');
          const actual = qty(e.actual, '实盘量'),
            components = productionComponents(s, d, o, e.components, actual);
          return {
            object: o.id,
            actual,
            ...(components ? {components} : {}),
            unit: o.unit,
            note: text(e.note),
            measurement: text(e.measurement),
            recordedBy: user.id,
            recordedAt: stamp()
          };
        });
        const measurements = (values.measurements || []).map(m => measurement(s, d, m, r.objects));
        check(new Set(measurements.map(m => m.id)).size === measurements.length, '存量记录号不能重复');
        if (r.entries.length)
          (r.revisions ||= []).push({version: r.recordVersion, entries: r.entries, measurements: r.measurements});
        r.entries = entries;
        r.measurements = measurements;
        r.recordVersion++;
      } else {
        check(
          r.entries.length === r.objects.length && r.objects.every(o => r.entries.some(e => e.object === o.id)),
          '每个盘点对象须明确录入实盘量，未录入不能视为零'
        );
        requireMeasurements(s, d, r);
        requireProductionEntries(s, d);
        r.stage = '待实盘复核';
        r.handedAt = stamp();
        r.handedBy = user.id;
      }
    } else {
      check(
        user.id === r.reviewer && user.id !== r.counter && user.role === '审核员' && r.stage === '待实盘复核',
        '须由指定独立复核人办理'
      );
      check(text(values.reason), '请填写实盘复核依据');
      if (type === 'returnCount') {
        r.stage = '盲盘录入';
        (r.returns ||= []).push({by: user.id, reason: text(values.reason), version: r.recordVersion, at: stamp()});
      } else {
        requireMeasurements(s, d, r);
        requireProductionEntries(s, d);
        r.stage = '已复核';
        r.review = {
          by: user.id,
          at: stamp(),
          reason: text(values.reason),
          fingerprint: JSON.stringify({entries: r.entries, measurements: r.measurements, version: r.recordVersion})
        };
        d.fields['差异原因'] = text(values.reason);
        for (const l of d.lines) {
          const e = r.entries.find(e => e.object === 'stock:' + l.batch);
          l.actual = e.actual;
          l.reason = e.note || text(values.reason);
        }
      }
    }
  }
  (r.requests ||= {})[requestId] = fingerprint;
  d.version++;
  s.revision++;
  log(s, d, user, type, '盘点阶段：' + r.stage);
  return s;
}
