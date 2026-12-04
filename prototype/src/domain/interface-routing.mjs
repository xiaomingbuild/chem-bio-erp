// WP-FIX INT-01 (§13.2 接口事件合同, §14.4 U29; enterprise items Q12/Q13, decision §7.1 of 2026-10-17).
// The runtime interface event records its §13.2 execution state, with business acceptance and the voucher state
// (generated / reviewed / posted) kept apart. Who handles an interface exception, and who records the voucher result, is
// a configuration record per interface type (interfaceRoute), never a role written in code. Unconfirmed routes block the
// interface path with a 待企业确认 message; the new demo state carries a SIM route for U8 and 待企业确认 routes for the
// other eleven interface types. A saved state without any route record keeps the original interface operator roles.
// Deferred (Q12): missing-predecessor queuing, quantity and amount reconciliation, degraded (manual) mode in the runtime.
import {requireThat as check} from './core.mjs';
import {enterpriseParameter, enterprisePending} from './enterprise-parameters.mjs';
import {externalInterfaceCatalog} from './external-interface-contract.mjs';
import {activePost, holdsPost, postLabel} from './post-authorization.mjs';

export const interfaceExecutionStatuses = ['已受理', '业务执行中', '业务成功', '业务失败', '结果未知'];
export const interfaceNotSent = '未发送'; // before the target has the event: not one of the §13.2 states
export const interfaceAcceptanceStatuses = ['未受理', '已受理', '受理未知'];
export const interfacePostingStatuses = ['不涉及', '未生成', '已生成', '已审核', '已记账', '凭证失败'];
export const interfaceScopes = ['已接入（模拟）', '分期接入', '不接入'];
export const interfaceVoucherModes = ['是', '否'];
const postingNext = {
  未生成: ['已生成', '凭证失败'],
  已生成: ['已审核', '凭证失败'],
  已审核: ['已记账', '凭证失败'],
  凭证失败: ['已生成'],
  已记账: []
};
const pending = value => value === enterprisePending;
const text = value => String(value ?? '').trim();
const list = value => (Array.isArray(value) ? value.map(text).filter(Boolean) : []);
const today = s => s.accessDate || '2026-09-30';

// §13.2 state of an event from its delivery result. A legacy event saved before F8d has no executionStatus: readers use
// this mapping, nothing is rewritten on load.
const byStatus = {
  待发送: ['未受理', interfaceNotSent],
  已同步: ['已受理', '业务成功'],
  已忽略: ['已受理', '业务成功'],
  结果未知: ['受理未知', '结果未知'],
  发送失败: ['未受理', '业务失败']
};
// §14.4 U29 同事件仅一笔有效结果: an ignored event (a duplicate push of an object version the target already holds, or a
// stale version) applied nothing at the target, so it carries no voucher (不涉及); the voucher belongs to the event that
// the target applied. An event saved by the first F8d version as 已忽略 / 未生成 reads 不涉及 (nothing rewritten on load).
const ignored = event => event?.status === '已忽略';
const postingOf = event => (ignored(event) && event.postingStatus === '未生成' ? '不涉及' : event?.postingStatus);
export function interfaceStateOf(event) {
  if (event?.executionStatus)
    return {
      acceptanceStatus: event.acceptanceStatus,
      executionStatus: event.executionStatus,
      postingStatus: postingOf(event)
    };
  const [acceptanceStatus, executionStatus] = byStatus[event?.status] || ['未受理', interfaceNotSent];
  return {acceptanceStatus, executionStatus, postingStatus: postingOf(event)};
}
// Records the §13.2 state after a delivery result. rejected: the target accepted the event and refused it.
export function applyInterfaceState(event, {rejected = false} = {}) {
  const [acceptanceStatus, executionStatus] = rejected
    ? ['已受理', '业务失败']
    : byStatus[event.status] || ['未受理', interfaceNotSent];
  event.acceptanceStatus = acceptanceStatus;
  event.executionStatus = executionStatus;
  if (ignored(event) && event.postingStatus === '未生成') event.postingStatus = '不涉及'; // WP-FIX F8d R1 (U29)
  return event;
}

// The interface type of an event: recorded since F8d; a U8 snapshot event (it names its U8 mapping rule) before that.
export function eventInterface(event) {
  if (event?.interface) return event.interface;
  if (event?.responsibility?.interface) return event.responsibility.interface;
  if (event?.rule) return 'U8';
  const legacy = event?.legacy?.externalSystem;
  return externalInterfaceCatalog.some(row => row.id === legacy) ? legacy : null;
}
export function interfaceRoute(s, id, org = s.organization, on = today(s)) {
  return id ? enterpriseParameter(s, 'interfaceRoute', id, on, org) : null;
}
const postNames = (s, keys, org, on) => keys.map(key => postLabel(activePost(s, key, on, org)) || key).join('、');
// The responsibility snapshot recorded on an event (null when the state has no route record for its interface).
export function interfaceResponsibility(s, id, org) {
  const found = interfaceRoute(s, id, org);
  if (!found) return null;
  const rule = found.rule || found.record,
    c = rule.content || {};
  return {
    interface: id,
    rule: rule.id,
    version: rule.version,
    status: found.pending ? enterprisePending : rule.status,
    exceptionPosts: list(c.exceptionPosts),
    voucherPosts: list(c.voucherPosts),
    postsVoucher: c.postsVoucher
  };
}
// Who may run, retry and investigate an interface event: the holders of the posts its route names. No route record at all
// (a state saved before F8d, or an event whose source system is outside the catalogue) keeps the original operator roles.
export function requireInterfaceHandler(s, user, target, {enqueue = false} = {}) {
  const actor = user,
    id = target?.interface || eventInterface(target),
    org = target?.org || s.organization,
    found = interfaceRoute(s, id, org);
  if (!found) {
    check(['系统管理员', '执行员'].includes(user.role), '需要接口运行维护岗位');
    return null;
  }
  check(
    !found.pending,
    `接口 ${id} 的接入范围或异常责任岗位待企业确认（Q12/Q13，配置 ${found.record?.id}），不能办理接口运行与查证`
  );
  const c = found.content,
    on = today(s);
  if (enqueue)
    check(
      c.scope !== '不接入',
      `接口 ${id} 未纳入接入范围（配置 ${found.rule.id} V${found.rule.version}），不能登记事件`
    );
  check(
    list(c.exceptionPosts).some(key => holdsPost(s, actor.id, key, on, org)),
    `需要接口运行维护岗位（接口 ${id} 异常责任岗位：${postNames(s, list(c.exceptionPosts), org, on)}；配置 ${found.rule.id} V${found.rule.version}）`
  );
  return found.rule;
}
export function interfaceHandlerAllowed(s, actor, event) {
  try {
    requireInterfaceHandler(s, actor, event);
    return true;
  } catch {
    return false;
  }
}
export function initialPostingStatus(responsibility) {
  return responsibility ? (responsibility.postsVoucher === '是' ? '未生成' : '不涉及') : undefined;
}

// §13.2 凭证生成／审核／记账另列: the voucher result is recorded by the route's voucher post after business success and
// never changes the business execution state.
export function recordInterfacePosting(s, event, payload, actor) {
  check(event, '接口事件不存在');
  check(
    !ignored(event),
    `接口事件 ${event.id} 已忽略（重复推送或旧版本，目标端未执行业务；§14.4 U29 同一对象版本只有一笔有效结果），不涉及凭证，不能登记凭证状态`
  );
  check(
    event.postingStatus && event.postingStatus !== '不涉及',
    `接口事件 ${event.id} 不涉及凭证（接口责任路由未要求生成凭证），不能登记凭证状态`
  );
  const id = eventInterface(event),
    found = interfaceRoute(s, id, event.org);
  check(found, `接口 ${id || '（未知）'} 没有接口责任路由（配置类型 interfaceRoute），凭证结果不能登记`);
  check(!found.pending, `接口 ${id} 的凭证责任岗位待企业确认（Q12/Q13，配置 ${found.record?.id}），不能登记凭证状态`);
  const c = found.content,
    on = today(s);
  check(
    c.postsVoucher === '是',
    `接口 ${id} 不涉及凭证（配置 ${found.rule.id} V${found.rule.version}），不能登记凭证状态`
  );
  check(
    list(c.voucherPosts).some(key => holdsPost(s, actor.id, key, on, event.org)),
    `需要凭证责任岗位（接口 ${id}：${postNames(s, list(c.voucherPosts), event.org, on)}；配置 ${found.rule.id} V${found.rule.version}）`
  );
  check(interfaceStateOf(event).executionStatus === '业务成功', '接口事件业务成功后才能登记凭证生成、审核与记账');
  const requestId = text(payload.requestId);
  check(requestId, '请提供凭证状态登记请求编号');
  const fact = {
    requestId,
    postingStatus: payload.postingStatus,
    voucher: text(payload.voucher),
    reason: text(payload.reason)
  };
  const same = (event.postingHistory || []).find(row => row.requestId === requestId);
  if (same) {
    check(
      same.postingStatus === fact.postingStatus && same.voucher === fact.voucher && same.reason === fact.reason,
      '同一请求编号不能用于不同凭证状态'
    );
    return false;
  }
  check(interfacePostingStatuses.includes(fact.postingStatus), '请选择有效的凭证状态');
  check(
    (postingNext[event.postingStatus] || []).includes(fact.postingStatus),
    `凭证状态须按生成、审核、记账的顺序登记（当前：${event.postingStatus}）`
  );
  if (fact.postingStatus === '凭证失败') check(fact.reason, '凭证失败须填写失败原因');
  else check(fact.voucher, '请填写目标端凭证号');
  event.postingStatus = fact.postingStatus;
  (event.postingHistory ||= []).push({
    ...fact,
    user: actor.id,
    rule: found.rule.id,
    version: found.rule.version,
    time: new Date().toISOString()
  });
  return true;
}

export function validateInterfaceRoute(s, r) {
  const c = r.content || {};
  check(
    externalInterfaceCatalog.some(row => row.id === c.interface),
    '接口类型须为统一外部接口目录中的一类：' + externalInterfaceCatalog.map(row => row.id).join('、')
  );
  check(r.key === c.interface, '接口责任路由编码须为接口类型');
  check(
    pending(c.scope) || interfaceScopes.includes(c.scope),
    '接入范围须为' + interfaceScopes.join('、') + '或待企业确认（Q12）'
  );
  check(text(c.masterWriter), '请填写主写入方（§13.2；未确认填“待企业确认”）');
  const posts = new Set(
    (s.configuration || []).filter(row => row.type === 'post' && row.org === r.org).map(row => row.key)
  );
  const postList = (value, label, required) => {
    if (pending(value)) return;
    check(
      Array.isArray(value) &&
        (!required || list(value).length > 0) &&
        list(value).length === value.length &&
        new Set(list(value)).size === value.length,
      `${label}须选择至少一个具名岗位，或填写待企业确认（Q13）`
    );
    for (const key of list(value)) check(posts.has(key), `${label}「${key}」不是本组织已配置的具名岗位`);
  };
  postList(c.exceptionPosts, '异常责任岗位', true);
  check(
    pending(c.postsVoucher) || interfaceVoucherModes.includes(c.postsVoucher),
    '是否生成凭证须选择是、否或待企业确认'
  );
  postList(c.voucherPosts, '凭证责任岗位', c.postsVoucher === '是');
  check(text(c.basis), '请填写接入范围与责任依据（Q12/Q13）');
  return true;
}

// §13.2 接口责任分工 hints for the records awaiting confirmation (requirement text, not enterprise values).
const routeHints = {
  SCALE: '地磅异常归计量／信息化',
  LIMS: '检验异常归质量／信息化',
  BANK: '银行未知归出纳',
  U8: '凭证失败归财务'
};
export function simInterfaceRoutes() {
  const sim = [
    'interfaceRoute',
    'U8',
    'U8 接口责任路由（SIM 演练）',
    {
      interface: 'U8',
      scope: '已接入（模拟）',
      masterWriter: 'ERP（业务快照）；凭证由 U8 生成',
      exceptionPosts: ['SIM-ADMIN', 'SIM-EXEC'],
      voucherPosts: ['SIM-FIN'],
      postsVoucher: '是',
      basis:
        'SIM 演练：U8 模拟接口的运行与异常查证由信息化与配置岗、仓储与车间执行岗办理（与原型原有的系统管理员、执行员一致），凭证生成、审核与记账结果由财务复核与记账岗登记；正式接入范围、主写入方与责任岗位待企业确认（Q12/Q13）'
    },
    '有效',
    'SIM 演练接口责任路由；正式范围与岗位待企业确认（Q12/Q13）'
  ];
  const others = externalInterfaceCatalog
    .filter(row => row.id !== 'U8')
    .map(row => [
      'interfaceRoute',
      row.id,
      `${row.name}接口责任路由（待企业确认）`,
      {
        interface: row.id,
        scope: enterprisePending,
        masterWriter: enterprisePending,
        exceptionPosts: enterprisePending,
        voucherPosts: enterprisePending,
        postsVoucher: enterprisePending,
        basis: `${row.name}接口的接入范围、主写入方与责任岗位待企业确认（Q12/Q13）；§13.2 责任分工：${routeHints[row.id] || '跨系统时序问题由主对象责任人牵头'}`
      },
      enterprisePending,
      `未经企业确认：${row.name}接口范围与责任岗位（Q12/Q13）`
    ]);
  return [sim, ...others];
}
