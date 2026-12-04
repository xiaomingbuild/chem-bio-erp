import React from 'react';
import {Alert, Button, Space, Typography} from 'antd';
import {inventoryImpairmentAction, inventoryProvisionAt} from './domain/inventory-impairment.mjs';
import {recordAllowed} from './ui/access.mjs';

const {Text} = Typography;
const uid = () => crypto.randomUUID();
export default function InventoryImpairmentPanel({state, user, transact, setTask, Grid}) {
  const rows = (state.inventoryImpairmentAssessments || []).filter(row => recordAllowed(state, user, row));
  const batches = state.batches.filter(row => row.qty > 0 && recordAllowed(state, user, row));
  const create = () =>
    setTask({
      title: '新建期间存货跌价评估',
      description: '按批次冻结数量、账面成本和可变现净值依据。预计售价、预计完工成本和销售费用均填写本批次总金额。',
      values: {period: '2026-09', date: '2026-09-30', completionCost: 0, sellingExpense: 0},
      fields: [
        {key: 'period', label: '会计期间'},
        {key: 'date', label: '评估日期', type: 'date'},
        {
          key: 'batch',
          label: '评估批次',
          options: batches.map(row => ({
            value: row.id,
            label: `${row.id} · ${row.item} · 账面 ¥${(row.cost / 100).toFixed(2)}`
          }))
        },
        {key: 'expectedSellingPrice', label: '预计售价', type: 'number'},
        {key: 'completionCost', label: '预计完工成本', type: 'number'},
        {key: 'sellingExpense', label: '预计销售费用', type: 'number'},
        {key: 'priceSource', label: '预计售价来源'},
        {key: 'costBasis', label: '完工成本依据'},
        {key: 'expenseBasis', label: '销售费用依据'},
        {key: 'reason', label: '评估依据'}
      ],
      apply: (s, values) =>
        inventoryImpairmentAction(
          s,
          'create',
          {
            period: values.period,
            date: values.date,
            reason: values.reason,
            requestId: uid(),
            rows: [
              {
                batch: values.batch,
                expectedSellingPrice: values.expectedSellingPrice,
                completionCost: values.completionCost,
                sellingExpense: values.sellingExpense,
                priceSource: values.priceSource,
                costBasis: values.costBasis,
                expenseBasis: values.expenseBasis
              }
            ]
          },
          user
        )
    });
  const act = (action, id, values = {}) =>
    transact(s => inventoryImpairmentAction(s, action, {id, ...values}, user), action);
  return (
    <>
      <Alert
        className="inline-error"
        showIcon
        type="info"
        title="跌价评估独立于报废损失和库存实物成本；计提或转回只形成准备台账与凭证，不修改批次数量或原始账面成本。"
      />
      <Space wrap className="inline-error">
        {user.role === '经办员' && (
          <Button type="primary" onClick={create}>
            新建跌价评估
          </Button>
        )}
        <Text type="secondary">准备余额按批次、期间累计；转回不超过历史计提。</Text>
      </Space>
      <Grid
        rows={rows.map(row => ({
          ...row,
          scope: row.rows.map(line => line.batch).join('、'),
          bookCost: row.rows.reduce((sum, line) => sum + line.bookCost, 0),
          nrv: row.rows.reduce((sum, line) => sum + line.nrv, 0),
          change: row.rows.reduce((sum, line) => sum + line.delta, 0),
          provision: row.rows.reduce((sum, line) => sum + inventoryProvisionAt(state, line.batch, row.period), 0)
        }))}
        columns={[
          ['number', '评估编号'],
          ['period', '期间'],
          ['scope', '批次范围'],
          ['bookCost', '账面成本', 'money'],
          ['nrv', '可变现净值', 'money'],
          ['change', '本次计提 / 转回', 'money'],
          ['provision', '期末准备余额', 'money'],
          ['status', '状态', 'status'],
          ['voucher', '凭证']
        ]}
        actions={row => (
          <Space wrap>
            {row.status === '待审核' && user.role === '审核员' && (
              <>
                <Button type="link" onClick={() => act('approve', row.id)}>
                  批准
                </Button>
                <Button
                  type="link"
                  onClick={() =>
                    setTask({
                      title: '驳回跌价评估',
                      fields: [{key: 'reason', label: '驳回原因'}],
                      apply: (s, v) => inventoryImpairmentAction(s, 'reject', {id: row.id, ...v}, user)
                    })
                  }
                >
                  驳回
                </Button>
              </>
            )}
            {row.status === '已批准' && user.role === '执行员' && (
              <Button type="link" onClick={() => act('execute', row.id)}>
                执行计提 / 转回
              </Button>
            )}
            {['待审核', '已驳回'].includes(row.status) && row.maker === user.id && (
              <Button type="link" onClick={() => act('cancel', row.id, {reason: '经办人撤回'})}>
                撤回
              </Button>
            )}
          </Space>
        )}
      />
    </>
  );
}
