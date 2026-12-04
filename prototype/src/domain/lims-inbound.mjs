// WP-FIX CLOSE-qa11-config-3 (AUD-1-quality-production-13, QA-11; §8.4, §13.2; §14.4 U20; Q12): an inbound LIMS result is
// recorded against the batch's report version in force and never rewrites it. A version below the one in force is the
// late or out-of-order push of U20 and is recorded as rejected; the version in force is ignored; a newer version is
// recorded as waiting for a rejudge (TRACE), which alone changes the conclusion, holds and recalls. Whether and how LIMS
// is connected is an enterprise parameter (configuration type limsInbound, key LIMS): the demo publishes a SIM 模拟
// record; a record marked 待企业确认, or none at all, refuses every inbound result.
import {requireThat as check, nextId, copy, audit} from './core.mjs';
import {enterpriseParameter, enterprisePending} from './enterprise-parameters.mjs';

export const limsInboundModes = ['模拟'];
export const limsInboundLabel = 'LIMS 入站接入范围';
export function validateLimsInbound(r) {
  const c = r.content || {};
  check(r.key === 'LIMS', `${limsInboundLabel}的业务编码须为 LIMS`);
  check(
    [...limsInboundModes, enterprisePending].includes(c.mode),
    `${limsInboundLabel}只能为 ${limsInboundModes.join('、')}，或标记为${enterprisePending}（Q12）`
  );
  check(String(c.basis || '').trim(), `请填写${limsInboundLabel}的批准依据`);
  return true;
}
export const simLimsInbound = () => [
  [
    'limsInbound',
    'LIMS',
    'LIMS 入站接入范围（SIM 演练）',
    {
      mode: '模拟',
      basis:
        'SIM 演练：LIMS 检验结果以模拟入站登记，低于有效版本的结果记录为乱序并拒绝；实际系统、版本与主写入方待企业确认（Q12）'
    },
    '有效',
    'SIM 演练 LIMS 模拟入站；正式接入范围待企业确认（Q12）'
  ]
];

const fingerprint = p =>
  JSON.stringify({
    batch: p.batch,
    inspection: p.inspection || '',
    reportVersion: Number(p.reportVersion),
    conclusion: p.conclusion || '',
    results: p.results || []
  });
export function receiveLims(s, payload, user) {
  const on = payload.date || s.accessDate || '2026-09-30';
  const found = enterpriseParameter(s, 'limsInbound', 'LIMS', on, s.organization);
  check(
    found && !found.pending,
    `${limsInboundLabel}${found?.pending ? '（配置 ' + found.record.id + '）待企业确认' : '未配置'}（Q12），不接收 LIMS 结果`
  );
  check(user.role === '系统管理员', 'LIMS 结果入站须由接口运行岗位（系统管理员）登记，当前岗位不能接收');
  check(String(payload.eventId || '').trim(), 'LIMS 入站事件标识必填');
  const version = Number(payload.reportVersion);
  check(Number.isSafeInteger(version) && version > 0, 'LIMS 报告版本须为正整数');
  s.externalReceipts = s.externalReceipts || [];
  const previous = s.externalReceipts.find(r => r.interface === 'LIMS' && r.eventId === payload.eventId);
  if (previous) {
    check(previous.fingerprint === fingerprint(payload), '同一 LIMS 事件内容已改变，请核对 LIMS 原始记录');
    return null;
  }
  const batch = s.batches.find(b => b.id === payload.batch);
  check(batch, 'LIMS 结果对应的批次不存在');
  const current = Number(batch.reportVersion || 0);
  const [result, reason] =
    payload.inspection && batch.inspection && payload.inspection !== batch.inspection
      ? ['已拒绝', `检验单不一致：LIMS ${payload.inspection}，批次 ${batch.inspection}`]
      : version < current
        ? ['已拒绝', `乱序旧版本：报告版本 ${version} 低于当前有效版本 ${current}，不覆盖当前结论与召回`]
        : version === current
          ? ['已忽略', `报告版本 ${version} 即当前有效版本，结论不变`]
          : ['待改判', `报告版本 ${version} 高于当前有效版本 ${current}，须登记改判（TRACE）后生效`];
  const rule = found.rule;
  const record = {
    id: nextId(s, 'LIMS-IN'),
    interface: 'LIMS',
    direction: '入站',
    eventId: payload.eventId,
    event: payload.eventId,
    object: batch.id,
    org: batch.org,
    inspection: payload.inspection || '',
    version,
    currentVersion: current,
    conclusion: payload.conclusion || '',
    results: copy(payload.results || []),
    fingerprint: fingerprint(payload),
    result,
    reason,
    rule: {id: rule.id, version: rule.version, mode: rule.content.mode},
    user: user.id,
    time: new Date().toISOString()
  };
  s.externalReceipts.push(record);
  audit(s, batch.id, user, '接收LIMS结果', record.id + ' · ' + result);
  s.revision++;
  return record;
}
