import React, {useState} from 'react';
import {Alert, Button, Descriptions, Input, InputNumber, Select, Space, Table, Typography} from 'antd';
import {approverBlock, canAccess, docApprovers} from './ui/access.mjs';
import {Status} from '../../design-system/theme.jsx';

const {Text, Title} = Typography;

// WP-FIX PUR-14 (§14.4 U26): material still outside after the dispatch is brought back by separate return events.
export function OutsourcingReturnPanel({state, document, user, onDecide}) {
  const outside = (document.lines || [])
    .filter(line => line.outsideBatch)
    .map(line => ({line, batch: (state.batches || []).find(row => row.id === line.outsideBatch)}))
    .filter(row => row.batch);
  const events = (document.outsourcingEvents || []).filter(row => row.kind === '收回');
  const open = outside.filter(row => Number(row.batch.qty) > 0);
  const [batch, setBatch] = useState(open[0]?.batch.id || '');
  const [qty, setQty] = useState(0),
    [loss, setLoss] = useState(0),
    [outputItem, setOutputItem] = useState(''),
    [outputQty, setOutputQty] = useState(0),
    [fee, setFee] = useState(0);
  const [busy, setBusy] = useState(false),
    [error, setError] = useState('');
  if (document.code !== 'OUT' || (!outside.length && !events.length)) return null;
  const selected = open.find(row => row.batch.id === batch)?.batch;
  const otherOutput = !!outputItem.trim() && outputItem.trim() !== selected?.item;
  const blocked = approverBlock(docApprovers(document), user);
  const canReturn =
    document.status === '委外在外' &&
    canAccess(user, [
      ['operations', () => 'execute'],
      ['roles', () => ['执行员']],
      ['modules', () => 'OUT']
    ]) &&
    !blocked;
  async function submit() {
    setError('');
    setBusy(true);
    try {
      const ok = await onDecide('receiveOutsourcing', {
        requestId: crypto.randomUUID(),
        batch,
        qty,
        loss,
        fee,
        ...(otherOutput ? {outputItem: outputItem.trim(), outputQty} : {})
      });
      if (!ok) setError('收回未完成，请核对在外余料与数量。');
    } catch (cause) {
      setError(cause.message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <section className="surface">
      <Title level={5}>委外余料在外与收回</Title>
      <Descriptions
        column={{xs: 1, sm: 2, lg: 3}}
        items={outside.map(({line, batch: row}) => ({
          key: row.id,
          label: `${line.item} · ${row.id}`,
          children: `在外 ${row.qty} kg · ${row.location}`
        }))}
      />
      {document.status === '委外在外' && (
        <Alert
          type="info"
          showIcon
          title="余料在外，委外任务保持打开"
          description="余料收回（原物料或加工后的其他产出）后形成待检批；全部余料收回后任务完成。"
        />
      )}
      {events.length > 0 && (
        <Table
          size="small"
          rowKey="id"
          pagination={false}
          dataSource={events}
          columns={[
            {title: '在外批次', dataIndex: 'batch'},
            {title: '结清数量 kg', dataIndex: 'qty'},
            {title: '损耗 kg', dataIndex: 'loss'},
            {title: '产出物料', dataIndex: 'outputItem'},
            {title: '产出数量 kg', dataIndex: 'outputQty'},
            {title: '已耗用 kg', dataIndex: 'consumed'},
            {title: '收回批', dataIndex: 'outputBatch'},
            {title: '加工费（元）', render: (_, row) => ((row.fee || 0) / 100).toFixed(2)},
            {title: '状态', render: () => <Status value="待检" />}
          ]}
        />
      )}
      {document.status === '委外在外' && blocked && <Text type="secondary">{blocked}</Text>}
      {canReturn && (
        <Space orientation="vertical" size="middle" className="full-control">
          <label>
            在外批次
            <Select
              className="full-control"
              value={batch}
              onChange={setBatch}
              options={open.map(({batch: row}) => ({value: row.id, label: `${row.id}（在外 ${row.qty} kg）`}))}
            />
          </label>
          <label>
            本次结清的在外数量（kg）
            <InputNumber
              className="full-control"
              min={0}
              max={selected?.qty}
              precision={6}
              value={qty}
              onChange={value => setQty(value || 0)}
            />
          </label>
          <label>
            本次损耗（kg，计入批准损耗）
            <InputNumber
              className="full-control"
              min={0}
              precision={6}
              value={loss}
              onChange={value => setLoss(value || 0)}
            />
          </label>
          <label>
            产出物料（留空表示原物料收回）
            <Input
              value={outputItem}
              onChange={event => setOutputItem(event.target.value)}
              placeholder={selected?.item || ''}
            />
          </label>
          {otherOutput && (
            <label>
              产出数量（kg，结清的在外数量记为已耗用）
              <InputNumber
                className="full-control"
                min={0}
                precision={6}
                value={outputQty}
                onChange={value => setOutputQty(value || 0)}
              />
            </label>
          )}
          <label>
            本次加工费（元，形成受托方应付并计入收回批）
            <InputNumber
              className="full-control"
              min={0}
              precision={2}
              value={fee}
              onChange={value => setFee(value || 0)}
            />
          </label>
          <Button
            type="primary"
            loading={busy}
            disabled={!batch || !qty || (otherOutput && !outputQty)}
            onClick={submit}
          >
            登记余料收回
          </Button>
          {error && <Text type="danger">{error}</Text>}
        </Space>
      )}
    </section>
  );
}

// WP-FIX PUR-13 (§14.4 U32): a completed settlement is replaced by a revision — reverse first, then replace.
export function SettlementRevisionPanel({state, document, user, onDecide, onOpen}) {
  const [reason, setReason] = useState(''),
    [busy, setBusy] = useState(false),
    [error, setError] = useState('');
  if (document.code !== 'SET' || (!['已完成', '已替代'].includes(document.status) && !document.revisionOf)) return null;
  const canRevise =
    document.status === '已完成' &&
    user.id === document.maker &&
    canAccess(user, [
      ['operations', () => 'save'],
      ['roles', () => ['经办员']],
      ['modules', () => 'SET']
    ]);
  async function submit() {
    setError('');
    setBusy(true);
    try {
      const ok = await onDecide('reviseSettlement', {requestId: crypto.randomUUID(), reason});
      if (!ok) setError('修订未完成，请核对原结算的发票状态。');
    } catch (cause) {
      setError(cause.message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <section className="surface">
      <Title level={5}>结算修订（先冲后替）</Title>
      {document.revisionOf && (
        <Alert
          type="info"
          showIcon
          title={`本单替代 ${document.revisionOf}`}
          description="原结算版本已标记已替代；本版本重新送审后形成新的发票草稿。"
          action={
            <Button type="link" onClick={() => onOpen('SET', 'D', document.revisionOf)}>
              查看原版本
            </Button>
          }
        />
      )}
      {document.revision && (
        <Alert
          type="warning"
          showIcon
          title={`已由 ${document.revision.replacement} 替代`}
          description={document.revision.reason}
          action={
            <Button type="link" onClick={() => onOpen('SET', 'D', document.revision.replacement)}>
              查看替代版本
            </Button>
          }
        />
      )}
      {canRevise && (
        <Space orientation="vertical" size="middle" className="full-control">
          <Text type="secondary">已形成应付的发票须先办理红冲；未过账的发票草稿随修订作废。</Text>
          <label>
            修订原因
            <Input.TextArea
              rows={2}
              value={reason}
              onChange={event => setReason(event.target.value)}
              placeholder="例如：让步批准后按未补偿净差替换结算版本"
            />
          </label>
          <Button loading={busy} disabled={!reason.trim()} onClick={submit}>
            修订结算
          </Button>
          {error && <Text type="danger">{error}</Text>}
        </Space>
      )}
    </section>
  );
}
