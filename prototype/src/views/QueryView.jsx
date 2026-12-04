// WP-04 R2-3: moved verbatim from main.jsx UI(); UI() bindings come from ctx.
import React from 'react';
import {date, trace} from '../erp-store.mjs';
import ResearchPanel from '../ResearchPanel.jsx';
import {go, modules, tableProps, Title, money, BusinessDate} from '../shell/page-helpers.jsx';
import {ContractPanel} from '../ContractPanel.jsx';
import {TransferPanel} from '../TransferPanel.jsx';
import HazardPanel from '../HazardPanel.jsx'; // F-HAZ-N01..N06
import ResiduePanel from '../ResiduePanel.jsx';
import {Table, Button, Input, Typography} from 'antd';
import {canAccess, recordAllowed} from '../ui/access.mjs';
import {inventoryStatus} from '../domain/inventory.mjs';
import {Status} from '../../../design-system/theme.jsx';
import ApprovalMigrationPanel from '../ApprovalMigrationPanel.jsx';
import {formatDisplayValue} from '../ui/display-format.mjs'; // WP-FIX UI-09 / UI-16
import {productionEquipment} from '../ui/draft-patches.mjs'; // WP-FIX AUD-1-ui-e2e-1/-9
import {closeActionState} from '../domain/close-actions.mjs';
import {SearchOutlined, DownloadOutlined} from '@ant-design/icons';

export function renderQueryRows(ctx) {
  const {c, dateFrom, dateTo, docs, hash, query, state, user} = ctx;

  let rows =
    c === 'VAR'
      ? Object.values(state.docs)
          .filter(x => x.code === 'VAR' && x.status === '已完成')
          .map(x => ({id: x.id, source: x.id, org: x.org, date: x.date, ...x.calculation}))
      : c === 'STK'
        ? state.batches
        : c === 'PLAN' || c === 'EQ'
          ? state.reservations
          : c === 'AUTH'
            ? state.published.filter(p => p.code === c).flatMap(p => p.lines.map(l => ({...l, source: p.source})))
            : c === 'EVENT'
              ? state.events
              : c === 'VOUCH'
                ? state.vouchers
                : c === 'AP'
                  ? state.payables
                  : c === 'AR'
                    ? state.receivables
                    : c === 'CREDIT'
                      ? state.funds
                      : c === 'RCV'
                        ? state.estimates
                        : c === 'TRACE'
                          ? state.recalls
                          : ['ALLOC', 'WIP', 'VAR', 'JOINT'].includes(c)
                            ? state.costs.filter(x => state.docs[x.source]?.code === c)
                            : state.published.filter(p => p.code === c);
  if (
    !rows.length &&
    !['STK', 'PLAN', 'EQ', 'AUTH', 'EVENT', 'VOUCH', 'AP', 'AR', 'CREDIT', 'RCV', 'TRACE'].includes(c)
  )
    rows = docs.filter(x => x.code === c && x.status === '已完成');
  const batchFilter = c === 'STK' ? new URLSearchParams(hash.split('?')[1] || '').get('batch') : null;
  return rows.filter(
    x =>
      (!user.scope || (x.org || state.docs[x.source]?.org) === user.scope) &&
      (batchFilter ? x.id === batchFilter : JSON.stringify(x).includes(query)) &&
      (batchFilter ||
        !dateFrom ||
        (x.date || x.time?.slice(0, 10) || state.docs[x.source]?.date || date) >= dateFrom) &&
      (batchFilter || !dateTo || (x.date || x.time?.slice(0, 10) || state.docs[x.source]?.date || date) <= dateTo)
  );
}

export function renderQueryPage(ctx) {
  const {
    c,
    closePanel,
    d,
    dataTable,
    dateFrom,
    dateTo,
    docTable,
    download,
    hash,
    m,
    query,
    queryRows,
    setDateFrom,
    setDateTo,
    setQuery,
    state,
    tracePanel,
    transact,
    user,
    voucherTable
  } = ctx;

  if (c === 'RD') {
    const params = new URLSearchParams(hash.split('?')[1] || '');
    return (
      <ResearchPanel
        state={state}
        user={user}
        transact={transact}
        navigate={go}
        modules={modules}
        projectId={params.get('project') || ''}
        initialTab={params.get('tab') || ''}
      />
    );
  }
  if (c === 'CTR')
    return (
      <ContractPanel
        state={state}
        user={user}
        transact={transact}
        navigate={go}
        onExport={rows => download('合同履约-查询结果.json', rows)}
      />
    );
  if (c === 'MOV')
    return (
      <TransferPanel
        state={state}
        user={user}
        transact={transact}
        navigate={go}
        onExport={rows => download('库存调拨-查询结果.json', rows)}
      />
    );
  if (c === 'HAZ') return <HazardPanel state={state} user={user} transact={transact} navigate={go} />; // F-HAZ: zone rules, inbound checks and threshold warnings
  if (c === 'ENV') return <ResiduePanel state={state} user={user} transact={transact} navigate={go} />; // F-ENV-N01
  const rows = queryRows();
  // The export button exports exactly the result set the page displays.
  let body,
    exported = rows;
  if (c === 'VOUCH') body = voucherTable(rows);
  else if (c === 'STK')
    body = (
      <Table
        {...tableProps}
        rowKey="id"
        dataSource={rows}
        columns={[
          {
            title: '批次',
            dataIndex: 'id',
            render: id2 =>
              canAccess(user, [
                ['modules', () => 'TRACE'],
                ['operations', () => 'read']
              ]) ? (
                <Button
                  type="link"
                  onClick={() => {
                    location.hash = '/TRACE/Q?batch=' + encodeURIComponent(id2);
                  }}
                >
                  {id2}
                </Button>
              ) : (
                id2
              )
          },
          {title: '物料', dataIndex: 'item'},
          {title: '库位', dataIndex: 'location'},
          {title: '包装规格', render: (_, b) => b.packageSpec || '—'},
          {title: '包装版本', render: (_, b) => (b.packageRule ? `V${b.packageVersion} · ${b.packageRule}` : '—')},
          {title: '库存阶段', render: (_, b) => (b.transit ? '调拨在途' : '在库')},
          {title: '账面数量', dataIndex: 'qty', align: 'right'},
          {title: '冻结数量', dataIndex: 'freeze', align: 'right'},
          {
            title: '可用数量',
            align: 'right',
            render: (_, b) => inventoryStatus(state, b, undefined, state.accessDate || '2026-09-30').available
          },
          {title: '质量状态', dataIndex: 'quality', render: v2 => <Status value={v2} />}
        ]}
      />
    );
  else if (c === 'AUTH')
    body = (
      <>
        <ApprovalMigrationPanel state={state} user={user} transact={transact} navigate={go} />
        {dataTable(rows, [
          ['user', '用户'],
          ['role', '角色'],
          ['scope', '数据范围'],
          ['operation', '权限'],
          ['source', '授权单']
        ])}
      </>
    );
  else if (c === 'EVENT')
    body = dataTable(
      rows.map(r => ({...r, time: formatDisplayValue(r.time)})),
      [
        ['time', '操作时间'],
        ['document', '单据'],
        ['user', '操作人'],
        ['action', '操作'],
        ['detail', '结果']
      ]
    );
  else if (c === 'PLAN' || c === 'EQ')
    body = (
      <>
        <div className="equipment-list">
          {productionEquipment(state).map(e => (
            <div key={e.id}>
              <strong>{e.name || e.id}</strong>
              <Status value={e.state} />
              <span>{e.clean ? '清洗合格' : '待清洗验收'}</span>
            </div>
          ))}
        </div>
        {dataTable(rows, [
          ['order', '工单'],
          ['equipment', '设备'],
          ['start', '开始时间'],
          ['end', '结束时间'],
          ['status', '预约状态']
        ])}
      </>
    );
  else if (['AP', 'AR', 'RCV'].includes(c))
    body = dataTable(rows, [
      ['source', '来源单据'],
      ['type', '款项类型'],
      ['amount', '原始金额', 'money'],
      ['open', '未清余额', 'money']
    ]);
  else if (c === 'CREDIT')
    body = (
      <>
        {dataTable(rows, [
          ['id', '银行流水'],
          ['customer', '客户'],
          ['amount', '到账金额', 'money'],
          ['allocated', '已分配金额', 'money']
        ])}
        <Title level={5}>订单分配</Title>
        {dataTable(
          state.allocations.filter(a => rows.some(f => f.id === a.fund)),
          [
            ['order', '订单'],
            ['fund', '银行流水'],
            ['amount', '分配金额', 'money'],
            ['used', '已核销', 'money']
          ]
        )}
      </>
    );
  else if (c === 'TRACE') {
    body = tracePanel(query);
    // Same existence and visibility check as tracePanel; a partial or unknown batch exports nothing instead of throwing.
    const traceBatch = query || state.batches.find(b => recordAllowed(state, user, b))?.id,
      traced = state.batches.find(b => b.id === traceBatch);
    exported = traced && recordAllowed(state, user, traced) ? trace(state, traceBatch) : [];
  } else if (c === 'VAR')
    body = dataTable(
      rows.map(r => ({
        ...r,
        standardText: r.standard == null ? '标准待确认' : money(r.standard / 100),
        varianceText: r.variance == null ? '标准待确认' : money(r.variance / 100),
        completenessText: r.completeness ? r.completeness.included + ' / ' + r.completeness.total : '—'
      })),
      [
        ['source', '分析单据'],
        ['actual', '实际成本', 'money'],
        ['standardText', '标准成本'],
        ['varianceText', '差异金额'],
        ['status', '计算口径'],
        ['cutoff', '截止期间'],
        ['completenessText', '完整度']
      ]
    ); // F-VAR-N06: a missing standard is never shown as 0
  else if (['ALLOC', 'WIP', 'JOINT'].includes(c))
    body = dataTable(rows, [
      ['source', '来源单据'],
      ['order', '工单'],
      ['period', '期间'],
      ['type', '成本项目'],
      ['amount', '金额', 'money']
    ]);
  else if (c === 'CLOSE') {
    body = closePanel();
    const period = d?.fields['期间'] || '2026-09';
    exported = closeActionState(state, d, user, period, d?.org || user.scope || state.organization).checks;
  } else {
    exported = rows.map(x => state.docs[x.source] || x).filter(x => x.code);
    body = docTable(exported);
  }
  const batchFilter = c === 'STK' ? new URLSearchParams(hash.split('?')[1] || '').get('batch') : null;
  return (
    <section className="surface">
      <div className="filter-bar">
        <Input
          allowClear
          aria-label="查询条件"
          prefix={<SearchOutlined />}
          placeholder={c === 'TRACE' ? '输入批次号' : '输入单号、对象或关键词'}
          value={query}
          disabled={Boolean(batchFilter)}
          onChange={e => setQuery(e.target.value)}
        />
        <BusinessDate aria-label="开始日期" value={dateFrom} onChange={setDateFrom} />
        <BusinessDate aria-label="结束日期" value={dateTo} onChange={setDateTo} />
        {batchFilter && (
          <>
            <Typography.Text type="secondary">按批号直达，暂时忽略日期筛选</Typography.Text>
            <Button onClick={() => go('STK', 'Q')}>返回批次列表</Button>
          </>
        )}
        <Button icon={<DownloadOutlined />} onClick={() => download(m.name + '-查询结果.json', exported)}>
          导出结果
        </Button>
      </div>
      {body}
    </section>
  );
}
