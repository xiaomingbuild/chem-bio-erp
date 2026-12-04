// WP-FIX AUD-1-ui-e2e-5 (§8/§9 batch identity): a system batch number never embeds a document count or a line's internal
// id. WP-FIX CLOSE-ui-p2-6 (AUD-1-ui-e2e-5 residual; §7.1, Q06/Q08): which batch-number rule applies is an enterprise
// parameter, a configuration record of type batchNumbering keyed by the batch category (RM 采购收货批次, FG 完工入库批次):
// the rule variant (日期＋生产序号 or 年月＋流水号), the prefix and the number of sequence digits. The demo publishes SIM
// records (日期＋生产序号, prefixes RM and FG, three digits); a record marked 待企业确认, or none, stops the numbering with
// the question number, so no batch number is formed on a code default.
import {requireThat as check} from './core.mjs';
import {enterpriseParameter, enterprisePending} from './enterprise-parameters.mjs';

export const batchNumberingLabel = '批次编号规则';
export const batchNumberingRules = ['日期＋生产序号', '年月＋流水号'];
export const batchCategories = {RM: '采购收货批次', FG: '完工入库批次'};
const question = 'Q06/Q08';
export function validateBatchNumbering(r) {
  const c = r.content || {};
  check(
    Object.hasOwn(batchCategories, String(r.key || '')),
    `${batchNumberingLabel}的业务编码须为批次类别：${Object.entries(batchCategories)
      .map(([k, v]) => k + ' ' + v)
      .join('、')}`
  );
  check(
    [...batchNumberingRules, enterprisePending].includes(c.rule),
    `请选择批次编号规则（${batchNumberingRules.join('、')}），未确认选${enterprisePending}（${question}）`
  );
  check(
    c.prefix === enterprisePending || /^[A-Z][A-Z0-9]{0,5}$/.test(String(c.prefix || '')),
    `批次号前缀须为 1 至 6 位大写字母或数字，以字母开头，或标记为${enterprisePending}`
  );
  check(
    c.digits === enterprisePending ||
      (Number.isInteger(Number(c.digits)) && Number(c.digits) >= 3 && Number(c.digits) <= 6),
    `批次序号位数须为 3 至 6 位，或标记为${enterprisePending}`
  );
  check(String(c.basis || '').trim(), `请填写${batchNumberingLabel}的批准依据（${question}）`);
  return true;
}
const simBasis =
  'SIM 演练：沿用物料主数据批次规则“日期＋生产序号”，前缀与位数为演示值；正式批次规则清单待企业确认（Q06/Q08）';
export const simBatchNumbering = () =>
  Object.entries(batchCategories).map(([key, name]) => [
    'batchNumbering',
    key,
    `${name}编号规则（SIM 演练）`,
    {rule: '日期＋生产序号', prefix: key, digits: 3, basis: simBasis},
    '有效',
    'SIM 演练批次编号规则；正式规则待企业确认（Q06/Q08）'
  ]);

// The next system batch number of a category on a business date. The sequence follows the batches and document lines
// already numbered in the same period of the rule (plus numbers reserved in the same command).
export function nextBatchNumber(s, category, on, reserved = [], org = s.organization) {
  const day = String(on || '').slice(0, 10),
    label = batchCategories[category] || category;
  const found = enterpriseParameter(s, 'batchNumbering', category, day, org);
  check(
    found && !found.pending,
    `${batchNumberingLabel}（${label}）${found?.pending ? '（配置 ' + found.record.id + '）待企业确认' : '未配置'}（${question}），不能生成系统批次号`
  );
  const {rule: variant, prefix, digits} = found.content;
  const stamp = variant === '年月＋流水号' ? day.slice(0, 7).replaceAll('-', '') : day.replaceAll('-', '');
  const head = prefix + stamp + '-',
    pattern = new RegExp('^' + head + '(\\d{' + Number(digits) + ',})$');
  const used = [
    ...(s.batches || []).map(b => b.id),
    ...Object.values(s.docs || {}).flatMap(d => (d.lines || []).map(l => l.batch)),
    ...reserved
  ];
  const top = Math.max(0, ...used.map(id => Number(pattern.exec(String(id || ''))?.[1] || 0)));
  return head + String(top + 1).padStart(Number(digits), '0');
}
