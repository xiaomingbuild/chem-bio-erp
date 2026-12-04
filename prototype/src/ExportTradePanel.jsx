import {approverBlock, canAccess, docApprovers, moduleAllowed, operationAllowed, sameActor} from './ui/access.mjs';
import React, {useState} from 'react';
import {
  Alert,
  Button,
  DatePicker,
  Descriptions,
  Input,
  InputNumber,
  Modal,
  Select,
  Space,
  Table,
  Typography
} from 'antd';
import dayjs from 'dayjs';
import {Status, tokens} from '../../design-system/theme.jsx';

import {
  exportAction,
  exportChannel,
  declarationOutcomes,
  customsResults,
  evidenceTypes,
  controlDecisions,
  collectionOutcomes,
  controlPolicyNote,
  fxPolicyNote,
  customsRelease,
  exportDeliveryBlock,
  exportShipments,
  shipmentBillBalance,
  exportCollectionSummary
} from './domain/export-trade.mjs';
import {users} from './erp-store.mjs';
const {Title, Text} = Typography;
const person = id => users.find(user => user.id === id)?.name || id || '—';
const money = n => (Number(n || 0) / 100).toLocaleString('zh-CN', {minimumFractionDigits: 2, maximumFractionDigits: 2});

function Field({field, value, onChange}) {
  if (field.type === 'select')
    return (
      <Select
        aria-label={field.label}
        className="full-control"
        placeholder="请选择"
        value={value}
        options={field.options}
        onChange={onChange}
      />
    );
  if (field.type === 'date')
    return (
      <DatePicker
        aria-label={field.label}
        className="full-control"
        value={value ? dayjs(value) : null}
        onChange={(_, text) => onChange(text || '')}
      />
    );
  if (field.type === 'number')
    return (
      <InputNumber
        aria-label={field.label}
        className="full-control"
        min={0}
        precision={field.precision ?? 2}
        value={value}
        onChange={onChange}
      />
    );
  if (field.type === 'textarea')
    return (
      <Input.TextArea
        aria-label={field.label}
        rows={3}
        value={value}
        onChange={event => onChange(event.target.value)}
      />
    );
  return <Input aria-label={field.label} value={value} onChange={event => onChange(event.target.value)} />;
}

// F-EXPORT-N05 / F-EXPORT-N06: simulated customs and carrier receipts on the approved export, then the finance
// control-transfer assessment and simulated foreign-currency collection after the export delivery is confirmed.
export default function ExportTradePanel({state, user, document: d, transact, navigate}) {
  const [task, setTask] = useState(null),
    [error, setError] = useState('');
  const record = d.exportLogistics || {declarations: [], bills: []},
    release = customsRelease(d);
  const traderBlock =
    user.role !== '执行员'
      ? '报关与物流回执由外贸执行岗位（执行员）登记'
      : !canAccess(user, [
            ['operations', () => 'execute'],
            ['modules', () => 'EXPORT']
          ])
        ? '当前授权不允许登记回执'
        : approverBlock(docApprovers(d), user) || (d.status !== '已批准' ? '出口业务已确认交付或尚未批准' : '');
  const financeBlock =
    user.role !== '记账员'
      ? '控制权评估与收结汇由财务复核人（记账员）办理'
      : !canAccess(user, [
            ['operations', () => 'post'],
            ['modules', () => 'EXPORT']
          ])
        ? '当前授权不允许财务复核'
        : sameActor(user.id, d.maker)
          ? '出口业务经办人不能评估本人出口业务'
          : approverBlock(docApprovers(d), user) || '';
  const active = record.declarations.find(row => ['处理中', '结果未知', '发送失败', '已放行'].includes(row.status));
  const shipments = exportShipments(state, d).map(shipment => ({
    id: shipment.id,
    date: shipment.date,
    ...shipmentBillBalance(state, shipment)
  }));
  const today = state.accessDate || d.date;
  const open = (action, title, fields, fixed = {}, initial = {}) => {
    setError('');
    setTask({action, title, fields, fixed: {requestId: crypto.randomUUID(), ...fixed}, values: initial});
  };
  async function submit() {
    let failure;
    const payload = {id: d.id, version: d.version, ...task.fixed, ...task.values};
    const ok = await transact(s => {
      try {
        return exportAction(s, task.action, payload, user);
      } catch (e) {
        failure = e.message;
        throw e;
      }
    }, task.action);
    if (ok) {
      setTask(null);
      setError('');
    } else setError(failure || '办理未完成，输入已保留');
  }
  const summary = exportCollectionSummary(state, d),
    assessment = d.controlAssessment;
  const deliveries = (state.deliveries || []).filter(row => row.order === d.fields['订单'] && row.org === d.org);
  const deliveryBlock = d.status === '已批准' ? exportDeliveryBlock(state, d) : '';
  return (
    <section className="surface">
      <Title level={5}>报关与物流回执</Title>
      <Alert
        className="inline-error"
        showIcon
        type="info"
        title="海关、承运人与银行均为原型模拟"
        description={exportChannel + '。结果未知时只能查询原事件；发送失败按原事件重试；退单后另行申报。'}
      />
      {error && !task && <Alert className="inline-error" type="error" showIcon title={error} />}
      {deliveryBlock && (
        <Alert className="inline-error" showIcon type="warning" title={'确认出口交付前须完成：' + deliveryBlock} />
      )}
      <Table
        size="small"
        rowKey="eventId"
        pagination={false}
        scroll={{x: 'max-content'}}
        dataSource={record.declarations}
        locale={{emptyText: '尚未登记模拟申报'}}
        columns={[
          {title: '申报事件', dataIndex: 'eventId', width: tokens.columns.document},
          {title: '申报日期', dataIndex: 'declaredOn', width: tokens.columns.date},
          {title: '申报依据', dataIndex: 'basis', width: tokens.columns.narrative},
          {title: '状态', width: tokens.columns.status, render: (_, row) => <Status value={row.status} />},
          {title: '报关单号', dataIndex: 'number', width: tokens.columns.document},
          {title: '发送次数', dataIndex: 'attempts', width: tokens.columns.rowNumber},
          {title: '退单原因', dataIndex: 'returnReason', width: tokens.columns.narrative},
          {
            title: '操作',
            width: tokens.columns.guideAction,
            render: (_, row) => (
              <Space wrap>
                {row.status === '发送失败' && (
                  <Button
                    type="link"
                    disabled={!!traderBlock}
                    title={traderBlock || undefined}
                    onClick={() =>
                      open(
                        'retryDeclaration',
                        '按原事件重试申报',
                        [
                          {
                            key: 'outcome',
                            label: '模拟传输结果',
                            type: 'select',
                            options: declarationOutcomes.map(value => ({value, label: value}))
                          }
                        ],
                        {eventId: row.eventId, date: today}
                      )
                    }
                  >
                    重试原事件
                  </Button>
                )}
                {row.status === '结果未知' && (
                  <Button
                    type="link"
                    disabled={!!traderBlock}
                    title={traderBlock || undefined}
                    onClick={() => open('queryDeclaration', '查询原申报事件', [], {eventId: row.eventId, date: today})}
                  >
                    查询原申报
                  </Button>
                )}
                {row.status === '处理中' && (
                  <Button
                    type="link"
                    disabled={!!traderBlock}
                    title={traderBlock || undefined}
                    onClick={() =>
                      open(
                        'customsReceipt',
                        '登记海关回执',
                        [
                          {
                            key: 'result',
                            label: '海关回执结果',
                            type: 'select',
                            options: customsResults.map(value => ({value, label: value}))
                          },
                          {key: 'number', label: '报关单号（放行时填写）'},
                          {key: 'reason', label: '退单原因（退单时填写）', type: 'textarea'},
                          {key: 'date', label: '回执日期', type: 'date'}
                        ],
                        {eventId: row.eventId}
                      )
                    }
                  >
                    登记海关回执
                  </Button>
                )}
              </Space>
            )
          }
        ]}
      />
      <Space wrap>
        {traderBlock && <Text type="secondary">{traderBlock}</Text>}
        <Button
          disabled={!!traderBlock || !!active}
          title={active ? '原申报 ' + active.eventId + ' 为「' + active.status + '」，请先按原事件办理' : undefined}
          onClick={() =>
            open(
              'declare',
              '登记模拟申报',
              [
                {key: 'basis', label: '申报依据（报关资料、品名、数量与单证版本）', type: 'textarea'},
                {key: 'date', label: '申报日期', type: 'date'},
                {
                  key: 'outcome',
                  label: '模拟传输结果',
                  type: 'select',
                  options: declarationOutcomes.map(value => ({value, label: value}))
                }
              ],
              {eventId: 'DECL-' + crypto.randomUUID()}
            )
          }
        >
          登记模拟申报
        </Button>
      </Space>
      <Title level={5}>提单（按票登记）</Title>
      <Table
        size="small"
        rowKey="number"
        pagination={false}
        scroll={{x: 'max-content'}}
        dataSource={record.bills}
        locale={{emptyText: '尚未登记提单'}}
        columns={[
          {title: '提单号', dataIndex: 'number', width: tokens.columns.document},
          {title: '销售出库', dataIndex: 'shipment', width: tokens.columns.document},
          {title: '装运数量 kg', dataIndex: 'qty', align: 'right', width: tokens.columns.value},
          {title: '签发日期', dataIndex: 'issuedOn', width: tokens.columns.date},
          {title: '承运人', dataIndex: 'carrier', width: tokens.columns.businessObject},
          {title: '登记人', width: tokens.columns.owner, render: (_, row) => person(row.by)}
        ]}
      />
      <Table
        size="small"
        rowKey="id"
        pagination={false}
        scroll={{x: 'max-content'}}
        dataSource={shipments}
        locale={{emptyText: '订单尚无已完成的销售出库'}}
        columns={[
          {
            title: '订单销售出库',
            dataIndex: 'id',
            width: tokens.columns.document,
            render: value => (
              <Button type="link" onClick={() => navigate('SHIP', 'D', value)}>
                {value}
              </Button>
            )
          },
          {title: '出库日期', dataIndex: 'date', width: tokens.columns.date},
          {title: '出库 kg', dataIndex: 'shipped', align: 'right', width: tokens.columns.value},
          {title: '已登记提单 kg', dataIndex: 'billed', align: 'right', width: tokens.columns.value},
          {title: '未装运余额 kg', dataIndex: 'open', align: 'right', width: tokens.columns.value}
        ]}
      />
      <Space wrap>
        {!release && <Text type="secondary">海关放行后才能登记提单</Text>}
        <Button
          disabled={!!traderBlock || !release}
          title={!release ? '海关放行后才能登记提单' : undefined}
          onClick={() =>
            open('billOfLading', '登记提单', [
              {
                key: 'shipment',
                label: '对应销售出库',
                type: 'select',
                options: shipments
                  .filter(row => row.open > 0)
                  .map(row => ({value: row.id, label: row.id + ' · 未装运 ' + row.open + ' kg'}))
              },
              {key: 'number', label: '提单号'},
              {key: 'qty', label: '装运数量 kg', type: 'number', precision: 6},
              {key: 'date', label: '签发日期', type: 'date'},
              {key: 'carrier', label: '签发承运人'}
            ])
          }
        >
          登记提单
        </Button>
      </Space>
      {d.status === '已完成' && (
        <>
          <Title level={5}>控制权评估与收结汇</Title>
          <Alert
            className="inline-error"
            showIcon
            type="warning"
            title="出口收入口径待企业确认"
            description={controlPolicyNote + ' 出口订单的收入送审须引用评估结论为「确认」的当前评估。'}
          />
          {assessment ? (
            <Descriptions
              column={{xs: 1, sm: 2, lg: 4}}
              items={[
                {key: 'version', label: '评估版本', children: 'V' + assessment.version},
                {key: 'decision', label: '评估结论', children: assessment.decision},
                {
                  key: 'evidence',
                  label: '控制权转移证据',
                  children: assessment.evidenceType + ' · ' + assessment.evidenceId + ' · ' + assessment.evidence?.date
                },
                {key: 'by', label: '财务复核人', children: person(assessment.by) + ' · ' + assessment.date},
                {key: 'basis', label: '评估依据', children: assessment.basis},
                {key: 'history', label: '历史评估', children: (d.controlAssessmentHistory || []).length + ' 次'}
              ]}
            />
          ) : (
            <Text type="secondary">尚未登记控制权评估；未评估前本订单收入不能送审。</Text>
          )}
          <Space wrap>
            {financeBlock && <Text type="secondary">{financeBlock}</Text>}
            <Button
              type="primary"
              disabled={!!financeBlock}
              onClick={() =>
                open('assessControl', assessment ? '更正控制权评估' : '保存控制权评估', [
                  {
                    key: 'evidenceType',
                    label: '控制权转移证据类型',
                    type: 'select',
                    options: evidenceTypes.map(value => ({value, label: value}))
                  },
                  {
                    key: 'evidenceId',
                    label: '证据（客户签收事件或提单）',
                    type: 'select',
                    options: [
                      ...deliveries.map(row => ({value: row.id, label: '交付签收 · ' + row.id + ' · ' + row.date})),
                      ...record.bills.map(row => ({
                        value: row.number,
                        label: '提单 · ' + row.number + ' · ' + row.issuedOn
                      }))
                    ]
                  },
                  {
                    key: 'decision',
                    label: '评估结论',
                    type: 'select',
                    options: controlDecisions.map(value => ({value, label: value}))
                  },
                  {key: 'basis', label: '评估依据', type: 'textarea'},
                  {key: 'date', label: '评估日期', type: 'date'}
                ])
              }
            >
              {assessment ? '更正控制权评估' : '保存控制权评估'}
            </Button>
          </Space>
          <Alert className="inline-error" showIcon type="info" title="汇差口径待企业确认" description={fxPolicyNote} />
          <Descriptions
            column={{xs: 1, sm: 2, lg: 4}}
            items={[
              {key: 'currency', label: '出口币种', children: summary.currency},
              {key: 'collected', label: '已到账外币', children: money(summary.collected)},
              {key: 'order', label: '订单金额（' + summary.orderCurrency + '）', children: money(summary.orderAmount)},
              {key: 'outstanding', label: '未收结汇', children: money(summary.outstanding)}
            ]}
          />
          <Table
            size="small"
            rowKey="eventId"
            pagination={false}
            scroll={{x: 'max-content'}}
            dataSource={d.fxCollections || []}
            locale={{emptyText: '尚未登记模拟到账'}}
            columns={[
              {title: '到账事件', dataIndex: 'eventId', width: tokens.columns.document},
              {title: '币种', dataIndex: 'currency', width: tokens.columns.rowNumber},
              {title: '外币金额', dataIndex: 'amount', align: 'right', width: tokens.columns.value},
              {title: '银行回执号', dataIndex: 'bankRef', width: tokens.columns.document},
              {title: '到账日期', dataIndex: 'receivedOn', width: tokens.columns.date},
              {title: '状态', width: tokens.columns.status, render: (_, row) => <Status value={row.status} />},
              {
                title: '操作',
                width: tokens.columns.actions,
                render: (_, row) =>
                  row.status === '结果未知' ? (
                    <Button
                      type="link"
                      disabled={!!financeBlock}
                      title={financeBlock || undefined}
                      onClick={() => open('queryCollection', '查询原到账事件', [], {eventId: row.eventId, date: today})}
                    >
                      查询原到账
                    </Button>
                  ) : (
                    '—'
                  )
              }
            ]}
          />
          <Space wrap>
            <Button
              disabled={!!financeBlock || (d.fxCollections || []).some(row => row.status === '结果未知')}
              onClick={() =>
                open(
                  'registerCollection',
                  '登记模拟到账',
                  [
                    {key: 'amount', label: '到账外币金额（' + summary.currency + '）', type: 'number'},
                    {key: 'bankRef', label: '银行回执号'},
                    {key: 'date', label: '到账日期', type: 'date'},
                    {
                      key: 'outcome',
                      label: '模拟银行结果',
                      type: 'select',
                      options: collectionOutcomes.map(value => ({value, label: value}))
                    }
                  ],
                  {eventId: 'FX-' + crypto.randomUUID()}
                )
              }
            >
              登记模拟到账
            </Button>
            {summary.receivables.map(row => (
              <Button
                key={row.id}
                type="link"
                onClick={() => navigate('SALESFLOW', 'L?source=' + encodeURIComponent(row.id))}
              >
                应收 {row.id} · 未清 {money(row.open)}
              </Button>
            ))}
          </Space>
        </>
      )}
      <Modal
        className="business-operation-modal"
        centered
        title={task?.title}
        open={!!task}
        onCancel={() => setTask(null)}
        okText="确认登记"
        cancelText="取消"
        width={tokens.overlay.standard}
        onOk={submit}
      >
        {error && <Alert className="inline-error" type="error" showIcon title={error} />}
        {task && !task.fields.length && <Text>将按原事件 {task.fixed.eventId} 查询模拟端结果，不新建事件。</Text>}
        {task && (
          <Space orientation="vertical" className="full-control">
            {task.fields.map(field => (
              <div key={field.key}>
                <Text strong>{field.label}</Text>
                <Field
                  field={field}
                  value={task.values[field.key]}
                  onChange={value =>
                    setTask(current => ({...current, values: {...current.values, [field.key]: value}}))
                  }
                />
              </div>
            ))}
          </Space>
        )}
      </Modal>
    </section>
  );
}
