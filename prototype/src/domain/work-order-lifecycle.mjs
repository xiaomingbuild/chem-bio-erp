// WP-FIX QA-15 (§5 订单状态): the life cycle of a work order is separate from the approval of its plan document. A plan
// that is approved and released (document status 已完成) is a work order 已下达; it is 执行中 once material is issued or a
// report is executed; 已完工 when production declares it complete (every executed report fully completed into output);
// 已关闭 after an independent reviewer checks that no material is left at the line and the cost is confirmed; 异常中止 when
// an independent reviewer stops it with a reason. Completed, closed and stopped orders take no further issue or report.
import {copy, requireThat as check, quantity, validDate, audit, notApprover, docApprovers} from './core.mjs';
import {requireAccess} from './authorization.mjs';
import {materialPosition} from './production.mjs';
import {executionBaseQuantities} from './weighing-control.mjs';

export const workOrderStates = ['已下达', '执行中', '已完工', '已关闭', '异常中止'];
const live = d => d && !['已取消', '已作废'].includes(d.status);
const docsOf = (s, code, order) =>
  Object.values(s.docs).filter(d => d.code === code && live(d) && d.fields?.['工单'] === order);
function reportFinished(s, report) {
  return quantity(
    Object.values(s.docs)
      .filter(d => d.code === 'FIN' && d.status === '已完成')
      .reduce((n, d) => {
        const rows = d.finishSourceAllocations;
        if (Array.isArray(rows))
          return n + rows.filter(row => row.source === report).reduce((m, row) => m + Number(row.sourceQty || 0), 0);
        return n + (d.fields?.['来源批'] === report ? Number(d.fields['来源数量'] || 0) : 0);
      }, 0)
  );
}
export function workOrderStatus(s, order) {
  const w = s.workOrders?.[order];
  if (!w) return null;
  if (w.lifecycle?.status && w.lifecycle.status !== '已下达') return w.lifecycle.status;
  const started =
    docsOf(s, 'ISS', order).some(d => d.status === '已完成' || d.issueDispatch) ||
    docsOf(s, 'EXEC', order).some(d => d.status === '已完成') ||
    (w.materialLots || []).length > 0 ||
    w.opening;
  return started ? '执行中' : '已下达';
}
// Called before an issue, a report or a completion of the order is executed.
export function requireWorkOrderOpen(s, order, code) {
  const status = workOrderStatus(s, order);
  if (!status) return;
  if (code === 'FIN') check(status !== '已关闭', '工单已关闭，不能再办理完工入库');
  else
    check(
      !['已完工', '已关闭', '异常中止'].includes(status),
      `工单${status}，不能再${code === 'ISS' ? '领料' : '投料报工'}`
    );
}
export function workOrderLifecycleAction(state, payload, user) {
  const s = copy(state),
    order = payload?.order,
    w = s.workOrders?.[order],
    plan = s.docs[order];
  check(w && plan?.code === 'PLAN', '工单不存在');
  user = requireAccess(s, user, payload.action === 'complete' ? 'execute' : 'approve', plan, 'PLAN');
  const requestId = String(payload.requestId || '').trim(),
    reason = String(payload.reason || '').trim(),
    date = validDate(payload.date || s.accessDate || plan.date);
  check(requestId, '工单状态变更缺少本次办理标识');
  check(reason, '请填写工单状态变更依据');
  const history = w.lifecycle?.history || [],
    prior = history.find(row => row.requestId === requestId);
  if (prior) {
    check(
      prior.action === payload.action && prior.by === user.id && prior.reason === reason,
      '同一工单状态变更标识对应不同内容'
    );
    return state;
  }
  const current = workOrderStatus(s, order);
  let next;
  if (payload.action === 'complete') {
    check(user.role === '执行员', '工单完工由生产执行岗位声明');
    notApprover(docApprovers(plan), user);
    check(current === '执行中', '只有执行中的工单可以完工');
    check(
      !docsOf(s, 'EXEC', order).some(d => ['待审核', '已批准'].includes(d.status)) &&
        !docsOf(s, 'ISS', order).some(d => ['待审核', '已批准'].includes(d.status)),
      '工单仍有送审或已批准未执行的领料、报工'
    );
    const open = docsOf(s, 'EXEC', order)
      .filter(d => d.status === '已完成')
      .filter(d => reportFinished(s, d.id) < executionBaseQuantities(s, d).qty); // WP-FIX AUD-1-quality-production-1 (QA-12): the report input in kg
    check(!open.length, '报工尚未全部完工入库：' + open.map(d => d.id).join('、'));
    next = '已完工';
  } else if (payload.action === 'close') {
    check(user.role === '审核员', '工单关闭须由独立审核员办理');
    check(current === '已完工' || current === '异常中止', '只有已完工或异常中止的工单可以关闭');
    const period = String(date).slice(0, 7),
      position = materialPosition(s, order, period);
    check(quantity(position.unused) === 0, `工单仍有线边余料 ${position.unused} kg，须退料或投料后关闭`);
    if (position.used > 0)
      check(
        (s.costRuns || []).some(r => r.order === order && r.status === '已确认'),
        '工单成本尚未确认，不能关闭'
      );
    check(
      !docsOf(s, 'FIN', order).some(d => ['待审核', '已批准'].includes(d.status)),
      '工单仍有送审或已批准未执行的完工入库'
    );
    next = '已关闭';
  } else if (payload.action === 'abort') {
    check(user.role === '审核员', '工单异常中止须由独立审核员办理');
    check(!['已关闭', '异常中止'].includes(current), '工单已关闭或已中止');
    for (const r of (s.reservations || []).filter(r => r.order === order && r.status === '已预约')) {
      r.status = '已失效';
      r.releasedBy = '工单异常中止';
    }
    next = '异常中止';
  } else check(false, '不支持的工单状态变更');
  w.lifecycle = {
    status: next,
    history: [...history, {requestId, action: payload.action, from: current, to: next, by: user.id, date, reason}]
  };
  plan.workOrderStatus = next;
  audit(s, order, user, '工单' + next, reason);
  s.revision++;
  return s;
}
// WP-FIX QA-15 R1: the life-cycle actions the plan detail page offers the current user, each with what blocks it now
// ('' when it can be done). The block is the action's own refusal on a trial run, so page and action cannot disagree.
const lifecycleLabels = {complete: '声明工单完工', close: '关闭工单', abort: '异常中止工单'};
export function workOrderLifecycleChoices(state, plan, user) {
  const order = plan?.id;
  if (plan?.code !== 'PLAN' || plan.status !== '已完成' || !state.workOrders?.[order]) return [];
  const current = workOrderStatus(state, order);
  const actions =
    user?.role === '执行员'
      ? ['已完工', '已关闭', '异常中止'].includes(current)
        ? []
        : ['complete']
      : user?.role === '审核员'
        ? [...(current === '已关闭' ? [] : ['close']), ...(['已关闭', '异常中止'].includes(current) ? [] : ['abort'])]
        : [];
  return actions.map(action => {
    let block = '';
    try {
      workOrderLifecycleAction(state, {order, action, reason: '页面预检', requestId: 'PREVIEW-' + action}, user);
    } catch (error) {
      block = error.message;
    }
    return {action, label: lifecycleLabels[action], block};
  });
}
