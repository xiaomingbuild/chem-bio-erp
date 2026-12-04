import {saveComplianceDraft} from './compliance-configuration.mjs';
import {requireProductionCostIdentity, requireProductionCountSource} from './production-count.mjs';
import {guardCountSave} from './count-blind.mjs';
import {saveProductionRoutePreview} from './production-route.mjs';
import {saveResourcePreview} from './resource-references.mjs';
import {assertContainmentEdit} from './quality-containment.mjs';
import {saveMaterialReferencePreview} from './material-coding.mjs';
import {saveCleaningPreview} from './cleaning-standard.mjs';
// Shared existing helpers extracted without rule or state-schema changes.
import {applyInventoryDraft} from './inventory-controls.mjs';
import {captureDocumentTemplate} from './configuration.mjs';
import {checkClosePeriod} from './context.mjs';
import {clearOperationFailure} from './core.mjs';
import {clone} from './context.mjs';
import {effectiveUser} from './context.mjs';
import {ensure} from './context.mjs';
import {log} from './context.mjs';
import {materialReturnCount} from './production.mjs';
import {packageLinesWithIdentity} from './packages.mjs';
import {purchaseDispositionSource} from './quality.mjs';
import {q} from './context.mjs';
import {requireAccess} from './authorization.mjs';
import {requireComplianceSnapshot} from './purchase-compliance.mjs';
import {requireInspectionResultSnapshot} from './quality.mjs';
import {requireReceiptMeasurementSnapshot} from './receipt-measurement.mjs';
import {requireReleaseSnapshot} from './quality.mjs';
import {requireRevenueApprovalBasis} from './sales.mjs';
import {researchAgreementChoices} from './research.mjs';
import {salesReturnPrices} from './sales.mjs';
import {syncSourcingSource} from './sourcing.mjs';
import {validDate} from './core.mjs';
import {validateInvoiceLineIds} from './purchasing.mjs';
import {validatePurchaseDisposition} from './quality.mjs';
import {validateSourcedContract} from './sourcing.mjs';
import {validateSourcedOrder} from './sourcing.mjs';
import {hasCommercialConfigurationContract} from './commercial-configuration.mjs';
import {assertInspectionChainEdit} from './quality-chain.mjs';
import {nextBatchNumber} from './batch-numbering.mjs';

export function editable(d) {
  return ['草稿', '已退回'].includes(d.status);
}

export function weighingBasis(d) {
  return {
    fields: Object.fromEntries(
      ['工单', '生产路线', '设备', '产品', '实投数量', '称量数量', '秤号', '称量时间', '批记录证据'].map(key => [
        key,
        d.fields?.[key] ?? ''
      ])
    ),
    lines: (d.lines || []).map(line =>
      Object.fromEntries(['id', 'item', 'batch', 'qty'].map(key => [key, line[key] ?? '']))
    )
  };
}

export function shipmentWeighingBasis(d) {
  return {
    ...(d.resourceReferenceContractVersion === 1 ? {resourceReferences: clone(d.resourceReferences)} : {}),
    fields: Object.fromEntries(
      ['销售订单', '客户', '车次', '磅单号', '地磅编号', '毛重时间', '毛重', '皮重时间', '皮重', '出厂复核依据'].map(
        key => [key, d.fields?.[key] ?? '']
      )
    ),
    lines: (d.lines || []).map(line =>
      Object.fromEntries(
        ['id', 'sourceLine', 'item', 'batch', 'qty', 'unit', 'unitFactor', 'weight'].map(key => [key, line[key] ?? ''])
      )
    )
  };
}

export function processBasis(d) {
  return {
    weighingReview: d.weighingReview?.reviewRequestId || '',
    fields: Object.fromEntries(
      [
        '工单',
        '生产路线',
        '设备',
        '产品',
        '实投数量',
        '工序产出量',
        '实际用罐开始时间',
        '实际用罐结束时间',
        '批记录证据'
      ].map(key => [key, d.fields?.[key] ?? ''])
    ),
    lines: (d.lines || []).map(line =>
      Object.fromEntries(
        ['id', 'phase', 'item', 'batch', 'qty', 'output', 'operator'].map(key => [key, line[key] ?? ''])
      )
    )
  };
}

export function save(state, modules, id, patch, user, version) {
  user = effectiveUser(state, user);
  const s = clone(state),
    d = s.docs[id],
    m = modules.find(m2 => m2.code === d?.code);
  ensure(d, '单据不存在');
  assertInspectionChainEdit(s, d, patch);
  guardCountSave(s, d, patch);
  if (d.code === 'WIP' && d.productionCostContractVersion) {
    requireProductionCostIdentity(s, d);
    for (const key of ['productionCountSource', 'costRevision', 'previousCostDocument', 'previousRun'])
      ensure(!Object.hasOwn(patch, key), '成本来源和修订身份不能通过普通保存改写');
    if (d.productionCountSource) {
      requireProductionCountSource(s, d);
      for (const key of ['工单', '期间', '在制数量', '材料完工程度', '加工完工程度', '本期投入', '完工数量'])
        if (Object.hasOwn(patch.fields || {}, key))
          ensure(
            String(patch.fields[key] ?? '') === String(d.fields[key] ?? ''),
            d.approval === '已批准' ? `${key}已偏离审批版本，须退回重审` : '已接收实盘的数量、完成度及来源为只读'
          );
      ensure(
        !patch.lines || JSON.stringify(patch.lines) === JSON.stringify(d.lines),
        '实盘组分与成本结果不能普通保存改写'
      );
    }
  }
  // F-TRACE-N06/N08: recovery quantities, unrecovered reasons and CAPA evidence are recorded by the
  // recovery and closure commands, never typed into the execution record.
  if (d.code === 'TRACE' && !editable(d))
    ensure(
      (!patch.lines || JSON.stringify(patch.lines) === JSON.stringify(d.lines)) &&
        !['追回数量', '未追回原因', 'CAPA证据'].some(
          key => patch.fields?.[key] !== undefined && String(patch.fields[key] ?? '') !== String(d.fields[key] ?? '')
        ),
      '召回追回与结案须通过「登记追回」「结案复核」办理，不能手工改写执行记录'
    );
  if (d.code === 'MRB') {
    assertContainmentEdit(s, d, patch);
    const referenced = [
      patch.fields?.批次,
      d.fields.批次,
      ...(patch.lines || d.lines || []).map(line => line.batch)
    ].filter(Boolean);
    for (const batchId of referenced) {
      const returned = (s.materialReturns || []).find(row => row.batch === batchId);
      ensure(!returned || d.materialReturn === returned.id, '线边退料隔离批须从退料复核发起处置');
    }
    if (d.productionDeviation) {
      const expected = s.docs[d.sourceOutput]?.lines?.[0]?.batch;
      ensure(!patch.fields?.批次 || patch.fields.批次 === expected, '生产偏差处置批次由来源产出锁定，不能改写');
      ensure(
        patch.fields?.处置数量 == null || q(patch.fields.处置数量) === q(d.fields.处置数量),
        '生产偏差当前按整批隔离处置，处置数量不能直接改写'
      );
      ensure(
        !(patch.lines || []).some(line => line.batch && line.batch !== expected),
        '生产偏差处置明细只能引用来源产出批次'
      );
    }
  }
  user = requireAccess(s, user, 'save', d, d.code);
  user = requireAccess(
    s,
    user,
    'save',
    {...d, fields: {...d.fields, ...patch.fields}, lines: patch.lines || d.lines},
    d.code
  );
  ensure(version === void 0 || d.version === version, '单据已被其他窗口修改，请刷新后重试');
  ensure(editable(d) || d.status === '已批准', '当前状态不允许编辑');
  ensure(
    editable(d)
      ? d.maker === user.id || (user.role === '系统管理员' && ['AUTH', 'MIG', 'EVENT'].includes(d.code))
      : ['执行员', '记账员'].includes(user.role),
    '当前用户没有编辑权限'
  );
  if (['RCV', 'SHIP'].includes(d.code)) {
    const sourceField = d.code === 'RCV' ? '采购订单' : '销售订单';
    const recordedSources = Object.values(s.docs).filter(
      parent =>
        ['PO', 'SO'].includes(parent.code) &&
        Object.values(parent.transferRequests || {}).some(request => request.child === d.id)
    );
    const bound = d.transferAllocation?.source || recordedSources[0]?.id;
    if (bound)
      ensure(
        recordedSources.length <= 1 &&
          d.source === bound &&
          (!patch.fields || patch.fields[sourceField] == null || patch.fields[sourceField] === bound),
        '转单生成的收发任务不可改写来源订单；请取消后从正确订单重新生成'
      );
  }
  // WP-FIX UI-06 (F-PAY N05/N06): the bank result is written by the cashier from the bank receipt after approval, never
  // by the maker of the draft (an older preset value may be sent back unchanged and is then cleared below).
  if (d.code === 'PAY' && editable(d))
    ensure(
      patch.fields?.['银行结果'] == null ||
        !String(patch.fields['银行结果']).trim() ||
        String(patch.fields['银行结果']) === String(d.fields['银行结果'] ?? ''),
      '付款单草稿不能填写银行结果；银行结果只由出纳执行原银行指令时按银行回执登记，或查询原指令结果写入'
    );
  // WP-FIX AUD-1-purchase-warehouse-3 (UI-06 R1, §6.3 PY03, §14.4 U07): after approval only the cashier (执行员) records the bank result; the bookkeeper may save other execution fields.
  if (d.code === 'PAY' && !editable(d))
    ensure(
      user.role === '执行员' ||
        patch.fields?.['银行结果'] == null ||
        String(patch.fields['银行结果'] ?? '') === String(d.fields['银行结果'] ?? ''),
      '付款单银行结果只由出纳执行原银行指令时按银行回执登记，或查询原指令结果写入；记账员不能填写或改写银行结果'
    );
  // F-EXPORT-N05: customs and bill numbers are written by the logistics receipts, never typed.
  if (d.code === 'EXPORT')
    ensure(
      ['报关单', '提单'].every(
        k => patch.fields?.[k] == null || String(patch.fields[k] ?? '') === String(d.fields[k] ?? '')
      ),
      '报关单号与提单号由「报关与物流回执」登记生成，不能手工填写'
    );
  if (d.code === 'MRB' && !editable(d)) {
    const fields = {...d.fields, ...patch.fields},
      on = fields['业务日期'] ?? d.date;
    delete fields['业务日期'];
    validatePurchaseDisposition(s, {...d, date: on, fields}, {approved: true});
  }
  if (d.code === 'MRB' && d.materialReturn && d.status === '已批准')
    ensure(
      patch.fields?.风险依据 == null || patch.fields.风险依据 === d.snapshot?.fields?.风险依据,
      '已审核的处置风险依据不可在执行时改写'
    );
  if (d.code === 'COUNT' && !editable(d)) {
    ensure(
      patch.fields?.差异原因 == null || patch.fields.差异原因 === d.snapshot?.fields?.差异原因,
      '盘点差异原因已送审，变更须退回重审'
    );
    ensure(
      !patch.lines ||
        JSON.stringify(patch.lines.map(line => [line.id, line.batch, line.actual, line.reason])) ===
          JSON.stringify((d.snapshot?.lines || []).map(line => [line.id, line.batch, line.actual, line.reason])),
      '实盘数量与差异说明已送审，变更须退回重审'
    );
  }
  // F-CONT-N05: readings submitted at N02 and reviewed at N04 are executed as approved, never rewritten at execution.
  if (d.code === 'CONT' && !editable(d) && patch.lines) {
    const reading = rows =>
      JSON.stringify(
        (rows || []).map(l => [l.id, l.name, Number(l.start), Number(l.end), Number(l.inflow), Number(l.outflow)])
      );
    ensure(
      reading(patch.lines) === reading(d.snapshot?.lines),
      '边界读数已送审复核，执行时不能改写；更正须退回后重新提交'
    );
  }
  if (d.code === 'SET' && !editable(d)) {
    const fields = {...d.fields, ...patch.fields},
      on = fields['业务日期'] ?? d.date;
    delete fields['业务日期'];
    requireSettlementSnapshot({...d, date: on, fields, lines: patch.lines || d.lines});
  }
  if (d.code === 'AR' && !editable(d)) {
    const fields = {...d.fields, ...patch.fields},
      date = fields['业务日期'] ?? d.date;
    delete fields['业务日期'];
    requireRevenueApprovalBasis(s, {...d, date, fields, lines: patch.lines || d.lines});
  }
  if (approvedAmountFields[d.code] && !editable(d)) requireApprovedAmounts(d, {...d.fields, ...patch.fields});
  if (d.code === 'CMP' && !editable(d)) {
    const fields = {...d.fields, ...patch.fields},
      on = fields['业务日期'] ?? d.date;
    delete fields['业务日期'];
    requireComplianceSnapshot({...d, date: on, fields, lines: patch.lines || d.lines});
  }
  if (d.code === 'RCV' && !editable(d))
    requireReceiptMeasurementSnapshot({...d, fields: {...d.fields, ...patch.fields}, lines: patch.lines || d.lines});
  if (d.code === 'QC' && !editable(d))
    requireInspectionResultSnapshot({...d, fields: {...d.fields, ...patch.fields}, lines: patch.lines || d.lines});
  if (d.code === 'REL' && !editable(d))
    requireReleaseSnapshot({...d, fields: {...d.fields, ...patch.fields}, lines: patch.lines || d.lines});
  if (['PLAN', 'ISS', 'EXEC', 'FIN'].includes(d.code) && !editable(d)) {
    const fields = {...d.fields, ...patch.fields},
      date = fields['业务日期'] ?? d.date;
    delete fields['业务日期'];
    requireProductionApprovalSnapshot({...d, date, fields, lines: patch.lines || d.lines}, m);
  }
  if (d.code === 'SRC' && !editable(d) && patch.fields?.['定标理由'] !== undefined)
    ensure(patch.fields['定标理由'] === d.snapshot?.fields?.['定标理由'], '定标理由已送审，修改须退回重审');
  const previousSourcingSource = d.code === 'SRC' ? d.fields['请购来源'] : null;
  const previousWeighingBasis = d.code === 'EXEC' && !editable(d) ? JSON.stringify(weighingBasis(d)) : null;
  const previousShipmentWeighingBasis =
    d.code === 'SHIP' && !editable(d) ? JSON.stringify(shipmentWeighingBasis(d)) : null;
  const previousProcessBasis = d.code === 'EXEC' && !editable(d) ? JSON.stringify(processBasis(d)) : null;
  if (d.code === 'EQ' && d.cleaningContractVersion === 1) {
    if (Object.hasOwn(patch, 'cleaningRequirement'))
      ensure(
        JSON.stringify(patch.cleaningRequirement) === JSON.stringify(d.cleaningRequirement),
        '审批冻结的清洗标准不能通过普通保存改写'
      );
    if (Object.hasOwn(patch, 'cleaningPreviousEvidence')) {
      ensure(editable(d), '前产品核对依据已随审批冻结，须退回后修改');
      d.cleaningPreviousEvidence = clone(patch.cleaningPreviousEvidence);
    }
    if (Object.hasOwn(patch, 'cleaningPreview')) {
      ensure(editable(d), '清洗标准预览已随审批冻结，须退回后刷新');
      saveCleaningPreview(s, d, patch.cleaningPreview);
    }
    if (Object.hasOwn(patch, 'cleaningActual')) {
      ensure(d.status === '已批准', '仅已批准设备作业可录入清洗实际');
      d.cleaningActual = clone(patch.cleaningActual);
    }
  }
  if (editable(d)) {
    if (hasCommercialConfigurationContract(d)) {
      if (Object.hasOwn(patch, 'pricePolicyPreview')) d.pricePolicyPreview = clone(patch.pricePolicyPreview);
      if (Object.hasOwn(patch, 'commercialExceptionReason'))
        d.commercialExceptionReason = String(patch.commercialExceptionReason || '');
      if (Object.hasOwn(patch, 'outsourcingTerms')) d.outsourcingTerms = clone(patch.outsourcingTerms);
    }
    if (d.code === 'EQ' && d.cleaningContractVersion === 1) {
      const fields = {...d.fields, ...patch.fields},
        planId = fields['工单'];
      if (planId) {
        const plan = s.docs[planId],
          equipment = s.equipment.find(row => row.id === fields['设备']);
        ensure(
          plan?.code === 'PLAN' &&
            (plan.status === '已批准' || (plan.status === '已完成' && s.workOrders[plan.id])) &&
            plan.org === d.org,
          '严格清洗作业须绑定本组织已批准生产计划'
        );
        ensure(equipment && plan.fields['设备'] === equipment.id, '清洗设备须与来源生产计划一致');
        if (plan.cleaningContractVersion !== 1) {
          delete d.cleaningContractVersion;
        } else {
          d.source = plan.id;
          d.sourceSnapshot = {
            plan: plan.id,
            version: plan.version,
            equipment: equipment.id,
            plannedStart: plan.fields['开始时间'],
            useRevision: equipment.useRevision || 0
          };
        }
      }
    }
    if (d.code === 'AP' && patch.lines) validateInvoiceLineIds(patch.lines);
    if (d.code === 'RD' && patch.fields) {
      const nextFields = {...d.fields, ...patch.fields};
      ensure(nextFields['阶段'] === d.fields['阶段'], '研发阶段须通过阶段推进办理，不能直接改写');
      const plan = s.researchPlans?.find(r => r.id === nextFields['试验版本']);
      ensure(plan?.project === d.id && plan.org === d.org, '试验方案版本须属于当前项目');
      const agreement = nextFields['权属协议'];
      if (agreement)
        ensure(
          researchAgreementChoices(s, {...d, date: patch.fields['业务日期'] || d.date, fields: nextFields}).some(
            r => r.id === agreement
          ),
          '权属协议与项目、产品或日期不匹配，请重新选择'
        );
    }
    if (d.code === 'REC' && d.sourceTransfer && patch.fields) {
      ensure(!patch.fields['产品'] || patch.fields['产品'] === d.fields['产品'], '配方产品由技术转移来源确定');
      ensure(!patch.fields['配方版本'] || patch.fields['配方版本'] === d.recipeVersion, '配方版本号不可直接修改');
    }
    if (d.code === 'EQ' && d.source && patch.fields) {
      ensure(!patch.fields['工单'] || patch.fields['工单'] === d.source, '来源工单不可改写');
      ensure(!patch.fields['设备'] || patch.fields['设备'] === d.sourceSnapshot?.equipment, '来源设备不可改写');
    }
    if (d.code === 'SEED' && d.source && patch.fields)
      ensure(!patch.fields['工单'] || patch.fields['工单'] === d.source, '来源工单不可改写'); // F-SEED-N01
    if (d.code === 'MRB' && d.materialReturn && patch.fields) {
      const returned = (s.materialReturns || []).find(row => row.id === d.materialReturn);
      ensure(returned?.status === '不合格待处置' && returned.review?.decision === '不合格', '来源退料质量结论无效');
      ensure(!patch.fields.批次 || patch.fields.批次 === returned.batch, '来源退料批次不可改写');
      const count = materialReturnCount(s, returned);
      ensure(count.matched && count.expected > 0, '退料批数量与已批准盘点差异未核对');
      ensure(
        patch.fields.处置数量 == null || (q(patch.fields.处置数量) > 0 && q(patch.fields.处置数量) <= count.expected),
        '线边退料处置数量须大于零且不超过当前隔离批余额'
      );
      const method = patch.fields.处置方式 ?? d.fields.处置方式;
      const batch = s.batches.find(row => row.id === returned.batch);
      ensure(
        !method || method === '报废' || (method === '退货' && !!batch?.originReceipt && !!batch?.originLine),
        '该退料仅可选择有可执行来源的报废或采购退货'
      );
    }
    if (d.code === 'MRB' && d.materialReturn && patch.lines) {
      const returned = (s.materialReturns || []).find(row => row.id === d.materialReturn);
      const count = materialReturnCount(s, returned);
      ensure(patch.lines.length === 1 && patch.lines[0].batch === returned?.batch, '来源退料处置明细只能引用原退料批');
    }
    if (d.code === 'MD' && d.masterContractVersion === 1) {
      ensure(
        !patch.fields?.['物料编码'] || patch.fields['物料编码'] === d.materialCode,
        '正式物料编号由系统分配，不可手填或改写'
      );
      if (d.materialRevisionOf)
        ensure(!patch.fields?.['产品'] || patch.fields['产品'] === d.fields['产品'], '修订不可替换原产品身份');
      if (Object.hasOwn(patch, 'codingPreview')) d.codingPreview = clone(patch.codingPreview);
    }
    if (patch.fields?.['业务日期']) {
      d.date = validDate(patch.fields['业务日期']);
    }
    d.fields = {...d.fields, ...patch.fields};
    if (d.code === 'PAY' && Object.hasOwn(d.fields, '银行结果')) d.fields['银行结果'] = ''; // WP-FIX UI-06: a draft holds no bank result (an older preset is cleared)
    delete d.fields['业务日期'];
    checkClosePeriod(s, d);
    const receiptBatches = d.code === 'RCV' ? new Map(d.lines.map(l => [l.id, l.batch])) : null;
    if (patch.lines) d.lines = clone(patch.lines);
    // F-RCV-N01: the receipt batch is system-generated; a draft keeps it per line and a new line gets one.
    if (receiptBatches && patch.lines) {
      const reserved = [];
      d.lines = d.lines.map(l => {
        const batch = receiptBatches.get(l.id) || nextBatchNumber(s, 'RM', d.date, reserved);
        reserved.push(batch);
        return {...l, batch};
      });
    } // WP-FIX AUD-1-ui-e2e-5: date + sequence, no line id
    // F-RET-N05: the original sales price is read from the original shipment line.
    if (d.code === 'RET') d.lines = salesReturnPrices(s, d);
    // F-OUT-N05: an outsourced line carries the material of its issued batch; F-SEED-N07: a seed-lot line carries its strain;
    // WP-FIX CST-09 R1: a recovered-batch line carries the recovered material's own identity (the line item offers only
    // published materials, so the recipe component chosen there is read from batch.recovery.material at issue/report).
    if (['OUT', 'ISS', 'EXEC'].includes(d.code))
      d.lines = d.lines.map(l => {
        const b = s.batches.find(x => x.id === l.batch);
        return b && (d.code === 'OUT' || b.seed || b.recovery) ? {...l, item: b.item} : l;
      });
    if (d.code === 'RECOV') d.lines = []; // F-RECOV-N05: header-only document
    if (d.code === 'SEED')
      d.lines = d.lines.map(l => ({...l, unit: (s.seedBank || []).find(t => t.id === l.source)?.unit || 'kg'})); // F-SEED-N05: tubes count in 支, stage batches in kg
    if (d.code === 'AR' && d.lines.length === 1) {
      d.lines = [
        {
          ...d.lines[0],
          source: d.fields['交付证据'] || d.source,
          amount: Number(d.fields['收入金额']),
          right: d.fields['收款权']
        }
      ];
    }
    if (d.code === 'MRB')
      d.lines = [
        {
          ...d.lines[0],
          id: d.lines[0]?.id || 'L1',
          batch: d.fields['批次'],
          qty: q(d.fields['处置数量']),
          method: d.fields['处置方式'],
          ...(d.containmentContractVersion === 1 ? {reason: d.fields['原因']} : {})
        }
      ];
    if (d.code === 'MRB' && d.materialReturn) {
      const returned = s.materialReturns.find(row => row.id === d.materialReturn);
      const count = materialReturnCount(s, returned);
      d.lines = [
        {
          id: d.lines[0]?.id || 'L1',
          batch: returned.batch,
          qty: q(d.fields.处置数量),
          method: d.fields.处置方式 || '',
          reason: returned.review.reason
        }
      ];
      d.sourceSnapshot = {
        ...d.sourceSnapshot,
        qty: returned.qty,
        countDelta: count.countDelta,
        countAdjustments: clone(returned.countAdjustments || []),
        priorDisposedQty: count.disposedQty,
        availableQty: count.expected,
        dispositionQty: q(d.fields.处置数量)
      };
    }
    if (d.code === 'MRB' && purchaseDispositionSource(s, d))
      d.lines = [
        {
          id: 'L1',
          batch: d.fields['批次'],
          qty: Number(d.fields['处置数量']),
          method: d.fields['处置方式'],
          reason: d.fields['原因']
        }
      ];
    if (d.code === 'PKG') d.lines = packageLinesWithIdentity(s, d); // F-PKG-N01: identity follows the registered container resource
    captureDocumentTemplate(s, d);
  } else {
    for (const k of Object.keys(patch.fields || {})) if (m.executionFields.includes(k)) d.fields[k] = patch.fields[k];
    if (patch.lines) {
      const editKeys = executionKeys(m);
      d.lines = d.lines.map((l, i) => ({
        ...l,
        ...Object.fromEntries(Object.entries(patch.lines[i] || {}).filter(([k]) => editKeys.includes(k)))
      }));
    }
  }
  if (d.code === 'COUNT' && patch.count) {
    ensure(
      typeof patch.count.includeZeroProduction === 'boolean' || patch.count.includeZeroProduction === undefined,
      '零在制范围选项无效'
    );
    if (editable(d) && d.countBlind?.stage === '范围准备') {
      if (patch.count.includeZeroProduction) d.countIncludeZeroProduction = true;
      else delete d.countIncludeZeroProduction;
    }
  }
  applyInventoryDraft(s, d, patch, editable(d)); // F-STK-N02 / F-COUNT-N02 / F-TANK-N01 / F-3PL-N01: system-derived draft fields and tank readings
  if (
    d.code === 'EXEC' &&
    !editable(d) &&
    previousWeighingBasis !== JSON.stringify(weighingBasis(d)) &&
    d.weighingReview
  ) {
    d.weighingReviewHistory ||= [];
    d.weighingReviewHistory.push({
      ...clone(d.weighingReview),
      status: '已失效',
      invalidatedBy: user.id,
      invalidatedOn: s.accessDate || d.date
    });
    delete d.weighingReview;
  }
  if (
    d.code === 'SHIP' &&
    !editable(d) &&
    previousShipmentWeighingBasis !== JSON.stringify(shipmentWeighingBasis(d)) &&
    d.shipmentWeighingReview
  ) {
    d.shipmentWeighingReviewHistory ||= [];
    d.shipmentWeighingReviewHistory.push({
      ...clone(d.shipmentWeighingReview),
      status: '已失效',
      invalidatedBy: user.id,
      invalidatedOn: s.accessDate || d.date
    });
    delete d.shipmentWeighingReview;
  }
  if (
    d.code === 'EXEC' &&
    !editable(d) &&
    previousProcessBasis !== JSON.stringify(processBasis(d)) &&
    d.processReview
  ) {
    d.processReviewHistory ||= [];
    d.processReviewHistory.push({
      ...clone(d.processReview),
      status: '已失效',
      invalidatedBy: user.id,
      invalidatedOn: s.accessDate || d.date
    });
    delete d.processReview;
  }
  if (editable(d)) {
    const key = {PO: '请购来源', RCV: '采购订单', SHIP: '销售订单'}[d.code];
    if (key && s.docs[d.fields[key]]) {
      d.source = d.fields[key];
      d.sourceLines = d.lines.map(l => ({source: d.source, line: l.sourceLine || l.id, qty: Number(l.qty || 0)}));
    }
  }
  if (d.code === 'SRC' && editable(d)) {
    if (previousSourcingSource && previousSourcingSource !== d.fields['请购来源'])
      d.lines = d.lines.map(line =>
        line.sourceDocument === d.fields['请购来源'] ? line : {...line, sourceLine: '', sourceDocument: ''}
      );
    syncSourcingSource(s, d);
  }
  validateSourcedOrder(d, {submitting: false, state: s});
  validateSourcedContract(d, {submitting: false});
  if (editable(d)) saveProductionRoutePreview(s, d, patch.routePreview);
  if (editable(d)) saveMaterialReferencePreview(s, d, patch.materialPreview);
  if (editable(d) || (d.code === 'SHIP' && d.status === '已批准')) saveResourcePreview(s, d, patch.resourcePreview);
  if (patch.attachments) d.attachments = clone(patch.attachments);
  if (editable(d) && d.code === 'BP' && Object.hasOwn(patch, 'partnerTradeScope'))
    d.partnerTradeScope = clone(patch.partnerTradeScope);
  if (editable(d) && ['SRC', 'CTR', 'PO', 'SO'].includes(d.code) && Object.hasOwn(patch, 'partnerTradePreview'))
    d.partnerTradePreview = clone(patch.partnerTradePreview);
  saveComplianceDraft(s, d, patch, {editable: editable(d)});
  if (d.code === 'RD' && editable(d)) {
    const plan = s.researchPlans.find(r => r.id === d.fields['试验版本']);
    if (plan && ['草稿', '已退回'].includes(plan.status))
      plan.snapshot = {fields: clone(d.fields), lines: clone(d.lines)};
  }
  d.version++;
  clearOperationFailure(d);
  log(s, d, user, '保存', editable(d) ? '草稿已保存' : '执行数据已保存');
  s.revision++;
  return s;
}

export function executionKeys(m) {
  // F-CONT-N05: readings approved at F-CONT-N04 are not re-entered at execution; F-ENV-N05: receipt quantity; F-SEED-N05: stage output.
  return (
    {
      inspection: [],
      experiments: ['input', 'output', 'result', 'deviation'],
      count: [],
      issue: [],
      execution: ['qty', 'output', 'operator'],
      shipping: ['qty', 'weight'],
      receipt: ['qty', 'location'],
      output: ['qty', 'batch', 'location'],
      transfer: [],
      reconcile: [],
      maintenance: ['result', 'pass', 'operator'],
      meter: [],
      recall: [],
      migration: [],
      cost: [],
      documents: ['received', 'number'],
      events: ['resolution'],
      outsourcing: ['received', 'remaining', 'loss'],
      environment: ['actual'],
      seed: ['output']
    }[m.kind] || []
  );
}

export function requireSettlementSnapshot(d) {
  const stable = value =>
    Array.isArray(value)
      ? value.map(stable)
      : value && typeof value === 'object'
        ? Object.fromEntries(
            Object.keys(value)
              .sort()
              .map(key => [key, stable(value[key])])
          )
        : value;
  const snapshot = d.snapshot;
  ensure(
    snapshot &&
      snapshot.date === d.date &&
      JSON.stringify(stable(snapshot.fields)) === JSON.stringify(stable(d.fields)) &&
      JSON.stringify(stable(snapshot.lines)) === JSON.stringify(stable(d.lines)),
    '结算量价、扣减或来源已偏离送审版本，须退回重审'
  );
}

export function requireProductionApprovalSnapshot(d, m) {
  const stable = value =>
    Array.isArray(value)
      ? value.map(stable)
      : value && typeof value === 'object'
        ? Object.fromEntries(
            Object.keys(value)
              .sort()
              .map(key => [key, stable(value[key])])
          )
        : value;
  const snapshot = d.snapshot,
    basis = d.productionApprovalBasis;
  const allowedFields = new Set(['ISS', 'EXEC'].includes(d.code) ? m.executionFields : []);
  const allowedLineKeys = new Set(
    d.code === 'EXEC' ? executionKeys(m) : d.code === 'ISS' ? ['issueValue', 'price'] : []
  );
  const projectFields = fields =>
    Object.fromEntries(Object.entries(fields || {}).filter(([key]) => !allowedFields.has(key)));
  const projectLines = lines =>
    (lines || []).map(line => Object.fromEntries(Object.entries(line).filter(([key]) => !allowedLineKeys.has(key))));
  ensure(
    snapshot &&
      basis &&
      basis.code === d.code &&
      basis.org === d.org &&
      basis.source === (d.source ?? null) &&
      snapshot.date === d.date &&
      JSON.stringify(stable(projectFields(snapshot.fields))) === JSON.stringify(stable(projectFields(d.fields))) &&
      JSON.stringify(stable(projectLines(snapshot.lines))) === JSON.stringify(stable(projectLines(d.lines))),
    `${d.code}业务依据已偏离送审批准版本，须退回重审`
  );
}

export const approvedAmountFields = {
  PAY: ['申请金额'],
  ALLOC: ['费用池'],
  WIP: ['在制数量', '材料完工程度', '加工完工程度'],
  LOSS: ['调整金额'],
  OUT: ['加工费', '批准损耗'],
  RECOV: ['允许比例', '溶液质量', '质量分数'],
  VAR: ['实际成本', '标准成本'],
  STK: ['冻结数量', '范围起点', '冻结记录', '冻结原因']
};

export const sameApprovedValue = (a, b) =>
  Number.isFinite(Number(a)) &&
  Number.isFinite(Number(b)) &&
  String(a ?? '').trim() !== '' &&
  String(b ?? '').trim() !== ''
    ? Number(a) === Number(b)
    : String(a ?? '').trim() === String(b ?? '').trim();

export function requireApprovedAmounts(d, fields = d.fields) {
  for (const key of approvedAmountFields[d.code] || [])
    ensure(d.snapshot && sameApprovedValue(fields[key], d.snapshot.fields?.[key]), `${key}已偏离审批版本，须退回重审`);
}
