// WP-04 R0-pre (dependency cycles): migration template structure and validation of migration-template.mjs,
// below configuration.
// Declarations moved verbatim; the original module re-exports every public name, so imports and results
// are unchanged.
import {requireThat as check} from './core.mjs';
import {enterprisePending} from './enterprise-parameters.mjs';

export const migrationKinds = ['主数据与配置', '菌种与种子', '在途采购', '在途销售'];
export const migrationColumns = [
  ['configType', '配置类型'],
  ['configKey', '配置编码'],
  ['configVersion', '配置版本'],
  ['effective', '生效日期'],
  ['content', '配置内容（JSON）'],
  ['signOff', '签认岗位'],
  ['tube', '管号'],
  ['parentTube', '父管号'],
  ['generation', '代次'],
  ['strainStatus', '菌种状态'],
  ['document', '原单号'],
  ['contractVersion', '合同版本'],
  ['orderedQty', '订单数量'],
  ['executedQty', '已执行数量'],
  ['remainingQty', '剩余数量'],
  ['reservation', '预约与预留']
];
// §14.2 必须迁移的内容 per kind (requirement structure, not an enterprise value): required and optional columns.
const order = party => ({
  required: ['document', party, 'item', 'orderedQty', 'executedQty', 'remainingQty', 'unit', 'contractVersion', 'date'],
  optional: ['reservation', 'reason']
});
export const migrationStructure = {
  主数据与配置: {
    required: ['configType', 'configKey', 'configVersion', 'effective', 'content', 'signOff'],
    optional: ['reason']
  },
  菌种与种子: {
    required: ['item', 'tube', 'generation', 'qty', 'unit', 'strainStatus', 'expires', 'reason'],
    optional: ['parentTube', 'location']
  },
  在途采购: order('supplier'),
  在途销售: order('customer')
};
const text = value => String(value ?? '').trim();
const titles = Object.fromEntries([
  ['item', '物料'],
  ['qty', '数量'],
  ['unit', '单位'],
  ['expires', '有效期'],
  ['reason', '依据'],
  ['supplier', '供应商'],
  ['customer', '客户'],
  ['date', '原业务日期'],
  ['location', '库位'],
  ...migrationColumns
]);
export function validateMigrationTemplate(r) {
  const c = r.content || {};
  check(migrationKinds.includes(c.kind), '迁移类型须为' + migrationKinds.join('、'));
  check(r.key === c.kind, '迁移模板编码须为迁移类型');
  // WP-FIX F8d R1: columns and owners may be recorded as 待企业确认 (Q12); such a template blocks migration (migrationChecks).
  const structure = migrationStructure[c.kind],
    allowed = new Set(['key', ...structure.required, ...structure.optional]);
  if (c.columns !== enterprisePending) {
    check(
      Array.isArray(c.columns) && c.columns.length > 0 && new Set(c.columns).size === c.columns.length,
      '请选择不重复的模板列，或填写待企业确认（Q12）'
    );
    for (const column of c.columns) check(allowed.has(column), `模板列「${column}」不属于迁移类型「${c.kind}」`);
    const missing = structure.required.filter(column => !c.columns.includes(column));
    check(
      !missing.length,
      '模板缺少 §14.2 必须迁移的列：' + missing.map(column => titles[column] || column).join('、')
    );
  }
  if (c.owners !== enterprisePending)
    check(
      Array.isArray(c.owners) && c.owners.map(text).filter(Boolean).length === c.owners.length && c.owners.length > 0,
      '请填写对账责任（§14.2 各自签认），或填写待企业确认（Q12）'
    );
  check(text(c.basis), '请填写模板依据（Q12）');
  return true;
}
const owners = {
  主数据与配置: '产品、工艺、质量、仓储、财务各自签认',
  菌种与种子: '菌种岗位与质量',
  在途采购: '采购负责人',
  在途销售: '销售负责人'
};
export function simMigrationTemplates() {
  return migrationKinds.map(kind => [
    'migrationTemplate',
    kind,
    `${kind}迁移模板（待企业确认）`,
    {
      kind,
      columns: enterprisePending,
      owners: enterprisePending,
      basis: `§14.2 必须迁移：${migrationStructure[kind].required.map(column => titles[column] || column).join('、')}；对账责任：${owners[kind]}。导出格式、映射与签认待企业确认（Q12）`
    },
    enterprisePending,
    `未经企业确认：${kind}迁移模板（Q12）`
  ]);
}
export {text, titles};
