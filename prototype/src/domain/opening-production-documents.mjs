import {create} from './document-create.mjs';
import {lineDefaults} from './document-model.mjs';
import {save} from './document-edit.mjs';
import {requireAccess} from './authorization.mjs';
import {requireThat as check, validDate} from './core.mjs';
import {openingCompletionBalance} from './opening-production.mjs';
import {costInputs, productionRoutes} from './production.mjs';
export function openingProductionDraft(state, modules, order, code, user, period = '2026-09') {
  const parent = state.docs[order],
    w = state.workOrders[order];
  check(parent && w?.opening, '请选择期初工单');
  user = requireAccess(state, user, 'create', parent, code);
  check(['FIN', 'WIP', 'EXEC', 'ISS'].includes(code), '不支持的期初承接单据');
  const existing = Object.values(state.docs).find(
    d =>
      d.code === code &&
      (d.source === order || (code === 'WIP' && d.fields.工单 === order)) &&
      ['草稿', '已退回', '待审核', '已批准'].includes(d.status) &&
      (code !== 'WIP' || d.fields.期间 === period)
  );
  if (existing) {
    requireAccess(state, user, 'read', existing, code);
    return {state, id: existing.id};
  }
  const {s, id} = create(state, modules, code, user),
    date = validDate(
      new Date(Date.UTC(Number(period.slice(0, 4)), Number(period.slice(5, 7)), 0)).toISOString().slice(0, 10)
    ),
    fields = {工单: order, 业务日期: date};
  let lines;
  if (code === 'FIN') {
    const qty = openingCompletionBalance(state, order);
    check(qty > 0, '期初在制已经全部承接完工');
    Object.assign(fields, {来源批: order, 来源数量: qty, 留样数量: 0, 损耗数量: 0, 仓库: '成品库'});
    // Use the same complete output row as browser hydration before freezing approval basis.
    lines = [
      {
        ...lineDefaults('output'),
        id: 'L1',
        item: parent.fields.产品,
        batch: 'FG-' + id,
        qty,
        unit: 'kg',
        location: '成品库 C-02'
      }
    ];
  } else if (code === 'WIP') {
    const input = costInputs(state, order, period);
    Object.assign(fields, {
      期间: period,
      本期投入: 0,
      完工数量: input.completed,
      在制数量: input.wip,
      材料完工程度: input.materialCompletion,
      加工完工程度: input.processingCompletion
    });
    lines = [
      {
        id: 'L1',
        object: parent.legacyKey || order,
        order,
        item: parent.fields.产品,
        input: (input.material + input.expense + input.lineValue) / 100,
        completed: input.completed,
        wip: input.wip,
        equivalent: input.processingCompletion
      }
    ];
  } else if (code === 'EXEC') {
    const route = productionRoutes.find(r => r.key === w.route);
    Object.assign(fields, {
      产品: parent.fields.产品,
      设备: parent.fields.设备,
      生产路线: w.route,
      实投数量: 0,
      称量数量: 0,
      工序产出量: 0
    });
    lines = w.materialLots
      .filter(l => l.qty > l.used + l.returned)
      .map((l, i) => ({
        id: 'L' + (i + 1),
        item: l.item,
        batch: l.batch,
        qty: 0,
        output: 0,
        phase: route.steps[0],
        operator: user.name
      }));
    check(lines.length, '没有可继续实投的线边余料');
  } else {
    fields.领用部门 = parent.fields.领用部门;
    lines = [];
  }
  let next = save(s, modules, id, {fields, lines}, user);
  next.docs[id].source = order;
  next.docs[id].openingContinuation = true;
  return {state: next, id};
}
