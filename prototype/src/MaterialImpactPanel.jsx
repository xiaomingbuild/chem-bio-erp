import React from 'react';
import {Alert, Button, Descriptions, Input, Select, Space, Table, Tag, Typography} from 'antd';
import {tokens} from '../../design-system/theme.jsx';
import {formatDisplayValue, materialIdentityLabel, referencePathLabel, userLabel} from './ui/display-format.mjs';

// WP-FIX UI-09: the material is shown by name and code, reference paths in business words and receivers by name.

export default function MaterialImpactPanel({
  state,
  assessment,
  selected,
  decision,
  reason = '',
  error = '',
  readOnly = false,
  onSelect,
  onDecision,
  onReason,
  onReceive,
  onRefresh,
  onSource
}) {
  if (!assessment) return null;
  const row = assessment.rows.find(entry => entry.object === selected);
  return (
    <section className="surface">
      <Space orientation="vertical" size={tokens.token.padding} style={{width: '100%'}}>
        <Typography.Title level={5}>物料新版影响接收</Typography.Title>
        <Alert
          showIcon
          type={error ? 'warning' : 'info'}
          title={error || '逐项核对新版影响，保留在途单据的原批准版本'}
          description="接收意见用于交接后续责任。请求变更仍须按原业务变更程序办理；历史来源待核对时不能视为已经批准。"
        />
        <Descriptions
          size="small"
          column={{xs: 1, sm: 2, xl: 3}}
          items={[
            {
              key: 'source',
              label: '发布版本',
              children: (
                <Button
                  type="link"
                  disabled={!onSource}
                  onClick={() => onSource?.('MD', assessment.publication.source)}
                >
                  {assessment.publication.source} · v{assessment.publication.version}
                </Button>
              )
            },
            {
              key: 'identity',
              label: '物料身份',
              children: materialIdentityLabel(state, assessment.publication.identity)
            },
            {key: 'status', label: '接收状态', children: assessment.status}
          ]}
        />
        {!readOnly && onRefresh && <Button onClick={onRefresh}>核对当前影响</Button>}
        <Table
          size="small"
          rowKey="object"
          pagination={false}
          scroll={{x: 'max-content'}}
          dataSource={assessment.rows}
          columns={[
            {
              title: '计划 / 工单',
              render: (_, item) => (
                <Button type="link" onClick={() => onSelect?.(item.object)}>
                  {item.object}
                </Button>
              )
            },
            {title: '实际阶段', render: (_, item) => item.basis.lifecycle.kind},
            {
              title: '来源核对',
              render: (_, item) => (
                <Tag color={item.basis.references.some(ref => ref.identityUnverified) ? 'warning' : 'default'}>
                  {item.basis.references.some(ref => ref.identityUnverified) ? '旧来源待核对' : '身份来源已核对'}
                </Tag>
              )
            },
            {
              title: '接收意见',
              render: (_, item) =>
                item.closedObservation?.reason || item.receipt?.decision || item.pendingObservation?.reason || '待接收'
            },
            {
              title: '接收人 / 时间',
              render: (_, item) =>
                item.receipt ? `${userLabel(item.receipt.by)} / ${formatDisplayValue(item.receipt.at)}` : '—'
            }
          ]}
        />
        {row && (
          <>
            <Space wrap>
              <Typography.Text strong>{row.object}</Typography.Text>
              {onSource && <Button onClick={() => onSource('PLAN', row.object)}>查看原计划及批准依据</Button>}
            </Space>
            {row.basis.lifecycle.reason && <Alert showIcon type="warning" title={row.basis.lifecycle.reason} />}
            <Table
              size="small"
              pagination={false}
              rowKey="path"
              dataSource={row.basis.references}
              scroll={{x: 'max-content'}}
              columns={[
                {title: '原始引用位置', dataIndex: 'path', render: value => referencePathLabel(value)},
                {title: '来源结论', dataIndex: 'kind'},
                {
                  title: '原版 → 新版',
                  render: (_, ref) =>
                    ref.previous
                      ? `v${ref.previous.version} → v${assessment.publication.version}`
                      : '原身份及版本待核对'
                },
                {
                  title: '差异 / 待办',
                  render: (_, ref) =>
                    ref.identityUnverified ? (
                      ref.reason
                    ) : (
                      <Space orientation="vertical" size={tokens.layout.gapTight}>
                        {ref.differences.map(diff => (
                          <div key={diff.path}>
                            {diff.path}：{diff.before.present ? JSON.stringify(diff.before.value) : '未登记'} →{' '}
                            {diff.after.present ? JSON.stringify(diff.after.value) : '未登记'}
                          </div>
                        ))}
                      </Space>
                    )
                }
              ]}
            />
            {!readOnly && !row.closedObservation && (
              <Space orientation="vertical" size={tokens.token.paddingSM} style={{width: '100%'}}>
                <label>
                  处置意见
                  <Select
                    aria-label="物料影响处置意见"
                    style={{width: '100%'}}
                    value={decision}
                    onChange={onDecision}
                    options={['维持原版本', '请求受控变更', '待核对'].map(value => ({value, label: value}))}
                  />
                </label>
                <label>
                  接收依据
                  <Input.TextArea
                    aria-label="物料影响接收依据"
                    rows={3}
                    value={reason}
                    onChange={event => onReason?.(event.target.value)}
                  />
                </label>
                {onReceive && (
                  <Button type="primary" onClick={() => onReceive(row.object)}>
                    登记本项接收
                  </Button>
                )}
              </Space>
            )}
            {row.receipt && (
              <Alert
                showIcon
                type="info"
                title={row.receipt.decision}
                description={row.receipt.reason + (row.receipt.followUp ? '；' + row.receipt.followUp : '')}
              />
            )}
            {!!row.history.length && (
              <Table
                size="small"
                rowKey={(_, index) => index}
                pagination={false}
                dataSource={row.history}
                columns={[
                  {
                    title: '原接收人',
                    render: (_, entry) => (entry.receipt?.by ? userLabel(entry.receipt.by) : '尚未接收')
                  },
                  {title: '原意见', render: (_, entry) => entry.receipt?.decision || '原观察'},
                  {
                    title: '原依据',
                    render: (_, entry) => entry.receipt?.reason || entry.reason || '原版本影响依据保留'
                  },
                  {
                    title: '时间',
                    render: (_, entry) => formatDisplayValue(entry.receipt?.at || entry.observedOn) || '—'
                  }
                ]}
              />
            )}
          </>
        )}
      </Space>
    </section>
  );
}
