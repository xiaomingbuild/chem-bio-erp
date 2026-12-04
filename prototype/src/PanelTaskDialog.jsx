import React, {useEffect, useState} from 'react';
import {
  Alert,
  Button,
  Checkbox,
  Col,
  DatePicker,
  Descriptions,
  Form,
  Input,
  InputNumber,
  Modal,
  Row,
  Select,
  Space,
  Typography
} from 'antd';
import dayjs from 'dayjs';
import {tokens} from '../../design-system/theme.jsx';
const {Text} = Typography;
// Shared dialog of the hazard, retained-sample and recall-control panels (F-HAZ / F-SAMPLE / F-TRACE): the task names
// its fields in fill order, read-only source facts in `facts`, and `apply` returns the next state or throws; a failed
// attempt keeps the input. Row editors: `rows` fields hold a list of objects with the given columns.
function DateValue({value, onChange, ...props}) {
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
function RowsEditor({value = [], onChange, columns, addLabel, blank}) {
  const update = (index, key, entry) => onChange(value.map((row, i) => (i === index ? {...row, [key]: entry} : row)));
  return (
    <Space orientation="vertical" className="full-control">
      {value.map((row, index) => (
        <Row key={index} gutter={tokens.layout.gap} align="bottom">
          {columns.map(([key, label, type, options]) => (
            <Col xs={24} sm={type === 'check' ? 4 : Math.floor(20 / columns.length)} key={key}>
              <Text>{label}</Text>
              {type === 'check' ? (
                <div>
                  <Checkbox
                    aria-label={label + ' ' + (index + 1)}
                    checked={row[key] === true}
                    onChange={e => update(index, key, e.target.checked)}
                  >
                    通过
                  </Checkbox>
                </div>
              ) : type === 'number' ? (
                <InputNumber
                  aria-label={label + ' ' + (index + 1)}
                  className="full-control"
                  min={0}
                  precision={6}
                  value={row[key]}
                  onChange={v => update(index, key, v)}
                />
              ) : options ? (
                <Select
                  aria-label={label + ' ' + (index + 1)}
                  className="full-control"
                  showSearch
                  optionFilterProp="label"
                  value={row[key] || undefined}
                  onChange={v => update(index, key, v)}
                  options={options.map(o => (typeof o === 'object' ? o : {value: o, label: o}))}
                />
              ) : (
                <Input
                  aria-label={label + ' ' + (index + 1)}
                  value={row[key]}
                  onChange={e => update(index, key, e.target.value)}
                />
              )}
            </Col>
          ))}
          <Col xs={24} sm={4}>
            <Button onClick={() => onChange(value.filter((_, i) => i !== index))}>移除</Button>
          </Col>
        </Row>
      ))}
      <Button onClick={() => onChange([...value, {...blank}])}>{addLabel || '添加一行'}</Button>
    </Space>
  );
}
export function PanelTaskDialog({task, onClose, transact}) {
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
      }, task.operation || 'task');
      if (ok) {
        task.onSuccess?.();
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
      width={task?.wide ? tokens.overlay.standard : undefined}
    >
      {task?.description && <Alert className="inline-error" type="info" showIcon title={task.description} />}
      {error && <Alert className="inline-error" type="error" showIcon title={error} />}
      {task?.facts?.length > 0 && (
        <Descriptions
          className="inline-error"
          size="small"
          column={1}
          bordered
          items={task.facts.map(([label, value], index) => ({
            key: String(index),
            label,
            children: value === undefined || value === null || value === '' ? '—' : String(value)
          }))}
        />
      )}
      <Form form={form} layout="vertical">
        {(task?.fields || []).map(f => (
          <Form.Item
            key={f.key}
            name={f.key}
            label={f.label}
            extra={f.extra}
            rules={f.required === false ? [] : [{required: true, message: '请填写' + f.label}]}
          >
            {f.type === 'date' ? (
              <DateValue />
            ) : f.type === 'rows' ? (
              <RowsEditor columns={f.columns} addLabel={f.addLabel} blank={f.blank || {}} />
            ) : f.options ? (
              <Select
                mode={f.multiple ? 'multiple' : undefined}
                showSearch
                optionFilterProp="label"
                allowClear
                options={f.options.map(o => (typeof o === 'object' ? o : {value: o, label: o}))}
              />
            ) : f.type === 'number' ? (
              <InputNumber className="full-control" precision={6} min={f.min ?? 0} max={f.max} />
            ) : f.type === 'text' ? (
              <Input.TextArea rows={3} />
            ) : (
              <Input />
            )}
          </Form.Item>
        ))}
      </Form>
    </Modal>
  );
}
