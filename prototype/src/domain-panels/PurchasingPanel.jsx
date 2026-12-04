// WP-04 R3: moved verbatim from DomainPanels.jsx (declarations in their original order).
import {canAccess, recordAllowed} from '../ui/access.mjs';
import PurchaseAdjustmentsPanel from '../PurchaseAdjustmentsPanel.jsx';
import {useViewState} from '../view-state.jsx';
import React, {useState, useEffect, useContext} from 'react';
import {Space, Button, Table, InputNumber, Select, Modal, Drawer, Tabs, Descriptions, Alert} from 'antd';
import {tokens} from '../../../design-system/theme.jsx';
import {purchaseReceiptRows, invoiceMatchAction, purchaseExceptionAction} from '../domain/purchasing.mjs';
import {invoiceMatchBlock} from '../domain/invoice-match-availability.mjs'; // WP-FIX CLOSE-ui-p2-3
import {lineLabel, receiptLineLabel} from '../ui/business-labels.mjs'; // WP-FIX CLOSE-ui-p2-4 (UI-09)
import {Title, Text, ReferenceLabels, money, opts, common, requestId, DateValue, Grid, reasonField} from './shared.jsx';

export function PurchasingPanel({state, user, transact, setTask, onSource, navigate}) {
  const labels = useContext(ReferenceLabels);
  const visibleInvoices = state.invoices.filter(i => recordAllowed(state, user, i)),
    visiblePayables = state.payables.filter(p => recordAllowed(state, user, p));
  const [selected, setSelected] = useState(null),
    invoice = visibleInvoices.find(i => i.id === selected),
    [selectedMatch, setSelectedMatch] = useState(null),
    [allocations, setAllocations] = useState([]),
    [matchDate, setMatchDate] = useViewState('INVMATCH:date', '2026-09-30'),
    [tab, setTab] = useViewState('INVMATCH:tab', 'invoice');
  const [matchError, setMatchError] = useState(''),
    [matchNotice, setMatchNotice] = useState(''),
    [matching, setMatching] = useState(false);
  const canMatch = canAccess(user, [
    ['modules', () => 'INVMATCH'],
    ['operations', () => 'execute'],
    ['roles', () => ['经办员', '执行员']]
  ]);
  const receiptRows = purchaseReceiptRows(state).filter(r =>
    recordAllowed(state, user, state.docs[r.receipt] || (state.openingReceipts || []).find(d => d.id === r.receipt))
  );
  const visibleMatches = state.invoiceMatches.filter(m => visibleInvoices.some(i => i.id === m.invoice));
  const visibleExceptions = (state.purchaseMatchExceptions || []).filter(row =>
    visibleInvoices.some(i => i.id === row.invoice)
  );
  const exceptionRows = visibleExceptions.map(row => ({
    ...row,
    number: visibleInvoices.find(i => i.id === row.invoice)?.number || row.invoice,
    summary: row.differences
      .map(
        item =>
          `${item.receipt}/${item.receiptLine} ${item.qty}kg：未税差 ${money(item.netDifference)}，税额差 ${money(item.taxDifference)}`
      )
      .join('；')
  }));
  const visibleAdjustmentIds = new Set(
    (state.purchaseAdjustmentRequests || [])
      .filter(r => visibleInvoices.some(i => i.id === r.payload?.invoice))
      .map(r => r.id)
  );
  const visibleValueEvents = state.valueEvents.filter(
    e => visibleMatches.some(m => m.id === e.source) || visibleAdjustmentIds.has(e.source)
  );
  const matchDetail = visibleMatches.find(m => m.id === selectedMatch),
    matchVoucher = matchDetail && state.vouchers.find(v => v.source === matchDetail.id);
  const canOpenValueDestination = id => {
    const batch = state.batches.find(b => b.id === id);
    if (batch)
      return canAccess(user, [
        ['modules', () => 'STOCKOPS'],
        ['operations', () => 'read'],
        ['record', () => [state, batch]]
      ]);
    const doc = state.docs[id];
    return (
      !!doc &&
      canAccess(user, [
        ['modules', () => doc.code],
        ['operations', () => 'read'],
        ['record', () => [state, doc]]
      ])
    );
  };
  const openValueDestination = id => {
    setSelectedMatch(null);
    if (state.batches.some(b => b.id === id)) navigate('STOCKOPS', 'L?batch=' + encodeURIComponent(id));
    else onSource(id);
  };
  const valueActions = e => (
    <>
      {visibleMatches.some(m => m.id === e.source) && (
        <Button type="link" onClick={() => setSelectedMatch(e.source)}>
          查看匹配与凭证
        </Button>
      )}
      {canOpenValueDestination(e.destination) && (
        <Button type="link" onClick={() => openValueDestination(e.destination)}>
          查看承接对象
        </Button>
      )}
    </>
  );
  const sourceId = new URLSearchParams(location.hash.split('?')[1] || '').get('source');
  const sourceInvoice = visibleInvoices.find(i => i.id === sourceId || i.source === sourceId);
  const sourceException = visibleExceptions.find(row => row.id === sourceId);
  const sourceReceipt = receiptRows.find(r => r.id === sourceId || r.receipt === sourceId);
  const sourcePayable = visiblePayables.find(p => p.id === sourceId);
  const start = i => {
    setMatchError('');
    setMatchNotice('');
    setSelected(i.id);
    setMatchDate(current => (current < i.date ? i.date : current));
    setAllocations([
      {
        id: requestId('ROW'),
        invoiceLine: i.lines.find(l => l.qty > l.matched + (l.unmatchedCredited || 0))?.id,
        receipt: '',
        receiptLine: '',
        qty: 0
      }
    ]);
  };
  useEffect(() => {
    if (sourceInvoice) {
      setTab('invoice');
      if (
        canMatch &&
        sourceInvoice.status !== '差异待处理' &&
        sourceInvoice.lines.some(l => l.qty > l.matched + (l.unmatchedCredited || 0))
      )
        start(sourceInvoice);
    } else if (sourceException) setTab('exceptions');
    else if (sourceReceipt) setTab('receipts');
    else if (sourcePayable) setTab('payables');
  }, [sourceId]);
  const confirmMatching = async () => {
    setMatching(true);
    setMatchError('');
    let failure, pendingException;
    const matchRequest = requestId('MATCH');
    try {
      const ok = await transact(s => {
        try {
          const next = invoiceMatchAction(
            s,
            {
              invoice: invoice.id,
              version: invoice.version,
              date: matchDate,
              requestId: matchRequest,
              allocations: allocations.map(({id, ...a}) => a)
            },
            user
          );
          pendingException = next.purchaseMatchExceptions?.find(row => row.request === matchRequest);
          return next;
        } catch (e) {
          failure = e.message;
          throw e;
        }
      }, 'match');
      if (ok) {
        setSelected(null);
        setMatchNotice(
          pendingException ? '与已完成结算的价税金额存在差异，未生成应付或凭证；已加入待差异处理队列。' : ''
        );
      } else setMatchError(failure || '匹配未完成，请核对当前资料后重试');
    } finally {
      setMatching(false);
    }
  };
  return (
    <>
      <Space wrap className="inline-error">
        <Button onClick={() => navigate('RCV')}>实收与暂估</Button>
        <Button onClick={() => navigate('FUNDS')}>付款与核销</Button>
      </Space>
      {matchNotice && (
        <Alert
          className="inline-error"
          type="warning"
          showIcon
          title={matchNotice}
          action={
            <Button
              type="link"
              onClick={() => {
                setTab('exceptions');
                setMatchNotice('');
              }}
            >
              查看待处理差异
            </Button>
          }
        />
      )}
      {visibleExceptions.length > 0 && (
        <Alert
          className="inline-error"
          type="info"
          showIcon
          title={`当前有 ${visibleExceptions.length} 条发票价税差异待处理`}
          description="未配置容差时按零容差处理；系统保留发票、结算或实收暂估来源，不自动生成应付或凭证，也不提供绕过复核的放行入口。"
        />
      )}
      <Tabs
        activeKey={tab}
        onChange={setTab}
        items={[
          {
            key: 'invoice',
            label: '采购发票核对',
            children: (
              <Grid
                rows={sourceInvoice ? [sourceInvoice] : visibleInvoices}
                columns={[
                  ['number', '发票号'],
                  ['supplier', '供应商'],
                  ['date', '日期'],
                  ['total', '价税合计', 'money'],
                  ['matchedAmount', '已匹配金额', 'money'],
                  ['status', '匹配状态', 'status'],
                  ['source', '登记单', 'source']
                ]}
                onSource={onSource}
                actions={i => {
                  if (
                    !canMatch ||
                    i.status === '差异待处理' ||
                    !i.lines.some(l => l.qty > l.matched + (l.unmatchedCredited || 0))
                  )
                    return null;
                  const block = invoiceMatchBlock(state, i);
                  return block ? (
                    <Text type="secondary" data-match-block>
                      {block}
                    </Text>
                  ) : (
                    <Button type="link" onClick={() => start(i)}>
                      匹配未票余额
                    </Button>
                  );
                }}
              />
            )
          } /* WP-FIX CLOSE-ui-p2-3: the reason replaces the button when matching must go through settlement */,
          {
            key: 'exceptions',
            label: `待差异处理${visibleExceptions.length ? ` · ${visibleExceptions.length}` : ''}`,
            children: (
              <Grid
                rows={exceptionRows}
                columns={[
                  ['number', '发票号'],
                  ['settlement', '采购结算版本', 'source'],
                  ['date', '登记日期'],
                  ['status', '状态', 'status'],
                  ['summary', '差异摘要'],
                  ['reason', '处理依据']
                ]}
                onSource={onSource}
                actions={row => (
                  <Space wrap>
                    <Button type="link" onClick={() => onSource(row.source)}>
                      查看发票登记
                    </Button>
                    {row.settlement && (
                      <Button type="link" onClick={() => onSource(row.settlement)}>
                        查看采购结算
                      </Button>
                    )}
                    {row.status === '待差异处理' &&
                      canAccess(user, [
                        ['roles', () => ['审核员']],
                        ['differentFrom', () => row.maker],
                        ['modules', () => 'INVMATCH'],
                        ['operations', () => 'approve']
                      ]) && (
                        <Button
                          type="link"
                          onClick={() =>
                            setTask({
                              title: '退回供应商补正 · ' + row.number,
                              description:
                                '作废尚未匹配的原发票并保留差异记录；供应商补正后另行登记新发票。接受差额的处理口径待企业确认。',
                              fields: [reasonField],
                              apply: (s, v) =>
                                purchaseExceptionAction(s, 'return', {exception: row.id, reason: v.reason}, user)
                            })
                          }
                        >
                          退回补正
                        </Button>
                      )}
                  </Space>
                )}
              />
            )
          },
          {
            key: 'payables',
            label: '应付余额',
            children: (
              <Grid
                rows={sourcePayable ? [sourcePayable] : visiblePayables}
                columns={[
                  ['id', '应付编号'],
                  ['supplier', '供应商'],
                  ['source', '业务来源', 'source'],
                  ['type', '应付类型'],
                  ['amount', '应付金额', 'money'],
                  ['open', '未付余额', 'money'],
                  ['date', '业务日期']
                ]}
                onSource={onSource}
              />
            )
          },
          {
            key: 'receipts',
            label: '实收未票余额',
            children: (
              <Grid
                rows={sourceReceipt ? [sourceReceipt] : receiptRows}
                columns={[
                  ['receipt', '实收或期初来源', 'source'],
                  ['legacyKey', '原系统明细号'],
                  ['line', '行'],
                  ['destinationKind', '期初去向'],
                  ['order', '工单', 'source'],
                  ['item', '物料'],
                  ['qty', '承接基本量', 'number'],
                  ['matched', '已匹配量', 'number'],
                  ['remaining', '未匹配量', 'number'],
                  ['openValue', '暂估余额', 'money'],
                  ['quality', '质量状态', 'status']
                ]}
                onSource={onSource}
              />
            )
          },
          {
            key: 'matches',
            label: '匹配分配明细',
            children: (
              <Grid
                rows={visibleMatches.map(m => ({
                  ...m,
                  invoiceLine: lineLabel(state.invoices.find(i => i.id === m.invoice)?.lines, m.invoiceLine),
                  receiptLine: receiptLineLabel(state, m.receipt, m.receiptLine, {withReceipt: false})
                }))}
                columns={[
                  ['invoice', '发票'],
                  ['invoiceLine', '发票行'],
                  ['receipt', '实收单', 'source'],
                  ['receiptLine', '实收行'],
                  ['qty', '基本数量', 'number'],
                  ['net', '未税金额', 'money'],
                  ['tax', '税额', 'money'],
                  ['delta', '价差', 'money']
                ]}
                onSource={onSource}
                actions={m => (
                  <Button type="link" onClick={() => setSelectedMatch(m.id)}>
                    查看来源与凭证
                  </Button>
                )}
              />
            )
          },
          {
            key: 'values',
            label: '价差去向',
            children: (
              <Grid
                rows={visibleValueEvents}
                columns={[
                  ['source', '结算或更正来源'],
                  ['destination', '承接对象'],
                  ['account', '会计科目'],
                  ['amount', '调整金额', 'money'],
                  ['period', '期间']
                ]}
                actions={valueActions}
              />
            )
          },
          {
            key: 'adjustments',
            label: '采购红冲与退货',
            children: (
              <PurchaseAdjustmentsPanel
                state={state}
                user={user}
                transact={transact}
                setTask={setTask}
                Grid={Grid}
                onSource={onSource}
              />
            )
          }
        ]}
      />
      <Modal
        open={!!invoice}
        title={invoice ? '匹配采购发票 · ' + invoice.number : ''}
        width={tokens.overlay.wide}
        okText="确认匹配"
        cancelText="关闭"
        onCancel={() => setSelected(null)}
        onOk={confirmMatching}
        confirmLoading={matching}
      >
        {invoice && (
          <>
            {matchError && <Alert className="inline-error" type="error" showIcon title={matchError} />}
            <div className="filter-bar">
              <label>匹配记账日期</label>
              <DateValue aria-label="匹配记账日期" value={matchDate} onChange={setMatchDate} />
            </div>
            <Grid
              rows={invoice.lines.map(l => ({...l, lineNo: lineLabel(invoice.lines, l.id, {item: false})}))}
              columns={[
                ['lineNo', '发票行'],
                ['item', '物料'],
                ['qty', '基本数量', 'number'],
                ['matched', '已匹配', 'number'],
                ['net', '未税金额', 'money'],
                ['tax', '税额', 'money']
              ]}
            />
            <Table
              {...common}
              pagination={false}
              dataSource={allocations}
              columns={[
                {
                  title: '发票行',
                  render: (_, r) => (
                    <Select
                      aria-label="匹配发票行"
                      value={r.invoiceLine}
                      options={opts(
                        invoice.lines,
                        'id',
                        l =>
                          lineLabel(invoice.lines, l.id) + ' 剩余 ' + (l.qty - l.matched - (l.unmatchedCredited || 0))
                      )}
                      onChange={invoiceLine =>
                        setAllocations(a => a.map(x => (x.id === r.id ? {...x, invoiceLine} : x)))
                      }
                    />
                  )
                },
                {
                  title: '实收来源行',
                  render: (_, r) => (
                    <Select
                      aria-label="匹配实收行"
                      className="source-select"
                      value={r.receipt ? r.receipt + ':' + r.receiptLine : undefined}
                      options={receiptRows
                        .filter(
                          a =>
                            a.supplier === invoice.supplier &&
                            a.currency === invoice.currency &&
                            a.item === invoice.lines.find(l => l.id === r.invoiceLine)?.item &&
                            a.remaining > 0
                        )
                        .map(a => ({
                          value: a.id,
                          label:
                            (labels[a.receipt] || a.receipt) +
                            ' ' +
                            receiptLineLabel(state, a.receipt, a.line, {withReceipt: false}).replace(/ · .*$/, '') +
                            ' ' +
                            (a.destinationKind || '实收') +
                            ' ' +
                            a.item +
                            ' 剩余 ' +
                            a.remaining
                        }))}
                      onChange={id => {
                        const row = receiptRows.find(a => a.id === id);
                        setAllocations(a =>
                          a.map(x => (x.id === r.id ? {...x, receipt: row.receipt, receiptLine: row.line} : x))
                        );
                      }}
                    />
                  )
                },
                {
                  title: '本次匹配基本量',
                  render: (_, r) => (
                    <InputNumber
                      className="full-control"
                      aria-label="本次匹配数量"
                      min={0}
                      precision={6}
                      value={r.qty}
                      onChange={qty => setAllocations(a => a.map(x => (x.id === r.id ? {...x, qty} : x)))}
                    />
                  )
                },
                {
                  title: '操作',
                  render: (_, r) => (
                    <Button type="link" onClick={() => setAllocations(a => a.filter(x => x.id !== r.id))}>
                      删除
                    </Button>
                  )
                }
              ]}
            />
            <Button
              className="add-line"
              onClick={() =>
                setAllocations([
                  ...allocations,
                  {id: requestId('ROW'), invoiceLine: invoice.lines[0].id, receipt: '', receiptLine: '', qty: 0}
                ])
              }
            >
              增加匹配行
            </Button>
            <Alert
              className="add-line"
              type="info"
              showIcon
              title="匹配只影响暂估、应付与价差，不重复增加库存。数量以基本单位显示。"
            />
          </>
        )}
      </Modal>
      <Drawer
        title={matchDetail ? '匹配来源与凭证 · ' + matchDetail.id : ''}
        open={!!matchDetail}
        onClose={() => setSelectedMatch(null)}
        size={tokens.overlay.standard}
      >
        {matchDetail && (
          <>
            <Descriptions
              column={1}
              bordered
              items={[
                {
                  key: 'invoice',
                  label: '采购发票',
                  children: visibleInvoices.find(i => i.id === matchDetail.invoice)?.number || matchDetail.invoice
                },
                {
                  key: 'invoiceLine',
                  label: '发票行',
                  children: lineLabel(
                    state.invoices.find(i => i.id === matchDetail.invoice)?.lines,
                    matchDetail.invoiceLine
                  )
                },
                {
                  key: 'receipt',
                  label: '实收来源行',
                  children: receiptLineLabel(state, matchDetail.receipt, matchDetail.receiptLine)
                },
                {key: 'batch', label: '来源批次', children: matchDetail.batch},
                {key: 'qty', label: '匹配基本量 kg', children: matchDetail.qty},
                {key: 'delta', label: '结算价差 CNY', children: money(matchDetail.delta)},
                {key: 'date', label: '记账日期', children: matchDetail.date}
              ]}
            />
            <Space wrap className="section-actions">
              {canAccess(user, [
                ['modules', () => 'AP'],
                ['operations', () => 'read']
              ]) &&
                state.docs[matchDetail.source] && (
                  <Button
                    onClick={() => {
                      setSelectedMatch(null);
                      onSource(matchDetail.source);
                    }}
                  >
                    查看发票登记单
                  </Button>
                )}
              {canAccess(user, [
                ['modules', () => 'RCV'],
                ['operations', () => 'read']
              ]) &&
                state.docs[matchDetail.receipt] && (
                  <Button
                    onClick={() => {
                      setSelectedMatch(null);
                      onSource(matchDetail.receipt);
                    }}
                  >
                    查看实收单
                  </Button>
                )}
              {canOpenValueDestination(matchDetail.batch) && (
                <Button onClick={() => openValueDestination(matchDetail.batch)}>查看来源批次</Button>
              )}
              {matchVoucher &&
                canAccess(user, [
                  ['modules', () => 'VOUCH'],
                  ['operations', () => 'read'],
                  ['record', () => [state, matchVoucher]]
                ]) && (
                  <Button
                    onClick={() => {
                      setSelectedMatch(null);
                      onSource(matchVoucher.id);
                    }}
                  >
                    查看匹配凭证
                  </Button>
                )}
            </Space>
            <Title level={5}>本次价差去向</Title>
            <Grid
              nested
              rows={state.valueEvents.filter(e => e.source === matchDetail.id)}
              columns={[
                ['destination', '承接对象'],
                ['account', '会计科目'],
                ['amount', '调整金额', 'money'],
                ['date', '记账日期']
              ]}
              actions={e =>
                canOpenValueDestination(e.destination) && (
                  <Button type="link" onClick={() => openValueDestination(e.destination)}>
                    查看承接对象
                  </Button>
                )
              }
            />
          </>
        )}
      </Drawer>
    </>
  );
}
