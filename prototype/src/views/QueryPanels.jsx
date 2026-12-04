// WP-04 R2-3: moved verbatim from main.jsx UI(); UI() bindings come from ctx.
import React from 'react';
import {Descriptions, Space, Button, Result, Table} from 'antd';
import {Title, go, Text, tableProps, money} from '../shell/page-helpers.jsx';
import {approverBlock, docApprovers, recordAllowed, canAccess} from '../ui/access.mjs';
import {recallScopeBlock, recallClosureBlock} from '../domain/recall.mjs'; // F-TRACE-N04..N08
import {trace} from '../erp-store.mjs';
import {closeActionState} from '../domain/close-actions.mjs';
import {Status} from '../../../design-system/theme.jsx';

export function renderRecallPanel(ctx, rc) {
  const {ask, d, dataTable, state, transact, user} = ctx;

  const summary = [
    {key: 'c', label: '在库已控制', children: rc.controlled},
    {key: 't', label: '在途待接收', children: rc.transitQty || 0},
    {key: 'o', label: '在外待协同', children: rc.outsideQty || 0},
    {key: 's', label: '已售范围', children: rc.shipped},
    {key: 'r', label: '已追回', children: rc.recovered},
    {key: 'u', label: '未追回', children: Math.max(0, rc.shipped - rc.recovered)},
    {key: 'x', label: '已撤销未执行指令', children: rc.cancelledInstructions?.length || 0},
    {key: 'status', label: '召回状态', children: rc.active ? '进行中' : '已结案'}
  ];
  return (
    <>
      <Descriptions column={{xs: 1, sm: 2, lg: 4}} items={summary} />
      {rc.transit?.length > 0 && (
        <>
          <Title level={5}>在途控制</Title>
          {dataTable(rc.transit, [
            ['batch', '批次'],
            ['destination', '目的地'],
            ['qty', '数量'],
            ['status', '控制状态']
          ])}
        </>
      )}
      {rc.outside?.length > 0 && (
        <>
          <Title level={5}>在外协同</Title>
          {dataTable(rc.outside, [
            ['batch', '批次'],
            ['location', '位置'],
            ['qty', '数量'],
            ['status', '控制状态']
          ])}
        </>
      )}
      {rc.sold?.length > 0 && (
        <>
          <Title level={5}>已售客户范围</Title>
          {dataTable(rc.sold, [
            ['document', '发货单'],
            ['customer', '客户'],
            ['batch', '批次'],
            ['qty', '数量'],
            ['date', '日期']
          ])}
        </>
      )}
      {rc.cancelledInstructions?.length > 0 && (
        <>
          <Title level={5}>已撤销未执行指令</Title>
          {dataTable(rc.cancelledInstructions, [
            ['document', '单据'],
            ['code', '类型'],
            ['status', '状态'],
            ['reason', '依据']
          ])}
        </>
      )}
      {rc.recoveries?.length > 0 && (
        <>
          <Title level={5}>追回记录</Title>
          {dataTable(rc.recoveries, [
            ['batch', '隔离批'],
            ['qty', '数量'],
            ['evidence', '交接证据'],
            ['date', '日期']
          ])}
        </>
      )}
      {/* F-TRACE-N04/N08: recovery needs the approved scope; closing also needs every customer answered and the value hand-over */}
      <Space wrap>
        <Button
          disabled={
            !rc.active || user.role !== '执行员' || !!approverBlock(docApprovers(d), user) || !!recallScopeBlock(rc)
          }
          title={approverBlock(docApprovers(d), user) || recallScopeBlock(rc) || undefined}
          onClick={() => ask('recoverRecall', '登记召回追回')}
        >
          登记追回
        </Button>
        <Button
          disabled={!rc.active || user.role !== '审核员' || !!recallClosureBlock(rc)}
          title={(rc.active && recallClosureBlock(rc)) || undefined}
          onClick={() => ask('closeRecall', '召回结案')}
        >
          结案
        </Button>
      </Space>
    </>
  );
}

export function renderTracePanel(ctx, batchID) {
  const {d, recallPanel, state, user} = ctx;

  const selectedBatch = batchID || state.batches.find(b => recordAllowed(state, user, b))?.id;
  const selected = state.batches.find(b => b.id === selectedBatch);
  if (!selected || !recordAllowed(state, user, selected))
    return (
      <section className="trace-panel">
        <Result status="404" title="批次不可查看或不存在" subTitle="请从有权限的库存批次重新进入追溯。" />
      </section>
    );
  const edges = trace(state, selectedBatch).map((edge, index) => ({
      ...edge,
      key: [edge.from, edge.to, edge.source, edge.qty, index].join('|')
    })),
    rc = state.recalls.find(r => r.source === d?.id);
  const receipt = canAccess(user, [
    ['modules', () => 'RCV'],
    ['operations', () => 'read'],
    ['record', () => [state, state.docs[selected.originReceipt]]]
  ])
    ? state.docs[selected.originReceipt]
    : null;
  const traceReference = value => {
    const document = state.docs[value];
    if (document)
      return canAccess(user, [
        ['modules', () => document.code],
        ['operations', () => 'read'],
        ['record', () => [state, document]]
      ]) ? (
        <Button type="link" onClick={() => go(document.code, 'D', value)}>
          {value}
        </Button>
      ) : (
        <Text type="secondary">当前岗位不可查看</Text>
      );
    const batch = state.batches.find(b => b.id === value);
    if (batch)
      return recordAllowed(state, user, batch) ? (
        <Button
          type="link"
          onClick={() => {
            location.hash = '/TRACE/Q?batch=' + encodeURIComponent(value);
          }}
        >
          {value}
        </Button>
      ) : (
        <Text type="secondary">当前岗位不可查看</Text>
      );
    return value === '期初结转' ? value : <Text type="secondary">关联来源当前不可查看</Text>;
  };
  return (
    <section className="trace-panel">
      <Title level={5}>批次流向 · {selectedBatch}</Title>
      {selected && (
        <Descriptions
          column={{xs: 1, sm: 2, lg: 3}}
          items={[
            {key: 'item', label: '物料', children: selected.item},
            {key: 'qty', label: '当前基本量', children: `${selected.qty} kg`},
            {key: 'package', label: '包装规格', children: selected.packageSpec || '无袋装约定'},
            {
              key: 'packageVersion',
              label: '包装版本',
              children: selected.packageRule ? `V${selected.packageVersion} · ${selected.packageRule}` : '—'
            },
            {
              key: 'unitVersion',
              label: '计量版本',
              children: selected.unitRule ? `V${selected.unitVersion} · ${selected.unitRule}` : '—'
            },
            {
              key: 'receipt',
              label: '来源收货单',
              children: receipt ? (
                <Button type="link" onClick={() => go('RCV', 'D', receipt.id)}>
                  {receipt.id}
                  {selected.originLine ? ` · ${selected.originLine}` : ''}
                </Button>
              ) : selected.originReceipt ? (
                '来源记录当前不可查看'
              ) : (
                '—'
              )
            }
          ]}
        />
      )}
      <Table
        {...tableProps}
        locale={{emptyText: '该批次暂无后续流转'}}
        rowKey="key"
        dataSource={edges}
        columns={[
          ...['from', 'to', 'source'].map((key, i) => ({
            title: ['来源批次 / 工单', '去向批次 / 生产来源', '关联单据'][i],
            dataIndex: key,
            render: traceReference
          })),
          {title: '流转数量', dataIndex: 'qty', align: 'right'},
          {title: '来源质量状态', dataIndex: 'quality', render: value => value || '—'},
          {
            title: '转入成本（元）',
            dataIndex: 'amount',
            align: 'right',
            render: (value, edge) =>
              edge.costStatus === '待成本计算' ? '待成本计算' : Number.isFinite(value) ? money(value / 100) : '—'
          }
        ]} /* WP-FIX AUD-1-quality-production-11 (QA-16, U12) */
      />
      {rc && recallPanel(rc)}
    </section>
  );
}

export function renderClosePanel(ctx) {
  const {d, perform, state, user} = ctx;

  const period = d?.fields['期间'] || '2026-09',
    p = state.periods[period] || {};
  const {
    checks: rows,
    cutoffBlockers,
    transferBlockers,
    profit,
    canExecute,
    approverReason
  } = closeActionState(state, d, user, period, d?.org || user.scope || state.organization);
  const blockerTitle = items => (items.length ? '前置检查未通过：' + items.map(item => item.name).join('、') : '');
  return (
    <section className="surface">
      <Title level={5}>{period} 结账检查</Title>
      <Table
        {...tableProps}
        rowKey="id"
        dataSource={rows}
        columns={[
          {title: '检查项目', dataIndex: 'name'},
          {title: '检查结果', dataIndex: 'status', render: v => <Status value={v} />},
          {title: '依据与待处理事项', dataIndex: 'detail'},
          {
            title: '操作',
            render: (_, r) => {
              const target = (r.source && state.docs[r.source]?.code) || r.route || 'LEDGER';
              return canAccess(user, [
                ['modules', () => target],
                ['operations', () => 'read']
              ]) ? (
                <Button
                  type="link"
                  onClick={() =>
                    r.route === 'RETQC' && r.source
                      ? go('RETQC', 'L?source=' + encodeURIComponent(r.source))
                      : r.source && state.docs[r.source]
                        ? go(state.docs[r.source].code, 'D', r.source)
                        : go(r.route || 'LEDGER', r.route === 'VOUCH' ? 'Q' : 'L')
                  }
                >
                  查看来源
                </Button>
              ) : (
                <Text type="secondary">无目标功能权限</Text>
              );
            }
          }
        ]}
      />
      <Space wrap>
        {approverReason && <Text type="secondary">{approverReason}</Text>}
        {d?.code === 'CLOSE' && !p.quantity && (
          <Button
            disabled={!canExecute || cutoffBlockers.length > 0}
            title={blockerTitle(cutoffBlockers)}
            onClick={() => perform('cutoff')}
          >
            数量截止
          </Button>
        )}
        {d?.code === 'CLOSE' && !profit && (
          <Button
            disabled={!canExecute || transferBlockers.length > 0}
            title={blockerTitle(transferBlockers)}
            onClick={() => perform('prepareClose')}
          >
            生成损益结转凭证
          </Button>
        )}
        {canAccess(user, [
          ['modules', () => 'VOUCH'],
          ['operations', () => 'read']
        ]) && <Button onClick={() => go('VOUCH', 'Q')}>处理未记账凭证</Button>}
        {canAccess(user, [
          ['modules', () => 'LEDGER'],
          ['operations', () => 'read']
        ]) && <Button onClick={() => go('LEDGER')}>查看账表差异</Button>}
      </Space>
    </section>
  );
}
