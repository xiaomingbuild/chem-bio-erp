// WP-FIX CLOSE-ui-p2-1 (AUD-1-ui-e2e-6; UI-14, ORG-01, §13.1): who may act on a document's current step. The detail
// page's 提交 / 批准 / execute buttons and the status fields 可办理人员 and 具名岗位 read these same checks, so the people
// and posts shown are exactly the ones the buttons let act. The domain commands still enforce their own rules.
import {canAccess, sameActor} from './access.mjs';
import {editable} from '../domain/document-edit.mjs';
import {currentApprover} from '../domain/post-authorization.mjs';
import {canExecute} from '../workbench.mjs';

// 提交: a draft or returned document, by its own maker.
export const canSubmitDocument = (d, user) => !!d && !!user && editable(d) && sameActor(d.maker, user.id);
// 批准 / 驳回: the current approver of the approval plan, with the approve operation and a reviewing role.
export const canApproveDocument = (state, d, user) =>
  !!d &&
  !!user &&
  canAccess(user, [
    ['sameAs', () => currentApprover(state, d)],
    ['operations', () => 'approve'],
    ['roles', () => ['审核员', '记账员']]
  ]);
// Execute (下达、入库、记账 …): an approved document, by the executor (the bookkeeper for vouchers) who did not approve it.
export const canExecuteDocument = (d, user) => !!d && !!user && d.status === '已批准' && canExecute(d, user);

const viewChecks = {
  C: (state, d, user) => canSubmitDocument(d, user),
  A: canApproveDocument,
  E: (state, d, user) => canExecuteDocument(d, user)
};
// The users who can act on the current step, or null when the step is not one of the three button steps.
export function documentActors(state, d, progress, list) {
  const check = viewChecks[progress?.view];
  return check
    ? list.filter(user => {
        try {
          return check(state, d, user);
        } catch {
          return false;
        }
      })
    : null;
}
