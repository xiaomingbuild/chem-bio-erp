import {warehouseLocations} from './domain/warehouse-configuration.mjs';
import {approverBlock, canAccess, moduleAllowed, operationAllowed, recordAllowed} from './ui/access.mjs';

import OperationalReportsPanel from './OperationalReportsPanel.jsx';
import React, {useEffect, useState} from 'react';
import OtherStockPanel from './OtherStockPanel.jsx';
import InventoryImpairmentPanel from './InventoryImpairmentPanel.jsx';
import {useViewState} from './view-state.jsx';
import {
  Button,
  Space,
  Tabs,
  Form,
  Input,
  InputNumber,
  Select,
  Row,
  Col,
  Typography,
  Drawer,
  Descriptions,
  Divider,
  Alert,
  DatePicker
} from 'antd';
import dayjs from 'dayjs';
import {users} from './erp-store.mjs';
import {inventoryStatus, stockControl, stockAt, directReleaseBlock} from './domain/inventory.mjs';
import {releasedInQuarantine} from './domain/page-business-rules.mjs'; // WP-FIX UI-15

import {warehouseAction} from './domain/warehouse.mjs';
import {packageRules} from './domain/configuration.mjs';
import {tokens, Status} from '../../design-system/theme.jsx';
const {Text, Title} = Typography;
const uid = () => crypto.randomUUID();
const dateField = {key: 'date', label: '业务日期', type: 'date'},
  reasonField = {key: 'reason', label: '办理依据', type: 'text'};
export default function StockPanel({state, user, transact, setTask, onSource, navigate, Grid}) {
  const [keyword, setKeyword] = useViewState('STOCKOPS:keyword', ''),
    [selected, setSelected] = useState(null),
    [period, setPeriod] = useViewState('STOCKOPS:period', '2026-09'),
    [tab, setTab] = useViewState('STOCKOPS:tab', 'stock');
  const canControlStock = canAccess(user, [
    ['modules', () => 'STK'],
    ['operations', () => 'execute'],
    ['roles', () => ['执行员', '审核员']]
  ]);
  const canCreateTransform = canAccess(user, [
    ['modules', () => 'STK'],
    ['operations', () => 'create'],
    ['roles', () => ['经办员', '执行员']]
  ]);
  const sourceJob = new URLSearchParams(location.hash.split('?')[1] || '').get('source');
  useEffect(() => {
    if (sourceJob && state.stockTransformations?.some(r => r.id === sourceJob && recordAllowed(state, user, r))) {
      setSelected(sourceJob);
      setTab('transform');
    }
  }, [sourceJob]);
  const sourceBatch = new URLSearchParams(location.hash.split('?')[1] || '').get('batch');
  useEffect(() => {
    if (sourceBatch) {
      setKeyword(sourceBatch);
      setTab('stock');
    }
  }, [sourceBatch]);
  const record = state.stockTransformations?.find(r => r.id === selected && recordAllowed(state, user, r));
  const batches = state.batches.filter(
    b => recordAllowed(state, user, b) && (!keyword || [b.id, b.item, b.location].some(v => v?.includes(keyword)))
  );
  const openBatch = id => {
    setSelected(null);
    setKeyword(id);
    setTab('stock');
  };
  const transform = batch =>
    setTask({
      title: batch ? '申请拆包装' : '申请合批',
      values: {
        date: '2026-09-30',
        inputs: [{batch: batch?.id, qty: batch?.qty || 0}],
        outputs: [{batch: '', qty: batch?.qty || 0, location: batch?.location || '原料库 A-01'}]
      },
      fields: [dateField, {key: 'customer', label: '适用客户（有客户限制时填写）', required: false}, reasonField],
      description: batch
        ? '各目标批数量之和须等于来源数量。来源价值按基本数量分配，客户和有效期限制继续生效。'
        : '先合成一个中间批，再按需要拆成包装批；每步保留原批、目标批、数量和成本。',
      content: () => (
        <>
          <Text strong>来源批次</Text>
          <Form.List name="inputs">
            {(fields, {add, remove}) => (
              <>
                {fields.map(({key, name}) => (
                  <Row key={key} gutter={tokens.layout.gap}>
                    <Col span={15}>
                      <Form.Item name={[name, 'batch']} label="来源批次" rules={[{required: true}]}>
                        <Select
                          showSearch
                          optionFilterProp="label"
                          options={state.batches
                            .filter(b => b.qty > 0 && recordAllowed(state, user, b))
                            .map(b => ({value: b.id, label: b.id + ' · ' + b.item + ' · ' + b.qty + ' kg'}))}
                        />
                      </Form.Item>
                    </Col>
                    <Col span={7}>
                      <Form.Item name={[name, 'qty']} label="来源基本量 kg" rules={[{required: true}]}>
                        <InputNumber min={0} precision={6} />
                      </Form.Item>
                    </Col>
                    <Col span={2}>
                      {fields.length > 1 && (
                        <Button type="link" onClick={() => remove(name)}>
                          移除
                        </Button>
                      )}
                    </Col>
                  </Row>
                ))}
                {!batch && <Button onClick={() => add({qty: 0})}>增加来源批</Button>}
              </>
            )}
          </Form.List>
          <Text strong>目标批次</Text>
          <Form.List name="outputs">
            {(fields, {add, remove}) => (
              <>
                {fields.map(({key, name}) => (
                  <div key={key}>
                    <Row gutter={tokens.layout.gap}>
                      <Col span={14}>
                        <Form.Item name={[name, 'batch']} label="目标批号" rules={[{required: true}]}>
                          <Input />
                        </Form.Item>
                      </Col>
                      <Col span={10}>
                        <Form.Item name={[name, 'qty']} label="目标基本量 kg" rules={[{required: true}]}>
                          <InputNumber min={0} precision={6} />
                        </Form.Item>
                      </Col>
                    </Row>
                    <Form.Item noStyle shouldUpdate>
                      {form => (
                        <Form.Item name={[name, 'location']} label="目标库位" rules={[{required: true}]}>
                          <Select
                            options={warehouseLocations(
                              state,
                              state.batches.find(b => b.id === form.getFieldValue(['inputs', 0, 'batch']))?.org ||
                                state.organization,
                              form.getFieldValue('date') || '2026-09-30'
                            )
                              .filter(value => recordAllowed(state, user, {org: state.organization, location: value}))
                              .map(value => ({value, label: value}))}
                          />
                        </Form.Item>
                      )}
                    </Form.Item>
                    <Form.Item noStyle shouldUpdate>
                      {form => (
                        <Form.Item name={[name, 'packageSpec']} label="包装规格（留空为散装）">
                          <Select
                            allowClear
                            placeholder="散装或未包装"
                            options={(() => {
                              const source = state.batches.find(
                                b => b.id === form.getFieldValue(['inputs', 0, 'batch'])
                              );
                              return source
                                ? packageRules(
                                    state,
                                    source.item,
                                    form.getFieldValue('date') || '2026-09-30',
                                    source.org
                                  ).map(rule => ({
                                    value: rule.content.packageSpec,
                                    label:
                                      rule.content.packageSpec +
                                      ' · ' +
                                      rule.content.factor +
                                      ' kg/袋 · V' +
                                      rule.version
                                  }))
                                : [];
                            })()}
                          />
                        </Form.Item>
                      )}
                    </Form.Item>
                    {fields.length > 1 && <Button onClick={() => remove(name)}>移除此目标</Button>}
                  </div>
                ))}
                {batch && <Button onClick={() => add({qty: 0, location: batch.location})}>增加包装批</Button>}
              </>
            )}
          </Form.List>
        </>
      ),
      apply: (s, v) => warehouseAction(s, 'request', {...v, requestId: uid()}, user)
    });
  const reviewActions = r => (
    <>
      {r.status === '待审核' &&
        (canAccess(user, [
          ['roles', () => ['审核员']],
          ['modules', () => 'STK'],
          ['operations', () => 'approve']
        ]) ? (
          <>
            <Button
              type="primary"
              onClick={() => transact(s => warehouseAction(s, 'approve', {id: r.id}, user), 'approve')}
            >
              批准作业
            </Button>
            <Button
              onClick={() => {
                setSelected(null);
                setTask({
                  title: '驳回仓储作业',
                  fields: [reasonField],
                  apply: (s, v) => warehouseAction(s, 'reject', {id: r.id, ...v}, user)
                });
              }}
            >
              驳回
            </Button>
          </>
        ) : (
          <Text type="secondary">等待独立仓储审核人核对明细</Text>
        ))}
      {r.status === '已批准' && (
        <>
          {canAccess(user, [
            ['roles', () => ['执行员']],
            ['modules', () => 'STK'],
            ['operations', () => 'execute']
          ]) && !approverBlock(r.reviewer, user) ? (
            <Button
              type="primary"
              onClick={() => transact(s => warehouseAction(s, 'execute', {id: r.id}, user), 'execute')}
            >
              执行作业
            </Button>
          ) : (
            <Text type="secondary">
              {(user.role === '执行员' && approverBlock(r.reviewer, user)) || '等待仓库执行员办理'}
            </Text>
          )}
          {canAccess(user, [
            ['roles', () => ['审核员']],
            ['modules', () => 'STK'],
            ['operations', () => 'approve']
          ]) && (
            <Button
              onClick={() => {
                setSelected(null);
                setTask({
                  title: '作废已批准仓储作业 · ' + r.id,
                  fields: [reasonField],
                  description: '来源库存或包装规则变化后无法执行时，记录作废依据；需要重新申请并独立审核。',
                  apply: (s, v) => warehouseAction(s, 'cancel', {id: r.id, ...v}, user)
                });
              }}
            >
              作废并重办
            </Button>
          )}
        </>
      )}
      {r.status === '已作废' && <Text type="secondary">已作废；如需继续，请按当前来源库存重新申请</Text>}
    </>
  );
  return (
    <>
      <Space wrap className="inline-error">
        <Button onClick={() => navigate('RCV')}>采购实收</Button>
        <Button onClick={() => navigate('ISS')}>生产领退料</Button>
        <Button onClick={() => navigate('MOV')}>调拨作业</Button>
        <Button onClick={() => navigate('COUNT')}>盘点</Button>
        {canCreateTransform && <Button onClick={() => transform()}>申请合批</Button>}
      </Space>
      <div className="filter-bar">
        <Input
          aria-label="批次库存关键词"
          placeholder="批次、物料或库位"
          allowClear
          value={keyword}
          onChange={e => setKeyword(e.target.value)}
        />
      </div>
      <Tabs
        activeKey={tab}
        onChange={setTab}
        items={[
          {
            key: 'other',
            label: '其他收发',
            children: (
              <OtherStockPanel
                state={state}
                user={user}
                transact={transact}
                setTask={setTask}
                onSource={onSource}
                Grid={Grid}
              />
            )
          },
          {
            key: 'stock',
            label: '批次库存',
            children: (
              <Grid
                rows={batches.map(b => {
                  const status = inventoryStatus(state, b);
                  return {
                    ...b,
                    ...status,
                    stage: b.transit ? '调拨在途' : '在库',
                    restrictions: [...status.reasons, releasedInQuarantine(state, b)].filter(Boolean).join('；'),
                    packageVersionLabel: b.packageRule ? `V${b.packageVersion} · ${b.packageRule}` : '—',
                    cost: b.cost
                  };
                })}
                columns={[
                  ['id', '批次'],
                  ['item', '物料'],
                  ['location', '库位'],
                  ['owner', '货权'],
                  ['stage', '库存阶段'],
                  ['qty', '账面 kg', 'number'],
                  ['frozen', '冻结 kg', 'number'],
                  ['reserved', '预留 kg', 'number'],
                  ['available', '可用 kg', 'number'],
                  ['cost', '库存价值', 'money'],
                  ['quality', '质量状态', 'status'],
                  ['packageSpec', '包装规格'],
                  ['packageCount', '建批袋数', 'number'],
                  ['packageVersionLabel', '包装版本'],
                  ['customer', '限定客户'],
                  ['expires', '有效期'],
                  ['restrictions', '控制原因']
                ]}
                actions={b => (
                  <>
                    {canControlStock && (
                      <Button type="link" onClick={() => navigate('STK')}>
                        新建冻结单
                      </Button>
                    )}
                    {canCreateTransform && (
                      <Button type="link" disabled={b.transit || !b.available} onClick={() => transform(b)}>
                        拆包装
                      </Button>
                    )}
                    {canAccess(user, [
                      ['modules', () => 'TRACE'],
                      ['operations', () => 'read']
                    ]) && (
                      <Button
                        type="link"
                        onClick={() => {
                          location.hash = '/TRACE/Q?batch=' + encodeURIComponent(b.id);
                        }}
                      >
                        批次追溯
                      </Button>
                    )}
                    {state.docs[b.originReceipt] &&
                      canAccess(user, [
                        ['modules', () => 'RCV'],
                        ['operations', () => 'read']
                      ]) && (
                        <Button type="link" onClick={() => onSource(b.originReceipt)}>
                          来源收货单
                        </Button>
                      )}
                  </>
                )}
              />
            )
          },
          {
            key: 'holds',
            label: '冻结与解除记录',
            children: (
              <Grid
                rows={(state.holds || [])
                  .filter(h => batches.some(b => b.id === h.batch))
                  .map(h => ({...h, rangeLabel: (h.ranges || []).map(r => `${r.start}–${r.end}`).join('；') || '—'}))}
                columns={[
                  ['id', '控制编号'],
                  ['batch', '批次'],
                  ['reason', '控制原因'],
                  ['rangeLabel', '冻结范围 kg'],
                  ['qty', '覆盖量 kg', 'number'],
                  ['active', '仍然有效', 'boolean'],
                  ['parentHold', '继承来源'],
                  ['releaseReason', '解除依据']
                ]}
                actions={h =>
                  h.active &&
                  canControlStock &&
                  !directReleaseBlock(state, h, user) && (
                    <Button
                      type="link"
                      onClick={() =>
                        setTask({
                          title: '解除指定冻结 · ' + h.id,
                          fields: [reasonField],
                          apply: (s, v) => stockControl(s, {batch: h.batch, action: 'release', hold: h.id, ...v}, user)
                        })
                      }
                    >
                      解除这一项
                    </Button>
                  )
                }
              />
            )
          },
          {
            key: 'transform',
            label: '合批与拆包装',
            children: (
              <Grid
                rows={(state.stockTransformations || []).filter(r => recordAllowed(state, user, r))}
                columns={[
                  ['id', '作业编号'],
                  ['type', '作业类型'],
                  ['date', '日期'],
                  ['status', '状态', 'status']
                ]}
                actions={r => (
                  <Button type="link" onClick={() => setSelected(r.id)}>
                    查看与办理
                  </Button>
                )}
              />
            )
          },
          {
            key: 'historical',
            label: '期间收发存',
            children: (
              <>
                <div className="filter-bar">
                  <DatePicker
                    aria-label="库存截止期间"
                    picker="month"
                    value={dayjs(period + '-01')}
                    allowClear={false}
                    onChange={(_, v) => setPeriod(v)}
                  />
                  <Text>截至所选期间末 · 本法人 · 基本单位 kg · 金额 CNY</Text>
                </div>
                <Grid
                  rows={stockAt(state, period)
                    .filter(b => batches.some(v => v.id === b.id))
                    .map(b => {
                      const events = (state.stockValueChanges || []).filter(
                        e => e.batch === b.id && e.period === period
                      );
                      const incoming = events.filter(e => e.qty > 0).reduce((n, e) => n + e.qty, 0),
                        outgoing = -events.filter(e => e.qty < 0).reduce((n, e) => n + e.qty, 0),
                        value = events.reduce((n, e) => n + e.amount, 0);
                      return {
                        ...b,
                        incoming,
                        outgoing,
                        openingQty: b.qty - incoming + outgoing,
                        openingValue: b.cost - value,
                        value
                      };
                    })}
                  columns={[
                    ['id', '批次'],
                    ['item', '物料'],
                    ['openingQty', '期初 kg', 'number'],
                    ['incoming', '本期收入 kg', 'number'],
                    ['outgoing', '本期发出 kg', 'number'],
                    ['qty', '期末 kg', 'number'],
                    ['openingValue', '期初价值', 'money'],
                    ['value', '本期价值变动', 'money'],
                    ['cost', '期末价值', 'money']
                  ]}
                />
              </>
            )
          },
          {
            key: 'impairment',
            label: '存货跌价',
            children: (
              <InventoryImpairmentPanel state={state} user={user} transact={transact} setTask={setTask} Grid={Grid} />
            )
          },
          {
            key: 'reports',
            label: '出入库与产销统计',
            children: <OperationalReportsPanel state={state} user={user} Grid={Grid} onSource={onSource} />
          },
          {
            key: 'movements',
            label: '数量与价值变动',
            children: (
              <Grid
                rows={(state.stockValueChanges || []).filter(e => batches.some(b => b.id === e.batch))}
                columns={[
                  ['source', '来源', 'source'],
                  ['batch', '批次'],
                  ['period', '期间'],
                  ['qty', '基本数量变动 kg', 'number'],
                  ['amount', '价值变动', 'money']
                ]}
                onSource={onSource}
              />
            )
          }
        ]}
      />
      <Drawer
        title={record?.type + ' · ' + (record?.id || '')}
        open={!!record}
        onClose={() => setSelected(null)}
        size={tokens.overlay.wide}
      >
        {record && (
          <>
            <Descriptions
              column={{xs: 1, sm: 2}}
              items={[
                {key: 'status', label: '状态', children: <Status value={record.status} />},
                {key: 'date', label: '业务日期', children: record.date},
                {key: 'maker', label: '申请人', children: users.find(u => u.id === record.maker)?.name || record.maker},
                {
                  key: 'reviewer',
                  label: '审核人',
                  children: users.find(u => u.id === record.reviewer)?.name || '待审核'
                },
                {key: 'reason', label: '办理依据', children: record.payload.reason},
                {key: 'customer', label: '限定客户', children: record.payload.customer || '承接来源批限制'}
              ]}
            />
            <Title level={5}>来源批次与数量</Title>
            <Grid
              rows={(record.inputResults || record.payload.inputs).map((l, i) => ({
                ...l,
                id: String(i),
                location: state.batches.find(b => b.id === l.batch)?.location
              }))}
              columns={[
                ['batch', '来源批次'],
                ['location', '库位'],
                ['qty', '基本数量 kg', 'number'],
                ...(record.inputResults ? [['cost', '转出价值', 'money']] : [])
              ]}
              actions={r =>
                state.batches.some(b => b.id === r.batch && recordAllowed(state, user, b)) ? (
                  <Button type="link" onClick={() => openBatch(r.batch)}>
                    定位来源批
                  </Button>
                ) : null
              }
            />
            <Title level={5}>目标批次与数量</Title>
            <Grid
              rows={(record.outputResults || record.payload.outputs).map((l, i) => ({...l, id: String(i)}))}
              columns={[
                ['batch', '目标批次'],
                ['location', '库位'],
                ['qty', '基本数量 kg', 'number'],
                ['packageSpec', '包装规格'],
                ['packageCount', '产出袋数', 'number'],
                ['packageVersion', '包装版本'],
                ...(record.outputResults ? [['cost', '承接价值', 'money']] : [])
              ]}
              actions={r =>
                state.batches.some(b => b.id === r.batch && recordAllowed(state, user, b)) ? (
                  <>
                    <Button type="link" onClick={() => openBatch(r.batch)}>
                      定位目标批
                    </Button>
                    {canAccess(user, [
                      ['modules', () => 'TRACE'],
                      ['operations', () => 'read']
                    ]) && (
                      <Button type="link" onClick={() => navigate('TRACE', 'Q?batch=' + encodeURIComponent(r.batch))}>
                        查看来源谱系
                      </Button>
                    )}
                  </>
                ) : null
              }
            />
            <Alert
              showIcon
              type="info"
              title={
                record.status === '已执行'
                  ? '已按执行时的来源价值完成分配；可在数量与价值变动中核对。'
                  : '审核后，执行时会再次检查可用库存、质量和仓库授权。价值按执行时库存计价，数量不会因审核被提前扣减。'
              }
            />
            {record.reviewNote && <Alert showIcon type="warning" title={record.reviewNote} />}{' '}
            {record.cancelReason && <Alert showIcon type="warning" title={'作废依据：' + record.cancelReason} />}
            <Divider />
            <Space wrap>{reviewActions(record)}</Space>
          </>
        )}
      </Drawer>
    </>
  );
}
