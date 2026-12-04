import {configurationCommand} from './domain/configuration.mjs';
import {productionRouteAction} from './domain/production-route.mjs';
import {routeForRecipeTemplate} from './domain/production.mjs';
import {effectiveMaterialChoices} from './domain/material-coding.mjs';
import {users} from './domain/context.mjs';
import {requireThat as check} from './domain/core.mjs';
// Only demoSeed invokes this explicit new demonstration workflow. Loading old storage never invokes it.
export function publishDemoPlanRoute(state, order) {
  const [maker, reviewer, , , admin] = users,
    plan = state.docs[order];
  check(plan?.code === 'PLAN' && plan.status === '已批准', '演练路线补证须先批准原计划');
  const capability = routeForRecipeTemplate(plan.fields.生产路线),
    date = [state.accessDate, plan.date].filter(Boolean).sort().at(-1),
    product = effectiveMaterialChoices(state, {org: plan.org, date: plan.date}).find(x => x.name === plan.fields.产品);
  check(capability && product, '演练工单须有既有模板能力和已发布产品');
  const content = {
    template: capability.key,
    steps: [...capability.steps],
    products: [product.id],
    needsSeed: capability.needsSeed,
    needsEquipment: capability.needsEquipment,
    strains: capability.needsSeed
      ? [
          ...new Set(
            state.seedBank
              .filter(x => x.org === plan.org && x.allowedProducts?.includes(plan.fields.产品))
              .map(x => x.strain)
          )
        ]
      : [],
    resources: [],
    basis: 'SIM原演练工单模板和保藏资料核对，新增共同路线依据；非原审批历史'
  };
  const made = configurationCommand(
    state,
    'draft',
    {
      type: 'productionRoute',
      org: plan.org,
      key: 'SIM-ROUTE-' + order,
      name: 'SIM演练工单共同路线补证',
      effective: plan.date,
      scope: {contract: order},
      content,
      requestId: 'SIM-ROUTE-DRAFT-' + order
    },
    maker
  );
  let s = made.s;
  for (const [action, user, extra] of [
    ['save', maker, {evidence: content.basis, sourceKind: '演示资料'}],
    ['simulate', maker],
    ['submit', maker],
    ['approve', reviewer],
    ['publish', admin]
  ]) {
    const r = s.configuration.find(x => x.id === made.id);
    s = configurationCommand(
      s,
      action,
      {id: r.id, editRevision: r.editRevision, requestId: 'SIM-ROUTE-' + action + '-' + order, ...extra},
      user
    ).s;
  }
  return productionRouteAction(
    s,
    'confirmLegacySupplement',
    {
      order,
      config: made.id,
      date,
      reason: 'SIM独立核对原演练工单能力及已发布路线；后续新子单共同采用本次依据',
      requestId: 'SIM-ROUTE-CONFIRM-' + order
    },
    reviewer
  );
}
