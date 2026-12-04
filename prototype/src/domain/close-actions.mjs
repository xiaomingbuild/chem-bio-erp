import {approverBlock, docApprovers} from './core.mjs';
import {moduleAllowed, operationAllowed} from './authorization.mjs';
import {activeProfitTransfer, closingChecks} from './ledger.mjs';

const physicalBlockers = new Set([
  'openingPeriod',
  'priorPeriods',
  'physical',
  'materialReturns',
  'otherStock',
  'stockTransformations',
  'transferDifferences'
]);

export function closeActionState(
  state,
  document,
  user,
  period = document?.fields?.['期间'] || '2026-09',
  org = document?.org || user.scope || state.organization
) {
  const checks = closingChecks(state, {period, org});
  const pending = checks.filter(row => !row.ok);
  const cutoffBlockers = pending.filter(row => physicalBlockers.has(row.id));
  const transferBlockers = closingChecks(state, {period, org, includeTransfer: false}).filter(row => !row.ok);
  const fullScope = !user.warehouses?.length && moduleAllowed(user, 'CLOSE');
  // The approver of the 结账单 cannot carry out its cutoff, transfer or close (same rule as the domain commands).
  const approverReason =
    document?.status === '已批准' && user.role === '执行员' && !state.periods[period]?.closed
      ? approverBlock(docApprovers(document), user)
      : null;
  const canExecute =
    fullScope &&
    document?.status === '已批准' &&
    user.role === '执行员' &&
    operationAllowed(user, 'execute') &&
    !state.periods[period]?.closed &&
    !approverReason;
  return {
    checks,
    pending,
    cutoffBlockers,
    transferBlockers,
    profit: activeProfitTransfer(state, period, org),
    fullScope,
    canExecute,
    approverReason
  };
}
