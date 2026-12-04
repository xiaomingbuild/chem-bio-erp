import React, {useEffect, useMemo, useState} from 'react';
import {
  Alert,
  Button,
  Card,
  DatePicker,
  Descriptions,
  Drawer,
  Empty,
  Select,
  Space,
  Table,
  Tabs,
  Tag,
  Typography
} from 'antd';
import dayjs from 'dayjs';
import {tokens, Status} from '../../design-system/theme.jsx';
import {useViewState} from './view-state.jsx';
import {dashboardModel} from './dashboard.mjs';
import {dashboardKpiView} from './domain/dashboard-kpi.mjs'; // WP-FIX DSH-01 (§13.4)
import {MetricBars, SignedBarChart} from './DashboardChart.jsx';
const {Title, Text} = Typography;
const format = (value, unit) =>
  value === null
    ? '—'
    : Number(value).toLocaleString('zh-CN', {
        maximumFractionDigits: unit === 'CNY' ? 2 : 3,
        minimumFractionDigits: unit === 'CNY' ? 2 : 0
      });

function WorkOrderChart({rows, onOpen}) {
  if (!rows.length) return <Empty description="当前没有可见工单或完工入库记录" />;
  return (
    <div className="dashboard-workorders">
      {rows.map(row => {
        const max = Math.max(row.plan, row.finished, 1);
        return (
          <div className="dashboard-workorder" key={row.id}>
            <div className="dashboard-comparison-meta">
              <Text>
                {row.label || row.id} · {row.id}
              </Text>
              <Button
                type="link"
                onClick={() => onOpen(row.target)}
                disabled={!row.target}
                aria-label={`查看工单${row.id}`}
              >
                查看工单
              </Button>
            </div>
            <div className="dashboard-workorder-series">
              <Text type="secondary">计划 {format(row.plan, 'kg')} kg</Text>
              <div className="dashboard-comparison-track">
                <span style={{width: `${(row.plan / max) * 100}%`}} />
              </div>
            </div>
            <div className="dashboard-workorder-series">
              <Text type="secondary">已入库 {format(row.finished, 'kg')} kg</Text>
              <div className="dashboard-comparison-track actual">
                <span style={{width: `${(row.finished / max) * 100}%`}} />
              </div>
            </div>
          </div>
        );
      })}
    </div>
  );
}

function MaterialCoverageChart({available, shortage, onOpen}) {
  const sums = rows =>
    rows.reduce((map, row) => map.set(row.label, (map.get(row.label) || 0) + Number(row.value || 0)), new Map());
  const availableByItem = sums(available?.rows || []),
    shortageByItem = sums(shortage?.rows || []);
  const items = [...new Set([...availableByItem.keys(), ...shortageByItem.keys()])].sort(
    (a, b) =>
      (shortageByItem.get(b) || 0) - (shortageByItem.get(a) || 0) ||
      (availableByItem.get(b) || 0) - (availableByItem.get(a) || 0)
  );
  if (!items.length) return <Empty description="当前没有可见物料记录" />;
  return (
    <div className="dashboard-workorders">
      {items.map(item => {
        const have = availableByItem.get(item) || 0,
          need = shortageByItem.get(item) || 0,
          measured = shortage?.value !== null,
          scale = Math.max(have, need, 1);
        return (
          <div className="dashboard-workorder" key={item}>
            <Text strong>{item}</Text>
            <div className="dashboard-workorder-series">
              <Button type="link" onClick={() => onOpen('available', item)}>
                可用 {format(have, 'kg')} kg
              </Button>
              <div className="dashboard-comparison-track">
                <span style={{width: `${(have / scale) * 100}%`}} />
              </div>
            </div>
            <div className="dashboard-workorder-series">
              <Button type="link" onClick={() => onOpen('shortage', item)}>
                {measured ? `缺料 ${format(need, 'kg')} kg` : '缺料待测算'}
              </Button>
              <div className="dashboard-comparison-track actual">
                <span style={{width: measured ? `${(need / scale) * 100}%` : '0%'}} />
              </div>
            </div>
          </div>
        );
      })}
    </div>
  );
}

export default function DashboardPanel({state, user, navigate}) {
  const [period, setPeriod] = useViewState('DASH:period', '2026-09'),
    [organization, setOrganization] = useViewState('DASH:organization', ''),
    [includeUnposted, setUnposted] = useViewState('DASH:unposted', true),
    [tab, setTab] = useViewState('DASH:tab', 'overview'),
    [selected, setSelected] = useState(null),
    [sourceRecord, setSourceRecord] = useState(null);
  const authorizedModel = useMemo(
    () => dashboardModel(state, user, {period, includeUnposted}),
    [state, user, period, includeUnposted]
  );
  const effectiveOrganization =
    organization && authorizedModel.organizations.includes(organization) ? organization : '';
  const model = useMemo(
    () =>
      effectiveOrganization
        ? dashboardModel(state, user, {period, organization: effectiveOrganization, includeUnposted})
        : authorizedModel,
    [state, user, period, effectiveOrganization, includeUnposted, authorizedModel]
  );
  const all = model.groups.flatMap(g => g.metrics),
    byKey = Object.fromEntries(all.map(m => [m.key, m])),
    baseMetric = byKey[typeof selected === 'string' ? selected : selected?.key],
    metric =
      baseMetric && typeof selected === 'object'
        ? {
            ...baseMetric,
            title: baseMetric.title + ' · ' + selected.item,
            rows: baseMetric.rows.filter(row => row.label === selected.item),
            value:
              baseMetric.value === null
                ? null
                : baseMetric.rows
                    .filter(row => row.label === selected.item)
                    .reduce((sum, row) => sum + Number(row.value || 0), 0)
          }
        : baseMetric;
  const batchDetail = sourceRecord
    ? all.flatMap(item => item.rows).find(row => row.batch?.id === sourceRecord)?.batch
    : null;
  useEffect(() => {
    if (organization !== effectiveOrganization) {
      setOrganization(effectiveOrganization);
      setSelected(null);
    }
    setSourceRecord(null);
  }, [user.id, user.permissionVersion, organization, effectiveOrganization, setOrganization]);
  const active = tab === 'overview' || tab === 'kpis' || model.groups.some(g => g.key === tab) ? tab : 'overview';
  // WP-FIX DSH-01 (§13.4, Q11/Q13): the ten indicators with their configured definition and cut-off; an indicator awaiting
  // enterprise confirmation, or confirmed but not implemented, is shown as such and never computed here.
  const kpiRows = useMemo(() => dashboardKpiView(state, model), [state, model]);
  const kpiTable = (
    <Table
      rowKey="key"
      size="small"
      pagination={false}
      dataSource={kpiRows}
      columns={[
        {title: '§13.4 指标', dataIndex: 'title'},
        {title: '显示名称', dataIndex: 'label'},
        {title: '口径状态', dataIndex: 'status', render: value => <Status value={value} />},
        {
          title: '计算范围／口径',
          render: (_, r) => (r.definition && r.definition !== '待企业确认' ? r.definition : r.scope)
        },
        {title: '数据截止', render: (_, r) => `${r.cutoff} · 截至 ${r.asOf}`},
        {title: '责任数据源', render: (_, r) => (r.owner && r.owner !== '待企业确认' ? r.owner : r.source)},
        {title: '说明', dataIndex: 'message'},
        {
          title: '看板计算',
          render: (_, r) =>
            r.metrics.length ? (
              <Space wrap>
                {r.metrics.map(
                  key =>
                    byKey[key] && (
                      <Button key={key} type="link" onClick={() => setSelected(key)}>
                        {byKey[key].title}
                      </Button>
                    )
                )}
              </Space>
            ) : (
              <Text type="secondary">不计算</Text>
            )
        }
      ]}
    />
  );
  const change = (setter, value) => {
    setter(value);
    setSelected(null);
    setSourceRecord(null);
  };
  const openSource = target => {
    if (!target) return;
    setSelected(null);
    navigate(target.code, target.view || 'D', target.id);
  };
  const sourceCell = r =>
    r.target?.code === 'DASH' && r.batch ? (
      <Button
        type="link"
        onClick={() => {
          setSelected(null);
          setSourceRecord(r.batch.id);
        }}
      >
        查看批次
      </Button>
    ) : r.target ? (
      <Button type="link" onClick={() => openSource(r.target)}>
        查看来源
      </Button>
    ) : (
      <Text type="secondary">仅汇总记录</Text>
    );
  const kpis = keys => (
    <div className="dashboard-kpis">
      {keys
        .map(key => byKey[key])
        .filter(Boolean)
        .map(m => (
          <button
            type="button"
            key={m.key}
            className="dashboard-kpi"
            onClick={() => setSelected(m.key)}
            aria-label={`查看${m.title}明细及口径`}
          >
            <span className="dashboard-kpi-title">{m.title}</span>
            <strong>
              {format(m.value, m.unit)} <small>{m.value === null ? '' : m.unit}</small>
            </strong>
            <span className="dashboard-kpi-scope">
              {m.value === null ? m.emptyReason : m.scope === 'current' ? `当前快照 ${model.asOf}` : period}
            </span>
            {m.breakdown?.length > 1 && (
              <span className="dashboard-kpi-scope">
                {m.breakdown
                  .map(b => `${b.key} ${format(b.value, m.unit)}${b.value === null ? '' : m.unit}`)
                  .join('；')}
              </span>
            )}
          </button>
        ))}
    </div>
  );
  const compare = (title, keys, unit, scope) => (
    <Card title={title} extra={<Tag>{scope}</Tag>} className="dashboard-chart-card">
      <MetricBars metrics={keys.map(key => byKey[key])} unit={unit} onOpen={setSelected} />
    </Card>
  );
  const trend = model.trend.map(point => ({...point, key: point.period, label: point.period.slice(2)}));
  const revenueChart = model.trend.length ? (
    <Card
      title="收入确认净额 · 近六个月"
      extra={<Text type="secondary">CNY · 负值在零线下方</Text>}
      className="dashboard-chart-card"
    >
      <SignedBarChart
        points={trend}
        unit="CNY"
        onOpen={point => {
          setPeriod(point.period);
          setSelected('recognized');
        }}
      />
      <Text type="secondary">点击月份查看当期来源；无业务记录的月份不当作零收入。</Text>
    </Card>
  ) : null;
  const workOrderChart = byKey.output ? (
    <Card title="工单计划与实际入库" extra={<Tag>当前工单累计 · kg</Tag>} className="dashboard-chart-card">
      <WorkOrderChart rows={model.progress} onOpen={openSource} />
    </Card>
  ) : null;
  const qualityChart =
    byKey.released || byKey.pendingQC || byKey.pendingRelease || byKey.rejected || byKey.otherQuality
      ? compare(
          '当前库存批次质量状态',
          ['released', 'pendingQC', 'pendingRelease', 'rejected', 'otherQuality'],
          '批',
          `快照 ${model.asOf}`
        )
      : null;
  const inventoryChart =
    byKey.available || byKey.frozen
      ? compare('库存可用与冻结总量', ['available', 'frozen'], 'kg', `快照 ${model.asOf}`)
      : null;
  const materialChart =
    byKey.available && byKey.shortage ? (
      <Card
        title="按物料查看可用量与缺料"
        extra={<Tag>当前库存与最近保存的需求测算 · kg</Tag>}
        className="dashboard-chart-card"
      >
        <MaterialCoverageChart
          available={byKey.available}
          shortage={byKey.shortage}
          onOpen={(key, item) => setSelected({key, item})}
        />
      </Card>
    ) : null;
  const cashChart =
    byKey.cashIn || byKey.cashOut ? compare('银行收付款发生额', ['cashIn', 'cashOut'], 'CNY', period) : null;
  const balanceChart =
    byKey.ar || byKey.ap ? compare('应收与应付未结余额', ['ar', 'ap'], 'CNY', `快照 ${model.asOf}`) : null;
  const undatedChart =
    byKey.undatedAR || byKey.undatedAP
      ? compare('缺少到期日的未结往来', ['undatedAR', 'undatedAP'], 'CNY', `快照 ${model.asOf}`)
      : null;
  const ledgerPoints = ['bookRevenue', 'bookCost']
    .map(key => byKey[key])
    .filter(Boolean)
    .map(m => ({key: m.key, label: m.title, value: m.value, rows: m.rows}));
  const ledgerChart = ledgerPoints.length ? (
    <Card
      title="凭证主营收入与成本"
      extra={
        <Select
          aria-label="凭证统计口径"
          value={includeUnposted ? 'trial' : 'posted'}
          onChange={v => change(setUnposted, v === 'trial')}
          options={[
            {value: 'posted', label: '仅已记账'},
            {value: 'trial', label: '含未记账试算'}
          ]}
        />
      }
      className="dashboard-chart-card"
    >
      <SignedBarChart points={ledgerPoints} unit="CNY" onOpen={point => setSelected(point.key)} />
      <Text type="secondary">同期间、同凭证口径。试算毛利不是已结账利润；业务收入确认另列。</Text>
    </Card>
  ) : null;
  // WP-FIX UI-18: each chart card in a section keeps its own key (position in the section), so React sees no keyless list.
  const charts = items => (
    <div className="dashboard-chart-grid">
      {items.map((item, index) => (item ? <React.Fragment key={index}>{item}</React.Fragment> : null))}
    </div>
  );
  const sections = {
    overview: (
      <div className="dashboard-section">
        {kpis(['recognized', 'output', 'pendingQC', 'available'])}
        {charts([revenueChart, workOrderChart, qualityChart, materialChart, inventoryChart, cashChart, balanceChart])}
      </div>
    ),
    business: (
      <div className="dashboard-section">
        {kpis(['orders', 'delivered', 'recognized', 'gross'])}
        {charts([revenueChart, ledgerChart])}
      </div>
    ),
    production: (
      <div className="dashboard-section">
        {kpis(['output', 'yield', 'actualCycle', 'plannedCycle'])}
        {charts([workOrderChart])}
      </div>
    ),
    quality: (
      <div className="dashboard-section">
        {kpis(['pendingQC', 'pendingRelease', 'rejected', 'qualityExceptions'])}
        {charts([qualityChart])}
      </div>
    ),
    inventory: (
      <div className="dashboard-section">
        {kpis(['available', 'frozen', 'expiring', 'expired', 'shortage'])}
        {charts([materialChart, inventoryChart])}
      </div>
    ),
    funds: (
      <div className="dashboard-section">
        {kpis(['cashIn', 'cashOut', 'ar', 'ap', 'overdueAR', 'overdueAP', 'undatedAR', 'undatedAP'])}
        {charts([
          cashChart,
          balanceChart,
          compare('逾期未结余额', ['overdueAR', 'overdueAP'], 'CNY', `快照 ${model.asOf}`),
          undatedChart
        ])}
      </div>
    )
  };
  return (
    <>
      <div className="page-heading">
        <div>
          <Title level={2}>经营驾驶舱</Title>
          <Text type="secondary">经营变化、生产进度与当前风险</Text>
        </div>
        <Tag>演示数据</Tag>
      </div>
      <section className="surface dashboard-toolbar">
        <div className="filter-bar dashboard-filters">
          <Space wrap>
            <label htmlFor="dashboard-period">业务期间</label>
            <DatePicker
              id="dashboard-period"
              aria-label="驾驶舱业务期间"
              picker="month"
              allowClear={false}
              value={dayjs(period + '-01')}
              onChange={(_, v) => v && change(setPeriod, v)}
            />
            <label htmlFor="dashboard-organization">组织</label>
            <Select
              id="dashboard-organization"
              aria-label="驾驶舱组织"
              className="dashboard-organization"
              value={effectiveOrganization}
              onChange={v => change(setOrganization, v)}
              options={[
                {value: '', label: '全部授权组织'},
                ...model.organizations.map(value => ({value, label: value}))
              ]}
            />
          </Space>
          <Space wrap>
            <Tag>{period} 期间发生额</Tag>
            <Tag>当前快照 {model.asOf}</Tag>
          </Space>
        </div>
        <Text type="secondary">
          期间与当前快照采用不同时间口径；金额 CNY，库存与产量为物料基本单位数量（kg 物料合计；L
          等其他基本单位的物料按单位单列，不与 kg 合并）。
          {model.groups.some(
            group => group.key === 'business' && group.metrics.some(item => item.key === 'bookRevenue')
          )
            ? '凭证统计口径在经营专题设置。'
            : ''}
        </Text>
        {model.restricted && <Alert type="warning" showIcon title={model.restricted} />}
      </section>
      {!model.groups.length ? (
        <Empty
          description={model.restricted ? '当前授权下不展示汇总数据' : '当前没有可查询的经营指标，请检查业务模块授权'}
        />
      ) : (
        <Tabs
          activeKey={active}
          onChange={key => change(setTab, key)}
          items={[
            {key: 'overview', label: '总览', children: sections.overview},
            ...model.groups.map(group => ({key: group.key, label: group.title, children: sections[group.key]})),
            {key: 'kpis', label: '指标口径（§13.4）', children: kpiTable}
          ]}
        />
      )}
      <Drawer
        title={metric ? metric.title + ' · 明细与口径' : '指标明细'}
        open={!!metric}
        onClose={() => setSelected(null)}
        size={tokens.overlay.document}
      >
        {metric && (
          <div className="section-stack">
            <Text strong>
              {format(metric.value, metric.unit)} {metric.value === null ? '' : metric.unit}
            </Text>
            <Space wrap>
              <Tag>{metric.scope === 'current' ? `当前快照 ${model.asOf}` : period}</Tag>
              <Text type="secondary">
                {metric.rows.length} 条来源记录 · {effectiveOrganization || '全部授权组织'}
              </Text>
            </Space>
            {metric.value === null && <Alert type="warning" showIcon title={metric.emptyReason} />}
            <Alert type="info" showIcon title="指标口径" description={metric.formula} />
            <Table
              rowKey="id"
              size="small"
              scroll={{x: 'max-content'}}
              pagination={{defaultPageSize: 10, showSizeChanger: true}}
              dataSource={metric.rows}
              columns={[
                {title: '记录编号', dataIndex: 'id', width: tokens.columns.document},
                {title: '业务对象', dataIndex: 'label', width: tokens.columns.businessObject},
                {title: '日期', dataIndex: 'date'},
                {title: '状态', dataIndex: 'status'},
                {
                  title: '指标依据值',
                  render: (_, r) => format(r.value, r.unit || metric.unit) + ' ' + (r.unit || metric.unit)
                },
                {title: '说明', dataIndex: 'note', width: tokens.columns.guideAction},
                {title: '业务来源', render: (_, r) => sourceCell(r)}
              ]}
            />
            {metric.route && (
              <Button
                onClick={() => {
                  setSelected(null);
                  navigate(metric.route);
                }}
              >
                进入生产计划
              </Button>
            )}
          </div>
        )}
      </Drawer>
      <Drawer
        title={batchDetail ? '批次详情 · ' + batchDetail.id : '批次详情'}
        open={!!batchDetail}
        onClose={() => setSourceRecord(null)}
        size={tokens.overlay.compact}
      >
        {batchDetail && (
          <Descriptions
            column={1}
            items={[
              ['id', '批次编号'],
              ['item', '物料'],
              ['quality', '质量状态'],
              ['qty', '账面数量（基本单位）'],
              ['location', '库位'],
              ['org', '组织'],
              ['expires', '有效期']
            ].map(([key, label]) => ({key, label, children: batchDetail[key] ?? '—'}))}
          />
        )}
      </Drawer>
    </>
  );
}
