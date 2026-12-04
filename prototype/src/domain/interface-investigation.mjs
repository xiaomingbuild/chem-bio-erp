import {copy, requireThat as check, audit} from './core.mjs';
import {requireAccess} from './authorization.mjs';
import {users, effectiveUser} from './context.mjs';
import {stableConfigurationValue as fingerprint} from './configuration-rules.mjs';
import {requireInterfaceHandler, applyInterfaceState} from './interface-routing.mjs';
const now = () => new Date().toISOString();
const eventBasis = e =>
  fingerprint({
    id: e.id,
    source: e.source,
    rule: e.rule,
    object: e.object,
    org: e.org,
    objectVersion: e.objectVersion,
    payload: e.payload,
    fingerprint: e.fingerprint,
    attempts: e.attempts,
    status: e.status,
    ownershipEvidence: e.ownershipEvidence
  });
function operator(s, user, event, operation = 'execute') {
  // WP-FIX INT-01 (§13.2, Q12/Q13): the handler is a holder of the posts the event's interface route names (the original
  // operator roles when the state has no route record); a route awaiting enterprise confirmation stops the task.
  const actor = requireAccess(s, effectiveUser(s, user), operation, event, 'OPS');
  requireInterfaceHandler(s, actor, event);
  return actor;
}
export function investigationCandidates(s, event) {
  return users.flatMap(user => {
    try {
      return [operator(s, user, event)];
    } catch {
      return [];
    }
  });
}
function unknown(event) {
  check(
    event?.source === event?.object &&
      event?.payload?.id === event?.object &&
      event?.payload?.org === event?.org &&
      event?.payload?.version === event?.objectVersion &&
      Number.isInteger(event?.objectVersion) &&
      event.objectVersion > 0,
    '原事件来源、组织和对象版本不一致'
  );
  check(event?.status === '结果未知', '仅对原结果未知事件办理查证责任任务');
  check(event.fingerprint === JSON.stringify(event.payload), '原接口事件快照已变化，不能查证其他版本');
}
export function investigationReceipt(s, event) {
  const receipts = (s.externalReceipts || []).filter(r => r.event === event.id);
  check(receipts.length <= 1, '原事件有多份回执，须先核对唯一业务事实');
  const ack = receipts[0];
  if (!ack) return {status: '发送失败', finding: '未找到业务回执', error: '原事件未接收，可按同一标识重试'};
  check(typeof ack.id === 'string' && ack.id.trim(), '原事件回执缺少有效回执编号');
  check((s.externalReceipts || []).filter(r => r.id === ack.id).length === 1, '回执编号重复，无法唯一追溯业务事实');
  check(
    ack.object === event.object &&
      ack.org === event.org &&
      ack.version === event.objectVersion &&
      ack.fingerprint === event.fingerprint,
    '回执对象、组织、版本或固定内容与原事件不一致'
  );
  if (['传输成功', '传输已接收', '已接收'].includes(ack.result))
    return {
      status: '结果未知',
      finding: '仅找到传输回执',
      receipt: ack.id,
      error: '仅确认传输接收，尚未确认业务处理；继续查原事件，不得重新发送'
    };
  check(['已同步', '已忽略'].includes(ack.result), '回执缺少明确合法的业务处理结果');
  return {status: ack.result, finding: '已找到业务回执', receipt: ack.id, error: ''};
}
export function investigationAction(state, action, payload, user) {
  const s = copy(state),
    event = (s.interfaceEvents || []).find(e => e.id === payload.id);
  check(event, '接口事件不存在');
  const actor = operator(s, user, event, ['draft', 'save'].includes(action) ? 'save' : 'execute');
  check(typeof payload.requestId === 'string' && payload.requestId.trim(), '请提供具名查证操作编号');
  const requestFingerprint = fingerprint({action, payload, user: actor.id});
  const old = (s.interfaceEvents || [])
    .flatMap(e => e.investigation?.requests || [])
    .find(r => r.requestId === payload.requestId);
  if (old) {
    check(old.fingerprint === requestFingerprint, '同一请求编号不能用于不同查证内容');
    return state;
  }
  unknown(event);
  let task = event.investigation;
  check(
    Number.isInteger(payload.expectedRevision) && payload.expectedRevision === (task?.revision || 0),
    '查证任务版本已变化，请重新核对原事件'
  );
  const previousOwner = task?.owner;
  if (['draft', 'save'].includes(action)) {
    check(
      payload.owner && investigationCandidates(s, event).some(u => u.id === payload.owner),
      '请选择对原事件有权限的真实责任人'
    );
    if (!task)
      event.investigation = task = {
        id: event.id + ':INVESTIGATION',
        event: event.id,
        revision: 0,
        status: '未分派',
        history: [],
        requests: [],
        checks: []
      };
    task.draft = {
      owner: payload.owner,
      reason: String(payload.reason || ''),
      maker: actor.id,
      eventBasis: eventBasis(event),
      savedAt: now()
    };
  } else {
    check(task, '请先保存责任候选并明确分派');
    if (action === 'assign') {
      check(task.draft?.maker === actor.id, '只有候选维护人可确认本次分派');
      check(task.draft.reason.trim(), '请填写分派或改派理由');
      check(task.draft.eventBasis === eventBasis(event), '保存后原事件已变化，请重新核对并保存');
      check(
        investigationCandidates(s, event).some(u => u.id === task.draft.owner),
        '候选责任人当前已无权接收原事件'
      );
      task.owner = task.draft.owner;
      task.reason = task.draft.reason;
      task.assignedBy = actor.id;
      task.assignedAt = now();
      task.assignedBasis = eventBasis(event);
      task.status = '待接收';
      delete task.accepted;
      delete task.draft;
    } else {
      check(task.owner === actor.id, '只有具名责任人可接收或提交查证结果');
      check(task.assignedBasis === eventBasis(event), '原事件或投递批次已变化，请重新分派当前待查事项');
      if (action === 'accept') {
        check(task.status === '待接收', '任务不在待接收状态');
        task.accepted = {user: actor.id, time: now(), assignmentRevision: task.revision};
        task.status = '已接收';
      } else if (action === 'query') {
        check(task.status === '已接收' && task.accepted?.user === actor.id, '请先由具名责任人接收任务');
        check(String(payload.evidence || '').trim(), '请填写原事件查证证据');
        const resolution = investigationReceipt(s, event);
        check(payload.finding === resolution.finding, '填写的查证结果与原事件实际回执不符');
        const record = {
          requestId: payload.requestId,
          event: event.id,
          objectVersion: event.objectVersion,
          fingerprint: event.fingerprint,
          user: actor.id,
          time: now(),
          finding: resolution.finding,
          evidence: payload.evidence,
          receipt: resolution.receipt,
          businessStatus: resolution.status
        };
        task.checks.push(record);
        event.status = resolution.status;
        event.receipt = resolution.receipt;
        event.error = resolution.error;
        applyInterfaceState(event); // WP-FIX INT-01: §13.2 state from the original receipt
        task.status = event.status === '结果未知' ? '已接收' : '已查证';
        if (event.status === '结果未知') task.assignedBasis = eventBasis(event);
        event.history.push({
          action: 'query',
          result: event.status,
          error: event.error,
          user: actor.id,
          time: record.time,
          investigation: task.id,
          evidence: payload.evidence
        });
      } else check(false, '未知查证责任动作');
    }
  }
  task.revision++;
  task.history.push({
    action,
    user: actor.id,
    time: now(),
    revision: task.revision,
    previousOwner,
    owner: task.owner,
    candidate: task.draft?.owner,
    reason: task.draft?.reason || task.reason,
    status: task.status,
    eventStatus: event.status
  });
  task.requests.push({requestId: payload.requestId, fingerprint: requestFingerprint});
  audit(s, event.source, actor, '接口查证责任' + action, event.id + ' · ' + task.status);
  s.revision = (s.revision || 0) + 1;
  return s;
}
