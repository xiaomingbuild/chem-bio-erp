import React, {useState} from 'react';
import {Alert, Button, Descriptions, Input, InputNumber, Select, Space, Table, Tag, Typography} from 'antd';
import {tokens} from '../../design-system/theme.jsx';
import InspectionPlanPanel from './InspectionPlanPanel.jsx';
import {inspectionPlanPreview} from './domain/inspection-plan.mjs';
import {users} from './domain/context.mjs';
import {formatDisplayValue, userLabel} from './ui/display-format.mjs'; // WP-FIX UI-09 / UI-16

const requestId = () => crypto.randomUUID();
const eventTime = (document, hour = '10:00') => `${document.date}T${hour}`;

export default function QualityChainPanel({state, document, user, onAction, onOpenConfiguration}) {
  const [preview, setPreview] = useState(null),
    [error, setError] = useState('');
  const [basis, setBasis] = useState(''),
    [confirmer, setConfirmer] = useState('u2'),
    [attachments, setAttachments] = useState([]);
  const [reason, setReason] = useState(''),
    [sampleId, setSampleId] = useState(''),
    [sampledQty, setSampledQty] = useState(10),
    [handedQty, setHandedQty] = useState(10),
    [unit, setUnit] = useState('g'),
    [receiver, setReceiver] = useState('u3'),
    [evidence, setEvidence] = useState('');
  const [receiptQty, setReceiptQty] = useState(10),
    [selectedHandoff, setSelectedHandoff] = useState(''),
    [selectedCoa, setSelectedCoa] = useState('');
  const run = async (type, values) => {
    setError('');
    try {
      const ok = await onAction(type, {requestId: requestId(), expectedVersion: document.version, ...values});
      if (ok) {
        setReason('');
        setEvidence('');
      }
      return ok;
    } catch (e) {
      setError(e.message);
      return false;
    }
  };
  const plan = document.inspectionPlan,
    strict = document.code === 'QC' && document.inspectionPlanContractVersion === 1;
  if (strict) {
    const handoffs = document.sampleHandoffs || [],
      handoff = handoffs.find(row => row.id === (selectedHandoff || handoffs.at(-1)?.id));
    const canPrepare = user.id === document.maker && ['草稿', '已退回'].includes(document.status);
    const canConfirm = user.id === plan?.request?.confirmer && plan?.stage === '待确认';
    return (
      <>
        <InspectionPlanPanel
          preview={preview}
          plan={plan}
          formatTime={formatDisplayValue}
          nameOf={userLabel}
          basis={basis}
          confirmer={confirmer}
          confirmers={users
            .filter(row => row.role === '审核员' && row.id !== document.maker)
            .map(row => ({value: row.id, label: `${row.name} · ${row.role}`}))}
          attachments={attachments}
          error={error}
          readOnly={!canPrepare}
          onBasisChange={setBasis}
          onConfirmerChange={setConfirmer}
          onAttach={() => globalThis.document.getElementById(`inspection-plan-file-${document.id}`)?.click()}
          onPreview={
            canPrepare
              ? () => {
                  try {
                    setPreview(inspectionPlanPreview(state, document.id, user));
                    setError('');
                  } catch (e) {
                    setError(e.message);
                  }
                }
              : undefined
          }
          onRequest={
            canPrepare && preview
              ? () => run('requestInspectionPlan', {at: eventTime(document), basis, confirmer, attachments, preview})
              : undefined
          }
          onConfirm={
            canConfirm ? () => run('confirmInspectionPlan', {at: eventTime(document, '11:00'), reason}) : undefined
          }
          onReject={
            canConfirm ? () => run('rejectInspectionPlan', {at: eventTime(document, '11:00'), reason}) : undefined
          }
          onReopen={
            canPrepare && plan?.stage === '已确认'
              ? () => run('reopenInspectionPlan', {at: eventTime(document, '12:00'), reason})
              : undefined
          }
          onSource={onOpenConfiguration}
        />
        <input
          id={`inspection-plan-file-${document.id}`}
          hidden
          type="file"
          onChange={event => {
            const file = event.target.files?.[0];
            if (!file) return;
            const reader = new FileReader();
            reader.onload = () =>
              setAttachments(rows => [
                ...rows,
                {id: requestId(), name: file.name, version: 1, size: file.size, data: String(reader.result)}
              ]);
            reader.readAsDataURL(file);
            event.target.value = '';
          }}
        />
        {plan && (
          <section className="surface">
            <Space orientation="vertical" size={tokens.token.padding} style={{width: '100%'}}>
              <Typography.Title level={5} style={{margin: 0}}>
                方案决定
              </Typography.Title>
              <Input.TextArea
                aria-label="方案决定依据"
                value={reason}
                onChange={event => setReason(event.target.value)}
                rows={2}
                placeholder="填写确认、退回或重开依据"
              />
              {plan.stage === '已确认' && canPrepare && (
                <>
                  <Typography.Title level={5} style={{margin: 0}}>
                    样品实物交接
                  </Typography.Title>
                  <Descriptions
                    size="small"
                    column={{xs: 1, sm: 2, lg: 4}}
                    items={[
                      {key: 'batch', label: '原批次', children: plan.request.preview.identity.batch.id},
                      {
                        key: 'qty',
                        label: '批次数量',
                        children:
                          state.batches.find(row => row.id === plan.request.preview.identity.batch.id)?.qty ??
                          '到货对象'
                      },
                      {key: 'sample', label: '样品量', children: `${sampledQty} ${unit}`},
                      {key: 'receiver', label: '具名接样人', children: users.find(row => row.id === receiver)?.name}
                    ]}
                  />
                  <Space wrap>
                    <Input
                      aria-label="样品编号"
                      value={sampleId}
                      onChange={event => setSampleId(event.target.value)}
                      placeholder="样品编号"
                    />
                    <InputNumber aria-label="取样数量" min={0.000001} value={sampledQty} onChange={setSampledQty} />
                    <InputNumber aria-label="交出数量" min={0.000001} value={handedQty} onChange={setHandedQty} />
                    <Select
                      aria-label="样品单位"
                      value={unit}
                      onChange={setUnit}
                      options={['g', 'kg'].map(value => ({value, label: value}))}
                    />
                    <Select
                      aria-label="接样人"
                      value={receiver}
                      onChange={setReceiver}
                      options={users
                        .filter(row => row.role === '执行员' && row.id !== user.id)
                        .map(row => ({value: row.id, label: row.name}))}
                    />
                  </Space>
                  <Input
                    aria-label="样品交接依据"
                    value={evidence}
                    onChange={event => setEvidence(event.target.value)}
                    placeholder="样品交接依据"
                  />
                  <Button
                    type="primary"
                    onClick={() =>
                      run('handoffInspectionSample', {
                        sampleId,
                        sampledQty,
                        handedQty,
                        unit,
                        sampledAt: eventTime(document, '12:30'),
                        handedAt: eventTime(document, '13:00'),
                        receiver,
                        evidence
                      })
                    }
                  >
                    登记样品交出
                  </Button>
                </>
              )}
              {handoffs.length > 0 && (
                <>
                  <Table
                    size="small"
                    pagination={false}
                    rowKey="id"
                    dataSource={handoffs}
                    columns={[
                      {title: '交接单', dataIndex: 'id'},
                      {title: '样品', dataIndex: 'sampleId'},
                      {title: '交出', render: (_, row) => `${row.handedQty} ${row.unit}`},
                      {title: '已接收', render: (_, row) => `${row.receivedQty} ${row.unit}`},
                      {title: '未清余额', render: (_, row) => `${row.balance} ${row.unit}`},
                      {title: '状态', dataIndex: 'status', render: value => <Tag>{value}</Tag>}
                    ]}
                  />
                  {user.role === '执行员' && (
                    <Space wrap>
                      <Select
                        aria-label="样品交接单"
                        value={selectedHandoff || handoffs.at(-1)?.id}
                        onChange={setSelectedHandoff}
                        options={handoffs.map(row => ({
                          value: row.id,
                          label: `${row.sampleId} · 余额 ${row.balance} ${row.unit}`
                        }))}
                      />
                      <InputNumber
                        aria-label="实际接收数量"
                        min={0.000001}
                        value={receiptQty}
                        onChange={setReceiptQty}
                      />
                      <Input
                        aria-label="接样依据"
                        value={evidence}
                        onChange={event => setEvidence(event.target.value)}
                        placeholder="实际接收依据"
                      />
                      <Button
                        type="primary"
                        disabled={!handoff || handoff.balance <= 0}
                        onClick={() =>
                          run('receiveInspectionSample', {
                            handoffId: handoff.id,
                            qty: receiptQty,
                            unit: handoff.unit,
                            receivedAt: eventTime(document, '13:30'),
                            evidence
                          })
                        }
                      >
                        登记实际接收
                      </Button>
                    </Space>
                  )}
                </>
              )}
            </Space>
          </section>
        )}
      </>
    );
  }
  if (document.code === 'REL') {
    const coas = document.coas || [],
      coa = coas.find(row => row.id === (selectedCoa || coas.find(item => !item.receipt)?.id));
    return (
      <section className="surface">
        <Space orientation="vertical" size={tokens.token.padding} style={{width: '100%'}}>
          <Typography.Title level={5} style={{margin: 0}}>
            受控 COA
          </Typography.Title>
          {error && <Alert type="warning" showIcon title={error} />}
          <Alert type="info" showIcon title="COA 固定本次放行、检验报告版本及用途范围；销售按准确版本接收。" />
          <Table
            size="small"
            pagination={false}
            rowKey="id"
            dataSource={coas}
            columns={[
              {title: 'COA', dataIndex: 'id'},
              {title: '报告版本', render: (_, row) => `v${row.inspection.reportVersion}`},
              {
                title: '用途 / 客户',
                render: (_, row) => `${row.scope.purpose}${row.scope.customer ? ` / ${row.scope.customer}` : ''}`
              },
              {title: '签发人', dataIndex: 'issuedByName'},
              {title: '状态', dataIndex: 'status', render: value => <Tag>{value}</Tag>}
            ]}
          />
          <Input.TextArea
            aria-label="COA办理依据"
            value={reason}
            onChange={event => setReason(event.target.value)}
            rows={2}
            placeholder="填写签发或接收依据"
          />
          <Space wrap>
            {user.role === '审核员' && document.status === '已完成' && (
              <Button type="primary" onClick={() => run('issueCoa', {issuedAt: eventTime(document, '15:00'), reason})}>
                签发新 COA 版本
              </Button>
            )}
            {user.role === '经办员' && coa && (
              <>
                <Select
                  aria-label="待接收COA"
                  value={selectedCoa || coa.id}
                  onChange={setSelectedCoa}
                  options={coas.filter(row => !row.receipt).map(row => ({value: row.id, label: row.id}))}
                />
                <Button
                  type="primary"
                  onClick={() => run('receiveCoa', {coaId: coa.id, receivedAt: eventTime(document, '16:00'), reason})}
                >
                  销售接收该版本
                </Button>
              </>
            )}
          </Space>
        </Space>
      </section>
    );
  }
  return null;
}
