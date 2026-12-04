import React, {useState} from 'react';
import {Alert, Button, Descriptions, Input, Space, Table, Typography} from 'antd';
import {Status, tokens} from '../../design-system/theme.jsx';
import {command} from './erp-store.mjs';
import {formatDisplayValue, userLabel} from './ui/display-format.mjs'; // WP-FIX UI-09

const {Text, Title} = Typography;
export default function SupplierRenewalPanel({state, document: d, user, modules, transact, navigate}) {
  const task = d.renewalTask,
    [reason, setReason] = useState('');
  if (!task) return null;
  const allowed = ['经办员', '执行员'].includes(user.role) && !task.received;
  const receive = () =>
    transact(
      current =>
        command(current, modules, d.id, 'receiveSupplierRenewal', user, {
          requestId: crypto.randomUUID(),
          reason,
          at: current.accessDate || task.detectedAt
        }),
      'receiveSupplierRenewal'
    ).then(ok => {
      if (ok) setReason('');
    });
  return (
    <section className="surface">
      <Title level={5}>供应商到期续证任务</Title>
      <Alert
        className="inline-error"
        showIcon
        type={task.status === '已续证' ? 'success' : task.received ? 'info' : 'warning'}
        title={`${task.supplier} · ${task.status}`}
        description="续证资料提交不等于审核通过；原准入到期门禁持续生效，只有新的准入版本完成独立审核并发布后才可恢复新业务。"
      />
      <Descriptions
        column={{xs: 1, sm: 2, lg: 4}}
        items={[
          {key: 'version', label: '证书版本', children: `${task.source} · V${task.certificateVersion}`},
          {key: 'expiry', label: '到期日', children: task.expiry},
          {key: 'detected', label: '识别日期', children: task.detectedAt},
          {key: 'owner', label: '责任岗位', children: task.owner},
          {
            key: 'receiver',
            label: '接收人 / 日期',
            children: task.received
              ? `${userLabel(task.received.by)} · ${formatDisplayValue(task.received.at)}`
              : '待接收'
          },
          {key: 'replacement', label: '续证版本', children: task.replacement || '尚未批准发布'}
        ]}
      />
      <Table
        size="small"
        rowKey="object"
        pagination={false}
        scroll={{x: 'max-content'}}
        dataSource={task.affectedOrders}
        locale={{emptyText: '到期时无未完成采购订单'}}
        columns={[
          {
            title: '受影响订单',
            dataIndex: 'object',
            width: tokens.columns.document,
            render: value => (
              <Button type="link" onClick={() => navigate('PO', 'D', value)}>
                {value}
              </Button>
            )
          },
          {title: '状态', dataIndex: 'status', width: tokens.columns.status, render: value => <Status value={value} />},
          {title: '业务日期', dataIndex: 'date', width: tokens.columns.date},
          {title: '合同版本', dataIndex: 'contract', width: tokens.columns.document},
          {
            title: '明细',
            width: tokens.columns.narrative,
            render: (_, row) => row.lines.map(line => `${line.item} ${line.qty}`).join('；')
          }
        ]}
      />
      {!task.received && (
        <Space orientation="vertical" className="full-control">
          <Text strong>续证资料跟踪依据</Text>
          <Input.TextArea
            value={reason}
            rows={3}
            onChange={event => setReason(event.target.value)}
            placeholder="填写已联系供应商、待补资料或送审安排"
          />
          <Button type="primary" disabled={!allowed || !reason.trim()} onClick={receive}>
            {allowed ? '接收续证任务' : '由采购经办或执行岗位接收'}
          </Button>
        </Space>
      )}
      {task.received && <Text>接收依据：{task.received.reason}</Text>}
    </section>
  );
}
