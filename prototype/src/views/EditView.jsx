// WP-04 R2-3: moved verbatim from main.jsx UI(); UI() bindings come from ctx.
import React from 'react';
import {documentTemplate} from '../domain/configuration.mjs';
import {isNarrative, go, modules, Title, Text, BusinessDate} from '../shell/page-helpers.jsx';
import {editable, executionKeys} from '../erp-store.mjs';
import ExportTradePanel from '../ExportTradePanel.jsx';
import {Alert, Button, Form, Row, Col, InputNumber, Input, Space} from 'antd';
import SupplierRenewalPanel from '../SupplierRenewalPanel.jsx';
import QualityChainPanel from '../QualityChainPanel.jsx';
import {orderTransferAllocation} from '../domain/order-balance.mjs';
import PreUnloadPanel from '../PreUnloadPanel.jsx';
import {InventoryControlPanel} from '../InventoryControlPanels.jsx';
import SettlementQualityPanel from '../SettlementQualityPanel.jsx';
import {jointPlan} from '../domain/cost-adjustments.mjs';
import {inspectionDefinition} from '../domain/quality.mjs';
import {tokens} from '../../../design-system/theme.jsx';
import {canSubmitDocument, canExecuteDocument} from '../ui/document-actors.mjs'; // WP-FIX CLOSE-ui-p2-1 (AUD-1-ui-e2e-6): buttons and status fields share one check
import {submitLabel} from '../flow-progress.mjs';
import {approverBlock, docApprovers} from '../ui/access.mjs';

export function renderEditPage(ctx) {
  const {
    ask,
    attachmentView,
    attachments,
    busy,
    c,
    cache,
    commercialConfigurationPanel,
    compliancePanel,
    conflict,
    containmentPanel,
    d,
    dirty,
    discardLocal,
    dispositionClosurePanel,
    editableNow,
    equipmentPreparation,
    executeBlock,
    financePanel,
    finishOutputBasis,
    finishSourceAllocationPanel,
    form,
    formChanged,
    formField,
    inventoryControl,
    issueReceiptPanel,
    lineTable,
    lines,
    m,
    materialPanel,
    materialReturnSource,
    message,
    partnerTradePanel,
    perform,
    processReviewPanel,
    productionDeviationSourcePanel,
    productionNotes,
    progress,
    researchEditPage,
    resourcePanel,
    returnNotice,
    revenueApprovalBasisPanel,
    routePanel,
    saveDoc,
    setDirty,
    setLastError,
    setLines,
    shipmentGatePanel,
    shipmentWeighingReviewPanel,
    sourcingOrigin,
    state,
    transact,
    transferMode,
    user,
    view,
    weighingReviewPanel
  } = ctx;

  if (c === 'RD') return researchEditPage();
  const extensionFields = documentTemplate(state, d).customFields || [];
  const ro = !editableNow || !!d.blindProjection,
    visibleFields = m.fields
      .filter(k => !d.blindProjection || Object.hasOwn(d.fields, k))
      .filter(
        k =>
          (k !== '隔离依据' || (view === 'C' ? transferMode : d.fields['调拨用途']) === '受控隔离') &&
          !(
            c === 'MRB' &&
            ((d.materialReturn && k === '批次') || (d.productionDeviation && ['批次', '处置数量'].includes(k)))
          )
      ),
    narratives = [...visibleFields, ...m.executionFields].filter(isNarrative);
  // WP-FIX UI-12: on a purchase request the basic data comes first; source previews and compliance follow the form.
  const previews = (
      <>
        {routePanel(!editable(d))}
        {materialPanel(!editable(d))}
        {compliancePanel(!editable(d))}
        {partnerTradePanel(!editable(d))}
        {commercialConfigurationPanel(!editable(d))}
        {resourcePanel(!editable(d) && !(c === 'SHIP' && view === 'E' && d.status === '已批准'))}
      </>
    ),
    previewsAfterForm = c === 'PR';
  return (
    <>
      {!previewsAfterForm && previews}
      {finishOutputBasis()}
      {productionNotes()}
      {c === 'RET' && returnNotice()}
      {c === 'EXPORT' && d.status === '已批准' && (
        <ExportTradePanel state={state} user={user} document={d} transact={transact} navigate={go} />
      )}
      {c === 'RCV' && (
        <Alert
          className="inline-error"
          showIcon
          type="info"
          title="过磅来源与实收分开记录"
          description="车次、外部磅单号、地磅、毛重时间和毛重在提交时固定；批准后仅补录皮重时间、皮重及实际收货数量。本原型只记录外部回执引用，未连接地磅系统。"
        />
      )}
      {c === 'QC' && (
        <Alert
          className="inline-error"
          showIcon
          type="info"
          title="取样方案、样品交接与检验结果分开办理"
          description="先独立确认受控取样方案，再登记样品实物交接；LIMS 结果按确认项目录入并独立送审，方案确认不代表检验合格。"
        />
      )}
      {c === 'SUP' && d.renewalTask && (
        <SupplierRenewalPanel
          state={state}
          document={d}
          user={user}
          modules={modules}
          transact={transact}
          navigate={go}
        />
      )}
      {['QC', 'REL'].includes(c) && (
        <QualityChainPanel
          state={state}
          document={d}
          user={user}
          onAction={perform}
          onOpenConfiguration={source => go('CFG', 'L?source=' + encodeURIComponent(source))}
        />
      )}
      {c === 'SHIP' && (
        <Alert
          className="inline-error"
          showIcon
          type="info"
          title="装车计量与客户签收分开记录"
          description="本页记录磅单、毛皮重、逐行实重和出厂复核依据；独立复核通过后才可销售出库。客户实际签收在交付工作台另行登记，不能用出厂依据代替。"
        />
      )}
      {['RCV', 'SHIP'].includes(c) && !orderTransferAllocation(state, state.docs[d.source] || {}, d) && (
        <Alert
          className="inline-error"
          showIcon
          type="warning"
          title="此单缺少来源订单的转单数量"
          description="请从已批准的来源订单生成收发任务；已有无来源草稿可在异常处理中取消。"
          action={
            <Button onClick={() => go(c === 'RCV' ? 'PO' : 'SO')}>查看{c === 'RCV' ? '采购' : '销售'}订单</Button>
          }
        />
      )}{' '}
      <PreUnloadPanel key={d.id} state={state} document={d} user={user} onDecide={perform} onOpen={go} />
      {materialReturnSource()}
      {sourcingOrigin()}
      {productionDeviationSourcePanel()}
      {issueReceiptPanel()}
      {weighingReviewPanel()}
      {shipmentWeighingReviewPanel()}
      {shipmentGatePanel()}
      {revenueApprovalBasisPanel()}
      {processReviewPanel()}
      {dispositionClosurePanel()}
      <InventoryControlPanel
        page={editable(d) ? 'C' : 'E'}
        state={state}
        user={user}
        document={d}
        transact={transact}
        modules={modules}
        navigate={go}
      />
      {c === 'SET' && <SettlementQualityPanel state={state} document={d} onOpen={go} />}
      {c === 'MRB' && d.materialReturn && editable(d) && (
        <Alert
          className="inline-error"
          type="info"
          showIcon
          title="可分次处置"
          description="本次处置量可小于当前隔离批余额；未处置余量保持不合格隔离，需另建处置单并独立审核。"
        />
      )}
      {c === 'PLAN' && equipmentPreparation()}
      {c === 'REC' && d.sourceTransfer && (
        <section className="surface">
          <Title level={5}>配方建版依据</Title>
          <Text>
            技术转移 {d.sourceTransfer} · 方案 {d.sourcePlan} · 试验 {d.sourceTrial}
          </Text>
          <Button type="link" onClick={() => go('RD', 'Q?project=' + encodeURIComponent(d.source) + '&tab=transfer')}>
            查看已批准转移
          </Button>
        </section>
      )}
      {c === 'JOINT' && editable(d) && (
        <Button
          className="inline-error"
          onClick={() => {
            try {
              const plan = jointPlan(state, {
                ...d,
                date: form.getFieldValue('业务日期') || d.date,
                fields: {...d.fields, ...form.getFieldsValue(true)},
                lines
              });
              const next = lines.map(l => ({
                ...l,
                allocated: plan.lines.find(x => x.batch === l.batch).amount / 100
              }));
              setLines(next);
              cache(next);
              setDirty(true);
              setLastError('');
              message.success('试算完成，尚未调整库存或记账');
            } catch (e) {
              setLastError(e.message);
            }
          }}
        >
          试算联产分配
        </Button>
      )}
      {conflict && (
        <Alert
          className="inline-error"
          showIcon
          type="warning"
          title="单据已在其他窗口更新，本页输入已保留"
          description="请核对后读取最新版本，避免覆盖其他人的修改。"
          action={<Button onClick={discardLocal}>读取最新版本</Button>}
        />
      )}
      {c === 'QC' && editable(d) && d.inspectionPlanContractVersion !== 1 && (
        <Button
          className="inline-error"
          onClick={() => {
            try {
              const definition = inspectionDefinition(state, {
                ...d,
                date: form.getFieldValue('业务日期') || d.date,
                fields: {...d.fields, ...form.getFieldsValue(true)}
              });
              const next = definition.tests.map((t, i) => ({
                ...t,
                id: 'L' + (i + 1),
                result: lines.find(l => l.item === t.item)?.result ?? null
              }));
              setLines(next);
              setDirty(true);
              cache(next, attachments);
              setLastError('');
            } catch (e) {
              setLastError(e.message);
            }
          }}
        >
          按有效标准填入检验项目
        </Button>
      )}
      {c === 'SUP' && editable(d) && (
        <Alert
          className="inline-error"
          type="info"
          showIcon
          title="准入范围按具体物料记录"
          description="在每条资质的适用范围中填写物料名称，如“葡萄糖”。采购订单会按物料、供方和证照有效期逐项校验；泛称“原料供应”不会自动覆盖所有物料。委外加工资格的适用范围填写「委外：工序」，如「委外：干燥」；资格类型待企业确认。"
        />
      )}
      <Form form={form} layout="vertical" onValuesChange={formChanged} disabled={ro}>
        <section className="surface form-section">
          <Title level={5}>{c === 'MRB' && d.materialReturn ? '处置决定' : '基本资料'}</Title>
          <Row gutter={[tokens.layout.gap, 0]}>
            {formField('业务日期', ro, true)}
            {visibleFields.map(k => formField(k, ro, true))}
            {extensionFields.map(f => (
              <Col xs={24} sm={12} xl={8} key={f.name}>
                <Form.Item
                  name={'扩展：' + f.name}
                  label={f.name}
                  rules={f.required ? [{required: true, message: '请填写' + f.name}] : []}
                >
                  {f.type === '日期' ? (
                    <BusinessDate disabled={ro || !editable(d)} />
                  ) : f.type === '数字' ? (
                    <InputNumber className="full-control" disabled={ro || !editable(d)} />
                  ) : (
                    <Input disabled={ro || !editable(d)} />
                  )}
                </Form.Item>
              </Col>
            ))}
          </Row>
        </section>
        {containmentPanel(true)}
        {c === 'COUNT' && inventoryControl('edit')}
        {!['MRB', 'STK'].includes(c) && c !== 'RECOV' && (
          <section className="surface">
            <div className="section-title">
              <Title level={5}>
                {m.kind === 'voucher'
                  ? '会计分录'
                  : m.kind === 'inspection'
                    ? '检验项目'
                    : m.kind === 'count'
                      ? '盘点明细'
                      : '业务明细'}
              </Title>
            </div>
            {lineTable(ro)}
          </section>
        )}
        {!d.blindProjection && (m.executionFields.length > 0 || !narratives.length) && (
          <section className="surface form-section supplementary">
            <Title level={5}>{!m.executionFields.length ? '附件' : view === 'E' ? '执行记录' : '补充资料'}</Title>
            <Row gutter={[tokens.layout.gap, 0]}>{m.executionFields.map(k => formField(k, ro))}</Row>
            {!narratives.length && (
              <div className="note-files">
                <Text type="secondary">相关附件</Text>
                {attachmentView(ro)}
              </div>
            )}
          </section>
        )}
      </Form>
      {previewsAfterForm && previews}
      {financePanel()}
      {finishSourceAllocationPanel(ro, lines)}
      {c !== 'COUNT' && inventoryControl('edit')}
      {d.status === '已退回' && <Alert type="warning" showIcon title="审核退回" description={d.reviewNote} />}
      <div className="action-bar">
        <span className="save-state">{dirty ? '有未保存的修改' : '修改已保存'}</span>
        <Space wrap>
          <Button onClick={() => go(c, 'D', d.id)}>返回详情</Button>
          {editableNow && !d.blindProjection && (
            <Button onClick={saveDoc} loading={busy}>
              {editable(d)
                ? '保存草稿'
                : m.executionFields.length || executionKeys(m).length
                  ? '保存执行记录'
                  : '保存附件'}
            </Button>
          )}
          {canSubmitDocument(d, user) && (
            <Button
              type="primary"
              data-flow-button="submit"
              title={progress?.button?.role}
              onClick={() => perform('submit')}
              loading={busy}
            >
              {submitLabel(progress)}
            </Button>
          )}
          {c === 'EXEC' &&
            d.status === '已批准' &&
            user.role === '执行员' &&
            !approverBlock(docApprovers(d), user) &&
            !['待复核', '已通过'].includes(d.weighingReview?.status) && (
              <Button disabled={dirty} onClick={() => ask('submitWeighing', '提交称量复核')}>
                提交称量复核
              </Button>
            )}
          {c === 'SHIP' &&
            d.status === '已批准' &&
            user.role === '执行员' &&
            !approverBlock(docApprovers(d), user) &&
            !['待复核', '已通过'].includes(d.shipmentWeighingReview?.status) && (
              <Button disabled={dirty} onClick={() => ask('submitShipmentWeighing', '提交装车计量复核')}>
                提交装车计量复核
              </Button>
            )}
          {c === 'EXEC' &&
            d.status === '已批准' &&
            user.role === '执行员' &&
            !approverBlock(docApprovers(d), user) &&
            d.weighingReview?.status === '已通过' &&
            !['待复核', '已通过', '偏差已登记'].includes(d.processReview?.status) && (
              <Button disabled={dirty} onClick={() => ask('submitProcess', '提交过程记录确认')}>
                提交过程确认
              </Button>
            )}
          {canExecuteDocument(d, user) && (c !== 'PO' || d.orderDispatch?.status === '供方已确认') && (
            <>
              {executeBlock() && (
                <Text type="secondary" data-execute-block>
                  {executeBlock()}
                </Text>
              )}
              <Button
                type="primary"
                title={executeBlock() || undefined}
                disabled={!!executeBlock()}
                onClick={() => (['PR', 'PO', 'SO', 'SRC'].includes(c) ? ask('execute', m.action) : perform('execute'))}
                loading={busy}
              >
                {m.action}
              </Button>
            </>
          )}
          {/* WP-FIX CLOSE-desktop-11 (UI-14): an executor who cannot act still sees the action disabled with its reason */}
          {!canExecuteDocument(d, user) &&
            d.status === '已批准' &&
            (c !== 'PO' || d.orderDispatch?.status === '供方已确认') && (
              <>
                <Text type="secondary" data-execute-block>
                  {executeBlock() || '当前账号不能办理本环节'}
                </Text>
                <Button type="primary" disabled title={executeBlock() || '当前账号不能办理本环节'}>
                  {m.action}
                </Button>
              </>
            )}
        </Space>
      </div>
    </>
  );
}
