// WP-04 R2-3: moved verbatim from main.jsx UI(); UI() bindings come from ctx.
import React from 'react';
import {ProductionCostRows} from '../../ProductionCountPanel.jsx';
import {Text, isNarrative, money} from '../../shell/page-helpers.jsx';
import {Alert, Tooltip, Select, Space, Table, Button, Empty, Tag} from 'antd';
import {schema, editable, lineDefaults, foreignAmount, sum} from '../../erp-store.mjs';
import {hasComplianceContract} from '../../domain/compliance-configuration.mjs';
import {tokens} from '../../../../design-system/theme.jsx';
import {materialRegulatoryClassification} from '../../domain/purchase-compliance.mjs';
import {purchaseStockFacts} from '../../domain/purchase-stock.mjs';
import {quantityFactor} from '../../domain/configuration.mjs';
import {receiptLineLabel} from '../../ui/business-labels.mjs'; // WP-FIX CLOSE-ui-p2-4 (UI-09)
import {contractPatchForExistingOrder} from '../../domain/contracts.mjs';
import {DeleteOutlined, PlusOutlined} from '@ant-design/icons';
import {newLineBlanks} from '../../ui/draft-patches.mjs'; // WP-FIX AUD-1-ui-e2e-1/-9

export function renderLineTable(ctx, readOnly, records) {
  const {
    c,
    cache,
    contractChoice,
    countDraft,
    d,
    docs,
    form,
    lineFieldView,
    lineInput,
    lines,
    m,
    referenceLabel,
    setLastError,
    setLines,
    state,
    transferMode,
    view
  } = ctx;

  if (c === 'WIP' && d.productionCostContractVersion) return <ProductionCostRows document={d} rows={records} />;
  if (c === 'COUNT' && d.countContractVersion)
    return <Text type="secondary">实盘数量及计量证据由指定人员在盲盘区域办理。</Text>;
  if (
    c === 'COUNT' &&
    !records.length &&
    (countDraft?.selection || d.countSelection || []).some(id => !id.startsWith('stock:'))
  )
    return (
      <Alert
        type="info"
        showIcon
        title="本次仅含生产对象，无普通库存调整明细"
        description="已选线边及在制来源见盘点对象范围；提交后办理生产实盘和独立复核。"
      />
    );
  // F-WIP-N01, F-CLOSE-N07, F-VAR-N01: system-written lines; F-CREDIT-N02: the allocation is read from the header only.
  if (c === 'CREDIT' && !records.length)
    return <Text type="secondary">预收分配按表头「订单」「分配金额」办理，不再录入明细。</Text>;
  if (['WIP', 'CLOSE', 'VAR', 'CREDIT'].includes(c)) readOnly = true;
  if (c === 'TRACE')
    return (
      <Alert
        showIcon
        type="info"
        title="召回范围在执行后由谱系生成"
        description="执行「冻结并创建召回」时按批次谱系生成在库、在途、在外与已售客户清单，草稿与审核不填写客户或数量明细。"
      />
    ); // F-TRACE-N01
  const contractLine = (state.contracts || []).find(r => r.id === (contractChoice || d?.fields['合同版本']));
  const columns = [
    ...(schema[m.kind] || schema.material),
    ...(['PO', 'SO'].includes(c) && contractLine ? [['tax', '税率 %', 'number']] : [])
  ];
  const complianceColumns =
    ['PR', 'PO'].includes(c) && !hasComplianceContract(state, d)
      ? [
          {
            title: '物料监管分类',
            key: 'regulatoryClassification',
            width: tokens.columns.document,
            render: (_, line) => {
              try {
                const fact = materialRegulatoryClassification(
                  state,
                  line.item,
                  d.org,
                  [state.accessDate, d.date].filter(Boolean).sort().at(-1)
                );
                return (
                  <Tooltip title={fact.basis}>
                    <Text>
                      {fact.category} · {fact.source}
                    </Text>
                  </Tooltip>
                );
              } catch (error) {
                return <Text type="danger">{error.message}</Text>;
              }
            }
          },
          {
            title: '购前合规记录',
            key: 'complianceSource',
            width: tokens.columns.document,
            render: (_, line, index) => {
              const sourcedPO = c === 'PO' && state.docs[d.source]?.code === 'PR';
              if (readOnly || !editable(d) || sourcedPO) return referenceLabel(line.complianceSource || '—');
              let category = '';
              try {
                category = materialRegulatoryClassification(
                  state,
                  line.item,
                  d.org,
                  [state.accessDate, d.date].filter(Boolean).sort().at(-1)
                ).category;
              } catch {}
              const market = form.getFieldValue('适用市场') || d.fields['适用市场'];
              const candidates = docs.filter(
                row =>
                  row.code === 'CMP' &&
                  row.org === d.org &&
                  row.status === '已完成' &&
                  row.approval === '已批准' &&
                  row.execution === '已执行' &&
                  state.published.some(
                    entry =>
                      entry.code === 'CMP' &&
                      entry.source === row.id &&
                      entry.version + 1 === row.version &&
                      entry.status === '有效'
                  ) &&
                  row.fields['物料'] === line.item &&
                  row.fields['监管类别'] === category &&
                  row.fields['业务方向'] === '采购' &&
                  row.fields['适用市场'] === market &&
                  row.fields['截止日期'] >= [state.accessDate, d.date].filter(Boolean).sort().at(-1)
              );
              return (
                <Select
                  aria-label={'购前合规记录 第' + (index + 1) + '行'}
                  className="full-control"
                  allowClear
                  showSearch
                  optionFilterProp="label"
                  placeholder={
                    !category
                      ? '先发布物料监管分类'
                      : category === '非管制'
                        ? '无需购前合规记录'
                        : '选择已批准的合规记录'
                  }
                  value={line.complianceSource || undefined}
                  onChange={value => {
                    const next = lines.map((row, i) => (i === index ? {...row, complianceSource: value || ''} : row));
                    setLines(next);
                    cache(next);
                  }}
                  options={candidates.map(row => ({
                    value: row.id,
                    label: row.id + ' · ' + row.fields['许可编号'] + ' · 截止 ' + row.fields['截止日期']
                  }))}
                />
              );
            }
          }
        ]
      : [];
  const inventoryColumns =
    c === 'PR' && !readOnly
      ? [
          {
            title: '库存参考（基本单位）',
            key: 'purchase-stock',
            width: tokens.columns.narrative,
            render: (_, line) => {
              const facts = purchaseStockFacts(state, {
                item: line.item,
                org: d.org,
                location: line.location,
                date: d.date
              });
              if (!facts) return <Text type="secondary">选择物料后计算</Text>;
              const kg = value => Number(value || 0).toLocaleString('zh-CN', {maximumFractionDigits: 6});
              return (
                <Tooltip
                  title={
                    <div>
                      按本法人货权批次汇总，基本单位为kg。可用量已扣除冻结、预留及库存质量、效期、客户限制；其他货主、其他库位可用量与仓内调拨在途单列。未映射库位仍计入实物现存，但不计可用。当前没有供应商发运事件，故不推算供方在途；库存批次规格与请购用途尚不能自动匹配。本参考不自动抵减请购数量，也不作为建议采购量。
                      {facts.foreignOwnerKg > 0 && <div>其他货主库存：{kg(facts.foreignOwnerKg)} kg</div>}
                      {facts.unlocatedKg > 0 && <div>未映射有效库位：{kg(facts.unlocatedKg)} kg</div>}
                    </div>
                  }
                >
                  <Space orientation="vertical" size={0}>
                    <Text>
                      实物 {kg(facts.onHandKg)} kg · 本库可用 {kg(facts.availableAtLocationKg)} kg
                    </Text>
                    <Text type="secondary">
                      其他库位 {kg(facts.availableOtherLocationsKg)} kg · 冻结 {kg(facts.frozenKg)} · 预留{' '}
                      {kg(facts.reservedKg)} · 其他货主 {kg(facts.foreignOwnerKg)}
                    </Text>
                    <Text type="secondary">仓内调拨至本库位 {kg(facts.internalTransitToLocationKg)} kg</Text>
                  </Space>
                </Tooltip>
              );
            }
          }
        ]
      : [];
  const conversion = record => {
    try {
      const current = record.unitFactor
        ? {factor: record.unitFactor, version: record.unitVersion, rule: record.unitRule}
        : quantityFactor(state, record.item, record.unit, d.date, d.org, record.packageSpec);
      return current;
    } catch {
      return null;
    }
  };
  const conversionColumns = ['CTR', 'PO', 'RCV', 'SO', 'SHIP', 'FIN'].includes(c)
    ? [
        {
          title: '基本数量 kg',
          width: tokens.columns.value,
          align: 'right',
          render: (_, record) => {
            const rule = conversion(record);
            return rule
              ? `${Number((Number(record.qty || 0) * rule.factor).toFixed(6))}${record.unitFactor ? '' : ' · 试算'}`
              : '待选择规格';
          }
        },
        {
          title: '计量版本',
          width: tokens.columns.item,
          render: (_, record) => {
            const rule = conversion(record);
            return rule ? (
              <Tooltip
                title={rule.rule || '送审时锁定版本'}
              >{`1 ${record.unit || 'kg'} = ${rule.factor} kg · V${rule.version || '待送审'}`}</Tooltip>
            ) : (
              '待选择规格'
            );
          }
        },
        {
          title: '包装版本',
          width: tokens.columns.item,
          render: (_, record) =>
            record.packageSpec ? (
              <Tooltip
                title={record.packageRule || '送审时锁定版本'}
              >{`${record.packageSpec} · V${record.packageVersion || '待送审'}`}</Tooltip>
            ) : (
              '—'
            )
        }
      ]
    : [];
  // F-SHIP-N02: the location of each shipped batch is read from the batch, not typed on the header.
  const batchLocationColumns =
    c === 'SHIP'
      ? [
          {
            title: '批次库位',
            key: 'batchLocation',
            width: tokens.columns.item,
            render: (_, record) => state.batches.find(b => b.id === record.batch)?.location || '—'
          }
        ]
      : [];
  return (
    <>
      <Table
        size="small"
        className={!readOnly && columns.some(([, label]) => isNarrative(label)) ? 'mixed-line-editor' : undefined}
        pagination={false}
        rowKey="id"
        scroll={{x: 'max-content'}}
        dataSource={records}
        columns={[
          {title: '行', width: tokens.columns.rowNumber, fixed: 'left', render: (_, l, i) => i + 1},
          ...columns
            .filter(([k]) => k !== 'rangeStart' || (view === 'C' ? transferMode : d.fields['调拨用途']) === '受控隔离')
            .map(([k, label, t], index) => ({
              title: label,
              key: k,
              fixed: index === 0 ? 'left' : undefined,
              width:
                isNarrative(label) || t === 'sourcingLine'
                  ? tokens.columns.narrative
                  : t === 'date' && !readOnly
                    ? tokens.columns.document
                    : ['item', 'text'].includes(t)
                      ? tokens.columns.item
                      : tokens.columns.value,
              align: ['number', 'money', 'readonly'].includes(t) ? 'right' : void 0,
              render: (_, l, i) => {
                const content =
                  records === lines
                    ? lineInput(l, k, label, t, i, readOnly)
                    : k === 'receiptLine' && ['SET', 'AP'].includes(c)
                      ? l[k]
                        ? receiptLineLabel(state, c === 'SET' ? d.fields['收货单'] : l.source, l[k], {
                            withReceipt: false
                          })
                        : '—'
                      : t === 'money'
                        ? l[k] == null || String(l[k]).trim() === ''
                          ? '—'
                          : money(l[k])
                        : t === 'check'
                          ? l[k]
                            ? '通过'
                            : '未通过'
                          : referenceLabel(String(l[k] ?? '—'));
                return records === lines ? lineFieldView(content, i, k) : content;
              }
            })),
          ...complianceColumns,
          ...inventoryColumns,
          ...conversionColumns,
          ...batchLocationColumns,
          ...(contractLine && ['PO', 'SO'].includes(c)
            ? [
                {
                  title: '合同来源行',
                  width: tokens.columns.item,
                  render: (_, l, i) =>
                    readOnly ? (
                      l.contractLine
                    ) : (
                      <Select
                        aria-label={'合同来源行 第' + (i + 1) + '行'}
                        className="full-control"
                        value={l.contractLine}
                        onChange={value => {
                          const next = lines.map((x, j) =>
                            j === i ? {...x, contractLine: value, contractSource: contractLine.id} : x
                          );
                          setLines(next);
                          cache(next);
                          try {
                            const patch = contractPatchForExistingOrder(
                              state,
                              {...d, fields: {...d.fields, ...form.getFieldsValue(true)}, lines: next},
                              contractLine.id,
                              form.getFieldValue('业务日期') || d.date
                            );
                            form.setFieldsValue(patch.fields);
                            setLines(patch.lines);
                            cache(patch.lines);
                            setLastError('');
                          } catch (error) {
                            setLastError(error.message);
                          }
                        }}
                        options={contractLine.lines.map(x => ({value: x.id, label: x.id + ' · ' + x.item}))}
                      />
                    )
                }
              ]
            : []),
          ...(editable(d) && !readOnly
            ? [
                {
                  title: '',
                  width: tokens.columns.removeAction,
                  fixed: 'right',
                  render: (_, l, i) => (
                    <Button
                      aria-label={'删除第' + (i + 1) + '行'}
                      type="text"
                      icon={<DeleteOutlined />}
                      onClick={() => {
                        const next = lines.filter((_2, j) => i !== j);
                        setLines(next);
                        cache(next);
                      }}
                    />
                  )
                }
              ]
            : [])
        ]}
        locale={{emptyText: <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="暂无明细，请添加业务行" />}}
      />
      {!readOnly && editable(d) && (
        <Button
          aria-label="添加明细行"
          className="add-line"
          type="dashed"
          icon={<PlusOutlined />}
          onClick={() => {
            const next = [
              ...lines,
              {
                ...lineDefaults(m.kind, lines.length),
                ...newLineBlanks(m.kind),
                ...(c === 'PR' ? {due: form.getFieldValue('需求日期') || ''} : {}),
                id: 'L' + crypto.randomUUID()
              }
            ]; // WP-FIX UI-11
            setLines(next);
            cache(next);
          }}
        >
          添加明细行
        </Button>
      )}
      <div className="table-total">
        <Text type="secondary">{records.length} 行</Text>
        {schema[m.kind]?.some(a => a[0] === 'qty') && (
          <span>
            数量合计{' '}
            <strong>
              {Object.entries(
                records.reduce((a, l) => {
                  const unit = l.unit || 'kg';
                  a[unit] = (a[unit] || 0) + Number(l.qty || 0);
                  return a;
                }, {})
              )
                .map(([unit, n]) => n + ' ' + unit)
                .join(' / ')}
            </strong>
          </span>
        )}
        {m.kind !== 'quotes' && schema[m.kind]?.some(a => a[0] === 'price') && (
          <span>
            金额合计{' '}
            <strong>
              {d?.fields['币种'] || 'CNY'} {money(foreignAmount({lines: records}) / 100)}
            </strong>
          </span>
        )}
        {m.kind === 'voucher' && (
          <>
            <span>借方 ¥ {money(sum(records, 'debit'))}</span>
            <span>贷方 ¥ {money(sum(records, 'credit'))}</span>
            <Tag color={sum(records, 'debit') === sum(records, 'credit') ? 'green' : 'red'}>
              {sum(records, 'debit') === sum(records, 'credit') ? '借贷平衡' : '借贷不平'}
            </Tag>
          </>
        )}
      </div>
    </>
  );
}
