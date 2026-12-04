// WP-04 R2-3: moved verbatim from main.jsx UI(); UI() bindings come from ctx.
import React from 'react';
import {quantityFactor} from '../../domain/configuration.mjs';
import {InputNumber, Select, Tag, Space, Button, Table} from 'antd';
import {tokens} from '../../../../design-system/theme.jsx';
import {Title, Text} from '../../shell/page-helpers.jsx';

export function renderFinishSourceAllocationPanel(ctx, readOnly, records) {
  const {c, cache, d, docs, form, lines, referenceLabel, setLines, state} = ctx;

  if (c !== 'FIN') return null;
  const sourceValue = readOnly ? d.fields['来源批'] : form.getFieldValue('来源批') || d.fields['来源批'],
    sourceQty = Number(readOnly ? d.fields['来源数量'] : (form.getFieldValue('来源数量') ?? d.fields['来源数量'] ?? 0)),
    sampleQty = Number(readOnly ? d.fields['留样数量'] : (form.getFieldValue('留样数量') ?? d.fields['留样数量'] ?? 0)),
    lossQty = Number(readOnly ? d.fields['损耗数量'] : (form.getFieldValue('损耗数量') ?? d.fields['损耗数量'] ?? 0));
  const baseQuantity = line => {
    try {
      const factor =
        line.unitFactor || quantityFactor(state, line.item, line.unit, d.date, d.org, line.packageSpec).factor;
      return Number((Number(line.qty || 0) * factor).toFixed(6));
    } catch {
      return 0;
    }
  };
  const explicit = records.some(line => Array.isArray(line.sources) && line.sources.length > 0);
  const rows =
    d.finishSourceAllocations && readOnly
      ? d.finishSourceAllocations
      : explicit
        ? records.flatMap(line =>
            (line.sources || []).map((row, index) => ({
              ...row,
              id: row.id || `${line.id}-S${index + 1}`,
              outputLine: line.id,
              outputBatch: line.batch
            }))
          )
        : records.map((line, index) => ({
            id: `${line.id}-S1`,
            outputLine: line.id,
            outputBatch: line.batch,
            source: sourceValue,
            sourceQty: baseQuantity(line) + (index === 0 ? sampleQty + lossQty : 0),
            outputQty: baseQuantity(line),
            sampleQty: index === 0 ? sampleQty : 0,
            lossQty: index === 0 ? lossQty : 0,
            implicit: true
          }));
  const candidates = docs.filter(
    row =>
      row.code === 'EXEC' &&
      row.status === '已完成' &&
      row.org === d.org &&
      row.fields['工单'] === (form.getFieldValue('工单') || d.fields['工单'])
  );
  const update = (outputLine, id, patch) => {
    const next = lines.map(line =>
      line.id !== outputLine
        ? line
        : {
            ...line,
            sources: (line.sources || []).map((row, index) =>
              (row.id || `${line.id}-S${index + 1}`) === id ? {...row, ...patch} : row
            )
          }
    );
    setLines(next);
    cache(next);
  };
  const remove = (outputLine, id) => {
    const next = lines.map(line =>
      line.id !== outputLine
        ? line
        : {
            ...line,
            sources: (line.sources || []).filter((row, index) => (row.id || `${line.id}-S${index + 1}`) !== id)
          }
    );
    setLines(next);
    cache(next);
  };
  const enable = () => {
    const next = lines.map((line, index) => ({
      ...line,
      sources: [
        {
          id: crypto.randomUUID(),
          source: sourceValue,
          sourceQty: baseQuantity(line) + (index === 0 ? sampleQty + lossQty : 0),
          outputQty: baseQuantity(line),
          sampleQty: index === 0 ? sampleQty : 0,
          lossQty: index === 0 ? lossQty : 0
        }
      ]
    }));
    setLines(next);
    cache(next);
  };
  const add = outputLine => {
    const next = lines.map(line =>
      line.id !== outputLine
        ? line
        : {
            ...line,
            sources: [
              ...(line.sources || []),
              {id: crypto.randomUUID(), source: '', sourceQty: 0, outputQty: 0, sampleQty: 0, lossQty: 0}
            ]
          }
    );
    setLines(next);
    cache(next);
  };
  const numberCell = (row, key) => (
    <InputNumber
      aria-label={`${row.outputBatch} ${key}`}
      min={0}
      precision={6}
      value={row[key]}
      onChange={value => update(row.outputLine, row.id, {[key]: value ?? 0})}
      className="full-control"
    />
  );
  const columns = [
    {title: '产出批次', dataIndex: 'outputBatch', width: tokens.columns.document},
    {
      title: '来源报工',
      dataIndex: 'source',
      width: tokens.columns.document,
      render: (value, row) =>
        readOnly ? (
          referenceLabel(value)
        ) : (
          <Select
            aria-label={`${row.outputBatch} 来源报工`}
            showSearch
            optionFilterProp="label"
            className="full-control"
            value={value || undefined}
            onChange={source => update(row.outputLine, row.id, {source})}
            options={candidates.map(source => ({
              value: source.id,
              label: `${source.id} · 产出 ${source.fields['工序产出量']} kg`
            }))}
          />
        )
    },
    {
      title: '来源量 kg',
      dataIndex: 'sourceQty',
      width: tokens.columns.value,
      align: 'right',
      render: (value, row) => (readOnly ? value : numberCell(row, 'sourceQty'))
    },
    {
      title: '分配产出 kg',
      dataIndex: 'outputQty',
      width: tokens.columns.value,
      align: 'right',
      render: (value, row) => (readOnly ? value : numberCell(row, 'outputQty'))
    },
    {
      title: '留样 kg',
      dataIndex: 'sampleQty',
      width: tokens.columns.value,
      align: 'right',
      render: (value, row) => (readOnly ? value : numberCell(row, 'sampleQty'))
    },
    {
      title: '损耗 kg',
      dataIndex: 'lossQty',
      width: tokens.columns.value,
      align: 'right',
      render: (value, row) => (readOnly ? value : numberCell(row, 'lossQty'))
    },
    {
      title: '行平衡',
      width: tokens.columns.status,
      render: (_, row) =>
        Math.abs(
          Number(row.sourceQty || 0) -
            Number(row.outputQty || 0) -
            Number(row.sampleQty || 0) -
            Number(row.lossQty || 0)
        ) < 1e-6 ? (
          <Tag color="green">平衡</Tag>
        ) : (
          <Tag color="red">不平衡</Tag>
        )
    },
    ...(!readOnly
      ? [
          {
            title: '操作',
            width: tokens.columns.actions,
            render: (_, row) => (
              <Space>
                <Button type="link" onClick={() => add(row.outputLine)}>
                  增加来源
                </Button>
                <Button type="link" danger onClick={() => remove(row.outputLine, row.id)}>
                  删除
                </Button>
              </Space>
            )
          }
        ]
      : [])
  ];
  return (
    <section className="surface">
      <div className="section-title">
        <div>
          <Title level={5}>完工来源分配</Title>
          <Text type="secondary">
            每条来源量须等于分配产出、留样和损耗；每个产出批的分配产出合计须等于该批基本数量。
          </Text>
        </div>
        {!readOnly && !explicit && (
          <Button onClick={enable} disabled={!sourceValue || !sourceQty}>
            启用多来源分配
          </Button>
        )}
      </div>
      <Table
        size="small"
        pagination={false}
        rowKey="id"
        scroll={{x: 'max-content'}}
        dataSource={rows}
        columns={columns}
      />
      {!explicit && !readOnly && (
        <Text type="secondary">当前按单头来源批自动分配；需要合并多个报工时，先启用显式来源分配。</Text>
      )}
    </section>
  );
}
