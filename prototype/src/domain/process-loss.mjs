// WP-FIX CST-04 (§12.3 CO-06; §7.5 “差额不自动判损耗”): the loss of a completion — the process balance difference between
// input and output — is recorded as 待判定. Before the cost of the period is reviewed, an authorised reviewer (审核员,
// neither the maker nor the executor of the completion) splits it into normal loss, borne by the output, and abnormal
// loss, valued separately and expensed when the cost is confirmed. Repeating the same request changes nothing.
import {copy, requireThat as check, quantity, audit} from './core.mjs';
import {requireAccess} from './authorization.mjs';

export function processLossAction(state, payload, user) {
  const s = copy(state),
    d = s.docs[payload?.finish];
  check(d?.code === 'FIN' && d.status === '已完成', '请选择已执行的完工入库单');
  user = requireAccess(s, user, 'approve', d, 'FIN');
  check(user.role === '审核员', '完工损耗的正常与非正常划分须由授权审核员办理');
  const loss = d.processLoss;
  check(loss, '该完工单没有待判定的工序损耗');
  const requestId = String(payload.requestId || '').trim(),
    reason = String(payload.reason || '').trim(),
    normal = quantity(payload.normal),
    abnormal = quantity(payload.abnormal);
  check(requestId, '损耗判定缺少本次办理标识');
  if (loss.requestId === requestId) {
    check(
      loss.normal === normal && loss.abnormal === abnormal && loss.reason === reason && loss.by === user.id,
      '同一损耗判定标识对应不同内容'
    );
    return state;
  }
  check(loss.status === '待判定', '该完工损耗已经判定；如需更正请在成本确认前另行办理成本修订');
  check(user.id !== d.maker && user.id !== d.executedBy, '损耗判定人须不同于完工经办人和执行人');
  check(reason, '请填写正常与非正常损耗的划分依据');
  check(
    Number.isFinite(normal) &&
      Number.isFinite(abnormal) &&
      normal >= 0 &&
      abnormal >= 0 &&
      quantity(normal + abnormal) === quantity(loss.qty),
    `正常损耗与非正常损耗之和须等于待判定损耗 ${loss.qty} kg`
  );
  const order = d.fields['工单'],
    confirmed = (s.costRuns || []).some(
      r => r.order === order && r.status === '已确认' && r.period >= String(d.date).slice(0, 7)
    );
  check(!confirmed, '该期间成本已经确认，不能再改变损耗划分');
  Object.assign(loss, {status: '已判定', normal, abnormal, reason, by: user.id, on: s.accessDate || d.date, requestId});
  d.version++;
  audit(s, d.id, user, '完工损耗判定', '正常 ' + normal + ' kg，非正常 ' + abnormal + ' kg：' + reason);
  s.revision++;
  return s;
}
// WP-FIX CST-04 R1: the page entry of the judgement, named by the cost gap that waits for it, and what keeps the current
// user from it ('' when the user may judge now; the action re-checks everything).
export const PROCESS_LOSS_ENTRY = '完工入库单详情「完工损耗判定」';
export function processLossBlock(state, d, user) {
  const loss = d?.processLoss;
  if (!loss) return '该完工单没有工序损耗';
  if (loss.status !== '待判定') return '完工损耗已判定';
  if (user?.role !== '审核员') return '由授权审核员（不同于完工经办人和执行人）划分正常与非正常损耗';
  if (user.id === d.maker || user.id === d.executedBy) return '损耗判定人须不同于完工经办人和执行人';
  return '';
}
