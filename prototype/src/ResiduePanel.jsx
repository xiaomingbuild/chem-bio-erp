import {canAccess, moduleAllowed, operationAllowed} from './ui/access.mjs';
import React, {useState} from 'react';
import {Alert, Button, DatePicker, Form, Input, InputNumber, Modal, Select, Space, Table, Typography} from 'antd';
import dayjs from 'dayjs';
import {Status} from '../../design-system/theme.jsx';

import {residueAction, residueOpen, residueReserved, residueSources} from './domain/residues.mjs';

const {Text} = Typography;
// F-ENV-N01: the controlled staging ledger of residues awaiting identification and disposal (ENV 业务台账).
export default function ResiduePanel({state, user, transact, navigate}) {
  const [task, setTask] = useState(null),
    [form] = Form.useForm(),
    [error, setError] = useState('');
  const rows = (state.residues || []).map(r => ({
    ...r,
    reserved: residueReserved(state, r.id),
    open: residueOpen(state, r.id)
  }));
  const canRegister = canAccess(user, [
    ['roles', () => ['经办员']],
    ['modules', () => 'ENV'],
    ['operations', () => 'create']
  ]);
  const sources = residueSources(state, state.organization);
  const open = next => {
    setError('');
    form.resetFields();
    form.setFieldsValue(next.values || {});
    setTask({...next, requestId: (next.prefix || 'RES') + '-' + crypto.randomUUID()});
  };
  const submit = async () => {
    try {
      const values = await form.validateFields();
      let failure = '';
      const ok = await transact(s => {
        try {
          return task.apply(s, values, task.requestId);
        } catch (e) {
          failure = e.message;
          throw e;
        }
      }, 'task');
      if (ok) setTask(null);
      else setError(failure || '本次操作未完成，当前输入已保留。');
    } catch (e) {
      if (!e.errorFields) setError(e.message);
    }
  };
  const register = () =>
    open({
      title: '登记待判残余物',
      prefix: 'RES-REGISTER',
      values: {date: state.accessDate || '2026-09-30'},
      fields: 'register',
      apply: (s, v, requestId) => residueAction(s, 'register', {...v, requestId}, user)
    });
  const cancel = row =>
    open({
      title: '撤销残余物登记 · ' + row.id,
      prefix: 'RES-CANCEL',
      fields: 'cancel',
      apply: (s, v, requestId) => residueAction(s, 'cancel', {id: row.id, reason: v.reason, requestId}, user)
    });
  const canCancel = row =>
    row.status === '待处理' &&
    !row.transferred &&
    canAccess(user, [
      ['differentFrom', () => row.registeredBy],
      ['roles', () => ['审核员']],
      ['operations', () => 'approve']
    ]);
  const openSource = id => {
    const doc = state.docs[id];
    if (
      doc &&
      canAccess(user, [
        ['modules', () => doc.code],
        ['operations', () => 'read']
      ])
    )
      navigate(doc.code, 'D', id);
  };
  return (
    <section className="surface">
      <Alert
        className="inline-error"
        showIcon
        type="info"
        title="受控暂存台账"
        description="残余物不进入库存批次，不能被领用、发货或调拨。身份确认的依据与岗位待企业确认（Q04/Q07），确认前全部保持「待判」，只能以「委托处置」办理环保交接；交接明细只能引用本台账的未清余额。"
      />
      <div className="filter-bar">
        <Button type="primary" disabled={!canRegister} onClick={register}>
          登记待判残余物
        </Button>
        {!canRegister && <Text type="secondary">残余物由车间经办岗位登记</Text>}
      </div>
      <Table
        size="small"
        rowKey="id"
        scroll={{x: 'max-content'}}
        dataSource={rows}
        locale={{emptyText: '尚无受控暂存残余物'}}
        columns={[
          {title: '登记号', dataIndex: 'id'},
          {title: '残余物', dataIndex: 'name'},
          {
            title: '产生来源',
            dataIndex: 'source',
            render: id =>
              id ? (
                <Button type="link" className="cell-link" onClick={() => openSource(id)}>
                  {id}
                </Button>
              ) : (
                '岗位登记'
              )
          },
          {title: '登记量 kg', dataIndex: 'qty', align: 'right'},
          {title: '已移交 kg', dataIndex: 'transferred', align: 'right'},
          {title: '在办交接 kg', dataIndex: 'reserved', align: 'right'},
          {title: '未清余额 kg', dataIndex: 'open', align: 'right'},
          {title: '暂存位置', dataIndex: 'location'},
          {title: '身份', dataIndex: 'identity'},
          {title: '状态', dataIndex: 'status', render: v => <Status value={v} />},
          {title: '登记日期', dataIndex: 'registeredOn'},
          {title: '产生依据', dataIndex: 'basis'},
          {
            title: '操作',
            key: 'actions',
            render: (_, row) =>
              canCancel(row) ? (
                <Button type="link" onClick={() => cancel(row)}>
                  独立复核撤销
                </Button>
              ) : null
          }
        ]}
      />
      <Modal
        open={!!task}
        title={task?.title}
        onCancel={() => setTask(null)}
        onOk={submit}
        okText="确认"
        cancelText="取消"
        forceRender
      >
        {error && <Alert className="inline-error" type="error" showIcon title={error} />}
        <Form form={form} layout="vertical">
          {task?.fields === 'register' ? (
            <>
              <Form.Item name="source" label="产生来源单（可选，岗位新建时留空）">
                <Select
                  allowClear
                  showSearch
                  optionFilterProp="label"
                  placeholder="已完成的报工、完工、连续报产、回收或报废处置"
                  options={sources.map(d => ({value: d.id, label: d.id + ' · ' + d.status}))}
                />
              </Form.Item>
              <Form.Item name="name" label="残余物名称" rules={[{required: true, message: '请填写残余物名称'}]}>
                <Input />
              </Form.Item>
              <Form.Item name="qty" label="登记数量 kg" rules={[{required: true, message: '请填写登记数量'}]}>
                <InputNumber className="full-control" min={0} precision={6} />
              </Form.Item>
              <Form.Item name="location" label="受控暂存位置" rules={[{required: true, message: '请填写受控暂存位置'}]}>
                <Input />
              </Form.Item>
              <Form.Item
                name="date"
                label="登记日期"
                rules={[{required: true, message: '请选择登记日期'}]}
                getValueProps={value => ({value: value ? dayjs(value) : null})}
                normalize={value => (value ? dayjs(value).format('YYYY-MM-DD') : '')}
              >
                <DatePicker className="full-control" />
              </Form.Item>
              <Form.Item name="basis" label="产生依据" rules={[{required: true, message: '请填写产生依据'}]}>
                <Input.TextArea rows={3} />
              </Form.Item>
            </>
          ) : (
            <Form.Item name="reason" label="撤销原因" rules={[{required: true, message: '请填写撤销原因'}]}>
              <Input.TextArea rows={3} />
            </Form.Item>
          )}
        </Form>
      </Modal>
    </section>
  );
}
