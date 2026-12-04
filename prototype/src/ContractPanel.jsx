import {approverBlock, canAccess, moduleAllowed, operationAllowed, sameActor} from './ui/access.mjs';

import {tokens} from '../../design-system/theme.jsx';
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
  Tabs,
  Typography
} from 'antd';
import dayjs from 'dayjs';
import {Status} from '../../design-system/theme.jsx';
import {useViewState} from './view-state.jsx';
import {
  contractAction,
  contractBalances,
  contractOrders,
  contractOrderPatch,
  contractStatus,
  contractEvidence
} from './domain/contracts.mjs';
import {createContractOrder} from './erp-store.mjs';

import modules from './modules.json';
const {Title, Text} = Typography;
const money = n => (Number(n || 0) / 100).toLocaleString('zh-CN', {minimumFractionDigits: 2, maximumFractionDigits: 2});
const table = {
  size: 'small',
  rowKey: 'id',
  scroll: {x: 'max-content'},
  pagination: {pageSize: 10, showSizeChanger: true},
  locale: {emptyText: <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="暂无对应记录" />}
};
const names = {
  order: '从合同下单',
  amend: '起草补充协议',
  stop: '申请终止合同',
  approveStop: '批准终止申请',
  rejectStop: '驳回终止申请',
  withdrawStop: '撤回终止申请',
  executeStop: '执行合同终止'
};
export function ContractPanel({state, user, transact, document, navigate, onExport}) {
  const [query, setQuery] = useViewState('CTR:query', ''),
    [direction, setDirection] = useViewState('CTR:direction', '全部'),
    [on, setOn] = useViewState('CTR:date', state.accessDate || '2026-09-30'),
    [selected, setSelected] = useState(null),
    [task, setTask] = useState(null),
    [error, setError] = useState(''),
    [busy, setBusy] = useState(false),
    [form] = Form.useForm();
  const all = state.contracts || [],
    rows = all.filter(
      r =>
        (!document || r.id === document) &&
        (direction === '全部' || document || r.direction === direction) &&
        (!query || document || [r.number, r.name, r.party].join(' ').includes(query))
    ),
    current = all.find(r => r.id === selected),
    stops = (state.contractStops || []).filter(r => rows.some(v => v.key === r.key));
  const can = (role, action, code = 'CTR') =>
    canAccess(user, [
      ['roles', () => [role]],
      ['operations', () => action],
      ['modules', () => code]
    ]);
  function open(action, r, request) {
    setError('');
    setTask({action, r, request, requestId: crypto.randomUUID()});
    form.resetFields();
    const date = on < r.effective ? r.effective : on;
    const values = {date: dayjs(date), effective: dayjs(date), market: ''};
    if (action === 'order') {
      try {
        const patch = contractOrderPatch(state, r.id, r.direction === '采购' ? 'PO' : 'SO', date);
        values.quantities = Object.fromEntries(patch.lines.map(l => [l.contractLine, l.qty]));
      } catch (e) {
        setError(e.message);
        values.quantities = {};
      }
    }
    form.setFieldsValue(values);
  }
  async function apply() {
    setBusy(true);
    setError('');
    try {
      const v = await form.validateFields(),
        {action, r, request} = task;
      let result;
      const ok = await transact(
        s => {
          try {
            result =
              action === 'order'
                ? createContractOrder(
                    s,
                    modules,
                    r.id,
                    v.date.format('YYYY-MM-DD'),
                    v.quantities,
                    user,
                    task.requestId,
                    {market: v.market}
                  )
                : contractAction(
                    s,
                    action,
                    {
                      contract: r.id,
                      request: request?.id,
                      date: v.date?.format('YYYY-MM-DD'),
                      effective: v.effective?.format('YYYY-MM-DD'),
                      reason: v.reason
                    },
                    user
                  );
            return result.s;
          } catch (e) {
            setError(e.message);
            throw e;
          }
        },
        action === 'order' ? 'create' : action
      );
      if (ok) {
        setTask(null);
        if (result.id) navigate(action === 'order' ? (r.direction === '采购' ? 'PO' : 'SO') : 'CTR', 'C', result.id);
      }
    } catch (e) {
      if (e.message) setError(e.message);
    } finally {
      setBusy(false);
    }
  }
  const q = (key, title) => ({title, dataIndex: key, align: 'right'}),
    a = (key, title) => ({title, dataIndex: key, align: 'right', render: money});
  function balances(r) {
    return (
      <>
        <Text type="secondary">
          当前累计余额按合同币种 {r.currency} 的不含税金额控制；数量统一为
          kg。待审占用与已批准承接共同扣减可下单余额，实际收发与退货另列；退货保留原承接额，重新供货须另行承接。
        </Text>
        <Table
          {...table}
          dataSource={contractBalances(state, r)}
          columns={[
            {title: '合同行', dataIndex: 'id'},
            {title: '物料', dataIndex: 'item'},
            {title: '约定单位', dataIndex: 'unit'},
            q('qty', '约定原单位量'),
            {title: '单价', dataIndex: 'price', render: n => money(n * 100)},
            q('tax', '税率 %'),
            q('limitQty', '约定 kg'),
            a('limitAmount', '约定额度'),
            q('pendingQty', '待审占用 kg'),
            q('orderedQty', '已承接 kg'),
            q('remainingQty', '数量余额 kg'),
            a('remainingAmount', '额度余额'),
            q('toFulfillQty', '已承接待收发 kg'),
            q('fulfilledQty', '实际收发 kg'),
            q('returnedQty', '已退货 kg'),
            q('netFulfilledQty', '净收发 kg'),
            a('fulfilledAmount', '实际收发未税额')
          ]}
        />
      </>
    );
  }
  function actions(r) {
    const code = r.direction === '采购' ? 'PO' : 'SO',
      active = contractStatus(state, r, on) === '有效',
      latest = all.filter(x => x.key === r.key).every(x => x.version <= r.version),
      terminated = stops.some(x => x.key === r.key && x.status === '已执行');
    return (
      <Space wrap>
        <Button
          disabled={!active || !can('经办员', 'create', code) || !operationAllowed(user, 'read')}
          onClick={() => open('order', r)}
        >
          {r.direction === '采购' ? '创建采购订单' : '创建销售订单'}
        </Button>
        <Button disabled={!latest || terminated || !can('经办员', 'create')} onClick={() => open('amend', r)}>
          起草补充协议
        </Button>
        <Button
          disabled={
            terminated ||
            stops.some(x => x.key === r.key && ['待审核', '已批准'].includes(x.status)) ||
            !can('经办员', 'create')
          }
          onClick={() => open('stop', r)}
        >
          申请终止
        </Button>
      </Space>
    );
  }
  function details(r) {
    const orders = contractOrders(state, r.key),
      evidence = contractEvidence(state, r.key);
    const source = (id, code) =>
      state.docs[id] ? (
        <Button type="link" onClick={() => navigate(code || state.docs[id].code, 'D', id)}>
          {id}
        </Button>
      ) : (
        id
      );
    return (
      <>
        <Descriptions
          column={{xs: 1, sm: 2}}
          items={[
            {key: 'name', label: '合同', children: r.number + ' · ' + r.name},
            {key: 'version', label: '签署版本', children: 'V' + r.version},
            {key: 'party', label: '签约客商', children: r.party},
            {key: 'status', label: '适用状态', children: <Status value={contractStatus(state, r, on)} />},
            {key: 'time', label: '有效区间', children: r.effective + ' 至 ' + r.expires},
            {key: 'control', label: '额度控制', children: r.control},
            {key: 'payment', label: '付款条件', children: r.terms.payment},
            {key: 'quality', label: '质价条款', children: r.terms.quality},
            {key: 'purpose', label: '用途', children: r.terms.purpose},
            {key: 'sign', label: '签署依据', children: r.signatures.evidence},
            {key: 'ours', label: '本方签署', children: r.signatures.ours},
            {key: 'theirs', label: '对方签署', children: r.signatures.theirs}
          ]}
        />
        <div className="note-files">
          <Text type="secondary">签署附件</Text>
          {r.signatures.attachments?.length ? (
            r.signatures.attachments.map(x => (
              <div className="attachment" key={x.id}>
                <a href={x.data} download={x.name}>
                  {x.name}
                </a>
              </div>
            ))
          ) : (
            <Text type="secondary">未附文件，签署依据见上方记录</Text>
          )}
        </div>
        {actions(r)}
        <Title level={5}>合同余额与实际履约</Title>
        {balances(r)}
        <Title level={5}>相关版本</Title>
        <Space wrap>
          {all
            .filter(x => x.key === r.key)
            .map(x => (
              <Button key={x.id} onClick={() => navigate('CTR', 'D', x.id)}>
                {'V' + x.version + ' · ' + x.effective}
              </Button>
            ))}
        </Space>
        <Title level={5}>承接订单</Title>
        <Table
          {...table}
          dataSource={orders}
          columns={[
            {
              title: '订单',
              dataIndex: 'id',
              render: (id, o) => (
                <Button type="link" onClick={() => navigate(o.code, 'D', id)}>
                  {id}
                </Button>
              )
            },
            {title: '日期', dataIndex: 'date'},
            {title: '引用版本', render: (_, o) => 'V' + all.find(x => x.id === o.fields.合同版本)?.version},
            {title: '状态', dataIndex: 'status', render: v => <Status value={v} />},
            {title: '执行情况', dataIndex: 'execution'}
          ]}
        />
        <Title level={5}>实际履约与财务记录</Title>
        <Text type="secondary">下列金额为本位币 CNY；发票按本合同来源行显示，资金显示本合同订单分配和应收核销。</Text>
        {!!evidence.moneyDifferences.length && (
          <>
            <Alert
              type="warning"
              showIcon
              title="出库与签收金额待核对"
              description="以下行已全部签收，原出库金额与实际签收金额存在差异。请核对原合同及签收依据；开票承接实际签收和已确认收入，历史原额与差异继续保留。"
            />
            <Table
              {...table}
              dataSource={evidence.moneyDifferences}
              columns={[
                {title: '出库单', dataIndex: 'source', render: id => source(id)},
                {title: '来源行', dataIndex: 'line'},
                q('qty', '已签收 kg'),
                a('sourceNet', '原出库金额'),
                a('deliveryNet', '实际签收金额'),
                a('difference', '待核对差额')
              ]}
            />
          </>
        )}
        <Tabs
          items={[
            {
              key: 'physical',
              label: '实际收发与退货',
              children: (
                <>
                  <Table
                    {...table}
                    dataSource={evidence.physical}
                    columns={[
                      {title: '单据', dataIndex: 'source', render: id => source(id)},
                      {title: '订单', dataIndex: 'order', render: id => source(id)},
                      {title: '日期', dataIndex: 'date'},
                      {title: '物料', dataIndex: 'item'},
                      q('qty', '收发 kg'),
                      a('net', '未税金额')
                    ]}
                  />
                  <Table
                    {...table}
                    dataSource={evidence.returns}
                    columns={[
                      {title: '退货单', dataIndex: 'source', render: id => source(id)},
                      {title: '原收发单', dataIndex: 'origin', render: id => source(id)},
                      {title: '日期', dataIndex: 'date'},
                      {title: '类型', dataIndex: 'type'},
                      q('qty', '退货 kg')
                    ]}
                  />
                </>
              )
            },
            {
              key: 'delivery',
              label: '交付记录',
              children: (
                <Table
                  {...table}
                  dataSource={evidence.deliveries}
                  columns={[
                    {title: '交付单', dataIndex: 'id'},
                    {title: '发货单', dataIndex: 'shipment', render: id => source(id)},
                    {title: '签收日期', dataIndex: 'date'},
                    q('qty', '签收 kg'),
                    a('net', '交付未税额'),
                    {title: '签收依据', dataIndex: 'evidence'}
                  ]}
                />
              )
            },
            {
              key: 'invoice',
              label: '开票与匹配',
              children: (
                <>
                  <Button onClick={() => navigate(r.direction === '采购' ? 'INVMATCH' : 'SALESFLOW')}>
                    办理开票与匹配
                  </Button>
                  <Table
                    {...table}
                    dataSource={evidence.invoices}
                    columns={[
                      {title: '发票号', dataIndex: 'number'},
                      {title: '类型', dataIndex: 'type'},
                      {title: '来源', dataIndex: 'source', render: id => source(id)},
                      {title: '日期', dataIndex: 'date'},
                      q('qty', '开票/匹配 kg'),
                      a('net', '原未税额'),
                      a('tax', '原税额'),
                      a('creditNet', '已红冲未税额')
                    ]}
                  />
                </>
              )
            },
            {
              key: 'receivable',
              label: '收入与应收',
              children: (
                <Table
                  {...table}
                  dataSource={evidence.receivables}
                  columns={[
                    {title: '来源', dataIndex: 'source', render: id => source(id)},
                    {title: '日期', dataIndex: 'date'},
                    {title: '收款权', dataIndex: 'type'},
                    a('netAmount', '原确认收入'),
                    a('reversedNet', '已调整收入'),
                    a('amount', '当前应收原额'),
                    a('open', '未清金额')
                  ]}
                />
              )
            },
            {
              key: 'cash',
              label: '到账分配与核销',
              children: (
                <>
                  <Button onClick={() => navigate('FUNDS')}>办理到账与核销</Button>
                  <Table
                    {...table}
                    dataSource={evidence.allocations}
                    columns={[
                      {title: '到账流水', dataIndex: 'fund'},
                      {title: '订单', dataIndex: 'order', render: id => source(id)},
                      {title: '到账日期', dataIndex: 'date'},
                      a('amount', '当前分配'),
                      a('used', '已用分配')
                    ]}
                  />
                  <Table
                    {...table}
                    dataSource={evidence.cashMatches}
                    columns={[
                      {title: '核销记录', dataIndex: 'id'},
                      {title: '到账流水', dataIndex: 'fund'},
                      {title: '应收项', dataIndex: 'receivable'},
                      {title: '日期', dataIndex: 'date'},
                      a('amount', '原核销额'),
                      a('reversed', '已撤销额'),
                      a('effectiveAmount', '有效核销额')
                    ]}
                  />
                </>
              )
            }
          ]}
        />
        {!!r.impact.length && (
          <>
            <Title level={5}>补充协议生效影响</Title>
            <Table
              {...table}
              rowKey="order"
              dataSource={r.impact}
              columns={[
                {title: '原订单', dataIndex: 'order'},
                {title: '原引用', dataIndex: 'version'},
                {title: '处理方式', dataIndex: 'handling'}
              ]}
            />
          </>
        )}
      </>
    );
  }
  return (
    <section className="surface">
      <Title level={4}>合同版本与履约</Title>
      <Alert
        showIcon
        type="info"
        title="签署版本与实际履约分别保留"
        description="合同批准后登记双方签署及依据。补充协议用于新版本条款，原订单继续引用批准版本；终止停止新增承接，已承接订单仍需履行或另行处理。"
      />
      <div className="filter-bar">
        {!document && (
          <>
            <Input
              aria-label="合同查询"
              allowClear
              placeholder="合同号、名称或客商"
              value={query}
              onChange={e => setQuery(e.target.value)}
            />
            <Select
              aria-label="合同方向筛选"
              value={direction}
              onChange={setDirection}
              options={['全部', '采购', '销售'].map(value => ({value, label: value}))}
            />
          </>
        )}
        <DatePicker
          aria-label="合同适用日期"
          allowClear={false}
          value={dayjs(on)}
          onChange={(_, text) => setOn(text)}
          format="YYYY-MM-DD"
        />
        <span>{rows.length} 个签署版本</span>
        <Button
          disabled={!operationAllowed(user, 'export')}
          onClick={() =>
            onExport?.({
              适用日期: on,
              版本: rows.map(r => ({...r, 适用状态: contractStatus(state, r, on), 余额: contractBalances(state, r)})),
              终止申请: stops
            })
          }
        >
          导出合同结果
        </Button>
      </div>
      {document && rows[0] ? (
        details(rows[0])
      ) : (
        <Table
          {...table}
          dataSource={rows}
          columns={[
            {title: '合同编号', dataIndex: 'number'},
            {title: '合同名称', dataIndex: 'name'},
            {title: '方向', dataIndex: 'direction'},
            {title: '客商', dataIndex: 'party'},
            {title: '版本', dataIndex: 'version', render: v => 'V' + v},
            {title: '生效日', dataIndex: 'effective'},
            {title: '到期日', dataIndex: 'expires'},
            {title: '状态', render: (_, r) => <Status value={contractStatus(state, r, on)} />},
            {
              title: '操作',
              render: (_, r) => (
                <Space wrap>
                  <Button type="link" onClick={() => setSelected(r.id)}>
                    查看履约
                  </Button>
                  <Button type="link" onClick={() => navigate('CTR', 'D', r.id)}>
                    签署单据
                  </Button>
                  {actions(r)}
                </Space>
              )
            }
          ]}
        />
      )}
      <Title level={5}>终止申请</Title>
      <Table
        {...table}
        dataSource={stops}
        columns={[
          {title: '申请', dataIndex: 'id'},
          {title: '终止日期', dataIndex: 'date'},
          {title: '依据', dataIndex: 'reason'},
          {title: '状态', dataIndex: 'status', render: v => <Status value={v} />},
          {title: '审核意见', dataIndex: 'reviewNote'},
          {title: '保留订单', render: (_, r) => r.openOrders?.join('、') || '—'},
          {
            title: '操作',
            render: (_, r) => {
              const v = all.find(x => x.id === r.source);
              return (
                <Space>
                  {r.status === '待审核' && (
                    <>
                      <Button
                        type="link"
                        disabled={!can('审核员', 'approve')}
                        onClick={() => open('approveStop', v, r)}
                      >
                        批准
                      </Button>
                      <Button type="link" disabled={!can('审核员', 'approve')} onClick={() => open('rejectStop', v, r)}>
                        驳回
                      </Button>
                    </>
                  )}
                  {r.status === '已批准' &&
                    (can('执行员', 'execute') && approverBlock(r.reviewer, user) ? (
                      <Text type="secondary">{approverBlock(r.reviewer, user)}</Text>
                    ) : (
                      <Button
                        type="link"
                        disabled={!can('执行员', 'execute')}
                        onClick={() => open('executeStop', v, r)}
                      >
                        执行终止
                      </Button>
                    ))}
                  {['待审核', '已批准'].includes(r.status) && sameActor(r.maker, user.id) && (
                    <Button type="link" onClick={() => open('withdrawStop', v, r)}>
                      撤回
                    </Button>
                  )}
                </Space>
              );
            }
          }
        ]}
      />
      <Drawer title="合同履约详情" open={!!current} onClose={() => setSelected(null)} size={tokens.overlay.wide}>
        {current && details(current)}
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
        width={tokens.overlay.contract}
      >
        {error && <Alert className="inline-error" type="error" showIcon title={error} />}
        <Form form={form} layout="vertical">
          {task && (
            <Descriptions
              column={1}
              items={[
                {key: 'contract', label: '合同来源', children: task.r.number + ' V' + task.r.version},
                {key: 'party', label: '客商', children: task.r.party},
                ...(task.request
                  ? [
                      {key: 'date', label: '申请终止日', children: task.request.date},
                      {key: 'reason', label: '申请依据', children: task.request.reason}
                    ]
                  : [])
              ]}
            />
          )}
          {['order', 'amend', 'stop'].includes(task?.action) && (
            <Form.Item name="date" label={task.action === 'stop' ? '终止日期' : '业务日期'} rules={[{required: true}]}>
              <DatePicker className="full-control" format="YYYY-MM-DD" />
            </Form.Item>
          )}
          {task?.action === 'amend' && (
            <Form.Item name="effective" label="补充协议生效日期" rules={[{required: true}]}>
              <DatePicker className="full-control" format="YYYY-MM-DD" />
            </Form.Item>
          )}
          {task?.action === 'order' && (
            <>
              <Form.Item
                name="market"
                label={task.r.direction === '采购' ? '适用市场' : '目标市场'}
                rules={[{required: true, message: '合同未约定市场，请明确本次订单市场'}]}
              >
                <Input placeholder="例如：国内" />
              </Form.Item>
              {task.r.lines.map(l => (
                <Form.Item
                  key={l.id}
                  name={['quantities', l.id]}
                  label={l.item + ' · ' + l.id + ' · 下单数量 ' + l.unit}
                >
                  <InputNumber className="full-control" min={0} precision={6} aria-label={'合同下单数量 ' + l.id} />
                </Form.Item>
              ))}
              <Text type="secondary">
                市场在本次订单明确并重新核对客商范围；提交时按全部待审及已批准订单核对合同额度。
              </Text>
            </>
          )}
          {task?.action !== 'order' && (
            <Form.Item
              name="reason"
              label="办理依据"
              rules={[{required: !['approveStop', 'executeStop'].includes(task?.action)}]}
            >
              <Input.TextArea rows={3} />
            </Form.Item>
          )}
        </Form>
      </Modal>
    </section>
  );
}
