import {warehouseLocationValid} from './warehouse-configuration.mjs';
import {
  copy,
  requireThat as check,
  quantity,
  allocate,
  nextId,
  periodOf,
  validDate,
  assertPeriod,
  audit,
  journal,
  clearOperationFailure,
  notApprover,
  docApprovers
} from './core.mjs';
import {requireAccess} from './authorization.mjs';
import {
  inventoryStatus,
  inventoryMove,
  takeBatchValue,
  inheritBatchControls,
  stockSnapshot,
  recordStockChanges,
  assertStockValuationPeriod,
  holdStock
} from './inventory.mjs';
import {requireInboundChecks} from './hazard.mjs'; // F-HAZ-N05
import {sameLegalEntity} from './organization.mjs';

const approvedContent = r =>
  JSON.stringify({
    source: r.source,
    line: r.line,
    batch: r.batch,
    org: r.org,
    date: r.date,
    qty: r.qty,
    decision: r.decision,
    reason: r.reason,
    value: r.value
  });
const active = r => ['待审核', '已批准'].includes(r.status);
const sum = (rows, key) => rows.reduce((n, r) => n + Number(r[key] || 0), 0);
const account = b =>
  b.account
    ? b.account.includes(' ')
      ? b.account
      : b.account === '1405'
        ? '1405 库存商品'
        : '1403 原材料'
    : ['生物多糖A', '生物多糖B'].includes(b.item)
      ? '1405 库存商品'
      : '1403 原材料';
function locationValid(s, org, location, date, quarantine = false) {
  return warehouseLocationValid(s, org, location, date, quarantine);
}
function timing(s, b, date) {
  validDate(date);
  assertPeriod(s, periodOf(date), true);
  assertStockValuationPeriod(s, b.id, periodOf(date));
  const dates = [b.date, ...s.moves.filter(m => m.batch === b.id).map(m => m.date)].filter(Boolean);
  check(
    dates.every(d => d <= date),
    '办理日期不能早于该批次已有的实物处理日期'
  );
}
export function transferRows(s, document) {
  return Object.values(s.docs)
    .filter(d => d.code === 'MOV' && (!document || d.id === document))
    .flatMap(d =>
      (d.transfer?.lines || []).map(l => {
        const b = s.batches.find(b => b.id === l.transitBatch),
          pending = (s.transferDifferences || []).filter(r => r.source === d.id && r.line === l.id && active(r));
        return {
          ...l,
          id: d.id + ':' + l.id,
          line: l.id,
          document: d.id,
          org: d.org,
          date: d.transfer.date,
          status: d.status,
          remaining: b?.qty || 0,
          value: b?.cost || 0,
          available: quantity((b?.qty || 0) - sum(pending, 'qty')),
          pending: quantity(sum(pending, 'qty'))
        };
      })
    );
}
function updateStatus(s, d) {
  const rows = transferRows(s, d.id),
    remaining = quantity(sum(rows, 'remaining')),
    pending = (s.transferDifferences || []).some(r => r.source === d.id && active(r));
  d.status = pending
    ? '差异待处理'
    : !remaining
      ? '已完成'
      : rows.some(r => r.received || r.returned || r.loss)
        ? '部分接收'
        : '在途';
  d.execution = !remaining ? '调拨已结清' : pending ? '待处理调拨差异' : '待接收';
  d.result = `已发 ${quantity(sum(rows, 'qty'))} kg；已收 ${quantity(sum(rows, 'received'))} kg；退回 ${quantity(sum(rows, 'returned'))} kg；损失 ${quantity(sum(rows, 'loss'))} kg；在途 ${remaining} kg`;
}
export function dispatchTransfer(s, d, user) {
  if (d.transfer) return d.result;
  check(!d.fields['期间'] || d.fields['期间'] === periodOf(d.date), '调拨期间必须与业务日期一致');
  check(d.lines.length && new Set(d.lines.map(l => l.id)).size === d.lines.length, '调拨明细不能为空且行号不能重复');
  check(d.fields['跨法人'] !== '是', '跨法人移动须通过内部交易办理，不能使用同法人库存调拨');
  check(
    !d.fields['调入组织'] || sameLegalEntity(s, d.org, d.fields['调入组织']),
    '跨法人移动须通过内部交易办理，不能使用同法人库存调拨'
  );
  const mode = d.fields['调拨用途'] || '普通调拨',
    isolation = mode === '受控隔离';
  check(['普通调拨', '受控隔离'].includes(mode), '请选择有效调拨用途');
  if (isolation) check(d.fields['隔离依据']?.trim(), '请填写隔离依据');
  d.transfer = {date: d.date, period: periodOf(d.date), dispatcher: user.id, mode, lines: []};
  for (const l of d.lines) {
    const b = s.batches.find(b => b.id === l.batch),
      qty = quantity(l.qty),
      destination = l.location || d.fields['调入位置'];
    check(b && b.org === d.org, '调出批次不存在或组织不一致');
    requireAccess(s, user, 'execute', b, 'MOV');
    check(b.location === d.fields['调出位置'], '调出位置与来源批次当前库位不一致');
    check(
      destination === d.fields['调入位置'] && destination !== b.location,
      '明细目标库位须与调入位置一致，且不能与调出位置相同'
    );
    check((b.owner || '本法人') === (d.fields['货主'] || '本法人'), '调拨不得改变货权');
    check(
      locationValid(s, d.org, b.location, d.date) && locationValid(s, d.org, destination, d.date),
      '调出或调入库位在办理日期无有效配置'
    );
    requireAccess(s, user, 'execute', {org: d.org, location: destination}, 'MOV');
    timing(s, b, d.date);
    let requestedRanges;
    if (isolation) {
      check(!b.transit && qty > 0 && qty <= b.qty, '隔离移动数量超出当前实物库存');
      const reserved = inventoryStatus(s, b, b.customer, d.date).reserved;
      check(
        qty <= quantity(b.qty - reserved),
        `隔离后库存不足以承接原批预留 ${reserved} kg，请先核对来源预留或减少本次隔离数量并重新送审`
      );
      check(locationValid(s, d.org, destination, d.date, true), '受控隔离只能调入已配置的有效隔离库位');
      const approved = d.snapshot?.lines.find(r => r.id === l.id);
      check(
        d.snapshot?.fields['调拨用途'] === '受控隔离' &&
          d.snapshot?.fields['隔离依据'] === d.fields['隔离依据'] &&
          approved &&
          approved.batch === l.batch &&
          quantity(approved.qty) === qty &&
          approved.location === destination &&
          approved.rangeStart === l.rangeStart,
        '隔离范围必须与批准快照一致'
      );
      const start = quantity(l.rangeStart);
      check(l.rangeStart !== undefined && l.rangeStart !== null && start >= 0, '请指定隔离批内范围起点');
      requestedRanges = [{start, end: quantity(start + qty)}];
    } else
      check(
        qty > 0 && qty <= inventoryStatus(s, b, b.customer, d.date).available,
        '调出数量超过可用库存，或批次处于在途、质量、冻结限制'
      );
    const cost = takeBatchValue(b, qty),
      move = inventoryMove(s, d, b, -qty, isolation ? '受控隔离发出' : '调拨发出', {
        ignoreHolds: isolation,
        requestedRanges
      });
    const transit = {
      ...copy(b),
      id: nextId(s, 'TRANSIT'),
      source: d.id,
      date: d.date,
      qty: 0,
      cost,
      freeze: 0,
      ranges: [],
      rangeEnd: 0,
      transit: true,
      transfer: d.id,
      destination,
      originBatch: b.id
    };
    s.batches.push(transit);
    inventoryMove(s, d, transit, qty, '调拨转在途', {allowTransit: true});
    inheritBatchControls(s, b, move, transit);
    if (isolation)
      holdStock(s, transit, d.id, {
        ranges: copy(transit.ranges),
        reason: '隔离移动：' + d.fields['隔离依据'],
        kind: '隔离移动'
      });
    s.genealogy.push({from: b.id, to: transit.id, qty, source: d.id});
    d.transfer.lines.push({
      id: l.id,
      batch: b.id,
      item: b.item,
      location: b.location,
      destination,
      qty,
      cost,
      transitBatch: transit.id,
      received: 0,
      returned: 0,
      loss: 0,
      mode,
      movedRanges: copy(move.ranges)
    });
  }
  updateStatus(s, d);
  return d.result;
}
function arrival(s, d, line, qty, date, source, location, type) {
  const b = s.batches.find(b => b.id === line.transitBatch);
  timing(s, b, date);
  check(locationValid(s, d.org, location, date), '接收库位在办理日期无有效配置');
  if (d.transfer.mode === '受控隔离' && location === line.destination)
    check(locationValid(s, d.org, location, date, true), '目标库位已不具备隔离用途，请先处理配置变更影响');
  const doc = {id: source, date, org: d.org, fields: {期间: periodOf(date)}},
    cost = takeBatchValue(b, qty);
  const move = inventoryMove(s, doc, b, -qty, type + '调出', {allowTransit: true, ignoreHolds: true});
  const child = {
    ...copy(b),
    id: nextId(s, 'TRANSFERLOT'),
    source,
    qty: 0,
    cost,
    location,
    date,
    freeze: 0,
    ranges: [],
    rangeEnd: 0,
    transit: false
  };
  delete child.destination;
  s.batches.push(child);
  inventoryMove(s, doc, child, qty, type + '入库');
  inheritBatchControls(s, b, move, child);
  s.genealogy.push({from: b.id, to: child.id, qty, source});
  return {batch: child.id, qty, cost, location};
}
export function transferAction(state, action, payload, user) {
  const s = copy(state);
  const r = s.transferDifferences.find(r => r.id === payload.id),
    d = s.docs[payload.document || r?.source];
  check(d?.code === 'MOV' && d.transfer, '调拨尚未发出，请先批准并办理调出');
  check(!r || r.source === d.id, '差异申请与调拨来源不一致');
  const operation = ['approve', 'reject'].includes(action)
    ? 'approve'
    : action === 'difference'
      ? 'create'
      : action === 'withdraw'
        ? 'save'
        : 'execute';
  user = requireAccess(s, user, operation, d, 'MOV');
  if (r) requireAccess(s, user, operation, r, 'MOV');
  if (payload.version !== undefined) check(payload.version === d.version, '调拨版本已更新，请刷新后核对剩余数量');
  const before = stockSnapshot(s);
  let source, actionDate;
  const hazardMoveStart = s.moves.length; // F-HAZ-N05
  if (action === 'receive' || action === 'difference') {
    check(
      action === 'receive' ? user.role === '执行员' : ['经办员', '执行员'].includes(user.role),
      action === 'receive' ? '需要仓库接收执行权限' : '需要调拨差异登记权限'
    );
    check(payload.requestId, '缺少本次办理标识');
    const fingerprint = JSON.stringify({
      document: d.id,
      line: payload.line,
      qty: payload.qty,
      date: payload.date,
      reason: payload.reason,
      decision: payload.decision
    });
    const old = [...s.transferReceipts, ...s.transferDifferences].find(r => r.requestId === payload.requestId);
    if (old) {
      requireAccess(s, user, operation, old, 'MOV');
      check(old.fingerprint === fingerprint, '相同办理标识对应不同内容');
      return s;
    }
    // Receiving completes the approved transfer: its approvers do not receive it (XD-13).
    if (action === 'receive') notApprover(docApprovers(d), user);
    const row = transferRows(s, d.id).find(l => l.line === payload.line);
    check(row, '调拨来源行不存在');
    const qty = quantity(payload.qty);
    check(qty > 0 && qty <= row.available, '数量超过未接收且未被差异申请占用的在途余额');
    const date = validDate(payload.date);
    check(date >= d.transfer.date, '办理日期不能早于调出日期');
    check(payload.reason?.trim(), '请填写签收或差异依据');
    const line = d.transfer.lines.find(l => l.id === row.line),
      b = s.batches.find(b => b.id === line.transitBatch);
    timing(s, b, date);
    source = nextId(s, action === 'receive' ? 'TRANSFERRECEIPT' : 'TRANSFERDIFF');
    actionDate = date;
    if (action === 'receive') {
      const result = arrival(s, d, line, qty, date, source, line.destination, '调拨接收');
      line.received = quantity(line.received + qty);
      s.transferReceipts.push({
        id: source,
        code: 'MOV',
        requestId: payload.requestId,
        fingerprint,
        source: d.id,
        line: line.id,
        org: d.org,
        date,
        period: periodOf(date),
        reason: payload.reason,
        executor: user.id,
        ...result
      });
    } else {
      check(['确认短少损失', '退回调出库', '继续接收'].includes(payload.decision), '请选择有效差异处理方式');
      const value = allocate(b.cost, [qty, quantity(b.qty - qty)])[0];
      const request = {
        id: source,
        code: 'MOV',
        requestId: payload.requestId,
        fingerprint,
        source: d.id,
        line: line.id,
        batch: b.id,
        org: d.org,
        date,
        period: periodOf(date),
        qty,
        decision: payload.decision,
        reason: payload.reason,
        value,
        status: '待审核',
        maker: user.id
      };
      request.snapshot = approvedContent(request);
      s.transferDifferences.push(request);
    }
  } else {
    check(r, '差异申请不存在');
    source = r.id;
    actionDate = r.date;
    check(r.snapshot === approvedContent(r), '差异送审资料已改变，请重新申请');
    if (action === 'approve' || action === 'reject') {
      check(user.role === '审核员' && user.id !== r.maker, '需要独立仓储审核人');
      check(r.status === '待审核', '差异申请不在待审核状态');
      if (action === 'reject') check(payload.reason?.trim(), '请填写驳回依据');
      r.status = action === 'approve' ? '已批准' : '已驳回';
      r.reviewer = user.id;
      r.reviewNote = payload.reason || '审核通过';
    } else if (action === 'withdraw') {
      check(user.id === r.maker && active(r), '仅申请人可撤回尚未执行的差异申请');
      check(payload.reason?.trim(), '请填写撤回依据');
      r.status = '已撤回';
      r.withdrawReason = payload.reason;
    } else if (action === 'resolve') {
      check(user.role === '执行员', '需要差异处理执行权限');
      if (r.status === '已执行') return s;
      check(r.status === '已批准', '差异申请尚未批准');
      notApprover(r.reviewer, user);
      const line = d.transfer.lines.find(l => l.id === r.line),
        b = s.batches.find(b => b.id === r.batch);
      check(line && b, '差异来源不存在');
      timing(s, b, r.date);
      check(r.qty <= b.qty, '差异处理量超过剩余在途量');
      const value = allocate(b.cost, [r.qty, quantity(b.qty - r.qty)])[0];
      check(value === r.value, '差异预计价值已改变，请撤回后按最新金额重新申请');
      if (r.decision === '确认短少损失') {
        const cost = takeBatchValue(b, r.qty),
          doc = {id: r.id, date: r.date, org: r.org, fields: {期间: r.period}};
        inventoryMove(s, doc, b, -r.qty, '调拨短少损失', {allowTransit: true, ignoreHolds: true});
        line.loss = quantity(line.loss + r.qty);
        r.cost = cost;
        if (cost)
          journal(s, {
            source: r.id,
            type: '调拨短少损失',
            org: r.org,
            date: r.date,
            period: r.period,
            maker: r.maker,
            lines: [
              {account: '6602 管理费用', debit: cost / 100, aux: d.id},
              {account: account(b), credit: cost / 100, aux: b.id}
            ]
          });
      } else {
        const returned = r.decision === '退回调出库',
          result = arrival(
            s,
            d,
            line,
            r.qty,
            r.date,
            r.id,
            returned ? line.location : line.destination,
            returned ? '调拨退回' : '差异补收'
          );
        Object.assign(r, {result, cost: result.cost});
        line[returned ? 'returned' : 'received'] = quantity(line[returned ? 'returned' : 'received'] + r.qty);
      }
      r.status = '已执行';
      r.executor = user.id;
    } else throw Error('不支持的调拨动作');
  }
  if (['receive', 'resolve'].includes(action)) requireInboundChecks(s, d, s.moves.slice(hazardMoveStart)); // F-HAZ-N05: receipt into a governed location needs the keeper's check
  if (['receive', 'resolve'].includes(action)) clearOperationFailure(d);
  updateStatus(s, d);
  d.version++;
  recordStockChanges(s, before, {source, period: periodOf(actionDate), org: d.org});
  for (const e of s.stockValueChanges.slice(before.eventCount)) requireAccess(s, user, 'execute', e, 'MOV');
  audit(
    s,
    d.id,
    user,
    {
      receive: '确认调拨接收',
      difference: '登记调拨差异',
      approve: '批准调拨差异',
      reject: '驳回调拨差异',
      withdraw: '撤回调拨差异',
      resolve: '执行调拨差异处理'
    }[action],
    source + '；' + (payload.reason || r?.reason || d.result)
  );
  s.revision++;
  return s;
}
