// WP-04 R4a: moved verbatim from erp-store.mjs (declarations in their original order).
import {create} from './document-create.mjs';
import {editable} from './document-edit.mjs';
import {ensure, log} from './context.mjs';
import {lineDefaults} from './document-model.mjs';
import {requireAccess} from './authorization.mjs';
import {seedRoute} from './seed.mjs';

// F-SEED-N01: a seed withdrawal starts from an approved or released fermentation plan; its work order and product come
// from the plan and stay read-only. An open draft of the same plan is reopened instead of creating a second one.
export function createSeedRequestFromPlan(state, modules, planId, user) {
  const plan = state.docs[planId];
  ensure(
    plan?.code === 'PLAN' && ['已批准', '已完成'].includes(plan.status),
    '只有已批准或已下达的生产计划可以发起菌种取用'
  );
  requireAccess(state, user, 'read', plan, 'PLAN');
  requireAccess(state, user, 'read', {...plan, code: 'SEED'}, 'SEED');
  ensure(seedRoute(plan)?.needsSeed, '该计划的生产路线不启用菌种取用；仅发酵路线办理');
  const existing = Object.values(state.docs).find(row => row.code === 'SEED' && row.source === planId && editable(row));
  if (existing) return {s: state, id: existing.id, existing: true};
  const result = create(state, modules, 'SEED', user),
    s = result.s,
    d = s.docs[result.id];
  d.org = plan.org;
  d.date = [plan.date, s.accessDate].filter(Boolean).sort().at(-1);
  d.source = plan.id;
  d.sourceSnapshot = {
    plan: plan.id,
    version: plan.version,
    product: plan.fields['产品'],
    route: plan.fields['生产路线']
  };
  d.fields['工单'] = plan.id;
  d.lines = [{...lineDefaults('seed'), qty: ''}];
  log(s, d, user, '承接发酵工单菌种取用', plan.id + ' · ' + plan.fields['产品']);
  s.revision++;
  return result;
}
