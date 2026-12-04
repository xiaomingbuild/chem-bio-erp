import {canAccess} from './ui/access.mjs';
import {sourcingComparison} from './domain/sourcing.mjs';
import React, {useState} from 'react';
import {Alert, Button, Input, Select, Space, Table, Typography} from 'antd';
import {tokens} from '../../design-system/theme.jsx';
const {Text, Title} = Typography;
export default function SourcingReviewPanel({document: d, user, onReview}) {
  const [draft, setDraft] = useState({});
  const review = d.sourcingReview,
    current = review && JSON.stringify(review.snapshot) === JSON.stringify(d.snapshot);
  const allowed =
    d.status === '待审核' &&
    canAccess(user, [
      ['roles', () => ['审核员']],
      ['differentFrom', () => d.maker]
    ]);
  const rows = d.lines.map(line => ({
    ...line,
    ...(current ? review.lines.find(row => row.line === line.id) : {}),
    ...draft[line.id]
  }));
  const change = (id, key, value) => setDraft(previous => ({...previous, [id]: {...previous[id], [key]: value}}));
  return (
    <section className="surface">
      <Title level={5}>报价口径核对</Title>
      <Text type="secondary">
        按同一请购行、单位和币种比较含税到货单价：含税货价＋单位含税运费。未扣可抵扣税额、未量化质量损失，不等同最终综合成本；技术结论与定标理由另行核对。
      </Text>
      <Table
        rowKey="id"
        pagination={false}
        scroll={{x: 'max-content'}}
        dataSource={sourcingComparison(d)}
        columns={[
          {title: '请购行', dataIndex: 'sourceLine', width: tokens.columns.version},
          {title: '供应商', dataIndex: 'supplier', width: tokens.columns.party},
          {title: '报价单位', dataIndex: 'unit', width: tokens.columns.unit},
          {title: '价税口径', dataIndex: 'priceBasis', width: tokens.columns.businessType},
          {title: '单位含税运费', dataIndex: 'freight', width: tokens.columns.value},
          {
            title: '含税到货参考单价',
            width: tokens.columns.businessObject,
            render: (_, row) =>
              row.comparable ? `${row.currency} ${row.grossPerUnit.toFixed(6)} / ${row.unit}` : '口径待补全'
          }
        ]}
      />
      <Title level={5}>候选供方技术适配复核</Title>
      <div className="section-stack">
        <Alert
          type={current ? 'info' : 'warning'}
          showIcon
          title={current ? `当前版本已由 ${review.reviewerName} 复核` : '当前送审版本尚待技术复核'}
          description="按每条报价核对样品、规格及评审依据。推荐供方不适配须退回补正；重新送审后须重新复核。"
        />
        <Table
          className="mixed-line-editor"
          rowKey="id"
          pagination={false}
          scroll={{x: 'max-content'}}
          dataSource={rows}
          columns={[
            {title: '请购行', dataIndex: 'sourceLine', width: tokens.columns.version},
            {title: '供应商', dataIndex: 'supplier', width: tokens.columns.party},
            {title: '物料', dataIndex: 'item', width: tokens.columns.item},
            {
              title: '技术结论',
              width: tokens.columns.item,
              render: (_, row) =>
                allowed ? (
                  <Select
                    aria-label={'技术结论 ' + row.id}
                    className="full-control"
                    value={row.decision}
                    placeholder="选择结论"
                    options={['适配', '不适配'].map(value => ({value, label: value}))}
                    onChange={value => change(row.id, 'decision', value)}
                  />
                ) : (
                  row.decision || '未复核'
                )
            },
            {
              title: '样品、规格及评审依据',
              width: tokens.columns.guideAction,
              render: (_, row) =>
                allowed ? (
                  <Input.TextArea
                    aria-label={'技术依据 ' + row.id}
                    value={row.evidence || ''}
                    autoSize={{minRows: 2, maxRows: 5}}
                    onChange={event => change(row.id, 'evidence', event.target.value)}
                  />
                ) : (
                  row.evidence || '—'
                )
            }
          ]}
        />
      </div>
      <Space className="section-actions" wrap>
        {allowed && (
          <Button
            onClick={async () => {
              const ok = await onReview({
                lines: rows.map(row => ({line: row.id, decision: row.decision, evidence: row.evidence}))
              });
              if (ok) setDraft({});
            }}
          >
            保存技术复核
          </Button>
        )}
        <Text type="secondary">历史复核 {d.sourcingReviewHistory?.length || 0} 次</Text>
      </Space>
      {d.sourcingReviewHistory?.length > 0 && (
        <Table
          size="small"
          rowKey="rowKey"
          pagination={false}
          scroll={{x: 'max-content'}}
          dataSource={d.sourcingReviewHistory.map((record, index) => ({...record, rowKey: 'review-' + index}))}
          columns={[
            {title: '送审版本', dataIndex: 'version'},
            {title: '复核人', dataIndex: 'reviewerName'},
            {
              title: '结论及依据',
              render: (_, record) =>
                record.lines.map(row => `${row.line}：${row.decision}；${row.evidence}`).join(' / ')
            }
          ]}
        />
      )}
    </section>
  );
}
