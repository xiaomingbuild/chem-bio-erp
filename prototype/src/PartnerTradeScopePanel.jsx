import React from 'react';
import {Alert, Button, DatePicker, Descriptions, Input, Select, Space, Table, Typography} from 'antd';
import {tokens} from '../../design-system/theme.jsx';
import dayjs from 'dayjs';
import {lineLabel} from './ui/business-labels.mjs'; // WP-FIX CLOSE-ui-p2-4 (UI-09): line numbers instead of line ids
// The matched partner scope row by its number in the partner's published scope.
const scopeRowLabel = (preview, id) => {
  const index = (preview?.source?.rows || []).findIndex(row => row.id === id);
  return index < 0 ? (id ? '范围第 ' + String(id).replace(/^R/, '') + ' 行' : '—') : `范围第 ${index + 1} 行`;
};

export default function PartnerTradeScopePanel({
  document,
  scope,
  preview,
  qualification,
  materials = [],
  attachments = [],
  readOnly = false,
  onScope,
  onPreview,
  onOpen
}) {
  if (!document?.partnerTradeContractVersion) return null;
  if (document.code === 'SHIP')
    return (
      <section className="surface">
        <Typography.Title level={5}>发货用途资格</Typography.Title>
        <Alert
          showIcon
          type={qualification ? 'success' : 'warning'}
          title={qualification ? '订单、客商范围与批次用途一致' : '尚未形成发货用途资格'}
          description="创建任务和执行出库前均复核；COA 不替代用途与限定客户校验。"
        />
        {qualification && (
          <Descriptions
            size="small"
            column={{xs: 1, sm: 2, xl: 3}}
            items={[
              {
                key: 'order',
                label: '销售订单',
                children: (
                  <Button type="link" onClick={() => onOpen?.('SO', qualification.order)}>
                    {qualification.order}
                  </Button>
                )
              },
              {key: 'use', label: '订单用途', children: qualification.use},
              {key: 'customer', label: '客户', children: qualification.customer},
              {
                key: 'rows',
                label: '批次资格',
                children: qualification.rows.map(row => `${row.batch} · ${row.purpose}`).join('；')
              }
            ]}
          />
        )}
      </section>
    );
  const rows = scope?.rows || [],
    update = (id, patch) => onScope?.({...scope, rows: rows.map(row => (row.id === id ? {...row, ...patch} : row))}),
    editable = document.code === 'BP' && !readOnly;
  return (
    <section className="surface">
      <div className="section-title">
        <Typography.Title level={5}>客商产品用途范围</Typography.Title>
        {editable && (
          <Button
            type="dashed"
            onClick={() =>
              onScope({
                ...scope,
                contractVersion: 1,
                version: scope?.version || 1,
                rows: [
                  ...rows,
                  {
                    id: 'R' + Date.now(),
                    material: null,
                    use: '',
                    market: '',
                    effective: document.date,
                    until: document.fields['证照有效期'] || document.date,
                    evidence: '',
                    attachment: null
                  }
                ]
              })
            }
          >
            添加范围
          </Button>
        )}
      </div>
      <Alert
        className="inline-error"
        showIcon
        type="info"
        title="按具体物料身份和用途核对"
        description="范围随客商批准版本冻结；供应商或客户准入、企业许可仍分别校验，说明文字不会自动扩大范围。"
      />
      {document.code === 'BP' ? (
        <Table
          size="small"
          pagination={false}
          rowKey="id"
          scroll={{x: 'max-content'}}
          dataSource={rows}
          columns={[
            {
              title: '物料版本',
              width: tokens.columns.party,
              render: (_, row) =>
                editable ? (
                  <Select
                    aria-label={`范围 ${row.id} 物料`}
                    style={{width: '100%'}}
                    value={row.material?.source}
                    options={materials.map(m => ({value: m.source, label: `${m.name} · V${m.version}`}))}
                    onChange={source => {
                      const m = materials.find(item => item.source === source);
                      update(row.id, {
                        material: {id: m.id, source: m.source, version: m.version},
                        use: m.fields['用途'],
                        market: m.fields['目标市场'] || ''
                      });
                    }}
                  />
                ) : (
                  <Button type="link" onClick={() => onOpen?.('MD', row.material?.source)}>
                    {materials.find(m => m.source === row.material?.source)?.name || row.material?.source || '—'} · V
                    {row.material?.version || '—'}
                  </Button>
                )
            },
            {
              title: '用途',
              width: tokens.columns.businessType,
              render: (_, row) =>
                editable ? <Input value={row.use} onChange={e => update(row.id, {use: e.target.value})} /> : row.use
            },
            {
              title: '市场',
              width: tokens.columns.businessType,
              render: (_, row) =>
                editable ? (
                  <Input value={row.market || ''} onChange={e => update(row.id, {market: e.target.value})} />
                ) : (
                  row.market || '不限'
                )
            },
            {
              title: '有效期',
              width: tokens.columns.narrative,
              render: (_, row) =>
                editable ? (
                  <Space>
                    <DatePicker
                      value={row.effective ? dayjs(row.effective) : null}
                      onChange={(_, value) => update(row.id, {effective: value})}
                    />
                    <DatePicker
                      value={row.until ? dayjs(row.until) : null}
                      onChange={(_, value) => update(row.id, {until: value})}
                    />
                  </Space>
                ) : (
                  `${row.effective} 至 ${row.until}`
                )
            },
            {
              title: '核对依据',
              width: tokens.columns.narrative,
              render: (_, row) =>
                editable ? (
                  <Input.TextArea
                    rows={2}
                    value={row.evidence}
                    onChange={e => update(row.id, {evidence: e.target.value})}
                  />
                ) : (
                  row.evidence
                )
            },
            {
              title: '依据附件',
              width: tokens.columns.party,
              render: (_, row) => {
                const file = attachments.find(
                  item => item.id === row.attachment?.id && item.version === row.attachment?.version
                );
                return editable ? (
                  <Select
                    aria-label={`范围 ${row.id} 依据附件`}
                    className="full-control"
                    placeholder="必选：上方已上传附件"
                    value={row.attachment?.id}
                    options={attachments.map(item => ({value: item.id, label: `${item.name} · V${item.version}`}))}
                    onChange={id => {
                      const selected = attachments.find(item => item.id === id);
                      update(row.id, {attachment: selected ? {id: selected.id, version: selected.version} : null});
                    }}
                  />
                ) : file ? (
                  <a href={file.data} download={file.name}>
                    {file.name} · V{file.version}
                  </a>
                ) : (
                  row.attachment?.id || '—'
                );
              }
            },
            ...(editable
              ? [
                  {
                    title: '操作',
                    width: tokens.columns.removeAction,
                    fixed: 'right',
                    render: (_, row) => (
                      <Button
                        type="link"
                        danger
                        onClick={() => onScope({...scope, rows: rows.filter(item => item.id !== row.id)})}
                      >
                        删除
                      </Button>
                    )
                  }
                ]
              : [])
          ]}
        />
      ) : (
        <>
          <Space wrap className="section-actions">
            {!readOnly && <Button onClick={onPreview}>核对当前交易范围</Button>}
            {preview?.source && (
              <Button type="link" onClick={() => onOpen?.('BP', preview.source.source)}>
                {preview.source.source} · 范围 V{preview.source.version}
              </Button>
            )}
          </Space>
          {preview ? (
            <Table
              size="small"
              pagination={false}
              rowKey="line"
              dataSource={preview.rows}
              columns={[
                {title: '交易行', dataIndex: 'line', render: value => lineLabel(document.lines, value, {item: false})},
                {title: '物料', dataIndex: 'item'},
                {title: '用途', dataIndex: 'use'},
                {title: '市场', dataIndex: 'market'},
                {title: '范围行', dataIndex: 'scopeRow', render: value => scopeRowLabel(preview, value)}
              ]}
            />
          ) : (
            <Alert showIcon type="warning" title="尚未保存客商范围预览" />
          )}
        </>
      )}
    </section>
  );
}
