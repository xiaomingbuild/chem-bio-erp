import {canAccess, operationAllowed, sameActor} from './ui/access.mjs';
import React, {useState} from 'react';
import {Alert, Button, Input, Select, Space, Table, Typography} from 'antd';
import {tokens} from '../../design-system/theme.jsx';
import {masterReviewDefinition, masterReviewRows, masterReviewCurrent} from './domain/master-reviews.mjs';

const {Text, Title} = Typography;
// F-BP-N04 / F-PRC-N04 / F-SUP-N04: one review row per item of the submitted version, the same structure as the
// G-SRC-06 technical review (SourcingReviewPanel.jsx). Shown on the review page and, read-only for others, on the detail page.
export default function MasterReviewPanel({document: d, user, onReview}) {
  const [draft, setDraft] = useState({});
  const definition = masterReviewDefinition(d);
  if (!definition || !d.snapshot) return null;
  const rows = masterReviewRows(d),
    review = d.masterReview,
    current = masterReviewCurrent(d);
  const blocked =
    d.status !== '待审核'
      ? ''
      : !canAccess(user, [
            ['roles', () => ['审核员']],
            ['operations', () => 'approve']
          ])
        ? '须由审核岗位办理'
        : sameActor(user.id, d.maker)
          ? '经办人不能审查本人提交的单据'
          : '';
  const allowed = d.status === '待审核' && !blocked;
  const data = rows.map(row => ({
    ...row,
    ...(current ? review.lines.find(item => item.line === row.id) : {}),
    ...draft[row.id]
  }));
  const change = (id, key, value) => setDraft(previous => ({...previous, [id]: {...previous[id], [key]: value}}));
  const cell = (column, row) =>
    !allowed ? (
      row[column.key] || '—'
    ) : column.options ? (
      <Select
        aria-label={column.label + ' ' + row.label}
        className="full-control"
        value={row[column.key] || undefined}
        placeholder={'选择' + column.label}
        options={column.options.map(value => ({value, label: value}))}
        onChange={value => change(row.id, column.key, value)}
      />
    ) : (
      <Input.TextArea
        aria-label={column.label + ' ' + row.label}
        value={row[column.key] || ''}
        autoSize={{minRows: 1, maxRows: 4}}
        onChange={event => change(row.id, column.key, event.target.value)}
      />
    );
  return (
    <section className="surface">
      <Title level={5}>{definition.title}</Title>
      {!rows.length ? (
        <Alert
          type="info"
          showIcon
          title="送审版本未设质量指标，无需质量确认"
          description="价格行未登记指标时只按基础单价发布；登记了指标的版本须先确认指标与方法。"
        />
      ) : (
        <>
          <div className="section-stack">
            <Alert
              type={current ? 'info' : 'warning'}
              showIcon
              title={
                current
                  ? `当前送审版本已由 ${review.reviewerName} 登记${definition.title}`
                  : `当前送审版本尚待${definition.title}`
              }
              description={definition.note}
            />
            <Table
              className="mixed-line-editor"
              rowKey="id"
              pagination={false}
              scroll={{x: 'max-content'}}
              dataSource={data}
              columns={[
                {title: definition.subject, dataIndex: 'label', width: tokens.columns.item},
                {title: '送审内容（来自送审版本，只读）', dataIndex: 'reference', width: tokens.columns.narrative},
                ...definition.columns.map(column => ({
                  title: column.label,
                  key: column.key,
                  width: column.options ? 150 : 240,
                  render: (_, row) => cell(column, row)
                }))
              ]}
            />
          </div>
          <Space className="section-actions" wrap>
            {allowed && (
              <Button
                onClick={async () => {
                  const ok = await onReview({
                    lines: data.map(row => ({
                      line: row.id,
                      ...Object.fromEntries(definition.columns.map(column => [column.key, row[column.key]]))
                    }))
                  });
                  if (ok) setDraft({});
                }}
              >
                {definition.action}
              </Button>
            )}
            {blocked && <Text type="secondary">{blocked}</Text>}
            <Text type="secondary">历史记录 {d.masterReviewHistory?.length || 0} 次</Text>
          </Space>
          {d.masterReviewHistory?.length > 0 && (
            <Table
              size="small"
              rowKey="rowKey"
              pagination={false}
              scroll={{x: 'max-content'}}
              dataSource={d.masterReviewHistory.map((record, index) => ({...record, rowKey: 'review-' + index}))}
              columns={[
                {title: '送审版本', dataIndex: 'version'},
                {title: '办理人', dataIndex: 'reviewerName'},
                {
                  title: '结论及依据',
                  render: (_, record) =>
                    record.lines.map(row => `${row.line}：${row.decision}；${row.evidence}`).join(' / ')
                }
              ]}
            />
          )}
        </>
      )}
    </section>
  );
}
