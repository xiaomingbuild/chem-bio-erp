import {countSourceToken, countHasBlindAssignment, countObjectView} from './count-read-model.mjs';
import {requireAccess, captureOwnership, recordAllowed, resolveUser} from './authorization.mjs';
import {copy, quantity, requireThat as check, validDate} from './core.mjs';
import {inventoryStatus} from './inventory.mjs';
import {externalWarehouses} from './third-party-storage.mjs';
import {physicalQuantity} from './configuration-rules.mjs';
import {finishOrderShare} from './finish-trace.mjs';

// GAP-06: identities name a remaining physical position, never its ancestor's issued total.
export const countObjectTypes = ['库存', '线边', '在制', '在外'];
const sum = (rows, key) => quantity(rows.reduce((n, row) => n + Number(row[key] || 0), 0));
const lastDate = dates => dates.filter(Boolean).sort().at(-1) || '';
// Completed FIN conserves source = output + explicitly recorded sample + loss for every route; a merged completion counts
// only this order's allocation rows (WP-FIX AUD-2-quality-production-1, finishOrderShare).
function orderFinishTotals(s, order) {
  const outputs = [];
  let completed = 0,
    completedLoss = 0;
  for (const d of Object.values(s.docs).filter(d => d.code === 'FIN' && d.status === '已完成')) {
    const share = finishOrderShare(d, order, physicalQuantity);
    if (!share) continue;
    outputs.push(d);
    completed += share.lines.reduce((n, x) => n + x.qty, 0);
    completedLoss += share.sample + share.loss;
  }
  return {outputs, completed: quantity(completed), completedLoss: quantity(completedLoss)};
}
export function countScopeCandidates(state, org, on, {includeZeroProduction = false} = {}) {
  check(org, '盘点范围须指定组织');
  validDate(on);
  const s = copy(state),
    rows = []; // inventoryStatus normalizes legacy ranges; enumeration must stay read-only.
  for (const b of s.batches.filter(b => b.org === org && b.qty >= 0)) {
    const custodians = externalWarehouses(s, org, on)
      .filter(r => (r.content.locations || []).includes(b.location))
      .map(r => ({id: r.id, version: r.version, custodian: r.content.custodian, locations: r.content.locations}));
    const status = inventoryStatus(s, b, undefined, on),
      outside =
        custodians.length > 0 ||
        !!b.transit ||
        /在外|外仓|外协|委外/.test(b.location || '') ||
        b.quality === '委外在制';
    rows.push({
      id: 'stock:' + b.id,
      type: outside ? '在外' : '库存',
      source: b.id,
      sourceKind: 'batch',
      batch: b.id,
      org,
      custodians,
      owner: b.owner || '本法人',
      location: b.location || '待核对',
      item: b.item,
      unit: b.unit || 'kg',
      qty: quantity(b.qty),
      cost: b.cost,
      restricted: status.reasons,
      available: status.available,
      quantitySource: '批次当前剩余量',
      sourceDates: [b.date, ...s.moves.filter(m => m.batch === b.id).map(m => m.date)],
      sourceVersion: JSON.stringify({
        qty: b.qty,
        cost: b.cost,
        ranges: b.ranges,
        quality: b.quality,
        holds: s.holds.filter(h => h.batch === b.id && h.active),
        transit: b.transit
      })
    });
  }
  for (const [order, w] of Object.entries(s.workOrders)) {
    const parent = s.docs[order];
    if (!parent || parent.org !== org) continue;
    for (const lot of w.materialLots || []) {
      const qty = quantity(lot.qty - lot.returned - lot.used);
      if (qty <= 0) continue;
      const origin = s.batches.find(b => b.id === lot.batch),
        signed = lot.opening || s.docs[lot.source]?.issueReceipt?.status === '已签收';
      rows.push({
        id: 'line:' + order + ':' + lot.id,
        type: '线边',
        source: lot.id,
        sourceKind: 'materialLot',
        order,
        batch: lot.batch,
        org,
        owner: origin?.owner || '本法人',
        location: parent.fields['领用部门'] || parent.fields['部门'] || '工单线边',
        item: lot.item,
        unit: 'kg',
        qty,
        cost: lot.amount - lot.returnedValue - lot.usedValue,
        restricted: signed ? ['生产线边，不能直接作为仓库可用库存'] : ['发料待车间签收'],
        available: 0,
        quantitySource: '领料数量－已退－已实投',
        sourceDates: [
          parent.date,
          lot.date || s.docs[lot.source]?.date,
          ...[...(lot.uses || []), ...(lot.returns || [])].map(e => e.date || s.docs[e.source]?.date)
        ],
        sourceVersion: JSON.stringify(lot)
      });
    }
    const used = w.materialLots?.length ? sum(w.materialLots, 'used') : quantity(w.used || 0);
    const {outputs, completed, completedLoss} = orderFinishTotals(s, order);
    const openingLoss = w.opening ? quantity(w.opening.used - w.opening.wip) : 0;
    const qty = quantity(used - openingLoss - completed - completedLoss);
    check(qty >= 0, '工单 ' + order + ' 在制来源余额为负，请核对实投与完工记录');
    if (qty > 0 || (includeZeroProduction && used > 0))
      rows.push({
        id: 'wip:' + order,
        type: '在制',
        source: order,
        sourceKind: 'workOrder',
        order,
        org,
        owner: '本法人',
        location: parent.fields['领用部门'] || parent.fields['部门'] || '工单生产现场',
        item: parent.fields['产品'],
        unit: 'kg',
        qty,
        restricted: ['生产在制，不能直接作为仓库可用库存'],
        available: 0,
        quantitySource: '实投－期初已确认损耗－后续完工－已确认留样及损耗',
        sourceDates: [
          parent.date,
          ...outputs.map(d => d.date),
          ...(w.materialLots || []).flatMap(l => [l.date, ...(l.uses || []).map(e => e.date || s.docs[e.source]?.date)])
        ],
        sourceVersion: JSON.stringify({
          used,
          opening: w.opening,
          outputs: outputs.map(d => ({id: d.id, version: d.version, fields: d.fields, lines: d.lines}))
        })
      });
  }
  return rows.map(({sourceDates, ...row}) => {
    const result = {
      ...row,
      latestSourceDate: lastDate(sourceDates),
      cutoffIssue: lastDate(sourceDates) > on ? '来源有晚于盘点业务日期的记录；不能用当前余额冒充历史账面' : ''
    };
    return {...result, sourceVersion: JSON.stringify(result)};
  });
}
export function normalizeCountSelection(selection) {
  check(Array.isArray(selection), '盘点对象选择须为清单');
  check(
    selection.every(id => typeof id === 'string' && /^(stock|line|wip):.+/.test(id)),
    '盘点对象标识无效'
  );
  check(new Set(selection).size === selection.length, '同一盘点来源不能重复选择');
  return [...selection];
}
export function countSelectionDraft(s, d, ids) {
  const selection = normalizeCountSelection(ids),
    rows = countScopeCandidates(s, d.org, d.date, {includeZeroProduction: !!d.countIncludeZeroProduction});
  return {
    selection,
    ...(d.countIncludeZeroProduction ? {includeZeroProduction: true} : {}),
    versions: Object.fromEntries(
      selection.map(id => {
        const row = rows.find(r => r.id === id);
        check(row, '盘点来源不存在或不属于本组织：' + id);
        return [id, countSourceToken(row.sourceVersion)];
      })
    )
  };
}
export function captureCountScope(s, d, user) {
  const selected = normalizeCountSelection(d.countSelection || []),
    stockIds = d.lines.map(l => 'stock:' + l.batch);
  check(new Set(stockIds).size === stockIds.length, '同一批次不能重复计量');
  const ids = [...new Set([...stockIds, ...selected])];
  check(ids.length, '请选择至少一个盘点对象');
  const candidates = countScopeCandidates(s, d.org, d.date, {includeZeroProduction: !!d.countIncludeZeroProduction}),
    rows = ids.map(id => {
      const row = candidates.find(r => r.id === id);
      check(row, '盘点来源不存在、无剩余量或不属于本组织：' + id);
      check(!row.cutoffIssue, row.cutoffIssue + '：' + id);
      if (selected.includes(id))
        check(
          [row.sourceVersion, countSourceToken(row.sourceVersion)].includes(d.countSelectionVersions?.[id]),
          '盘点来源版本已变化或缺少选择依据，请刷新范围后重新选择：' + id
        );
      return row;
    });
  check(
    rows.filter(r => r.sourceKind === 'batch').every(r => stockIds.includes(r.id)),
    '选定库存来源须同时保留盘点批次明细'
  );
  if (user) for (const row of rows) requireAccess(s, user, 'submit', {...row, code: 'COUNT'});
  const ownership = captureOwnership(s, {org: d.org, lines: rows});
  const cutoff = {
    businessDate: d.date,
    stateRevision: s.revision,
    moveIndex: s.moves.length,
    productionEventIndex: (s.productionEvents || []).length
  };
  const scope = {version: 1, org: d.org, selection: ids, cutoff, rows: copy(rows)};
  scope.fingerprint = JSON.stringify(scope);
  d.countScope = scope;
  d.countScopeVersion = 1;
  d.ownershipEvidence = ownership;
  return scope;
}
export function requireCountScope(d) {
  if (!d.countScope) {
    check(
      !d.countScopeVersion && !d.snapshot?.countScope && !d.countSelection?.length,
      '新盘点范围快照缺失，须退回重新提交'
    );
    return null;
  } // Only genuine historical submitted documents retain the legacy path.
  const {fingerprint, ...scope} = d.countScope;
  check(fingerprint === JSON.stringify(scope), '盘点范围快照已变化，须退回重新提交');
  check(scope.org === d.org && scope.cutoff.businessDate === d.date, '盘点组织或业务日期已偏离快照');
  if (d.snapshot?.countScope)
    check(JSON.stringify(d.countScope) === JSON.stringify(d.snapshot.countScope), '盘点范围已偏离审批快照');
  check(
    JSON.stringify(scope.selection) ===
      JSON.stringify([...new Set([...d.lines.map(l => 'stock:' + l.batch), ...(d.countSelection || [])])]),
    '盘点对象已偏离送审范围'
  );
  return d.countScope;
}

export function requireCountExecution(d) {
  const scope = requireCountScope(d);
  check(
    !scope?.rows.some(r => r.sourceKind !== 'batch'),
    '含线边或在制的盘点须先办理生产实盘及独立复核，不能通过普通库存调整执行'
  );
}

export function countScopeVisibleCandidates(s, org, on, user, options) {
  const actor = resolveUser(s, user);
  return countScopeCandidates(s, org, on, options)
    .filter(row => recordAllowed(s, actor, row))
    .map(row =>
      countHasBlindAssignment(s, actor)
        ? countObjectView(row)
        : {...row, sourceVersion: countSourceToken(row.sourceVersion)}
    );
}
