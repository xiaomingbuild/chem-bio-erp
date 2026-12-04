import React from 'react';
import {Alert, Button, Descriptions, InputNumber, Space, Table, Typography} from 'antd';
import {tokens} from '../../design-system/theme.jsx';

export default function AllocationBasisPanel({
  records = [],
  shares = [],
  preview,
  onShareChange,
  onAddRecord,
  onAttachRecord,
  onPreview,
  onSource,
  readOnly = false,
  error = ''
}) {
  return (
    <section className="surface">
      <Space orientation="vertical" size={tokens.token.padding} style={{width: '100%'}}>
        <Typography.Title level={5}>费用分配原始基数</Typography.Title>
        <Alert
          showIcon
          type={error ? 'warning' : 'info'}
          title={error || '分配基数从原始记录的受益份额汇总'}
          description="费用来源与工时、罐时或分表依据分别保存。原始资料只作为本次审核依据，不代表系统已连接外部采集设备。"
        />
        {!readOnly && (
          <Space wrap>
            {onAddRecord && <Button onClick={onAddRecord}>关联原始记录</Button>}
            {onPreview && <Button onClick={onPreview}>校验并试算</Button>}
          </Space>
        )}
        <Table
          size="small"
          rowKey={row => `${row.identity}:${row.recordVersion}:${row.row}`}
          dataSource={records}
          pagination={false}
          scroll={{x: 'max-content'}}
          columns={[
            {
              title: '原记录 / 行',
              render: (_, row) => (
                <Space orientation="vertical" size={0}>
                  <span>
                    {row.number} / {row.row}
                  </span>
                  <span>
                    {row.identity} · v{row.recordVersion}
                  </span>
                </Space>
              )
            },
            {
              title: '基数类型 / 口径',
              render: (_, row) => (
                <Space orientation="vertical" size={0}>
                  <span>{row.kind}</span>
                  <span>{row.basis}</span>
                </Space>
              )
            },
            {
              title: '实际区间',
              render: (_, row) => (
                <Space orientation="vertical" size={0}>
                  <span>{row.start}</span>
                  <span>{row.end}</span>
                </Space>
              )
            },
            {title: '原始基数', render: (_, row) => `${row.quantity ?? '未填'} ${row.unit || ''}`},
            {
              title: '来源与版本文件',
              render: (_, row) =>
                row.source?.kind === 'execution' ? (
                  <Button type="link" disabled={!onSource} onClick={() => onSource?.(row.source.document.id)}>
                    {row.source.document.id} / {row.source.version}
                  </Button>
                ) : (
                  <Space orientation="vertical" size={tokens.layout.gapTight}>
                    <span>{row.source?.provider || '提供方未填'}</span>
                    {(row.source?.attachments || []).map(file => (
                      <span key={file.id}>
                        {file.name} · v{file.version}
                      </span>
                    ))}
                    {!readOnly && onAttachRecord && (
                      <Button size="small" onClick={() => onAttachRecord(row)}>
                        上传原始版本文件
                      </Button>
                    )}
                  </Space>
                )
            },
            {title: '状态', dataIndex: 'status'}
          ]}
        />
        <Table
          size="small"
          rowKey="id"
          dataSource={shares}
          pagination={false}
          scroll={{x: 'max-content'}}
          columns={[
            {title: '受益工单', dataIndex: 'order'},
            {title: '原记录版本', render: (_, row) => `${row.record} · v${row.version} / ${row.row}`},
            {
              title: '本次受益基数',
              render: (_, row) =>
                readOnly ? (
                  row.quantity
                ) : (
                  <InputNumber
                    aria-label={`${row.order}受益基数`}
                    min={0}
                    precision={6}
                    value={row.quantity}
                    onChange={value => onShareChange?.(row.id, value)}
                  />
                )
            }
          ]}
        />
        {preview && (
          <>
            <Descriptions
              size="small"
              column={{xs: 1, sm: 2, xl: 3}}
              items={[
                {
                  key: 'expense',
                  label: '费用来源',
                  children: `${preview.expense.type} / ${preview.expense.reference || preview.expense.basis}`
                },
                {key: 'pool', label: '费用池', children: `${(preview.expense.pool / 100).toFixed(2)} 元`},
                {key: 'total', label: '基数合计', children: `${preview.total} ${preview.lines[0]?.unit || ''}`}
              ]}
            />
            <Table
              size="small"
              rowKey="object"
              pagination={false}
              dataSource={preview.lines}
              columns={[
                {title: '受益工单', dataIndex: 'object'},
                {title: '派生基数', render: (_, row) => `${row.driver} ${row.unit}`},
                {title: '分配金额', render: (_, row) => `${(row.amount / 100).toFixed(2)} 元`}
              ]}
            />
            <Table
              size="small"
              rowKey={row => `${row.record}:${row.version}:${row.row}`}
              pagination={false}
              dataSource={preview.remaining}
              columns={[
                {title: '原记录', render: (_, row) => `${row.record} · v${row.version} / ${row.row}`},
                {title: '未分配基数', render: (_, row) => `${row.quantity} ${row.unit}`}
              ]}
            />
          </>
        )}
      </Space>
    </section>
  );
}
