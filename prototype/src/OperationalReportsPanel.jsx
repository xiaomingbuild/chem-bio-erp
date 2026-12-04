import {operationAllowed, requireAccess} from './ui/access.mjs';
import React from 'react';
import {Button, Space, Select, Input, DatePicker, Typography} from 'antd';
import dayjs from 'dayjs';
import {useViewState} from './view-state.jsx';
import {operationalReport} from './domain/operational-reports.mjs';

const views = [
  ['incoming', '入库流水账'],
  ['outgoing', '出库流水账'],
  ['inSummary', '入库汇总表'],
  ['outSummary', '出库汇总表'],
  ['production', '产量统计表'],
  ['sales-shipped', '销量 · 实际发出'],
  ['sales-returned', '销量 · 实物退回'],
  ['sales-net', '销量 · 发出减退回'],
  ['sales-invoiced', '销量 · 开票减红冲'],
  ['sales-revenue', '销售 · 确认收入净额']
];
export default function OperationalReportsPanel({state, user, Grid, onSource}) {
  const [view, setView] = useViewState('operational:view', 'incoming'),
    [period, setPeriod] = useViewState('operational:period', '2026-09'),
    [keyword, setKeyword] = useViewState('operational:keyword', '');
  const report = operationalReport(state, {view, period, keyword});
  const exportRows = () => {
    requireAccess(state, user, 'export', null, 'STOCKOPS');
    const url = URL.createObjectURL(new Blob([JSON.stringify(report, null, 2)], {type: 'application/json'}));
    const a = document.createElement('a');
    a.href = url;
    a.download = period + '-' + view + '.json';
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 500);
  };
  return (
    <>
      <div className="filter-bar">
        <Select
          aria-label="统计口径"
          showSearch
          optionFilterProp="label"
          value={view}
          onChange={setView}
          options={views.map(([value, label]) => ({value, label}))}
        />
        <DatePicker
          aria-label="统计期间"
          picker="month"
          value={dayjs(period + '-01')}
          allowClear={false}
          onChange={(_, v) => setPeriod(v)}
        />
        <Input
          aria-label="统计关键词"
          placeholder="物料、客商、来源或批次"
          value={keyword}
          onChange={e => setKeyword(e.target.value)}
          allowClear
        />
        <Button disabled={!operationAllowed(user, 'export')} onClick={exportRows}>
          导出当前统计
        </Button>
      </div>
      <Space wrap>
        <Typography.Text>
          {period} · 当前授权范围 · 数量 kg · 金额 CNY · {report.scope.direction}
        </Typography.Text>
        <Typography.Text strong>
          共 {report.rows.length} 项 · 数量 {report.quantity} kg
          {view === 'sales-revenue' ||
          view === 'sales-invoiced' ||
          ['incoming', 'outgoing', 'inSummary', 'outSummary'].includes(view)
            ? ' · 金额 ' + (report.value / 100).toFixed(2) + ' 元'
            : ''}
        </Typography.Text>
      </Space>
      {view === 'production' && (
        <Typography.Paragraph type="secondary">
          按实际完工入库来源行统计；合批、拆包装、调拨不重复计入产量。
        </Typography.Paragraph>
      )}
      <Grid
        rows={report.rows}
        columns={[
          ['source', '来源单据', 'source'],
          ['date', '日期'],
          ['item', '物料'],
          ['batch', '批次'],
          ['customer', '客商'],
          ['quantity', '数量 kg', 'number'],
          ...(view === 'production' ? [] : [['value', '金额 CNY', 'money']]),
          ['sources', '汇总来源']
        ]}
        onSource={onSource}
      />
    </>
  );
}
