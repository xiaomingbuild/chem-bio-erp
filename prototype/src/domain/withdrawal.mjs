// WP-04 R4a: moved verbatim from erp-store.mjs (declarations in their original order).

// Generic X5: finance documents have no side effect before execution, so an
// approved but unexecuted version is withdrawn instead of being stranded.
export const financeWithdrawCodes = [
  'SET',
  'AP',
  'PAY',
  'AR',
  'CASH',
  'CREDIT',
  'ALLOC',
  'WIP',
  'JOINT',
  'LOSS',
  'VAR',
  'VOUCH',
  'FA'
];
// Physical instructions are equally side-effect free until executed; receipts
// with pre-unload inspection and dispatched transfers already carry facts.
const physicalWithdrawCodes = ['SHIP', 'COUNT', 'RET', 'OUT', 'TANK', 'RECOV', 'ENV', 'STK', 'REL', 'SEED', '3PL']; // F-SEED X5: SEED added // F-3PL-X5: an outside receipt moves nothing before execution
physicalWithdrawCodes.push('WARN', 'PKG'); // F-WARN-X5 / F-PKG-X5: an approved rule not yet enabled or containers not yet issued carry no fact
export function physicalWithdrawable(d) {
  return (
    physicalWithdrawCodes.includes(d.code) ||
    (d.code === 'RCV' && d.fields?.收货模式 !== '先检后卸') ||
    (d.code === 'MOV' && !d.transfer) ||
    (d.code === 'QC' && !d.preUnloadArrival)
  );
}
// A contract or sourcing award is a commitment without facts until it is signed or converted into orders; an award
// whose orders or contract drafts have all been cancelled again holds none.
export const commitmentWithdrawable = (d, s) =>
  d.code === 'CTR' ||
  (d.code === 'SRC' &&
    Object.values(d.transferRequests || {}).every(request => s?.docs?.[request.child]?.status === '已取消'));
