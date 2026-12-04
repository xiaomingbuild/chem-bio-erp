import {copy, nextId, quantity, requireThat as check, validDate} from './core.mjs';
import {inventoryStatus} from './inventory.mjs';
import {orderChildren, orderReservedQuantity} from './order-balance.mjs';

const liveStatus = status => !['草稿', '已退回', '已取消', '已作废'].includes(status);
const approvedStatus = status => ['待审核', '已批准', '已完成', '在途', '部分接收'].includes(status);
const stable = value => JSON.stringify(value);
const businessDate = (s, d) => s.accessDate || d.date;

function demandRows(d) {
  return (d.lines || []).map(line => ({
    line: line.id,
    item: line.item,
    qty: quantity(Number(line.qty || 0) * (Number(line.unitFactor) || 1))
  }));
}

export function mrpPlanInput(d) {
  return {
    plan: d.id,
    org: d.org,
    date: d.date,
    fields: Object.fromEntries(
      ['产品', '计划数量', '交期', '需求来源', '配方版本', '生产路线', '设备', '开始时间', '结束时间'].map(key => [
        key,
        d.fields?.[key] ?? ''
      ])
    ),
    lines: demandRows(d),
    demandSnapshot: d.demandSnapshot ? copy(d.demandSnapshot) : null,
    demandAllocations: copy(d.demandAllocations || [])
  };
}

export function mrpPlanFingerprint(d) {
  return stable(mrpPlanInput(d));
}

function reservedByOthers(s, supply, plan) {
  return quantity(
    (s.mrpReservations || [])
      .filter(row => row.active && row.supply === supply && row.plan !== plan)
      .reduce((sum, row) => sum + Number(row.qty || 0), 0)
  );
}

function inventorySupplies(s, d, items) {
  return (s.batches || [])
    .filter(batch => batch.org === d.org && (batch.owner || '本法人') === '本法人' && items.has(batch.item))
    .map(batch => {
      const status = inventoryStatus(s, batch, undefined, businessDate(s, d));
      const occupied = reservedByOthers(s, 'BATCH:' + batch.id, d.id);
      return {
        kind: 'inventory',
        id: 'BATCH:' + batch.id,
        source: batch.id,
        item: batch.item,
        qty: quantity(Math.max(0, status.available - occupied)),
        baseAvailable: quantity(status.available),
        occupied,
        quality: batch.quality || '',
        location: batch.location || '',
        reportVersion: batch.reportVersion || null
      };
    })
    .sort((a, b) => a.id.localeCompare(b.id));
}

function linkedPurchaseSupplies(s, d, items) {
  const requests = Object.values(s.docs || {}).filter(
    row => row.code === 'PR' && row.source === d.id && liveStatus(row.status)
  );
  const rows = [];
  for (const request of requests) {
    const orders = Object.values(s.docs || {}).filter(
      row => row.code === 'PO' && row.source === request.id && liveStatus(row.status)
    );
    const sources = orders.length ? orders : [request];
    for (const source of sources) {
      if (!approvedStatus(source.status)) continue;
      for (const line of source.lines || []) {
        if (!items.has(line.item)) continue;
        const id = `${source.code}:${source.id}:${line.id}`,
          occupied = reservedByOthers(s, id, d.id),
          ordered = quantity(Number(line.qty || 0) * (Number(line.unitFactor) || 1), 0),
          received =
            source.code === 'PO'
              ? quantity(
                  orderChildren(s, source)
                    .filter(child => child.status === '已完成')
                    .reduce((sum, child) => sum + orderReservedQuantity(s, source, child, line), 0)
                )
              : 0,
          base = quantity(Math.max(0, ordered - received));
        rows.push({
          kind: source.code === 'PO' ? 'purchaseOrder' : 'purchaseRequest',
          id,
          source: source.id,
          line: line.id,
          item: line.item,
          qty: quantity(Math.max(0, base - occupied)),
          baseAvailable: base,
          ordered,
          received,
          occupied,
          status: source.status
        });
      }
    }
  }
  return rows.sort((a, b) => a.id.localeCompare(b.id));
}

function transferSupplies(s, d, items) {
  return Object.values(s.docs || {})
    .filter(
      row =>
        row.code === 'MOV' &&
        ['已批准', '已完成', '在途', '部分接收'].includes(row.status) &&
        row.org === d.org &&
        (row.mrpPlan === d.id || row.fields?.['生产计划'] === d.id)
    )
    .flatMap(source =>
      (source.lines || [])
        .filter(line => items.has(line.item))
        .map(line => {
          const id = `MOV:${source.id}:${line.id}`,
            occupied = reservedByOthers(s, id, d.id),
            base = quantity(Number(line.qty || 0) * (Number(line.unitFactor) || 1));
          return {
            kind: 'transfer',
            id,
            source: source.id,
            line: line.id,
            item: line.item,
            qty: quantity(Math.max(0, base - occupied)),
            baseAvailable: base,
            occupied,
            status: source.status
          };
        })
    )
    .sort((a, b) => a.id.localeCompare(b.id));
}

function approvedSupplies(s, d, items) {
  return (s.mrpSupplyApprovals || [])
    .filter(
      row =>
        row.org === d.org &&
        row.status === '已批准' &&
        (!row.plan || row.plan === d.id) &&
        items.has(row.item) &&
        (!row.validUntil || row.validUntil >= businessDate(s, d))
    )
    .map(row => {
      check(
        row.maker && row.approvedBy && row.maker !== row.approvedBy && String(row.approvalBasis || '').trim(),
        '批准供给缺少独立审批或批准依据'
      );
      const id = 'SUPPLY:' + row.id,
        occupied = reservedByOthers(s, id, d.id),
        base = quantity(row.qty);
      return {
        kind: 'approvedSupply',
        id,
        source: row.id,
        item: row.item,
        qty: quantity(Math.max(0, base - occupied)),
        baseAvailable: base,
        occupied,
        status: row.status,
        validUntil: row.validUntil || ''
      };
    })
    .sort((a, b) => a.id.localeCompare(b.id));
}

function approvedExceptions(s, d) {
  const fingerprint = mrpPlanFingerprint(d),
    on = businessDate(s, d);
  return (s.mrpExceptions || [])
    .filter(
      row =>
        row.plan === d.id &&
        row.org === d.org &&
        row.status === '已批准' &&
        row.validUntil >= on &&
        row.planFingerprint === fingerprint
    )
    .flatMap(row =>
      row.scope.map(scope => ({
        kind: 'exception',
        id: `EXCEPTION:${row.id}:${scope.line}`,
        source: row.id,
        line: scope.line,
        item: scope.item,
        qty: quantity(scope.qty),
        baseAvailable: quantity(scope.qty),
        occupied: 0,
        status: row.status,
        validUntil: row.validUntil,
        approvedBy: row.approvedBy,
        impact: row.impact
      }))
    );
}

function substitutionSupplies(s, d, shortageItems) {
  const on = businessDate(s, d),
    rows = [];
  for (const version of (s.mrpSubstitutionVersions || []).filter(
    row =>
      row.org === d.org &&
      (!row.plan || row.plan === d.id) &&
      row.status === '已批准' &&
      row.effective <= on &&
      (!row.expires || row.expires >= on) &&
      shortageItems.has(row.forItem)
  )) {
    check(
      version.approvedBy &&
        version.maker &&
        version.approvedBy !== version.maker &&
        String(version.approvalBasis || '').trim(),
      '替代料版本缺少独立批准或批准依据'
    );
    const factor = Number(version.factor || 1);
    check(Number.isFinite(factor) && factor > 0, '替代料换算比例无效');
    for (const supply of inventorySupplies(s, d, new Set([version.item]))) {
      rows.push({
        ...supply,
        kind: 'substitution',
        id: `SUB:${version.id}:${supply.source}`,
        reservationSupply: supply.id,
        source: supply.source,
        item: version.forItem,
        substituteItem: version.item,
        substitution: version.id,
        factor,
        physicalQty: supply.qty,
        qty: quantity(supply.qty / factor),
        baseAvailable: quantity(supply.baseAvailable / factor)
      });
    }
  }
  return rows.sort((a, b) => a.id.localeCompare(b.id));
}

export function mrpSupplySnapshot(s, d) {
  const items = new Set(demandRows(d).map(row => row.item));
  const exact = [
    ...inventorySupplies(s, d, items),
    ...linkedPurchaseSupplies(s, d, items),
    ...transferSupplies(s, d, items),
    ...approvedSupplies(s, d, items),
    ...approvedExceptions(s, d)
  ];
  const substitutions = substitutionSupplies(s, d, items);
  return [...exact, ...substitutions].map(copy);
}

function allocateRun(d, supplies) {
  const physicalBalances = new Map();
  for (const supply of supplies) {
    const key = supply.reservationSupply || supply.id,
      physical = supply.kind === 'substitution' ? supply.physicalQty : supply.qty;
    physicalBalances.set(key, Math.max(physicalBalances.get(key) || 0, physical));
  }
  return demandRows(d).map(row => {
    let remaining = row.qty;
    const allocations = [];
    for (const supply of supplies.filter(
      source =>
        source.item === row.item &&
        (source.line === undefined || source.kind !== 'exception' || source.line === row.line)
    )) {
      const reservationSupply = supply.reservationSupply || supply.id,
        factor = supply.kind === 'substitution' ? supply.factor : 1,
        physicalAvailable = physicalBalances.get(reservationSupply) || 0,
        available = quantity(physicalAvailable / factor),
        take = quantity(Math.min(available, remaining));
      if (take <= 0) continue;
      const reservedQty = quantity(take * factor);
      allocations.push({
        kind: supply.kind,
        supply: supply.id,
        reservationSupply,
        source: supply.source,
        qty: take,
        reservedQty,
        ...(supply.substitution
          ? {substitution: supply.substitution, substituteItem: supply.substituteItem, factor: supply.factor}
          : {}),
        ...(supply.approvedBy
          ? {approvedBy: supply.approvedBy, validUntil: supply.validUntil, impact: supply.impact}
          : {})
      });
      physicalBalances.set(reservationSupply, quantity(physicalAvailable - reservedQty));
      remaining = quantity(remaining - take);
      if (remaining <= 0) break;
    }
    return {...row, covered: quantity(row.qty - remaining), uncovered: remaining, allocations};
  });
}

function integrityOf(run) {
  const value = copy(run);
  delete value.integrity;
  return stable(value);
}

export function calculateMrpRun(s, d, user) {
  check(d.code === 'PLAN' && ['草稿', '已退回'].includes(d.status), '只有草稿或退回的生产计划可以重新测算');
  const planInput = mrpPlanInput(d),
    supplies = mrpSupplySnapshot(s, d),
    shortages = allocateRun(d, supplies);
  check(shortages.length && shortages.every(row => row.item && row.qty > 0), '计划物料需求须完整且大于零');
  const sequence = (s.mrpRuns || []).filter(row => row.plan === d.id).length + 1;
  const run = {
    id: nextId(s, 'MRPRUN'),
    version: sequence,
    plan: d.id,
    org: d.org,
    planVersion: d.version,
    resultDocumentVersion: d.version + 1,
    planInput,
    planFingerprint: stable(planInput),
    supplySnapshot: supplies,
    supplyFingerprint: stable(supplies),
    shortages,
    calculatedBy: user.id,
    calculatedAt: new Date().toISOString(),
    businessDate: businessDate(s, d),
    status: '有效'
  };
  run.integrity = integrityOf(run);
  s.mrpRuns.push(run);
  d.mrpRunId = run.id;
  d.mrp = shortages.map(row => ({
    line: row.line,
    item: row.item,
    demand: row.qty,
    available: row.covered,
    covered: row.covered,
    shortage: row.uncovered
  }));
  return run;
}

export function currentMrpRun(s, d) {
  return (s.mrpRuns || []).find(row => row.id === d.mrpRunId && row.plan === d.id);
}

export function requireCurrentMrpRun(s, d) {
  check(d.code === 'PLAN', 'MRP 运行仅适用于生产计划');
  const run = currentMrpRun(s, d);
  check(run, '生产计划尚未完成物料需求测算');
  check(run.integrity === integrityOf(run), 'MRP 运行记录已被改写，请重新测算');
  check(run.planFingerprint === mrpPlanFingerprint(d), '生产计划或需求来源已变化，旧 MRP 已失效，请重新测算');
  return run;
}

function sameAllocations(a, b) {
  return (
    stable(a.map(row => ({line: row.line, allocations: row.allocations}))) ===
    stable(b.map(row => ({line: row.line, allocations: row.allocations})))
  );
}
function supplyFact(row) {
  const value = copy(row);
  delete value.qty;
  delete value.occupied;
  delete value.physicalQty;
  return value;
}

export function requireMrpGate(s, d, {reserve = false} = {}) {
  check(d.code === 'PLAN', 'MRP 门禁仅适用于生产计划');
  const run = requireCurrentMrpRun(s, d);
  const supplies = mrpSupplySnapshot(s, d),
    editable = ['草稿', '已退回'].includes(d.status);
  let shortages = run.shortages;
  if (editable) {
    check(run.supplyFingerprint === stable(supplies), '库存、在途供给或已有占用已变化，旧 MRP 已失效，请重新测算');
    shortages = allocateRun(d, supplies);
    check(sameAllocations(run.shortages, shortages), 'MRP 供需分配已变化，请重新测算');
  } else {
    const current = new Map(supplies.map(row => [row.id, row]));
    for (const allocation of run.shortages.flatMap(row => row.allocations)) {
      const before = run.supplySnapshot.find(row => row.id === allocation.supply),
        after = current.get(allocation.supply);
      check(
        before && after && stable(supplyFact(before)) === stable(supplyFact(after)),
        '已锁定的 MRP 供给失效、数量质量变化或例外过期，请退回重新测算'
      );
    }
  }
  const uncovered = shortages.filter(row => row.uncovered > 0);
  check(!uncovered.length, '仍有未承接缺料：' + uncovered.map(row => `${row.item} ${row.uncovered} kg`).join('；'));
  if (!['草稿', '已退回'].includes(d.status) && d.snapshot?.mrpRunId)
    check(d.snapshot.mrpRunId === run.id, '当前 MRP 版本与送审快照不一致');
  if (reserve) {
    for (const row of s.mrpReservations.filter(entry => entry.plan === d.id && entry.active)) row.active = false;
    for (const shortage of shortages)
      for (const allocation of shortage.allocations.filter(row => row.kind !== 'exception'))
        s.mrpReservations.push({
          id: nextId(s, 'MRPRES'),
          plan: d.id,
          run: run.id,
          line: shortage.line,
          item: shortage.item,
          supply: allocation.reservationSupply || allocation.supply,
          allocationSupply: allocation.supply,
          source: allocation.source,
          kind: allocation.kind,
          qty: allocation.reservedQty ?? allocation.qty,
          demandQty: allocation.qty,
          active: true,
          reservedBy: d.maker,
          reservedOn: businessDate(s, d)
        });
    d.mrpGate = {
      run: run.id,
      reservations: s.mrpReservations
        .filter(row => row.plan === d.id && row.run === run.id && row.active)
        .map(row => row.id),
      checkedOn: businessDate(s, d)
    };
  } else if (['待审核', '已批准', '已完成'].includes(d.status)) {
    const expected = run.shortages.flatMap(row =>
      row.allocations.filter(allocation => allocation.kind !== 'exception')
    );
    const active = s.mrpReservations.filter(row => row.plan === d.id && row.run === run.id && row.active);
    const expectedRows = run.shortages
      .flatMap(shortage =>
        shortage.allocations
          .filter(allocation => allocation.kind !== 'exception')
          .map(allocation => ({
            line: shortage.line,
            item: shortage.item,
            supply: allocation.reservationSupply || allocation.supply,
            allocationSupply: allocation.supply,
            source: allocation.source,
            kind: allocation.kind,
            qty: allocation.reservedQty ?? allocation.qty,
            demandQty: allocation.qty
          }))
      )
      .sort((a, b) => stable(a).localeCompare(stable(b)));
    const activeRows = active
      .map(({line, item, supply, allocationSupply, source, kind, qty, demandQty}) => ({
        line,
        item,
        supply,
        allocationSupply,
        source,
        kind,
        qty,
        demandQty
      }))
      .sort((a, b) => stable(a).localeCompare(stable(b)));
    const frozenIds = [...(d.mrpGate?.reservations || [])].sort(),
      activeIds = active.map(row => row.id).sort();
    check(
      active.length === expected.length &&
        stable(activeRows) === stable(expectedRows) &&
        stable(activeIds) === stable(frozenIds),
      'MRP 供给占用已释放、替换或不完整，请退回重新测算送审'
    );
  }
  return run;
}

export function releaseMrpReservations(s, d, reason) {
  for (const row of (s.mrpReservations || []).filter(entry => entry.plan === d.id && entry.active)) {
    row.active = false;
    row.releasedOn = businessDate(s, d);
    row.releaseReason = reason;
  }
}

export function shortagePurchaseLines(run) {
  return run.shortages
    .filter(row => row.uncovered > 0)
    .map(row => ({id: row.line, item: row.item, qty: row.uncovered, unit: 'kg', sourceLine: row.line}));
}

export function requestMrpException(s, d, values, user) {
  const run = currentMrpRun(s, d);
  check(run && run.planFingerprint === mrpPlanFingerprint(d), '请先按当前计划完成 MRP 测算');
  const requestId = String(values.requestId || '').trim(),
    reason = String(values.reason || '').trim(),
    impact = String(values.impact || '').trim(),
    validUntil = validDate(values.validUntil);
  check(requestId, '缺料例外申请缺少请求标识');
  check(reason, '请填写缺料例外申请依据');
  check(impact, '请填写缺料例外影响说明');
  check(validUntil >= businessDate(s, d), '缺料例外有效期不能早于当前业务日期');
  const prior = s.mrpExceptions.find(row => row.requestId === requestId);
  const scope = (values.lines || []).map(row => {
    const shortage = run.shortages.find(item => item.line === row.line);
    const qty = quantity(row.qty);
    check(shortage && shortage.uncovered > 0, '例外范围必须对应当前 MRP 未承接缺料');
    check(qty > 0 && qty <= shortage.uncovered, '例外数量须大于零且不超过未承接缺料');
    return {line: shortage.line, item: shortage.item, qty};
  });
  check(scope.length && new Set(scope.map(row => row.line)).size === scope.length, '缺料例外须逐行指定且不能重复');
  const fingerprint = stable({plan: d.id, run: run.id, scope, reason, impact, validUntil});
  if (prior) {
    check(prior.fingerprint === fingerprint && prior.requestedBy === user.id, '同一缺料例外请求对应不同内容');
    return prior;
  }
  check(user.id === d.maker && ['草稿', '已退回'].includes(d.status), '仅计划经办人可在送审前申请缺料例外');
  const row = {
    id: nextId(s, 'MRPEX'),
    requestId,
    plan: d.id,
    run: run.id,
    org: d.org,
    planFingerprint: run.planFingerprint,
    scope,
    reason,
    impact,
    validUntil,
    status: '待批准',
    requestedBy: user.id,
    requestedOn: businessDate(s, d),
    fingerprint
  };
  s.mrpExceptions.push(row);
  return row;
}

export function approveMrpException(s, d, values, user) {
  const row = s.mrpExceptions.find(entry => entry.id === values.exception && entry.plan === d.id);
  check(row, '缺料例外申请不存在');
  const decision = values.decision === '驳回' ? '驳回' : '批准',
    reason = String(values.reason || '').trim();
  check(reason, '请填写缺料例外审批意见');
  if (row.status !== '待批准') {
    check(
      row.decision === decision && row.approvedBy === user.id && row.approvalReason === reason,
      '缺料例外已经办理且本次内容不同'
    );
    return row;
  }
  check(['草稿', '已退回'].includes(d.status), '计划已送审，不能再办理缺料例外');
  check(
    user.role === '审核员' && user.id !== d.maker && user.id !== row.requestedBy,
    '缺料例外须由不同于计划经办人的审核员独立批准'
  );
  check(row.planFingerprint === mrpPlanFingerprint(d), '计划内容已变化，原缺料例外申请失效');
  check(row.validUntil >= businessDate(s, d), '缺料例外已过期');
  Object.assign(row, {
    decision,
    status: decision === '批准' ? '已批准' : '已驳回',
    approvedBy: user.id,
    approvedOn: businessDate(s, d),
    approvalReason: reason
  });
  return row;
}

export function requestMrpSubstitution(s, d, values, user) {
  const run = currentMrpRun(s, d);
  check(run && run.planFingerprint === mrpPlanFingerprint(d), '请先按当前计划完成 MRP 测算');
  const requestId = String(values.requestId || '').trim(),
    forItem = String(values.forItem || '').trim(),
    item = String(values.item || '').trim(),
    factor = Number(values.factor),
    effective = validDate(values.effective),
    expires = validDate(values.expires),
    basis = String(values.basis || '').trim(),
    impact = String(values.impact || '').trim();
  check(requestId, '替代料版本申请缺少请求标识');
  check(
    run.shortages.some(row => row.item === forItem && row.uncovered > 0),
    '替代料须对应当前未承接缺料'
  );
  check(item && item !== forItem, '请选择不同于原料的替代物料');
  check(Number.isFinite(factor) && factor > 0, '替代料换算比例无效');
  check(effective >= businessDate(s, d) && expires >= effective, '替代料生效期或失效期无效');
  check(basis && impact, '请填写替代依据和影响说明');
  const fingerprint = stable({plan: d.id, run: run.id, forItem, item, factor, effective, expires, basis, impact}),
    prior = s.mrpSubstitutionVersions.find(row => row.requestId === requestId);
  if (prior) {
    check(prior.fingerprint === fingerprint && prior.maker === user.id, '同一替代料版本请求对应不同内容');
    return prior;
  }
  check(user.id === d.maker && ['草稿', '已退回'].includes(d.status), '仅计划经办人可在送审前申请替代料版本');
  const row = {
    id: nextId(s, 'MRPSUB'),
    requestId,
    plan: d.id,
    run: run.id,
    planFingerprint: run.planFingerprint,
    org: d.org,
    forItem,
    item,
    factor,
    effective,
    expires,
    basis,
    impact,
    status: '待批准',
    maker: user.id,
    requestedOn: businessDate(s, d),
    fingerprint
  };
  s.mrpSubstitutionVersions.push(row);
  return row;
}

export function approveMrpSubstitution(s, d, values, user) {
  const row = s.mrpSubstitutionVersions.find(entry => entry.id === values.substitution && entry.plan === d.id);
  check(row, '替代料版本申请不存在');
  const decision = values.decision === '驳回' ? '驳回' : '批准',
    reason = String(values.reason || '').trim();
  check(reason, '请填写替代料版本审批意见');
  if (row.status !== '待批准') {
    check(
      row.decision === decision && row.approvedBy === user.id && row.approvalBasis === reason,
      '替代料版本已经办理且本次内容不同'
    );
    return row;
  }
  check(['草稿', '已退回'].includes(d.status), '计划已送审，不能再办理替代料版本');
  check(
    user.role === '审核员' && user.id !== d.maker && user.id !== row.maker,
    '替代料版本须由不同于计划经办人的审核员独立批准'
  );
  check(row.planFingerprint === mrpPlanFingerprint(d), '计划内容已变化，原替代料版本申请失效');
  check(row.effective >= businessDate(s, d) && row.expires >= row.effective, '替代料版本有效期无效');
  Object.assign(row, {
    decision,
    status: decision === '批准' ? '已批准' : '已驳回',
    approvedBy: user.id,
    approvedOn: businessDate(s, d),
    approvalBasis: reason
  });
  return row;
}
