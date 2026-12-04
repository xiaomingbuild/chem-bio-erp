// WP-04 R2-3: moved verbatim from main.jsx UI(); UI() bindings come from ctx.
import React from 'react';
import {formatDisplayValue} from '../ui/display-format.mjs'; // WP-FIX UI-09 / UI-16
import {Table, Button, Space, Input, Select} from 'antd';
import {tableProps, Text, go, modules, businessName} from '../shell/page-helpers.jsx';
import {tokens, Status} from '../../../design-system/theme.jsx';
import {canReview, canExecute} from '../workbench.mjs';
import {editable, batchAction} from '../erp-store.mjs';
import {sameActor, operationAllowed} from '../ui/access.mjs';
import {SearchOutlined, DownloadOutlined} from '@ant-design/icons';

export function renderReferenceLabel(ctx, value) {
  const {state} = ctx;

  const doc = state.docs[value];
  if (doc?.legacyKey) return '期初工单 · ' + doc.legacyKey;
  const agreement = state.researchAgreements?.find(r => r.id === value);
  if (agreement) return agreement.name + ' · ' + agreement.number + ' V' + agreement.version;
  const plan = state.researchPlans?.find(r => r.id === value);
  if (plan) return plan.number + ' · ' + plan.project;
  const batch = state.batches.find(b => b.id === value);
  if (batch?.batchNo) return batch.batchNo;
  const raw = (state.importRows || []).find(r => r.id === value || r.importedId === value);
  return raw ? '期初' + raw.kind + ' · ' + raw.key : formatDisplayValue(value);
} // WP-FIX UI-16: date-times read YYYY-MM-DD HH:mm

export function renderDocTable(ctx, rows, selection) {
  const {c, page, rawState, referenceLabel, selected, setPage, setSelected, user} = ctx;

  return (
    <Table
      {...tableProps}
      className="document-table"
      pagination={{
        ...tableProps.pagination,
        current: page,
        onChange: setPage,
        showTotal: total => <Text type="secondary">共 {total} 张单据</Text>
      }}
      rowKey="id"
      rowSelection={selection ? {selectedRowKeys: selected, onChange: setSelected} : void 0}
      dataSource={rows}
      columns={[
        {
          title: '单据编号',
          dataIndex: 'id',
          width: tokens.columns.document,
          render: (id2, x) => (
            <Button type="link" className="cell-link" onClick={() => go(x.code, 'D', id2)}>
              {referenceLabel(id2)}
            </Button>
          )
        },
        {
          title: '业务类型',
          width: tokens.columns.businessType,
          render: (_, x) => modules.find(m2 => m2.code === x.code)?.name
        },
        {title: '业务对象', width: tokens.columns.businessObject, render: (_, x) => businessName(x)},
        {title: '业务日期', dataIndex: 'date', width: tokens.columns.date},
        {title: '单据状态', dataIndex: 'status', width: tokens.columns.status, render: x => <Status value={x} />},
        ...(c === 'COUNT' ? [{title: '盘点阶段', render: (_, x) => x.countBlind?.stage || '历史盘点'}] : []),
        {title: '经办人', dataIndex: 'owner', width: tokens.columns.owner},
        {title: '执行情况', dataIndex: 'execution', width: tokens.columns.execution},
        {
          title: '操作',
          fixed: 'right',
          width: tokens.columns.actions,
          render: (_, x) => (
            <Space className="table-actions" size={tokens.token.padding}>
              <Button type="link" onClick={() => go(x.code, 'D', x.id)}>
                查看
              </Button>
              {x.status === '待审核' ? (
                canReview(x, user, rawState) ? (
                  <Button type="link" onClick={() => go(x.code, 'A', x.id)}>
                    审核
                  </Button>
                ) : null
              ) : editable(x) && sameActor(x.maker, user.id) ? (
                <Button type="link" onClick={() => go(x.code, 'C', x.id)}>
                  编辑
                </Button>
              ) : x.status === '已批准' ? (
                canExecute(x, user) ? (
                  <Button type="link" onClick={() => go(x.code, 'E', x.id)}>
                    办理
                  </Button>
                ) : null
              ) : x.code === 'ISS' && x.status === '待领料签收' && sameActor(x.maker, user.id) ? (
                <Button type="link" onClick={() => go(x.code, 'D', x.id)}>
                  签收
                </Button>
              ) : x.code === 'MRB' &&
                x.status === '待关闭复核' &&
                user.role === '审核员' &&
                operationAllowed(user, 'approve') &&
                user.id !== x.maker &&
                user.id !== x.dispositionExecution?.executedBy ? (
                <Button type="link" onClick={() => go(x.code, 'D', x.id)}>
                  关闭复核
                </Button>
              ) : null}
            </Space>
          )
        }
      ]}
    />
  );
}

export function renderListPage(ctx) {
  const {
    busy,
    c,
    docTable,
    download,
    m,
    message,
    search,
    selected,
    setBatchResults,
    setSearch,
    setSelected,
    setStatus,
    status,
    transact,
    user,
    view,
    visibleDocs
  } = ctx;

  const rows =
    view === 'A'
      ? visibleDocs.filter(d2 => d2.status === '待审核')
      : view === 'E'
        ? visibleDocs.filter(
            d2 =>
              d2.status === '已批准' || (d2.code === 'MOV' && ['在途', '部分接收', '差异待处理'].includes(d2.status))
          )
        : view === 'X'
          ? visibleDocs.filter(d2 => d2.exception)
          : visibleDocs;
  return (
    <section className="surface">
      <div className="filter-bar">
        <Input
          aria-label="搜索单据"
          prefix={<SearchOutlined />}
          allowClear
          placeholder="单据编号 / 业务对象"
          value={search}
          onChange={e => setSearch(e.target.value)}
        />
        <Select
          aria-label="单据状态"
          value={status}
          onChange={setStatus}
          options={[
            '全部',
            '草稿',
            '待审核',
            '已批准',
            '待领料签收',
            '待关闭复核',
            '已退回',
            '已完成',
            '已取消',
            ...(c === 'MOV' ? ['在途', '部分接收', '差异待处理'] : [])
          ].map(value => ({value, label: value}))}
        />
        <Button
          onClick={() => {
            setSearch('');
            setStatus('全部');
          }}
        >
          重置筛选
        </Button>
        <Button icon={<DownloadOutlined />} onClick={() => download(m.name + '-列表.json', rows)}>
          导出
        </Button>
      </div>
      {docTable(rows, true)}
      {(rows.length === 0 || view === 'A') && (
        <div className="list-foot">
          {rows.length === 0 && <Text type="secondary">共 0 张单据</Text>}
          {view === 'A' && (
            <Button
              loading={busy}
              disabled={!selected.length || !['审核员', '记账员'].includes(user.role)}
              onClick={async () => {
                const ok = await transact(s => {
                  const result = batchAction(s, modules, selected, 'approve', user);
                  setBatchResults(result.results);
                  return result.s;
                }, 'approve');
                if (ok) {
                  setSelected([]);
                  message.info('批量处理结束，请查看逐项结果');
                }
              }}
            >
              批量批准
            </Button>
          )}
        </div>
      )}
    </section>
  );
}
