import {approverBlock, canAccess, moduleAllowed, operationAllowed, recordAllowed, sameActor} from './ui/access.mjs';

import React, {useEffect, useState} from 'react';
import {useViewState} from './view-state.jsx';
import {Button, Space, Tabs, Form, Input, InputNumber, Select, Typography, Row, Col, Drawer, Descriptions} from 'antd';
import {salesAction, salesAdjustmentAction, deliveryBalances, salesInvoiceRows} from './domain/sales.mjs';
import {contractAssetAction, isContractAsset} from './domain/contract-assets.mjs';
import {receivableStatementAction} from './domain/receivable-reconciliation.mjs';

import {tokens} from '../../design-system/theme.jsx';
const {Text} = Typography;
const requestId = prefix => prefix + '-' + crypto.randomUUID();
const dateField = {key: 'date', label: '业务日期', type: 'date'};
const reasonField = {key: 'reason', label: '处理依据', type: 'text'};
const options = rows => rows.map(r => ({value: r.id, label: r.id}));

export default function SalesPanel({state, user, transact, setTask, onSource, navigate, Grid}) {
  const [tab, setTab] = useViewState('SALESFLOW:tab', 'delivery');
  const [selectedAdjustment, setSelectedAdjustment] = useState(null);
  const [selectedStatement, setSelectedStatement] = useState(null);
  const sourceId = new URLSearchParams(location.hash.split('?')[1] || '').get('source');
  const sourceDoc = state.docs[sourceId];
  const sourceShipment = sourceDoc?.code === 'SHIP' && recordAllowed(state, user, sourceDoc) ? sourceDoc : null;
  const visibleAdjustments = (state.salesAdjustments || []).filter(row => recordAllowed(state, user, row));
  const sourceAdjustment = visibleAdjustments.find(row => row.id === sourceId);
  const sourceReceivable = state.receivables.find(row => row.id === sourceId);
  const sourceInvoice = (state.salesInvoices || []).find(row => row.id === sourceId && recordAllowed(state, user, row));
  const sourceInvoiceLine = new URLSearchParams(location.hash.split('?')[1] || '').get('line');
  useEffect(() => {
    if (sourceAdjustment) {
      setTab('credits');
      setSelectedAdjustment(sourceAdjustment.id);
    } else if (sourceInvoice) setTab('invoice');
    else if (sourceReceivable || sourceDoc?.code === 'AR') setTab('conditions');
    else if (sourceDoc?.code === 'SHIP') setTab('delivery');
    else if (sourceDoc?.code === 'RET') setTab('returns');
  }, [sourceId, sourceAdjustment?.id, sourceInvoice?.id, sourceReceivable?.id, sourceDoc?.code]);
  const ships = Object.values(state.docs).filter(
    d =>
      d.code === 'SHIP' &&
      d.status === '已完成' &&
      (!user.scope || d.org === user.scope) &&
      (!sourceDoc || sourceDoc.code !== 'SHIP' || d.id === sourceId)
  );
  const invoices = (state.salesInvoices || []).filter(
    i =>
      (!user.scope || i.org === user.scope) &&
      recordAllowed(state, user, i) &&
      (!sourceInvoice || i.id === sourceInvoice.id)
  );
  const creditRows = (sourceAdjustment ? [sourceAdjustment] : visibleAdjustments).map(row => {
    const invoice = state.salesInvoices.find(item => item.id === row.invoice);
    const voucher = state.vouchers.find(
      item => item.source === row.id && item.type === '销售收入与税额调整' && item.status !== '已作废'
    );
    return {
      ...row,
      invoiceNumber: invoice && recordAllowed(state, user, invoice) ? invoice.number : '—',
      voucher:
        voucher &&
        canAccess(user, [
          ['modules', () => 'VOUCH'],
          ['operations', () => 'read'],
          ['record', () => [state, voucher]]
        ])
          ? voucher.id
          : ''
    };
  });
  const selectedCredit = creditRows.find(row => row.id === selectedAdjustment);
  const selectedReceivable = selectedCredit && state.receivables.find(a => a.id === selectedCredit.receivable);
  const incomeDocument = selectedReceivable && state.docs[selectedReceivable.source];
  const returnDocument = selectedCredit?.return && state.docs[selectedCredit.return];
  const canOpenIncome =
    !!incomeDocument &&
    canAccess(user, [
      ['modules', () => incomeDocument.code],
      ['operations', () => 'read'],
      ['record', () => [state, incomeDocument]]
    ]);
  const canOpenReturn =
    !!returnDocument &&
    canAccess(user, [
      ['modules', () => 'RET'],
      ['operations', () => 'read'],
      ['record', () => [state, returnDocument]]
    ]);
  const openSalesSource = (id, line) => {
    setSelectedAdjustment(null);
    navigate('SALESFLOW', 'L?source=' + encodeURIComponent(id) + (line ? '&line=' + encodeURIComponent(line) : ''));
  };
  const openRelated = id => {
    setSelectedAdjustment(null);
    onSource(id);
  };
  function issue(d) {
    const rows = salesInvoiceRows(state, d.id).filter(l => l.remaining > 0);
    const unbilled = a => a.netAmount - (a.invoicedNet || 0) - (a.unbilledReversed || 0);
    // A legacy first invoice may have consumed all cents while physical quantity
    // remains. Keep that original income selectable; the domain checks the amount.
    const ars = state.receivables
      .filter(a => a.ship === d.id && unbilled(a) >= 0)
      .sort((a, b) => Number(unbilled(b) > 0) - Number(unbilled(a) > 0));
    setTask({
      title: '登记销售发票 · ' + d.id,
      values: {
        date: '2026-09-30',
        lines: rows.map(l => ({
          sourceLine: l.id,
          shipment: d.id,
          qty: l.remaining,
          taxRate: 13,
          receivable: ars[0]?.id
        }))
      },
      fields: [{key: 'number', label: '销售发票号'}, dateField],
      description: '按已签收、已确认收入的未开票余额登记。税率为演练输入；开票后应收税额同步增加。',
      content: () => (
        <Form.List name="lines">
          {fields =>
            fields.map(({key, name}) => (
              <div key={key}>
                <Text>
                  {rows[name].item} · {rows[name].id} · 可开票 {rows[name].remaining} kg
                </Text>
                <Form.Item hidden name={[name, 'sourceLine']}>
                  <Input />
                </Form.Item>
                <Form.Item hidden name={[name, 'shipment']}>
                  <Input />
                </Form.Item>
                <Form.Item name={[name, 'receivable']} label="收入确认记录" rules={[{required: true}]}>
                  <Select
                    options={ars.map(a => ({
                      value: a.id,
                      label:
                        a.source +
                        ' · 未票 ' +
                        ((a.netAmount - (a.invoicedNet || 0) - (a.unbilledReversed || 0)) / 100).toFixed(2) +
                        ' 元'
                    }))}
                  />
                </Form.Item>
                <Row gutter={tokens.layout.gap}>
                  <Col span={12}>
                    <Form.Item name={[name, 'qty']} label="开票基本数量 kg" rules={[{required: true}]}>
                      <InputNumber min={0} precision={6} />
                    </Form.Item>
                  </Col>
                  <Col span={12}>
                    <Form.Item name={[name, 'taxRate']} label="税率 %" rules={[{required: true}]}>
                      <InputNumber min={0} max={100} precision={4} />
                    </Form.Item>
                  </Col>
                </Row>
              </div>
            ))
          }
        </Form.List>
      ),
      apply: (s, v) =>
        salesAction(
          s,
          'invoice',
          {
            ...v,
            customer: d.fields['客户'],
            org: d.org,
            requestId: requestId('SALESINV'),
            lines: v.lines.filter(l => l.qty > 0)
          },
          user
        )
    });
  }
  function credit(invoice) {
    const returns = Object.values(state.docs).filter(
      d => d.code === 'RET' && d.status === '已完成' && invoice.lines.some(l => l.shipment === d.fields['原发货单'])
    );
    const rows = invoice.lines.filter(l => l.qty > l.creditedQty);
    setTask({
      title: '红冲销售发票 · ' + invoice.number,
      description:
        '红冲减少收入与税额。涉及已核销金额时，原到账款恢复为可分配余额；退款另行审批办理。尚未确认收入的发票行须关联已签收后退回的退货单，只冲回税额、不动收入。',
      values: {date: '2026-09-30', lines: rows.map(l => ({line: l.id, qty: 0}))},
      fields: [
        dateField,
        {key: 'return', label: '关联退货单（实物退回时选择）', options: options(returns), required: false},
        reasonField
      ],
      content: () => (
        <Form.List name="lines">
          {fields =>
            fields.map(({key, name}) => (
              <Row key={key} gutter={tokens.layout.gap}>
                <Col span={14}>
                  <Text>
                    {rows[name].item} · {rows[name].id} · 未红冲 {rows[name].qty - rows[name].creditedQty} kg
                  </Text>
                  <Form.Item hidden name={[name, 'line']}>
                    <Input />
                  </Form.Item>
                </Col>
                <Col span={10}>
                  <Form.Item name={[name, 'qty']} label="本次红冲 kg" rules={[{required: true}]}>
                    <InputNumber min={0} max={rows[name].qty - rows[name].creditedQty} precision={6} />
                  </Form.Item>
                </Col>
              </Row>
            ))
          }
        </Form.List>
      ),
      apply: (s, v) =>
        salesAdjustmentAction(
          s,
          'request',
          {
            ...v,
            kind: '发票红冲',
            invoice: invoice.id,
            org: invoice.org,
            requestId: requestId('SALESCREDIT'),
            lines: v.lines.filter(l => l.qty > 0)
          },
          user
        )
    });
  }
  const settle = d =>
    setTask({
      title: '申请未开票退货结算 · ' + d.id,
      description: '本次只提交结算申请，不立即修改收入、应收或退款余额；独立复核批准后由执行岗位落账。',
      values: {date: '2026-09-30'},
      fields: [
        dateField,
        {
          key: 'receivable',
          label: '原收入确认记录',
          options: state.receivables
            .filter(a => a.ship === d.fields['原发货单'])
            .map(a => ({value: a.id, label: a.source}))
        },
        {key: 'amount', label: '本次减少收入（元）', type: 'money'},
        reasonField
      ],
      apply: (s, v) =>
        salesAdjustmentAction(
          s,
          'request',
          {...v, kind: '未开票退货结算', return: d.id, requestId: requestId('RETSET')},
          user
        )
    });
  const adjustmentRequests = (state.salesAdjustmentRequests || []).filter(row => recordAllowed(state, user, row));
  const adjustmentRequestAction = (row, action) => {
    const base = {id: row.id, version: row.version};
    if (['reject', 'cancel'].includes(action))
      setTask({
        title: action === 'reject' ? '驳回销售更正' : '撤回销售更正',
        fields: [reasonField],
        apply: (s, v) => salesAdjustmentAction(s, action, {...base, ...v}, user)
      });
    else transact(s => salesAdjustmentAction(s, action, base, user), action);
  };
  const conditions = state.contractAssetRequests || [],
    canRequest = ['经办员', '执行员'].includes(user.role);
  const requestCondition = a =>
    setTask({
      title: '申请合同资产转应收',
      description:
        a.customer + ' · 当前未清 ' + (a.open / 100).toFixed(2) + ' 元。条件解除只转移往来科目，不重复确认收入。',
      values: {date: '2026-09-30'},
      fields: [dateField, {key: 'reason', label: '条件解除依据', type: 'text'}],
      apply: (s, v) =>
        contractAssetAction(s, 'request', {...v, receivable: a.id, requestId: requestId('CONDITION')}, user)
    });
  const conditionAction = (r, action) => {
    const payload = {id: r.id, version: r.version};
    if (['reject', 'cancel'].includes(action))
      setTask({
        title: action === 'reject' ? '驳回条件解除' : '撤回条件解除',
        fields: [reasonField],
        apply: (s, v) => contractAssetAction(s, action, {...payload, ...v}, user)
      });
    else transact(s => contractAssetAction(s, action, payload, user), action);
  };
  const statements = state.receivableStatements || [],
    statementCustomers = [...new Set(state.receivables.map(row => row.customer).filter(Boolean))];
  const prepareStatement = () =>
    setTask({
      title: '生成客户对账单',
      description: '按所选期间冻结账面往来余额；对账差异只进入跟踪，不直接修改应收、合同资产或总账。',
      values: {period: (state.accessDate || '2026-09-30').slice(0, 7), scope: '无条件应收'},
      fields: [
        {key: 'customer', label: '客户', options: statementCustomers.map(value => ({value, label: value}))},
        {key: 'period', label: '对账期间（YYYY-MM）'},
        {key: 'scope', label: '对账范围', options: ['无条件应收', '全部收款权'].map(value => ({value, label: value}))}
      ],
      apply: (s, v) => receivableStatementAction(s, 'prepare', {...v, requestId: requestId('ARSTMT')}, user)
    });
  const reviewStatement = row =>
    setTask({
      title: '复核客户对账单 · ' + row.id,
      description: `账面期末余额 ${(row.ending / 100).toFixed(2)} 元。请按客户回执填写外部余额；差异只记录待跟踪，不生成调整。`,
      values: {externalBalance: row.ending / 100},
      fields: [
        {key: 'externalBalance', label: '客户确认余额（元）', type: 'money'},
        {key: 'evidence', label: '客户回执或核对依据', type: 'text'},
        {key: 'note', label: '核对说明', type: 'text'}
      ],
      apply: (s, v) => receivableStatementAction(s, 'review', {id: row.id, version: row.version, ...v}, user)
    });
  const canInvoice = canAccess(user, [
    ['modules', () => 'SALESFLOW'],
    ['operations', () => 'execute'],
    ['roles', () => ['经办员', '执行员']]
  ]);
  return (
    <>
      <Space wrap className="inline-error">
        <Button onClick={() => (sourceShipment ? onSource(sourceShipment.id) : navigate('SHIP'))}>
          {sourceShipment ? '返回来源出库单' : '销售出库'}
        </Button>
        {canAccess(user, [
          ['modules', () => 'DELIVERY'],
          ['operations', () => 'read']
        ]) && (
          <Button
            onClick={() =>
              navigate('DELIVERY', sourceShipment ? 'L?source=' + encodeURIComponent(sourceShipment.id) : 'L')
            }
          >
            销售交付
          </Button>
        )}
        <Button onClick={() => navigate('RET')}>办理实物退货</Button>
        <Button onClick={() => navigate('FUNDS')}>到账、核销与退款</Button>
      </Space>
      <Tabs
        activeKey={tab}
        onChange={setTab}
        items={[
          {
            key: 'conditions',
            label: '合同资产与应收',
            children: (
              <Grid
                rows={
                  sourceReceivable
                    ? [sourceReceivable]
                    : sourceDoc?.code === 'AR'
                      ? state.receivables.filter(r => r.source === sourceId)
                      : state.receivables
                }
                columns={[
                  ['id', '往来编号'],
                  ['customer', '客户'],
                  ['type', '收款权'],
                  ['open', '未清金额', 'money'],
                  ['condition', '原收款条件'],
                  ['source', '收入或期初来源', 'source']
                ]}
                onSource={onSource}
                actions={a =>
                  isContractAsset(a) &&
                  a.open > 0 &&
                  canRequest && (
                    <Button
                      type="link"
                      disabled={conditions.some(r => r.receivable === a.id && ['待审核', '已批准'].includes(r.status))}
                      onClick={() => requestCondition(a)}
                    >
                      申请转应收
                    </Button>
                  )
                }
              />
            )
          },
          {
            key: 'conditionRequests',
            label: '条件解除申请',
            children: (
              <Grid
                rows={conditions}
                columns={[
                  ['id', '申请编号'],
                  ['receivable', '合同资产'],
                  ['customer', '客户'],
                  ['amount', '拟转应收', 'money'],
                  ['date', '生效日期'],
                  ['status', '办理状态', 'status'],
                  ['reason', '解除依据']
                ]}
                actions={r => (
                  <>
                    {r.status === '待审核' && user.role === '审核员' && (
                      <>
                        <Button type="link" onClick={() => conditionAction(r, 'approve')}>
                          批准条件解除
                        </Button>
                        <Button type="link" onClick={() => conditionAction(r, 'reject')}>
                          驳回
                        </Button>
                      </>
                    )}
                    {r.status === '已批准' &&
                      user.role === '执行员' &&
                      (approverBlock(r.reviewer, user) ? (
                        <Text type="secondary">{approverBlock(r.reviewer, user)}</Text>
                      ) : (
                        <Button type="link" onClick={() => conditionAction(r, 'execute')}>
                          执行转应收
                        </Button>
                      ))}
                    {['待审核', '已批准'].includes(r.status) && sameActor(r.maker, user.id) && (
                      <Button type="link" onClick={() => conditionAction(r, 'cancel')}>
                        撤回修正
                      </Button>
                    )}
                  </>
                )}
              />
            )
          },
          {
            key: 'conditionHistory',
            label: '收款权变更历史',
            children: (
              <Grid
                rows={state.receivables.flatMap(a =>
                  (a.typeEvents || []).map((e, i) => ({
                    ...e,
                    id: a.id + ':' + i,
                    receivable: a.id,
                    customer: a.customer
                  }))
                )}
                columns={[
                  ['receivable', '往来编号'],
                  ['customer', '客户'],
                  ['type', '变更后收款权'],
                  ['amount', '转移金额', 'money'],
                  ['date', '日期'],
                  ['reason', '解除依据'],
                  ['source', '办理来源']
                ]}
              />
            )
          },
          {
            key: 'statements',
            label: '客户对账',
            children: (
              <>
                <Button className="inline-error" type="primary" disabled={!canRequest} onClick={prepareStatement}>
                  生成客户对账单
                </Button>
                <Grid
                  rows={statements}
                  columns={[
                    ['id', '对账单'],
                    ['customer', '客户'],
                    ['period', '期间'],
                    ['scope', '范围'],
                    ['opening', '期初余额', 'money'],
                    ['movement', '本期变动', 'money'],
                    ['ending', '期末余额', 'money'],
                    ['externalBalance', '客户余额', 'moneyOptional'],
                    ['difference', '差异', 'moneyOptional'],
                    ['status', '状态', 'status']
                  ]}
                  actions={row => (
                    <>
                      <Button type="link" onClick={() => setSelectedStatement(row)}>
                        查看来源
                      </Button>
                      {row.status === '待核对' &&
                        canAccess(user, [
                          ['roles', () => ['审核员']],
                          ['differentFrom', () => row.maker]
                        ]) && (
                          <Button type="link" onClick={() => reviewStatement(row)}>
                            复核对账
                          </Button>
                        )}
                      {row.status === '待核对' && sameActor(row.maker, user.id) && (
                        <Button
                          type="link"
                          onClick={() =>
                            setTask({
                              title: '撤回客户对账单',
                              fields: [reasonField],
                              apply: (s, v) =>
                                receivableStatementAction(s, 'cancel', {id: row.id, version: row.version, ...v}, user)
                            })
                          }
                        >
                          撤回
                        </Button>
                      )}
                    </>
                  )}
                />
              </>
            )
          },
          {
            key: 'delivery',
            label: '交付与开票',
            children: (
              <Grid
                rows={ships.map(d => ({
                  ...d,
                  customer: d.fields['客户'],
                  remaining: deliveryBalances(state, d.id).reduce((n, l) => n + l.remaining, 0),
                  deliveryStatus: d.deliveryStatus || '待签收'
                }))}
                columns={[
                  ['id', '出库单', 'source'],
                  ['customer', '客户'],
                  ['date', '出库日期'],
                  ['remaining', '未签收 kg', 'number'],
                  ['deliveryStatus', '交付状态', 'status']
                ]}
                onSource={onSource}
                actions={d => (
                  <>
                    {canAccess(user, [
                      ['modules', () => 'DELIVERY'],
                      ['operations', () => 'read']
                    ]) && (
                      <Button type="link" onClick={() => navigate('DELIVERY', 'L?source=' + encodeURIComponent(d.id))}>
                        查看客户交付
                      </Button>
                    )}
                    {canInvoice && salesInvoiceRows(state, d.id).some(l => l.remaining > 0) && (
                      <Button type="link" onClick={() => issue(d)}>
                        开销售发票
                      </Button>
                    )}
                  </>
                )}
              />
            )
          },
          {
            key: 'receipts',
            label: '签收记录',
            children: (
              <Grid
                rows={state.deliveries || []}
                columns={[
                  ['id', '签收记录'],
                  ['shipment', '出库来源', 'source'],
                  ['customer', '客户'],
                  ['date', '签收日期'],
                  ['net', '交付未税金额', 'money'],
                  ['recognized', '已确认收入', 'money'],
                  ['evidence', '签收依据']
                ]}
                onSource={onSource}
              />
            )
          },
          {
            key: 'invoice',
            label: '销售发票',
            children: (
              <>
                <Grid
                  rows={invoices}
                  columns={[
                    ['number', '发票号'],
                    ['customer', '客户'],
                    ['date', '开票日期'],
                    ['net', '未税金额', 'money'],
                    ['tax', '税额', 'money'],
                    ['total', '价税合计', 'money'],
                    ['status', '状态', 'status']
                  ]}
                  actions={i =>
                    canRequest && (
                      <Button
                        type="link"
                        disabled={adjustmentRequests.some(
                          row =>
                            row.kind === '发票红冲' &&
                            row.payload.invoice === i.id &&
                            ['待审核', '已批准'].includes(row.status)
                        )}
                        onClick={() => credit(i)}
                      >
                        申请红冲
                      </Button>
                    )
                  }
                />
                {sourceInvoice && (
                  <Grid
                    rows={sourceInvoice.lines.filter(line => !sourceInvoiceLine || line.id === sourceInvoiceLine)}
                    columns={[
                      ['id', '发票行'],
                      ['shipment', '原出库单', 'source'],
                      ['sourceLine', '出库行'],
                      ['item', '物料'],
                      ['qty', '开票 kg', 'number'],
                      ['net', '未税金额', 'money'],
                      ['tax', '税额', 'money'],
                      ['receivable', '原应收']
                    ]}
                    onSource={onSource}
                  />
                )}
              </>
            )
          },
          {
            key: 'returns',
            label: '退货结算',
            children: (
              <Grid
                rows={Object.values(state.docs).filter(
                  d =>
                    d.code === 'RET' &&
                    d.status === '已完成' &&
                    (!sourceDoc || sourceDoc.code !== 'RET' || d.id === sourceId)
                )}
                columns={[
                  ['id', '退货单', 'source'],
                  ['date', '退货日期'],
                  ['financial', '结算状态', 'status']
                ]}
                onSource={onSource}
                actions={d =>
                  canRequest && (
                    <Button
                      type="link"
                      disabled={
                        d.financial === '已退货结算' ||
                        adjustmentRequests.some(
                          row =>
                            row.kind === '未开票退货结算' &&
                            row.payload.return === d.id &&
                            ['待审核', '已批准'].includes(row.status)
                        )
                      }
                      onClick={() => settle(d)}
                    >
                      申请结算未开票部分
                    </Button>
                  )
                }
              />
            )
          },
          {
            key: 'adjustmentRequests',
            label: '销售更正申请',
            children: (
              <Grid
                rows={adjustmentRequests}
                columns={[
                  ['id', '申请编号'],
                  ['kind', '更正类型'],
                  ['date', '业务日期'],
                  ['status', '办理状态', 'status'],
                  ['maker', '申请人'],
                  ['reviewer', '复核人'],
                  ['executor', '执行人']
                ]}
                actions={row => (
                  <>
                    {row.status === '待审核' &&
                      canAccess(user, [
                        ['roles', () => ['审核员']],
                        ['differentFrom', () => row.maker]
                      ]) && (
                        <>
                          <Button type="link" onClick={() => adjustmentRequestAction(row, 'approve')}>
                            批准
                          </Button>
                          <Button type="link" onClick={() => adjustmentRequestAction(row, 'reject')}>
                            驳回
                          </Button>
                        </>
                      )}
                    {row.status === '已批准' &&
                      user.role === '执行员' &&
                      (approverBlock(row.reviewer, user) ? (
                        <Text type="secondary">{approverBlock(row.reviewer, user)}</Text>
                      ) : (
                        <Button type="link" onClick={() => adjustmentRequestAction(row, 'execute')}>
                          执行
                        </Button>
                      ))}
                    {['待审核', '已批准'].includes(row.status) && sameActor(row.maker, user.id) && (
                      <Button type="link" onClick={() => adjustmentRequestAction(row, 'cancel')}>
                        撤回
                      </Button>
                    )}
                  </>
                )}
              />
            )
          },
          {
            key: 'credits',
            label: '红冲与结算明细',
            children: (
              <Grid
                rows={creditRows}
                columns={[
                  ['id', '更正编号'],
                  ['credit', '销售红冲单'],
                  ['invoiceNumber', '原发票'],
                  ['receivable', '原应收'],
                  ['net', '冲减收入', 'money'],
                  ['refundable', '恢复到账款', 'money'],
                  ['date', '办理日期']
                ]}
                actions={row => (
                  <Button type="link" onClick={() => setSelectedAdjustment(row.id)}>
                    查看来源与凭证
                  </Button>
                )}
              />
            )
          }
        ]}
      />
      <Drawer
        title={selectedStatement ? '客户对账来源 · ' + selectedStatement.id : ''}
        open={!!selectedStatement}
        onClose={() => setSelectedStatement(null)}
        size={tokens.overlay.standard}
      >
        {selectedStatement && (
          <>
            <Descriptions
              column={1}
              items={[
                {key: 'customer', label: '客户', children: selectedStatement.customer},
                {key: 'period', label: '期间', children: selectedStatement.period},
                {key: 'scope', label: '范围', children: selectedStatement.scope},
                {key: 'status', label: '状态', children: selectedStatement.status},
                {key: 'evidence', label: '客户回执或核对依据', children: selectedStatement.evidence || '待核对'},
                {key: 'note', label: '核对说明', children: selectedStatement.note || '—'}
              ]}
            />
            <Grid
              nested
              rows={selectedStatement.lines}
              columns={[
                ['id', '往来编号'],
                ['source', '收入或期初来源', 'source'],
                ['right', '收款权'],
                ['opening', '期初余额', 'money'],
                ['movement', '本期变动', 'money'],
                ['ending', '期末余额', 'money']
              ]}
              onSource={onSource}
            />
          </>
        )}
      </Drawer>
      <Drawer
        title={selectedCredit ? '销售红冲与结算 · ' + selectedCredit.id : ''}
        open={!!selectedCredit}
        onClose={() => setSelectedAdjustment(null)}
        size={tokens.overlay.standard}
      >
        {selectedCredit && (
          <>
            <Descriptions
              column={1}
              items={[
                {key: 'credit', label: '销售红冲单', children: selectedCredit.credit || '未开票退货结算'},
                {
                  key: 'invoice',
                  label: '原发票及行',
                  children:
                    selectedCredit.invoiceNumber +
                    (selectedCredit.invoiceLine ? ' / ' + selectedCredit.invoiceLine : '')
                },
                {key: 'receivable', label: '原应收', children: selectedCredit.receivable},
                {
                  key: 'return',
                  label: '实物退货来源',
                  children: selectedCredit.return ? (canOpenReturn ? selectedCredit.return : '当前岗位不可查看') : '无'
                },
                {key: 'net', label: '冲减收入', children: (selectedCredit.net / 100).toFixed(2) + ' CNY'},
                {key: 'tax', label: '冲减税额', children: (selectedCredit.tax / 100).toFixed(2) + ' CNY'},
                {key: 'unpaid', label: '冲减未清应收', children: (selectedCredit.unpaid / 100).toFixed(2) + ' CNY'},
                {
                  key: 'refundable',
                  label: '恢复到账可分配款',
                  children: (selectedCredit.refundable / 100).toFixed(2) + ' CNY'
                },
                {key: 'voucher', label: '更正凭证', children: selectedCredit.voucher || '—'},
                {key: 'date', label: '业务日期', children: selectedCredit.date},
                {key: 'reason', label: '办理依据', children: selectedCredit.reason}
              ]}
            />
            <Space wrap className="section-actions">
              {selectedCredit.invoice &&
                recordAllowed(
                  state,
                  user,
                  state.salesInvoices.find(i => i.id === selectedCredit.invoice)
                ) && (
                  <Button onClick={() => openSalesSource(selectedCredit.invoice, selectedCredit.invoiceLine)}>
                    查看原发票行
                  </Button>
                )}
              {recordAllowed(state, user, selectedReceivable) && (
                <Button onClick={() => openSalesSource(selectedCredit.receivable)}>查看原应收</Button>
              )}
              {canOpenIncome && <Button onClick={() => openRelated(incomeDocument.id)}>查看原收入单</Button>}
              {canOpenReturn && <Button onClick={() => openRelated(returnDocument.id)}>查看退货单</Button>}
              {selectedCredit.voucher && (
                <Button onClick={() => openRelated(selectedCredit.voucher)}>查看更正凭证</Button>
              )}
            </Space>
          </>
        )}
      </Drawer>
    </>
  );
}
