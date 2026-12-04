// WP-04 R3: moved verbatim from DomainPanels.jsx (declarations in their original order).
import React, {useState, useEffect, useContext, createContext} from 'react';
import {
  Typography,
  Space,
  Button,
  Table,
  Input,
  InputNumber,
  Select,
  DatePicker,
  Form,
  Modal,
  Alert,
  Empty
} from 'antd';
import dayjs from 'dayjs';
import {Status, tokens} from '../../../design-system/theme.jsx';

export const {Title, Text} = Typography;
export const ReferenceLabels = createContext({});
export function referenceLabels(state) {
  const labels = {};
  for (const b of state.batches) if (b.batchNo) labels[b.id] = b.batchNo;
  for (const r of state.importRows || []) {
    const label = '期初' + r.kind + ' · ' + r.key;
    labels[r.id] = label;
    if (r.importedId) labels[r.importedId] = label;
  }
  for (const r of state.openingReceipts || []) labels[r.id] = '期初未票 · ' + r.legacyKey;
  return labels;
}
export const money = n =>
  (Number(n || 0) / 100).toLocaleString('zh-CN', {minimumFractionDigits: 2, maximumFractionDigits: 2});
export const opts = (rows, key = 'id', label = key) =>
  rows.map(r => ({value: r[key], label: typeof label === 'function' ? label(r) : r[label]}));
export const common = {
  size: 'small',
  scroll: {x: 'max-content'},
  pagination: {defaultPageSize: 10, showSizeChanger: true},
  rowKey: 'id'
};
export const requestId = prefix => prefix + '-' + crypto.randomUUID();
export function exportData(name, rows) {
  const url = URL.createObjectURL(new Blob([JSON.stringify(rows, null, 2)], {type: 'application/json'}));
  const a = document.createElement('a');
  a.href = url;
  a.download = name + '.json';
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 500);
}
export function DateValue({value, onChange, ...props}) {
  return (
    <DatePicker
      {...props}
      value={value ? dayjs(value) : null}
      onChange={(_, v) => onChange?.(v)}
      format="YYYY-MM-DD"
      className="full-control"
    />
  );
}
export function Grid({rows, columns, actions, onSource, nested = false}) {
  const labels = useContext(ReferenceLabels),
    display = value => (typeof value === 'string' ? labels[value] || value : value);
  const [narrow, setNarrow] = useState(() => window.innerWidth <= tokens.layout.breakpointMobile);
  useEffect(() => {
    const query = window.matchMedia(`(max-width:${tokens.layout.breakpointMobile}px)`),
      update = () => setNarrow(query.matches);
    query.addEventListener('change', update);
    return () => query.removeEventListener('change', update);
  }, []);
  return (
    <Table
      {...common}
      pagination={nested ? false : common.pagination}
      dataSource={rows}
      columns={[
        ...columns.map(([key, title, type]) => ({
          key,
          dataIndex: key,
          title,
          align: ['money', 'moneyOptional', 'number'].includes(type) ? 'right' : undefined,
          render:
            type === 'money'
              ? money
              : type === 'moneyOptional'
                ? v => (v === undefined || v === null ? '—' : money(v))
                : type === 'status'
                  ? v => <Status value={v} />
                  : type === 'source'
                    ? v => (
                        <Button type="link" onClick={() => onSource?.(v)}>
                          {display(v)}
                        </Button>
                      )
                    : type === 'boolean'
                      ? v => (v ? '是' : '否')
                      : display
        })),
        ...(actions
          ? [
              {
                title: '操作',
                key: 'actions',
                fixed: narrow ? undefined : 'right',
                render: (_, r) => (
                  <Space wrap size={tokens.token.padding}>
                    {actions(r)}
                  </Space>
                )
              }
            ]
          : [])
      ]}
      locale={{emptyText: <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="当前没有符合条件的记录" />}}
    />
  );
}
export function ActionDialog({task, onClose, transact}) {
  const [form] = Form.useForm(),
    [busy, setBusy] = useState(false),
    [error, setError] = useState('');
  useEffect(() => {
    if (!task) return;
    form.resetFields();
    form.setFieldsValue(task.values || {});
    setError('');
  }, [task]);
  const submit = async () => {
    try {
      const values = await form.validateFields();
      setBusy(true);
      let failure;
      const ok = await transact(s => {
        try {
          return task.apply(s, values);
        } catch (e) {
          failure = e.message;
          throw e;
        }
      }, 'task');
      if (ok) {
        task?.onSuccess?.();
        onClose();
      } else setError(failure || '本次操作未完成，当前输入已保留。');
    } catch (e) {
      if (!e.errorFields) setError(e.message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <Modal
      open={!!task}
      title={task?.title}
      onCancel={onClose}
      onOk={submit}
      okText={task?.okText || '确认'}
      cancelText="取消"
      confirmLoading={busy}
      destroyOnHidden
    >
      {task?.description && <Alert className="inline-error" type="info" showIcon title={task.description} />}
      {error && <Alert className="inline-error" type="error" showIcon title={error} />}
      <Form
        form={form}
        layout="vertical"
        onValuesChange={(changed, values) => task?.onValuesChange?.(changed, values, form)}
      >
        {task?.fields?.map(f => {
          const renderField = () => (
            <Form.Item
              name={f.key}
              label={f.label}
              rules={f.required === false ? [] : [{required: true, message: '请填写' + f.label}]}
            >
              {f.type === 'date' ? (
                <DateValue />
              ) : f.options ? (
                <Select
                  mode={f.multiple ? 'multiple' : undefined}
                  showSearch
                  optionFilterProp="label"
                  options={f.options}
                  allowClear
                />
              ) : f.type === 'money' || f.type === 'number' ? (
                <InputNumber
                  className="full-control"
                  precision={f.type === 'money' ? 2 : 6}
                  min={f.min ?? 0}
                  max={typeof f.max === 'function' ? f.max(form.getFieldValue(f.dependsOn)) : f.max}
                />
              ) : f.type === 'text' ? (
                <Input.TextArea rows={3} />
              ) : (
                <Input />
              )}
            </Form.Item>
          );
          return f.dependsOn ? (
            <Form.Item
              key={f.key + '-dependent'}
              noStyle
              shouldUpdate={(previous, next) => previous[f.dependsOn] !== next[f.dependsOn]}
            >
              {renderField}
            </Form.Item>
          ) : (
            <React.Fragment key={f.key}>{renderField()}</React.Fragment>
          );
        })}
        {task?.content?.(form)}
      </Form>
    </Modal>
  );
}
export const reasonField = {key: 'reason', label: '处理依据', type: 'text'};
export const dateField = {key: 'date', label: '业务日期', type: 'date'};
