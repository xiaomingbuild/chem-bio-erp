import React, {useState} from 'react';
import dayjs from 'dayjs';
import {Alert, Button, DatePicker, Descriptions, Form, Input, Select, Space, Table, Typography} from 'antd';
import {tokens} from '../../design-system/theme.jsx';
import {recordAllowed, resolveUser, canAccess} from './ui/access.mjs';
import {effectiveMaterialChoices} from './domain/material-coding.mjs';
import {
  complianceActivities,
  captureLicenseEvidence,
  previewComplianceEvidence,
  revokeLicense,
  hasComplianceContract,
  previewDocumentCompliance
} from './domain/compliance-configuration.mjs';
import {materialIdentityLabel} from './ui/display-format.mjs'; // WP-FIX CLOSE-ui-p2-4 (UI-09): material identity by name and code

// Controlled draft data lives with the document editor; switching documents cannot reuse a local preview.
export default function ComplianceConfigurationPanel(props) {
  return props.document ? <ComplianceEditor key={props.document.id} {...props} /> : null;
}
function ComplianceDocumentPanel({
  state,
  document: d,
  user,
  licenseEvidence = d.licenseEvidence || [],
  policySources = [],
  onChange,
  onPreview,
  preview,
  context,
  onSource,
  onAttachment,
  onUpload,
  transact,
  readOnly = false
}) {
  const [error, setError] = useState(''),
    [revokeForm] = Form.useForm(),
    [requestId, setRequestId] = useState(null);
  const actor = resolveUser(state, user);
  if (!recordAllowed(state, actor, d)) return null;
  const mayRevoke =
    d.code === 'CMP' &&
    d.status === '已完成' &&
    canAccess(actor, [
      ['roles', () => ['审核员']],
      ['operations', () => 'approve'],
      ['modules', () => 'CMP'],
      ['differentFrom', () => d.maker]
    ]);
  const types = [
      ...new Set(
        policySources.filter(x => x.context?.org === d.org).flatMap(x => x.source?.content?.requiredTypes || [])
      )
    ],
    materials = effectiveMaterialChoices(state, {org: d.org, date: d.date}).filter(x =>
      recordAllowed(state, actor, state.docs[x.source])
    );
  const change = (index, key, value) =>
    onChange?.(licenseEvidence.map((r, i) => (i === index ? {...r, [key]: value} : r)));
  const attachments = (d.attachments || [])
    .filter(a => !a.org || a.org === d.org)
    .map(a => ({value: a.id, label: (a.name || a.id) + ' · V' + a.version}));
  const shown = readOnly ? d.complianceSnapshot : preview;
  return (
    <section className="surface section-stack">
      <Typography.Title level={5}>{d.code === 'CMP' ? '企业实际证照' : '合规来源与证照'}</Typography.Title>
      <Alert
        showIcon
        type="info"
        title="监管分类、证照要求与实际持证分别核验"
        description="证照资料与购前、购后检查明细分别保存。已批准来源保留原版本；执行时仍检查到期、停用与撤销。"
      />
      {d.code === 'CMP' && (
        <>
          <Table
            rowKey="id"
            pagination={false}
            scroll={{x: 'max-content'}}
            dataSource={licenseEvidence}
            columns={[
              {
                title: '证照类别与编号',
                width: tokens.columns.party,
                render: (_, r, i) =>
                  readOnly ? (
                    <Space orientation="vertical">
                      <span>{r.type}</span>
                      <span>{r.number}</span>
                    </Space>
                  ) : (
                    <Space orientation="vertical" style={{width: '100%'}}>
                      <Select
                        aria-label={`第${i + 1}行证照类别`}
                        placeholder="选择批准要求中的类别"
                        style={{width: '100%'}}
                        value={r.type}
                        options={types.map(value => ({value, label: value}))}
                        onChange={v => change(i, 'type', v)}
                      />
                      <Input
                        aria-label={`第${i + 1}行证照编号`}
                        placeholder="原始证照编号"
                        value={r.number}
                        onChange={e => change(i, 'number', e.target.value)}
                      />
                      <Typography.Text type="secondary">持证组织：{d.org}</Typography.Text>
                    </Space>
                  )
              },
              {
                title: '适用范围',
                width: tokens.columns.narrative,
                render: (_, r, i) =>
                  readOnly ? (
                    <Space orientation="vertical">
                      <span>{r.products?.map(id => materials.find(x => x.id === id)?.name || id).join('、')}</span>
                      <span>
                        {r.uses?.join('、')} / {r.markets?.join('、')} / {r.activities?.join('、')}
                      </span>
                    </Space>
                  ) : (
                    <Space orientation="vertical" style={{width: '100%'}}>
                      <Select
                        mode="multiple"
                        aria-label={`第${i + 1}行适用物料`}
                        placeholder="明确适用物料"
                        style={{width: '100%'}}
                        value={r.products}
                        options={materials.map(x => ({value: x.id, label: x.code + ' · ' + x.name}))}
                        onChange={v => change(i, 'products', v)}
                      />
                      {[
                        ['uses', '用途'],
                        ['markets', '市场']
                      ].map(([key, label]) => (
                        <Select
                          key={key}
                          mode="tags"
                          aria-label={`第${i + 1}行${label}`}
                          placeholder={'证照明确覆盖的' + label}
                          style={{width: '100%'}}
                          value={r[key]}
                          onChange={v => change(i, key, v)}
                        />
                      ))}
                      <Select
                        mode="multiple"
                        aria-label={`第${i + 1}行活动`}
                        placeholder="明确活动"
                        style={{width: '100%'}}
                        value={r.activities}
                        options={complianceActivities.map(value => ({value, label: value}))}
                        onChange={v => change(i, 'activities', v)}
                      />
                    </Space>
                  )
              },
              {
                title: '有效期与依据',
                width: tokens.columns.narrative,
                render: (_, r, i) =>
                  readOnly ? (
                    <Space orientation="vertical">
                      <span>
                        {r.validFrom} 至 {r.validTo}
                      </span>
                      <span>{r.basis}</span>
                      {r.attachments?.map(a => (
                        <Button key={a.id} type="link" onClick={() => onAttachment?.(a.id)}>
                          {a.id} · V{a.version}
                        </Button>
                      ))}
                    </Space>
                  ) : (
                    <Space orientation="vertical" style={{width: '100%'}}>
                      <DatePicker.RangePicker
                        aria-label={`第${i + 1}行有效期`}
                        value={[r.validFrom ? dayjs(r.validFrom) : null, r.validTo ? dayjs(r.validTo) : null]}
                        onChange={v => {
                          const next = {
                            ...r,
                            validFrom: v?.[0]?.format('YYYY-MM-DD') || '',
                            validTo: v?.[1]?.format('YYYY-MM-DD') || ''
                          };
                          onChange?.(licenseEvidence.map((row, n) => (n === i ? next : row)));
                        }}
                      />
                      <Input.TextArea
                        rows={2}
                        aria-label={`第${i + 1}行依据`}
                        placeholder="证照覆盖范围及有效期依据"
                        value={r.basis}
                        onChange={e => change(i, 'basis', e.target.value)}
                      />
                      <Select
                        mode="multiple"
                        aria-label={`第${i + 1}行所属附件`}
                        placeholder="选择本单已上传附件"
                        style={{width: '100%'}}
                        value={r.attachments?.map(a => a.id)}
                        options={attachments}
                        onChange={ids =>
                          change(
                            i,
                            'attachments',
                            ids.map(id => ({id, version: d.attachments.find(a => a.id === id).version}))
                          )
                        }
                      />
                    </Space>
                  )
              },
              ...(!readOnly
                ? [
                    {
                      title: '操作',
                      width: tokens.columns.removeAction,
                      render: (_, r) => (
                        <Button danger onClick={() => onChange?.(licenseEvidence.filter(x => x.id !== r.id))}>
                          移除
                        </Button>
                      )
                    }
                  ]
                : [])
            ]}
          />
          {!readOnly && (
            <Space wrap className="section-actions">
              <Button
                onClick={() =>
                  onChange?.([
                    ...licenseEvidence,
                    {
                      id: 'LICENSE-' + crypto.randomUUID(),
                      holderOrg: d.org,
                      products: [],
                      uses: [],
                      markets: [],
                      activities: [],
                      attachments: []
                    }
                  ])
                }
              >
                新增证照
              </Button>
              {onUpload && <Button onClick={onUpload}>上传本单证照附件</Button>}
              <Button
                onClick={() => {
                  try {
                    captureLicenseEvidence(state, {...d, licenseEvidence}, policySources);
                    setError('');
                    onPreview?.({kind: 'license-structure', message: '证照资料完整，尚需提交、独立批准和发布'});
                  } catch (e) {
                    setError(e.message);
                  }
                }}
              >
                核对证照资料
              </Button>
            </Space>
          )}
        </>
      )}
      {context && (
        <>
          <Descriptions
            column={{xs: 1, sm: 2}}
            items={[
              {key: 'activity', label: '业务活动', children: context.activity},
              {key: 'use', label: '用途与市场', children: context.use + ' / ' + context.market},
              {
                key: 'rule',
                label: '采用规则',
                children: shown?.policy ? shown.policy.id + ' · V' + shown.policy.version : '尚未确认'
              },
              {
                key: 'types',
                label: '证照要求',
                children: shown?.requiredTypes?.length
                  ? shown.requiredTypes.join('、')
                  : shown?.policy
                    ? '批准规则明确免证'
                    : '尚未确认'
              }
            ]}
          />
          {shown?.licenses?.map(x => (
            <Space key={x.row.type} wrap>
              <Typography.Text>
                {x.row.type} · {x.row.number} · {x.row.validFrom} 至 {x.row.validTo}
              </Typography.Text>
              <Button type="link" onClick={() => onSource?.(x.document)}>
                {x.document} · 证照内容 V{x.contentVersion}
              </Button>
            </Space>
          ))}
          {!readOnly && (
            <Space className="section-actions">
              <Button
                onClick={() => {
                  try {
                    const value = previewComplianceEvidence(state, context);
                    onPreview?.(value);
                    setError('');
                  } catch (e) {
                    setError(e.message);
                  }
                }}
              >
                确认合规来源预览
              </Button>
            </Space>
          )}
        </>
      )}
      {!!d.licenseRevocations?.length && (
        <Table
          size="small"
          rowKey="requestId"
          pagination={false}
          dataSource={d.licenseRevocations}
          columns={[
            {title: '证照行', dataIndex: 'line'},
            {title: '撤销日期', dataIndex: 'date'},
            {title: '撤销原因', dataIndex: 'reason'},
            {title: '独立审核人', dataIndex: 'actor'}
          ]}
        />
      )}
      {mayRevoke && transact && (
        <Form
          form={revokeForm}
          layout="vertical"
          onValuesChange={() => setRequestId(null)}
          initialValues={{date: dayjs(state.accessDate || d.date)}}
          onFinish={async v => {
            const id = requestId || 'REVOKE-' + crypto.randomUUID();
            setRequestId(id);
            try {
              const succeeded = await transact(
                s =>
                  revokeLicense(
                    s,
                    {
                      document: d.id,
                      line: v.line,
                      expectedVersion: d.version,
                      requestId: id,
                      date: v.date.format('YYYY-MM-DD'),
                      reason: v.reason,
                      basis: v.basis,
                      attachments: (v.attachments || []).map(a => ({
                        id: a,
                        version: d.attachments.find(x => x.id === a).version
                      }))
                    },
                    user
                  ),
                'revokeLicense'
              );
              if (succeeded === false) {
                setError('撤销未成功，原输入及请求标识已保留');
                return;
              }
              setRequestId(null);
              revokeForm.resetFields();
              setError('');
            } catch (e) {
              setError(e.message);
            }
          }}
        >
          <Typography.Title level={5}>具名撤销实际证照</Typography.Title>
          <Form.Item label="证照" name="line" rules={[{required: true}]}>
            <Select
              options={(d.licenseContentSnapshot?.evidence || []).map(r => ({
                value: r.id,
                label: r.type + ' · ' + r.number
              }))}
            />
          </Form.Item>
          <Form.Item label="撤销日期" name="date" className="compact-date-field" rules={[{required: true}]}>
            <DatePicker />
          </Form.Item>
          <Form.Item label="撤销原因" name="reason" rules={[{required: true}]}>
            <Input.TextArea rows={2} />
          </Form.Item>
          <Form.Item label="撤销依据" name="basis" rules={[{required: true}]}>
            <Input.TextArea rows={2} />
          </Form.Item>
          <Form.Item label="所属证据附件" name="attachments" rules={[{required: true}]}>
            <Select mode="multiple" options={attachments} />
          </Form.Item>
          <Space className="section-actions">
            <Button danger htmlType="submit">
              确认撤销所选证照
            </Button>
          </Space>
        </Form>
      )}
      {error && <Alert showIcon type="error" title={error} description="原输入已保留，请核对后重试。" />}
    </section>
  );
}

function ComplianceEditor({
  state,
  document: d,
  user,
  form,
  fieldValues,
  lines = d.lines,
  attachments = d.attachments || [],
  draft = {},
  onChange,
  onLines,
  onSource,
  transact,
  readOnly = false
}) {
  const values = readOnly ? {} : {...form?.getFieldsValue(true), ...fieldValues},
    actor = resolveUser(state, user),
    [error, setError] = useState('');
  if (!hasComplianceContract(state, d) || !recordAllowed(state, actor, d)) return null;
  const fields = readOnly ? d.fields : {...d.fields, ...values};
  delete fields['业务日期'];
  const current = readOnly
    ? d
    : {
        ...d,
        fields,
        date: values['业务日期'] || d.date,
        lines,
        attachments,
        licenseEvidence: draft.licenseEvidence || d.licenseEvidence || []
      };
  const shown = readOnly
    ? d.code === 'MD'
      ? d.regulatoryClassificationSources
      : d.complianceReferences
    : d.code === 'MD'
      ? draft.regulatoryClassificationPreview
      : draft.compliancePreview;
  let live,
    block = '';
  try {
    live = previewDocumentCompliance(state, current);
  } catch (e) {
    block = e.message;
  }
  const changed = shown && live && JSON.stringify(shown) !== JSON.stringify(live);
  const refs =
    d.code === 'MD'
      ? shown?.sources || []
      : (shown?.rows || []).map(row => ({
          activity: row.context.activity,
          context: row.context,
          source: row.policy || row.evidence.policy
        }));
  const candidates = Object.values(state.docs).filter(
    x =>
      x.code === 'CMP' &&
      x.org === d.org &&
      x.status === '已完成' &&
      x.licenseContentSnapshot &&
      recordAllowed(state, actor, x)
  );
  const policySources = (live?.rows || shown?.rows || []).map(row => ({
    context: row.context,
    source: row.policy || row.evidence?.policy
  }));
  const confirm = () => {
    try {
      const next = previewDocumentCompliance(state, current);
      onChange?.({...draft, [d.code === 'MD' ? 'regulatoryClassificationPreview' : 'compliancePreview']: next});
      setError('');
    } catch (e) {
      setError(e.message);
    }
  };
  return (
    <>
      <section className="surface section-stack">
        <Typography.Title level={5}>{d.code === 'MD' ? '物料监管分类来源' : '业务合规来源确认'}</Typography.Title>
        <Alert
          showIcon
          type={changed ? 'warning' : 'info'}
          title={changed ? '当前来源与保存预览不同，请重新确认' : '按真实物料、用途、市场与活动核验'}
          description={
            d.code === 'MD'
              ? '先发布通用分类活动要求，再建立物料身份；生效日期与分类来源一起送审冻结。'
              : '参数规定所需证照，实际证照另行批准。已批准业务保留原版本；到期、停用和撤销仍即时阻断。'
          }
        />
        {!readOnly && ['PR', 'PO', 'SO', 'SHIP', 'EXPORT'].includes(d.code) && (
          <Table
            rowKey="id"
            size="small"
            pagination={false}
            scroll={{x: 'max-content'}}
            dataSource={d.code === 'EXPORT' ? state.docs[fields['订单']]?.lines || [] : lines}
            columns={[
              {title: '实际物料行', render: (_, row, index) => `${row.item} · 第 ${index + 1} 行`},
              {
                title: '实际证照来源（可多选不同类别）',
                render: (_, row) => (
                  <Select
                    aria-label={'合规来源 ' + row.id}
                    mode="multiple"
                    className="full-control"
                    disabled={['SHIP', 'EXPORT'].includes(d.code)}
                    placeholder={
                      ['SHIP', 'EXPORT'].includes(d.code)
                        ? '承接订单来源；出口可在订单选择对应证照'
                        : '明确选择实际证照'
                    }
                    value={row.complianceDocuments || (row.complianceSource ? [row.complianceSource] : [])}
                    options={candidates.map(x => ({
                      value: x.id,
                      label: x.id + ' · ' + x.fields['物料'] + ' · 证照 V' + x.licenseContentSnapshot.contentVersion
                    }))}
                    onChange={ids =>
                      onLines?.(lines.map(x => (x.id === row.id ? {...x, complianceDocuments: ids} : x)))
                    }
                  />
                )
              }
            ]}
          />
        )}
        {refs.length > 0 ? (
          <Descriptions
            bordered
            column={1}
            items={refs.map((entry, i) => ({
              key: i,
              label:
                entry.activity +
                ' · ' +
                (entry.context.use || '未指定用途') +
                ' / ' +
                (entry.context.market || '未指定市场'),
              children: (
                <Space wrap>
                  <Typography.Text>
                    {entry.source.content.classificationCode} · {entry.source.content.classificationName}；
                    {entry.source.content.requiredTypes.length
                      ? '须提供 ' + entry.source.content.requiredTypes.join('、')
                      : '明确免证'}
                  </Typography.Text>
                  <Button type="link" onClick={() => onSource?.(entry.source.id)}>
                    {entry.source.id} · V{entry.source.version}
                  </Button>
                </Space>
              )
            }))}
          />
        ) : (
          <Typography.Text type="secondary">尚未保存来源预览</Typography.Text>
        )}
        {(shown?.rows || []).flatMap(row =>
          (row.evidence?.licenses || []).map(x => (
            <Descriptions
              key={row.line + x.document + x.row.id}
              column={{xs: 1, sm: 2}}
              items={[
                {
                  key: 'material',
                  label: '物料身份',
                  children: row.item + ' · ' + materialIdentityLabel(state, row.context.productIdentity)
                },
                {key: 'license', label: '实际证照', children: x.row.type + ' · ' + x.row.number},
                {key: 'valid', label: '有效日期', children: x.row.validFrom + ' 至 ' + x.row.validTo},
                {
                  key: 'source',
                  label: '批准来源',
                  children: (
                    <Button type="link" onClick={() => onSource?.(x.document)}>
                      {x.document} · 正文 V{x.contentVersion}
                    </Button>
                  )
                }
              ]}
            />
          ))
        )}
        {!readOnly && (
          <div className="section-actions">
            <Button onClick={confirm}>确认合规来源预览</Button>
            <Typography.Text type="secondary">确认后保存草稿；失败保留全部输入。</Typography.Text>
          </div>
        )}
        {(error || (!readOnly && block)) && (
          <Alert showIcon type="warning" title={error || block} description="草稿可以暂存；提交前须补齐真实来源。" />
        )}
      </section>
      {d.code === 'CMP' && (
        <ComplianceDocumentPanel
          state={state}
          document={current}
          user={user}
          licenseEvidence={current.licenseEvidence}
          policySources={policySources}
          onChange={rows => onChange?.({...draft, licenseEvidence: rows})}
          readOnly={readOnly}
          transact={transact}
          onSource={onSource}
          onAttachment={id => {
            const a = attachments.find(a => a.id === id);
            if (a) {
              const link = document.createElement('a');
              link.href = a.data;
              link.download = a.name;
              link.click();
            }
          }}
        />
      )}
    </>
  );
}
