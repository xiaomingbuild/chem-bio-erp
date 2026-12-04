import {copy, requireThat as check, validDate, cents} from './core.mjs';
import {users, prepaymentRoom} from './context.mjs';
import {requireAccess, captureOwnership} from './authorization.mjs';
import {createPayment, allocateIncoming, fundBalance} from './treasury.mjs';
import {stableConfigurationValue as fingerprint} from './configuration-rules.mjs';
import {resolvePartnerReference, samePartnerReference} from './partner-identity.mjs';
export const openingObligationKinds = ['往来占用', '接口未清'];
export const openingOccupationKinds = ['应付付款', '采购预付', '客户退款', '预收保障'];
export const openingObligationColumns = [
  ['externalSystem', '原系统'],
  ['externalId', '原指令或事件标识'],
  ['occupationKind', '占用类型'],
  ['balanceKey', '原往来明细号'],
  ['sourceDocument', '关联原业务对象'],
  ['legacyStatus', '原未清状态'],
  ['statusVersion', '原状态版本'],
  ['statusEvidence', '原状态依据'],
  ['makerName', '原经办身份'],
  ['makerId', '经办人映射'],
  ['makerMapping', '经办身份映射依据'],
  ['reviewerName', '原批准身份'],
  ['reviewerId', '批准人映射'],
  ['reviewerMapping', '批准身份映射依据'],
  ['approvedDate', '原批准日期'],
  ['approvalEvidence', '原批准凭据'],
  ['sendId', '原发送标识'],
  ['sendDate', '原发送日期'],
  ['receiptVersion', '原回执版本'],
  ['eventSnapshot', '原事件导出快照'],
  ['eventFingerprint', '原固定内容校验'],
  ['objectVersion', '原对象版本'],
  ['deliveryAttempts', '原投递次数']
];
const label = Object.fromEntries(openingObligationColumns),
  day = value => validDate(value),
  nonempty = value => typeof value === 'string' && !!value.trim();
const internalId = (job, r) => 'OPEN-' + encodeURIComponent(job.org) + '-' + r.kind + '-' + encodeURIComponent(r.key);
const own = (s, u, action, r) => requireAccess(s, u, action, r, 'MIG');
export function normalizeOpeningObligation(s, job, raw) {
  const row = {kind: raw.kind, key: String(raw.key || '').trim(), org: job.org, currency: 'CNY'},
    errors = [];
  const fail = (field, message) => errors.push({field, message});
  const need = key => {
    row[key] = String(raw[key] ?? '').trim();
    if (!row[key])
      fail(
        key,
        '请填写' +
          (label[key] || {key: '原系统明细号', reason: '迁移依据', date: '原业务日期', amount: '占用金额'}[key] || key)
      );
    return row[key];
  };
  const date = key => {
    try {
      row[key] = day(need(key));
      if (row[key] > job.cutoff) fail(key, '原事实日期不能晚于期初截止日');
    } catch (e) {
      fail(key, e.message);
    }
  };
  const integer = (key, min) => {
    const text = need(key);
    row[key] = Number(text);
    if (!/^\d+$/.test(text) || !Number.isSafeInteger(row[key]) || row[key] < min)
      fail(key, (label[key] || key) + '须为不小于' + min + '的整数');
  };
  for (const key of ['key', 'externalSystem', 'externalId', 'reason', 'legacyStatus', 'statusEvidence']) need(key);
  date('date');
  integer('statusVersion', 1);
  if (raw.currency && raw.currency !== 'CNY') fail('currency', '期初占用仅承接已核对CNY金额，不能自动换汇');
  if (row.kind === '接口未清') {
    need('sourceDocument');
    integer('objectVersion', 1);
    integer('deliveryAttempts', 1);
    need('sendId');
    date('sendDate');
    if (row.sendDate < row.date) fail('sendDate', '原发送日期不能早于原事件日期');
    need('eventSnapshot');
    need('eventFingerprint');
    if (row.legacyStatus !== '结果未知') fail('legacyStatus', '接口未清只承接原结果未知事项；不伪造已发送或成功结果');
    try {
      const payload = JSON.parse(row.eventSnapshot);
      check(payload && typeof payload === 'object' && !Array.isArray(payload), '原导出快照须为业务对象');
      check(
        payload.id === row.sourceDocument && payload.org === job.org && payload.version === row.objectVersion,
        '原快照对象、组织或版本与映射不一致'
      );
      check(
        nonempty(payload.code) &&
          nonempty(payload.status) &&
          payload.fields &&
          typeof payload.fields === 'object' &&
          !Array.isArray(payload.fields) &&
          Array.isArray(payload.lines),
        '原快照缺少业务类型、状态、字段或行明细'
      );
      day(payload.date);
      check(payload.date <= row.date, '原事件日期不能早于原业务日期');
      check(row.eventFingerprint === JSON.stringify(payload), '原事件固定内容校验与导出快照不一致');
      row.payload = payload;
    } catch (e) {
      fail('eventSnapshot', e.message);
    }
    return {row, errors};
  }
  for (const key of ['supplier', 'customer']) if (raw[key]) row[key] = String(raw[key]).trim();
  const partyField = row.supplier ? 'supplier' : row.customer ? 'customer' : null;
  if (partyField)
    try {
      const role = partyField === 'supplier' ? '供应商' : '客户',
        reference = resolvePartnerReference(s, {org: job.org, name: row[partyField], role});
      Object.assign(row, {
        partnerId: reference.partnerId,
        partnerRole: reference.role,
        partnerRoleVersion: reference.roleVersion,
        partnerNameSnapshot: reference.nameSnapshot,
        creditCodeSnapshot: reference.creditCodeSnapshot,
        partnerReferenceVersion: 1,
        partnerReference: copy(reference)
      });
    } catch (e) {
      fail(partyField, e.message);
    }
  need('occupationKind');
  if (!openingOccupationKinds.includes(row.occupationKind)) fail('occupationKind', '请选择已支持的四类原占用');
  try {
    row.amount = cents(raw.amount);
    check(row.amount > 0, '占用金额须大于零');
  } catch (e) {
    row.amount = 0;
    fail('amount', e.message);
  }
  if (row.occupationKind === '采购预付') need('sourceDocument');
  else need('balanceKey');
  if (row.occupationKind === '预收保障') {
    need('sourceDocument');
    if (row.legacyStatus !== '未核销保障') fail('legacyStatus', '只能迁移尚未核销的预收保障，不重复导入已核销事实');
    return {row, errors};
  }
  for (const key of ['makerName', 'makerId', 'makerMapping']) need(key);
  if (!users.some(u => u.id === row.makerId)) fail('makerId', '原经办须有真实当前人员映射');
  integer('receiptVersion', 0);
  if (!['待审核', '已批准', '已发送', '结果未知'].includes(row.legacyStatus))
    fail('legacyStatus', '请选择原未清付款状态，成功或已关闭不能再作为占用迁入');
  if (row.legacyStatus === '待审核') {
    if (
      raw.reviewerName ||
      raw.reviewerId ||
      raw.reviewerMapping ||
      raw.approvedDate ||
      raw.approvalEvidence ||
      raw.sendId ||
      raw.sendDate ||
      row.receiptVersion
    )
      fail('legacyStatus', '原待审核不能有已批准、已发送或回执事实');
  } else {
    for (const key of ['reviewerName', 'reviewerId', 'reviewerMapping', 'approvalEvidence']) need(key);
    date('approvedDate');
    if (
      !users.some(u => u.id === row.reviewerId) ||
      row.reviewerId === row.makerId ||
      row.reviewerName === row.makerName
    )
      fail('reviewerId', '原经办与批准身份须不同且映射真实不同人员，不能用迁移审核替代');
    if (row.approvedDate < row.date) fail('approvedDate', '原批准不能早于原经办日期');
    if (['已发送', '结果未知'].includes(row.legacyStatus)) {
      need('sendId');
      date('sendDate');
      if (row.sendDate < row.approvedDate) fail('sendDate', '原发送不能早于原批准日期');
    } else if (raw.sendId || raw.sendDate || row.receiptVersion)
      fail('legacyStatus', '原已批准未发送不能有发送或回执事实');
  }
  return {row, errors};
}
function rawPayload(raw) {
  try {
    return typeof raw.eventSnapshot === 'string' ? JSON.parse(raw.eventSnapshot) : raw.payload;
  } catch {
    return null;
  }
}
export function requireOpeningObligationAccess(s, job, user, action) {
  const history = (job.history || []).flatMap(h => [h.before, h.after].flat().filter(Boolean)),
    ownership = [];
  for (const row of [
    ...(job.lines || []),
    ...(job.reference || []),
    ...(job.originalLines || []),
    ...(job.originalReference || []),
    ...history
  ]) {
    if (!openingObligationKinds.includes(row.kind)) continue;
    const payload = rawPayload(row);
    if (payload) {
      const record = {org: job.org, payload};
      own(s, user, action, record);
      ownership.push(record);
    }
    if (row.sourceDocument && s.docs[row.sourceDocument]) own(s, user, action, s.docs[row.sourceDocument]);
    for (const original of (s.importRows || []).filter(
      r => r.org === job.org && r.key === row.balanceKey && ['应付', '预收'].includes(r.kind)
    ))
      own(s, user, action, original);
  }
  return captureOwnership(s, {org: job.org, inputs: ownership});
}
function prepareBalances(s, job, rows) {
  const date = job.period + '-01';
  for (const row of rows) {
    const id = internalId(job, row),
      partner = row.partnerId
        ? {
            partnerId: row.partnerId,
            partnerRole: row.partnerRole,
            partnerRoleVersion: row.partnerRoleVersion,
            partnerNameSnapshot: row.partnerNameSnapshot,
            creditCodeSnapshot: row.creditCodeSnapshot,
            partnerReferenceVersion: 1,
            partnerReference: copy(row.partnerReference)
          }
        : {},
      common = {
        id,
        source: id + '-SOURCE',
        org: job.org,
        date,
        legacyDate: row.date,
        legacyKey: row.key,
        importJob: job.id,
        currency: 'CNY',
        ...partner
      };
    if (row.kind === '应付' && !s.payables.some(r => r.id === id))
      s.payables.push({
        ...common,
        supplier: row.supplier,
        amount: row.amount,
        open: row.amount,
        due: row.due,
        type: '期初未清'
      });
    if (row.kind === '预收' && !s.funds.some(r => r.id === id))
      s.funds.push({
        ...common,
        customer: row.customer,
        amount: row.amount,
        allocated: 0,
        refunded: 0,
        status: '期初未清',
        version: 1
      });
  }
}
function originalBalance(s, job, rows, row) {
  const kind = row.occupationKind === '应付付款' ? '应付' : '预收',
    collection = kind === '应付' ? s.payables : s.funds;
  const supplied = rows.filter(r => r.kind === kind && r.key === row.balanceKey),
    past = (s.importRows || []).filter(
      r => r.kind === kind && r.org === job.org && r.key === row.balanceKey && r.job !== job.id
    );
  check(supplied.length + past.length === 1, '原往来明细号必须唯一关联本批或已导入的' + kind + '来源');
  const id = supplied[0] ? internalId(job, supplied[0]) : past[0].importedId,
    target = collection.find(r => r.id === id);
  check(target && target.org === job.org, '原往来余额尚未映射或组织不符');
  check(
    !row.supplier || samePartnerReference(row, target, {leftName: row.supplier, rightName: target.supplier}),
    '原占用供应商与原往来不一致'
  );
  check(
    !row.customer || samePartnerReference(row, target, {leftName: row.customer, rightName: target.customer}),
    '原占用客户与原往来不一致'
  );
  check(!target.currency || target.currency === 'CNY', '原往来币种不符，不能按人民币占用');
  check((target.legacyDate || target.date) <= row.date, '原占用日期不能早于原往来来源日期');
  return target;
}
function originalDocument(s, job, row, types) {
  const d = s.docs[row.sourceDocument];
  check(d && types.includes(d.code) && d.org === job.org, '原关联业务对象尚未映射或类型、组织不符');
  check(['已批准', '已完成'].includes(d.status), '原关联业务对象没有有效批准');
  check(
    !row.supplier ||
      samePartnerReference(row, d, {leftName: row.supplier, rightName: d.fields['供应商'] || d.fields['客商']}),
    '原占用供应商与原关联单据不一致'
  );
  check(
    !row.customer || samePartnerReference(row, d, {leftName: row.customer, rightName: d.fields['客户']}),
    '原占用客户与原关联单据不一致'
  );
  check(d.date <= job.cutoff && d.date <= row.date, '原关联单据日期晚于原占用日期，不能补造历史关联');
  check(!d.fields['币种'] || d.fields['币种'] === 'CNY', '原关联业务币种不符');
  return d;
}
function ensureIdentity(s, job, row) {
  const all = (s.importRows || []).filter(
    r =>
      openingObligationKinds.includes(r.kind) &&
      r.externalSystem === row.externalSystem &&
      r.externalId === row.externalId
  );
  check(!all.length, '原系统指令或事件已承接，不能跨批重复占用或回放');
  check(
    !(s.paymentInstructions || []).some(i => i.number === row.externalId || i.id === row.externalId),
    '原指令标识已存在，不能重新生成'
  );
  check(
    !(s.allocations || []).some(
      a =>
        a.source === row.externalId ||
        (a.legacy?.externalSystem === row.externalSystem && a.legacy.externalId === row.externalId)
    ),
    '原分配来源已经占用，不能重复迁入'
  );
  check(!(s.interfaceEvents || []).some(e => e.id === row.externalId), '原接口事件标识已存在，不能重新生成');
  if (row.sendId)
    check(
      !(s.paymentInstructions || []).some(
        i => i.legacy?.sendId === row.sendId && i.legacy.externalSystem === row.externalSystem
      ),
      '原发送标识已经承接'
    );
}
function applyObligation(s, job, rows, row) {
  ensureIdentity(s, job, row);
  const importedId = internalId(job, row),
    provenance = {
      job: job.id,
      reviewer: job.reviewer,
      executor: job.executor,
      originalSystem: row.externalSystem,
      originalId: row.externalId
    };
  if (row.kind === '接口未清') {
    check(row.payload && row.eventFingerprint === JSON.stringify(row.payload), '缺少可核对的原事件快照');
    const event = {
      id: row.externalId,
      object: row.payload.id,
      source: row.payload.id,
      org: job.org,
      objectVersion: row.objectVersion,
      payload: copy(row.payload),
      fingerprint: row.eventFingerprint,
      status: '结果未知',
      attempts: row.deliveryAttempts,
      history: [],
      createdAt: row.date,
      error: '期初迁入原未知事项，需具名查证；迁移没有重新发送',
      legacy: copy(row),
      importJob: job.id,
      importSource: importedId + '-SOURCE',
      migration: provenance
    };
    event.ownershipEvidence = captureOwnership(s, event);
    s.interfaceEvents.push(event);
    return {id: event.id, kind: row.kind, status: event.status, amount: 0, source: row.payload.id};
  }
  for (const previous of (s.importRows || []).filter(
    r => r.kind === '往来占用' && r.externalSystem === row.externalSystem
  ))
    assertIdentityMapping(previous, row);
  const date = job.period + '-01';
  let target, source;
  if (row.occupationKind === '采购预付') source = originalDocument(s, job, row, ['PO', 'CTR']);
  else target = originalBalance(s, job, rows, row);
  if (row.occupationKind === '预收保障') {
    source = originalDocument(s, job, row, ['SO']);
    check(
      samePartnerReference(target, source, {leftName: target.customer, rightName: source.fields['客户']}),
      '原到账客户与销售订单不一致'
    );
    const allocation = allocateIncoming(s, {
      fund: target.id,
      order: source.id,
      amount: row.amount,
      source: importedId + '-SOURCE',
      fundVersion: target.version || 1,
      orderVersion: source.version
    });
    allocation.legacy = copy(row);
    allocation.importJob = job.id;
    allocation.migration = provenance;
    return {
      id: allocation.id,
      kind: row.occupationKind,
      status: '未核销保障',
      amount: row.amount,
      balance: target.id,
      source: source.id
    };
  }
  const party = source ? source.fields['供应商'] || source.fields['客商'] : target.supplier || target.customer;
  // Historical obligations are not new bank submissions. Preserve every unknown
  // instruction, including its reservation, while validating the imported balance.
  const unknown = (s.paymentInstructions || []).filter(i => i.status === '结果未知'),
    statuses = unknown.map(i => i.status);
  let instruction;
  try {
    for (const i of unknown) i.status = '待审核';
    instruction = createPayment(
      s,
      {
        number: row.externalId,
        source: importedId + '-SOURCE',
        kind: row.occupationKind === '采购预付' ? '预付' : row.occupationKind === '客户退款' ? '退款' : '付款',
        party,
        amount: row.amount,
        org: job.org,
        date,
        allocations: row.occupationKind === '应付付款' ? [{payable: target.id, amount: row.amount}] : [],
        fund: row.occupationKind === '客户退款' ? target.id : undefined,
        prepaymentSource: source?.id,
        reason: row.reason,
        evidence: row.reason
      },
      {id: row.makerId}
    );
  } finally {
    unknown.forEach((i, index) => {
      i.status = statuses[index];
    });
  }
  instruction.status = row.legacyStatus;
  instruction.version = row.statusVersion;
  instruction.bankVersion = row.receiptVersion;
  instruction.legacy = copy(row);
  instruction.importJob = job.id;
  instruction.migration = provenance;
  if (row.legacyStatus !== '待审核') instruction.reviewer = row.reviewerId;
  instruction.ownershipEvidence = captureOwnership(s, {...instruction, payload: target || source});
  const mappings = [instruction.cashFlowMapping, ...instruction.allocations.map(a => a.cashFlowMapping)].filter(
    Boolean
  );
  const configuration = {
    accountVersion: instruction.accountVersion,
    mappings: mappings.map(m => ({...m, content: s.configuration.find(c => c.id === m.cashFlowRule)?.content}))
  };
  return {
    id: instruction.id,
    kind: row.occupationKind,
    status: instruction.status,
    amount: row.amount,
    balance: target?.id,
    source: source?.id,
    configuration
  };
}
function assertIdentityMapping(a, b) {
  for (const roleA of ['maker', 'reviewer'])
    for (const roleB of ['maker', 'reviewer'])
      if (a[roleA + 'Name'] && a[roleA + 'Name'] === b[roleB + 'Name'])
        check(a[roleA + 'Id'] === b[roleB + 'Id'], '同一原身份不能映射不同当前人员');
}
function sourceBasis(s, job, rows) {
  const targets = rows.filter(r => openingObligationKinds.includes(r.kind)),
    balanceIds = new Set(),
    sourceIds = new Set();
  for (const row of targets) {
    if (row.kind === '接口未清') continue;
    if (row.occupationKind !== '采购预付') balanceIds.add(originalBalance(s, job, rows, row).id);
    if (row.sourceDocument) sourceIds.add(row.sourceDocument);
  }
  const balances = [...s.payables, ...s.funds]
    .filter(r => balanceIds.has(r.id))
    .map(r => ({
      id: r.id,
      org: r.org,
      party: r.supplier || r.customer,
      date: r.date,
      amount: r.amount,
      open: r.open,
      allocated: r.allocated,
      refunded: r.refunded,
      retained: r.retained,
      version: r.version || 1,
      currency: r.currency || 'CNY'
    }));
  const documents = [...sourceIds].map(id => {
    const d = s.docs[id];
    check(d, '原关联业务对象不存在');
    return {
      id,
      org: d.org,
      version: d.version,
      status: d.status,
      date: d.date,
      fields: d.fields,
      lines: d.lines,
      pre: d.pre,
      credit: d.credit,
      commitment: d.commitment
    };
  });
  const payments = s.paymentInstructions.filter(
    i =>
      i.allocations?.some(a => balanceIds.has(a.payable)) ||
      balanceIds.has(i.fund) ||
      sourceIds.has(i.prepaymentSource) ||
      sourceIds.has(s.docs[i.source]?.fields?.['来源单'])
  );
  const allocations = s.allocations.filter(a => balanceIds.has(a.fund) || sourceIds.has(a.order));
  const advances = [...sourceIds]
    .filter(id => ['PO', 'CTR'].includes(s.docs[id]?.code))
    .map(id => {
      const d = s.docs[id],
        room = prepaymentRoom(s, {
          source: id,
          supplier: d.fields['供应商'] || d.fields['客商'],
          org: job.org,
          partnerId: d.partnerId
        });
      return {id, invoiced: room.invoiced, prepaid: room.prepaid, unpaid: room.unpaid};
    });
  return fingerprint({balances, documents, payments, allocations, advances, inputs: targets});
}
export function previewOpeningObligations(state, job, rows) {
  let s = copy(state);
  prepareBalances(s, job, rows);
  const targets = rows.filter(r => openingObligationKinds.includes(r.kind)),
    checks = [],
    results = [];
  let basis;
  const add = (key, ok, message) => checks.push({key, ok, message});
  try {
    basis = sourceBasis(s, job, rows);
  } catch (e) {
    add('占用关联来源', false, e.message);
  }
  const identities = new Set(),
    externalIds = new Set(),
    sends = new Set();
  for (const row of targets) {
    const key = row.externalSystem + '|' + row.externalId;
    if (identities.has(key) || externalIds.has(row.externalId)) {
      add(row.key, false, '同批原系统指令或事件重复');
      continue;
    }
    identities.add(key);
    externalIds.add(row.externalId);
    if (row.sendId) {
      const send = row.externalSystem + '|' + row.sendId;
      if (sends.has(send)) {
        add(row.key, false, '同批原发送标识重复');
        continue;
      }
      sends.add(send);
    }
    const candidate = copy(s);
    try {
      for (const previous of targets.filter(
        p => p !== row && p.kind === '往来占用' && p.externalSystem === row.externalSystem
      ))
        assertIdentityMapping(previous, row);
      const result = applyObligation(candidate, job, rows, row);
      s = candidate;
      results.push(result);
      add(row.key, true, '原来源与可用余额一致');
    } catch (e) {
      add(row.key, false, e.message);
    }
  }
  return {
    basis: fingerprint({source: basis, configuration: results.map(r => r.configuration)}),
    checks,
    results,
    ok: checks.every(c => c.ok)
  };
}
export function openingObligationChecks(s, job, rows) {
  return previewOpeningObligations(s, job, rows).checks;
}
export function commitOpeningObligations(s, job, rows, user) {
  for (const row of rows.filter(r => openingObligationKinds.includes(r.kind))) {
    const result = applyObligation(s, {...job, executor: user.id}, rows, row),
      record = {
        ...copy(row),
        id: internalId(job, row) + '-SOURCE',
        job: job.id,
        cutoff: job.cutoff,
        importedId: result.id,
        result
      };
    record.ownershipEvidence = captureOwnership(
      s,
      row.payload
        ? {org: job.org, payload: row.payload}
        : s.paymentInstructions.find(i => i.id === result.id) || s.allocations.find(a => a.id === result.id)
    );
    s.importRows.push(record);
  }
}
