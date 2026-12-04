import {canAccess, moduleAllowed, operationAllowed} from './ui/access.mjs';
import {sessionStore, writeJSON} from './ui/browser-storage.mjs';
import React from 'react';
import {Typography, Button, Select, Input, DatePicker, Table, Empty, Pagination, Tag, Switch} from 'antd';
import dayjs from 'dayjs';
import {Status, tokens} from '../../design-system/theme.jsx';
import {useViewState} from './view-state.jsx';
import {
  workbenchProfiles,
  defaultProfile,
  unifiedWorkbenchTasks,
  workbenchSourceCount,
  workbenchEmptyMessage,
  openWorkbenchTask
} from './workbench.mjs';

const {Title, Text} = Typography;

export default function WorkBenchPanel({state, user, navigate, planBlock}) {
  const [profile, setProfile] = useViewState('HOME:profile:' + user.id, defaultProfile(user));
  const [mineOnly, setMineOnly] = useViewState('HOME:mineOnly:' + user.id, true);
  const [period, setPeriod] = useViewState('HOME:period', '2026-09');
  const [warehouse, setWarehouse] = useViewState('HOME:warehouse', '');
  const [search, setSearch] = useViewState('HOME:taskSearch', '');
  const [page, setPage] = useViewState('HOME:taskPage', 1);
  const [pageSize, setPageSize] = useViewState('HOME:taskPageSize', 10);
  const allRows = unifiedWorkbenchTasks(state, user, profile, {period, warehouse, search, planBlock});
  const rows = mineOnly ? allRows.filter(row => row.actionable) : allRows;
  const baseCount = unifiedWorkbenchTasks(state, user, profile, {period, planBlock}).length;
  const population = operationAllowed(user, 'read') ? workbenchSourceCount(state, user, profile) : null;
  const emptyText = workbenchEmptyMessage({
    baseCount,
    population,
    search,
    warehouse,
    hidden: allRows.length - rows.length
  });
  const currentPage = Math.min(page, Math.max(1, Math.ceil(rows.length / pageSize)));
  const warehouses = [...new Set(state.batches.map(b => b.location).filter(Boolean))];
  const showingPeriod = profile === 'finance' || profile === 'all';
  const shortcuts = {
    finance: [
      ['INVMATCH', '采购发票匹配'],
      ['FUNDS', '收付款管理'],
      ['LEDGER', '账簿报表'],
      ['COSTRUN', '成本核算']
    ],
    warehouse: [
      ['RCV', '采购收货'],
      ['STK', '库存台账'],
      ['COUNT', '库存盘点'],
      ['MOV', '库存调拨']
    ],
    production: [
      ['EQ', '设备管理'],
      ['PLAN', '生产计划'],
      ['EXEC', '投料报工']
    ],
    quality: [
      ['QC', '质量检验'],
      ['RETQC', '线边退料复核'],
      ['MRB', '不合格品处置'],
      ['TRACE', '批次追溯']
    ],
    configuration: [
      ['CFG', '管理配置'],
      ['AUTH', '权限管理'],
      ['MIG', '期初导入'],
      ['OPS', '运行与数据管理']
    ]
  };
  const quick = (
    shortcuts[profile] || [
      ...shortcuts.finance,
      ...shortcuts.warehouse,
      ...shortcuts.production,
      ...shortcuts.quality,
      ...shortcuts.configuration
    ]
  ).filter(([code]) =>
    canAccess(user, [
      ['modules', () => code],
      ['operations', () => 'read']
    ])
  );
  const openTask = row => {
    writeJSON(sessionStore, 'cb-erp-home-scroll', {
      window: window.scrollY,
      content: document.querySelector('.ant-layout-content')?.scrollTop || 0
    });
    openWorkbenchTask(row, navigate);
  };
  const stage = row => (
    <Tag color={row.taskStage === '异常查证' ? 'error' : row.taskStage === '月结检查' ? 'processing' : undefined}>
      {row.taskStage}
    </Tag>
  );
  return (
    <>
      <section className="surface">
        <div className="section-title">
          <Title level={5}>待办与需关注事项</Title>
          <Text type="secondary">
            {mineOnly ? '需要我办理' : '当前授权范围'} · 显示 {rows.length} 行
            {mineOnly && allRows.length > rows.length ? `（另有 ${allRows.length - rows.length} 项可查看）` : ''}
          </Text>
        </div>
        <div className="filter-bar home-filters">
          <div className="labeled-filter">
            <label>只看我能办</label>
            <Switch
              aria-label="只看我能办"
              checked={mineOnly}
              onChange={value => {
                setMineOnly(value);
                setPage(1);
              }}
            />
          </div>
          <div className="labeled-filter">
            <label>任务视图</label>
            <Select
              aria-label="任务视图"
              value={profile}
              options={workbenchProfiles}
              onChange={value => {
                setProfile(value);
                setPage(1);
              }}
            />
          </div>
          {showingPeriod && (
            <div className="labeled-filter">
              <label>会计期间（凭证、成本、月结）</label>
              <DatePicker
                picker="month"
                aria-label="任务会计期间"
                value={dayjs(period + '-01')}
                onChange={(_, value) => {
                  if (value) {
                    setPeriod(value);
                    setPage(1);
                  }
                }}
              />
            </div>
          )}
          {(profile === 'warehouse' || profile === 'all') && (
            <div className="labeled-filter">
              <label>库位</label>
              <Select
                aria-label="任务库位"
                allowClear
                showSearch
                placeholder="全部库位"
                value={warehouse || undefined}
                onChange={value => {
                  setWarehouse(value || '');
                  setPage(1);
                }}
                options={warehouses.map(value => ({value, label: value}))}
              />
            </div>
          )}
          <div className="labeled-filter keyword">
            <label>关键词</label>
            <Input
              aria-label="岗位任务关键词"
              placeholder="单据、对象或待办内容"
              allowClear
              value={search}
              onChange={e => {
                setSearch(e.target.value);
                setPage(1);
              }}
            />
          </div>
          <Button
            disabled={!search && !warehouse}
            onClick={() => {
              setSearch('');
              setWarehouse('');
              setPage(1);
            }}
          >
            清除关键词与库位
          </Button>
        </div>
        <Table
          className="desktop-task-table"
          size="small"
          rowKey={row => row.code + ':' + row.id + ':' + row.category}
          dataSource={rows}
          scroll={{x: 'max-content'}}
          pagination={{
            current: currentPage,
            pageSize,
            showSizeChanger: true,
            onChange: (next, size) => {
              setPage(next);
              setPageSize(size);
            }
          }}
          locale={{emptyText: <Empty description={emptyText} />}}
          columns={[
            {title: '处理层级', key: 'taskStage', render: (_, row) => stage(row)},
            {title: '任务', dataIndex: 'category'},
            {title: '办理对象', dataIndex: 'name'},
            {title: '状态', dataIndex: 'status', render: value => (value ? <Status value={value} /> : '—')},
            {title: '当前内容', dataIndex: 'detail'},
            {
              title: '操作',
              width: tokens.columns.actions,
              fixed: 'right',
              render: (_, row) => (
                <Button type="link" onClick={() => openTask(row)}>
                  {row.action}
                </Button>
              )
            }
          ]}
        />
        <div className="mobile-task-list">
          {rows.length ? (
            rows.slice((currentPage - 1) * pageSize, currentPage * pageSize).map(row => (
              <article className="task-card" key={row.code + ':' + row.id + ':' + row.category}>
                <div className="task-card-heading">
                  <Text strong>{row.category}</Text>
                  {stage(row)}
                  {row.status && <Status value={row.status} />}
                </div>
                <Text className="task-card-title">{row.name}</Text>
                <Text type="secondary" className="task-card-detail">
                  {row.detail}
                </Text>
                <Button type="link" onClick={() => openTask(row)}>
                  {row.action}
                </Button>
              </article>
            ))
          ) : (
            <Empty description={emptyText} />
          )}
          {rows.length > pageSize && (
            <Pagination simple current={currentPage} pageSize={pageSize} total={rows.length} onChange={setPage} />
          )}
        </div>
      </section>
      <section className="surface">
        <Title level={5}>常用功能</Title>
        <div className="filter-bar">
          {quick.map(([code, label]) => (
            <Button key={code} onClick={() => navigate(code)}>
              {label}
            </Button>
          ))}
        </div>
      </section>
    </>
  );
}
