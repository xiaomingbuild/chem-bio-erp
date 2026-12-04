import React, {useEffect, useRef, useState} from 'react';
import {Alert, Button, Descriptions, Form, Input, Select, Space, Table, Typography} from 'antd';
import {users} from './erp-store.mjs';
import {requireAccess} from './domain/authorization.mjs';
const {Title, Text} = Typography,
  person = id => users.find(u => u.id === id)?.name || id || '—';
const percent = v => (v == null ? '—' : Number((v * 100).toFixed(6)) + '%'),
  money = v => (v == null ? '—' : Number(v).toFixed(2));
export function ProductionCostRows({document: d, rows = d.lines}) {
  if (!rows?.length) return <Text type="secondary">接收实盘并试算后显示各在制组分成本。</Text>;
  return (
    <>
      <Title level={5}>在制组分成本分摊</Title>
      <Text type="secondary">
        以下为工单成本池按各组分材料、加工约当量分别分摊的结果；线边余料单列，未计入加工成本。
      </Text>
      <Table
        size="small"
        rowKey="id"
        pagination={false}
        scroll={{x: 'max-content'}}
        dataSource={rows}
        columns={[
          {title: '工单', dataIndex: 'object'},
          {title: '组分', dataIndex: 'component'},
          {title: '工序', dataIndex: 'process'},
          {title: '材料来源', dataIndex: 'materialLot'},
          {title: '实测在制量 kg', dataIndex: 'wip'},
          {title: '材料完工程度', dataIndex: 'materialCompletion', render: percent},
          {title: '加工完工程度', dataIndex: 'processingCompletion', render: percent},
          {title: '分摊材料成本 CNY', dataIndex: 'materialAmount', render: money},
          {title: '分摊加工成本 CNY', dataIndex: 'processingAmount', render: money},
          {title: '材料完成依据', dataIndex: 'materialBasis'},
          {title: '加工完成依据', dataIndex: 'processingBasis'}
        ]}
      />
    </>
  );
}
export function ProductionCountEvidence({document: d}) {
  const entries = d.countBlind?.entries || d.productionCountSource?.entries || [];
  const rows = entries.flatMap(e =>
    (e.components || []).map(c => ({...c, key: e.object + ':' + c.id, object: e.object}))
  );
  if (!rows.length) return null;
  return (
    <>
      <Title level={5}>生产实测组分与证据</Title>
      <Table
        size="small"
        pagination={false}
        rowKey="key"
        scroll={{x: 'max-content'}}
        dataSource={rows}
        columns={[
          {title: '对象', dataIndex: 'object'},
          {title: '组分', dataIndex: 'id'},
          {title: '工序', dataIndex: 'process'},
          {title: '材料来源', dataIndex: 'materialLot'},
          {title: '实测量 kg', dataIndex: 'actual'},
          {title: '材料完工程度', dataIndex: 'materialCompletion', render: percent},
          {title: '加工完工程度', dataIndex: 'processingCompletion', render: percent},
          {title: '材料完成依据', dataIndex: 'materialBasis'},
          {title: '加工完成依据', dataIndex: 'processingBasis'},
          {
            title: '实际证据',
            render: (_, c) => (
              <Space orientation="vertical">
                {(c.attachments || []).map(a => (
                  <a key={a.id} href={a.data} download={a.name}>
                    {a.name}
                  </a>
                ))}
              </Space>
            )
          }
        ]}
      />
    </>
  );
}
export default function ProductionCountPanel({state, document: d, user, onAction, onOpen}) {
  const [values, setValues] = useState({
      reason: '',
      receiver: undefined,
      date: state.accessDate || '2026-09-30',
      targetWip: undefined
    }),
    [busy, setBusy] = useState(false),
    [error, setError] = useState(''),
    [conflict, setConflict] = useState(false);
  const draft = useRef({id: d.id, user: user.id, version: d.version, dirty: false, requests: {}}),
    latest = useRef(d),
    pending = useRef(false);
  latest.current = d;
  const reload = () => {
    draft.current = {id: latest.current.id, user: user.id, version: latest.current.version, dirty: false, requests: {}};
    setValues({reason: '', receiver: undefined, date: state.accessDate || '2026-09-30', targetWip: undefined});
    setError('');
    setConflict(false);
  };
  useEffect(() => {
    if (draft.current.id !== d.id || draft.current.user !== user.id) {
      reload();
      return;
    }
    if (pending.current) return;
    if (draft.current.dirty) {
      if (draft.current.version !== d.version) setConflict(true);
    } else reload();
  }, [d.id, d.version, user.id]);
  const update = (key, value) => {
    draft.current.dirty = true;
    setValues(v => ({...v, [key]: value}));
  };
  const can = (op, code = 'COUNT', doc = d) => {
    try {
      return requireAccess(state, user, op, doc, code).role !== '系统管理员';
    } catch {
      return false;
    }
  };
  const run = async (type, extra = {}) => {
    if (conflict || draft.current.version !== d.version) {
      setConflict(true);
      setError('单据版本已变化，当前输入已保留，请核对后读取最新版本。');
      return;
    }
    const requestId = draft.current.requests[type] || crypto.randomUUID();
    draft.current.requests[type] = requestId;
    pending.current = true;
    setBusy(true);
    setError('');
    try {
      const ok = await onAction(type, {
        reason: values.reason,
        requestId,
        ...extra,
        countDraftVersion: draft.current.version
      });
      if (ok) reload();
      else setError('办理未完成，当前输入已保留，请核对阻断原因后重试。');
    } finally {
      pending.current = false;
      setBusy(false);
    }
  };
  const production =
    d.code === 'COUNT' &&
    (d.countScope?.rows || d.countBlind?.objects || []).some(o => ['materialLot', 'workOrder'].includes(o.sourceKind));
  if (!production && d.code !== 'WIP') return null;
  const h = d.productionHandoff,
    source = d.productionCountSource;
  const send = production && d.status === '已批准' && !h && user.role === '执行员' && can('execute');
  const receive =
    production && h?.stage === '待成本接收' && h.receiver === user.id && can('execute', 'COSTRUN') && can('read');
  const withdraw = production && h?.stage === '待成本接收' && d.maker === user.id && can('save');
  const revise =
    d.code === 'WIP' &&
    d.productionCostContractVersion &&
    d.status === '已完成' &&
    can('execute', 'COSTRUN') &&
    ['经办员', '执行员'].includes(user.role);
  const receivers = users.filter(u => {
    try {
      const a = requireAccess(state, u, 'execute', d, 'COSTRUN');
      return ['经办员', '执行员'].includes(a.role);
    } catch {
      return false;
    }
  });
  const targets = Object.values(state.docs).filter(
    w =>
      w.code === 'WIP' &&
      w.productionCostContractVersion &&
      w.status === '草稿' &&
      w.maker === user.id &&
      w.org === d.org &&
      !w.productionCountSource &&
      !w.snapshot &&
      !w.costReview &&
      !w.calculation &&
      can('save', 'WIP', w)
  );
  const children = Object.values(state.docs).filter(w => w.previousCostDocument === d.id && can('read', 'WIP', w));
  const result = state.costRuns?.find(r => r.id === d.costReview?.run || r.id === d.calculation?.version)?.result;
  return (
    <section className="surface section-stack">
      <Title level={5}>{production ? '生产实盘交接' : '生产实盘与成本来源'}</Title>
      <Alert
        showIcon
        type={source || h?.stage === '已接收' ? 'success' : 'info'}
        title={
          production
            ? h?.stage === '已接收'
              ? '已交生产成本'
              : h?.stage || '审批通过后转交具名成本接收人'
            : source
              ? '成本来源已明确接收'
              : '尚未接收生产实盘'
        }
        description={
          production
            ? '月度成本须接收月末同工单的全部线边与在制实盘；零在制也须明确记录。数量差异须先更正原业务并重新盘点。'
            : d.productionCostContractVersion
              ? '数量、组分和分别完工程度来自已批准实盘；金额变化需重新试算、独立复核并审批。已完成成本通过新修订版本办理。'
              : '历史成本结果只读保留；新的成本办理须由新生产实盘明确接收至新成本单。'
        }
      />
      {h && (
        <Descriptions
          column={{xs: 1, sm: 2}}
          items={[
            {key: 'receiver', label: '成本接收人', children: person(h.receiver)},
            {key: 'stage', label: '交接状态', children: h.stage}
          ]}
        />
      )}
      {source && (
        <>
          <Descriptions
            column={{xs: 1, sm: 2, lg: 3}}
            items={[
              {
                key: 'count',
                label: '实盘单',
                children: can('read', 'COUNT', state.docs[source.count]) ? (
                  <Button type="link" onClick={() => onOpen('COUNT', 'D', source.count)}>
                    {source.count}
                  </Button>
                ) : (
                  source.count
                )
              },
              {key: 'round', label: '实盘轮次', children: source.round},
              {key: 'cutoff', label: '实盘日期', children: source.date},
              {key: 'receiver', label: '原接收人', children: person(source.receivedBy)},
              {key: 'revision', label: '成本修订序号', children: d.costRevision?.revisionOrdinal},
              {key: 'previous', label: '前版成本单', children: d.previousCostDocument || '首次接收'}
            ]}
          />
          <ProductionCountEvidence document={d} />
        </>
      )}
      {result && (
        <Descriptions
          column={{xs: 1, sm: 2, lg: 3}}
          items={[
            ['material', '实际投入材料成本 CNY'],
            ['expense', '已归集加工费用 CNY'],
            ['finished', '完工成本 CNY'],
            ['inProcess', '在制成本 CNY'],
            ['lineValue', '独立线边余料 CNY']
          ]
            .map(([key, label]) => ({key, label, children: money(result[key] / 100)}))
            .concat([
              {key: 'completed', label: '实际完工量 kg', children: result.completed},
              {key: 'wip', label: '实测在制量 kg', children: result.wip},
              {key: 'EM', label: '材料约当量 kg', children: result.materialEquivalent},
              {key: 'EP', label: '加工约当量 kg', children: result.processingEquivalent}
            ])}
        />
      )}
      {h?.receipt?.wip && can('read', 'WIP', state.docs[h.receipt.wip]) && (
        <Button onClick={() => onOpen('WIP', 'D', h.receipt.wip)}>查看接收成本单 {h.receipt.wip}</Button>
      )}
      {children.map(w => (
        <Button key={w.id} onClick={() => onOpen('WIP', 'D', w.id)}>
          查看成本修订 {w.id} · {w.status}
        </Button>
      ))}
      {conflict && (
        <Alert
          showIcon
          type="warning"
          title="单据已更新，本页输入已保留"
          action={<Button onClick={reload}>放弃本页输入并读取最新版本</Button>}
        />
      )}
      {(send || receive || withdraw || revise) && (
        <>
          <Form component="div" layout="vertical">
            {send && (
              <Form.Item label="具名成本接收人">
                <Select
                  aria-label="具名成本接收人"
                  value={values.receiver}
                  onChange={v => update('receiver', v)}
                  options={receivers.map(u => ({value: u.id, label: person(u.id)}))}
                />
              </Form.Item>
            )}
            {receive && (
              <Form.Item label="接收成本单">
                <Select
                  aria-label="接收成本单"
                  allowClear
                  placeholder="新建成本单"
                  value={values.targetWip}
                  onChange={v => update('targetWip', v)}
                  options={targets.map(w => ({
                    value: w.id,
                    label: w.id + ' · ' + w.fields.工单 + ' · ' + w.fields.期间
                  }))}
                />
                <Text type="secondary">
                  可留空新建，或明确选择本人同工单、同期间、月末日期且从未办理过成本或审批的新草稿。
                </Text>
              </Form.Item>
            )}
            {revise && (
              <Form.Item label="成本修订实际日期">
                <Input
                  aria-label="成本修订实际日期"
                  type="date"
                  value={values.date}
                  onChange={e => update('date', e.target.value)}
                />
              </Form.Item>
            )}
            <Form.Item label="生产成本办理依据">
              <Input.TextArea
                aria-label="生产成本办理依据"
                rows={3}
                value={values.reason}
                onChange={e => update('reason', e.target.value)}
              />
            </Form.Item>
          </Form>
          <Space wrap>
            {send && (
              <Button
                type="primary"
                loading={busy}
                disabled={!values.receiver || !values.reason.trim()}
                onClick={() => run('sendProductionCount', {receiver: values.receiver})}
              >
                转交生产实盘
              </Button>
            )}
            {receive && (
              <>
                <Button
                  type="primary"
                  loading={busy}
                  disabled={!values.reason.trim()}
                  onClick={() =>
                    run(
                      'receiveProductionCount',
                      values.targetWip
                        ? {targetWip: values.targetWip, targetExpectedVersion: state.docs[values.targetWip]?.version}
                        : {}
                    )
                  }
                >
                  接收生产实盘
                </Button>
                <Button loading={busy} disabled={!values.reason.trim()} onClick={() => run('rejectProductionCount')}>
                  拒绝并退回重盘
                </Button>
              </>
            )}
            {withdraw && (
              <Button loading={busy} disabled={!values.reason.trim()} onClick={() => run('withdrawProductionCount')}>
                撤回并重新准备
              </Button>
            )}
            {revise && (
              <Button
                loading={busy}
                disabled={!values.reason.trim() || children.some(w => !['已取消', '已作废'].includes(w.status))}
                onClick={() => run('reviseProductionCost', {date: values.date})}
              >
                建立成本修订版本
              </Button>
            )}
          </Space>
        </>
      )}
      {error && <Alert type="error" showIcon title={error} />}
    </section>
  );
}
