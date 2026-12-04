import React from 'react';
import {Alert, Button, Descriptions, Table, Typography} from 'antd';
import {tokens} from '../../design-system/theme.jsx';
import {settlementQualityRows, settlementReceiptRows, settlementPricing} from './domain/purchasing.mjs';
import {receiptLineLabel} from './ui/business-labels.mjs'; // WP-FIX CLOSE-ui-p2-4 (UI-09): line numbers instead of line ids
export default function SettlementQualityPanel({state, document, onOpen}) {
  const balances = settlementReceiptRows(state, document);
  const rows = settlementQualityRows(state, document).map(r => ({...r, ...balances.find(b => b.line === r.line)}));
  const selected = new Set((document.lines || []).map(line => line.receiptLine || line.id));
  const selectedRows = rows.filter(row => selected.has(row.line));
  const qualityReady =
    selectedRows.length > 0 &&
    selectedRows.every(
      row =>
        (row.release && row.quality === '已放行') ||
        (state.docs[row.qualityDisposition]?.code === 'MRB' && state.docs[row.qualityDisposition]?.status === '已完成')
    );
  let pricing = document.settlementResult;
  try {
    if (document.status !== '已完成') pricing = settlementPricing(state, document);
  } catch {}
  const deductionScopes = (pricing?.rows || [])
    .map((row, index) => ({
      ...row.deductionScope,
      key: row.deductionScope?.key || String(index),
      amount: Number(row.deduction || 0) / 100
    }))
    .filter(row => row.receiptLine);
  const ref = (code, id) =>
    id ? (
      <Button type="link" onClick={() => onOpen(code, 'D', id)}>
        {id}
      </Button>
    ) : (
      '尚未完成'
    );
  const basisLabel = row =>
    row.qualityDisposition
      ? `${receiptLineLabel(state, row.receipt, row.line, {withReceipt: false})} · ${row.batch} · 检验 ${row.inspection} · 让步处置 ${row.qualityDisposition}`
      : `${receiptLineLabel(state, row.receipt, row.line, {withReceipt: false})} · ${row.batch} · 检验 ${row.inspection} · 放行 ${row.release}`;
  const releaseLabel = row =>
    row.qualityDisposition
      ? ['让步放行', '让步拆分放行'].includes(row.quality)
        ? '不适用（让步处置已放行）'
        : '让步处置未完成'
      : ref('REL', row.release);
  return (
    <section className="surface section-stack">
      <Typography.Title level={5}>实收与质量放行依据</Typography.Title>
      <Alert
        showIcon
        type={qualityReady ? 'info' : 'warning'}
        title="逐行核对质量依据"
        description="正常结算逐行引用合格检验及放行；让步结算逐行引用已完成的采购质量处置。发生金额扣减时还必须登记指标、受影响数量范围、条款版本和摘要；同一来源范围不能被多张结算单重复占用。"
      />
      <Table
        rowKey="line"
        pagination={false}
        scroll={{x: 'max-content'}}
        dataSource={rows}
        columns={[
          {title: '实收单', width: tokens.columns.document, render: (_, r) => ref('RCV', r.receipt)},
          {
            title: '来源行',
            width: tokens.columns.version,
            render: (_, r) => receiptLineLabel(state, r.receipt, r.line, {withReceipt: false})
          },
          {title: '物料', dataIndex: 'item', width: tokens.columns.item},
          {title: '批次', dataIndex: 'batch', width: tokens.columns.batch},
          {title: '实收 kg', dataIndex: 'qty', width: tokens.columns.quantity},
          {title: '本次结算 kg', dataIndex: 'settlementQty', width: tokens.columns.quantity},
          {title: '已匹配 kg', dataIndex: 'matched', width: tokens.columns.quantity},
          {title: '其他占用 kg', dataIndex: 'reserved', width: tokens.columns.quantity},
          {title: '已退货 kg', dataIndex: 'returned', width: tokens.columns.quantity},
          {title: '本单可用 kg（含本单）', dataIndex: 'available', width: tokens.columns.quantity},
          {title: '当前质量状态', dataIndex: 'quality', width: tokens.columns.status},
          {title: '采购质量处置', width: tokens.columns.document, render: (_, r) => ref('MRB', r.qualityDisposition)},
          {title: '检验报告', width: tokens.columns.document, render: (_, r) => ref('QC', r.inspection)},
          {title: '放行单/处置状态', width: tokens.columns.document, render: (_, r) => releaseLabel(r)}
        ]}
      />
      {deductionScopes.length > 0 && (
        <>
          <Typography.Title level={5}>质量扣减来源范围</Typography.Title>
          <Table
            rowKey="key"
            pagination={false}
            scroll={{x: 'max-content'}}
            dataSource={deductionScopes}
            columns={[
              {
                title: '实收行',
                width: tokens.columns.version,
                render: (_, r) =>
                  receiptLineLabel(state, document.fields?.['收货单'], r.receiptLine, {withReceipt: false})
              },
              {title: '检验报告', dataIndex: 'inspection', width: tokens.columns.document},
              {
                title: '质量处置',
                dataIndex: 'qualityDisposition',
                width: tokens.columns.document,
                render: value => value || '—'
              },
              {title: '指标', dataIndex: 'indicator', width: tokens.columns.item},
              {title: '范围起点 kg', dataIndex: 'start', width: tokens.columns.quantity},
              {title: '受影响 kg', dataIndex: 'qty', width: tokens.columns.quantity},
              {title: '条款版本', dataIndex: 'termsVersion', width: tokens.columns.document},
              {title: '扣减金额', dataIndex: 'amount', width: tokens.columns.value, render: value => value.toFixed(2)},
              {title: '摘要', dataIndex: 'reason', width: tokens.columns.narrative}
            ]}
          />
        </>
      )}
      {pricing && (
        <Descriptions
          items={[
            {key: 'net', label: '本次扣减后未税金额（本位币）', children: (pricing.net / 100).toFixed(2)},
            {key: 'tax', label: '税额（本位币）', children: ((pricing.gross - pricing.net) / 100).toFixed(2)},
            {key: 'gross', label: '价税合计（本位币）', children: (pricing.gross / 100).toFixed(2)}
          ]}
        />
      )}
      {document.settlementQualityBasis && (
        <Typography.Text type="secondary">
          送审依据：{document.settlementQualityBasis.map(basisLabel).join('；')}
        </Typography.Text>
      )}
    </section>
  );
}
