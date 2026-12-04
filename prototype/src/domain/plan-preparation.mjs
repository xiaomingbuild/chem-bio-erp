// F-PLAN-N06: after release (F-PLAN-N05) the workshop lead receives the execution-preparation tasks or, when preparation
// does not match, returns the order to planning (X1). A return withdraws only unexecuted issue and report tasks, keeps the
// reservation as a superseded version and the work-order record in history; once material is issued or a report is done
// the order can no longer be returned whole. The prototype has no separate 车间班长 role: the reviewer acts for it, and
// neither the planner who drafted the plan nor the executor who released it may decide.
import {copy, requireThat as check} from './core.mjs';

const releaseAction = '下达生产计划';
// Each release of a plan is numbered by its release events; a decision belongs to one release.
export function planRelease(s, d) {
  const events = (s.events || []).filter(e => e.document === d.id && e.action === releaseAction);
  return {number: events.length, by: events.at(-1)?.user || ''};
}
export function planPreparationDecision(s, d) {
  const release = planRelease(s, d);
  return (d.workshopDecisions || []).find(row => row.release === release.number) || null;
}
// Why the current user cannot decide, or '' — shared by the command and the page.
export function planPreparationBlock(s, d, user) {
  if (d?.code !== 'PLAN' || d.status !== '已完成') return '只有已下达的生产计划可由车间接收或退回';
  const w = s.workOrders?.[d.id];
  if (!w) return '工单尚未下达';
  if (w.opening) return '期初工单已在切换前开工，不经车间接收';
  if (planPreparationDecision(s, d))
    return '本次下达的执行准备任务已由车间' + (planPreparationDecision(s, d).status === '已承接' ? '接收' : '退回');
  if (user.role !== '审核员') return '执行准备任务须由车间班长（原型由审核员代表）接收或退回';
  if (user.id === d.maker) return '计划经办人不能接收或退回本人计划';
  if (planRelease(s, d).by === user.name) return '下达人不能同时接收执行准备任务';
  return '';
}
export function decidePlanPreparation(s, d, accept, user, values) {
  const requestId = String(values.requestId || '').trim(),
    reason = String(values.reason || '').trim();
  const block = planPreparationBlock(s, d, user);
  check(!block, block);
  check(requestId, '车间接收缺少本次操作标识');
  check(reason, accept ? '请填写执行准备核对依据' : '请填写准备不符的退回原因');
  const w = s.workOrders[d.id],
    release = planRelease(s, d),
    on = s.accessDate || d.date;
  const tasks = Object.values(s.docs).filter(
    row => ['ISS', 'EXEC'].includes(row.code) && row.source === d.id && row.status !== '已取消'
  );
  const decision = {
    release: release.number,
    status: accept ? '已承接' : '已退回',
    requestId,
    reason,
    by: user.id,
    on,
    tasks: tasks.map(row => row.id)
  };
  if (accept) {
    d.execution = '车间已接收，生产待执行';
    d.result = '执行准备任务已由车间接收：' + reason;
  } else {
    const started = tasks.filter(row => !['草稿', '已退回', '待审核', '已批准'].includes(row.status));
    check(
      !started.length && !(w.materialLots || []).length,
      `工单已有领料或报工事实（${started.map(row => row.id).join('、') || '已发料'}），不能整单退回计划；请查询原事件后办理更正`
    );
    for (const row of tasks) {
      row.status = '已取消';
      row.approval = '车间退回';
      row.execution = '未执行已取消';
      row.cancelReason = '车间退回计划：' + reason;
      row.cancelledBy = user.id;
      row.cancelledOn = on;
      row.version++;
    }
    const reservations = (s.reservations || []).filter(r => r.order === d.id && (r.status || '已预约') === '已预约');
    for (const r of reservations) {
      r.status = '已失效';
      r.supersededBy = '车间退回计划';
      r.returnedOn = on;
    }
    decision.reservations = reservations.map(r => r.id);
    decision.workOrder = copy(w);
    delete s.workOrders[d.id];
    d.status = '已退回';
    d.approval = '车间退回';
    d.execution = '准备不符已退回计划';
    d.reviewNote = '车间退回：' + reason;
    d.result = d.reviewNote;
  }
  (d.workshopDecisions ||= []).push(decision);
  return decision;
}
