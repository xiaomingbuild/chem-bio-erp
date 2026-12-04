import {evaluateResourceFit} from './resource-adaptation.mjs';
import {
  requireDocumentResourceReferences,
  resolveResourceReference,
  requireResourceReference
} from './resource-references.mjs';
import {copy, requireThat as check, quantity, allocate, nextId, validDate, validDateTime} from './core.mjs';
import {requireAccess} from './authorization.mjs';
import {
  inventoryStatus,
  inventoryMove,
  takeBatchValue,
  inheritBatchControls,
  holdStock,
  releaseStock
} from './inventory.mjs';

// F-TANK 罐区计量与倒罐. The operator records four readings (N01) and the metering boundary (N02); the system computes
// the correction and the 入罐=净增加+同期出−其他入 reconciliation at submission and freezes it (N03); approval and
// execution recheck the frozen basis; after the two ends are moved (N05) an independent reviewer checks both ends and
// the in-pipe quantity (N06). No tank table, correction formula or tolerance is built in: the operator enters the
// tank-table volume and the correction factor of the enterprise method, and any difference stays pending review.
const q = value => quantity(value || 0);
const text = value => String(value ?? '').trim();
export const tankSlots = [
  ['来源罐', '作业前'],
  ['来源罐', '作业后'],
  ['目标罐', '作业前'],
  ['目标罐', '作业后']
];
export const tankMainSources = ['来源罐出罐量', '目标罐入罐量'];
export const tankFlowDirections = ['流入', '流出'];
export const tankReadingKeys = [
  'readAt',
  'level',
  'temperature',
  'density',
  'volume',
  'factor',
  'meter',
  'tableVersion'
];
export const tankBoundaryFields = ['罐组', '来源罐', '目标罐', '计量主源', '修正方法及版本'];
export const tankContHandoff = 'F-CONT 是否以罐差为期间报产主源待企业确认（F-CONT 来源行），本记录仅作计量确认留存';
const flowSourceCodes = ['RCV', 'ISS', 'FIN', 'SHIP', 'RET', 'MOV', 'TANK', 'CONT', 'RECOV', 'OUT', 'ENV', 'EXEC'];
const declaredStatuses = ['待审核', '已批准', '待计量复核', '已完成'];
const number = (value, label, {min = null, positive = false} = {}) => {
  check(value !== '' && value != null && Number.isFinite(Number(value)), label + '须填写数字');
  if (positive) check(Number(value) > 0, label + '须大于零');
  if (min != null) check(Number(value) >= min, label + '不能小于 ' + min);
  return Number(value);
};

// F-TANK-N01: the draft starts with four empty readings; nothing is defaulted.
export function emptyTankReadings() {
  return tankSlots.map(([tank, phase], index) => ({
    id: 'R' + (index + 1),
    tank,
    phase,
    ...Object.fromEntries(tankReadingKeys.map(key => [key, '']))
  }));
}
export function normalizeTankDraft(draft = {}) {
  const readings = tankSlots.map(([tank, phase], index) => {
    const row = (draft.readings || []).find(r => r.tank === tank && r.phase === phase) || {};
    return {
      id: 'R' + (index + 1),
      tank,
      phase,
      ...Object.fromEntries(tankReadingKeys.map(key => [key, row[key] ?? '']))
    };
  });
  const flows = (draft.flows || []).map((row, index) => ({
    id: text(row.id) || 'F' + (index + 1),
    tank: row.tank || '',
    direction: row.direction || '',
    qty: row.qty ?? '',
    source: row.source || '',
    note: row.note || ''
  }));
  return {readings, flows};
}
export function tankDraftOf(d) {
  return normalizeTankDraft({
    readings: d?.tankReadings?.length ? d.tankReadings : emptyTankReadings(),
    flows: d?.concurrentFlows || []
  });
}
export function applyTankDraft(d, draft) {
  const next = normalizeTankDraft(draft);
  d.tankReadings = next.readings;
  d.concurrentFlows = next.flows;
}
// After submission the readings and flows are part of the frozen basis; only a returned draft changes them.
export function guardTankDraft(d, draft) {
  check(
    JSON.stringify(normalizeTankDraft(draft)) === JSON.stringify(tankDraftOf(d)),
    '罐区读数与同期流量已送审，变更须退回后重新提交'
  );
}

const reading = (d, tank, phase) => (d.tankReadings || []).find(r => r.tank === tank && r.phase === phase);
// Published storage-tank resources (F-RM 启用资源); their 检定有效期 stands for the metering validity of the tank.
export function tankResources(s, org) {
  const rows = (s.published || []).filter(
    p =>
      p.code === 'RM' &&
      p.org === org &&
      p.status === '有效' &&
      p.fields?.['资源类型'] === '储罐' &&
      text(p.fields?.['资源名称'])
  );
  return [...new Map(rows.map(p => [p.fields['资源名称'], p])).values()];
}
function tankResource(s, d, name, on) {
  if (d.resourceReferenceContractVersion === 1) {
    let ref = d.resourceReferences?.find(row => row.name === name);
    if (!ref) {
      try {
        ref = resolveResourceReference(s, {org: d.org, date: on, resource: name, type: '储罐'});
      } catch (error) {
        check(false, `「${name}」不是已启用的储罐资源：${error.message}`);
      }
    }
    check(
      ref.certificate.validUntil && ref.certificate.validUntil >= on,
      `「${name}」计量检定有效期 ${ref.certificate.validUntil || '未登记'} 早于读数日期 ${on}，请先更新资源档案`
    );
    requireResourceReference(s, ref, {org: d.org, date: on, requiresCalibration: true});
    return ref;
  }
  const resource = tankResources(s, d.org).find(p => p.fields['资源名称'] === name);
  check(resource, `「${name}」不是已启用的储罐资源（资源档案中资源类型为储罐），不能确认液位计与罐容表有效`);
  const valid = text(resource.fields['检定有效期']);
  check(valid && valid >= on, `「${name}」计量检定有效期 ${valid || '未登记'} 早于读数日期 ${on}，请先更新资源档案`);
  return resource;
}

// F-TANK-N01 原文「同温配对、仪表与罐容表有效」: each row pairs level, temperature and density at one reading time.
export function validateTankReadings(s, d) {
  const x = d.fields,
    source = text(x['来源罐']),
    target = text(x['目标罐']);
  check(source && target, '请选择来源罐与目标罐');
  check(source !== target, '来源罐与目标罐不能相同');
  for (const [tank, phase] of tankSlots) {
    const r = reading(d, tank, phase),
      label = tank + phase;
    check(r, `缺少${label}读数`);
    validDateTime(r.readAt);
    number(r.level, label + '液位（m）', {min: 0});
    number(r.temperature, label + '温度（℃）');
    number(r.density, label + '密度（kg/m³）', {positive: true});
    number(r.volume, label + '罐容表体积（m³）', {min: 0});
    number(r.factor, label + '修正系数', {positive: true});
    check(text(r.meter), `请填写${label}液位计编号`);
    check(text(r.tableVersion), `请填写${label}罐容表版本`);
  }
  for (const tank of ['来源罐', '目标罐']) {
    const before = reading(d, tank, '作业前'),
      after = reading(d, tank, '作业后');
    check(after.readAt > before.readAt, `${tank}作业后读数时间须晚于作业前读数时间`);
    tankResource(s, d, x[tank], after.readAt.slice(0, 10));
  }
  const first = [reading(d, '来源罐', '作业前'), reading(d, '目标罐', '作业前')]
    .map(r => r.readAt.slice(0, 10))
    .sort()[0];
  const last = [reading(d, '来源罐', '作业后'), reading(d, '目标罐', '作业后')]
    .map(r => r.readAt.slice(0, 10))
    .sort()
    .at(-1);
  check(first <= d.date && d.date <= last, '业务日期须在作业前、后读数日期之间');
}

// F-TANK-N02 原文「主源和同期其他流量明确」: one main source, a stated correction method, and every concurrent flow
// referenced to a submitted document of the same organisation dated inside the reading window, declared only once.
export function validateTankBoundary(s, d) {
  const x = d.fields;
  check(tankMainSources.includes(x['计量主源']), '请选择唯一计量主源：来源罐出罐量或目标罐入罐量');
  check(text(x['修正方法及版本']), '温度/密度修正方法与罐容表口径待企业确认：请录入本次适用的修正方法及版本后提交');
  const seen = new Set();
  for (const [index, f] of (d.concurrentFlows || []).entries()) {
    const label = `第${index + 1}条同期流量`;
    check(
      ['来源罐', '目标罐'].includes(f.tank) && tankFlowDirections.includes(f.direction),
      label + '须指明所属罐与流入/流出方向'
    );
    number(f.qty, label + '数量（kg）', {positive: true});
    const source = s.docs[text(f.source)];
    check(
      source &&
        source.id !== d.id &&
        source.org === d.org &&
        flowSourceCodes.includes(source.code) &&
        !['草稿', '已退回', '已取消'].includes(source.status),
      label + '须引用本组织已提交的收发、生产或倒罐单据'
    );
    const before = reading(d, f.tank, '作业前')?.readAt?.slice(0, 10),
      after = reading(d, f.tank, '作业后')?.readAt?.slice(0, 10);
    check(
      before && after && source.date >= before && source.date <= after,
      label + '的来源单据日期须在该罐作业前、后读数之间'
    );
    const key = [source.id, x[f.tank], f.direction].join('|');
    check(!seen.has(key), label + '重复申报同一来源单据');
    seen.add(key);
    const elsewhere = Object.values(s.docs).find(
      o =>
        o.code === 'TANK' &&
        o.id !== d.id &&
        declaredStatuses.includes(o.status) &&
        (o.concurrentFlows || []).some(
          g => g.source === source.id && o.fields?.[g.tank] === x[f.tank] && g.direction === f.direction
        )
    );
    check(!elsewhere, `${label}的来源单据 ${source.id} 已在储罐作业 ${elsewhere?.id} 中申报，不能重复抵减`);
  }
}

// F-TANK-N03 原文「入罐等于净增加同期出减其他入」: mass = 罐容表体积 × 修正系数 × 密度 per reading; the correction is the
// part the entered factor adds. Pure: the same inputs always give the same result.
export function calculateTankCheck(d) {
  const flows = d.concurrentFlows || [];
  const rows = tankSlots.map(([tank, phase]) => {
    const r = reading(d, tank, phase);
    check(r, `缺少${tank}${phase}读数`);
    const volume = number(r.volume, tank + phase + '罐容表体积'),
      density = number(r.density, tank + phase + '密度'),
      factor = number(r.factor, tank + phase + '修正系数');
    const raw = q(volume * density),
      mass = q(volume * factor * density);
    return {tank, phase, readAt: r.readAt, raw, mass, correction: q(mass - raw)};
  });
  const mass = (tank, phase) => rows.find(r => r.tank === tank && r.phase === phase).mass;
  const flow = (tank, direction) =>
    q(flows.filter(f => f.tank === tank && f.direction === direction).reduce((n, f) => n + Number(f.qty || 0), 0));
  const sourceNet = q(mass('来源罐', '作业前') - mass('来源罐', '作业后')),
    targetNet = q(mass('目标罐', '作业后') - mass('目标罐', '作业前'));
  const sourceOtherIn = flow('来源罐', '流入'),
    sourceOtherOut = flow('来源罐', '流出'),
    targetOtherIn = flow('目标罐', '流入'),
    targetOtherOut = flow('目标罐', '流出');
  const sourceOut = q(sourceNet + sourceOtherIn - sourceOtherOut),
    targetIn = q(targetNet + targetOtherOut - targetOtherIn);
  return {
    rows,
    sourceNet,
    targetNet,
    sourceOtherIn,
    sourceOtherOut,
    targetOtherIn,
    targetOtherOut,
    sourceOut,
    targetIn,
    difference: q(sourceOut - targetIn),
    correction: q(rows.reduce((n, r) => n + r.correction, 0))
  };
}
export function tankCheckBasis(d) {
  return {
    date: d.date,
    fields: Object.fromEntries(tankBoundaryFields.map(key => [key, d.fields?.[key] ?? ''])),
    readings: d.tankReadings || [],
    flows: d.concurrentFlows || [],
    lines: (d.lines || []).map(l => ({
      id: l.id,
      batch: l.batch,
      qty: q(l.qty),
      actual: q(l.actual),
      location: l.location || ''
    }))
  };
}
// Submission (N01–N03): validates, writes the system columns of the lines and returns the frozen check.
export function submitTankMeasurement(s, d) {
  validateTankReadings(s, d);
  validateTankBoundary(s, d);
  const result = calculateTankCheck(d);
  check(result.sourceOut > 0, '按读数与同期流量计算的出罐量须大于零，请核对读数');
  check(result.targetIn > 0, '按读数与同期流量计算的入罐量须大于零，请核对读数');
  check(
    result.difference >= 0,
    `入罐量 ${result.targetIn} kg 大于出罐量 ${result.sourceOut} kg：请核对读数、修正系数或同期流量后重新提交；差异不能由系统记为盘盈`
  );
  check(d.lines.length > 0, '请添加来源批次明细');
  check(new Set(d.lines.map(l => l.batch)).size === d.lines.length, '同一来源批次只能列一行');
  if (d.lines.length === 1) d.lines[0].qty = result.sourceOut;
  check(
    q(d.lines.reduce((n, l) => n + Number(l.qty || 0), 0)) === result.sourceOut,
    `各来源批次调出数量合计须等于按读数计算的出罐量 ${result.sourceOut} kg`
  );
  for (const [index, l] of d.lines.entries()) {
    const b = s.batches.find(row => row.id === l.batch);
    check(b && b.org === d.org, `第${index + 1}行：来源批次不存在或组织不一致`);
    check(q(l.qty) > 0 && q(l.qty) <= q(b.qty), `第${index + 1}行：调出数量须大于零且不超过批次现存 ${b.qty} kg`);
  }
  const shares = allocate(
    Math.round(result.targetIn * 1e6),
    d.lines.map(l => Number(l.qty))
  );
  d.lines = d.lines.map((l, index) => ({
    ...l,
    qty: q(l.qty),
    actual: q(shares[index] / 1e6),
    location: d.fields['目标罐']
  }));
  const confirmedQty = d.fields['计量主源'] === '来源罐出罐量' ? result.sourceOut : result.targetIn;
  const basis = tankCheckBasis(d);
  return {
    ...result,
    mainSource: d.fields['计量主源'],
    confirmedQty,
    lines: basis.lines,
    basis,
    fingerprint: JSON.stringify(basis),
    submittedVersion: d.version
  };
}
// Approval, execution and review recheck that nothing moved away from the frozen basis.
export function requireTankCheck(d) {
  check(d.tankCheck, '缺少提交时冻结的计量核差结果，请退回后重新提交');
  check(
    JSON.stringify(tankCheckBasis(d)) === d.tankCheck.fingerprint,
    '计量读数、同期流量或明细已偏离提交时冻结的核差结果，请退回后重新提交'
  );
  return d.tankCheck;
}
// F-TANK-N04 receives the frozen difference: a non-zero difference needs the approver's stated basis.
export function approveTankRoute(s, d, values) {
  requireTankCheck(d);
  validateTankReadings(s, d);
  validateTankBoundary(s, d);
  if (d.tankCheck.difference)
    check(text(values.reason), `出罐与入罐对照差 ${d.tankCheck.difference} kg，请在审核意见中写明差异依据`);
}
function addTankBatch(s, d, source, id, qty, location, cost, movement) {
  check(!s.batches.some(b => b.id === id), '批次已存在，请使用新的批号');
  const b = {
    id,
    item: source.item,
    qty: 0,
    unit: 'kg',
    location,
    org: d.org,
    quality: source.quality,
    freeze: 0,
    cost: 0
  };
  s.batches.push(b);
  inventoryMove(s, d, b, qty, '入库');
  b.cost = cost;
  inheritBatchControls(s, source, movement, b);
  s.genealogy.push({from: source.id, to: id, qty, source: d.id});
  return b;
}
// F-TANK-N05 (as approved): each source lot leaves once by its approved out quantity; the target receives its share of
// 入罐量 and the frozen difference goes to a held in-pipe lot awaiting N06 — never to a loss.
export function executeTankTransfer(s, d, user) {
  requireDocumentResourceReferences(s, d, {executing: true});
  const frozen = requireTankCheck(d),
    x = d.fields,
    destination = x['目标罐'];
  check(destination && destination !== x['来源罐'], '请选择不同于来源罐的目标罐');
  requireAccess(s, user, 'execute', {org: d.org, location: destination}, 'TANK');
  const pipeLocation = `${x['来源罐']} 出口在管（至 ${destination}）`,
    lines = [];
  for (const l of frozen.lines) {
    const b = s.batches.find(row => row.id === l.batch);
    check(b && b.org === d.org, '来源批次不存在：' + l.batch);
    const status = inventoryStatus(s, b, undefined, d.date);
    check(status.available >= l.qty, '批次可用数量不足：' + b.id + '；' + status.reasons.join('、'));
    const pipe = q(l.qty - l.actual),
      [targetCost, pipeCost] = allocate(takeBatchValue(b, l.qty), [l.actual, pipe]);
    const out = inventoryMove(s, d, b, -l.actual, '调出');
    const received = addTankBatch(s, d, b, b.id + '-T' + s.batches.length, l.actual, destination, targetCost, out);
    let held = null;
    if (pipe > 0) {
      const toPipe = inventoryMove(s, d, b, -pipe, '调出至在管');
      held = addTankBatch(s, d, b, b.id + '-P' + s.batches.length, pipe, pipeLocation, pipeCost, toPipe);
      held.pipe = {document: d.id, from: x['来源罐'], to: destination};
      holdStock(s, held, d.id, {ranges: copy(held.ranges), reason: '在管待计量复核 ' + d.id, kind: '在管待复核'});
    }
    lines.push({
      id: l.id,
      batch: b.id,
      out: l.qty,
      target: received.id,
      targetQty: l.actual,
      pipe: held?.id || '',
      pipeQty: pipe
    });
  }
  d.tankExecution = {
    executedBy: user.id,
    executedOn: s.accessDate || d.date,
    sourceOut: frozen.sourceOut,
    targetIn: frozen.targetIn,
    pipeQty: frozen.difference,
    pipeLocation,
    lines
  };
}
const reviewFingerprint = values =>
  JSON.stringify({pipeQty: q(values.pipeQty), reviewedAt: text(values.reviewedAt), reason: text(values.reason)});
// Same request id with the same content returns the original result; with other content it is refused.
export function tankReviewReplay(d, values, user) {
  const prior = (d.tankReviews || []).find(r => r.requestId === text(values.requestId));
  if (!prior) return false;
  check(
    prior.fingerprint === reviewFingerprint(values) && prior.reviewedBy === user.id,
    '同一计量复核标识对应不同内容'
  );
  return true;
}
// F-TANK-N06 原文「差异未明不直接记损耗」: the reviewer (not the maker or the executor) checks both ends against the frozen
// check and states the in-pipe quantity. Equal → confirmed and handed on as a measurement record; otherwise the
// difference is recorded as an unresolved business exception and the document stays open.
export function reviewTankMeasurement(s, d, values, user) {
  check(d.code === 'TANK' && d.status === '待计量复核' && d.tankExecution, '当前储罐作业没有待计量复核的实际移动');
  check(
    user.role === '审核员' && user.id !== d.maker && user.id !== d.tankExecution.executedBy,
    '计量复核须由不同于经办人与执行人的审核员独立办理'
  );
  const requestId = text(values.requestId),
    reason = text(values.reason);
  check(requestId, '计量复核缺少本次操作标识');
  check(reason, '请填写两端读数、实际移动与在管量的核对依据');
  check(
    values.pipeQty !== '' &&
      values.pipeQty != null &&
      Number.isFinite(Number(values.pipeQty)) &&
      Number(values.pipeQty) >= 0,
    '请填写复核在管量（kg），无在管量时填 0'
  );
  const reviewedAt = validDateTime(values.reviewedAt),
    lastReading = tankSlots
      .map(([tank, phase]) => reading(d, tank, phase)?.readAt || '')
      .sort()
      .at(-1);
  check(
    reviewedAt >= lastReading && reviewedAt.slice(0, 10) >= validDate(d.tankExecution.executedOn),
    '复核时间不能早于作业后读数时间或执行日期'
  );
  const frozen = requireTankCheck(d),
    execution = d.tankExecution;
  const out = q(execution.lines.reduce((n, l) => n + l.out, 0)),
    received = q(execution.lines.reduce((n, l) => n + l.targetQty, 0));
  const moved = q(
    -s.moves
      .filter(m => m.document === d.id && execution.lines.some(l => l.batch === m.batch))
      .reduce((n, m) => n + m.qty, 0)
  );
  check(
    out === frozen.sourceOut && moved === frozen.sourceOut && received === frozen.targetIn,
    '两端实际移动与冻结的核差结果不一致，请核对原执行记录'
  );
  const pipes = execution.lines.filter(l => l.pipe).map(l => s.batches.find(b => b.id === l.pipe));
  check(
    q(pipes.reduce((n, b) => n + Number(b?.qty || 0), 0)) === q(execution.pipeQty),
    '在管批数量已变化，请先核对在管批的后续处理'
  );
  const pipeQty = q(values.pipeQty),
    unexplained = q(execution.pipeQty - pipeQty),
    confirmed = unexplained === 0;
  const entry = {
    requestId,
    fingerprint: reviewFingerprint(values),
    reviewedBy: user.id,
    reviewedAt,
    reason,
    sourceOut: frozen.sourceOut,
    targetIn: frozen.targetIn,
    expectedPipe: execution.pipeQty,
    pipeQty,
    unexplained,
    conclusion: confirmed ? '计量确认' : '差异未明'
  };
  if (confirmed && d.resourceFitContractVersion === 1) {
    const ref = d.resourceReferences?.find(r => r.slot === '目标罐');
    check(ref?.adaptation, '在管入罐缺少已批准适配依据');
    requireResourceReference(s, ref, {
      org: d.org,
      date: d.date,
      executionDate: [s.accessDate, reviewedAt.slice(0, 10)].filter(Boolean).sort().at(-1),
      requiresCalibration: true
    });
    evaluateResourceFit(s, {...d, date: reviewedAt.slice(0, 10)}, ref, {frozen: ref.adaptation, landing: true});
  }
  (d.tankReviews ||= []).push(entry);
  if (!confirmed) {
    d.exception = {
      reason: `计量复核差异未明：待核在管 ${execution.pipeQty} kg，复核在管 ${pipeQty} kg，差异 ${unexplained} kg；不直接记损耗，查明后重新复核或另行办理盘点、损失审批`,
      owner: user.name,
      status: '待处理',
      origin: '计量复核'
    };
    d.execution = '计量复核差异未明';
    d.result = '计量复核差异未明，已登记业务异常；单据保持待计量复核';
    return entry;
  }
  // A confirmed in-pipe quantity belongs to this transfer: it is landed into the line's target-tank lot with its value and
  // genealogy, so nothing is stranded; an unconfirmed difference above stays held as the business exception.
  const landing = {id: d.id, org: d.org, date: reviewedAt.slice(0, 10), fields: {}};
  for (const line of execution.lines.filter(l => l.pipe && l.pipeQty > 0)) {
    const pipe = s.batches.find(b => b.id === line.pipe),
      target = s.batches.find(b => b.id === line.target);
    check(pipe && target, '在管批或目标罐批次不存在：' + line.pipe);
    for (const hold of (s.holds || []).filter(
      h => h.batch === pipe.id && h.source === d.id && h.kind === '在管待复核' && h.active
    ))
      releaseStock(s, pipe, hold.id, '在管量已复核确认，并入目标罐 ' + d.id);
    const qty = q(pipe.qty),
      cost = takeBatchValue(pipe, qty);
    inventoryMove(s, landing, pipe, -qty, '在管入罐调出');
    inventoryMove(s, landing, target, qty, '在管入罐');
    target.cost += cost;
    s.genealogy.push({from: pipe.id, to: target.id, qty, source: d.id});
    line.landed = {qty, cost, target: target.id, date: landing.date};
  }
  const record = {
    id: nextId(s, 'TANKM'),
    document: d.id,
    org: d.org,
    date: d.date,
    group: d.fields['罐组'],
    sourceTank: d.fields['来源罐'],
    targetTank: d.fields['目标罐'],
    mainSource: frozen.mainSource,
    confirmedQty: frozen.confirmedQty,
    sourceOut: frozen.sourceOut,
    targetIn: frozen.targetIn,
    pipeQty,
    correction: frozen.correction,
    reviewer: user.id,
    reviewedAt,
    handoff: tankContHandoff
  };
  s.tankMeasurements.push(record);
  entry.measurement = record.id;
  if (d.exception?.origin === '计量复核') d.exception = null;
  d.status = '已完成';
  d.execution = '两端与在管量已独立复核';
  d.result = `计量确认 ${record.id}：${frozen.mainSource} ${frozen.confirmedQty} kg，在管 ${pipeQty} kg 已并入目标罐批次`;
  return entry;
}
