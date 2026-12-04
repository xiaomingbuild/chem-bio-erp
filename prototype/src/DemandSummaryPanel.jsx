import {canAccess, moduleAllowed, operationAllowed} from './ui/access.mjs';
import React, {useMemo, useState} from 'react';
import {
  Alert,
  Button,
  Checkbox,
  Col,
  DatePicker,
  Descriptions,
  Input,
  InputNumber,
  Modal,
  Row,
  Select,
  Space,
  Table,
  Tooltip,
  Typography
} from 'antd';
import dayjs from 'dayjs';
import {tokens} from '../../design-system/theme.jsx';

import {openSalesDemand, demandPolicyNote} from './domain/demand.mjs';
import {createPlanFromDemand, options} from './erp-store.mjs';
const {Title, Text} = Typography;
const kg = value => Number(value || 0).toLocaleString('zh-CN', {maximumFractionDigits: 6}) + ' kg';
const DateValue = ({value, onChange, label}) => (
  <DatePicker
    aria-label={label}
    className="full-control"
    value={value ? dayjs(value) : null}
    onChange={(_, text) => onChange(text || '')}
  />
);
const blank = () => ({product: undefined, from: '', to: '', orders: {}, forecasts: [], requestId: crypto.randomUUID()});

// F-PLAN-N01: the planner summarises firm sales-order demand and forecasts into a net-demand plan draft. Forecast
// netting is enterprise policy not yet confirmed, so each forecast row states the quantity counted and why.
export default function DemandSummaryPanel({state, user, modules, transact, navigate}) {
  const [draft, setDraft] = useState(null),
    [error, setError] = useState('');
  const block =
    user.role !== '经办员'
      ? '需求汇总由计划员（经办员）建立计划草稿'
      : !canAccess(user, [
            ['modules', () => 'PLAN'],
            ['operations', () => 'create']
          ])
        ? '当前账号没有生产计划的新建权限'
        : !canAccess(user, [
              ['modules', () => 'SO'],
              ['operations', () => 'read']
            ])
          ? '当前岗位不能查询销售订单'
          : '';
  const ready = draft?.product && draft.from && draft.to;
  let open = [],
    openError = '';
  try {
    if (ready)
      open = openSalesDemand(state, {org: state.organization, product: draft.product, from: draft.from, to: draft.to});
  } catch (e) {
    openError = e.message;
  }
  const key = row => row.order + '|' + row.line;
  const firmQty = open.reduce(
    (n, row) => n + (draft?.orders[key(row)]?.selected ? Number(draft.orders[key(row)].qty || 0) : 0),
    0
  );
  const counted = (draft?.forecasts || []).reduce(
    (n, row) =>
      n + (Number.isFinite(Number(row.counted)) && row.counted !== '' && row.counted != null ? Number(row.counted) : 0),
    0
  );
  const forecastQty = (draft?.forecasts || []).reduce((n, row) => n + Number(row.qty || 0), 0);
  const set = patch => setDraft(current => ({...current, ...patch}));
  const setOrder = (row, patch) =>
    setDraft(current => ({
      ...current,
      orders: {...current.orders, [key(row)]: {...(current.orders[key(row)] || {qty: row.open}), ...patch}}
    }));
  const setForecast = (index, patch) =>
    setDraft(current => ({
      ...current,
      forecasts: current.forecasts.map((row, i) => (i === index ? {...row, ...patch} : row))
    }));
  const products = useMemo(
    () => [
      ...new Set([
        ...(options['产品'] || []),
        ...state.published.filter(p => p.code === 'MD').map(p => p.fields['产品'])
      ])
    ],
    [state.published]
  );
  async function create() {
    const payload = {
      requestId: draft.requestId,
      product: draft.product,
      from: draft.from,
      to: draft.to,
      orders: open
        .filter(row => draft.orders[key(row)]?.selected)
        .map(row => ({order: row.order, line: row.line, qty: draft.orders[key(row)].qty})),
      forecasts: draft.forecasts.map(({source, qty, counted, basis}) => ({source, qty, counted, basis}))
    };
    let created, failure;
    const ok = await transact(s => {
      try {
        const result = createPlanFromDemand(s, modules, payload, user);
        created = result.id;
        return result.s;
      } catch (e) {
        failure = e.message;
        throw e;
      }
    }, 'createPlanFromDemand');
    if (ok) {
      setDraft(null);
      navigate('PLAN', 'C', created);
    } else setError(failure || '未建立计划草稿，输入已保留');
  }
  return (
    <>
      {block ? (
        <Tooltip title={block}>
          <span style={{display: 'inline-flex'}}>
            <Button disabled>需求汇总</Button>
          </span>
        </Tooltip>
      ) : (
        <Button
          onClick={() => {
            setError('');
            setDraft(blank());
          }}
        >
          需求汇总
        </Button>
      )}
      <Modal
        className="business-operation-modal"
        centered
        title="需求汇总"
        open={!!draft}
        onCancel={() => setDraft(null)}
        okText="建立计划草稿"
        cancelText="取消"
        width={tokens.overlay.document}
        onOk={create}
      >
        {error && <Alert className="inline-error" type="error" showIcon title={error} />}
        <Alert
          className="inline-error"
          showIcon
          type="warning"
          title="预测抵消口径待企业确认"
          description={demandPolicyNote}
        />
        {draft && (
          <>
            <Row gutter={[tokens.layout.gap, tokens.layout.gap]}>
              <Col xs={24} sm={8}>
                <Text strong>需求产品</Text>
                <Select
                  aria-label="需求产品"
                  className="full-control"
                  showSearch
                  placeholder="请选择"
                  value={draft.product}
                  options={products.map(value => ({value, label: value}))}
                  onChange={product => set({product, orders: {}})}
                />
              </Col>
              <Col xs={24} sm={8}>
                <Text strong>需求区间开始</Text>
                <DateValue label="需求区间开始" value={draft.from} onChange={from => set({from, orders: {}})} />
              </Col>
              <Col xs={24} sm={8}>
                <Text strong>需求区间结束</Text>
                <DateValue label="需求区间结束" value={draft.to} onChange={to => set({to, orders: {}})} />
              </Col>
            </Row>
            <Title level={5}>确定需求（已批准销售订单未计划余额）</Title>
            {openError && <Alert className="inline-error" type="error" showIcon title={openError} />}
            <Table
              size="small"
              rowKey={key}
              pagination={false}
              scroll={{x: 'max-content'}}
              dataSource={open}
              locale={{emptyText: ready ? '区间内没有未计划的销售订单需求' : '请先选择产品和需求区间'}}
              columns={[
                {
                  title: '计入',
                  width: tokens.columns.rowNumber,
                  render: (_, row) => (
                    <Checkbox
                      aria-label={'计入 ' + row.order + ' ' + row.line}
                      checked={!!draft.orders[key(row)]?.selected}
                      onChange={event => setOrder(row, {selected: event.target.checked})}
                    />
                  )
                },
                {title: '销售订单', dataIndex: 'order', width: tokens.columns.document},
                {title: '行', dataIndex: 'line', width: tokens.columns.rowNumber},
                {title: '客户', dataIndex: 'customer', width: tokens.columns.businessObject},
                {title: '交货日期', dataIndex: 'due', width: tokens.columns.date},
                {title: '订单量', align: 'right', width: tokens.columns.value, render: (_, row) => kg(row.ordered)},
                {title: '已出库', align: 'right', width: tokens.columns.value, render: (_, row) => kg(row.shipped)},
                {
                  title: '其他计划已占用',
                  align: 'right',
                  width: tokens.columns.value,
                  render: (_, row) => kg(row.planned)
                },
                {title: '未计划余额', align: 'right', width: tokens.columns.value, render: (_, row) => kg(row.open)},
                {
                  title: '本次计入 kg',
                  width: tokens.columns.value,
                  render: (_, row) => (
                    <InputNumber
                      aria-label={'本次计入 ' + row.order + ' ' + row.line}
                      className="full-control"
                      min={0}
                      max={row.open}
                      precision={6}
                      disabled={!draft.orders[key(row)]?.selected}
                      value={draft.orders[key(row)]?.qty ?? row.open}
                      onChange={qty => setOrder(row, {qty})}
                    />
                  )
                }
              ]}
            />
            <div className="section-title">
              <Title level={5}>预测（计划员录入）</Title>
              <Button
                onClick={() =>
                  set({
                    forecasts: [
                      ...draft.forecasts,
                      {key: crypto.randomUUID(), source: '', qty: null, counted: null, basis: ''}
                    ]
                  })
                }
              >
                添加预测
              </Button>
            </div>
            <Table
              size="small"
              rowKey="key"
              pagination={false}
              scroll={{x: 'max-content'}}
              dataSource={draft.forecasts}
              locale={{emptyText: '未录入预测'}}
              columns={[
                {
                  title: '预测来源',
                  width: tokens.columns.document,
                  render: (_, row, index) => (
                    <Input
                      aria-label={'预测来源 第' + (index + 1) + '行'}
                      value={row.source}
                      onChange={event => setForecast(index, {source: event.target.value})}
                    />
                  )
                },
                {
                  title: '预测数量 kg',
                  width: tokens.columns.value,
                  render: (_, row, index) => (
                    <InputNumber
                      aria-label={'预测数量 第' + (index + 1) + '行'}
                      className="full-control"
                      min={0}
                      precision={6}
                      value={row.qty}
                      onChange={qty => setForecast(index, {qty})}
                    />
                  )
                },
                {
                  title: '计入净需求 kg',
                  width: tokens.columns.value,
                  render: (_, row, index) => (
                    <InputNumber
                      aria-label={'计入净需求 第' + (index + 1) + '行'}
                      className="full-control"
                      min={0}
                      precision={6}
                      placeholder="须填写"
                      value={row.counted}
                      onChange={value => setForecast(index, {counted: value})}
                    />
                  )
                },
                {
                  title: '计入依据',
                  width: tokens.columns.narrative,
                  render: (_, row, index) => (
                    <Input.TextArea
                      aria-label={'计入依据 第' + (index + 1) + '行'}
                      autoSize={{minRows: 1, maxRows: 3}}
                      value={row.basis}
                      onChange={event => setForecast(index, {basis: event.target.value})}
                    />
                  )
                },
                {
                  title: '',
                  width: tokens.columns.removeAction,
                  render: (_, row, index) => (
                    <Button
                      type="text"
                      danger
                      onClick={() => set({forecasts: draft.forecasts.filter((_, i) => i !== index)})}
                    >
                      删除
                    </Button>
                  )
                }
              ]}
            />
            <Descriptions
              column={{xs: 1, sm: 2, lg: 4}}
              items={[
                {key: 'firm', label: '确定需求合计', children: kg(firmQty)},
                {key: 'forecast', label: '预测数量合计', children: kg(forecastQty)},
                {key: 'counted', label: '计入预测合计', children: kg(counted)},
                {key: 'net', label: '净需求（建立计划数量）', children: kg(firmQty + counted)}
              ]}
            />
            <Text type="secondary">
              建立后可在计划草稿中调整计划数量和交期；所选订单行与计入的预测随草稿占用，草稿取消后释放，提交与审核时重新核对未计划余额。
            </Text>
          </>
        )}
      </Modal>
    </>
  );
}
// F-PLAN-N01: the demand a plan draft was built from, read-only on the plan.
export function DemandSourcePanel({document: d, navigate}) {
  const snapshot = d?.demandSnapshot;
  if (!snapshot) return null;
  const rows = [
    ...snapshot.firm.map(row => ({
      key: row.order + '|' + row.line,
      kind: '销售订单',
      source: row.order + ' · ' + row.line,
      party: row.customer,
      due: row.due,
      qty: row.qty,
      counted: row.qty,
      basis: '确定订单'
    })),
    ...snapshot.forecast.map(row => ({
      key: 'F|' + row.source,
      kind: '预测',
      source: row.source,
      party: '—',
      due: '—',
      qty: row.qty,
      counted: row.counted,
      basis: row.basis
    }))
  ];
  return (
    <section className="surface">
      <Title level={5}>需求来源（需求汇总快照）</Title>
      <Descriptions
        column={{xs: 1, sm: 2, lg: 4}}
        items={[
          {key: 'number', label: '汇总快照', children: snapshot.number},
          {key: 'range', label: '需求区间', children: snapshot.from + ' 至 ' + snapshot.to},
          {key: 'product', label: '产品', children: snapshot.product},
          {key: 'net', label: '汇总净需求', children: kg(snapshot.net)},
          {key: 'firm', label: '确定需求', children: kg(snapshot.firmQty)},
          {key: 'forecast', label: '预测 / 计入', children: kg(snapshot.forecastQty) + ' / ' + kg(snapshot.countedQty)},
          {key: 'plan', label: '当前计划数量', children: kg(d.fields['计划数量'])},
          {key: 'policy', label: '口径', children: snapshot.policy}
        ]}
      />
      <Table
        size="small"
        rowKey="key"
        pagination={false}
        scroll={{x: 'max-content'}}
        dataSource={rows}
        columns={[
          {title: '类别', dataIndex: 'kind', width: tokens.columns.status},
          {
            title: '来源',
            dataIndex: 'source',
            width: tokens.columns.document,
            render: (value, row) =>
              row.kind === '销售订单' ? (
                <Button type="link" onClick={() => navigate('SO', 'D', value.split(' · ')[0])}>
                  {value}
                </Button>
              ) : (
                value
              )
          },
          {title: '客户', dataIndex: 'party', width: tokens.columns.businessObject},
          {title: '交货日期', dataIndex: 'due', width: tokens.columns.date},
          {title: '数量', align: 'right', width: tokens.columns.value, render: (_, row) => kg(row.qty)},
          {title: '计入', align: 'right', width: tokens.columns.value, render: (_, row) => kg(row.counted)},
          {title: '依据', dataIndex: 'basis', width: tokens.columns.narrative}
        ]}
      />
    </section>
  );
}
