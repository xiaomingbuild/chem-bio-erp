// WP-FIX CLOSE-qa11-config-1 (AUD-1-quality-production-13, QA-11; §5, §7; §14.4 U15; Q05/Q06): releasing a production plan
// books its equipment for the production window and, right after it, for the changeover cleaning and the cleaning-test
// wait, so the next product cannot be scheduled into them. The durations are an enterprise parameter (configuration type
// changeoverWait, key = equipment or *): the demo publishes a SIM record; a record marked 待企业确认, or none at all,
// stops the release with the question number. Only the reservation windows are built here — the order of products, the
// cleaning matrix (cleaningMatrix) and any finite-capacity scheduling stay with their own rules.
import {requireThat as check} from './core.mjs';
import {enterpriseParameter, enterprisePending} from './enterprise-parameters.mjs';

export const changeoverWaitLabel = '换线清洗与检测等待时长';
const hoursValid = value =>
  value === enterprisePending ||
  (Number.isFinite(Number(value)) && value !== '' && value !== null && Number(value) >= 0);
export function validateChangeoverWait(r) {
  const c = r.content || {};
  check(String(r.key || '').trim(), `${changeoverWaitLabel}的业务编码须为设备编号，或 * 表示全部设备`);
  check(hoursValid(c.cleaningHours), `清洗等待时长须为不小于 0 的小时数，或标记为${enterprisePending}（Q05/Q06）`);
  check(hoursValid(c.testingHours), `检测等待时长须为不小于 0 的小时数，或标记为${enterprisePending}（Q05/Q06）`);
  check(String(c.basis || '').trim(), `请填写${changeoverWaitLabel}的批准依据`);
  return true;
}
export const simChangeoverWaits = () => [
  [
    'changeoverWait',
    '*',
    '换线清洗与检测等待时长（SIM 演练）',
    {
      cleaningHours: 4,
      testingHours: 8,
      basis:
        'SIM 演练：每批结束后预留 4 小时换线清洗、8 小时清洗检测等待；正式时长依清洗验证与检验规程待企业确认（Q05/Q06）'
    },
    '有效',
    'SIM 演练换线等待；正式时长待企业确认（Q05/Q06）'
  ]
];

const addHours = (text, hours) => new Date(Date.parse(text + ':00Z') + Number(hours) * 36e5).toISOString().slice(0, 16);
// The wait windows of one released plan on one equipment; throws while the durations are not confirmed.
export function changeoverWaits(s, d, equipment, reservation) {
  const on = d.date,
    found =
      enterpriseParameter(s, 'changeoverWait', equipment.id, on, d.org) ||
      enterpriseParameter(s, 'changeoverWait', '*', on, d.org);
  check(
    found && !found.pending,
    `${changeoverWaitLabel}${found?.pending ? '（配置 ' + found.record.id + '）待企业确认' : '未配置'}（Q05/Q06），不能下达设备排程`
  );
  const rule = found.rule,
    wait = {rule: rule.id, version: rule.version, key: rule.key};
  const rows = [];
  let start = reservation.end;
  for (const [purpose, hours, suffix] of [
    ['换线清洗', rule.content.cleaningHours, 'CLEAN'],
    ['检测等待', rule.content.testingHours, 'TEST']
  ]) {
    const end = addHours(start, hours);
    if (end > start)
      rows.push({
        id: reservation.id + '-' + suffix,
        order: d.id,
        equipment: equipment.id,
        start,
        end,
        status: '已预约',
        purpose,
        kind: '换线等待',
        wait: {...wait, hours: Number(hours)}
      });
    start = end;
  }
  return rows;
}
