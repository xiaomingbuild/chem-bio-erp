import {approverBlock, canAccess, docApprovers, operationAllowed, sameActor} from './ui/access.mjs';

import {tokens} from '../../design-system/theme.jsx';
import {useViewState} from './view-state.jsx';
import React, {useState} from 'react';
import {
  Alert,
  Button,
  DatePicker,
  Descriptions,
  Drawer,
  Empty,
  Form,
  Input,
  InputNumber,
  Modal,
  Select,
  Space,
  Table,
  Typography
} from 'antd';
import dayjs from 'dayjs';
import {Status} from '../../design-system/theme.jsx';
import {transferAction, transferRows} from './domain/transfers.mjs';
import {inventoryStatus} from './domain/inventory.mjs';

const {Title} = Typography;
const money = n => (Number(n || 0) / 100).toLocaleString('zh-CN', {minimumFractionDigits: 2, maximumFractionDigits: 2});
const table = {
  size: 'small',
  scroll: {x: 'max-content'},
  pagination: {pageSize: 10, showSizeChanger: true},
  rowKey: 'id',
  locale: {emptyText: <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="暂无对应调拨记录" />}
};
const names = {
  receive: '确认接收',
  difference: '登记差异',
  approve: '审核差异',
  reject: '驳回差异',
  withdraw: '撤回差异',
  resolve: '处理差异'
};
export function TransferPanel({state, user, transact, document, navigate, onExport}) {
  const [query, setQuery] = useViewState('MOV:query', ''),
    [selected, setSelected] = useState(null),
    [task, setTask] = useState(null),
    [error, setError] = useState(''),
    [busy, setBusy] = useState(false),
    [form] = Form.useForm();
  const all = transferRows(state, document),
    rows = all.filter(
      r => !query || [r.document, r.batch, r.transitBatch, r.item, r.destination, r.status].join(' ').includes(query)
    );
  const differences = (state.transferDifferences || []).filter(r =>
    rows.some(l => l.document === r.source && l.line === r.line)
  );
  const current = all.find(r => r.id === selected),
    receipts = (state.transferReceipts || []).filter(r => r.source === current?.document && r.line === current?.line);
  const canExecute = canAccess(user, [
      ['roles', () => ['执行员']],
      ['operations', () => 'execute']
    ]),
    canReview = canAccess(user, [
      ['roles', () => ['审核员']],
      ['operations', () => 'approve']
    ]);
  function open(action, row) {
    setTask({action, row, requestId: crypto.randomUUID(), version: state.docs[row.document || row.source]?.version});
    setError('');
    form.resetFields();
    form.setFieldsValue({date: dayjs(state.accessDate || '2026-09-30'), qty: row.available, decision: '继续接收'});
  }
  async function apply() {
    setBusy(true);
    setError('');
    try {
      const v = await form.validateFields(),
        {action, row} = task;
      const payload = ['receive', 'difference'].includes(action)
        ? {
            document: row.document,
            line: row.line,
            requestId: task.requestId,
            version: task.version,
            ...v,
            date: v.date?.format('YYYY-MM-DD')
          }
        : {id: row.id, version: task.version, reason: v.reason};
      const ok = await transact(s => {
        try {
          return transferAction(s, action, payload, user);
        } catch (e) {
          setError(e.message);
          throw e;
        }
      }, action);
      if (ok) setTask(null);
    } catch (e) {
      if (e.message) setError(e.message);
    } finally {
      setBusy(false);
    }
  }
  const qty = (key, title) => ({title, dataIndex: key, align: 'right'});
  const amount = (key, title) => ({title, dataIndex: key, align: 'right', render: money});
  return (
    <section className="surface">
      <Title level={4}>在途与接收</Title>
      <Alert
        showIcon
        type="info"
        title="调出、接收分别记录"
        description="在途库存保留货权与价值，接收前不可领用。少收可继续分次签收，或登记差异并审核处理；仅全部数量去向明确后结清。"
      />
      <div className="filter-bar">
        <Input
          aria-label="调拨查询"
          allowClear
          placeholder="调拨单、来源批次、物料、目标库位或状态"
          value={query}
          onChange={e => setQuery(e.target.value)}
        />
        <span>{rows.length} 条明细</span>
        <Button
          disabled={!operationAllowed(user, 'export')}
          onClick={() => onExport?.({明细: rows, 差异: differences})}
        >
          导出结果
        </Button>
      </div>
      <Table
        {...table}
        dataSource={rows}
        columns={[
          {
            title: '调拨单',
            dataIndex: 'document',
            render: id => (
              <Button type="link" onClick={() => navigate('MOV', 'D', id)}>
                {id}
              </Button>
            )
          },
          {title: '来源批次', dataIndex: 'batch'},
          {title: '物料', dataIndex: 'item'},
          {title: '调拨用途', dataIndex: 'mode'},
          {title: '调入库位', dataIndex: 'destination'},
          qty('qty', '已发 kg'),
          qty('received', '已收 kg'),
          qty('returned', '已退回 kg'),
          qty('loss', '已核准损失 kg'),
          qty('remaining', '在途 kg'),
          qty('pending', '差异占用 kg'),
          amount('value', '在途价值（元）'),
          {title: '状态', dataIndex: 'status', render: v => <Status value={v} />},
          {
            title: '操作',
            render: (_, r) => (
              <Space>
                <Button type="link" onClick={() => setSelected(r.id)}>
                  查看流转
                </Button>
                <Button
                  type="link"
                  disabled={!canExecute || !r.available || !!approverBlock(docApprovers(state.docs[r.document]), user)}
                  title={(canExecute && approverBlock(docApprovers(state.docs[r.document]), user)) || undefined}
                  onClick={() => open('receive', r)}
                >
                  确认接收
                </Button>
                <Button
                  type="link"
                  disabled={
                    !canAccess(user, [
                      ['roles', () => ['经办员', '执行员']],
                      ['operations', () => 'create']
                    ]) || !r.available
                  }
                  onClick={() => open('difference', r)}
                >
                  登记差异
                </Button>
              </Space>
            )
          }
        ]}
      />
      <Title level={5}>差异处理记录</Title>
      <Table
        {...table}
        dataSource={differences}
        columns={[
          {title: '申请单', dataIndex: 'id'},
          {title: '调拨来源', dataIndex: 'source'},
          {title: '日期', dataIndex: 'date'},
          {title: '处理方式', dataIndex: 'decision'},
          qty('qty', '数量 kg'),
          amount('value', '送审价值（元）'),
          {title: '依据', dataIndex: 'reason'},
          {title: '状态', dataIndex: 'status', render: v => <Status value={v} />},
          {
            title: '操作',
            render: (_, r) => (
              <Space>
                {r.status === '待审核' && (
                  <>
                    <Button
                      type="link"
                      disabled={!canReview || sameActor(r.maker, user.id)}
                      onClick={() => open('approve', r)}
                    >
                      审核差异
                    </Button>
                    <Button
                      type="link"
                      disabled={!canReview || sameActor(r.maker, user.id)}
                      onClick={() => open('reject', r)}
                    >
                      驳回
                    </Button>
                  </>
                )}
                {r.status === '已批准' &&
                  (canExecute && approverBlock(r.reviewer, user) ? (
                    <Text type="secondary">{approverBlock(r.reviewer, user)}</Text>
                  ) : (
                    <Button type="link" disabled={!canExecute} onClick={() => open('resolve', r)}>
                      处理差异
                    </Button>
                  ))}
                {['待审核', '已批准'].includes(r.status) && sameActor(r.maker, user.id) && (
                  <Button type="link" onClick={() => open('withdraw', r)}>
                    撤回
                  </Button>
                )}
              </Space>
            )
          }
        ]}
      />
      <Drawer title="调拨流转记录" open={!!current} onClose={() => setSelected(null)} size={tokens.overlay.wide}>
        {current && (
          <>
            <Descriptions
              column={{xs: 1, sm: 2}}
              items={[
                {key: 'source', label: '来源批次', children: current.batch},
                {key: 'transit', label: '在途批次', children: current.transitBatch},
                {key: 'from', label: '调出库位', children: current.location},
                {key: 'to', label: '调入库位', children: current.destination},
                {key: 'mode', label: '调拨用途', children: current.mode},
                {
                  key: 'range',
                  label: '发出批内范围',
                  children: (current.movedRanges || []).map(r => r.start + '—' + r.end + ' kg').join('、')
                },
                {key: 'date', label: '发出日期', children: current.date},
                {key: 'qty', label: '剩余在途', children: current.remaining + ' kg'},
                {key: 'cost', label: '在途价值', children: money(current.value) + ' 元'}
              ]}
            />
            <Title level={5}>分次接收</Title>
            <Table
              {...table}
              dataSource={receipts.map(r => ({
                ...r,
                quality: state.batches.find(b => b.id === r.batch)?.quality,
                available: inventoryStatus(
                  state,
                  state.batches.find(b => b.id === r.batch),
                  undefined,
                  r.date
                ).available
              }))}
              columns={[
                {title: '接收单', dataIndex: 'id'},
                {title: '日期', dataIndex: 'date'},
                {title: '入库批次', dataIndex: 'batch'},
                qty('qty', '实收 kg'),
                amount('cost', '接收价值（元）'),
                {title: '当前质量', dataIndex: 'quality'},
                qty('available', '当前可用 kg'),
                {title: '签收依据', dataIndex: 'reason'}
              ]}
            />
            <Title level={5}>差异去向</Title>
            <Table
              {...table}
              dataSource={differences
                .filter(r => r.source === current.document && r.line === current.line)
                .map(r => ({...r, target: r.result?.batch || '—'}))}
              columns={[
                {title: '申请单', dataIndex: 'id'},
                {title: '处理方式', dataIndex: 'decision'},
                {title: '承接批次', dataIndex: 'target'},
                qty('qty', '数量 kg'),
                amount('cost', '执行价值（元）'),
                {title: '状态', dataIndex: 'status'}
              ]}
            />
          </>
        )}
      </Drawer>
      <Modal
        forceRender
        title={names[task?.action]}
        open={!!task}
        onCancel={() => setTask(null)}
        onOk={apply}
        confirmLoading={busy}
        okText={names[task?.action] || '确认'}
        cancelText="取消"
      >
        {error && <Alert className="inline-error" type="error" showIcon title={error} />}
        {task && (
          <Descriptions
            column={1}
            items={[
              {key: 'source', label: '调拨单', children: task.row.document || task.row.source},
              {key: 'batch', label: '来源批次', children: task.row.batch},
              {
                key: 'qty',
                label: ['receive', 'difference'].includes(task.action) ? '可办理在途量' : '送审数量',
                children: (task.row.available ?? task.row.qty) + ' kg'
              },
              ...(!['receive', 'difference'].includes(task.action)
                ? [
                    {key: 'decision', label: '处理方式', children: task.row.decision},
                    {key: 'value', label: '送审价值', children: money(task.row.value) + ' 元'},
                    {key: 'date', label: '处理日期', children: task.row.date},
                    {key: 'reason', label: '原始依据', children: task.row.reason}
                  ]
                : [])
            ]}
          />
        )}
        <Form form={form} layout="vertical">
          {['receive', 'difference'].includes(task?.action) && (
            <>
              <Form.Item name="date" label="办理日期" rules={[{required: true, message: '请选择办理日期'}]}>
                <DatePicker className="full-control" format="YYYY-MM-DD" />
              </Form.Item>
              <Form.Item name="qty" label="本次数量 kg" rules={[{required: true, message: '请填写本次数量'}]}>
                <InputNumber className="full-control" precision={6} min={0} />
              </Form.Item>
              {task?.action === 'difference' && (
                <Form.Item name="decision" label="差异处理方式" rules={[{required: true}]}>
                  <Select options={['继续接收', '退回调出库', '确认短少损失'].map(value => ({value, label: value}))} />
                </Form.Item>
              )}
            </>
          )}
          <Form.Item
            name="reason"
            label={['receive', 'difference'].includes(task?.action) ? '签收或差异依据' : '办理意见'}
            rules={[{required: !['approve', 'resolve'].includes(task?.action), message: '请填写办理依据'}]}
          >
            <Input.TextArea rows={3} />
          </Form.Item>
        </Form>
      </Modal>
    </section>
  );
}
