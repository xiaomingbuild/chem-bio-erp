import {approverBlock, sameActor} from './ui/access.mjs';

import {tokens} from '../../design-system/theme.jsx';
import React, {useState} from 'react';
import {Typography, Space, Button, Table, Modal, Form, Input, InputNumber, DatePicker, Alert, Descriptions} from 'antd';
import dayjs from 'dayjs';
import {Status} from '../../design-system/theme.jsx';
import {orderChangeAction} from './domain/order-changes.mjs';
import {orderAllocatedQuantity, orderEffectiveDate} from './domain/order-balance.mjs';
import {physicalQuantity} from './domain/configuration.mjs';
const {Title, Text} = Typography;
const DateValue = ({value, onChange, ...props}) => (
  <DatePicker
    {...props}
    className="full-control"
    value={value ? dayjs(value) : null}
    onChange={(_, value) => onChange?.(value)}
  />
);

export default function OrderChangesPanel({state, user, document: d, transact}) {
  const [kind, setKind] = useState(null),
    [form] = Form.useForm(),
    [detail, setDetail] = useState(null),
    [error, setError] = useState('');
  const requests = (state.orderChanges || []).filter(r => r.order === d.id),
    pending = requests.some(r => ['待审核', '已批准'].includes(r.status));
  const start = kind => {
    setKind(kind);
    setError('');
    form.resetFields();
    form.setFieldsValue({
      date: [state.accessDate || d.date, orderEffectiveDate(state, d)].sort().at(-1),
      due: d.fields[d.code === 'PO' ? '承诺交期' : '交期'],
      reason: '',
      quantities: Object.fromEntries(d.lines.map(l => [l.id, l.qty]))
    });
  };
  const submit = async () => {
    try {
      const values = await form.validateFields();
      let failure;
      const ok = await transact(s => {
        try {
          return orderChangeAction(s, 'request', {order: d.id, kind, ...values}, user);
        } catch (e) {
          failure = e.message;
          throw e;
        }
      }, 'request');
      if (ok) setKind(null);
      else setError(failure || '申请未完成，输入已保留');
    } catch {}
  };
  const act = (r, action) =>
    transact(
      s =>
        orderChangeAction(
          s,
          action,
          {id: r.id, reason: action === 'reject' ? '请补充变更依据后重新申请' : undefined},
          user
        ),
      action
    );
  return (
    <section className="surface">
      <div className="section-title">
        <Title level={5}>订单变更与剩余量</Title>
        <Space wrap>
          {!d.orderClosure && !pending && ['已批准', '已完成'].includes(d.status) && user.role === '经办员' && (
            <>
              {d.code !== 'PR' && <Button onClick={() => start('数量与交期变更')}>申请数量与交期变更</Button>}
              <Button onClick={() => start('终止未转数量')}>申请终止未转数量</Button>
            </>
          )}
        </Space>
      </div>
      {d.orderClosure && (
        <Alert
          className="inline-error"
          showIcon
          type="info"
          title="未转数量已终止"
          description={d.orderClosure.date + ' · ' + d.orderClosure.reason + '。已生成收发任务继续按原来源办理。'}
        />
      )}
      <Table
        size="small"
        rowKey="id"
        scroll={{x: 'max-content'}}
        pagination={false}
        dataSource={requests}
        columns={[
          {
            title: '申请编号',
            dataIndex: 'id',
            render: (id, r) => (
              <Button type="link" onClick={() => setDetail(r)}>
                {id}
              </Button>
            )
          },
          {title: '事项', dataIndex: 'kind'},
          {title: '申请日期', dataIndex: 'date'},
          {title: '状态', dataIndex: 'status', render: value => <Status value={value} />},
          {title: '依据', dataIndex: 'reason'},
          {
            title: '操作',
            render: (_, r) => (
              <Space wrap>
                {r.status === '待审核' && user.role === '审核员' && (
                  <>
                    <Button type="link" onClick={() => act(r, 'approve')}>
                      批准变更
                    </Button>
                    <Button type="link" onClick={() => act(r, 'reject')}>
                      退回补充
                    </Button>
                  </>
                )}
                {r.status === '已批准' &&
                  user.role === '执行员' &&
                  (approverBlock(r.reviewer, user) ? (
                    <Text type="secondary">{approverBlock(r.reviewer, user)}</Text>
                  ) : (
                    <Button type="link" onClick={() => act(r, 'execute')}>
                      执行变更
                    </Button>
                  ))}
                {sameActor(r.maker, user.id) && ['待审核', '已批准', '已退回'].includes(r.status) && (
                  <Button type="link" onClick={() => act(r, 'withdraw')}>
                    撤回申请
                  </Button>
                )}
              </Space>
            )
          }
        ]}
      />
      <Modal
        className="business-operation-modal"
        centered
        title={kind}
        open={!!kind}
        onCancel={() => setKind(null)}
        onOk={submit}
        okText="提交变更申请"
        cancelText="取消"
        width={tokens.overlay.standard}
      >
        <Alert
          className="inline-error"
          showIcon
          type="info"
          title={
            kind === '终止未转数量'
              ? '保留已生成收发任务、原订单和全部历史。终止的数量释放合同额度。'
              : '已生成且未取消的收发量为下限，原物料、价格、税率和合同版本保持。'
          }
        />
        {error && <Alert className="inline-error" type="error" showIcon title={error} />}
        <Form form={form} layout="vertical">
          <Form.Item name="date" label="申请日期" rules={[{required: true}]}>
            <DateValue />
          </Form.Item>
          {kind === '数量与交期变更' && (
            <>
              <Form.Item name="due" label="变更后交期" rules={[{required: true}]}>
                <DateValue />
              </Form.Item>
              {d.lines.map(l => (
                <Form.Item
                  key={l.id}
                  name={['quantities', l.id]}
                  label={
                    l.item +
                    ' · 原数量 ' +
                    l.qty +
                    ' ' +
                    l.unit +
                    ' · 已转 ' +
                    orderAllocatedQuantity(state, d, l) / physicalQuantity({...l, qty: 1})
                  }
                  rules={[{required: true}]}
                >
                  <InputNumber className="full-control" min={0} precision={6} />
                </Form.Item>
              ))}
            </>
          )}
          <Form.Item name="reason" label="变更依据" rules={[{required: true, message: '请填写变更依据'}]}>
            <Input.TextArea rows={3} />
          </Form.Item>
        </Form>
      </Modal>
      <Modal
        title="订单变更前后对照"
        open={!!detail}
        onCancel={() => setDetail(null)}
        footer={<Button onClick={() => setDetail(null)}>关闭</Button>}
        width={tokens.overlay.comparison}
      >
        {detail && (
          <>
            <Descriptions
              items={[
                {key: 'order', label: '原订单', children: d.id},
                {key: 'version', label: '送审订单版本', children: detail.version},
                {key: 'date', label: '申请日期', children: detail.date},
                {key: 'reason', label: '变更依据', children: detail.reason}
              ]}
            />
            <Table
              size="small"
              rowKey="id"
              pagination={false}
              scroll={{x: 'max-content'}}
              dataSource={detail.before.lines.map(l => ({
                ...l,
                after:
                  detail.kind === '终止未转数量'
                    ? l.qty - (detail.allocated[l.id] || 0) / physicalQuantity({...l, qty: 1})
                    : detail.after.lines.find(x => x.id === l.id)?.qty
              }))}
              columns={[
                {title: '物料', dataIndex: 'item'},
                {title: '单位', dataIndex: 'unit'},
                {title: '原数量', dataIndex: 'qty'},
                {title: detail.kind === '终止未转数量' ? '本次终止数量' : '变更后总数量', dataIndex: 'after'}
              ]}
            />
            <Text type="secondary">
              原交期：{detail.before.fields[d.code === 'PO' ? '承诺交期' : '交期']}；申请后交期：
              {detail.after.fields[d.code === 'PO' ? '承诺交期' : '交期']}
            </Text>
          </>
        )}
      </Modal>
    </section>
  );
}
