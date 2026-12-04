// WP-FIX CLOSE-ui-p2-2 (AUD-1-ui-e2e-10; §7.1, Q11): every automatic voucher takes its accounts from a published
// configuration record (configuration type voucherAccounts, key = voucher type), never from an account written in code.
// The posting code names the account role of each line (the role is written as the account of the prototype chart, e.g.
// 6602 管理费用); the record maps each role of that voucher type to the account the enterprise uses. The demo publishes SIM
// records (identity mappings of the prototype chart). The mapping is a list of “科目角色=科目” entries so it is edited
// with the ordinary list field of the configuration page. A missing record, a record marked 待企业确认, or a role the record does
// not map stops the posting with the question number, so no voucher is formed on a code default.
// Vouchers that already take their accounts from a published posting rule (凭证规则, configuration type posting) and the
// reversal of an existing voucher (which repeats its accounts) are not mapped again.
import {requireThat as check} from './core-primitives.mjs';
import {ruleAt} from './configuration-rules.mjs';
import {enterprisePending} from './enterprise-parameters.mjs';

export const voucherAccountsLabel = '凭证科目配置';
const question = 'Q11';
// '盘点差异 L1' and '盘点超定额损耗 L1' carry the count line: the voucher type is the text before the first space.
export const voucherTypeKey = type =>
  String(type || '')
    .trim()
    .split(/\s+/)[0];

const STOCK = ['1403 原材料', '1405 库存商品'];
// SIM voucher types and the account roles each one posts (the prototype chart, see defaultAccounts).
export const simVoucherAccountRoles = [
  ['采购暂估', ['1403 原材料', '220201 应付暂估']],
  [
    '采购发票匹配',
    [...STOCK, '220201 应付暂估', '220202 应付货款', '222101 进项税额', '5001 生产成本', '6401 主营业务成本']
  ],
  [
    '采购发票红冲',
    [
      ...STOCK,
      '1123 预付账款',
      '220201 应付暂估',
      '220202 应付货款',
      '222101 进项税额',
      '5001 生产成本',
      '6401 主营业务成本'
    ]
  ],
  ['采购实物退货', ['1403', '1403 原材料', '1405 库存商品', '220201 应付暂估', '6602 管理费用']],
  ['材料归集', [...STOCK, '1409 存货跌价准备', '5001 生产成本']],
  ['生产退料', [...STOCK, '5001 生产成本']],
  ['完工成本', ['1405 库存商品', '5001 生产成本']],
  ['完工成本调整', ['1405 库存商品', '5001 生产成本']],
  ['非正常损耗', ['5001 生产成本', '6602 管理费用']],
  ['联产成本重分配', [...STOCK, '5001 生产成本', '6401 主营业务成本']],
  ['损耗分类与追偿', ['122102 损失待收回款', ...STOCK, '5001 生产成本', '6401 主营业务成本', '6602 管理费用']],
  ['批准预估制造费用归集', ['220201 应付暂估', '5001 生产成本']],
  ['内部成本重分类', ['5001 生产成本', '6602 管理费用']],
  ['发票费用重分类', ['5001 生产成本', '6602 管理费用']],
  [
    '暂估转实际',
    [...STOCK, '6401 主营业务成本', '220201 应付暂估', '220202 应付货款', '5001 生产成本', '6602 管理费用']
  ],
  ['暂估冲回', [...STOCK, '6401 主营业务成本', '220201 应付暂估', '5001 生产成本']],
  ['月末加权平均补差', [...STOCK, '5001 生产成本', '6401 主营业务成本']],
  ['委外费用', ['1403 原材料', '220202 应付货款']],
  ['委外批准损耗', [...STOCK, '6602 管理费用']],
  ['环保处理费用', ['220202 应付货款', '6602 管理费用']],
  ['质量处置损失', [...STOCK, '6602 管理费用']],
  ['盘点差异', [...STOCK, '6602 管理费用']],
  ['盘点超定额损耗', [...STOCK, '1901 待处理财产损溢']],
  ['盘点超定额损失审批', ['1901 待处理财产损溢', '6602 管理费用']],
  ['调拨短少损失', [...STOCK, '6602 管理费用']],
  ['其他领用', [...STOCK, '6602 管理费用']],
  ['其他领用退库', [...STOCK, '6602 管理费用']],
  ['研发样品领用', [...STOCK, '6602 管理费用']],
  ['研发样品未用退库', [...STOCK, '6602 管理费用']],
  ['存货跌价计提与转回', ['1409 存货跌价准备', '6701 资产减值损失']],
  ['存货跌价准备转出', ['1409 存货跌价准备', '6401 主营业务成本', '6602 管理费用', '5001 生产成本']],
  ['存货跌价准备恢复', ['1409 存货跌价准备', '6401 主营业务成本', '6602 管理费用', '5001 生产成本']],
  ['销售成本', [...STOCK, '1406 发出商品', '6401 主营业务成本']],
  ['销售出库待卸回成本冲回', [...STOCK, '1406 发出商品', '6401 主营业务成本']],
  ['销售成本结转', ['1406 发出商品', '6401 主营业务成本']],
  ['销售退回成本', [...STOCK, '1406 发出商品', '6401 主营业务成本']],
  ['收入确认', ['1122 应收账款', '1131 合同资产', '2203 合同负债', '6001 主营业务收入', '222102 销项税额']],
  ['销售开票税额', ['1122 应收账款', '222102 销项税额']],
  ['销售开票税额红冲', ['1122 应收账款', '222102 销项税额']],
  ['销售收入与税额调整', ['1122 应收账款', '1131 合同资产', '2203 合同负债', '222102 销项税额', '6001 主营业务收入']],
  ['合同资产转应收', ['1122 应收账款', '1131 合同资产']],
  ['客户到账', ['1002 银行存款', '2203 合同负债']],
  ['应收核销', ['1122 应收账款', '2203 合同负债']],
  ['应收核销冲回', ['1122 应收账款', '2203 合同负债']],
  ['客户退款', ['1002 银行存款', '2203 合同负债']],
  ['客户退款待核对', ['1002 银行存款', '122101 待核对客户退款']],
  ['退款来源核对', ['122101 待核对客户退款', '2203 合同负债']],
  ['银行付款', ['1002 银行存款', '1123 预付账款']],
  ['应付核销', ['1123 预付账款', '220202 应付货款']],
  ['采购验收转固', ['1601 固定资产', '1604 在建工程']],
  ['资产验收入账', ['1601 固定资产', '220202 应付货款']],
  ['在建采购验收', ['1604 在建工程', '220202 应付货款']],
  ['资产折旧', ['1602 累计折旧', '5101 制造费用', '6602 管理费用']],
  ['资产减值', ['1603 固定资产减值准备', '6701 资产减值损失']],
  ['资产原值调整', ['1601 固定资产', '1604 在建工程', '220202 应付货款']],
  ['资产处置转清理', ['1601 固定资产', '1602 累计折旧', '1603 固定资产减值准备', '1606 固定资产清理']],
  ['自定义期末转账', ['6401 主营业务成本', '6602 管理费用']],
  [
    '损益结转',
    ['4103 本年利润', '6001 主营业务收入', '6401 主营业务成本', '6602 管理费用', '6701 资产减值损失', '5101 制造费用']
  ]
];
const simBasis = 'SIM 演练：按原型科目表逐项对应；正式科目、辅助核算与分录口径待企业确认（Q11）后替换';
export const simVoucherAccounts = () =>
  simVoucherAccountRoles.map(([type, roles]) => [
    'voucherAccounts',
    type,
    `${type}凭证科目（SIM 演练）`,
    {accounts: [...new Set(roles)].map(role => role + '=' + role), basis: simBasis},
    '有效',
    'SIM 演练凭证科目；正式科目待企业确认（Q11）'
  ]);

// The “科目角色=科目” entries of a record as [role, account] pairs.
export const voucherAccountEntries = content =>
  (Array.isArray(content?.accounts) ? content.accounts : []).map(entry => {
    const text = String(entry),
      at = text.indexOf('=');
    return at < 0 ? [text.trim(), ''] : [text.slice(0, at).trim(), text.slice(at + 1).trim()];
  });
const knownAccount = (s, value) =>
  (s.configuration || []).some(
    a => a.type === 'account' && a.status === '有效' && (a.name === value || a.key === value)
  );
export function validateVoucherAccounts(r, s) {
  const c = r.content || {},
    entries = voucherAccountEntries(c);
  check(
    voucherTypeKey(r.key) && voucherTypeKey(r.key) === String(r.key).trim(),
    `${voucherAccountsLabel}的业务编码须为凭证类型，如“质量处置损失”`
  );
  check(entries.length > 0, `请列出${voucherAccountsLabel}的科目对应，每项写作“科目角色=科目”`);
  check(new Set(entries.map(([role]) => role)).size === entries.length, '同一科目角色只能对应一个科目');
  for (const [role, account] of entries) {
    check(role && account, '每项科目对应须写作“科目角色=科目”');
    check(
      account === enterprisePending || knownAccount(s, account),
      `科目角色「${role}」对应的科目「${account}」不存在或已停用；未确认请填写${enterprisePending}`
    );
  }
  check(String(c.basis || '').trim(), `请填写${voucherAccountsLabel}的批准依据（${question}）`);
  return true;
}

// WP-FIX POST-AUD-1 (§7.1, Q11): an opening-imported batch carries the bare account code of the import template ('1403'/'1405',
// imports.mjs) while the record maps roles written as full accounts of the prototype chart. A role the record does not list
// as written is looked up by the code: first through the chart of accounts (configuration type account, key = code), then
// as the only role of the record that starts with that code. An exact entry always wins, so a record may still map the bare
// code itself; a code the record does not map stays unmapped and stops the posting.
function roleOf(s, entries, account, org) {
  if (entries.has(account)) return account;
  const code = String(account ?? '').trim();
  if (!code || /\s/.test(code)) return account;
  const chart = (s.configuration || []).filter(a => a.type === 'account' && a.status === '有效' && a.key === code);
  const named = (chart.find(a => a.org === org) || chart[0])?.name;
  if (named && entries.has(named)) return named;
  const byCode = [...entries.keys()].filter(role => role.split(/\s+/)[0] === code);
  return byCode.length === 1 ? byCode[0] : account;
}
const voucherDate = (date, period) =>
  date || new Date(Date.UTC(Number(period.slice(0, 4)), Number(period.slice(5, 7)), 0)).toISOString().slice(0, 10);
// The lines with their configured accounts and the record they cite; throws while the accounts are not confirmed.
export function voucherPostingAccounts(s, {type, lines, ruleVersion, reversalOf, date, period, org}) {
  if (reversalOf) return {lines, reference: null};
  if (ruleVersion && (s.configuration || []).some(r => r.id === ruleVersion && r.type === 'posting'))
    return {lines, reference: null};
  const key = voucherTypeKey(type),
    on = voucherDate(date, period),
    rule = ruleAt(s, 'voucherAccounts', key, on, org);
  const entries = new Map(rule ? voucherAccountEntries(rule.content) : []);
  const pending = rule
    ? [...entries.values()].includes(enterprisePending) || rule.content?.basis === enterprisePending
    : (s.configuration || []).find(
        r => r.type === 'voucherAccounts' && r.key === key && r.org === org && r.status === enterprisePending
      );
  check(
    rule && !pending,
    `凭证生成失败：${key} 的${voucherAccountsLabel}${pending ? '（配置 ' + (rule || pending).id + '）待企业确认' : '未配置'}（${question}），不能按代码科目生成凭证；请发布该凭证类型的科目配置后重试`
  );
  const mapped = lines.map(line => {
    const account = entries.get(roleOf(s, entries, line.account, org));
    check(
      account,
      `凭证生成失败：${voucherAccountsLabel} ${rule.id} V${rule.version}（${key}）未列出科目角色「${line.account}」，待企业确认（${question}）`
    );
    return {...line, account};
  });
  return {lines: mapped, reference: {rule: rule.id, version: rule.version, key}};
}
