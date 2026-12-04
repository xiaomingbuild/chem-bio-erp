import {approverBlock, canAccess, moduleAllowed, operationAllowed, recordAllowed, sameActor} from './ui/access.mjs';

import {tokens} from '../../design-system/theme.jsx';
import React, {useState} from 'react';
import {useViewState} from './view-state.jsx';
import {Button, Space, Tabs, Drawer, Descriptions, Typography, Alert, Divider} from 'antd';
import {Status} from '../../design-system/theme.jsx';
import {purchaseAdjustmentAction, purchaseReturnQualityDate} from './domain/purchase-adjustments.mjs';
import {purchaseReceiptRows} from './domain/purchasing.mjs';

import {inventoryStatus} from './domain/inventory.mjs';
import {users} from './erp-store.mjs';
const {Text, Title} = Typography;
const money = n => (Number(n || 0) / 100).toLocaleString('zh-CN', {minimumFractionDigits: 2, maximumFractionDigits: 2});
const fields = [
  {key: 'date', label: '业务日期', type: 'date'},
  {key: 'qty', label: '本次基本数量 kg', type: 'number'},
  {key: 'reason', label: '办理依据', type: 'text'}
];
const person = id => users.find(u => u.id === id)?.name || id || '待办理';
const returnHint = (r, canRequest) => {
  if (r.remaining <= 0) return r.returned > 0 ? `已退货 ${r.returned} kg；无剩余可退量` : '已全部开票；退货须先红冲';
  if (['已放行', '让步放行'].includes(r.quality) && !r.opening && !r.qualityDate) return '缺少可追溯的质量放行依据';
  if (r.quality === '不合格') return '不合格批须先完成 MRB 处置';
  if (r.reviewStatus === '待质量复核') return '退料待独立质量复核';
  if (r.quality === '待检') return '待检批须先完成质量检验';
  if (r.destinationKind === '历史损益') return '历史损益无实物可退';
  if (r.destinationKind === '工单材料') return '先退料回库；已开票部分先红冲';
  return r.availableReturn > 0 && !canRequest ? '当前岗位无退货申请权限' : '核对本批库存、质量及未票余额';
};
export default function PurchaseAdjustmentsPanel({state, user, transact, setTask, Grid, onSource}) {
  const canRequest = canAccess(user, [
    ['modules', () => 'INVMATCH'],
    ['operations', () => 'create'],
    ['roles', () => ['经办员', '执行员']]
  ]);
  const canReview = canAccess(user, [
    ['modules', () => 'INVMATCH'],
    ['operations', () => 'approve'],
    ['roles', () => ['审核员']]
  ]);
  const canExecute = canAccess(user, [
    ['modules', () => 'INVMATCH'],
    ['operations', () => 'execute'],
    ['roles', () => ['执行员']]
  ]);
  const visibleRequests = (state.purchaseAdjustmentRequests || []).filter(r => recordAllowed(state, user, r));
  const [selected, setSelected] = useState(null),
    [tab, setTab] = useViewState('INVMATCH:adjustment-tab', 'matched'),
    record = visibleRequests.find(r => r.id === selected);
  const originalInvoice = record && state.invoices.find(i => i.id === record.invoice);
  const invoiceDocument = originalInvoice && state.docs[originalInvoice.source];
  const receiptDocument = record && state.docs[record.receipt];
  const originalMatchVoucher =
    record && state.vouchers.find(v => v.source === record.match && v.type === '采购发票匹配' && v.status !== '已作废');
  const correctionVouchers = record ? state.vouchers.filter(v => v.source === record.id && v.status !== '已作废') : [];
  const canOpenSource = (module, source) =>
    !!source &&
    canAccess(user, [
      ['modules', () => module],
      ['operations', () => 'read'],
      ['record', () => [state, source]]
    ]);
  const openRelated = id => {
    setSelected(null);
    onSource(id);
  };
  const matches = state.invoiceMatches
    .filter(m => recordAllowed(state, user, m))
    .map(m => ({
      ...m,
      number: state.invoices.find(i => i.id === m.invoice)?.number,
      remaining: m.qty - (state.purchaseCredits || []).filter(c => c.match === m.id).reduce((n, c) => n + c.qty, 0)
    }));
  const credit = m => {
    const requestId = crypto.randomUUID();
    setTask({
      title: '申请采购发票红冲',
      description:
        '红冲恢复该实收行的待票数量和暂估，不产生实物退货。已付款部分保留原银行事实，转为供应商可用预付余额。',
      values: {date: '2026-09-30', qty: m.remaining},
      fields,
      apply: (s, v) =>
        purchaseAdjustmentAction(
          s,
          'request',
          {...v, kind: '红冲', invoice: m.invoice, invoiceLine: m.invoiceLine, match: m.id, requestId},
          user
        )
    });
  };
  const requestReturn = r => {
    const requestId = crypto.randomUUID();
    setTask({
      title: '申请采购实物退货 · ' + r.batch,
      description:
        '本次退货锁定所选来源批次 ' +
        r.batch +
        '；仅使用该批已放行且仍在库、未开票的数量。已开票部分先红冲，执行时重检来源和余额。',
      values: {date: [r.reviewDate, r.qualityDate, '2026-09-30'].filter(Boolean).sort().at(-1), qty: r.availableReturn},
      fields,
      apply: (s, v) =>
        purchaseAdjustmentAction(
          s,
          'request',
          {...v, kind: '退货', receipt: r.receipt, receiptLine: r.line, preferredBatch: r.batch, requestId},
          user
        )
    });
  };
  const unmatched = state.invoices
    .filter(i => recordAllowed(state, user, i))
    .flatMap(i =>
      i.lines.map(l => ({
        ...l,
        id: i.id + ':' + l.id,
        invoice: i.id,
        invoiceLine: l.id,
        number: i.number,
        remaining: l.qty - l.matched - (l.unmatchedCredited || 0)
      }))
    )
    .filter(l => l.remaining > 0);
  const returnRows = purchaseReceiptRows(state)
    .filter(r =>
      recordAllowed(state, user, state.docs[r.receipt] || (state.openingReceipts || []).find(d => d.id === r.receipt))
    )
    .flatMap(r => {
      const origin = state.batches.find(b => b.id === r.batch),
        fromLineSide = r.opening && r.destinationKind === '工单材料';
      const returned = (state.materialReturns || [])
        .filter(
          item =>
            item.originBatch === r.batch && item.org === r.org && (!fromLineSide || item.materialLot === r.materialLot)
        )
        .map(item => ({batch: state.batches.find(b => b.id === item.batch), record: item, sourceKind: '线边退料批'}))
        .filter(item => item.batch);
      const sources = [...(fromLineSide ? [] : origin ? [{batch: origin, sourceKind: '原实收批'}] : []), ...returned];
      if (!sources.length)
        return [
          {
            ...r,
            id: r.id + ':none',
            originalBatch: r.batch,
            sourceKind: fromLineSide ? '期初工单材料' : '原实收批',
            quality: '无在库批次',
            availableReturn: 0
          }
        ];
      return sources.map(({batch, record, sourceKind}) => {
        const qualityDate = purchaseReturnQualityDate(state, batch);
        const released =
          ['已放行', '让步放行'].includes(batch.quality) &&
          (r.opening || !!qualityDate) &&
          (!record || record.status === '已放行');
        const availableReturn = released
          ? Math.max(
              0,
              Math.min(r.remaining, r.returnable ?? Infinity, batch.qty - inventoryStatus(state, batch).frozen)
            )
          : 0;
        return {
          ...r,
          id: r.id + ':' + batch.id,
          batch: batch.id,
          originalBatch: r.batch,
          sourceKind,
          quality: batch.quality,
          qualityDate,
          reviewStatus: record?.status,
          reviewDate: record?.review?.date,
          availableReturn
        };
      });
    });
  return (
    <>
      <Alert
        className="inline-error"
        showIcon
        type="info"
        title="更正保留原始来源，申请、审核、执行分别记录。退货与红冲分别办理。"
      />
      <Tabs
        activeKey={tab}
        onChange={setTab}
        items={[
          {
            key: 'matched',
            label: '已匹配发票红冲',
            children: (
              <Grid
                rows={matches}
                columns={[
                  ['number', '原发票号'],
                  ['invoiceLine', '发票行'],
                  ['receipt', '实收单', 'source'],
                  ['qty', '原匹配 kg', 'number'],
                  ['remaining', '可红冲 kg', 'number'],
                  ['gross', '原价税金额', 'money']
                ]}
                onSource={onSource}
                actions={m =>
                  canRequest &&
                  m.remaining > 0 && (
                    <Button type="link" onClick={() => credit(m)}>
                      申请红冲
                    </Button>
                  )
                }
              />
            )
          },
          {
            key: 'unmatched',
            label: '未匹配票更正',
            children: (
              <Grid
                rows={unmatched}
                columns={[
                  ['number', '原发票号'],
                  ['item', '物料'],
                  ['remaining', '未匹配可红冲 kg', 'number']
                ]}
                actions={l =>
                  canRequest && (
                    <Button type="link" onClick={() => credit({...l, id: undefined})}>
                      申请未匹配红冲
                    </Button>
                  )
                }
              />
            )
          },
          {
            key: 'returns',
            label: '实物退货',
            children: (
              <Grid
                rows={returnRows}
                columns={[
                  ['receipt', '实收单', 'source'],
                  ['line', '行'],
                  ['item', '物料'],
                  ['originalBatch', '原实收批'],
                  ['batch', '本次来源批'],
                  ['sourceKind', '批次来源'],
                  ['quality', '质量状态', 'status'],
                  ['qualityDate', '质量可退起日'],
                  ['reviewStatus', '退料复核状态', 'status'],
                  ['destinationKind', '期初去向'],
                  ['remaining', '未票余额 kg', 'number'],
                  ['availableReturn', '本批可退 kg', 'number'],
                  ['returned', '累计退货 kg', 'number']
                ]}
                onSource={onSource}
                actions={r =>
                  canRequest && r.availableReturn > 0 ? (
                    <Button type="link" onClick={() => requestReturn(r)}>
                      申请退货
                    </Button>
                  ) : (
                    <Text type="secondary">{returnHint(r, canRequest)}</Text>
                  )
                }
              />
            )
          },
          {
            key: 'requests',
            label: '更正申请与结果',
            children: (
              <Grid
                rows={visibleRequests}
                columns={[
                  ['id', '申请编号'],
                  ['kind', '类型'],
                  ['date', '日期'],
                  ['status', '状态', 'status']
                ]}
                actions={r => (
                  <Button type="link" onClick={() => setSelected(r.id)}>
                    查看更正明细
                  </Button>
                )}
              />
            )
          }
        ]}
      />
      <Drawer
        title={'采购' + (record?.kind || '更正') + ' · ' + (record?.id || '')}
        open={!!record}
        onClose={() => setSelected(null)}
        size={tokens.overlay.standard}
      >
        {record && (
          <>
            <Descriptions
              column={{xs: 1, sm: 2}}
              items={[
                {key: 'status', label: '状态', children: <Status value={record.status} />},
                {key: 'date', label: '业务日期', children: record.date},
                {key: 'maker', label: '申请人', children: person(record.maker)},
                {key: 'reviewer', label: '审核人', children: person(record.reviewer)},
                {
                  key: 'invoice',
                  label: '原发票',
                  children: state.invoices.find(i => i.id === record.invoice)?.number || '—'
                },
                {key: 'receipt', label: '实收来源', children: record.receipt || '—'},
                {key: 'batch', label: '锁定退货批次', children: record.payload.preferredBatch || '按来源批次自动分配'},
                {key: 'qty', label: '本次基本数量 kg', children: record.payload.qty},
                {key: 'reason', label: '办理依据', children: record.payload.reason}
              ]}
            />
            <Space wrap className="section-actions">
              {canOpenSource('AP', invoiceDocument) && (
                <Button onClick={() => openRelated(invoiceDocument.id)}>查看原采购发票</Button>
              )}
              {canOpenSource('RCV', receiptDocument) && (
                <Button onClick={() => openRelated(receiptDocument.id)}>查看原实收单</Button>
              )}
              {canOpenSource('VOUCH', originalMatchVoucher) && (
                <Button onClick={() => openRelated(originalMatchVoucher.id)}>查看原匹配凭证</Button>
              )}
              {correctionVouchers
                .filter(v => canOpenSource('VOUCH', v))
                .map(v => (
                  <Button key={v.id} onClick={() => openRelated(v.id)}>
                    查看本次更正凭证 · {v.id}
                  </Button>
                ))}
            </Space>
            <Title level={5}>{record.result ? '已执行结果' : '申请时测算'} · CNY</Title>
            <Descriptions
              bordered
              column={1}
              items={Object.entries(record.result || record.preview)
                .filter(([k]) =>
                  ['net', 'tax', 'gross', 'provisional', 'paidCredit', 'reducedOpen', 'cost', 'variance'].includes(k)
                )
                .map(([key, value]) => ({
                  key,
                  label: {
                    net: '未税金额',
                    tax: '税额',
                    gross: '价税合计',
                    provisional: record.kind === '红冲' ? '恢复暂估' : '冲回暂估',
                    paidCredit: '转供应商可用预付',
                    reducedOpen: '减少应付未清',
                    cost: '库存转出价值',
                    variance: '退货计价差异'
                  }[key],
                  children: money(value)
                }))}
            />
            {!!record.impacts?.length && (
              <>
                <Title level={5}>价值承接对象</Title>
                <Grid
                  rows={record.impacts
                    .filter((e, idx, rows) => e.destination || !rows.some(other => other.destination === e.batch))
                    .map((e, i) => ({
                      ...e,
                      id: String(i),
                      target: e.destination || e.batch,
                      kind: e.kind === 'order' ? '在制工单' : e.kind === 'expense' ? '已耗用成本' : '库存批次',
                      location: state.batches.find(b => b.id === (e.destination || e.batch))?.location
                    }))}
                  columns={[
                    ['target', '承接对象'],
                    ['kind', '类型'],
                    ['location', '库位'],
                    ['amount', '价值变动 CNY', 'money']
                  ]}
                />
              </>
            )}
            <Alert
              className="inline-error"
              showIcon
              type="info"
              title={
                record.result
                  ? '相关库存、暂估、应付与凭证已更新。'
                  : '执行时重新检查余额及期间；如来源已改变，保留申请并提示具体原因。'
              }
              description={record.policy?.basis}
            />
            {record.reviewNote && <Alert showIcon type="warning" title={record.reviewNote} />}
            <Divider />
            <Space wrap>
              {record.status === '待审核' &&
                (canReview && !sameActor(user.id, record.maker) ? (
                  <>
                    <Button
                      type="primary"
                      onClick={() =>
                        transact(s => purchaseAdjustmentAction(s, 'approve', {id: record.id}, user), 'approve')
                      }
                    >
                      批准更正
                    </Button>
                    <Button
                      onClick={() => {
                        setSelected(null);
                        setTask({
                          title: '驳回采购更正',
                          fields: [fields[2]],
                          apply: (s, v) => purchaseAdjustmentAction(s, 'reject', {id: record.id, ...v}, user)
                        });
                      }}
                    >
                      驳回
                    </Button>
                  </>
                ) : (
                  <Text type="secondary">等待独立审核人办理</Text>
                ))}
              {record.status === '已批准' &&
                (canExecute && !approverBlock(record.reviewer, user) ? (
                  <Button
                    type="primary"
                    onClick={() =>
                      transact(s => purchaseAdjustmentAction(s, 'execute', {id: record.id}, user), 'execute')
                    }
                  >
                    执行更正
                  </Button>
                ) : (
                  <Text type="secondary">
                    {(canExecute && approverBlock(record.reviewer, user)) || '等待往来执行员办理'}
                  </Text>
                ))}
              {['待审核', '已批准'].includes(record.status) && canRequest && sameActor(record.maker, user.id) && (
                <Button
                  onClick={() => {
                    setSelected(null);
                    setTask({
                      title: '撤回采购更正',
                      fields: [fields[2]],
                      apply: (s, v) => purchaseAdjustmentAction(s, 'cancel', {id: record.id, ...v}, user)
                    });
                  }}
                >
                  撤回
                </Button>
              )}
            </Space>
          </>
        )}
      </Drawer>
    </>
  );
}
