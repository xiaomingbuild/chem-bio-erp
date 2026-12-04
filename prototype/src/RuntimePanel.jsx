import {approverBlock} from './ui/access.mjs';

import {tokens} from '../../design-system/theme.jsx';
import React, {useState} from 'react';
import {Button, Space, Upload, Tabs, Modal, Descriptions, Alert, Input, Typography, Drawer, Divider} from 'antd';
import {UploadOutlined, DownloadOutlined} from '@ant-design/icons';
import {
  makeBackup,
  verifyBackup,
  restoreBackup,
  backupTotals,
  recoveryDifferences,
  recoveryAction
} from './domain/recovery.mjs';
import {useViewState} from './view-state.jsx';
import {Status} from '../../design-system/theme.jsx';
import IntegrationPanel from './IntegrationPanel.jsx';
import {setBusinessDate} from './demo-state.mjs';
import {readRestoreArchive} from './adapters/storage.mjs';
import {KEY} from './erp-store.mjs';
const {Title, Text} = Typography;
function download(name, value) {
  const url = URL.createObjectURL(new Blob([JSON.stringify(value, null, 2)], {type: 'application/json'}));
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 500);
}
const captions = {
  documents: '业务单据',
  batches: '库存批次',
  quantity: '库存基本数量 kg',
  stockValue: '库存价值（分）',
  payable: '应付未清（分）',
  receivable: '应收未清（分）',
  vouchers: '凭证',
  bankFacts: '资金事实',
  pendingRecovery: '待承接事实'
};
export default function RuntimePanel({state, user, transact, setTask, Grid, navigate, onSource}) {
  const canManage = user.role === '系统管理员' && !user.scope && !user.warehouses?.length;
  const [tab, setTab] = useViewState('OPS:tab', 'backup'),
    [pack, setPack] = useState(null),
    [preview, setPreview] = useState(null),
    [reason, setReason] = useState(''),
    [error, setError] = useState(''),
    [selected, setSelected] = useState(null),
    [busy, setBusy] = useState(false),
    [businessDate, setDate] = useState(state.accessDate || '2026-09-30'),
    [dateReason, setDateReason] = useState('');
  const record = (state.recoveryQueue || []).find(r => r.id === selected);
  const previewFile = async file => {
    try {
      setError('');
      const value = JSON.parse(await file.text());
      await verifyBackup(value);
      setPack(value);
      setPreview({
        revision: state.revision,
        totals: backupTotals(state),
        differences: recoveryDifferences(state, value.snapshot)
      });
      setReason('');
    } catch (e) {
      setError(e.message);
    }
    return false;
  };
  async function backup() {
    setBusy(true);
    let data;
    const ok = await transact(async s => {
      data = await makeBackup(s, user);
      return s;
    }, 'backup');
    if (ok) download('示例化工生物-完整演示备份.json', data);
    setBusy(false);
  }
  async function restore() {
    setBusy(true);
    setError('');
    const ok = await transact(async s => {
      try {
        return await restoreBackup(s, pack, user, {reason, expectedRevision: preview.revision});
      } catch (e) {
        setError(e.message);
        throw e;
      }
    }, 'restore');
    setBusy(false);
    if (ok) {
      setPack(null);
      setTab('recovery');
    }
  }
  return (
    <>
      <Space wrap className="inline-error">
        <Button onClick={() => navigate('CFG')}>接口与账套配置</Button>
        <Button onClick={() => navigate('MIG')}>迁移来源单</Button>
        <Button onClick={() => navigate('EVENT', 'Q')}>操作审计</Button>
        <Button onClick={() => navigate('FUNDS')}>资金事实与核销</Button>
      </Space>
      {error && !pack && <Alert className="inline-error" showIcon type="error" title={error} />}
      <Tabs
        activeKey={!canManage && tab === 'backup' ? 'recovery' : tab}
        onChange={setTab}
        items={[
          ...(canManage
            ? [
                {
                  key: 'backup',
                  label: '备份与恢复',
                  children: (
                    <>
                      <Alert
                        className="inline-error"
                        type="info"
                        showIcon
                        title="完整备份包含业务、配置、附件和未清任务。恢复前保存当前快照，恢复后复核已发生的资金、收发和消耗事实。"
                      />
                      <Space wrap>
                        <Button icon={<DownloadOutlined />} loading={busy} onClick={backup}>
                          下载完整备份
                        </Button>
                        <Upload accept="application/json,.json" beforeUpload={previewFile} showUploadList={false}>
                          <Button icon={<UploadOutlined />}>读取并预览备份</Button>
                        </Upload>
                      </Space>
                      <Title level={5}>恢复记录</Title>
                      <Grid
                        rows={state.restoreRuns || []}
                        columns={[
                          ['id', '恢复记录'],
                          ['backupCreatedAt', '备份时间'],
                          ['restoredAt', '恢复时间'],
                          ['reason', '恢复依据'],
                          ['pending', '新增待承接事实', 'number']
                        ]}
                      />
                      <Title level={5}>恢复前保留快照</Title>
                      <Grid
                        rows={(state.restoreArchives || []).map(r => ({
                          id: r.id,
                          createdAt: r.createdAt,
                          reason: r.reason
                        }))}
                        columns={[
                          ['id', '恢复记录'],
                          ['createdAt', '保留时间'],
                          ['reason', '依据']
                        ]}
                        actions={r => (
                          <Button
                            type="link"
                            onClick={async () => {
                              let data;
                              const ok = await transact(async s => {
                                await makeBackup(s, user);
                                const archive = s.restoreArchives.find(a => a.id === r.id),
                                  snapshot = archive.snapshot || (await readRestoreArchive(KEY, r.id));
                                data = await makeBackup(
                                  {...snapshot, restoreArchives: s.restoreArchives.filter(a => a.id !== r.id)},
                                  user
                                );
                                return s;
                              }, 'export');
                              if (ok) download(r.id + '-恢复前备份.json', data);
                            }}
                          >
                            下载恢复前快照
                          </Button>
                        )}
                      />
                    </>
                  )
                }
              ]
            : []),
          ...(canManage
            ? [
                {
                  key: 'business-date',
                  label: '业务日',
                  children: (
                    <>
                      <Alert
                        className="inline-error"
                        type="warning"
                        showIcon
                        title={'当前演示业务日：' + (state.accessDate || '未设置')}
                        description="业务日用于权限、有效期、折旧及默认办理日期判断；调整不会改写历史单据、库存移动或凭证日期。"
                      />
                      <Descriptions
                        items={[
                          {key: 'current', label: '当前业务日', children: state.accessDate || '未设置'},
                          {
                            key: 'updated',
                            label: '最近调整',
                            children: (state.businessDateChanges || []).at(-1)?.reason || '初始演示日期'
                          }
                        ]}
                      />
                      <Space wrap align="start">
                        <Input
                          type="date"
                          aria-label="新的演示业务日"
                          value={businessDate}
                          onChange={event => setDate(event.target.value)}
                        />
                        <Input.TextArea
                          aria-label="业务日调整依据"
                          rows={2}
                          value={dateReason}
                          onChange={event => setDateReason(event.target.value)}
                          placeholder="填写调整依据及影响范围"
                        />
                        <Button
                          type="primary"
                          disabled={!businessDate || !dateReason.trim() || businessDate === state.accessDate}
                          onClick={async () => {
                            const requestId = crypto.randomUUID();
                            const ok = await transact(
                              s => setBusinessDate(s, {date: businessDate, reason: dateReason, requestId}, user),
                              'execute'
                            );
                            if (ok) setDateReason('');
                          }}
                        >
                          设置业务日
                        </Button>
                      </Space>
                      <Title level={5}>调整记录</Title>
                      <Grid
                        rows={state.businessDateChanges || []}
                        columns={[
                          ['previous', '原业务日'],
                          ['date', '新业务日'],
                          ['reason', '调整依据'],
                          ['user', '办理人'],
                          ['time', '系统时间']
                        ]}
                      />
                    </>
                  )
                }
              ]
            : []),
          {
            key: 'recovery',
            label: '已发生事实承接',
            children: (
              <>
                <Alert
                  className="inline-error"
                  showIcon
                  type="info"
                  title="核对已发生的模拟事实，再由独立审核人批准承接。实物事实与关联库存、单据、成本及账务整体承接，办理前暂不可继续业务；承接不重新执行收发、消耗或付款。"
                />
                <Grid
                  rows={state.recoveryQueue || []}
                  columns={[
                    ['number', '流水、指令或实物记录'],
                    ['type', '事实类型'],
                    ['date', '外部事实日期'],
                    ['externalStatus', '外部结果', 'status'],
                    ['amount', '金额 CNY', 'money'],
                    ['bookDate', '承接记账日期'],
                    ['status', '办理状态', 'status']
                  ]}
                  actions={r => (
                    <Button type="link" onClick={() => setSelected(r.id)}>
                      核对与承接
                    </Button>
                  )}
                />
              </>
            )
          },
          {
            key: 'interfaces',
            label: 'U8模拟同步',
            children: (
              <IntegrationPanel
                state={state}
                user={user}
                transact={transact}
                setTask={setTask}
                Grid={Grid}
                onSource={onSource}
              />
            )
          }
        ]}
      />
      <Modal
        open={!!pack}
        title="恢复备份预览"
        width={tokens.overlay.record}
        onCancel={() => setPack(null)}
        okText="恢复并保留外部事实"
        cancelText="取消"
        onOk={restore}
        confirmLoading={busy}
      >
        {pack && (
          <>
            <Descriptions
              items={[
                {key: 'date', label: '备份生成时间', children: pack.createdAt},
                {key: 'revision', label: '备份数据版本', children: pack.revision}
              ]}
            />
            <Grid
              rows={Object.keys(captions).map(key => ({
                id: key,
                name: captions[key],
                current: preview.totals[key],
                backup: pack.totals[key]
              }))}
              columns={[
                ['name', '检查对象'],
                ['current', '当前', 'number'],
                ['backup', '备份', 'number']
              ]}
            />
            <Title level={5}>备份之后必须承接的事实</Title>
            <Grid
              rows={preview.differences.map((r, i) => ({...r, id: String(i)}))}
              columns={[
                ['number', '流水或指令'],
                ['type', '类型'],
                ['externalStatus', '已知结果', 'status'],
                ['amount', '金额 CNY', 'money']
              ]}
            />
            <Input.TextArea
              aria-label="恢复依据"
              placeholder="填写恢复依据"
              rows={3}
              value={reason}
              onChange={e => setReason(e.target.value)}
            />
            <Button
              className="add-line"
              onClick={() =>
                setPreview({
                  revision: state.revision,
                  totals: backupTotals(state),
                  differences: recoveryDifferences(state, pack.snapshot)
                })
              }
            >
              重新核对当前数据
            </Button>
            {error && <Alert className="inline-error" showIcon type="error" title={error} />}
          </>
        )}
      </Modal>
      <Drawer
        title={'恢复承接 · ' + (record?.number || '')}
        open={!!record}
        onClose={() => setSelected(null)}
        size={tokens.overlay.standard}
      >
        {record && (
          <>
            <Descriptions
              column={{xs: 1, sm: 2}}
              items={[
                {key: 'type', label: '事实类型', children: record.type},
                {key: 'status', label: '办理状态', children: <Status value={record.status} />},
                {key: 'result', label: '已知外部结果', children: <Status value={record.externalStatus} />},
                {key: 'amount', label: '金额 CNY', children: (record.amount / 100).toFixed(2)},
                {key: 'date', label: '外部事实日期', children: record.date},
                {key: 'book', label: '承接记账日期', children: record.bookDate || '待复核'},
                {key: 'party', label: '客商', children: record.fact.customer || record.fact.party},
                {key: 'reason', label: '承接依据', children: record.reason || '待复核'}
              ]}
            />
            {record.type === '实物及关联业务事实' && (
              <>
                <Alert
                  className="inline-error"
                  type="info"
                  title={
                    '本组含 ' +
                    record.fact.physical.length +
                    ' 次库存移动、' +
                    record.fact.consumption.length +
                    ' 次实投及 ' +
                    record.fact.bankFacts +
                    ' 项资金事实；按原来源恢复关联业务结果。'
                  }
                />
                <Grid
                  rows={record.fact.physical}
                  columns={[
                    ['document', '来源单据'],
                    ['batch', '批次'],
                    ['type', '实物动作'],
                    ['qty', '基本数量 kg', 'number'],
                    ['date', '实际日期']
                  ]}
                />
              </>
            )}
            <Divider />
            <Space wrap>
              {record.status === '待复核' && (
                <Button
                  onClick={() => {
                    setSelected(null);
                    setTask({
                      title: '复核恢复事实',
                      description: '核对外部原始事实；原期间已关闭时，选择开放期间并写明引用调整依据。',
                      values: {bookDate: record.date},
                      fields: [
                        {key: 'bookDate', label: '承接记账日期', type: 'date'},
                        {key: 'reason', label: '承接依据', type: 'text'}
                      ],
                      apply: (s, v) => recoveryAction(s, 'prepare', {id: record.id, ...v}, user)
                    });
                  }}
                >
                  填写承接依据
                </Button>
              )}
              {record.status === '待审核' &&
                (user.role === '审核员' ? (
                  <Button
                    type="primary"
                    onClick={() => transact(s => recoveryAction(s, 'approve', {id: record.id}, user), 'approve')}
                  >
                    批准承接
                  </Button>
                ) : (
                  <Text type="secondary">等待独立财务审核</Text>
                ))}
              {record.status === '已批准' &&
                (user.role === '执行员' && !approverBlock(record.reviewer, user) ? (
                  <Button
                    type="primary"
                    onClick={() => transact(s => recoveryAction(s, 'execute', {id: record.id}, user), 'execute')}
                  >
                    承接已知事实
                  </Button>
                ) : (
                  <Text type="secondary">
                    {(user.role === '执行员' && approverBlock(record.reviewer, user)) || '等待业务执行员办理'}
                  </Text>
                ))}
              {record.status === '已承接' && (
                <Button onClick={() => navigate(record.type === '实物及关联业务事实' ? 'STK' : 'FUNDS')}>
                  核对承接结果
                </Button>
              )}
            </Space>
            <Title level={5}>办理记录</Title>
            <Grid
              rows={record.history.map((h, i) => ({...h, id: String(i)}))}
              columns={[
                ['action', '动作'],
                ['user', '办理人'],
                ['date', '时间'],
                ['reason', '依据']
              ]}
            />
          </>
        )}
      </Drawer>
    </>
  );
}
