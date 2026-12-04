import {copy, quantity, validDate, validDateTime, requireThat as check, audit} from './core.mjs';
import {stableConfigurationValue as signature} from './configuration-rules.mjs';
import {processBasis} from './document-edit.mjs';
import {requireAccess} from './authorization.mjs';
import {poolShares, tailRecord} from './cost-allocation.mjs';

const text = value => typeof value === 'string' && value.trim().length > 0;
const positive = value => Number.isSafeInteger(value) && value > 0;
export const allocationBasisKinds = ['分表计量', '人工工时', '罐时'];
function json(value, seen = new Set()) {
  check(
    value !== undefined && !['function', 'symbol', 'bigint'].includes(typeof value),
    '分配依据须为可备份的 JSON 数据'
  );
  if (value === null || typeof value !== 'object') {
    check(typeof value !== 'number' || Number.isFinite(value), '分配依据含无效数字');
    return;
  }
  check(
    !seen.has(value) && (Array.isArray(value) || Object.getPrototypeOf(value) === Object.prototype),
    '分配依据含非 JSON 对象或循环引用'
  );
  seen.add(value);
  for (const child of Object.values(value)) json(child, seen);
  seen.delete(value);
}
function number(value, label) {
  check(
    typeof value === 'number' && Number.isFinite(value) && value >= 0 && quantity(value) === value,
    label + '须为明确非负数，最多六位小数'
  );
  return value;
}
function fileEvidence(files) {
  check(Array.isArray(files) && files.length > 0, '原始记录须上传实际版本文件');
  const ids = new Set();
  for (const file of files) {
    check(
      text(file.id) &&
        !ids.has(file.id) &&
        positive(file.version) &&
        text(file.name) &&
        positive(file.size) &&
        /^data:[^,]*;base64,[A-Za-z0-9+/]+={0,2}$/.test(file.data || ''),
      '原始附件须有唯一标识、版本、名称、大小及实际内容'
    );
    const encoded = file.data.slice(file.data.indexOf(',') + 1);
    let decoded;
    try {
      check(encoded.length % 4 === 0, '原始附件编码不完整');
      decoded = atob(encoded);
      check(btoa(decoded) === encoded, '原始附件编码不规范');
    } catch {
      check(false, '原始附件没有有效文件字节');
    }
    check(decoded.length === file.size, '原始附件声明大小与实际文件字节不一致');
    ids.add(file.id);
  }
}
function minute(value) {
  validDateTime(value);
  check(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(value), '原始时间须明确到分钟');
  return Date.parse(value + ':00Z');
}
function hours(start, end) {
  const from = minute(start),
    to = minute(end);
  check(to >= from, '原始记录结束不得早于开始');
  return quantity((to - from) / 3600000);
}
export function allocationRecordFingerprint(record) {
  const {fingerprint, ...body} = record;
  return signature(body);
}
const recordKey = record => signature([record.identity, record.recordVersion, record.row]);
const sourceLineageKey = record =>
  record.source.kind === 'execution'
    ? signature(['EXEC', record.source.document.id])
    : signature(['external', record.org, record.source.provider.trim(), record.number.trim(), record.row.trim()]);

// Pure contract for a supplied completed EXEC body. The live caller must obtain
// that body from authorized state, never from a user-provided "approved" snapshot.
export function executionTankBasisContract(document) {
  json(document);
  const d = document,
    r = d.processReview;
  check(
    d.code === 'EXEC' && d.status === '已完成' && d.approval === '已批准' && text(d.id) && text(d.org) && text(d.maker),
    '罐时须来自已批准且已完成并明确制单人的实际报工'
  );
  check(
    r &&
      ['已通过', '偏差已登记'].includes(r.status) &&
      text(r.reviewRequestId) &&
      text(r.submittedBy) &&
      text(r.reviewedBy) &&
      r.reviewedBy !== r.submittedBy &&
      r.reviewedBy !== d.maker,
    '实际罐时缺少独立过程复核版本'
  );
  if (r.status === '偏差已登记')
    check(text(r.deviationReason) && text(r.containmentEvidence), '过程偏差须有偏差原因和现场遏制证据');
  const basis = processBasis(d);
  check(
    JSON.stringify(r.basis) === JSON.stringify(basis) && r.fingerprint === JSON.stringify(basis),
    '实际用罐记录已偏离原过程复核'
  );
  check(
    text(basis.fields.工单) && text(basis.fields.设备) && text(basis.fields.批记录证据),
    '实际罐时缺少工单、设备或原批记录'
  );
  const start = basis.fields.实际用罐开始时间,
    end = basis.fields.实际用罐结束时间,
    amount = hours(start, end);
  check(minute(r.reviewedAt) >= minute(end), '过程复核早于实际用罐结束');
  return {
    document: d.id,
    org: d.org,
    order: basis.fields.工单,
    equipment: basis.fields.设备,
    start,
    end,
    quantity: amount,
    unit: 'h',
    version: r.reviewRequestId,
    fingerprint: r.fingerprint,
    basis: copy(basis)
  };
}
export function validateAllocationRecordContract(record, {org, period, on}) {
  json(record);
  check(
    record.contractVersion === 1 &&
      text(record.identity) &&
      positive(record.recordVersion) &&
      text(record.number) &&
      text(record.row),
    '原始记录须有稳定身份、明确版本、记录号及行号'
  );
  check(record.org === org && text(org), '原始记录组织不一致');
  check(/^\d{4}-(0[1-9]|1[0-2])$/.test(period) && record.period === period, '原始记录与费用期间不一致');
  validDate(on);
  check(
    allocationBasisKinds.includes(record.kind) && text(record.unit) && text(record.basis),
    '请明确基数类型、单位及比较口径'
  );
  check(record.status === '有效' && text(record.validityBasis), '原始记录版本无效或已撤回');
  validDate(record.effective);
  if (record.ended) check(validDate(record.ended) > record.effective, '原始记录有效区间无效');
  check(record.effective <= on && (!record.ended || on < record.ended), '原始记录版本尚未生效或已失效');
  const duration = hours(record.start, record.end);
  check(record.start.slice(0, 7) === period && record.end.slice(0, 7) === period, '跨期间原记录须提供本期独立分段依据');
  check(record.end.slice(0, 10) <= on, '原始记录尚未实际完成，不能采用未来基数');
  number(record.quantity, '原始基数');
  check(
    Array.isArray(record.beneficiaries) &&
      record.beneficiaries.length &&
      record.beneficiaries.every(text) &&
      new Set(record.beneficiaries).size === record.beneficiaries.length,
    '原始记录须明确唯一受益工单范围'
  );
  const source = record.source;
  check(source && ['external', 'execution'].includes(source.kind), '请选择原始资料来源类别');
  if (source.kind === 'external') {
    check(text(source.provider) && text(source.recorder), '外部记录须明确提供方与原记录人');
    fileEvidence(source.attachments);
    check(['recorded', 'readings', 'duration'].includes(record.measurement?.mode), '原始记录缺少基数计量依据');
    if (record.measurement.mode === 'readings') {
      check(record.kind === '分表计量', '起止读数仅适用于分表计量');
      const start = number(record.measurement.start, '起始读数'),
        end = number(record.measurement.end, '结束读数');
      check(end >= start && quantity(end - start) === record.quantity, '原始基数须等于本期结束读数减起始读数');
    }
    if (record.measurement.mode === 'duration')
      check(
        ['人工工时', '罐时'].includes(record.kind) && record.unit === 'h' && record.quantity === duration,
        '单人或单设备时长须等于实际起止小时数；汇总人时请引用明确记录量'
      );
  } else {
    const actual = executionTankBasisContract(source.document);
    check(
      record.kind === '罐时' &&
        record.unit === 'h' &&
        record.org === actual.org &&
        record.start === actual.start &&
        record.end === actual.end &&
        record.quantity === actual.quantity &&
        record.beneficiaries.length === 1 &&
        record.beneficiaries[0] === actual.order,
      '罐时基数须完整引用实际工单及实际设备时长'
    );
    check(
      source.version === actual.version &&
        source.fingerprint === actual.fingerprint &&
        source.equipment === actual.equipment,
      '罐时来源版本、复核内容或设备不一致'
    );
  }
  check(record.fingerprint === allocationRecordFingerprint(record), '原始记录内容、版本或附件已变化，请重新核对');
  return true;
}
export function captureAllocationRecordContract(input, context) {
  json(input);
  const record = copy(input);
  record.fingerprint = allocationRecordFingerprint(record);
  validateAllocationRecordContract(record, context);
  return record;
}
function validateExpenseContract(expense) {
  check(
    expense &&
      ['供应商发票', '内部成本', '批准预估', '零费用声明'].includes(expense.type) &&
      text(expense.basis) &&
      typeof expense.reference === 'string' &&
      Number.isSafeInteger(expense.pool) &&
      expense.pool >= 0,
    '费用来源类型、原依据或费用池分值不完整'
  );
  check((expense.pool === 0) === (expense.type === '零费用声明'), '零费用须独立声明且费用池明确为零');
  if (['供应商发票', '内部成本'].includes(expense.type)) check(text(expense.reference), '费用须明确来源单据');
}
export function allocationBasisContract({context, expense, records, shares}) {
  json({context, expense, records, shares});
  validateExpenseContract(expense);
  check(text(context.org) && Array.isArray(context.orders) && context.orders.length > 0, '请明确组织与受益工单');
  const orderIds = new Set();
  for (const order of context.orders) {
    check(
      text(order.id) && !orderIds.has(order.id) && order.org === context.org && order.released === true,
      '受益对象须为本组织已下达且不重复的工单'
    );
    orderIds.add(order.id);
  }
  check(
    Array.isArray(records) && records.length > 0 && Array.isArray(shares) && shares.length > 0,
    '请关联原始记录及明确受益份额'
  );
  const keys = new Set(),
    versions = new Set(),
    lineages = new Set();
  let comparable;
  for (const record of records) {
    validateAllocationRecordContract(record, context);
    const base = signature([record.identity, record.row]),
      lineage = sourceLineageKey(record);
    check(
      !versions.has(base) && !keys.has(recordKey(record)) && !lineages.has(lineage),
      '同一原始记录行或实际报工不能重复引用或并用多个版本'
    );
    versions.add(base);
    keys.add(recordKey(record));
    lineages.add(lineage);
    const unit = signature([record.kind, record.unit, record.basis]);
    check(!comparable || comparable === unit, '同一费用池基数必须同类、同单位且同口径；人时与罐时不能混加');
    comparable = unit;
  }
  const ids = new Set(),
    pairs = new Set(),
    totals = new Map(records.map(record => [recordKey(record), 0]));
  for (const share of shares) {
    check(text(share.id) && !ids.has(share.id), '受益份额标识不能为空或重复');
    ids.add(share.id);
    const key = signature([share.record, share.version, share.row]),
      record = records.find(row => recordKey(row) === key);
    check(
      record && orderIds.has(share.order) && record.beneficiaries.includes(share.order),
      '受益份额不属于所选原始记录版本或工单'
    );
    const pair = signature([key, share.order]);
    check(!pairs.has(pair), '同一记录与工单的份额不能重复引用');
    pairs.add(pair);
    number(share.quantity, '受益份额');
    totals.set(key, quantity(totals.get(key) + share.quantity));
  }
  for (const record of records)
    check(totals.get(recordKey(record)) <= record.quantity, '本费用池受益份额合计超过原始记录可分配基数');
  const lines = context.orders.map(order => {
    const assigned = shares.filter(share => share.order === order.id);
    check(assigned.length > 0, '每个受益工单须有明确基数来源，即使为零也须记录');
    return {
      object: order.id,
      driver: quantity(assigned.reduce((sum, row) => sum + row.quantity, 0)),
      kind: records[0].kind,
      unit: records[0].unit,
      basis: records[0].basis,
      shares: copy(assigned)
    };
  });
  const total = quantity(lines.reduce((sum, row) => sum + row.driver, 0));
  check(total > 0, '分配动因合计须大于零；零费用也不能虚填基数');
  // Same cent arithmetic, row order and last-row remainder as execute ALLOC (cost-allocation.mjs poolShares, WP-FIX
  // CST-08): no row is negative. The rounding difference is returned as a separate tail record (WP-FIX CST-02 / U28); it
  // is kept outside the fingerprinted body, so snapshots frozen before the tail record existed stay valid.
  const shares_ = poolShares(
    expense.pool,
    lines.map(line => line.driver)
  );
  lines.forEach((line, index) => {
    line.amount = shares_.amounts[index];
  });
  const body = {
    contractVersion: 1,
    context: copy(context),
    expense: copy(expense),
    records: copy(records),
    shares: copy(shares),
    lines,
    total,
    remaining: records.map(record => ({
      record: record.identity,
      version: record.recordVersion,
      row: record.row,
      quantity: quantity(record.quantity - totals.get(recordKey(record))),
      unit: record.unit
    }))
  };
  return {
    ...body,
    fingerprint: signature(body),
    tail: tailRecord(
      shares_.tail,
      lines.map(line => line.object)
    )
  };
}
const withoutTail = ({tail, ...snapshot}) => snapshot;
export function validateAllocationBasisContract(snapshot) {
  json(snapshot);
  check(snapshot?.contractVersion === 1, '分配基数冻结契约缺失');
  const expected = allocationBasisContract(snapshot);
  check(
    signature(withoutTail(snapshot)) === signature(withoutTail(expected)) &&
      (snapshot.tail === undefined || signature(snapshot.tail) === signature(expected.tail)),
    '分配依据、金额或派生基数已偏离完整冻结版本'
  );
  return true;
}
export function requireAllocationPreviewContract(saved, current) {
  validateAllocationBasisContract(saved);
  validateAllocationBasisContract(current);
  check(
    signature(withoutTail(saved)) === signature(withoutTail(current)),
    '原始记录、份额或费用已变化，请刷新试算；原输入保留'
  );
  return true;
}
function liveOrder(state, id, org) {
  const document = state.docs[id],
    work = state.workOrders[id];
  check(
    document && work && document.org === org && ['已批准', '已完成'].includes(document.status),
    '受益对象须为当前组织已下达的真实工单'
  );
  return {id, org, released: true};
}
function liveRecord(state, record) {
  const next = copy(record);
  delete next.fingerprint;
  if (next.source?.kind === 'execution') {
    const id = typeof next.source.document === 'string' ? next.source.document : next.source.document?.id,
      document = state.docs[id];
    check(document, '实际罐时来源单据不存在');
    const actual = executionTankBasisContract(document);
    next.source = {
      kind: 'execution',
      document: copy(document),
      version: actual.version,
      fingerprint: actual.fingerprint,
      equipment: actual.equipment
    };
  }
  return next;
}
export function resolveAllocationBasis(state, document, input = {}) {
  check(document?.code === 'ALLOC', '请选择费用分配单');
  const period = String(document.fields['期间'] || ''),
    orders = [...new Set((document.lines || []).map(row => String(row.object || '').trim()).filter(Boolean))].map(id =>
      liveOrder(state, id, document.org)
    );
  const context = {
    org: document.org,
    period,
    on:
      input.contractVersion === 1 && input.context?.on
        ? input.context.on
        : [document.date, state.accessDate].filter(Boolean).sort().at(-1),
    orders
  };
  const records = (input.records || []).map(record =>
    captureAllocationRecordContract(liveRecord(state, record), context)
  );
  const expense = {
    type: String(document.fields['费用来源类型'] || '').trim(),
    reference: String(document.fields['来源单据'] || '').trim(),
    basis: String(document.fields['来源事件'] || '').trim(),
    pool: Math.round(Number(document.fields['费用池'] || 0) * 100)
  };
  return allocationBasisContract({context, expense, records, shares: copy(input.shares || [])});
}
export function requireAllocationBasis(state, document) {
  check(
    document.allocationBasisContractVersion === 1 && document.allocationBasis,
    '费用分配须先关联原始工时、罐时或分表证据并完成试算'
  );
  const current = resolveAllocationBasis(state, document, document.allocationBasis);
  requireAllocationPreviewContract(document.allocationBasis, current);
  const currentOn = [document.date, state.accessDate].filter(Boolean).sort().at(-1);
  for (const record of document.allocationBasis.records) {
    check(
      record.effective <= currentOn && (!record.ended || currentOn < record.ended),
      '原始记录版本在当前业务日期尚未生效或已失效'
    );
  }
  if (!['草稿', '已退回'].includes(document.status))
    check(
      document.snapshot?.allocationBasisContractVersion === 1 &&
        document.snapshot.allocationBasis &&
        JSON.stringify(document.snapshot.allocationBasis) === JSON.stringify(document.allocationBasis),
      '费用分配依据已偏离送审冻结版本，须退回重审'
    );
  check(
    document.lines.length === current.lines.length &&
      document.lines.every(line => {
        const row = current.lines.find(item => item.object === line.object);
        return (
          row &&
          quantity(Number(line.driver)) === row.driver &&
          Math.round(Number(line.amount || 0) * 100) === row.amount
        );
      }),
    '分配行基数或金额已偏离冻结试算'
  );
  return current;
}
export function allocationBasisAction(state, id, payload, user) {
  const s = copy(state),
    d = s.docs[id];
  check(d?.code === 'ALLOC', '费用分配单不存在');
  user = requireAccess(s, user, 'save', d, 'ALLOC');
  check(user.id === d.maker && user.role === '经办员', '仅本单制单经办人可维护分配基数');
  check(['草稿', '已退回'].includes(d.status), '仅草稿或退回单可维护分配基数');
  const requestId = String(payload.requestId || '').trim();
  check(requestId, '分配基数操作缺少请求标识');
  const fingerprint = signature({records: payload.records, shares: payload.shares});
  d.allocationBasisRequests ||= {};
  if (d.allocationBasisRequests[requestId]) {
    check(d.allocationBasisRequests[requestId] === fingerprint, '同一分配基数操作标识对应不同内容');
    return state;
  }
  const snapshot = resolveAllocationBasis(s, d, payload);
  check(snapshot.lines.length === d.lines.length, '试算受益工单与分配明细不一致');
  for (const line of d.lines) {
    const row = snapshot.lines.find(item => item.object === line.object);
    check(row, '分配明细存在未提供基数的工单');
    line.driver = row.driver;
    line.amount = row.amount / 100;
  }
  d.allocationBasisContractVersion = 1;
  d.allocationBasis = snapshot;
  d.allocationBasisRequests[requestId] = fingerprint;
  s.documentContractRegistry ??= {};
  s.documentContractRegistry.allocationBasis ??= {};
  s.documentContractRegistry.allocationBasis[d.id] = 1;
  audit(
    s,
    d.id,
    user,
    '校验费用分配原始基数',
    `${snapshot.records.length} 条原始记录 · ${snapshot.total} ${snapshot.lines[0]?.unit || ''} · ${(snapshot.expense.pool / 100).toFixed(2)} 元`
  );
  s.revision++;
  return s;
}
