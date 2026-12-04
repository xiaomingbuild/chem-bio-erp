import {requireAccess} from './authorization.mjs';
import {ruleAt} from './configuration-rules.mjs';
import {copy, requireThat as check, quantity, nextId, periodOf, assertPeriod, audit, allocate} from './core.mjs';
import {hazardInbound} from './hazard.mjs'; // F-HAZ-N03/N05/N06

// Record physical valuation changes separately from GL postings. Nested domain
// operations may already have recorded part of a change; retain only the rest.
export function stockSnapshot(s) {
  return {
    balances: new Map(s.batches.map(b => [b.id, {qty: b.qty, cost: b.cost}])),
    eventCount: (s.stockValueChanges || []).length
  };
}
export function recordStockChanges(s, before, {source, period, org, date}) {
  const recorded = s.stockValueChanges.slice(before.eventCount);
  for (const b of s.batches) {
    const old = before.balances.get(b.id) || {qty: 0, cost: 0};
    const same = recorded.filter(e => e.batch === b.id);
    const amount = b.cost - old.cost - same.reduce((n, e) => n + e.amount, 0);
    const qty = quantity(b.qty - old.qty - same.reduce((n, e) => n + e.qty, 0));
    if (amount || qty)
      s.stockValueChanges.push({
        id: nextId(s, 'STOCKVALUE'),
        source,
        period,
        ...(date ? {date} : {}),
        org: org || b.org,
        batch: b.id,
        item: b.item,
        amount,
        qty
      });
  }
}
export function stockAt(s, period, org = s.organization) {
  return s.batches
    .filter(b => b.org === org)
    .map(b => {
      const future = (s.stockValueChanges || []).filter(e => e.batch === b.id && e.period > period);
      return {
        ...b,
        qty: quantity(b.qty - future.reduce((n, e) => n + e.qty, 0)),
        cost: b.cost - future.reduce((n, e) => n + e.amount, 0)
      };
    });
}
export function assertStockValuationPeriod(s, batch, period) {
  const b = s.batches.find(b => b.id === batch);
  check(b, '计价承接批次不存在');
  const periods = [
    b.date && periodOf(b.date),
    ...s.moves.filter(m => m.batch === batch).map(m => m.period || periodOf(m.date)),
    ...(s.stockValueChanges || []).filter(e => e.batch === batch).map(e => e.period)
  ];
  check(
    periods.every(p => !p || p <= period),
    '价差期间不能早于承接批次已有的库存处理期间，请按后续期间办理调整'
  );
}
export function assertStockValuationDate(s, batch, date, label = '价差记账日期') {
  if (!date) return;
  const b = s.batches.find(b => b.id === batch);
  check(b, '计价承接批次不存在');
  const later =
    (b.date && b.date > date) ||
    s.moves.some(m => m.batch === batch && m.date && m.date > date) ||
    (s.stockValueChanges || []).some(e => e.batch === batch && e.date && e.date > date) ||
    (s.valueEvents || []).some(e => (e.batch === batch || e.originBatch === batch) && e.date && e.date > date);
  check(!later, `${label}不能早于承接批次已有的库存处理日期`);
}

function merge(ranges) {
  const out = [];
  for (const r of ranges.filter(r => r.end > r.start).sort((a, b) => a.start - b.start)) {
    const last = out.at(-1);
    if (last && r.start <= last.end) last.end = Math.max(last.end, r.end);
    else out.push({...r});
  }
  return out;
}
function intersect(a, b) {
  return a
    .flatMap(x => b.map(y => ({start: Math.max(x.start, y.start), end: Math.min(x.end, y.end)})))
    .filter(r => r.end > r.start);
}
const size = ranges => quantity(ranges.reduce((n, r) => n + r.end - r.start, 0));
function subtract(ranges, removed) {
  let out = copy(ranges);
  for (const cut of merge(removed)) {
    out = out.flatMap(r =>
      r.end <= cut.start || r.start >= cut.end
        ? [r]
        : [
            {start: r.start, end: Math.min(r.end, cut.start)},
            {start: Math.max(r.start, cut.end), end: r.end}
          ].filter(x => x.end > x.start)
    );
  }
  return out;
}
export function prepareStock(s, b) {
  if (!b.ranges) {
    b.ranges = b.qty > 0 ? [{start: 0, end: b.qty}] : [];
    b.rangeEnd = b.qty;
    if (b.freeze > 0 && !s.holds.some(h => h.batch === b.id && h.active))
      s.holds.push({
        id: nextId(s, 'HOLD'),
        batch: b.id,
        ranges: [{start: 0, end: Math.min(b.freeze, b.qty)}],
        reason: '期初冻结',
        active: true,
        source: '期初'
      });
  }
  return b;
}
export function frozenRanges(s, b) {
  prepareStock(s, b);
  return merge(
    intersect(
      b.ranges,
      s.holds.filter(h => h.batch === b.id && h.active).flatMap(h => h.ranges)
    )
  );
}
export function inventoryStatus(s, b, customer, on = '2026-09-30') {
  prepareStock(s, b);
  const frozen = size(frozenRanges(s, b));
  const requestedCustomer =
    typeof customer === 'object' ? String(customer.name || customer.partnerNameSnapshot || '').trim() : customer;
  const requestedPartnerId = typeof customer === 'object' ? customer.partnerId : '';
  const customerMismatch =
    b.customerRestriction?.partnerId && requestedPartnerId
      ? b.customerRestriction.partnerId !== requestedPartnerId
      : Boolean(b.customer && b.customer !== requestedCustomer);
  const reservations = (s.stockReservations || [])
    .filter(r => r.batch === b.id && r.active)
    .reduce((n, r) => n + r.qty, 0);
  const reasons = [];
  const pendingPhysical = (s.recoveryQueue || []).some(r => r.type === '实物及关联业务事实' && r.status !== '已承接');
  if (pendingPhysical) reasons.push('恢复后的实物事实待承接，暂不可重复收发');
  const policy = ruleAt(s, 'quality', b.item, on, b.org) || ruleAt(s, 'quality', 'default', on, b.org);
  const missingExpiry = policy?.content.expiryRequired && !b.expires;
  if (missingExpiry) reasons.push('有效质量规则要求填写批次有效期');
  const quality = b.qualityReviewedAt && on < b.qualityReviewedAt ? '待检' : b.quality;
  if (!['已放行', '让步放行'].includes(quality)) reasons.push(quality || '待检');
  if (customerMismatch) reasons.push('仅限客户：' + b.customer);
  // WP-FIX PUR-12: a use/product/work-order concession is available only to a production use that matches it.
  const use = typeof customer === 'object' ? customer?.use : null,
    concession = b.concession;
  const concessionMismatch =
    Boolean(concession) &&
    !(
      use &&
      String({工单: use.workOrder, 产品: use.product, 用途: use.purpose}[concession.kind] ?? '') === concession.target
    );
  if (concessionMismatch) reasons.push(`让步限定${concession.kind}：${concession.target}`);
  if (b.expires && b.expires < on) reasons.push('已超过有效期');
  if (b.transit) reasons.push('调拨在途，尚未接收');
  if (frozen) reasons.push('冻结 ' + frozen + ' kg');
  if (reservations) reasons.push('预留 ' + reservations + ' kg');
  const restricted =
    pendingPhysical ||
    missingExpiry ||
    b.transit ||
    !['已放行', '让步放行'].includes(quality) ||
    customerMismatch ||
    concessionMismatch ||
    (b.expires && b.expires < on);
  return {
    qty: b.qty,
    frozen,
    reserved: reservations,
    available: restricted ? 0 : Math.max(0, quantity(b.qty - frozen - reservations)),
    reasons
  };
}
export function synchronizeFreeze(s, b) {
  b.freeze = size(frozenRanges(s, b));
  return b.freeze;
}
function movedControls(s, b, affected) {
  return s.holds
    .filter(h => h.batch === b.id && h.active)
    .map(hold => {
      let offset = 0;
      const ranges = [];
      for (const segment of affected) {
        for (const overlap of intersect([segment], hold.ranges))
          ranges.push({
            start: quantity(offset + overlap.start - segment.start),
            end: quantity(offset + overlap.end - segment.start)
          });
        offset = quantity(offset + segment.end - segment.start);
      }
      return ranges.length
        ? {
            hold: hold.id,
            source: hold.source,
            reason: hold.reason,
            kind: hold.kind,
            ranges: merge(ranges),
            qty: size(ranges)
          }
        : null;
    })
    .filter(Boolean);
}
function consumeMovedControls(s, b, affected, movement) {
  if (!affected.length) return;
  movement.controls = movedControls(s, b, affected);
  for (const control of movement.controls) {
    const hold = s.holds.find(row => row.id === control.hold);
    if (!hold) continue;
    hold.approvedRanges ||= copy(hold.ranges);
    hold.approvedQty ??= hold.qty;
    hold.ranges = merge(intersect(b.ranges, subtract(hold.ranges, affected)));
    hold.qty = size(hold.ranges);
    if (!hold.qty) {
      hold.active = false;
      hold.exhaustedBy = movement.document;
      hold.exhaustedMovement = movement.id;
    }
  }
}
export function holdStock(s, b, source, {id, start = 0, qty, reason, ranges, kind = '人工冻结'}) {
  prepareStock(s, b);
  check(reason?.trim(), '请填写冻结原因');
  check(Number(qty) > 0 || ranges?.length, '冻结数量须大于零');
  const requested = ranges || [{start: quantity(start), end: quantity(Number(start) + Number(qty))}];
  check(
    requested.every(r => r.start >= 0 && r.end > r.start),
    '冻结范围无效'
  );
  const actual = intersect(b.ranges, requested);
  check(size(actual) === size(requested), '冻结范围超出当前在库数量，请选择有效库存范围');
  const existing = s.holds.find(
    h => h.id === id || (h.source === source && h.batch === b.id && h.reason === reason && h.active)
  );
  if (existing) return existing;
  // WP-FIX F4 review r1 (SAL-03): wholeBatch records that the hold covered all in-stock quantity when it was placed,
  // which the gate re-check uses to tell a whole-batch freeze from a partial one on the stock left in the warehouse.
  const hold = {
    id: id || nextId(s, 'HOLD'),
    source,
    batch: b.id,
    ranges: merge(requested),
    qty: size(requested),
    reason,
    kind,
    active: true,
    wholeBatch: size(requested) >= size(b.ranges)
  };
  s.holds.push(hold);
  synchronizeFreeze(s, b);
  return hold;
}
// Active recall whose genealogy scope (root, consumers and derived lots) contains any id.
export function activeRecallFor(s, ids) {
  return (s.recalls || []).find(
    r => r.active && ids.some(id => (r.scope || []).includes(id) || (r.batches || []).includes(id))
  );
}
// A lot derived from recalled material after the recall started joins its scope:
// it is held as recall stock and listed for recovery and closing. ranges limits the hold to the quantity that
// joined (a count gain on a lot the recall left unfrozen); the in-stock controlled total grows by what is held here.
export function placeUnderRecall(s, rc, b, status, ranges = b.ranges) {
  rc.scope = [...new Set([...(rc.scope || rc.batches || []), b.id])];
  if (!rc.batches.includes(b.id)) rc.batches.push(b.id);
  let added = 0;
  if (b.qty > 0 && !b.transit && !s.holds?.some(h => h.batch === b.id && h.active && h.kind === '召回')) {
    prepareStock(s, b);
    added = holdStock(s, b, rc.source, {ranges: copy(ranges), reason: '召回 ' + rc.source, kind: '召回'}).qty;
  }
  const row = (rc.inventory || []).find(row => row.batch === b.id);
  if (!row)
    (rc.inventory ||= []).push({
      batch: b.id,
      item: b.item,
      location: b.location,
      qty: quantity(added || b.qty),
      status
    });
  else if (added) row.qty = quantity(row.qty + added);
  if (added) rc.controlled = quantity((rc.controlled || 0) + added);
}
// F-STK-N02/N04: holds approved through a 冻结单 — including copies inherited through a transfer or split —
// are released through their own request and approval; recall holds stay until the recall closes; emergency
// quality holds are released by the quality reviewer. Returns why a direct release is not allowed, or null.
export function directReleaseBlock(s, hold, user) {
  const chain = [];
  for (let row = hold; row && !chain.includes(row); row = (s.holds || []).find(h => h.id === row.parentHold))
    chain.push(row);
  if (chain.some(row => s.docs?.[row.source]?.code === 'STK')) return '经冻结单批准的冻结须通过解除单申请、审批后执行';
  if (['召回', '召回在途控制'].includes(hold.kind) && activeRecallFor(s, [hold.batch]))
    return '召回控制尚未关闭，不能解除冻结';
  if (hold.kind === '效期冻结') return '到期冻结须经预警任务质量评审交复检或处置，或通过冻结单解除申请审批后办理'; // F-WARN-N05: 「到期冻结」
  if (hold.kind === '人工冻结' && user.role !== '审核员') return '质量冻结须由质量审核岗位确认解除';
  // F-COUNT-N02 / F-TANK-N06 / F-3PL-N05: count, in-pipe and external-warehouse holds follow their own documents.
  if (['盘点冻结', '在管待复核', '在管已确认', '外仓冻结'].includes(hold.kind))
    return hold.kind === '外仓冻结' ? '外仓冻结须凭解除申请审批后办理' : '该控制随原盘点或储罐作业办理，不能直接解除';
  return null;
}
export function releaseStock(s, b, id, reason) {
  check(reason?.trim(), '请填写解除依据');
  const hold = s.holds.find(h => h.id === id && h.batch === b.id && h.active);
  check(hold, '请选择一项有效冻结记录');
  check(!['召回', '召回在途控制'].includes(hold.kind) || !activeRecallFor(s, [b.id]), '召回控制尚未关闭，不能解除冻结');
  hold.active = false;
  hold.releaseReason = reason;
  hold.releasedAt = new Date().toISOString();
  synchronizeFreeze(s, b);
  return hold;
}
export function inventoryMove(s, d, b, delta, type, {ignoreHolds = false, allowTransit = false, requestedRanges} = {}) {
  assertPeriod(s, d.fields?.['期间'] || periodOf(d.date), true);
  prepareStock(s, b);
  check(!b.transit || allowTransit, '在途库存只能通过调拨接收或获批差异处理移动');
  delta = quantity(delta);
  check(delta !== 0, '库存移动数量不能为零');
  check(quantity(b.qty + delta) >= 0, '库存不足');
  if (delta > 0 && !b.transit) hazardInbound(s, d, b, delta); // F-HAZ-N03/N05: hard gate on every stock-in path; F-HAZ-N06 threshold warning
  let affected;
  if (delta > 0) {
    const start = b.rangeEnd || 0;
    affected = [{start, end: quantity(start + delta)}];
    b.rangeEnd = quantity(start + delta);
    b.ranges = merge([...b.ranges, ...affected]);
  } else {
    const available = ignoreHolds ? b.ranges : subtract(b.ranges, frozenRanges(s, b));
    let remaining = -delta;
    affected = [];
    check(size(available) >= remaining, '可用数量不足或冻结范围不允许移动');
    if (requestedRanges) {
      check(
        requestedRanges.every(
          r => Number.isFinite(r.start) && Number.isFinite(r.end) && r.start >= 0 && r.end > r.start
        ),
        '批准移动范围无效'
      );
      affected = merge(copy(requestedRanges));
      check(
        size(affected) === remaining && size(intersect(available, affected)) === remaining,
        '批准的库存范围已被移动或不再可用，请重新申请'
      );
    } else
      for (const r of available) {
        const taken = Math.min(remaining, quantity(r.end - r.start));
        if (taken > 0) affected.push({start: r.start, end: quantity(r.start + taken)});
        remaining = quantity(remaining - taken);
        if (!remaining) break;
      }
    b.ranges = subtract(b.ranges, affected);
  }
  b.qty = quantity(b.qty + delta);
  // F-TRACE-N02: quantity added to a lot under an open recall (a count gain, stock returned to it) is recall stock too.
  const recall = delta > 0 && !b.transit && activeRecallFor(s, [b.id]);
  if (recall) {
    const hold = (s.holds || []).find(h => h.batch === b.id && h.active && h.kind === '召回');
    if (hold) {
      hold.ranges = merge([...hold.ranges, ...affected]);
      hold.qty = size(hold.ranges);
      synchronizeFreeze(s, b);
      const row = (recall.inventory || []).find(row => row.batch === b.id);
      if (row) row.qty = quantity(row.qty + delta);
      else
        (recall.inventory ||= []).push({
          batch: b.id,
          item: b.item,
          location: b.location,
          qty: delta,
          status: '召回期间增加的库存，已冻结'
        });
      recall.controlled = quantity((recall.controlled || 0) + delta);
    } else placeUnderRecall(s, recall, b, '召回期间增加的库存，已冻结', affected);
  }
  const movement = {
    id: nextId(s, 'MV3'),
    document: d.id,
    batch: b.id,
    item: b.item,
    qty: delta,
    type,
    org: d.org,
    date: d.date,
    period: d.fields?.['期间'] || periodOf(d.date),
    ranges: affected,
    location: b.location,
    owner: b.owner || '本法人'
  };
  if (delta < 0 && ignoreHolds) consumeMovedControls(s, b, affected, movement);
  synchronizeFreeze(s, b);
  s.moves.push(movement);
  return movement;
}
export function takeBatchValue(b, qty) {
  check(b.qty > 0 && qty >= 0 && qty <= b.qty, '计价数量超出库存');
  const result = allocate(b.cost, [qty, quantity(b.qty - qty)])[0];
  b.cost -= result;
  return result;
}
export function inheritBatchControls(s, source, movement, child) {
  for (const key of ['customer', 'expires', 'owner', 'market', 'purpose', 'spec', 'account'])
    if (source[key] != null) child[key] = copy(source[key]);
  const controls =
    movement.controls ||
    s.holds
      .filter(h => h.batch === source.id && h.active)
      .map(hold => {
        let offset = 0;
        const ranges = [];
        for (const segment of movement.ranges) {
          for (const overlap of intersect([segment], hold.ranges))
            ranges.push({
              start: quantity(offset + overlap.start - segment.start),
              end: quantity(offset + overlap.end - segment.start)
            });
          offset = quantity(offset + segment.end - segment.start);
        }
        return {hold: hold.id, source: hold.source, reason: hold.reason, kind: hold.kind, ranges};
      });
  for (const control of controls) {
    const ranges = control.ranges;
    // An in-transit recall hold becomes a stock recall hold once the lot is received.
    if (ranges.length) {
      const inherited = holdStock(s, child, movement.document, {
        ranges,
        reason: control.reason,
        kind: control.kind === '召回在途控制' && !child.transit ? '召回' : control.kind
      });
      inherited.parentHold = control.hold;
    }
  }
  const rc = activeRecallFor(s, [source.id]);
  if (rc) placeUnderRecall(s, rc, child, child.transit ? '召回范围派生在途批' : '召回范围派生批，已冻结');
}
export function stockControl(state, payload, user) {
  const s = copy(state);
  user = requireAccess(
    s,
    user,
    'execute',
    s.batches.find(b => b.id === payload.batch),
    'STK'
  );
  check(['执行员', '审核员'].includes(user.role), '需要仓储办理或质量审核权限');
  const b = s.batches.find(b => b.id === payload.batch);
  check(b, '批次不存在');
  check(!user.scope || user.scope === b.org, '不在该仓库的数据权限范围');
  if (payload.action !== 'release' && payload.source) {
    const prior = s.holds?.find(h => h.source === payload.source);
    if (prior) {
      const requested = payload.ranges || [
        {start: quantity(payload.start || 0), end: quantity(Number(payload.start || 0) + Number(payload.qty))}
      ];
      check(
        requested.length > 0 &&
          requested.every(r => Number.isFinite(r.start) && Number.isFinite(r.end) && r.start >= 0 && r.end > r.start),
        '冻结范围无效'
      );
      check(
        prior.batch === b.id &&
          prior.active &&
          prior.reason === payload.reason &&
          JSON.stringify(prior.ranges) === JSON.stringify(merge(requested)),
        '同一冻结请求已办理且内容变化或控制已解除，请重新发起'
      );
      return state;
    }
  }
  const source = payload.source || nextId(s, 'STK3');
  if (payload.action === 'release') {
    const hold = s.holds.find(h => h.id === payload.hold && h.batch === b.id);
    const blocked = hold && directReleaseBlock(s, hold, user);
    check(!blocked, blocked);
    releaseStock(s, b, payload.hold, payload.reason);
    s.holds.find(h => h.id === payload.hold).releasedBy = user.id;
  } else {
    const hold = holdStock(s, b, source, {...payload, kind: '人工冻结'});
    hold.createdBy ||= user.id;
  }
  audit(s, source, user, payload.action === 'release' ? '解除指定冻结' : '冻结库存范围', payload.reason);
  s.revision++;
  return s;
}
export function materialTrace(s, id) {
  // F-SEED-N07: preservation tubes are the first link of the tube → stage batch → report → product chain.
  const material = new Set([
    ...s.batches.map(b => b.id),
    ...(s.seedBank || []).map(t => t.id),
    ...Object.values(s.docs)
      .filter(d => ['EXEC', 'CONT', 'RECOV', 'FIN', 'OUT'].includes(d.code))
      .map(d => d.id)
  ]);
  check(material.has(id), '请选择有效批次或生产来源');
  const edges = s.genealogy.filter(e => material.has(e.from) && material.has(e.to));
  // Trace ancestors and descendants separately. A common supplier/customer is not a material edge.
  const ancestors = new Set([id]),
    descendants = new Set([id]);
  let changed = true;
  while (changed) {
    changed = false;
    for (const e of edges) {
      if (ancestors.has(e.to) && !ancestors.has(e.from)) {
        ancestors.add(e.from);
        changed = true;
      }
      if (descendants.has(e.from) && !descendants.has(e.to)) {
        descendants.add(e.to);
        changed = true;
      }
    }
  }
  return edges.filter(
    e => (ancestors.has(e.from) && ancestors.has(e.to)) || (descendants.has(e.from) && descendants.has(e.to))
  );
}
export function shipmentAssociations(s, id) {
  check(
    s.batches.some(b => b.id === id),
    '请选择有效库存批次'
  );
  return Object.values(s.docs)
    .filter(d => d.code === 'SHIP' && d.status === '已完成')
    .flatMap(d =>
      (d.lines || [])
        .filter(l => l.batch === id)
        .map(l => ({
          shipment: d.id,
          line: l.id,
          order: d.fields?.['销售订单'] || d.source,
          customer: d.fields?.['客户'],
          date: d.date,
          qty: quantity(l.weight ?? Number(l.qty || 0) * Number(l.unitFactor || 1))
        }))
    );
}
