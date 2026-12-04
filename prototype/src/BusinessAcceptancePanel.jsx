import React, {useState} from 'react';
import {Alert, Button, DatePicker, Descriptions, Form, Input, InputNumber, Modal, Space, Table, Typography} from 'antd';
import dayjs from 'dayjs';
import {
  canIndependentlyAccount,
  environmentFinancialAction,
  environmentReceiptAction,
  environmentReceiptSummary,
  outsourcingAccountingAction
} from './domain/business-acceptance.mjs';
import {canAccess} from './ui/access.mjs';
import {Status} from '../../design-system/theme.jsx';
import {userLabel} from './ui/display-format.mjs'; // WP-FIX CLOSE-ui-p2-4 (UI-09): the registrar by name

const {Title, Text} = Typography;
export default function BusinessAcceptancePanel({state, document, user, transact}) {
  const [task, setTask] = useState(null),
    [form] = Form.useForm(),
    [error, setError] = useState('');
  const open = next => {
    setError('');
    form.resetFields();
    form.setFieldsValue(next.values || {});
    setTask({...next, requestId: crypto.randomUUID()});
  };
  const submit = async () => {
    try {
      const values = await form.validateFields();
      let failure = '';
      const ok = await transact(current => {
        try {
          return task.apply(current, values, task.requestId);
        } catch (e) {
          failure = e.message;
          throw e;
        }
      }, task.type);
      if (ok) setTask(null);
      else setError(failure || '本次操作未完成，输入已保留。');
    } catch (e) {
      if (!e.errorFields) setError(e.message);
    }
  };
  const financeActors =
    document.code === 'OUT'
      ? [document.outsourcingExecution?.by]
      : [document.environmentExecution?.by, ...(document.environmentReceipt?.receipts || []).map(row => row.by)];
  const canFinance =
    canAccess(user, [
      ['roles', () => ['记账员']],
      ['operations', () => 'approve']
    ]) && canIndependentlyAccount(document, user, financeActors);
  if (document.code === 'OUT') {
    const fee = Number(document.fields['加工费'] || 0),
      acceptance = document.outsourcingAccounting;
    return (
      <section className="surface">
        <Title level={5}>加工费应付会计对账</Title>
        {fee <= 0 ? (
          <Alert type="info" showIcon title="本次无加工费，无需建立应付对账" />
        ) : (
          <>
            <Alert
              type={acceptance?.status === '已确认' ? 'success' : acceptance?.status === '已退回' ? 'warning' : 'info'}
              showIcon
              title={
                acceptance?.status === '已确认'
                  ? '加工费应付已由会计承接'
                  : acceptance?.status === '已退回'
                    ? '会计已退回差异'
                    : '既有加工费应付待会计独立核对'
              }
              description="本动作只承接执行时已生成的应付，不新增应付、不修改材料成本。"
            />
            <Descriptions
              column={{xs: 1, sm: 2, lg: 3}}
              items={[
                {key: 'ap', label: '既有应付', children: document.outsourcingExecution?.payable || '待核对'},
                {key: 'amount', label: '加工费', children: `${fee.toFixed(2)} CNY`},
                {key: 'status', label: '对账状态', children: <Status value={acceptance?.status || '待确认'} />},
                {key: 'accountant', label: '确认人', children: acceptance?.by || '—'},
                {key: 'reason', label: '会计意见', children: acceptance?.reason || '—'}
              ]}
            />
            <Space wrap className="section-actions">
              <Button
                type="primary"
                disabled={!canFinance}
                onClick={() =>
                  open({
                    type: 'confirmOut',
                    title: '确认委外加工费对账',
                    apply: (s, v, requestId) =>
                      outsourcingAccountingAction(
                        s,
                        document.id,
                        '确认',
                        {...v, requestId, at: s.accessDate || document.date},
                        user
                      )
                  })
                }
              >
                确认对账
              </Button>
              <Button
                danger
                disabled={!canFinance}
                onClick={() =>
                  open({
                    type: 'returnOut',
                    title: '退回委外加工费差异',
                    apply: (s, v, requestId) =>
                      outsourcingAccountingAction(
                        s,
                        document.id,
                        '退回',
                        {...v, requestId, at: s.accessDate || document.date},
                        user
                      )
                  })
                }
              >
                退回差异
              </Button>
              {!canFinance && <Text type="secondary">请由独立应付会计办理</Text>}
            </Space>
          </>
        )}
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
            <Form.Item name="reason" label="会计对账意见" rules={[{required: true, message: '请填写会计对账意见'}]}>
              <Input.TextArea rows={3} />
            </Form.Item>
          </Form>
        </Modal>
      </section>
    );
  }
  if (document.code !== 'ENV') return null;
  const receipt = environmentReceiptSummary(document),
    financial = document.environmentFinancial;
  const environmentPayable = state.payables.find(row => row.source === document.id && row.type === '环保处理');
  const canReceipt = canAccess(user, [
    ['roles', () => ['执行员']],
    ['operations', () => 'execute']
  ]);
  return (
    <section className="surface">
      <Title level={5}>处理回执与财务承接</Title>
      <Alert
        type={receipt.status === '已结清' ? 'success' : receipt.status === '部分回执' ? 'warning' : 'info'}
        showIcon
        title={`处理回执：${receipt.status}`}
        description={`交接 ${receipt.total} kg，累计回执 ${receipt.received} kg，待回执 ${receipt.remaining} kg。处理费沿用执行时产生的期间费用和应付。`}
      />
      <Descriptions
        column={{xs: 1, sm: 2, lg: 3}}
        items={[
          {key: 'total', label: '交接数量', children: `${receipt.total} kg`},
          {key: 'received', label: '累计回执', children: `${receipt.received} kg`},
          {key: 'remaining', label: '待回执余额', children: `${receipt.remaining} kg`},
          {
            key: 'ap',
            label: '既有应付',
            children: environmentPayable?.id || document.environmentExecution?.payable || '无处理费应付'
          },
          {key: 'finance', label: '财务承接', children: <Status value={financial?.status || '待确认'} />},
          {key: 'allocation', label: '费用归属', children: financial?.allocation || '—'}
        ]}
      />
      {document.environmentReceipt?.receipts?.length > 0 && (
        <Table
          size="small"
          pagination={false}
          rowKey="requestId"
          dataSource={document.environmentReceipt.receipts}
          columns={[
            {title: '回执编号', dataIndex: 'number'},
            {title: '日期', dataIndex: 'date'},
            {title: '数量 kg', dataIndex: 'qty', align: 'right'},
            {title: '登记人', dataIndex: 'by', render: value => userLabel(value)},
            {title: '依据', dataIndex: 'basis'}
          ]}
        />
      )}
      <Space wrap className="section-actions">
        <Button
          type="primary"
          disabled={!canReceipt || receipt.remaining <= 0}
          onClick={() =>
            open({
              type: 'environmentReceipt',
              title: '登记环保处理回执',
              values: {date: state.accessDate || document.date},
              apply: (s, v, requestId) => environmentReceiptAction(s, document.id, {...v, requestId}, user)
            })
          }
        >
          登记处理回执
        </Button>
        <Button
          disabled={!canFinance || receipt.status !== '已结清' || !environmentPayable}
          onClick={() =>
            open({
              type: 'confirmEnvironment',
              title: '确认环保费用承接',
              finance: true,
              apply: (s, v, requestId) =>
                environmentFinancialAction(
                  s,
                  document.id,
                  '确认',
                  {...v, requestId, at: s.accessDate || document.date},
                  user
                )
            })
          }
        >
          确认费用承接
        </Button>
        <Button
          danger
          disabled={!canFinance || receipt.status !== '已结清' || !environmentPayable}
          onClick={() =>
            open({
              type: 'returnEnvironment',
              title: '退回环保费用依据',
              finance: true,
              apply: (s, v, requestId) =>
                environmentFinancialAction(
                  s,
                  document.id,
                  '退回',
                  {...v, requestId, at: s.accessDate || document.date},
                  user
                )
            })
          }
        >
          退回补充
        </Button>
      </Space>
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
          {task?.type === 'environmentReceipt' ? (
            <>
              <Form.Item name="number" label="处理回执编号" rules={[{required: true, message: '请填写处理回执编号'}]}>
                <Input />
              </Form.Item>
              <Form.Item
                name="date"
                label="回执日期"
                rules={[{required: true, message: '请选择回执日期'}]}
                getValueProps={value => ({value: value ? dayjs(value) : null})}
                normalize={value => (value ? dayjs(value).format('YYYY-MM-DD') : '')}
              >
                <DatePicker className="full-control" />
              </Form.Item>
              <Form.Item name="qty" label="本次回执数量 kg" rules={[{required: true, message: '请填写回执数量'}]}>
                <InputNumber className="full-control" min={0} max={receipt.remaining} precision={6} />
              </Form.Item>
              <Form.Item name="basis" label="处理依据或附件引用" rules={[{required: true, message: '请填写处理依据'}]}>
                <Input.TextArea rows={3} />
              </Form.Item>
            </>
          ) : task?.finance ? (
            <>
              <Form.Item
                name="allocation"
                label="期间费用归属对象"
                rules={[{required: true, message: '请填写费用归属对象'}]}
              >
                <Input />
              </Form.Item>
              <Form.Item
                name="evidence"
                label="处理费依据或附件引用"
                rules={[{required: true, message: '请填写处理费依据'}]}
              >
                <Input.TextArea rows={3} />
              </Form.Item>
              <Form.Item name="reason" label="财务意见" rules={[{required: true, message: '请填写财务意见'}]}>
                <Input.TextArea rows={3} />
              </Form.Item>
            </>
          ) : (
            <Form.Item name="reason" label="会计对账意见" rules={[{required: true, message: '请填写会计对账意见'}]}>
              <Input.TextArea rows={3} />
            </Form.Item>
          )}
        </Form>
      </Modal>
    </section>
  );
}
