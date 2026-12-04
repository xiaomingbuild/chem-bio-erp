import React from 'react';
import {Alert, Select, Space, Typography, Table} from 'antd';
import {tokens} from '../../design-system/theme.jsx';
import {
  applicableVoucherConfigurations,
  auxiliaryRequirements,
  auxiliaryCandidates,
  auxiliaryField,
  voucherAccount,
  accountReference
} from './domain/voucher-auxiliary.mjs';
export function VoucherAuxiliaryInput({state, document, line, field, index, onChange}) {
  const on = document.date,
    org = document.org;
  let account, required, error;
  try {
    account = voucherAccount(state, line, on, org);
    required = auxiliaryRequirements(account.content.auxiliary);
  } catch (e) {
    error = e.message;
    required = [];
  }
  if (field === 'account')
    return (
      <Select
        aria-label={`科目 第${index + 1}行`}
        className="full-control"
        showSearch
        optionFilterProp="label"
        value={line.account || undefined}
        options={applicableVoucherConfigurations(state, 'account', on, org).map(r => ({
          value: r.name,
          label: `${r.name} · V${r.version} · ${r.content.auxiliary || '可选'}`
        }))}
        onChange={value => onChange({...line, account: value, auxiliaryReference: undefined})}
      />
    );
  const dimension = required.find(d => auxiliaryField(d) === field);
  if (error && line.account) return <Typography.Text type="danger">{error}</Typography.Text>;
  if (!dimension) return null;
  const candidates = auxiliaryCandidates(state, dimension, on, org),
    reference = line.auxiliaryReference;
  return (
    <Space orientation="vertical" size={tokens.layout.gapTight} className="full-control">
      <Typography.Text type="secondary">
        {dimension}必填 · 科目 V{account.version}
      </Typography.Text>
      <Select
        aria-label={`${field === 'aux' ? '辅助核算' : field === 'department' ? '部门' : '项目'} 第${index + 1}行`}
        className="full-control"
        allowClear
        showSearch
        optionFilterProp="label"
        value={reference?.objects?.[field]?.id || undefined}
        placeholder={line[field] ? `原值：${line[field]}，请选择身份` : `选择${dimension}`}
        options={candidates.map(r => ({
          value: r.id,
          label: `${r.name} · ${r.role || r.kind} · ${r.source} · V${r.version}`
        }))}
        onChange={id => {
          const selected = candidates.find(r => r.id === id),
            objects = {...reference?.objects};
          if (selected) objects[field] = selected;
          else delete objects[field];
          const allowed = new Set(required.map(auxiliaryField));
          for (const k of Object.keys(objects)) if (!allowed.has(k)) delete objects[k];
          onChange({
            ...line,
            [field]: selected?.name || '',
            auxiliaryReference: {version: 1, account: accountReference(account), objects}
          });
        }}
      />
      {error && <Typography.Text type="danger">{error}</Typography.Text>}
    </Space>
  );
}
export default function VoucherAuxiliaryPanel({document}) {
  const rows = (document.lines || []).map((line, i) => ({
    key: line.id || i,
    line: i + 1,
    account: line.account,
    version: line.auxiliaryReference?.account?.version,
    objects:
      Object.values(line.auxiliaryReference?.objects || {})
        .map(r => `${r.name} · ${r.kind} · ${r.source} · V${r.version}`)
        .join('；') ||
      (line.auxiliaryReference
        ? auxiliaryRequirements(line.auxiliaryReference.account?.content?.auxiliary).length
          ? '必填辅助对象待补全'
          : '无必填辅助维度'
        : '待送审核对')
  }));
  return (
    <section className="surface">
      <Typography.Title level={5}>科目与辅助核算依据</Typography.Title>
      <Alert
        showIcon
        type="info"
        title={document.auxiliarySnapshot ? '辅助引用已随送审冻结' : '按科目配置选择真实辅助对象'}
        description="必填项按科目生效版本核对；可选科目不额外强制。待记账期间引用发生变化须重新送审，已记账凭证保留历史依据。"
      />
      <Table
        size="small"
        pagination={false}
        dataSource={rows}
        scroll={{x: 'max-content'}}
        columns={[
          {title: '行', dataIndex: 'line', width: tokens.columns.rowNumber},
          {title: '科目', dataIndex: 'account', width: tokens.columns.businessObject},
          {
            title: '科目版本',
            dataIndex: 'version',
            width: tokens.columns.version,
            render: v => (v ? `V${v}` : '待送审')
          },
          {title: '辅助对象身份及版本', dataIndex: 'objects', render: v => v}
        ]}
      />
    </section>
  );
}
