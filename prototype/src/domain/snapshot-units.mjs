// WP-04 R0-pre (dependency cycles): unit snapshot of document lines from configuration.mjs,
// below commercial-configuration.
// Declarations moved verbatim; the original module re-exports every public name, so imports and results
// are unchanged.
import {requireThat as check} from './core.mjs';
import {physicalQuantity, quantityFactor} from './configuration-rules.mjs';

export function snapshotUnits(s, d) {
  for (const l of d.lines) {
    if (!l.item || !Number.isFinite(Number(l.qty)) || !['kg', 't', 'g', '袋'].includes(l.unit)) continue;
    // Keep the source snapshot only while item and unit still match it.
    const source = s.docs[d.source || d.fields?.['采购订单'] || d.fields?.['销售订单'] || d.fields?.['请购来源']];
    const contract = ['PO', 'SO'].includes(d.code)
      ? (s.contracts || []).find(r => r.id === d.fields['合同版本'])
      : null;
    const original =
      contract?.lines.find(x => x.id === l.contractLine) || source?.lines.find(x => x.id === (l.sourceLine || l.id));
    if (
      original?.packageSpec &&
      l.packageSpec &&
      l.packageSpec !== original.packageSpec &&
      (contract || ['RCV', 'SHIP'].includes(d.code))
    )
      check(
        false,
        contract
          ? '订单包装规格必须承接签署合同行，变更须使用批准的补充协议'
          : (d.code === 'RCV' ? '收货' : '发货') + '包装规格必须承接来源订单'
      );
    if (
      original?.unitRule &&
      l.item === original.item &&
      l.unit === original.unit &&
      (!l.packageSpec || l.packageSpec === original.packageSpec)
    ) {
      l.unitFactor = original.unitFactor;
      l.unitRule = original.unitRule;
      l.unitVersion = original.unitVersion;
      l.unitPrecision = original.unitPrecision ?? 6;
      l.packageSpec =
        original.packageSpec || s.configuration.find(rule => rule.id === original.unitRule)?.content.packageSpec || '';
      physicalQuantity(l);
      snapshotPackage(s, l, d, original);
      continue;
    }
    const r = quantityFactor(s, l.item, l.unit, d.date, d.org, l.packageSpec);
    check(
      Math.abs(Number(l.qty) * 10 ** r.precision - Math.round(Number(l.qty) * 10 ** r.precision)) < 0.000001,
      '业务数量超过有效计量规则允许的小数位：' + r.precision
    );
    l.unitFactor = r.factor;
    l.unitRule = r.rule;
    l.unitVersion = r.version;
    l.unitPrecision = r.precision;
    l.packageSpec = l.unit === '袋' ? r.packageSpec : l.packageSpec || original?.packageSpec || '';
    snapshotPackage(s, l, d, original);
  }
}
function snapshotPackage(s, line, document, original) {
  if (!line.packageSpec) {
    delete line.packageRule;
    delete line.packageVersion;
    return;
  }
  const inherited =
    original?.packageSpec === line.packageSpec &&
    (original.packageRule || (original.unit === '袋' && original.unitRule));
  const id =
    inherited ||
    (line.unit === '袋' && line.unitRule) ||
    quantityFactor(s, line.item, '袋', document.date, document.org, line.packageSpec).rule;
  const rule = s.configuration.find(row => row.id === id);
  check(
    rule?.type === 'unit' && rule.content.item === line.item && rule.content.unit === '袋',
    '包装规格缺少可信计量配置版本'
  );
  line.packageRule = rule.id;
  line.packageVersion = rule.version;
}
