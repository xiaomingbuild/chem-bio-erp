import {canAccess, moduleAllowed, operationAllowed} from './ui/access.mjs';
import React, {useState} from 'react';
import {Alert, Button, Descriptions, Input, InputNumber, Space, Typography} from 'antd';

const {Text, Title} = Typography;

export default function PreUnloadPanel({state, document, user, onDecide, onOpen}) {
  const receipt = document.code === 'RCV' ? document : state.docs[document.source];
  if (receipt?.code !== 'RCV' || receipt.fields.收货模式 !== '先检后卸') return null;
  const arrival = (state.arrivals || []).find(
    row => row.receipt === receipt.id && (document.code === 'RCV' || row.inspection === document.id)
  );
  const inspection = arrival && state.docs[arrival.inspection];
  const [qty, setQty] = useState(arrival?.plannedQty || 0);
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const canReview =
    document.code === 'QC' &&
    document.status === '待卸货许可' &&
    canAccess(user, [
      ['roles', () => ['审核员']],
      ['operations', () => 'approve'],
      ['modules', () => 'QC'],
      ['differentFrom', () => document.maker],
      ['differentFrom', () => document.resultRecordedBy],
      ['differentFrom', () => receipt.maker]
    ]);
  async function decide(type) {
    setError('');
    setBusy(true);
    try {
      const ok = await onDecide(type, {requestId: crypto.randomUUID(), qty, reason});
      if (!ok) setError('办理未完成，请核对依据与当前状态。');
    } catch (cause) {
      setError(cause.message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <section className="surface">
      <Title level={5}>卸货前检验与许可</Title>
      {!arrival ? (
        <Alert
          type="info"
          showIcon
          title="等待来料批登记"
          description="提交并批准本次到货任务后，系统建立不产生库存的来料批和卸货前检验任务。"
        />
      ) : (
        <>
          <Descriptions
            column={{xs: 1, sm: 2, lg: 3}}
            items={[
              {key: 'supplier', label: '供方批号', children: arrival.supplierBatch},
              {key: 'item', label: '物料', children: arrival.item},
              {key: 'planned', label: '请验数量', children: arrival.plannedQty + ' kg'},
              {key: 'status', label: '来料状态', children: arrival.status},
              {key: 'quality', label: '检验结论', children: arrival.quality},
              {
                key: 'permit',
                label: '卸货许可',
                children: arrival.permit ? arrival.permit.qty + ' kg · ' + arrival.permit.status : '未签发'
              },
              {key: 'received', label: '已实收', children: arrival.receivedQty + ' kg'}
            ]}
          />
          {document.code === 'RCV' && inspection && (
            <Button type="link" onClick={() => onOpen('QC', 'D', inspection.id)}>
              查看卸货前检验与许可
            </Button>
          )}
          {document.code === 'QC' && document.status === '待卸货许可' && (
            <Alert
              type={document.quality === '不合格' ? 'warning' : 'info'}
              showIcon
              title={document.quality === '不合格' ? '检验不合格，不能签发卸货许可' : '检验结果待独立许可复核'}
              description="决定前不会增加库存或暂估；拒收将关闭本次收货任务并释放订单未收数量。"
            />
          )}
          {canReview && (
            <div className="pre-unload-decision">
              <Space orientation="vertical" size="middle" style={{width: '100%'}}>
                {document.quality === '合格待许可' && (
                  <label>
                    本次许可卸货数量（kg）
                    <InputNumber
                      className="full-control"
                      min={0}
                      max={arrival.plannedQty}
                      precision={6}
                      value={qty}
                      onChange={setQty}
                    />
                  </label>
                )}
                <label>
                  复核依据
                  <Input.TextArea
                    rows={3}
                    value={reason}
                    onChange={event => setReason(event.target.value)}
                    placeholder="填写检验记录、风险判断和许可或拒收依据"
                  />
                </label>
                <Space wrap>
                  {document.quality === '合格待许可' && (
                    <Button
                      type="primary"
                      loading={busy}
                      disabled={!reason.trim() || !qty}
                      onClick={() => decide('permitUnload')}
                    >
                      签发卸货许可
                    </Button>
                  )}
                  <Button danger loading={busy} disabled={!reason.trim()} onClick={() => decide('rejectUnload')}>
                    拒收本次来料
                  </Button>
                </Space>
                {error && <Text type="danger">{error}</Text>}
              </Space>
            </div>
          )}
        </>
      )}
    </section>
  );
}
