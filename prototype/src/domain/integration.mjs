import {investigationAction} from './interface-investigation.mjs';
import {copy, requireThat as check, nextId, audit} from './core.mjs';
import {requireAccess, captureOwnership} from './authorization.mjs';
import {ruleAt} from './configuration.mjs';
import {externalInterfaceCatalog} from './external-interface-contract.mjs';
import {receiveLims} from './lims-inbound.mjs'; // WP-FIX CLOSE-qa11-config-3 (U20, Q12)
import {
  requireInterfaceHandler,
  interfaceResponsibility,
  initialPostingStatus,
  applyInterfaceState,
  recordInterfacePosting
} from './interface-routing.mjs';
const fingerprint = value => JSON.stringify(value);
export function sourceSnapshot(d) {
  return {
    id: d.id,
    code: d.code,
    org: d.org,
    date: d.date,
    version: d.version,
    status: d.status,
    fields: copy(d.fields),
    lines: copy(d.lines)
  };
}
function mapping(s, org, date = s.accessDate || '2026-09-30') {
  check(
    externalInterfaceCatalog.some(row => row.id === 'U8'),
    'U8接口未纳入统一外部接口目录'
  );
  const r = ruleAt(s, 'interface', 'U8', date, org);
  check(r && r.content.mode === '模拟', '来源组织没有已生效的U8模拟接口配置');
  check(
    r.content.writer === 'ERP' && r.content.source === 'ERP' && r.content.target === 'U8',
    '当前接口主写入方或方向不允许ERP发出业务快照'
  );
  return r;
}
function receive(s, event) {
  const previous = s.externalReceipts.find(r => r.event === event.id);
  if (previous) {
    check(previous.fingerprint === event.fingerprint, '相同接口事件内容已改变');
    return previous;
  }
  const current = s.externalObjects.find(r => r.object === event.object && r.org === event.org);
  let result = '已同步';
  if (current && current.version > event.objectVersion) result = '已忽略';
  else if (current && current.version === event.objectVersion) {
    check(fingerprint(current.payload) === fingerprint(event.payload), '同一对象版本出现不同内容，请核对双方来源');
    result = '已忽略';
  } else {
    const record = {
      id: current?.id || nextId(s, 'U8-OBJECT'),
      object: event.object,
      org: event.org,
      version: event.objectVersion,
      payload: copy(event.payload),
      event: event.id,
      rule: event.rule,
      ownershipEvidence: copy(event.ownershipEvidence),
      updatedAt: new Date().toISOString()
    };
    if (current) Object.assign(current, record);
    else s.externalObjects.push(record);
  }
  const receipt = {
    id: nextId(s, 'U8-ACK'),
    event: event.id,
    object: event.object,
    org: event.org,
    version: event.objectVersion,
    fingerprint: event.fingerprint,
    result,
    ownershipEvidence: copy(event.ownershipEvidence),
    time: new Date().toISOString()
  };
  s.externalReceipts.push(receipt);
  return receipt;
}
export function interfaceDifferences(s) {
  const ids = new Set([
    ...(s.interfaceEvents || []).map(e => e.object),
    ...(s.externalObjects || []).map(e => e.object)
  ]);
  return [...ids].map(id => {
    const d = s.docs[id],
      remote = (s.externalObjects || []).find(r => r.object === id && (!d || r.org === d.org)),
      snapshot = d && sourceSnapshot(d);
    const status = !d
      ? '本地来源缺失'
      : !remote
        ? '模拟端未接收'
        : d.version !== remote.version
          ? '版本不一致'
          : fingerprint(snapshot) !== fingerprint(remote.payload)
            ? '内容不一致'
            : '一致';
    return {
      id,
      source: id,
      org: d?.org || remote?.org,
      localVersion: d?.version,
      remoteVersion: remote?.version,
      status,
      detail:
        status === '一致'
          ? '双方来源字段与行明细一致'
          : status === '版本不一致'
            ? '本地 ' + d.version + ' / 模拟端 ' + remote.version
            : status
    };
  });
}
export function integrationAction(state, action, payload, user) {
  if (action === 'query') return investigationAction(state, 'query', payload, user);
  const s = copy(state);
  const operation = action === 'enqueue' ? 'create' : 'execute';
  user = requireAccess(s, user, operation, null, 'OPS');
  // WP-FIX CLOSE-qa11-config-3 (U20, Q12): an inbound LIMS result is recorded against the version in force, never applied.
  if (action === 'receiveLims') return receiveLims(s, payload, user) ? s : state;
  let event = s.interfaceEvents.find(e => e.id === payload.id);
  // WP-FIX INT-01 (§13.2, Q12/Q13): the voucher result is recorded by the route's voucher post; every other runtime action
  // by the holders of the route's exception posts (the original operator roles when the state has no route record).
  if (action === 'posting') {
    if (event) requireAccess(s, user, operation, event, 'OPS');
    if (!recordInterfacePosting(s, event, payload, user)) return state;
    event.history.push({
      action,
      result: event.status,
      postingStatus: event.postingStatus,
      user: user.id,
      time: new Date().toISOString()
    });
    audit(s, event.source, user, '登记接口凭证状态', event.id + ' · ' + event.postingStatus);
    s.revision++;
    return s;
  }
  requireInterfaceHandler(
    s,
    user,
    action === 'enqueue'
      ? {interface: 'U8', org: s.docs[payload.document]?.org || s.organization}
      : event || {org: s.organization},
    {enqueue: action === 'enqueue'}
  );
  if (action === 'enqueue') {
    const d = s.docs[payload.document];
    check(d, '接口来源单据不存在');
    requireAccess(s, user, operation, d, 'OPS');
    check(payload.eventId, '接口事件标识必填');
    const rule = mapping(s, d.org);
    const snapshot = sourceSnapshot(d),
      content = fingerprint(snapshot),
      old = s.interfaceEvents.find(e => e.id === payload.eventId);
    if (old) {
      check(old.fingerprint === content, '同一接口事件不能对应不同对象版本或内容');
      return s;
    }
    check(
      !s.interfaceEvents.some(e => e.object === d.id && e.org === d.org && e.status === '结果未知'),
      '该对象存在结果未知事件，请先查询原事件，不能另建事件绕过查证'
    );
    const responsibility = interfaceResponsibility(s, 'U8', d.org);
    event = {
      id: payload.eventId,
      object: d.id,
      source: d.id,
      org: d.org,
      objectVersion: d.version,
      payload: snapshot,
      fingerprint: content,
      rule: rule.id,
      ownershipEvidence: captureOwnership(s, d),
      status: '待发送',
      attempts: 0,
      history: [],
      maker: user.id,
      createdAt: new Date().toISOString(),
      interface: 'U8',
      responsibility,
      ...(responsibility ? {postingStatus: initialPostingStatus(responsibility)} : {})
    };
    applyInterfaceState(event);
    s.interfaceEvents.push(event);
  } else {
    check(event, '接口事件不存在');
    requireAccess(s, user, operation, event, 'OPS');
    check(event.fingerprint === fingerprint(event.payload), '固定发送内容与事件校验不符，请核对来源记录');
    if (action === 'send') {
      mapping(s, event.org);
      check(event.status !== '结果未知', '结果未知时先查原事件回执，不能新建事件重新发送');
      check(
        !s.interfaceEvents.some(
          e => e.id !== event.id && e.object === event.object && e.org === event.org && e.status === '结果未知'
        ),
        '同一对象的原事件结果未知，请先查证，其他已登记事件也不能绕过'
      );
      const outcome = payload.outcome || '成功';
      check(['成功', '失败', '未知已接收', '未知未接收'].includes(outcome), '请选择模拟传输结果');
      event.attempts++;
      event.error = '';
      let rejected = false;
      const known = s.externalReceipts.find(r => r.event === event.id);
      if (known && ['已同步', '已忽略'].includes(event.status)) {
        event.status = known.result;
        event.receipt = known.id;
      } else if (outcome === '失败') {
        event.status = '发送失败';
        event.error = '模拟连接失败，目标端未接收，可使用同一事件重试';
      } else if (outcome === '未知未接收') {
        event.status = '结果未知';
        event.error = '模拟响应超时，尚需查证原事件';
      } else {
        try {
          const ack = receive(s, event);
          event.status = outcome === '未知已接收' ? '结果未知' : ack.result;
          event.receipt = outcome === '未知已接收' ? undefined : ack.id;
          if (event.status === '结果未知') event.error = '模拟响应丢失，须查询原事件回执';
        } catch (e) {
          event.status = '发送失败';
          event.error = e.message;
          rejected = true;
        }
      }
      applyInterfaceState(event, {rejected}); // WP-FIX INT-01: §13.2 execution and acceptance state next to the delivery result
    } else throw Error('不支持的接口运行操作');
    event.history.push({
      action,
      result: event.status,
      error: event.error,
      user: user.id,
      time: new Date().toISOString()
    });
  }
  audit(
    s,
    event.source,
    user,
    {enqueue: '登记U8模拟事件', send: '投递U8模拟事件', query: '查证U8原事件'}[action],
    event.id + ' · ' + event.status
  );
  s.revision++;
  return s;
}
