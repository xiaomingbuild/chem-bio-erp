// WP-04 R2-2: moved verbatim from the return of main.jsx UI(); UI() bindings come from ctx.
import React from 'react';
import {Modal, Form, Alert, DatePicker, InputNumber, Input, Select} from 'antd';
import dayjs from 'dayjs';
import {remaining} from '../erp-store.mjs';

export function renderBusinessOperationModal(ctx) {
  const {
    busy,
    c,
    capaEvidence,
    customerEvidence,
    d,
    environmentEvidence,
    financialEvidence,
    lastError,
    perform,
    qualityEvidence,
    quantities,
    reason,
    recallQty,
    request,
    setCapaEvidence,
    setCustomerEvidence,
    setEnvironmentEvidence,
    setFinancialEvidence,
    setQualityEvidence,
    setQuantities,
    setReason,
    setRecallQty,
    setRequest,
    state,
    validationDescription
  } = ctx;
  return (
    <Modal
      className="business-operation-modal"
      centered
      title={request?.title}
      open={!!request}
      onCancel={() => setRequest(null)}
      okText="确认"
      cancelText="取消"
      onOk={() =>
        perform(request.type, {
          reason,
          target: request.target,
          handoffDate: request.handoffDate,
          reviewedAt: request.reviewedAt,
          confirmedDate: request.confirmedDate,
          sealNumber: request.sealNumber,
          releaseNumber: request.releaseNumber,
          quantities,
          qty: recallQty,
          requestId: request.requestId,
          capaEvidence,
          customerEvidence,
          financialEvidence,
          qualityEvidence,
          environmentEvidence
        })
      }
      confirmLoading={busy}
    >
      <Form layout="vertical">
        {lastError && (
          <Alert className="inline-error" type="error" showIcon title={lastError} description={validationDescription} />
        )}
        {['sendPO', 'confirmPO'].includes(request?.type) && (
          <Form.Item label={request.type === 'sendPO' ? '发送日期' : '回复登记日期'} required>
            <DatePicker
              className="full-control"
              aria-label="供方交接日期"
              value={request.handoffDate ? dayjs(request.handoffDate) : null}
              onChange={(_, date) => setRequest(current => ({...current, handoffDate: date}))}
            />
          </Form.Item>
        )}
        {request?.type === 'confirmPO' && c === 'PO' ? (
          <>
            <Form.Item label="供方确认交期" required>
              <DatePicker
                className="full-control"
                aria-label="供方确认交期"
                value={request.confirmedDate ? dayjs(request.confirmedDate) : null}
                onChange={(_, date) => setRequest(current => ({...current, confirmedDate: date}))}
              />
            </Form.Item>
            {d.lines.map(line => (
              <Form.Item key={line.id} label={`${line.item} · 批准数量 ${line.qty} ${line.unit}`}>
                <InputNumber
                  className="full-control"
                  aria-label={'供方确认数量 ' + line.id}
                  min={0}
                  value={quantities[line.id]}
                  onChange={value => setQuantities(current => ({...current, [line.id]: value ?? 0}))}
                />
              </Form.Item>
            ))}
            <Form.Item label="供方回复依据（数量或交期不一致、或拒绝供货时必填）">
              <Input.TextArea
                aria-label="供方回复依据"
                rows={3}
                value={reason}
                onChange={event => setReason(event.target.value)}
                placeholder="填写供方回复或拒绝依据"
              />
            </Form.Item>
          </>
        ) : request?.type === 'execute' && ['PR', 'PO', 'SO', 'SRC'].includes(c) ? (
          <>
            {c === 'SRC' && (
              <Form.Item label="承接单据">
                <Select
                  aria-label="承接单据"
                  value={request.target}
                  onChange={target => setRequest(current => ({...current, target}))}
                  options={[
                    {value: 'PO', label: '采购订单草稿'},
                    {value: 'CTR', label: '采购合同草稿'}
                  ]}
                />
              </Form.Item>
            )}
            {remaining(state, d).map((l, i) => (
              <Form.Item key={l.id} label={`第${i + 1}行 · ${l.item} · 未转 ${l.remaining} ${l.unit || ''}`}>
                <InputNumber
                  className="full-control"
                  aria-label={'转单数量 ' + l.id}
                  min={0}
                  max={l.remaining}
                  value={quantities[l.id]}
                  onChange={value => setQuantities({...quantities, [l.id]: value})}
                />
              </Form.Item>
            ))}
          </>
        ) : (
          <>
            {[
              'verifyEquipment',
              'returnEquipment',
              'reviewWeighing',
              'rejectWeighing',
              'reviewShipmentWeighing',
              'rejectShipmentWeighing',
              'reviewProcess',
              'reviewProcessDeviation',
              'rejectProcess'
            ].includes(request?.type) && (
              <Form.Item
                label={
                  ['reviewShipmentWeighing', 'rejectShipmentWeighing'].includes(request?.type)
                    ? '装车计量复核时间'
                    : ['reviewWeighing', 'rejectWeighing'].includes(request?.type)
                      ? '称量复核时间'
                      : ['reviewProcess', 'reviewProcessDeviation', 'rejectProcess'].includes(request?.type)
                        ? '过程复核时间'
                        : '质量复核时间'
                }
                required
              >
                <Input
                  type="datetime-local"
                  aria-label={
                    ['reviewShipmentWeighing', 'rejectShipmentWeighing'].includes(request?.type)
                      ? '装车计量复核时间'
                      : ['reviewWeighing', 'rejectWeighing'].includes(request?.type)
                        ? '称量复核时间'
                        : ['reviewProcess', 'reviewProcessDeviation', 'rejectProcess'].includes(request?.type)
                          ? '过程复核时间'
                          : '质量复核时间'
                  }
                  value={request?.reviewedAt || ''}
                  onChange={event => setRequest(current => ({...current, reviewedAt: event.target.value}))}
                />
              </Form.Item>
            )}
            {['reviewShipmentGate', 'returnShipmentGate'].includes(request?.type) && (
              <>
                <Form.Item label="车辆或车次">
                  <Input readOnly aria-label="车辆或车次" value={d?.fields?.['车次'] || ''} />
                </Form.Item>
                <Form.Item label="门岗复核时间" required>
                  <Input
                    type="datetime-local"
                    aria-label="门岗复核时间"
                    value={request?.reviewedAt || ''}
                    onChange={event => setRequest(current => ({...current, reviewedAt: event.target.value}))}
                  />
                </Form.Item>
                <Form.Item label="实际铅封号" required>
                  <Input
                    aria-label="实际铅封号"
                    value={request?.sealNumber || ''}
                    onChange={event => setRequest(current => ({...current, sealNumber: event.target.value}))}
                    placeholder="填写门岗现场核对的铅封号"
                  />
                </Form.Item>
                {request?.type === 'reviewShipmentGate' && (
                  <Form.Item label="放行编号" required>
                    <Input
                      aria-label="放行编号"
                      value={request?.releaseNumber || ''}
                      onChange={event => setRequest(current => ({...current, releaseNumber: event.target.value}))}
                      placeholder="填写本次唯一放行编号"
                    />
                  </Form.Item>
                )}
              </>
            )}
            {request?.type === 'recoverRecall' && (
              <Form.Item label="本次追回数量" required>
                <InputNumber className="full-control" min={0} value={recallQty} onChange={setRecallQty} />
              </Form.Item>
            )}
            {request?.type === 'reviewProcessDeviation' && (
              <Form.Item label="现场遏制措施与证据" required>
                <Input.TextArea
                  aria-label="生产偏差遏制证据"
                  rows={3}
                  value={qualityEvidence}
                  onChange={event => setQualityEvidence(event.target.value)}
                  placeholder="填写停机、隔离、标识、复核或其他现场遏制事实"
                />
              </Form.Item>
            )}
            {request?.type === 'closeDisposition' && (
              <>
                <Form.Item label="质量结果与批次状态证据" required>
                  <Input.TextArea
                    aria-label="质量关闭证据"
                    rows={3}
                    value={qualityEvidence}
                    onChange={event => setQualityEvidence(event.target.value)}
                    placeholder="填写放行限制、报废结果、退货来源或返工复检证据"
                  />
                </Form.Item>
                <Form.Item label="价值影响与账务证据" required>
                  <Input.TextArea
                    aria-label="处置价值影响证据"
                    rows={3}
                    value={financialEvidence}
                    onChange={event => setFinancialEvidence(event.target.value)}
                    placeholder="填写损失、退货冲减或无额外价值影响依据"
                  />
                </Form.Item>
                <Form.Item label="环保转运与交接证据" required>
                  <Input.TextArea
                    aria-label="环保交接证据"
                    rows={3}
                    value={environmentEvidence}
                    onChange={event => setEnvironmentEvidence(event.target.value)}
                    placeholder="填写环保处置、转运或不适用的核对依据"
                  />
                </Form.Item>
              </>
            )}
            {request?.type === 'closeRecall' && (
              <>
                <Form.Item label="客户通知、回执及未响应责任证据" required>
                  <Input.TextArea
                    aria-label="客户处理证据"
                    rows={3}
                    value={customerEvidence}
                    onChange={event => setCustomerEvidence(event.target.value)}
                    placeholder="填写客户通知、回执或持续跟踪责任记录"
                  />
                </Form.Item>
                <Form.Item label="价值调整、对账或无财务影响证据" required>
                  <Input.TextArea
                    aria-label="财务处理证据"
                    rows={3}
                    value={financialEvidence}
                    onChange={event => setFinancialEvidence(event.target.value)}
                    placeholder="填写折让、损失、对账结果或无财务影响依据"
                  />
                </Form.Item>
                <Form.Item label="CAPA措施及有效性验证证据" required>
                  <Input.TextArea
                    aria-label="CAPA证据"
                    rows={3}
                    value={capaEvidence}
                    onChange={event => setCapaEvidence(event.target.value)}
                    placeholder="填写根因措施、验证结果和证据引用"
                  />
                </Form.Item>
              </>
            )}
            <Input.TextArea
              aria-label="处理说明"
              rows={4}
              value={reason}
              onChange={e => setReason(e.target.value)}
              placeholder={
                request?.type === 'recoverRecall'
                  ? '填写客户回收、交接或入库证据'
                  : request?.type === 'closeRecall'
                    ? '填写数量核对、未清责任及授权结案依据'
                    : request?.type === 'reviewProcessDeviation'
                      ? '填写偏差事实、影响范围和判定依据'
                      : request?.type === 'closeDisposition'
                        ? '填写处置范围、数量和关闭条件核对依据'
                        : request?.type === 'confirmPO'
                          ? '数量或交期不一致、或供方拒绝时，请填写回复依据'
                          : '填写处理原因或依据'
              }
            />
          </>
        )}
      </Form>
    </Modal>
  );
}
