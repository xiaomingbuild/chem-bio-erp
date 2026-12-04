import React from 'react';
import {Alert, Button, Descriptions, Input, Select, Space, Table, Tag, Typography} from 'antd';
import tokens from '../../design-system/tokens.json';

// Controlled view only. The owning QC page must dispatch and persist the real
// commands, upload owned files and retain failed drafts; this panel never approves.
// The named confirmer is shown by the label of the page's confirmer options, not by account id (WP-FIX UI-02); the page
// supplies the name of a confirmer outside those options and the date-time format (WP-FIX UI-09 / UI-16).
export default function InspectionPlanPanel({
  preview,
  plan,
  basis = '',
  confirmer,
  confirmers = [],
  formatTime = value => value,
  nameOf = value => value,
  attachments = [],
  error = '',
  readOnly = false,
  onBasisChange,
  onConfirmerChange,
  onAttach,
  onPreview,
  onRequest,
  onConfirm,
  onReject,
  onReopen,
  onSource
}) {
  const active = ['待确认', '已确认'].includes(plan?.stage),
    source = active ? plan?.request?.preview : preview;
  return (
    <section className="surface">
      <Space orientation="vertical" size={tokens.token.padding} style={{width: '100%'}}>
        <Space wrap align="center">
          <Typography.Title level={5} style={{margin: 0}}>
            取样方案
          </Typography.Title>
          <Tag>{plan?.stage || '待准备'}</Tag>
          {plan?.round && <span>第 {plan.round} 轮</span>}
        </Space>
        <Alert
          showIcon
          type={error ? 'warning' : 'info'}
          title={error || '先确认本次取样方案，再提交检验结果'}
          description="方案确认记录检验对象、受控标准与取样依据。实际取样、样品交接、LIMS 结果及质量放行分别办理。"
        />
        {source && (
          <>
            <Descriptions
              size="small"
              column={{xs: 1, sm: 2, xl: 3}}
              items={[
                {key: 'object', label: '检验对象', children: source.identity.batch.id},
                {key: 'item', label: '物料', children: source.identity.batch.item},
                {key: 'date', label: '业务日期', children: source.identity.date},
                {
                  key: 'standard',
                  label: '标准 / 方法',
                  children: `${source.identity.standard} / ${source.identity.method}`
                },
                {
                  key: 'source',
                  label: '受控来源',
                  children: (
                    <Button type="link" disabled={!onSource} onClick={() => onSource?.(source.source.id)}>
                      {source.source.id} · v{source.source.version}
                    </Button>
                  )
                }
              ]}
            />
            <Table
              rowKey="item"
              size="small"
              pagination={false}
              scroll={{x: 'max-content'}}
              dataSource={source.projects}
              columns={[
                {title: '检验项目', dataIndex: 'item'},
                {title: '方法', dataIndex: 'method'},
                {title: '单位', dataIndex: 'unit'},
                {title: '批准范围', render: (_, row) => `${row.low} ～ ${row.high}`}
              ]}
            />
          </>
        )}
        {plan?.request ? (
          <Descriptions
            size="small"
            column={{xs: 1, sm: 2}}
            items={[
              {key: 'basis', label: '本次依据', children: plan.request.basis},
              {
                key: 'confirmer',
                label: '具名确认人',
                children:
                  confirmers.find(option => option.value === plan.request.confirmer)?.label ||
                  nameOf(plan.request.confirmer)
              },
              {
                key: 'files',
                label: '依据文件',
                children: plan.request.attachments.map(file => (
                  <div key={file.id}>
                    {file.name} · v{file.version}
                  </div>
                ))
              },
              {key: 'at', label: '提交时间', children: formatTime(plan.request.at)},
              ...(plan.confirmation
                ? [
                    {key: 'confirmed', label: '确认时间', children: formatTime(plan.confirmation.at)},
                    {key: 'reason', label: '确认依据', children: plan.confirmation.reason}
                  ]
                : [])
            ]}
          />
        ) : null}
        {!active && (
          <Space orientation="vertical" size={tokens.token.paddingSM} style={{width: '100%'}}>
            <label>
              本次取样依据
              <Input.TextArea
                aria-label="本次取样依据"
                rows={3}
                value={basis}
                disabled={readOnly}
                onChange={event => onBasisChange?.(event.target.value)}
                placeholder="填写本次取样要求及所依据文件，不预填实际结果"
              />
            </label>
            <label>
              具名方案确认人
              <Select
                aria-label="具名方案确认人"
                style={{width: '100%'}}
                value={confirmer}
                options={confirmers}
                disabled={readOnly}
                onChange={onConfirmerChange}
                placeholder="选择独立授权确认人"
              />
            </label>
            <Space wrap>
              {attachments.map(file => (
                <Tag key={file.id}>
                  {file.name} · v{file.version}
                </Tag>
              ))}
              {!readOnly && onAttach && <Button onClick={onAttach}>上传依据文件</Button>}
            </Space>
          </Space>
        )}
        {/* Preparing is the maker's; confirming or returning belongs to the named confirmer, who sees the plan read-only. */}
        {(!readOnly || onConfirm || onReject) && (
          <Space wrap>
            {!readOnly && onPreview && <Button onClick={onPreview}>刷新标准预览</Button>}
            {!readOnly && onRequest && (
              <Button type="primary" onClick={onRequest}>
                提交方案确认
              </Button>
            )}
            {onConfirm && (
              <Button type="primary" onClick={onConfirm}>
                确认取样方案
              </Button>
            )}
            {onReject && <Button onClick={onReject}>退回方案</Button>}
            {!readOnly && onReopen && <Button onClick={onReopen}>重开方案</Button>}
          </Space>
        )}
      </Space>
    </section>
  );
}
