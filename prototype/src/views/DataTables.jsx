// WP-04 R2-3: moved verbatim from main.jsx UI(); UI() bindings come from ctx.
import React from 'react';
import {Table, Empty, Button, Space} from 'antd';
import {tableProps, money, modules} from '../shell/page-helpers.jsx';
import {Status} from '../../../design-system/theme.jsx';
import VoucherActions from '../VoucherActions.jsx';
import {batchAction} from '../erp-store.mjs';

export function renderDataTable(ctx, rows, cols) {
  const keyedRows = rows.map((row, index) => ({
    ...row,
    __tableKey:
      row.id ||
      row.source ||
      row.key ||
      `${Object.values(row)
        .map(value => (typeof value === 'object' ? JSON.stringify(value) : String(value)))
        .join('|')}|${index}`
  }));
  return (
    <Table
      {...tableProps}
      rowKey="__tableKey"
      dataSource={keyedRows}
      columns={cols.map(([k, title2, type]) => ({
        title: title2,
        dataIndex: k,
        align: type === 'money' ? 'right' : void 0,
        render:
          type === 'money' ? v2 => money(v2 / 100) : v2 => (v2 && typeof v2 === 'object' ? JSON.stringify(v2) : v2)
      }))}
      locale={{emptyText: <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="暂无符合条件的记录" />}}
    />
  );
}

export function renderVoucherTable(ctx, rows, select) {
  const {busy, message, selected, setBatchResults, setSelected, setVoucherDetail, transact, user} = ctx;

  return (
    <>
      <Table
        {...tableProps}
        rowKey="id"
        dataSource={rows}
        rowSelection={
          select
            ? {
                selectedRowKeys: selected,
                onChange: setSelected,
                getCheckboxProps: v2 => ({
                  disabled:
                    user.role === '审核员'
                      ? v2.status !== '待审核'
                      : user.role === '记账员'
                        ? v2.status !== '已审核'
                        : true
                })
              }
            : void 0
        }
        columns={[
          {
            title: '凭证编号',
            dataIndex: 'id',
            render: (id2, v2) => (
              <Button type="link" onClick={() => setVoucherDetail(v2)}>
                {id2}
              </Button>
            )
          },
          {title: '来源单据', dataIndex: 'source'},
          {title: '业务摘要', dataIndex: 'type'},
          {title: '金额', dataIndex: 'amount', align: 'right', render: v2 => money(v2 / 100)},
          {title: '期间', dataIndex: 'period'},
          {title: '状态', dataIndex: 'status', render: v2 => <Status value={v2} />},
          {
            title: '签字与归档',
            render: (_, r) => [r.signedBy ? '已签字' : '', r.archive ? '已归档' : ''].filter(Boolean).join(' / ') || '—'
          },
          {title: '操作', render: (_, r) => <VoucherActions voucher={r} user={user} transact={transact} />}
        ]}
      />
      {select && (
        <Space>
          <Button
            loading={busy}
            disabled={!selected.length || !['审核员', '记账员'].includes(user.role)}
            onClick={async () => {
              if (
                await transact(s => {
                  const result = batchAction(s, modules, selected, 'approve', user, {vouchers: true});
                  setBatchResults(result.results);
                  return result.s;
                }, 'approve')
              ) {
                message.info('批量处理结束，请查看逐项结果');
                setSelected([]);
              }
            }}
          >
            审核选中凭证
          </Button>
          <Button
            loading={busy}
            disabled={!selected.length || user.role !== '记账员'}
            onClick={async () => {
              if (
                await transact(s => {
                  const result = batchAction(s, modules, selected, 'post', user, {vouchers: true});
                  setBatchResults(result.results);
                  return result.s;
                }, 'post')
              ) {
                message.info('批量处理结束，请查看逐项结果');
                setSelected([]);
              }
            }}
          >
            记账选中凭证
          </Button>
        </Space>
      )}
    </>
  );
}
