import {canAccess, moduleAllowed, operationAllowed, recordAllowed} from './ui/access.mjs';
import React from 'react';
import {Alert, Button, Col, Form, Input, InputNumber, Row, Space, Typography} from 'antd';
import {deliveryBalances, salesAction} from './domain/sales.mjs';

import {tokens} from '../../design-system/theme.jsx';

const {Text} = Typography;
const dateField = {key: 'date', label: '签收日期', type: 'date'};
const requestId = () => `DELIVERY-${crypto.randomUUID()}`;

export default function DeliveryPanel({state, user, transact, setTask, onSource, navigate, Grid}) {
  const params = new URLSearchParams(location.hash.split('?')[1] || '');
  const sourceId = params.get('source');
  const candidate = state.docs[sourceId];
  const source = candidate?.code === 'SHIP' && recordAllowed(state, user, candidate) ? candidate : null;
  const canReadShipments = canAccess(user, [
    ['modules', () => 'SHIP'],
    ['operations', () => 'read']
  ]);
  const canRegister = canAccess(user, [
    ['modules', () => 'DELIVERY'],
    ['operations', () => 'execute'],
    ['roles', () => ['经办员', '执行员']]
  ]);
  const shipments = canReadShipments
    ? Object.values(state.docs)
        .filter(
          d =>
            d.code === 'SHIP' &&
            d.status === '已完成' &&
            recordAllowed(state, user, d) &&
            (!sourceId || d.id === sourceId)
        )
        .map(d => {
          const balances = deliveryBalances(state, d.id);
          return {
            ...d,
            customer: d.fields['客户'],
            remaining: balances.reduce((n, line) => n + line.remaining, 0),
            shipped: balances.reduce((n, line) => n + line.qty, 0),
            deliveryStatus: d.deliveryStatus || '待签收'
          };
        })
    : [];
  const receipts = (state.deliveries || [])
    .filter(row => recordAllowed(state, user, row) && (!sourceId || row.shipment === sourceId))
    .map(row => ({...row, quantity: (row.lines || []).reduce((n, line) => n + Number(line.qty || 0), 0)}));

  function register(d) {
    const available = deliveryBalances(state, d.id).filter(line => line.remaining > 0);
    const currentRequestId = requestId();
    setTask({
      title: '登记客户签收 · ' + d.id,
      values: {date: '2026-09-30', lines: available.map(line => ({sourceLine: line.id, qty: null}))},
      fields: [dateField, {key: 'evidence', label: '客户签收回执或依据', type: 'text'}],
      description: '按客户实际签收数量逐行登记；未签收余额保留，可再次办理。收入确认与开票由财务工作台承接。',
      content: () => (
        <Form.List name="lines">
          {fields =>
            fields.map(({key, name}) => {
              const row = available[name];
              return (
                <Row key={key} gutter={tokens.layout.gap} align="middle">
                  <Col span={14}>
                    <Text>
                      {row.item} · {row.batch} · 未签收 {row.remaining} kg
                    </Text>
                    <Form.Item hidden name={[name, 'sourceLine']}>
                      <Input />
                    </Form.Item>
                  </Col>
                  <Col span={10}>
                    <Form.Item
                      name={[name, 'qty']}
                      label="本次签收 kg"
                      rules={[{required: true, message: '请填写实际签收数量'}]}
                    >
                      <InputNumber min={0.000001} max={row.remaining} precision={6} />
                    </Form.Item>
                  </Col>
                </Row>
              );
            })
          }
        </Form.List>
      ),
      apply: (s, v) =>
        salesAction(
          s,
          'delivery',
          {...v, shipment: d.id, requestId: currentRequestId, lines: v.lines.filter(line => Number(line.qty) > 0)},
          user
        )
    });
  }

  return (
    <>
      {source && source.code === 'SHIP' && (
        <Alert
          className="inline-error"
          type="info"
          showIcon
          title={`来源销售出库：${source.id} · ${source.fields['客户'] || '客户未维护'}`}
          description="本页只登记客户实际收货事实；收入确认、开票和应收由财务岗位继续办理。"
        />
      )}
      {!canReadShipments ? (
        <Alert className="inline-error" type="warning" showIcon title="需要销售出库查询权限才能查看待签收单据。" />
      ) : (
        <>
          <Space wrap className="inline-error">
            <Button onClick={() => (source ? onSource(source.id) : navigate('SHIP'))}>
              {source ? '返回来源出库单' : '查看销售出库'}
            </Button>
            <Button
              disabled={
                !canAccess(user, [
                  ['modules', () => 'SALESFLOW'],
                  ['operations', () => 'read']
                ])
              }
              onClick={() => navigate('SALESFLOW', source ? 'L?source=' + encodeURIComponent(source.id) : 'L')}
            >
              查看收入与开票
            </Button>
            {source && <Button onClick={() => navigate('DELIVERY')}>查看全部交付</Button>}
          </Space>
          <Grid
            rows={shipments}
            columns={[
              ['id', '出库单', 'source'],
              ['customer', '客户'],
              ['date', '出库日期'],
              ['shipped', '已发货 kg', 'number'],
              ['remaining', '未签收 kg', 'number'],
              ['deliveryStatus', '交付状态', 'status']
            ]}
            onSource={onSource}
            actions={d =>
              d.remaining > 0 && canRegister ? (
                <Button type="link" onClick={() => register(d)}>
                  登记客户签收
                </Button>
              ) : d.remaining > 0 ? (
                <Text type="secondary">等待销售交付岗位办理</Text>
              ) : (
                <Text type="secondary">签收已完成</Text>
              )
            }
          />
          <Grid
            rows={receipts}
            columns={[
              ['id', '签收记录'],
              ['shipment', '出库来源', 'source'],
              ['customer', '客户'],
              ['date', '签收日期'],
              ['quantity', '签收数量 kg', 'number'],
              ['evidence', '签收依据']
            ]}
            onSource={onSource}
          />
        </>
      )}
    </>
  );
}
