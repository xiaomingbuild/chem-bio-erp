// WP-04 R4a: moved verbatim from erp-store.mjs (declarations in their original order).

// WP-FIX AUD-1-master-org-integration-3: a plan selects 物料身份 only when its product has several published identities.
export const optionalHeaderFields = new Set([
  '物料身份',
  '分类覆盖依据',
  '运输依据',
  '采购来源',
  '在建项目',
  '采购验收批次',
  '使用部门',
  '限定客户',
  '合同版本',
  '购前凭证',
  '管制类别',
  '许可编号',
  '账户版本',
  '互斥职责',
  '代理起止',
  '需求来源',
  '原指令',
  '来源事件',
  '来源单据',
  '请购来源',
  '采购订单',
  '销售订单',
  '工单',
  '来源批',
  '处置单',
  '原发货单',
  '订单',
  '来源单',
  '实收单',
  '结算版本',
  '定级结果',
  '留样编号',
  '批次有效期',
  '定额损耗',
  '发货量',
  '罐增量',
  '同期出罐',
  '让步范围',
  '限定对象'
]); // WP-FIX PUR-06 (four receipt quantities), PUR-12 (concession scope)
export const requiredExecutionFields = {
  RCV: new Set(['皮重时间', '皮重']),
  SHIP: new Set(['磅单号', '地磅编号', '毛重时间', '毛重', '皮重时间', '皮重', '出厂复核依据']),
  REL: new Set(['批记录', '偏差结案']),
  EQ: new Set(['实际清洗开始时间', '实际清洗完成时间', '清洗证据', '复核依据']),
  OUT: new Set(['加工费'])
};
export function fieldPrecision(field, {type = 'number'} = {}) {
  const name = String(field || '');
  if (/版本|代次|年限|时限|天数|报告版本/.test(name)) return 0;
  if (/汇率/.test(name)) return 8;
  if (type === 'money' && /单价|价格|报价/.test(name)) return 6;
  if (type === 'money' || /金额|费用|成本|原值|价值|预算|额度|赔偿|残值/.test(name)) return 2;
  return 6;
}
