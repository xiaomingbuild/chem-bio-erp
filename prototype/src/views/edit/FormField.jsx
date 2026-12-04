// WP-04 R2-3: moved verbatim from main.jsx UI(); UI() bindings come from ctx.
import React from 'react';
import {resolveResourceReference} from '../../domain/resource-references.mjs';
import {resourceFitBlock} from '../../domain/resource-adaptation.mjs';
import {Upload, Button, Col, Form} from 'antd';
import {hasComplianceContract} from '../../domain/compliance-configuration.mjs';
import {PlusOutlined, DeleteOutlined} from '@ant-design/icons';
import {Text, isNarrative, go} from '../../shell/page-helpers.jsx';
import {countQuotaNote} from '../../domain/inventory-controls.mjs';
import {bankResultEditable} from '../../domain/page-business-rules.mjs'; // WP-FIX F7c
import {requiredHeaderField, editable, approvedAmountFields} from '../../erp-store.mjs';
import {orderTransferAllocation} from '../../domain/order-balance.mjs';

export function renderAdaptationBlock(ctx, field, value) {
  const {d, form, lines, state, tankDraft} = ctx;

  if (d.resourceFitContractVersion !== 1) return '';
  const candidate = {
    ...d,
    date: form.getFieldValue('业务日期') || d.date,
    fields: {...d.fields, ...form.getFieldsValue(true), [field]: value},
    lines,
    ...(tankDraft ? {tankReadings: tankDraft.readings, concurrentFlows: tankDraft.flows} : {})
  };
  try {
    const equipment = field === '设备' ? state.equipment.find(e => e.id === value) : null;
    const ref = resolveResourceReference(state, {
      org: d.org,
      date: candidate.date,
      resource: equipment?.resourceIdentity || equipment?.resource || value,
      physicalName: equipment?.name || equipment?.id || value,
      ...(equipment ? {equipmentId: equipment.id} : {})
    });
    ref.slot = field === '设备' ? '设备' : field === '地磅编号' ? '地磅' : field;
    return resourceFitBlock(state, candidate, ref);
  } catch (error) {
    return error.message;
  }
}

export function renderAttachmentView(ctx, readOnly, scope) {
  const {attachments, cache, d, lines, message, setAttachments, state} = ctx;

  return (
    <div className="attachments">
      {!readOnly && (
        <Upload
          beforeUpload={file => {
            if (file.size > 2 * 1024 * 1024) {
              message.error('文件超过2MB，请选择较小附件');
              return false;
            }
            const reader = new FileReader();
            reader.onload = () => {
              const next = [
                ...attachments,
                {
                  id: Date.now() + file.name,
                  name: file.name,
                  size: file.size,
                  data: reader.result,
                  scope,
                  ...(hasComplianceContract(state, d) || d.partnerTradeContractVersion === 1
                    ? {version: 1, org: d.org, document: d.id}
                    : {})
                }
              ];
              setAttachments(next);
              cache(lines, next);
            };
            reader.readAsDataURL(file);
            return false;
          }}
          showUploadList={false}
        >
          <Button aria-label="添加附件" icon={<PlusOutlined />}>
            添加附件
          </Button>
        </Upload>
      )}
      {attachments.filter(a => scope === '全部附件' || (a.scope || '单据附件') === scope).length ? (
        attachments
          .filter(a => scope === '全部附件' || (a.scope || '单据附件') === scope)
          .map(a => (
            <div className="attachment" key={a.id}>
              <a href={a.data} download={a.name}>
                {a.name}
              </a>
              {scope === '全部附件' && <Text type="secondary">{a.scope || '单据附件'}</Text>}
              <Text type="secondary">{Math.ceil(a.size / 1024)} KB</Text>
              {!readOnly && (
                <Button
                  type="text"
                  size="small"
                  aria-label={'删除附件' + a.name}
                  onClick={() => {
                    const next = attachments.filter(x => x.id !== a.id);
                    setAttachments(next);
                    cache(lines, next);
                  }}
                  icon={<DeleteOutlined />}
                />
              )}
            </div>
          ))
      ) : (
        <Text type="secondary">暂无附件</Text>
      )}
    </div>
  );
}

// F-EXPORT-N05: customs and bill numbers are written by the receipts; F-PLAN-N01: a summarised plan keeps its demand source.
export function renderFormField(ctx, k, ro, base) {
  const {attachmentView, c, control, d, form, m, state, user, view} = ctx;

  // G-GAP-60: source and policy notes of production fields (F-SEED-N01, F-OUT-N01/N06, F-RECOV-N05, F-ENV-N03, F-CONT-N02).
  const productionExtra = {
    SEED: {工单: d.source ? '由已批准的发酵计划带入，不可改写' : '须选择已批准或已下达的发酵路线计划'},
    OUT: {
      受托方: '须在供应商准入中登记适用范围为「委外：工序」的有效资质；委外业务是否开展待企业确认',
      批准损耗: view === 'E' ? '审批批准的损耗额度；执行明细「实际损耗」合计不得超过该额度' : undefined
    },
    RECOV: {
      目标路线: '跨线利用待 Q04/Q07 确认，确认前只能选择来源路线',
      基准浓度: '仅登记，不参与计算；标准当量口径待 Q04/Q07 确认',
      溶液质量: '送审计量，批准后锁定',
      质量分数: '送审计量，批准后锁定'
    },
    ENV: {去向: '身份未确认的残余物只能委托处置', 接收方: '执行前重新核对接收方档案状态与资格有效期'},
    CONT: {主计量源: '仅登记，不参与报产计算；连续线及计量主源待企业确认'}
  }[c]?.[k];
  const extra =
    c === 'PRC' && k === '有效日期'
      ? '生效日：发布后自该日起有效，不得早于发布日期；同一产品、客户与币种的上一版本自前一日截止。'
      : c === 'PRC' && k === '扣减上限'
        ? '可选：各指标最大扣补合计不得超过此值；留空时仅受基础单价约束。'
        : c === 'BP' && ['运输资格编号', '运输资格有效日期'].includes(k)
          ? '角色标签为承运商时必填，随送审版本由合规负责人审查。'
          : c === 'SO' && k === '价目版本'
            ? '引用后随送审冻结，旧订单保留原版本；不自动带价。'
            : c === 'PR' && k === '购前凭证'
              ? '仅作说明；受控物料须在明细行选择已批准的购前合规记录。'
              : c === 'PR' && k === '管制类别'
                ? '申报参考，不作为门禁；实际规则逐行读取已发布物料监管分类。'
                : c === 'EXPORT' && ['报关单', '提单'].includes(k)
                  ? '由报关与物流回执登记生成，确认出口交付时写入，不能手工填写'
                  : c === 'COUNT' && k === '定额损耗'
                    ? countQuotaNote
                    : c === '3PL' && k === '来源凭证'
                      ? '入库、出库回执选择原调拨单；冻结回执选择该保管方的外仓入库回执（保管凭证）'
                      : c === 'TANK' && k === '修正方法及版本'
                        ? '按企业计量规程填写本次适用的罐容表与温度/密度修正方法及版本；企业口径确认前不预置'
                        : c === 'PLAN' && d.demandSnapshot && ['产品', '需求来源'].includes(k)
                          ? '来自需求汇总快照 ' + d.demandSnapshot.number + '，改动须重新汇总'
                          : productionExtra; // F-COUNT-N06 / F-3PL-N02 / F-TANK-N02
  // WP-FIX UI-06: the bank result is written only from the bank receipt (cashier at execution or the original-instruction query).
  const paymentExtra =
    c === 'PAY' && k === '银行结果'
      ? bankResultEditable(d, user)
        ? '按模拟银行回执登记本次执行结果；结果未知须由出纳查询原指令结果'
        : '只读：出纳执行原银行指令时按银行回执登记，或查询原指令结果写入'
      : undefined;
  const required = requiredHeaderField({...d, fields: {...d.fields, ...form.getFieldsValue(true)}}, m, k, view === 'E');
  return (
    <Col xs={24} sm={isNarrative(k) ? 24 : 12} xl={isNarrative(k) ? 24 : 8} key={k}>
      <div className={isNarrative(k) ? 'note-field' : ''}>
        <Form.Item
          required={required}
          label={
            c === 'RM' && k === '容积'
              ? '资源额定容量'
              : c === 'OUT' && k === '批准损耗' && view === 'E'
                ? '批准损耗额度（已批准）'
                : k
          }
          name={k}
          extra={
            paymentExtra ||
            (c === 'ISS' && k === '库位' ? '随明细领料批次的实际库位；一张领料单只从一个库位发料' : extra)
          }
        >
          {React.cloneElement(control(k), {
            disabled:
              ro ||
              (c === 'WIP' &&
                !!d.productionCountSource &&
                ['工单', '期间', '在制数量', '材料完工程度', '加工完工程度', '本期投入', '完工数量'].includes(k)) ||
              (c === 'RM' && k === '资源名称' && !!d.resourceRevisionOf) ||
              (c === 'MD' &&
                ((k === '产品' && !!d.materialRevisionOf) ||
                  (k === '编码规则' && (!!d.materialRevisionOf || !!d.materialNumbering)))) ||
              (base && !editable(d)) ||
              (!editable(d) && (approvedAmountFields[c] || []).includes(k)) ||
              (c === 'QC' && !!d.source && k === '批次') ||
              (['RCV', 'SHIP'].includes(c) &&
                k === (c === 'RCV' ? '采购订单' : '销售订单') &&
                !!orderTransferAllocation(state, state.docs[d.source] || {}, d)) ||
              (c === 'REC' && !!d.sourceTransfer && ['产品', '配方版本'].includes(k)) ||
              (c === 'EQ' && !!d.source && ['设备', '工单'].includes(k)) ||
              (c === 'SEED' && !!d.source && k === '工单') ||
              (c === 'MRB' && !!d.materialReturn && (k === '批次' || (k === '风险依据' && d.status === '已批准'))) ||
              (c === 'TRACE' && ['追回数量', '未追回原因', 'CAPA证据'].includes(k)) ||
              (c === 'EXPORT' && ['报关单', '提单'].includes(k)) ||
              (c === 'PLAN' && !!d.demandSnapshot && ['产品', '需求来源'].includes(k)) ||
              (c === 'PAY' && k === '银行结果' && !bankResultEditable(d, user)) ||
              (c === 'ISS' && k === '库位')
          })}
        </Form.Item>
        {c === 'RD' && ['权属协议', '试验版本'].includes(k) && (
          <Button
            type="link"
            disabled={false}
            onClick={() =>
              go(
                'RD',
                'Q?project=' + encodeURIComponent(d.id) + '&tab=' + (k === '权属协议' ? 'agreements' : 'versions')
              )
            }
          >
            查看与管理{k === '权属协议' ? '协议档案' : '项目方案版本'}
          </Button>
        )}
        {isNarrative(k) && (
          <div className="note-files">
            <Text type="secondary">相关附件</Text>
            {attachmentView(ro, k)}
          </div>
        )}
      </div>
    </Col>
  );
}
