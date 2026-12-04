// WP-04 R3: moved verbatim from DomainPanels.jsx (declarations in their original order).
import {approverBlock, canAccess, docApprovers, recordAllowed, sameActor} from '../ui/access.mjs';
import {useViewState} from '../view-state.jsx';
import React, {useState, useEffect, useContext} from 'react';
import {Space, Button, InputNumber, Select, Form, Tabs, Row, Col} from 'antd';
import {PlusOutlined} from '@ant-design/icons';
import {tokens} from '../../../design-system/theme.jsx';
import {treasuryAction, fundBalance, incomingCurrency, incomingCurrencyOptions} from '../domain/treasury.mjs';
import BankReconciliationPanel from '../BankReconciliationPanel.jsx'; // F-CASH-N01/N02/N03/N04/N06
import {cents} from '../domain/core.mjs';
import {Text, ReferenceLabels, money, opts, requestId, Grid, reasonField, dateField} from './shared.jsx';

function AllocationFields({choices, label = '往来单据', name = 'rows'}) {
  return (
    <Form.List name={name}>
      {(fields, {add, remove}) => (
        <Space orientation="vertical" className="full-control">
          {fields.map(({key, name, ...rest}) => (
            <Row key={key} gutter={tokens.layout.gap}>
              <Col xs={24} sm={14}>
                <Form.Item {...rest} label={label} name={[name, 'target']} rules={[{required: true}]}>
                  <Select showSearch optionFilterProp="label" options={choices} />
                </Form.Item>
              </Col>
              <Col xs={18} sm={8}>
                <Form.Item {...rest} label="本次金额" name={[name, 'amount']} rules={[{required: true}]}>
                  <InputNumber min={0.01} precision={2} className="full-control" />
                </Form.Item>
              </Col>
              <Col xs={6} sm={2}>
                <Button type="text" onClick={() => remove(name)} aria-label={'移除分配行 ' + (name + 1)}>
                  移除
                </Button>
              </Col>
            </Row>
          ))}
          <Button onClick={() => add({amount: 0})} icon={<PlusOutlined />}>
            增加分配行
          </Button>
        </Space>
      )}
    </Form.List>
  );
}
export function TreasuryPanel({state, user, transact, setTask, onSource, navigate}) {
  const labels = useContext(ReferenceLabels);
  const [tab, setTab] = useViewState('FUNDS:tab', 'incoming');
  const sourceId = new URLSearchParams(location.hash.split('?')[1] || '').get('source');
  const sourceInstruction = (state.paymentInstructions || []).find(
    i => i.id === sourceId && recordAllowed(state, user, i)
  );
  const sourceCash = (state.cashEvents || []).find(event => event.id === sourceId && recordAllowed(state, user, event));
  // A drill-down to an instruction or bank event shows its tab without overwriting the remembered tab, so going back
  // returns to the tab the user was on (e.g. 银行对账).
  const [sourceTab, setSourceTab] = useState(null);
  useEffect(() => {
    setSourceTab(sourceInstruction ? 'payments' : sourceCash ? 'bank' : null);
  }, [sourceId]);
  const customers = [
    ...new Set(
      Object.values(state.docs)
        .filter(d => d.code === 'SO' && recordAllowed(state, user, d))
        .map(d => d.fields['客户'])
        .filter(Boolean)
    )
  ];
  const suppliers = [...new Set(state.payables.filter(p => recordAllowed(state, user, p)).map(p => p.supplier))];
  const canMaintainFunds = canAccess(user, [
    ['modules', () => 'FUNDS'],
    ['operations', () => 'execute'],
    ['roles', () => ['经办员', '执行员']]
  ]);
  const canRequestPayment = canAccess(user, [
    ['modules', () => 'FUNDS'],
    ['operations', () => 'create'],
    ['roles', () => ['经办员', '执行员']]
  ]);
  const canReviewPayment = canAccess(user, [
    ['modules', () => 'FUNDS'],
    ['operations', () => 'approve'],
    ['roles', () => ['审核员']]
  ]);
  const canConfirmBank = canAccess(user, [
    ['modules', () => 'FUNDS'],
    ['operations', () => 'execute'],
    ['roles', () => ['执行员']]
  ]);
  const visibleFunds = state.funds.filter(f => recordAllowed(state, user, f));
  const payableOpen = p =>
    p.open -
    (state.paymentInstructions || [])
      .filter(i => !['成功', '失败', '已取消', '已驳回'].includes(i.status))
      .flatMap(i => i.allocations || [])
      .filter(a => a.payable === p.id)
      .reduce((n, a) => n + a.amount, 0);
  const payableConflict = p =>
    (state.bankConflicts || []).some(
      c =>
        c.status === '待核对' &&
        (state.paymentInstructions || []).find(i => i.id === c.instruction)?.allocations?.some(a => a.payable === p.id)
    );
  const availablePayables = state.payables.filter(
    p => recordAllowed(state, user, p) && payableOpen(p) > 0 && !payableConflict(p)
  );
  const instructionConflict = i =>
    (state.bankConflicts || []).find(c => c.instruction === i.id && c.status === '待核对');
  const blockedReplacement = i =>
    i.status === '已批准' &&
    i.bankVersion === 0 &&
    (state.bankConflicts || []).some(c => {
      if (c.status !== '待核对' || c.instruction === i.id) return false;
      const original = (state.paymentInstructions || []).find(p => p.id === c.instruction);
      return (i.allocations || []).some(a => (original?.allocations || []).some(b => b.payable === a.payable));
    });
  const availableForClear = f =>
    fundBalance(state, f).free +
    (state.allocations || []).filter(a => a.fund === f.id).reduce((n, a) => n + a.amount - a.used, 0);
  const clearable = f =>
    availableForClear(f) > 0 &&
    state.receivables.some(
      a =>
        a.open > 0 &&
        a.type === '无条件应收' &&
        a.org === f.org &&
        (a.customer || state.docs[a.order]?.fields['客户']) === f.customer &&
        recordAllowed(state, user, a)
    );
  const makePayment = (kind = '付款', fund) =>
    setTask({
      title: kind === '退款' ? '退回客户自由余额' : kind === '预付' ? '创建预付款指令' : '创建付款指令',
      okText: '提交独立审核',
      description:
        kind === '退款'
          ? '退款仅使用尚未分配及核销的到账余额；须说明退款原因并提供原到账、销售更正或客户确认依据。'
          : kind === '预付'
            ? '预付须引用同一供应商已批准的采购合同或订单，金额不超过来源未付余额；无来源预付待企业确认（P-FIN-01）。保存后由审核员批准，再由出纳发送或查证银行结果。'
            : '保存后由审核员批准，再由出纳发送或查证银行结果。',
      values: {
        number: '',
        party: fund?.customer,
        amount: fund ? fundBalance(state, fund).free / 100 : undefined,
        date: '2026-09-30',
        rows: [{}]
      },
      fields: [
        {key: 'number', label: '银行指令号'},
        {
          key: 'party',
          label: kind === '退款' ? '客户' : '供应商',
          options: (kind === '退款' ? customers : suppliers).map(value => ({value, label: value}))
        },
        dateField,
        ...(kind === '预付'
          ? [
              {
                key: 'prepaymentSource',
                label: '来源采购合同或订单',
                options: Object.values(state.docs)
                  .filter(
                    d =>
                      ['PO', 'CTR'].includes(d.code) &&
                      ['已批准', '已完成'].includes(d.status) &&
                      recordAllowed(state, user, d)
                  )
                  .map(d => ({value: d.id, label: d.id + ' ' + (d.fields['供应商'] || d.fields['客商'] || '')}))
              }
            ]
          : []),
        ...(kind === '付款' ? [] : [{key: 'amount', label: '金额', type: 'money'}]),
        ...(kind === '退款'
          ? [
              {key: 'reason', label: '退款原因', type: 'text'},
              {key: 'evidence', label: '退款来源依据', type: 'text'}
            ]
          : [])
      ],
      content:
        kind === '付款'
          ? () => (
              <AllocationFields
                choices={opts(
                  availablePayables,
                  'id',
                  p => p.id + ' ' + p.supplier + ' 可申请 ' + money(payableOpen(p))
                )}
                label="待付应付单"
              />
            )
          : undefined,
      apply: (s, v) =>
        treasuryAction(
          s,
          'createPayment',
          {
            number: v.number,
            party: v.party,
            kind,
            date: v.date,
            fund: fund?.id,
            prepaymentSource: kind === '预付' ? v.prepaymentSource : undefined,
            reason: v.reason,
            evidence: v.evidence,
            amount: kind === '付款' ? v.rows.reduce((n, r) => n + cents(r.amount), 0) : cents(v.amount),
            allocations: kind === '付款' ? v.rows.map(r => ({payable: r.target, amount: cents(r.amount)})) : []
          },
          user
        )
    });
  const receive = () => {
    const id = requestId('INCOMING');
    setTask({
      title: '登记银行到账',
      values: {date: state.accessDate || '2026-09-30', currency: 'CNY'},
      fields: [
        {key: 'number', label: '银行流水号'},
        {key: 'customer', label: '付款客户', options: customers.map(value => ({value, label: value}))},
        {key: 'currency', label: '到账币种', options: incomingCurrencyOptions.map(value => ({value, label: value}))},
        {key: 'amount', label: '到账金额', type: 'money'},
        dateField
      ],
      apply: (s, v) =>
        treasuryAction(s, 'incoming', {...v, requestId: id, amount: cents(v.amount), source: v.number}, user)
    });
  };
  const allocate = f => {
    const id = requestId('ALLOC');
    setTask({
      title: '分配到账到订单',
      description: '到账币种：' + incomingCurrency(f) + '；仅同客户、同币种订单可承接，系统不自动换汇。',
      values: {amount: fundBalance(state, f).free / 100},
      fields: [
        {
          key: 'order',
          label: '销售订单',
          options: Object.values(state.docs)
            .filter(
              d =>
                d.code === 'SO' && d.fields['客户'] === f.customer && d.org === f.org && recordAllowed(state, user, d)
            )
            .map(d => ({
              value: d.id,
              label:
                d.id +
                ' ' +
                d.fields['客户'] +
                ' ' +
                (d.fields['币种'] || 'CNY') +
                ((d.fields['币种'] || 'CNY') !== incomingCurrency(f) ? '（币种不一致）' : ''),
              disabled: (d.fields['币种'] || 'CNY') !== incomingCurrency(f)
            }))
        },
        {key: 'amount', label: '分配金额', type: 'money'}
      ],
      apply: (s, v) =>
        treasuryAction(
          s,
          'allocate',
          {
            fund: f.id,
            fundVersion: f.version || 1,
            order: v.order,
            orderVersion: state.docs[v.order]?.version,
            amount: cents(v.amount),
            source: id,
            requestId: id
          },
          user
        )
    });
  };
  const clear = f =>
    setTask({
      title: '核销应收账款',
      values: {date: '2026-09-30', rows: [{}]},
      fields: [dateField],
      content: () => (
        <AllocationFields
          choices={opts(
            state.receivables.filter(
              a =>
                a.open > 0 &&
                a.type === '无条件应收' &&
                a.org === f.org &&
                (a.customer || state.docs[a.order]?.fields['客户']) === f.customer &&
                recordAllowed(state, user, a)
            ),
            'id',
            a => (labels[a.id] || a.id) + ' 未清 ' + money(a.open)
          )}
          label="待核销应收"
        />
      ),
      apply: (s, v) =>
        treasuryAction(
          s,
          'clear',
          {
            requestId: requestId('CLEAR'),
            date: v.date,
            rows: v.rows.map(r => ({fund: f.id, receivable: r.target, amount: cents(r.amount)}))
          },
          user
        )
    });
  return (
    <>
      <Space wrap className="inline-error">
        {canMaintainFunds && (
          <Button type="primary" onClick={receive}>
            登记到账
          </Button>
        )}
        {canRequestPayment && (
          <>
            {availablePayables.length > 0 && <Button onClick={() => makePayment()}>申请付款</Button>}
            <Button onClick={() => makePayment('预付')}>申请预付</Button>
          </>
        )}
        {canAccess(user, [
          ['modules', () => 'VOUCH'],
          ['operations', () => 'read']
        ]) && <Button onClick={() => navigate('VOUCH', 'Q')}>凭证审核与记账</Button>}
      </Space>
      <Tabs
        activeKey={sourceTab || tab}
        onChange={key => {
          setSourceTab(null);
          setTab(key);
        }}
        items={[
          {
            key: 'incoming',
            label: '到账与自由余额',
            children: (
              <Grid
                rows={visibleFunds.map(f => ({
                  ...f,
                  ...fundBalance(state, f),
                  currencyLabel: f.currency || 'CNY（历史本位币）'
                }))}
                columns={[
                  ['id', '银行流水'],
                  ['customer', '客户'],
                  ['date', '到账日期'],
                  ['amount', '到账金额', 'money'],
                  ['allocated', '已分配', 'money'],
                  ['used', '已核销', 'money'],
                  ['refunded', '已退款', 'money'],
                  ['reserved', '退款待查占用', 'money'],
                  ['free', '自由余额', 'money'],
                  ['currencyLabel', '币种']
                ]}
                actions={f => (
                  <>
                    {canMaintainFunds &&
                      f.free > 0 &&
                      state.docs &&
                      Object.values(state.docs).some(
                        d =>
                          d.code === 'SO' &&
                          d.org === f.org &&
                          d.fields['客户'] === f.customer &&
                          recordAllowed(state, user, d)
                      ) && (
                        <Button type="link" onClick={() => allocate(f)}>
                          分配订单
                        </Button>
                      )}
                    {canMaintainFunds && clearable(f) && (
                      <Button type="link" onClick={() => clear(f)}>
                        核销应收
                      </Button>
                    )}
                    {canRequestPayment && f.free > 0 && (
                      <Button type="link" onClick={() => makePayment('退款', f)}>
                        退款
                      </Button>
                    )}
                  </>
                )}
              />
            )
          },
          {
            key: 'payments',
            label: '付款指令与查证',
            children: (
              <Grid
                rows={(sourceInstruction
                  ? [sourceInstruction]
                  : (state.paymentInstructions || []).filter(i => recordAllowed(state, user, i))
                ).map(i => ({
                  ...i,
                  bankIssue: instructionConflict(i) ? '回执待核对' : blockedReplacement(i) ? '等待原指令核对' : ''
                }))}
                columns={[
                  ['number', '指令号'],
                  ['kind', '性质'],
                  ['party', '客商'],
                  ['amount', '金额', 'money'],
                  ['reason', '办理原因'],
                  ['evidence', '来源依据'],
                  ['status', '银行状态', 'status'],
                  ['bankIssue', '回执异常', 'status'],
                  ['clearingStatus', '核销状态', 'status'],
                  ['clearingError', '核销异常'],
                  ['rejectReason', '驳回依据'],
                  ['bankVersion', '回执版本'],
                  ['date', '申请日期'],
                  ['paymentDate', '付款日期']
                ]}
                actions={i => (
                  <>
                    {canConfirmBank && i.refundStatus === '待处理' && (
                      <Button
                        type="link"
                        onClick={() =>
                          setTask({
                            title: '核对已成功退款来源',
                            description:
                              '银行已扣款；核对到账来源和旧保障，不会重新发出退款。待核对金额按演练政策暂记其他应收款，核对后转入合同负债。',
                            values: {date: '2026-09-30'},
                            fields: [dateField, reasonField],
                            apply: (s, v) =>
                              treasuryAction(
                                s,
                                'resolveRefund',
                                {instruction: i.id, version: i.version, date: v.date, reason: v.reason},
                                user
                              )
                          })
                        }
                      >
                        处理退款来源
                      </Button>
                    )}
                    {canReviewPayment && i.status === '待审核' && !sameActor(i.maker, user.id) && (
                      <>
                        <Button
                          type="link"
                          onClick={() =>
                            transact(
                              s => treasuryAction(s, 'approve', {instruction: i.id, version: i.version}, user),
                              'approve'
                            )
                          }
                        >
                          批准指令
                        </Button>
                        <Button
                          type="link"
                          onClick={() =>
                            setTask({
                              title: '驳回付款指令 · ' + i.number,
                              description: '保留原指令及驳回依据，释放应付占用；经办人按当前余额重新申请。',
                              fields: [reasonField],
                              apply: (s, v) =>
                                treasuryAction(
                                  s,
                                  'reject',
                                  {instruction: i.id, version: i.version, reason: v.reason},
                                  user
                                )
                            })
                          }
                        >
                          驳回指令
                        </Button>
                      </>
                    )}
                    {canReviewPayment &&
                      (state.bankConflicts || [])
                        .filter(c => c.instruction === i.id && c.status === '待核对')
                        .map(c => (
                          <Button
                            key={c.id}
                            type="link"
                            onClick={() => {
                              const id = requestId('BANK-REVIEW');
                              setTask({
                                title: '核对矛盾回执 · ' + i.number,
                                description:
                                  '原结果 ' +
                                  c.original +
                                  '，后收到 ' +
                                  c.result +
                                  '。请依据原银行流水或对账单复核；确认成功将按原指令承接出账。',
                                values: {decision: '维持原结果', bookDate: c.date},
                                fields: [
                                  {
                                    key: 'decision',
                                    label: '核对结论',
                                    options: [
                                      {value: '维持原结果', label: '维持原结果'},
                                      ...(c.original === '失败' && c.result === '成功'
                                        ? [{value: '确认银行成功', label: '确认银行成功'}]
                                        : [])
                                    ]
                                  },
                                  {key: 'bookDate', label: '承接日期', type: 'date'},
                                  {key: 'evidence', label: '银行原始凭据与核对依据'}
                                ],
                                apply: (s, v) =>
                                  treasuryAction(
                                    s,
                                    'resolveBankConflict',
                                    {
                                      requestId: id,
                                      instruction: i.id,
                                      conflict: c.id,
                                      decision: v.decision,
                                      bookDate: v.bookDate,
                                      evidence: v.evidence
                                    },
                                    user
                                  )
                              });
                            }}
                          >
                            核对矛盾回执
                          </Button>
                        ))}
                    {canConfirmBank &&
                      ['已批准', '结果未知', '已发送', '成功', '失败'].includes(i.status) &&
                      !blockedReplacement(i) &&
                      (approverBlock([i.reviewer, ...docApprovers(state.docs[i.source])], user) ? (
                        <Text type="secondary">
                          {approverBlock([i.reviewer, ...docApprovers(state.docs[i.source])], user)}
                        </Text>
                      ) : (
                        <Button
                          type="link"
                          onClick={() =>
                            setTask({
                              title:
                                i.status === '已批准'
                                  ? '发送模拟银行指令'
                                  : ['成功', '失败'].includes(i.status)
                                    ? '补录模拟银行回执'
                                    : '查询原银行指令',
                              description: ['成功', '失败'].includes(i.status)
                                ? '仅登记原指令的后续模拟回执，不重新发送付款；与原结果矛盾时须独立核对，确认前不重复出账。'
                                : undefined,
                              values: {
                                result:
                                  i.status === '已批准'
                                    ? '结果未知'
                                    : ['成功', '失败'].includes(i.status)
                                      ? i.status
                                      : '成功',
                                reason: '原指令模拟查证回执',
                                date: '2026-09-30'
                              },
                              fields: [
                                dateField,
                                {
                                  key: 'result',
                                  label: '模拟回执结果',
                                  options: ['成功', '失败', '结果未知'].map(value => ({value, label: value}))
                                },
                                reasonField
                              ],
                              apply: (s, v) =>
                                treasuryAction(
                                  s,
                                  'result',
                                  {
                                    instruction: i.id,
                                    version: i.version,
                                    result: v.result,
                                    eventId: requestId('BANK-EVENT'),
                                    sequence: i.bankVersion + 1,
                                    evidence: v.reason,
                                    date: v.date
                                  },
                                  user
                                )
                            })
                          }
                        >
                          {' '}
                          {i.status === '已批准'
                            ? '发送付款'
                            : ['成功', '失败'].includes(i.status)
                              ? '补录模拟回执'
                              : '查证结果'}
                        </Button>
                      ))}
                    {blockedReplacement(i) && <Text type="warning">先核对原付款指令</Text>}
                    {canMaintainFunds &&
                      sameActor(i.maker, user.id) &&
                      ['待审核', '已批准'].includes(i.status) &&
                      i.bankVersion === 0 && (
                        <Button
                          type="link"
                          onClick={() => {
                            const id = requestId('PAY-CANCEL');
                            setTask({
                              title: '撤销未发送付款指令',
                              description: '保留原指令和审核记录；撤销后释放这笔尚未发送的应付占用。',
                              fields: [reasonField],
                              apply: (s, v) =>
                                treasuryAction(
                                  s,
                                  'cancel',
                                  {requestId: id, instruction: i.id, version: i.version, reason: v.reason},
                                  user
                                )
                            });
                          }}
                        >
                          撤销未发送指令
                        </Button>
                      )}
                    <Button
                      type="link"
                      onClick={() =>
                        setTask({
                          title: '指令回执记录',
                          okText: '关闭',
                          fields: [],
                          content: () => (
                            <Grid
                              rows={(state.bankCallbacks || [])
                                .filter(r => r.instruction === i.id)
                                .map(r => ({
                                  ...r,
                                  status: r.contradictory
                                    ? (state.bankConflicts || []).find(c => c.id === r.conflict)?.status || '待核对'
                                    : r.ignored
                                      ? '已忽略'
                                      : '已应用'
                                }))}
                              columns={[
                                ['id', '回执'],
                                ['sequence', '顺序'],
                                ['result', '结果', 'status'],
                                ['status', '处理状态', 'status'],
                                ['date', '银行日期'],
                                ['evidence', '依据']
                              ]}
                            />
                          ),
                          apply: s => s
                        })
                      }
                    >
                      回执记录
                    </Button>
                  </>
                )}
              />
            )
          },
          {
            key: 'prepayments',
            label: '预付与应付核销',
            children: (
              <Grid
                rows={state.prepayments.filter(p => recordAllowed(state, user, p))}
                columns={[
                  ['id', '预付记录'],
                  ['supplier', '供应商'],
                  ['amount', '预付金额', 'money'],
                  ['open', '可核销余额', 'money'],
                  ['source', '来源指令']
                ]}
                actions={p =>
                  canMaintainFunds && p.open > 0 ? (
                    <Button
                      type="link"
                      onClick={() =>
                        setTask({
                          title: '核销预付款',
                          values: {date: '2026-09-30', rows: [{}]},
                          fields: [dateField],
                          content: () => (
                            <AllocationFields
                              choices={opts(
                                state.payables.filter(
                                  a => payableOpen(a) > 0 && a.supplier === p.supplier && recordAllowed(state, user, a)
                                ),
                                'id',
                                a =>
                                  a.id +
                                  ' 可核销 ' +
                                  money(payableOpen(a)) +
                                  (payableOpen(a) < a.open
                                    ? '（在途付款占用 ' + money(a.open - payableOpen(a)) + '）'
                                    : '')
                              )}
                              label="应付单"
                            />
                          ),
                          apply: (s, v) =>
                            treasuryAction(
                              s,
                              'preclear',
                              {
                                requestId: requestId('PRECLEAR'),
                                prepayment: p.id,
                                date: v.date,
                                rows: v.rows.map(r => ({payable: r.target, amount: cents(r.amount)}))
                              },
                              user
                            )
                        })
                      }
                    >
                      核销应付
                    </Button>
                  ) : null
                }
              />
            )
          },
          {
            key: 'allocations',
            label: '订单保障分配',
            children: (
              <Grid
                rows={state.allocations
                  .filter(a => recordAllowed(state, user, a))
                  .map(a => ({...a, currencyLabel: a.currency || 'CNY（历史本位币）'}))}
                columns={[
                  ['fund', '到账流水'],
                  ['order', '销售订单', 'source'],
                  ['amount', '已分配金额', 'money'],
                  ['used', '已核销金额', 'money'],
                  ['currencyLabel', '币种']
                ]}
                onSource={onSource}
                actions={a =>
                  canMaintainFunds && a.amount > a.used ? (
                    <Button
                      type="link"
                      onClick={() => {
                        const id = requestId('RELEASE');
                        setTask({
                          title: '解除未用订单保障',
                          values: {amount: (a.amount - a.used) / 100},
                          fields: [{key: 'amount', label: '解除金额', type: 'money'}, reasonField],
                          apply: (s, v) =>
                            treasuryAction(
                              s,
                              'release',
                              {requestId: id, allocation: a.id, amount: cents(v.amount), reason: v.reason},
                              user
                            )
                        });
                      }}
                    >
                      解除保障
                    </Button>
                  ) : null
                }
              />
            )
          },
          {
            key: 'matching',
            label: '核销记录',
            children: (
              <Grid
                rows={[
                  ...(state.cashMatches || [])
                    .filter(m => recordAllowed(state, user, m))
                    .map(m => ({...m, type: '应收', target: m.receivable})),
                  ...(state.paymentMatches || [])
                    .filter(m => recordAllowed(state, user, m))
                    .map(m => ({...m, type: '应付', target: m.payable}))
                ]
                  .map(m => ({
                    ...m,
                    reversed: (m.reversals || []).reduce((n, r) => n + r.amount, 0),
                    active: m.amount - (m.reversals || []).reduce((n, r) => n + r.amount, 0)
                  }))
                  .map(m => ({
                    ...m,
                    requestable:
                      m.active -
                      (state.clearingReversals || [])
                        .filter(r => r.match === m.id && ['待审核', '已批准'].includes(r.status))
                        .reduce((n, r) => n + r.amount, 0)
                  }))}
                columns={[
                  ['id', '核销记录'],
                  ['type', '方向'],
                  ['source', '办理来源'],
                  ['target', '往来单据'],
                  ['amount', '原核销金额', 'money'],
                  ['reversed', '已更正金额', 'money'],
                  ['active', '有效核销金额', 'money'],
                  ['date', '日期']
                ]}
                actions={m =>
                  m.type === '应收' && m.requestable > 0 && canRequestPayment ? (
                    <Button
                      type="link"
                      onClick={() =>
                        setTask({
                          title: '申请应收核销冲回 · ' + m.id,
                          description:
                            '原核销保留；批准并执行后生成关联冲回凭证，应收余额恢复，到账回到订单保障或自由余额。',
                          values: {amount: m.requestable / 100, date: '2026-09-30'},
                          fields: [{key: 'amount', label: '冲回金额', type: 'money'}, dateField, reasonField],
                          apply: (s, v) =>
                            treasuryAction(
                              s,
                              'requestUnclear',
                              {
                                requestId: requestId('UNCLEAR'),
                                match: m.id,
                                amount: cents(v.amount),
                                date: v.date,
                                reason: v.reason
                              },
                              user
                            )
                        })
                      }
                    >
                      申请冲回
                    </Button>
                  ) : null
                }
              />
            )
          },
          {
            key: 'reversals',
            label: '核销冲回申请',
            children: (
              <Grid
                rows={(state.clearingReversals || []).filter(r => recordAllowed(state, user, r))}
                columns={[
                  ['id', '申请编号'],
                  ['match', '原核销'],
                  ['receivable', '应收'],
                  ['customer', '客户'],
                  ['amount', '冲回金额', 'money'],
                  ['date', '冲回日期'],
                  ['status', '状态', 'status'],
                  ['reason', '冲回依据'],
                  ['reviewNote', '驳回依据'],
                  ['cancelReason', '撤回依据']
                ]}
                actions={r => (
                  <>
                    {canReviewPayment && r.status === '待审核' && !sameActor(r.maker, user.id) && (
                      <>
                        <Button
                          type="link"
                          onClick={() =>
                            transact(
                              s => treasuryAction(s, 'approveUnclear', {reversal: r.id, version: r.version}, user),
                              'approveUnclear'
                            )
                          }
                        >
                          批准冲回
                        </Button>
                        <Button
                          type="link"
                          onClick={() =>
                            setTask({
                              title: '驳回核销冲回 · ' + r.id,
                              fields: [reasonField],
                              apply: (s, v) =>
                                treasuryAction(
                                  s,
                                  'rejectUnclear',
                                  {reversal: r.id, version: r.version, reason: v.reason},
                                  user
                                )
                            })
                          }
                        >
                          驳回
                        </Button>
                      </>
                    )}
                    {canMaintainFunds &&
                      user.role === '执行员' &&
                      r.status === '已批准' &&
                      (approverBlock(r.reviewer, user) ? (
                        <Text type="secondary">{approverBlock(r.reviewer, user)}</Text>
                      ) : (
                        <Button
                          type="link"
                          onClick={() =>
                            transact(
                              s => treasuryAction(s, 'executeUnclear', {reversal: r.id, version: r.version}, user),
                              'executeUnclear'
                            )
                          }
                        >
                          执行冲回
                        </Button>
                      ))}
                    {canAccess(user, [
                      ['sameAs', () => r.maker],
                      ['modules', () => 'FUNDS'],
                      ['operations', () => 'create']
                    ]) &&
                      ['待审核', '已批准'].includes(r.status) && (
                        <Button
                          type="link"
                          onClick={() =>
                            setTask({
                              title: '撤回核销冲回 · ' + r.id,
                              fields: [reasonField],
                              apply: (s, v) =>
                                treasuryAction(
                                  s,
                                  'cancelUnclear',
                                  {reversal: r.id, version: r.version, reason: v.reason},
                                  user
                                )
                            })
                          }
                        >
                          撤回
                        </Button>
                      )}
                  </>
                )}
              />
            )
          },
          {
            key: 'reconciliation',
            label: '银行对账',
            children: (
              <BankReconciliationPanel
                state={state}
                user={user}
                transact={transact}
                setTask={setTask}
                Grid={Grid}
                onSource={onSource}
              />
            )
          }, // F-CASH-N01..N06: separate from the CASH clearing document
          {
            key: 'bank',
            label: '资金事实',
            children: (
              <Grid
                rows={(sourceCash ? [sourceCash] : state.cashEvents.filter(e => recordAllowed(state, user, e))).map(
                  e => ({...e, actualDate: e.actualDate || e.date})
                )}
                columns={[
                  ['id', '资金事件编号'],
                  ['number', '银行流水或指令'],
                  ['kind', '业务'],
                  ['direction', '收付方向', 'number'],
                  ['amount', '金额', 'money'],
                  ['actualDate', '原银行日期'],
                  ['date', '记账日期'],
                  ['source', '来源']
                ]}
              />
            )
          }
        ]}
      />
    </>
  );
}
