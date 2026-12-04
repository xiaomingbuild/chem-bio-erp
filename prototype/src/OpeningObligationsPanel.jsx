import React, {useState} from 'react';
import {Alert, Button, Descriptions, Space, Table, Typography, Input, Select} from 'antd';
import {requireAccess} from './domain/authorization.mjs';
import {fundBalance} from './domain/treasury.mjs';
import {prepaymentRoom, users} from './domain/context.mjs';
const money = n => (Number.isFinite(n) ? (n / 100).toFixed(2) + ' 元' : '—'),
  person = id => users.find(u => u.id === id)?.name || id || '无';
export default function OpeningObligationsPanel({state, user, job, navigate}) {
  const [query, setQuery] = useState(''),
    [kind, setKind] = useState(),
    [status, setStatus] = useState();
  try {
    requireAccess(state, user, 'read', job, 'MIG');
  } catch {
    return null;
  }
  const rows = state.importRows
    .filter(r => r.job === job.id && ['往来占用', '接口未清'].includes(r.kind))
    .map(r => {
      const result = r.result || {},
        balance = state.payables.find(p => p.id === result.balance) || state.funds.find(f => f.id === result.balance);
      let available, held;
      if (balance && 'allocated' in balance) {
        const view = fundBalance(state, balance);
        available = view.free;
        held = balance.amount - view.free - (balance.refunded || 0) - (balance.retained || 0);
      } else if (balance) {
        held = state.paymentInstructions
          .filter(i => !['成功', '失败', '已取消', '已驳回'].includes(i.status))
          .flatMap(i => i.allocations || [])
          .filter(a => a.payable === balance.id)
          .reduce((n, a) => n + a.amount, 0);
        available = balance.open - held;
      } else if (r.occupationKind === '采购预付') {
        try {
          const d = state.docs[result.source],
            view = prepaymentRoom(state, {
              source: d.id,
              supplier: d.fields['供应商'] || d.fields['客商'],
              org: job.org
            });
          available = view.unpaid;
          held = view.prepaid;
        } catch {}
      }
      const instruction = state.paymentInstructions.find(i => i.id === r.importedId),
        event = state.interfaceEvents.find(e => e.id === r.importedId);
      return {
        ...r,
        amountLabel: money(r.amount),
        occupationKind: r.occupationKind || r.kind,
        balanceLabel: money(balance?.amount),
        heldLabel: money(held),
        availableLabel: money(available),
        current: instruction?.status || event?.status || result.status
      };
    });
  const columns = [
    ['key', '原系统明细', 150],
    ['occupationKind', '占用类型', 140],
    ['externalId', '原指令或事件', 170],
    ['balanceLabel', '原余额金额', 140],
    ['amountLabel', '本次承接占用', 140],
    ['heldLabel', '当前合计占用', 140],
    ['availableLabel', '当前可用余额', 140],
    ['legacyStatus', '原状态', 120],
    ['current', '当前状态', 130]
  ].map(([dataIndex, title, width]) => ({dataIndex, title, width}));
  return (
    <>
      <Alert
        showIcon
        type="info"
        title="占用承接不新增钱款，接口未知仍须查证"
        description="原经办、批准及发送依据与本次迁移审批分别保留。导入不会自动付款、重新发送或生成业务回执。"
      />
      <Space wrap className="section-actions">
        <Button onClick={() => navigate('FUNDS')}>查看资金余额与原指令</Button>
        <Button onClick={() => navigate('OPS')}>办理原接口事件查证</Button>
      </Space>
      <Space wrap className="section-actions">
        <Input
          aria-label="原来源筛选"
          placeholder="原指令、事件或关联来源"
          value={query}
          onChange={e => setQuery(e.target.value)}
        />
        <Select
          aria-label="占用类型筛选"
          placeholder="占用类型"
          allowClear
          value={kind}
          onChange={setKind}
          options={[...new Set(rows.map(r => r.occupationKind))].map(value => ({value, label: value}))}
        />
        <Select
          aria-label="承接状态筛选"
          placeholder="当前状态"
          allowClear
          value={status}
          onChange={setStatus}
          options={[...new Set(rows.map(r => r.current))].map(value => ({value, label: value}))}
        />
        <Button
          onClick={() => {
            setQuery('');
            setKind(undefined);
            setStatus(undefined);
          }}
        >
          清空未清筛选
        </Button>
      </Space>
      <Table
        rowKey="id"
        size="small"
        scroll={{x: 'max-content'}}
        pagination={false}
        dataSource={rows.filter(
          r =>
            (!query ||
              [r.key, r.externalId, r.sourceDocument, r.balanceKey].some(v => String(v || '').includes(query))) &&
            (!kind || r.occupationKind === kind) &&
            (!status || r.current === status)
        )}
        columns={columns}
        expandable={{
          expandedRowRender: r => (
            <>
              <Descriptions
                column={{xs: 1, sm: 2}}
                items={[
                  {key: 'system', label: '原系统', children: r.externalSystem},
                  {key: 'reference', label: '关联原业务对象', children: r.sourceDocument || r.balanceKey},
                  {key: 'original', label: '原事实日期', children: r.date},
                  {key: 'migration', label: '迁移承接期间', children: job.period},
                  {
                    key: 'maker',
                    label: '原经办身份及映射',
                    children: r.makerName ? `${r.makerName} → ${person(r.makerId)}；${r.makerMapping}` : '不适用'
                  },
                  {
                    key: 'approval',
                    label: '原批准身份及凭据',
                    children: r.reviewerName
                      ? `${r.reviewerName} → ${person(r.reviewerId)}；${r.approvedDate}；${r.approvalEvidence}`
                      : '原状态无批准事实'
                  },
                  {
                    key: 'send',
                    label: '原发送事实',
                    children: r.sendId ? `${r.sendId}；${r.sendDate}` : '原状态尚未发送'
                  },
                  {key: 'evidence', label: '原状态依据', children: r.statusEvidence},
                  {key: 'reviewer', label: '本次迁移审核', children: person(job.reviewer)},
                  {key: 'executor', label: '本次迁移执行', children: person(job.executor)}
                ]}
              />
              {r.payload && (
                <>
                  <Typography.Title level={5}>原事件业务快照</Typography.Title>
                  <Descriptions
                    column={1}
                    bordered
                    items={[
                      {key: 'id', label: '原对象及版本', children: r.payload.id + ' · V' + r.payload.version},
                      ...Object.entries(r.payload.fields).map(([key, value]) => ({
                        key,
                        label: key,
                        children: String(value ?? '—')
                      }))
                    ]}
                  />
                  <Table
                    rowKey="id"
                    size="small"
                    pagination={false}
                    scroll={{x: 'max-content'}}
                    dataSource={r.payload.lines}
                    columns={['id', 'item', 'qty', 'unit', 'price'].map((dataIndex, i) => ({
                      dataIndex,
                      title: ['原行', '物料', '数量', '单位', '单价'][i]
                    }))}
                  />
                </>
              )}
            </>
          )
        }}
        locale={{
          emptyText: rows.length ? '当前没有符合条件的未清事项' : '尚未执行占用或未清事项迁移，余额与外部状态保持原样'
        }}
      />
    </>
  );
}
