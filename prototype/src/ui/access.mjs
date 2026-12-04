import {moduleAllowed, operationAllowed, recordAllowed} from '../domain/authorization.mjs';
export {
  moduleAllowed,
  operationAllowed,
  recordAllowed,
  requireAccess,
  resolveUser,
  permissionOperations
} from '../domain/authorization.mjs';
export {approverBlock, docApprovers} from '../domain/core.mjs';
export const sameActor = (left, right) => left === right;
// Ordered lazy rules preserve the original short-circuit and argument evaluation.
// Only explicitly requested checks run; domain mutations still enforce access.
export function canAccess(user, rules) {
  for (const [kind, read] of rules) {
    const value = read();
    switch (kind) {
      case 'roles':
        if (!value.includes(user.role)) return false;
        break;
      case 'modules':
        if (!moduleAllowed(user, value)) return false;
        break;
      case 'operations':
        if (!operationAllowed(user, value)) return false;
        break;
      case 'sameAs':
        if (!sameActor(user.id, value)) return false;
        break;
      case 'differentFrom':
        if (sameActor(user.id, value)) return false;
        break;
      case 'record':
        if (!recordAllowed(value[0], user, value[1])) return false;
        break;
      default:
        throw new Error('Unknown UI access rule: ' + kind);
    }
  }
  return true;
}
