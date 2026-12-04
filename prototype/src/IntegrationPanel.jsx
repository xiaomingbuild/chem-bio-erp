import InterfaceInvestigationPanel from './InterfaceInvestigationPanel.jsx';
import {users, effectiveUser} from './domain/context.mjs';
import {requireAccess} from './domain/authorization.mjs';
import {tokens} from '../../design-system/theme.jsx';
import React, {useState} from 'react';
import {Button, Space, Tabs, Drawer, Descriptions, Typography, Alert, Divider, Select, Input} from 'antd';
import {integrationAction, interfaceDifferences} from './domain/integration.mjs';
import {interfaceStateOf, interfacePostingStatuses} from './domain/interface-routing.mjs'; // WP-FIX INT-01 (§13.2)
import {activePost, postLabel} from './domain/post-authorization.mjs';
import {Status} from '../../design-system/theme.jsx';
import {useViewState} from './view-state.jsx';
import modules from './modules.json';
const {Title} = Typography;
export default function IntegrationPanel({state, user, transact, setTask, Grid, onSource}) {
  const [tab, setTab] = useViewState('OPS:interface-tab', 'events'),
    [selected, setSelected] = useState(null),
    [statusFilter, setStatusFilter] = useState(),
    [ownerFilter, setOwnerFilter] = useState(),
    [dateFilter, setDateFilter] = useState('');
  const events = (state.interfaceEvents || []).filter(e => {
      try {
        requireAccess(state, effectiveUser(state, user), 'read', e, 'OPS');
        return true;
      } catch {
        return false;
      }
    }),
    record = events.find(e => e.id === selected);
  // WP-FIX INT-01 (§13.2): responsible posts from the event's interface route (declared before the rows that use it).
  const posts = (keys, org) =>
    Array.isArray(keys) && keys.length
      ? keys.map(key => postLabel(activePost(state, key, undefined, org)) || key).join('、')
      : '—';
  const eventRows = events
    .filter(
      e =>
        (!statusFilter || e.status === statusFilter) &&
        (!ownerFilter || (e.investigation?.owner || 'unassigned') === ownerFilter) &&
        (!dateFilter || e.createdAt?.slice(0, 10) === dateFilter)
    )
    .map(e => ({
      ...e,
      ...interfaceStateOf(e),
      ownerName: users.find(u => u.id === e.investigation?.owner)?.name || '未分派',
      taskStatus: e.investigation?.status || '无责任任务',
      date: e.createdAt?.slice(0, 10),
      responsible: posts(e.responsibility?.exceptionPosts, e.org)
    }));
  // WP-FIX INT-01 (§13.2): the voucher result is recorded separately; an ignored (duplicate or stale) event reads 不涉及.
  const recordState = record ? interfaceStateOf(record) : {};
  const posting = e =>
    setTask({
      title: '登记凭证状态',
      description: '凭证生成、审核、记账与业务执行状态分开登记，由接口责任路由指定的凭证责任岗位办理。',
      fields: [
        {
          key: 'postingStatus',
          label: '凭证状态',
          options: interfacePostingStatuses
            .filter(v => !['不涉及', '未生成'].includes(v))
            .map(value => ({value, label: value}))
        },
        {key: 'voucher', label: '目标端凭证号'},
        {key: 'reason', label: '失败原因（凭证失败时填写）'}
      ],
      apply: (s, v) => integrationAction(s, 'posting', {id: e.id, ...v, requestId: 'POST-' + crypto.randomUUID()}, user)
    });
  const enqueue = document => {
    if (document)
      return transact(
        s => integrationAction(s, 'enqueue', {document, eventId: 'SYNC-' + crypto.randomUUID()}, user),
        'enqueue'
      );
    setTask({
      title: '登记U8模拟同步事件',
      description: '保存当前来源单据及版本。传输结果只写入本地U8模拟端，不连接真实U8。',
      fields: [
        {
          key: 'document',
          label: '业务来源',
          options: Object.values(state.docs).map(d => ({
            value: d.id,
            label: d.id + ' · ' + modules.find(m => m.code === d.code)?.name
          }))
        }
      ],
      apply: (s, v) => integrationAction(s, 'enqueue', {...v, eventId: 'SYNC-' + crypto.randomUUID()}, user)
    });
  };
  const send = e =>
    setTask({
      title: '投递U8模拟事件',
      values: {outcome: '成功'},
      fields: [
        {
          key: 'outcome',
          label: '模拟传输结果',
          options: [
            {value: '成功', label: '成功返回回执'},
            {value: '失败', label: '连接失败，未接收'},
            {value: '未知已接收', label: '目标已接收，响应丢失'},
            {value: '未知未接收', label: '请求超时，目标未接收'}
          ]
        }
      ],
      apply: (s, v) => integrationAction(s, 'send', {id: e.id, ...v}, user)
    });
  return (
    <>
      <Alert
        className="inline-error"
        type="info"
        showIcon
        title="按有效接口配置由ERP主写，U8模拟端保存对象版本。重复事件只处理一次，旧版本不覆盖新版本。"
      />
      <Button onClick={() => enqueue()}>登记模拟同步事件</Button>
      <Tabs
        activeKey={tab}
        onChange={setTab}
        items={[
          {
            key: 'events',
            label: '发送与异常队列',
            children: (
              <>
                <Space wrap className="section-actions">
                  <Select
                    aria-label="事件状态筛选"
                    placeholder="事件状态"
                    allowClear
                    value={statusFilter}
                    onChange={setStatusFilter}
                    options={[...new Set(events.map(e => e.status))].map(value => ({value, label: value}))}
                  />
                  <Select
                    aria-label="责任人筛选"
                    placeholder="责任人"
                    allowClear
                    value={ownerFilter}
                    onChange={setOwnerFilter}
                    options={[
                      {value: 'unassigned', label: '未分派'},
                      ...users.map(u => ({value: u.id, label: u.name}))
                    ]}
                  />
                  <Input
                    type="date"
                    aria-label="事件日期筛选"
                    value={dateFilter}
                    onChange={e => setDateFilter(e.target.value)}
                  />
                  <Button
                    onClick={() => {
                      setStatusFilter(undefined);
                      setOwnerFilter(undefined);
                      setDateFilter('');
                    }}
                  >
                    清空查证筛选
                  </Button>
                </Space>
                <Grid
                  rows={eventRows}
                  columns={[
                    ['id', '事件标识'],
                    ['source', '业务来源', 'source'],
                    ['objectVersion', '对象版本', 'number'],
                    ['status', '业务状态', 'status'],
                    ['executionStatus', '执行状态（§13.2）', 'status'],
                    ['postingStatus', '凭证状态', 'status'],
                    ['responsible', '异常责任岗位'],
                    ['ownerName', '查证责任人'],
                    ['taskStatus', '责任任务状态'],
                    ['date', '事件日期'],
                    ['attempts', '投递次数', 'number']
                  ]}
                  onSource={onSource}
                  actions={e => (
                    <>
                      <Button type="link" onClick={() => setSelected(e.id)}>
                        查看事件
                      </Button>
                      {e.status === '结果未知' ? (
                        <Button type="link" onClick={() => setSelected(e.id)}>
                          办理原事件查证
                        </Button>
                      ) : (
                        <Button type="link" onClick={() => send(e)}>
                          {['已同步', '已忽略'].includes(e.status) ? '重复投递校验' : '投递或重试'}
                        </Button>
                      )}
                    </>
                  )}
                />
              </>
            )
          },
          {
            key: 'compare',
            label: '双方版本与差异',
            children: (
              <Grid
                rows={interfaceDifferences(state)}
                columns={[
                  ['source', '业务来源', 'source'],
                  ['localVersion', 'ERP版本', 'number'],
                  ['remoteVersion', 'U8模拟端版本', 'number'],
                  ['status', '核对结果'],
                  ['detail', '差异说明']
                ]}
                onSource={onSource}
                actions={r =>
                  r.status !== '一致' &&
                  state.docs[r.source] && (
                    <Button type="link" onClick={() => enqueue(r.source)}>
                      补发当前版本
                    </Button>
                  )
                }
              />
            )
          },
          {
            key: 'receipts',
            label: '模拟端接收回执',
            children: (
              <Grid
                rows={state.externalReceipts || []}
                columns={[
                  ['id', '回执'],
                  ['event', '原事件'],
                  ['object', '业务对象'],
                  ['version', '对象版本', 'number'],
                  ['result', '接收结果', 'status'],
                  ['time', '接收时间']
                ]}
              />
            )
          }
        ]}
      />
      <Drawer
        title={'同步事件 · ' + (record?.source || '')}
        open={!!record}
        onClose={() => setSelected(null)}
        size={tokens.overlay.standard}
      >
        {record && (
          <>
            <Descriptions
              column={{xs: 1, sm: 2}}
              items={[
                {key: 'source', label: '业务来源', children: record.source},
                {key: 'version', label: '发送版本', children: record.objectVersion},
                {key: 'rule', label: '接口配置版本', children: record.rule},
                {key: 'status', label: '状态', children: <Status value={record.status} />},
                {key: 'error', label: '错误或查证原因', children: record.error || '—'},
                {key: 'acceptance', label: '业务受理', children: <Status value={recordState.acceptanceStatus} />},
                {
                  key: 'execution',
                  label: '执行状态（§13.2）',
                  children: <Status value={recordState.executionStatus} />
                },
                {
                  key: 'posting',
                  label: '凭证状态',
                  children: recordState.postingStatus ? (
                    <Space>
                      <Status value={recordState.postingStatus} />
                      {!['不涉及', '已记账'].includes(recordState.postingStatus) &&
                        recordState.executionStatus === '业务成功' && (
                          <Button type="link" onClick={() => posting(record)}>
                            登记凭证状态
                          </Button>
                        )}
                    </Space>
                  ) : (
                    '未配置接口责任路由'
                  )
                },
                {
                  key: 'responsible',
                  label: '异常责任岗位',
                  children: posts(record.responsibility?.exceptionPosts, record.org)
                },
                {
                  key: 'voucherPosts',
                  label: '凭证责任岗位',
                  children: posts(record.responsibility?.voucherPosts, record.org)
                }
              ]}
            />
            {(record.status === '结果未知' || record.investigation) && (
              <InterfaceInvestigationPanel
                state={state}
                user={user}
                event={record}
                transact={transact}
                setTask={setTask}
              />
            )}
            <Title level={5}>固定发送内容</Title>
            <Descriptions
              bordered
              column={1}
              items={Object.entries(record.payload.fields).map(([key, value]) => ({
                key,
                label: key,
                children: String(value ?? '—')
              }))}
            />
            <Title level={5}>发送行明细</Title>
            <Grid
              rows={record.payload.lines}
              columns={[
                ['id', '来源行'],
                ['item', '物料'],
                ['qty', '业务数量', 'number'],
                ['unit', '单位'],
                ['price', '单价', 'number'],
                ['batch', '批次'],
                ['source', '来源']
              ]}
            />
            <Divider />
            <Title level={5}>投递与查证记录</Title>
            <Grid
              rows={record.history.map((h, i) => ({...h, id: String(i)}))}
              columns={[
                ['action', '动作'],
                ['result', '结果', 'status'],
                ['error', '原因'],
                ['time', '时间']
              ]}
            />
          </>
        )}
      </Drawer>
    </>
  );
}
