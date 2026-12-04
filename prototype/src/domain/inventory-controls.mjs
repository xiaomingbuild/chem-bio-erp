import {countStrict} from './count-read-model.mjs';
import {copy, requireThat as check, quantity, journal, audit} from './core.mjs';
import {holdStock, releaseStock, prepareStock} from './inventory.mjs';
import {applyTankDraft, guardTankDraft} from './tank.mjs';
import {captureCountScope, normalizeCountSelection} from './count-scope.mjs';
import {externalReceiptSource} from './third-party-storage.mjs';

// Draft rules of the inventory documents changed for G-GAP-60 (F-STK-N02, F-COUNT-N02/N06, F-TANK-N01, F-3PL-N01):
// fields the system derives are written here on every draft save, never taken from the page.
const q = value => quantity(value || 0);
export const countMethods = ['快照', '冻结'];
export const countQuotaNote =
  '登记定额时：定额内盘亏计入管理费用，超定额部分转待处理财产损溢并经独立损失审批；未登记定额时不臆造定额，盘亏按原规则计入管理费用；盘盈不抵减定额';
export function applyInventoryDraft(s, d, patch, editable) {
  if (d.code === 'TANK' && patch.tank) (editable ? applyTankDraft : guardTankDraft)(d, patch.tank);
  const countLocked = countStrict(s, d) && d.countBlind?.stage !== '范围准备';
  if (d.code === 'COUNT' && patch.count && !countLocked) {
    const selection = normalizeCountSelection(patch.count.selection),
      versions = copy(patch.count.versions || {});
    check(
      editable ||
        JSON.stringify({selection, versions}) ===
          JSON.stringify({selection: d.countSelection || [], versions: d.countSelectionVersions || {}}),
      '盘点范围已送审，变更须退回重审'
    );
    if (editable) {
      d.countSelection = selection;
      d.countSelectionVersions = versions;
      d.countScope = null;
    }
  }
  if (!editable) return;
  if (d.code === 'STK') {
    stockControlScope(s, d, false);
    d.lines = [];
  }
  if (d.code === 'COUNT' && !countLocked) d.fields['快照时点'] = '';
  if (d.code === 'TANK') d.lines = d.lines.map(l => ({...l, actual: '', location: d.fields['目标罐'] || ''}));
  if (d.code === '3PL') {
    d.fields['回执来源'] = externalReceiptSource;
    d.lines = d.lines.map(l => ({...l, book: ''}));
  }
}

// F-STK-N01/N02 原文「货权位置质量冻结各自独立」: owner, location and customer restriction are read from the chosen lot.
export function stockControlScope(s, d, required = true) {
  const b = s.batches.find(row => row.id === d.fields['批次'] && row.org === d.org);
  check(b || !required, '请选择本组织的批次');
  d.fields['货主'] = b?.owner || (b ? '本法人' : '');
  d.fields['位置'] = b?.location || '';
  d.fields['限定客户'] = b?.customer || '';
}

// F-COUNT-N02 原文「提交冻结或快照方式」: the snapshot moment is written by the system at submission; a freeze count also
// holds every counted lot until the count is executed, returned or withdrawn.
export function captureCountMethod(s, d, user) {
  captureCountScope(s, d, user);
  const method = d.fields['盘点方式'];
  check(countMethods.includes(method), '请选择盘点方式：快照或冻结');
  d.fields['快照时点'] = `${d.date} · 提交时第 ${s.moves.length} 笔库存流水后`;
  if (method !== '冻结') {
    d.countFreeze = null;
    return;
  }
  const holds = [];
  for (const id of [...new Set(d.lines.map(l => l.batch))]) {
    const b = s.batches.find(row => row.id === id);
    if (!b) continue;
    prepareStock(s, b);
    check(!b.transit, '在途批次不能冻结盘点：' + b.id);
    if (!(b.qty > 0) || !b.ranges.length) continue;
    holds.push(holdStock(s, b, d.id, {ranges: copy(b.ranges), reason: '盘点冻结 ' + d.id, kind: '盘点冻结'}).id);
  }
  d.countFreeze = {holds, frozenOn: d.date, moveIndex: s.moves.length};
}
export function releaseCountFreeze(s, d, reason) {
  const active = (s.holds || []).filter(h => h.source === d.id && h.kind === '盘点冻结' && h.active);
  for (const h of active)
    releaseStock(
      s,
      s.batches.find(b => b.id === h.batch),
      h.id,
      reason
    );
  if (d.countFreeze && active.length) d.countFreeze.released = {reason, holds: active.map(h => h.id)};
}
// A frozen count adjusts from a book nothing could move; a controlled movement that bypassed the hold sends it back.
export function requireFrozenCountUnchanged(s, d) {
  if (d.fields['盘点方式'] !== '冻结') return;
  for (const l of d.lines) {
    const b = s.batches.find(row => row.id === l.batch);
    check(b && q(b.qty) === q(l.countSnapshot?.qty), `盘点冻结期间批次 ${l.batch} 数量发生变化，请退回后重新盘点`);
  }
}
// F-COUNT-N06 原文「实盘减账面；盘盈不能抵损耗定额」: gains and losses are totalled separately and never netted.
// WP-FIX PUR-17 (v1.0 §9.3 WH-03; §14.4 U19): the registered loss quota (定额损耗) is compared with the counted loss only;
// the excess over the quota is computed separately and goes to a loss approval. Without a registered quota no quota is
// assumed and no excess is computed (the loss is booked as before); the summary says the quota is not registered.
export function countDifferenceSummary(lines, fields) {
  const rows = (lines || []).map(l => {
    const book = l.countSnapshot?.qty ?? l.book;
    const delta =
      book === '' || book == null || l.actual === '' || l.actual == null ? null : q(Number(l.actual) - Number(book));
    return {id: l.id, batch: l.batch, book, actual: l.actual, delta};
  });
  const gain = q(rows.filter(r => r.delta > 0).reduce((n, r) => n + r.delta, 0)),
    loss = q(rows.filter(r => r.delta < 0).reduce((n, r) => n - r.delta, 0));
  const quotaText = String(fields?.['定额损耗'] ?? '').trim(),
    quota = quotaText === '' ? 0 : q(Number(quotaText));
  check(quotaText === '' || (Number.isFinite(Number(quotaText)) && Number(quotaText) >= 0), '定额损耗须为非负数字');
  return {
    rows,
    gain,
    loss,
    quota: quotaText === '' ? null : quota,
    quotaRegistered: quotaText !== '',
    excess: quotaText === '' ? null : q(Math.max(0, loss - quota))
  };
}
// The excess quantity taken from the loss lines in their order (盘盈不抵减定额: gains never reduce the loss).
export function allocateCountExcess(rows, excess) {
  let rest = excess || 0;
  const out = new Map();
  for (const row of rows.filter(r => r.delta < 0)) {
    const take = q(Math.min(rest, -row.delta));
    if (take > 0) out.set(row.id, take);
    rest = q(rest - take);
  }
  return out;
}
export const countExcessAccount = '1901 待处理财产损溢';
// WP-FIX AUD-1-purchase-warehouse-8 (PUR-17, §14.4 U19, §14.5): the page entry of the excess-loss approval says why the
// current user cannot approve (empty when they can), with the same rule countLossAction enforces.
export const countLossClassifications = ['正常损失', '非正常损失'];
export function countLossBlock(state, d, user) {
  if (d?.code !== 'COUNT' || !d.excessLoss) return '该盘点没有超定额损失';
  if (d.excessLoss.status !== '待损失审批') return '超定额损失已审批';
  if (user?.role !== '审核员' || user.id === d.maker || user.id === d.excessLoss.executedBy)
    return '超定额损失须由独立审批岗位（审核员，且不是盘点经办人或执行人）批准';
  return '';
}
// An independent reviewer (not the count's maker or executor) approves the excess loss as a normal or abnormal loss:
// Dr 6602 管理费用 / Cr 1901 for the posted excess value.
export function countLossAction(state, action, payload, user) {
  const s = copy(state),
    d = s.docs[payload.count];
  check(action === 'approve', '不支持的盘点损失审批动作');
  check(d?.code === 'COUNT' && d.excessLoss?.status === '待损失审批', '该盘点没有待审批的超定额损失');
  check(
    user?.role === '审核员' && user.id !== d.maker && user.id !== d.excessLoss.executedBy,
    '超定额损失须由独立审批岗位批准'
  );
  check(['正常损失', '非正常损失'].includes(payload.classification), '请明确正常或非正常损失');
  check(String(payload.reason || '').trim(), '请填写损失审批依据');
  const date = s.accessDate || d.date;
  journal(s, {
    source: d.id + '-EXCESS',
    type: '盘点超定额损失审批',
    period: d.fields?.['期间'] || String(date).slice(0, 7),
    org: d.org,
    date,
    maker: user.id,
    lines: [
      {account: '6602 管理费用', debit: d.excessLoss.value / 100, aux: d.id},
      {account: countExcessAccount, credit: d.excessLoss.value / 100, aux: d.id}
    ]
  });
  Object.assign(d.excessLoss, {
    status: '已批准损失',
    classification: payload.classification,
    reason: String(payload.reason).trim(),
    approvedBy: user.id,
    approvedOn: date
  });
  d.version++;
  audit(s, d.id, user, '批准盘点超定额损失', payload.reason);
  s.revision = (s.revision || 0) + 1;
  return s;
}
