import {copy, requireThat as check} from './core.mjs';

export const externalInterfaceCatalog = [
  ['BANK', '银行'],
  ['TAX', '税控/电子发票'],
  ['OA', 'OA'],
  ['SCALE', '地磅'],
  ['ESIGN', '电子签章'],
  ['CUSTOMS', '海关与物流'],
  ['FILING', '购后备案'],
  ['SAFETY', '安全监管平台'],
  ['LIMS', 'LIMS'],
  ['DCS', 'DCS/液位计'],
  ['3PL', '第三方仓系统'],
  ['U8', 'U8财务接口']
].map(([id, name]) => ({id, name}));
export const externalEventStatuses = ['未发送', '已受理', '成功', '失败', '结果未知'];

const required = value => String(value || '').trim();
export function createExternalEvent(payload) {
  check(
    externalInterfaceCatalog.some(row => row.id === payload.interface),
    '未知外部接口类型'
  );
  check(required(payload.eventId), '外部事件号必填');
  check(required(payload.fingerprint), '业务指纹必填');
  check(required(payload.source), '来源业务对象必填');
  check(required(payload.createdAt), '事件发生时间必填');
  return {
    interface: payload.interface,
    eventId: payload.eventId,
    fingerprint: payload.fingerprint,
    source: payload.source,
    status: '未发送',
    createdAt: payload.createdAt,
    history: [],
    manual: false
  };
}

export function recordExternalResult(event, payload) {
  check(payload.eventId === event.eventId, '外部结果必须关联原事件号');
  check(payload.fingerprint === event.fingerprint, '外部结果业务指纹与原请求不一致');
  check(externalEventStatuses.includes(payload.status) && payload.status !== '未发送', '请选择有效的外部处理结果');
  check(required(payload.occurredAt), '外部结果发生时间必填');
  if (event.status === '结果未知') check(payload.action === 'query', '结果未知只能查询原事件，不能重新发送');
  if (['成功', '失败'].includes(payload.status))
    check(required(payload.receipt) && required(payload.signature), '成功或失败结果须保留可验真的回执与签名/哈希');
  const next = copy(event),
    same = next.history.find(row => row.requestId === payload.requestId);
  const fact = {
    requestId: required(payload.requestId),
    action: payload.action || 'send',
    status: payload.status,
    receipt: required(payload.receipt),
    signature: required(payload.signature),
    occurredAt: payload.occurredAt,
    queriedAt: required(payload.queriedAt)
  };
  check(fact.requestId, '外部结果请求标识必填');
  if (same) {
    check(JSON.stringify(same) === JSON.stringify(fact), '同一外部结果请求标识对应不同内容');
    return next;
  }
  next.status = fact.status;
  next.receipt = fact.receipt;
  next.signature = fact.signature;
  next.history.push(fact);
  return next;
}

export function recordManualExternalEvidence(event, payload) {
  check(required(payload.evidence), '人工补录证据必填');
  check(required(payload.enteredBy) && required(payload.reviewedBy), '人工补录人与独立复核人必填');
  check(payload.enteredBy !== payload.reviewedBy, '人工补录须由不同岗位独立复核');
  return {
    ...copy(event),
    manual: true,
    status: '成功',
    manualEvidence: {
      evidence: payload.evidence,
      enteredBy: payload.enteredBy,
      reviewedBy: payload.reviewedBy,
      reviewedAt: payload.reviewedAt
    },
    receipt: '人工证据',
    signature: '独立复核'
  };
}
