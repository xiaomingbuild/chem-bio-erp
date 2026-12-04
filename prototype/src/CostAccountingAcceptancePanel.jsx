import React, {useState} from 'react';
import {Alert, Button, Descriptions, Form, Input, InputNumber, Modal, Select, Space, Typography, Upload} from 'antd';
import AllocationBasisPanel from './AllocationBasisPanel.jsx';
import {allocationBasisAction, executionTankBasisContract} from './domain/allocation-basis.mjs';
import {
  cashFlowAllocationAction,
  jointCountersignAction,
  projectBudgetBasisAction
} from './domain/cost-accounting-acceptance.mjs';
import {canAccess} from './ui/access.mjs';
import {userLabel} from './ui/display-format.mjs'; // WP-FIX CLOSE-ui-p2-4 (UI-09): the registrar by name

const {Title, Text} = Typography;
export default function CostAccountingAcceptancePanel({state, document, user, transact}) {
  const [task, setTask] = useState(null),
    [attachment, setAttachment] = useState(null),
    [form] = Form.useForm(),
    [error, setError] = useState('');
  const open = next => {
    setError('');
    setAttachment(null);
    form.resetFields();
    form.setFieldsValue(next.values || {});
    setTask({...next, requestId: crypto.randomUUID()});
  };
  const submit = async () => {
    try {
      const values = await form.validateFields();
      let failure = '';
      const ok = await transact(s => {
        try {
          return task.apply(s, {...values, attachment}, task.requestId);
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
  const modal = (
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
        {task?.fields?.map(field =>
          field.type === 'upload' ? (
            <Form.Item key={field.key} label={field.label} required>
              <Upload
                showUploadList={false}
                beforeUpload={file => {
                  const reader = new FileReader();
                  reader.onload = () =>
                    setAttachment({
                      id: crypto.randomUUID(),
                      version: 1,
                      name: file.name,
                      size: file.size,
                      data: String(reader.result)
                    });
                  reader.readAsDataURL(file);
                  return false;
                }}
              >
                <Button>{attachment ? '更换原始版本文件' : '选择原始版本文件'}</Button>
              </Upload>
              {attachment && (
                <Text type="secondary">
                  {attachment.name} · {attachment.size} B
                </Text>
              )}
            </Form.Item>
          ) : (
            <Form.Item
              key={field.key}
              name={field.key}
              label={field.label}
              rules={field.required === false ? [] : [{required: true, message: `请填写${field.label}`}]}
            >
              {field.type === 'number' ? (
                <InputNumber className="full-control" min={field.min ?? 0} precision={field.precision ?? 6} />
              ) : field.type === 'select' ? (
                <Select options={field.options} />
              ) : field.long ? (
                <Input.TextArea rows={3} />
              ) : (
                <Input type={field.type || 'text'} />
              )}
            </Form.Item>
          )
        )}
      </Form>
    </Modal>
  );
  if (document.code === 'ALLOC') {
    const orders = [...new Set((document.lines || []).map(row => row.object).filter(Boolean))],
      order = orders[0],
      oneOrder = orders.length === 1,
      canSave = user.id === document.maker && user.role === '经办员' && canAccess(user, [['operations', () => 'save']]),
      executions = Object.values(state.docs).filter(row => {
        if (!(
          oneOrder &&
          row.code === 'EXEC' &&
          row.status === '已完成' &&
          row.org === document.org &&
          row.fields['工单'] === order
        ))
          return false;
        try {
          executionTankBasisContract(row);
          return true;
        } catch {
          return false;
        }
      });
    const configure = values => {
      const source = state.docs[values.execution],
        actual = executionTankBasisContract(source),
        record = {
          contractVersion: 1,
          identity: `EXEC:${source.id}`,
          recordVersion: 1,
          number: source.id,
          row: 'actual-tank',
          org: document.org,
          kind: '罐时',
          unit: 'h',
          basis: '实际用罐时间',
          period: document.fields['期间'],
          start: actual.start,
          end: actual.end,
          quantity: actual.quantity,
          status: '有效',
          validityBasis: '已完成报工及独立过程复核',
          effective: source.date,
          ended: '',
          beneficiaries: [order],
          measurement: {mode: 'duration'},
          source: {
            kind: 'execution',
            document: source.id,
            version: actual.version,
            fingerprint: actual.fingerprint,
            equipment: actual.equipment
          }
        };
      return {
        records: [record],
        shares: [
          {
            id: `${document.id}:${order}`,
            record: record.identity,
            version: 1,
            row: record.row,
            order,
            quantity: values.quantity
          }
        ]
      };
    };
    const configureExternal = values => {
      const identity = String(values.identity).trim(),
        kind = values.kind,
        measurement =
          kind === '分表计量'
            ? {mode: 'readings', start: values.startReading, end: values.endReading}
            : {mode: 'duration'},
        shares = orders.map((beneficiary, index) => ({
          id: `${document.id}:${beneficiary}:${identity}`,
          record: identity,
          version: 1,
          row: String(values.row).trim(),
          order: beneficiary,
          quantity: oneOrder ? values.quantity : values[`share${index}`]
        }));
      const record = {
        contractVersion: 1,
        identity,
        recordVersion: 1,
        number: identity,
        row: String(values.row).trim(),
        org: document.org,
        kind,
        unit: String(values.unit).trim(),
        basis: String(values.basis).trim(),
        period: document.fields['期间'],
        start: values.start,
        end: values.end,
        quantity: values.quantity,
        status: '有效',
        validityBasis: String(values.validityBasis).trim(),
        effective: values.effective,
        ended: '',
        beneficiaries: orders,
        measurement,
        source: {
          kind: 'external',
          provider: String(values.provider).trim(),
          recorder: String(values.recorder).trim(),
          attachments: values.attachment ? [values.attachment] : []
        }
      };
      return {records: [record], shares};
    };
    return (
      <section className="surface">
        <Title level={5}>费用分配原始基数</Title>
        {document.allocationBasis ? (
          <AllocationBasisPanel
            readOnly
            records={document.allocationBasis.records}
            shares={document.allocationBasis.shares}
            preview={document.allocationBasis}
          />
        ) : (
          <Alert
            showIcon
            type="info"
            title="送审前关联实际报工或原始计量记录"
            description="实际用罐读取已完成且独立复核的报工；外部分表与工时须上传原始版本文件。"
          />
        )}
        <Space wrap className="section-actions">
          <Button
            disabled={!canSave || !['草稿', '已退回'].includes(document.status) || !executions.length}
            onClick={() =>
              open({
                type: 'allocationBasis',
                title: '关联实际罐时并试算',
                values: {quantity: executions[0] ? executionTankBasisContract(executions[0]).quantity : 0},
                fields: [
                  {
                    key: 'execution',
                    label: '已完成实际报工',
                    type: 'select',
                    options: executions.map(row => ({value: row.id, label: `${row.id} · ${row.fields['设备']}`}))
                  },
                  {key: 'quantity', label: '本次受益罐时', type: 'number'}
                ],
                apply: (s, v, requestId) => allocationBasisAction(s, document.id, {...configure(v), requestId}, user)
              })
            }
          >
            关联实际罐时并试算
          </Button>
          <Button
            disabled={!canSave || !['草稿', '已退回'].includes(document.status)}
            onClick={() =>
              open({
                type: 'allocationExternal',
                title: '关联分表或工时原始记录',
                values: {kind: '分表计量', unit: 'kWh', row: '1'},
                fields: [
                  {key: 'identity', label: '原始记录编号'},
                  {key: 'row', label: '原始记录行'},
                  {
                    key: 'kind',
                    label: '基数类型',
                    type: 'select',
                    options: ['分表计量', '人工工时'].map(value => ({value, label: value}))
                  },
                  {key: 'unit', label: '计量单位'},
                  {key: 'basis', label: '比较口径', long: true},
                  {key: 'start', label: '实际开始', type: 'datetime-local'},
                  {key: 'end', label: '实际结束', type: 'datetime-local'},
                  {key: 'quantity', label: '原始记录总基数', type: 'number'},
                  ...(!oneOrder
                    ? orders.map((beneficiary, index) => ({
                        key: `share${index}`,
                        label: `${beneficiary} 本次受益基数`,
                        type: 'number'
                      }))
                    : []),
                  {key: 'startReading', label: '分表起始读数', type: 'number', required: false},
                  {key: 'endReading', label: '分表结束读数', type: 'number', required: false},
                  {key: 'effective', label: '记录生效日期', type: 'date'},
                  {key: 'validityBasis', label: '版本有效性依据', long: true},
                  {key: 'provider', label: '提供方'},
                  {key: 'recorder', label: '原记录人'},
                  {key: 'attachment', label: '原始版本文件', type: 'upload'}
                ],
                apply: (s, v, requestId) =>
                  allocationBasisAction(s, document.id, {...configureExternal(v), requestId}, user)
              })
            }
          >
            关联分表或工时原件
          </Button>
          {!oneOrder && <Text type="secondary">多工单请逐项填写本次受益基数后统一试算</Text>}
          {oneOrder && !executions.length && <Text type="secondary">当前工单没有可引用的已完成且已复核实际报工</Text>}
        </Space>
        {modal}
      </section>
    );
  }
  if (document.code === 'JOINT') {
    const sign = document.jointCountersign,
      blocked = new Set([document.maker, ...(document.approvalPlan?.approvals || []).map(row => row.user)]),
      canProcess =
        !blocked.has(user.id) &&
        canAccess(user, [
          ['roles', () => ['执行员']],
          ['operations', () => 'execute']
        ]),
      canFinance =
        !blocked.has(user.id) &&
        canAccess(user, [
          ['roles', () => ['记账员']],
          ['operations', () => 'approve']
        ]);
    return (
      <section className="surface">
        <Title level={5}>联副产分类与分配共同确认</Title>
        <Descriptions
          items={[
            {key: 'version', label: '共同确认版本', children: sign?.fingerprint || '待确认'},
            {key: 'process', label: '工艺确认', children: sign?.confirmations?.['工艺']?.by || '未确认'},
            {key: 'finance', label: '财务确认', children: sign?.confirmations?.['财务']?.by || '未确认'}
          ]}
        />
        <Space wrap className="section-actions">
          <Button
            disabled={document.status !== '已批准' || !canProcess}
            onClick={() =>
              open({
                type: 'jointProcess',
                title: '确认工艺分类依据',
                fields: [{key: 'opinion', label: '工艺确认意见', long: true}],
                apply: (s, v, requestId) => jointCountersignAction(s, document.id, '工艺', {...v, requestId}, user)
              })
            }
          >
            工艺确认
          </Button>
          <Button
            disabled={document.status !== '已批准' || !canFinance}
            onClick={() =>
              open({
                type: 'jointFinance',
                title: '确认财务分配依据',
                fields: [{key: 'opinion', label: '财务确认意见', long: true}],
                apply: (s, v, requestId) => jointCountersignAction(s, document.id, '财务', {...v, requestId}, user)
              })
            }
          >
            财务确认
          </Button>
        </Space>
        {modal}
      </section>
    );
  }
  if (document.code === 'FA') {
    const basis = document.projectBudgetBasis,
      canSave = user.id === document.maker && user.role === '经办员' && canAccess(user, [['operations', () => 'save']]);
    return (
      <section className="surface">
        <Title level={5}>项目预算与资本化判断依据</Title>
        {basis ? (
          <Descriptions
            items={[
              {key: 'milestone', label: '项目里程碑', children: basis.milestone},
              {key: 'basis', label: '资本化判断依据', children: basis.capitalizationBasis},
              {key: 'evidence', label: '依据说明', children: basis.evidence},
              {
                key: 'attachment',
                label: '依据附件',
                children: `${basis.attachment.name} · v${basis.attachment.version}`
              },
              {key: 'by', label: '登记人', children: userLabel(basis.by)}
            ]}
          />
        ) : (
          <Alert type="warning" showIcon title="预算采购送审前须补齐项目里程碑、资本化判断依据和实际附件" />
        )}
        <Button
          disabled={!canSave || !['草稿', '已退回'].includes(document.status)}
          onClick={() =>
            open({
              type: 'projectBudget',
              title: '登记项目预算依据',
              fields: [
                {key: 'milestone', label: '项目里程碑'},
                {key: 'capitalizationBasis', label: '资本化判断依据', long: true},
                {key: 'evidence', label: '依据说明', long: true},
                {key: 'attachment', label: '项目依据附件', type: 'upload'}
              ],
              apply: (s, v, requestId) => projectBudgetBasisAction(s, document.id, {...v, requestId}, user)
            })
          }
        >
          登记项目依据
        </Button>
        {modal}
      </section>
    );
  }
  if (document.code === 'CASH' && document.status === '已完成') {
    const events = (state.cashEvents || []).filter(row => row.source === document.id),
      allocation = document.cashFlowAllocation,
      blocked = new Set([document.maker, ...(document.approvalPlan?.approvals || []).map(row => row.user)]),
      canAllocate =
        user.role === '记账员' && !blocked.has(user.id) && canAccess(user, [['operations', () => 'approve']]);
    return (
      <section className="surface">
        <Title level={5}>现金流分类与内部划转配对</Title>
        {allocation ? (
          <Descriptions
            items={[
              {key: 'source', label: '资金流水', children: allocation.source},
              {
                key: 'amount',
                label: '分配金额',
                children: (allocation.amount / 100).toFixed(2) + ' ' + allocation.currency
              },
              {
                key: 'category',
                label: '现金流分类',
                children: allocation.lines.map(row => row.activity + ' / ' + row.category).join('；')
              },
              {key: 'pair', label: '内部配对', children: allocation.pair?.events?.join(' ↔ ') || '非内部划转'},
              {
                key: 'fx',
                label: '汇差凭证来源',
                children: allocation.pair?.fxReference
                  ? `${allocation.pair.fxReference.voucher} · 来源 ${allocation.pair.fxReference.source} · ${allocation.pair.fxReference.lines.map(row => `第${row.line}行 ${row.account}`).join('；')}`
                  : '未引用'
              }
            ]}
          />
        ) : (
          <Alert showIcon type="info" title="现金流分配不得改变资金事实或新建汇差凭证" />
        )}
        <Button
          disabled={!events.length || !canAllocate}
          onClick={() =>
            open({
              type: 'cashFlow',
              title: '登记现金流分配',
              values: {amount: events[0]?.amount / 100},
              fields: [
                {
                  key: 'sourceEvent',
                  label: '来源资金流水',
                  type: 'select',
                  options: events.map(row => ({
                    value: row.id,
                    label: `${row.id} · ${(row.amount / 100).toFixed(2)} ${row.currency}`
                  }))
                },
                {key: 'activity', label: '现金流活动'},
                {key: 'category', label: '现金流项目'},
                {key: 'amount', label: '分配金额', type: 'number', precision: 2},
                {key: 'counterpartEvent', label: '内部划转对方流水', required: false},
                {key: 'fxVoucher', label: '已有汇差凭证引用', required: false}
              ],
              apply: (s, v, requestId) =>
                cashFlowAllocationAction(
                  s,
                  document.id,
                  {
                    requestId,
                    sourceEvent: v.sourceEvent,
                    lines: [{activity: v.activity, category: v.category, amount: v.amount}],
                    counterpartEvent: v.counterpartEvent,
                    fxVoucher: v.fxVoucher
                  },
                  user
                )
            })
          }
        >
          登记现金流分配
        </Button>
        {modal}
      </section>
    );
  }
  return null;
}
