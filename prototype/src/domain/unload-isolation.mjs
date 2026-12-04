// WP-FIX PUR-11 (v1.0 §6.2: 先卸后检): goods unloaded before inspection either enter a configured quarantine location of
// the receiving warehouse, or the receipt carries an isolation permit registered at submission (basis and owner); then
// the unloaded batch is placed under a controlled hold (先卸后检隔离) until quality releases it (releaseUnloadIsolation,
// called by the REL execution). A receipt into a normal location without the permit is stopped at submission and execution.
import {requireThat as check} from './core.mjs';
import {holdStock, releaseStock} from './inventory.mjs';
import {warehouseLocationValid} from './warehouse-configuration.mjs';

const text = value => String(value ?? '').trim();
const unloadThenInspect = d => d?.code === 'RCV' && (d.fields?.['收货模式'] || '先卸后检') === '先卸后检';
export function normalLocationLines(s, d) {
  return d.lines.filter(line => !warehouseLocationValid(s, d.org, line.location, d.date, true));
}
export function captureUnloadIsolation(s, d, {type, values = {}} = {}) {
  if (!unloadThenInspect(d) || type !== 'submit') return;
  if (values.unloadIsolation) {
    const basis = text(values.unloadIsolation.basis),
      owner = text(values.unloadIsolation.owner);
    check(basis && owner, '先卸后检隔离接收许可须填写隔离依据和责任人');
    d.unloadIsolation = {basis, owner, requestedOn: s.accessDate || d.date};
  } else if (!normalLocationLines(s, d).length) delete d.unloadIsolation;
}
export function requireUnloadIsolation(s, d) {
  if (!unloadThenInspect(d)) return null;
  const normal = normalLocationLines(s, d);
  if (!normal.length) return null;
  check(
    d.unloadIsolation?.basis && d.unloadIsolation?.owner,
    `先卸后检的货物须入隔离库位（待检区），或在送审时登记隔离接收许可；${normal.map(line => line.id + ' ' + line.location).join('、')} 不是隔离库位`
  );
  return d.unloadIsolation;
}
export function applyUnloadIsolation(s, d, user) {
  const permit = requireUnloadIsolation(s, d);
  if (!permit) return;
  const holds = [];
  for (const line of normalLocationLines(s, d)) {
    const b = s.batches.find(row => row.id === line.batch && row.originReceipt === d.id);
    if (b && Number(b.qty) > 0)
      holds.push(
        holdStock(s, b, d.id, {qty: b.qty, reason: '先卸后检隔离接收：' + permit.basis, kind: '先卸后检隔离'}).id
      );
  }
  d.unloadIsolation = {...permit, holds, executedBy: user.id, executedOn: s.accessDate || d.date};
}
// WP-FIX F7a R1 (PUR-11): the quality release (REL) of a batch ends its 先卸后检隔离 hold from the receipt that placed it;
// other holds of the batch (manual, recall, count …) are untouched and still stop the release.
export function releaseUnloadIsolation(s, b, release, user) {
  const holds = (s.holds || []).filter(
    h => h.batch === b.id && h.active && h.kind === '先卸后检隔离' && h.source === b.originReceipt
  );
  for (const hold of holds) {
    releaseStock(s, b, hold.id, `质量放行 ${release.id} 解除先卸后检隔离`);
    Object.assign(hold, {releasedBy: user?.id, releaseSource: release.id});
  }
  const receipt = s.docs[b.originReceipt];
  if (holds.length && receipt?.unloadIsolation)
    receipt.unloadIsolation = {...receipt.unloadIsolation, releasedBy: release.id, releasedOn: release.date};
  return holds;
}
