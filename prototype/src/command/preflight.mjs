import {requireConcessionScope} from '../domain/quality.mjs';
import {captureUnloadIsolation, requireUnloadIsolation} from '../domain/unload-isolation.mjs';
import {requireDocumentCompliance, requireComplianceSourceAccess} from '../domain/compliance-configuration.mjs';
import {productionCountCommands, productionCountCommand} from '../domain/production-count.mjs';
import {countCommands, countCommand} from '../domain/count-blind.mjs';
import {exportOrder} from '../domain/export-trade.mjs';
import {externalReconciliationReplay} from '../domain/third-party-storage.mjs';
import {initializeResearch} from '../domain/research.mjs';
import {masterReviewTypes, requireMasterReview} from '../domain/master-reviews.mjs';
import {materialReturnCount} from '../domain/production.mjs';
import {requireAccess} from '../domain/authorization.mjs';
import {
  requireComplianceSnapshot,
  validateComplianceRuleSet,
  validatePurchaseCompliance
} from '../domain/purchase-compliance.mjs';
import {requireCustomerAdmission, validateActiveMasters} from '../domain/master-references.mjs';
import {
  requireConcessionConditions,
  requireInspectionResultSnapshot,
  requireReleaseSnapshot,
  validateInspection,
  validatePurchaseDisposition,
  validateRelease
} from '../domain/quality.mjs';
import {requirePriceTrial, requirePriceVersionBasis, validateOrderPriceReference} from '../domain/price-terms.mjs';
import {requireRecipeSubmissionImpact} from '../domain/recipe-change.mjs';
import {requireReceiptMeasurementSnapshot} from '../domain/receipt-measurement.mjs';
import {requireReceiptQualification} from '../domain/receipt-qualification.mjs';
import {snapshotExecutionUnits} from '../domain/weighing-control.mjs';
import {requireRevenueApprovalBasis, validateSalesReturnSource} from '../domain/sales.mjs';
import {
  requireSourcingReview,
  syncSourcingSource,
  validateSourcedOrder,
  validateSourcing
} from '../domain/sourcing.mjs';
import {
  settlementPricing,
  validateSettlementQualityRelease,
  validateSupplierQualification
} from '../domain/purchasing.mjs';
import {tankReviewReplay} from '../domain/tank.mjs';
import {validateDemandAllocations} from '../domain/demand.mjs';
import {validateMaterialHazard} from '../domain/hazard.mjs';
import {validateOutsourcingTask} from '../domain/outsourcing.mjs';
import {validateRecoveryRequest} from '../domain/material-recovery.mjs';
import {jointPlan} from '../domain/cost-adjustments.mjs';
import {requireUniqueAllocationSource} from '../domain/cost-allocation.mjs';
import {validateResidueDisposal} from '../domain/residues.mjs';
import {validateResourceMeasurement} from '../domain/resources.mjs';
import {validateSeedRequest} from '../domain/seed.mjs';
import {requireSubmissionRules} from '../domain/page-business-rules.mjs';
import {requireOutboundCostingMethod} from '../domain/finance-policy.mjs'; // WP-FIX F8c R1 CST-11 (Q11)
import {validateTraceVersion} from '../domain/recall.mjs';
import {varianceCommand, varianceCommands} from '../domain/variance.mjs';
import {qualityChainReplay, requireQualityChainSnapshot} from '../domain/quality-chain.mjs';
import {requireAllocationBasis} from '../domain/allocation-basis.mjs';
import {requireJointCountersign, requireProjectBudgetBasis} from '../domain/cost-accounting-acceptance.mjs';
import {
  captureCustomerRestriction,
  capturePartnerReference,
  preparePartnerIdentity
} from '../domain/partner-identity.mjs';
import {requireMrpGate} from '../domain/mrp.mjs';
import {budgetReferenceMatchesSnapshot, requireBudgetReference, requireAssetProjectBudget} from '../domain/budget.mjs';
// Shared command checks retain their original order; an explicit state return means replay or early dispatch.
export function preflightCommand(context, services) {
  let {user} = context;
  const {d, expectedVersion, m, modules, s, type, values} = context;
  const {
    allocationSource,
    batch,
    checkClosePeriod,
    ensure,
    isPrepayment,
    q,
    remaining,
    requireProductionApprovalSnapshot,
    requireSettlementSnapshot,
    validateFinishSourceAllocations,
    validateInspectionSequence,
    validatePaymentAccount,
    validatePrepaymentSource,
    validatePurchaseLocations,
    validatePurchaseRequestBalance
  } = services;
  ensure(d && m, '单据不存在');
  // Submission preflight validates supplier/customer qualifications before the lifecycle
  // dispatcher runs. Freeze the stable identity first so those checks never fall back to a
  // display name merely because this is the first submission of the document.
  if (type === 'submit') {
    if (d.code === 'BP') preparePartnerIdentity(s, d);
    else capturePartnerReference(s, d);
    if (String(d.fields?.['限定客户'] || '').trim()) captureCustomerRestriction(s, d);
  }
  if (productionCountCommands.has(type))
    return productionCountCommand(s, d, type, user, values, expectedVersion, modules, services);
  if (countCommands.has(type)) return countCommand(s, d, type, user, values, expectedVersion, services);
  if (d.code === 'MRB') {
    const returned = (s.materialReturns || []).find(row => row.batch === d.fields.批次);
    ensure(!returned || d.materialReturn === returned.id, '线边退料隔离批须从退料复核发起处置');
    if (['submit', 'approve', 'execute'].includes(type))
      ensure(
        d.lines.length === 1 &&
          d.lines[0].batch === d.fields.批次 &&
          q(d.lines[0].qty) === q(d.fields.处置数量) &&
          d.lines[0].method === d.fields.处置方式,
        '质量处置明细与单头决定不一致，请重新保存后送审'
      );
  }
  if (d.code === 'MRB' && d.materialReturn) {
    const returned = (s.materialReturns || []).find(row => row.id === d.materialReturn);
    const replay =
      type === 'execute' &&
      ['待关闭复核', '已完成'].includes(d.status) &&
      (returned?.dispositions || [returned?.disposition].filter(Boolean)).some(event => event.document === d.id);
    const closing = type === 'closeDisposition' && ['待关闭复核', '已完成'].includes(d.status);
    const latestCountDate = [
      returned?.review?.date,
      ...(returned?.countAdjustments || []).map(event => event.date),
      ...(returned?.dispositions || [returned?.disposition].filter(Boolean)).map(event => event.date)
    ]
      .filter(Boolean)
      .sort()
      .at(-1);
    ensure(
      replay ||
        closing ||
        (returned?.status === '不合格待处置' &&
          returned.review?.decision === '不合格' &&
          returned.batch === d.fields.批次 &&
          d.date >= returned.review.date &&
          d.date >= latestCountDate &&
          d.org === returned.org),
      '来源退料质量结论、盘点时序、批次或业务日期已变化，请核对后办理'
    );
    if (!replay && !closing) {
      const count = materialReturnCount(s, returned);
      ensure(count.matched && count.expected > 0, '隔离批当前数量与退料记录不一致；请核对已批准盘点差异及剩余量');
      ensure(
        q(d.fields.处置数量) > 0 && q(d.fields.处置数量) <= count.expected,
        '线边退料处置数量须大于零且不超过当前隔离批余额'
      );
      if (['submit', 'approve', 'execute'].includes(type))
        ensure(
          q(d.sourceSnapshot?.countDelta || 0) === count.countDelta &&
            q(d.sourceSnapshot?.priorDisposedQty || 0) === count.disposedQty &&
            q(d.sourceSnapshot?.availableQty ?? d.sourceSnapshot?.dispositionQty ?? d.fields.处置数量) ===
              count.expected &&
            q(d.sourceSnapshot?.dispositionQty ?? d.fields.处置数量) === q(d.fields.处置数量),
          '处置单来源余额或盘点差异快照已变化，请重新保存并送审'
        );
    }
    if (['submit', 'approve', 'execute'].includes(type)) {
      const sourceBatch = s.batches.find(row => row.id === returned.batch);
      ensure(
        d.fields.处置方式 === '报废' ||
          (d.fields.处置方式 === '退货' && !!sourceBatch?.originReceipt && !!sourceBatch?.originLine),
        '该退料仅可选择有可执行来源的报废或采购退货'
      );
    }
    if (['submit', 'approve', 'execute'].includes(type))
      ensure(String(d.fields.风险依据 || '').trim(), '请先填写处置风险依据供独立审核');
  }
  if (d.code === 'RD') initializeResearch(s);
  // F-VAR-N01/N05: scope building, significance marks and improvement registration are post tasks (domain/variance.mjs).
  if (varianceCommands.has(type)) return varianceCommand(s, d, type, user, values, expectedVersion);
  user = requireAccess(
    s,
    user,
    {
      ...Object.fromEntries(masterReviewTypes.map(kind => [kind, 'approve'])),
      submit: 'submit',
      approve: 'approve',
      reject: 'approve',
      reviewCalibration: 'approve',
      reviewSourcing: 'approve',
      reviewWeighing: 'approve',
      rejectWeighing: 'approve',
      reviewShipmentWeighing: 'approve',
      rejectShipmentWeighing: 'approve',
      reviewShipmentGate: 'approve',
      returnShipmentGate: 'approve',
      confirmShipmentUnloadReturn: 'execute',
      reviewProcess: 'approve',
      reviewProcessDeviation: 'approve',
      rejectProcess: 'approve',
      verifyEquipment: 'approve',
      returnEquipment: 'approve',
      permitUnload: 'approve',
      rejectUnload: 'approve',
      closeDisposition: 'approve',
      reviewTank: 'approve',
      reconcileExternal: 'approve',
      deactivate: 'approve',
      acceptPreparation: 'approve',
      returnPreparation: 'approve',
      confirmIssueReceipt: 'save',
      cancel: 'save',
      exception: 'save',
      requestMrpException: 'save',
      approveMrpException: 'approve',
      requestMrpSubstitution: 'save',
      approveMrpSubstitution: 'approve',
      approveRecallScope: 'approve',
      rejectRecallScope: 'approve',
      notifyRecallCustomer: 'save',
      registerRecallReceipt: 'save',
      reviewRecallValue: 'approve',
      requestInspectionPlan: 'save',
      confirmInspectionPlan: 'approve',
      rejectInspectionPlan: 'approve',
      reopenInspectionPlan: 'save',
      handoffInspectionSample: 'save',
      receiveInspectionSample: 'execute',
      issueCoa: 'approve',
      receiveCoa: 'save'
    }[type] || 'execute',
    d,
    d.code
  );
  checkClosePeriod(s, d);
  if (['PAY', 'CREDIT', 'CASH'].includes(d.code))
    ensure(
      !(s.recoveryQueue || []).some(r => r.org === d.org && r.status !== '已承接'),
      '存在恢复后待承接的资金事实，请先到运行与数据管理复核'
    );
  ensure(!user.scope || user.scope === d.org, '当前用户不在该单据的数据授权范围');
  if (qualityChainReplay(d, type, values, user)) return s;
  if (type === 'closeDisposition' && d.dispositionClosure?.requestId === values.requestId) {
    const fingerprint = JSON.stringify({
      reason: String(values.reason || '').trim(),
      qualityEvidence: String(values.qualityEvidence || '').trim(),
      financialEvidence: String(values.financialEvidence || '').trim(),
      environmentEvidence: String(values.environmentEvidence || '').trim(),
      closedOn: values.closedOn || s.accessDate || d.date
    });
    ensure(
      d.dispositionClosure.fingerprint === fingerprint && d.dispositionClosure.reviewedBy === user.id,
      '同一质量处置关闭标识对应不同内容'
    );
    return s;
  }
  if (type === 'reviewTank' && tankReviewReplay(d, values, user)) return s; // F-TANK-N06: the same request returns the original review
  if (type === 'reconcileExternal' && externalReconciliationReplay(d, values, user)) return s; // F-3PL-N06: the same request returns the original reconciliation
  if (
    type === 'execute' &&
    ['PR', 'PO', 'SO', 'SRC'].includes(d.code) &&
    values.requestId &&
    d.transferRequests?.[values.requestId]
  ) {
    const requested = Object.fromEntries(
      Object.entries(values.quantities || {}).sort(([a], [b]) => a.localeCompare(b))
    );
    ensure(
      (d.transferRequests[values.requestId].target || 'PO') === (values.target || 'PO'),
      '同一办理请求的承接类型已变化，请重新发起办理'
    );
    ensure(
      JSON.stringify(d.transferRequests[values.requestId].quantities) === JSON.stringify(requested),
      '同一办理请求的转单数量已变化，请重新发起办理'
    );
    ensure(
      s.docs[d.transferRequests[values.requestId].child]?.status !== '已取消',
      '原办理请求已取消，请使用新的办理请求重新生成任务'
    );
    return s;
  }
  if (['permitUnload', 'rejectUnload'].includes(type)) {
    ensure(String(values.requestId || '').trim(), '卸货许可办理缺少请求标识');
    if (d.preUnloadDecision?.requestId === values.requestId) {
      ensure(
        d.preUnloadDecision.allow === (type === 'permitUnload') &&
          d.preUnloadDecision.reason === values.reason &&
          d.preUnloadDecision.qty === (type === 'permitUnload' ? q(values.qty) : null),
        '同一卸货许可请求内容已变化'
      );
      return s;
    }
  }
  // F-PLAN-N06: a repeated workshop decision with the same mark returns the recorded decision.
  if (['acceptPreparation', 'returnPreparation'].includes(type)) {
    const prior = (d.workshopDecisions || []).find(row => row.requestId === values.requestId);
    if (prior) {
      ensure(
        prior.status === (type === 'acceptPreparation' ? '已承接' : '已退回') &&
          prior.reason === String(values.reason || '').trim() &&
          prior.by === user.id,
        '同一车间接收标识对应不同内容'
      );
      return s;
    }
  }
  if (
    d.code === 'EQ' &&
    d.cleaningContractVersion === 1 &&
    ['execute', 'verifyEquipment', 'returnEquipment'].includes(type)
  ) {
    const requestId = String(values.requestId || '').trim();
    ensure(requestId, '清洗办理缺少请求标识');
    ensure(expectedVersion !== undefined, '清洗办理须提供当前单据版本');
    if (type === 'execute') {
      const prior = (d.cleaningAttempts || []).find(row => row.requestId === requestId);
      if (prior) {
        ensure(prior.user === user.id, '同一清洗实际请求不能由其他用户重放');
        ensure(JSON.stringify(d.cleaningActual) === JSON.stringify(prior), '同一清洗实际请求内容已变化');
        return s;
      }
    } else {
      const prior = (d.qualityReviews || []).find(row => row.requestId === requestId);
      if (prior) {
        ensure(
          prior.user === user.id &&
            prior.decision === (type === 'verifyEquipment' ? '通过' : '退回') &&
            prior.reason === String(values.reason || '').trim() &&
            prior.reviewedAt === String(values.reviewedAt || ''),
          '同一清洗复核请求内容已变化'
        );
        return s;
      }
    }
  }
  if (type === 'execute' && d.code === 'PKG' && d.packageIssue) return s; // F-PKG-N04: a repeated issue confirmation never issues twice
  ensure(expectedVersion === void 0 || d.version === expectedVersion, '单据版本已更新，请刷新后重试');
  if (
    type === 'execute' &&
    (d.status === '已完成' ||
      (d.code === 'MRB' && d.status === '待关闭复核') ||
      (d.code === 'MOV' && d.transfer) ||
      (d.code === 'TANK' && d.tankExecution) ||
      (d.code === '3PL' && d.externalExecution))
  )
    return s; // F-TANK-N05 / F-3PL-N05: a repeated click returns the recorded result
  if (type === 'submit' && d.code === 'PR') services.validate(d, m); // WP-FIX UI-12: every missing required field is listed before source previews and compliance
  const settlementQuality =
    ['submit', 'approve', 'execute'].includes(type) && d.code === 'SET' ? validateSettlementQualityRelease(s, d) : null;
  if (d.code === 'SET' && ['approve', 'execute'].includes(type)) requireSettlementSnapshot(d);
  if (d.code === 'AR' && ['approve', 'execute'].includes(type)) requireRevenueApprovalBasis(s, d);
  if (d.code === 'RCV' && ['approve', 'execute'].includes(type)) requireReceiptMeasurementSnapshot(d);
  if (d.code === 'RCV') requireReceiptQualification(s, d, {type, values}); // WP-FIX PUR-10/PUR-10b: qualifications re-checked on the receipt date
  if (d.code === 'RCV' && ['submit', 'approve'].includes(type)) {
    captureUnloadIsolation(s, d, {type, values});
    requireUnloadIsolation(s, d);
  } // WP-FIX PUR-11
  if (d.code === 'QC' && ['approve', 'execute'].includes(type)) {
    requireInspectionResultSnapshot(d);
    requireQualityChainSnapshot(d);
    validateInspection(s, d, {executing: true});
    validateInspectionSequence(s, d);
  }
  if (d.code === 'REL' && ['approve', 'execute'].includes(type)) requireReleaseSnapshot(d);
  if (
    ['PLAN', 'ISS', 'EXEC', 'FIN'].includes(d.code) &&
    [
      'approve',
      'execute',
      'confirmIssueReceipt',
      'submitWeighing',
      'reviewWeighing',
      'rejectWeighing',
      'submitProcess',
      'reviewProcess',
      'reviewProcessDeviation',
      'rejectProcess'
    ].includes(type)
  )
    requireProductionApprovalSnapshot(d, m);
  if (d.code === 'MRB' && d.productionDeviation && ['submit', 'approve', 'execute'].includes(type)) {
    const output = s.docs[d.sourceOutput],
      origin = s.docs[d.productionDeviation],
      b = s.batches.find(row => row.id === d.fields['批次']);
    ensure(
      origin?.processDeviation?.mrb === d.id && output?.code === 'FIN' && output.status === '已完成',
      '生产偏差来源或待检产出尚未完成交接'
    );
    ensure(
      b && output.lines.some(line => line.batch === b.id) && b.productionDeviation?.mrb === d.id,
      '生产偏差处置批次与来源产出不一致'
    );
    ensure(
      q(d.fields['处置数量']) === q(output.lines.find(line => line.batch === b.id)?.qty),
      '生产偏差当前按整批隔离处置，处置数量须与来源产出一致'
    );
    ensure(d.fields['处置方式'] !== '退货', '生产偏差产出没有采购退货来源，不能选择退货');
    if (d.fields['处置方式'] === '让步') {
      ensure(d.fields['让步安全结论'] === '不涉及禁售安全问题', '未完成安全评估或涉及禁售安全问题，不能让步');
      requireConcessionScope(d, '生产偏差让步须明确限定客户', s); // WP-FIX PUR-12
      ensure(String(d.fields['风险依据'] || '').trim(), '生产偏差让步须保留风险评估依据');
    }
  }
  if (settlementQuality) settlementPricing(s, d);
  if (d.code === 'SRC' && ['submit', 'approve', 'execute', 'reviewSourcing'].includes(type)) {
    const source = s.docs[d.fields['请购来源']];
    if (source?.code === 'PR') validatePurchaseLocations(s, source);
    validateSourcing(s, type === 'submit' ? {...d, snapshot: null} : d, source ? remaining(s, source) : [], {
      transferring: type === 'execute'
    });
    if (type === 'submit') syncSourcingSource(s, d);
    if (['approve', 'execute'].includes(type)) requireSourcingReview(d);
  }
  if (['submit', 'approve', 'execute', 'sendPO'].includes(type)) {
    requireComplianceSourceAccess(s, d, user);
    requireDocumentCompliance(s, d);
  }
  if (['submit', 'approve', 'execute'].includes(type) && ['PR', 'PO'].includes(d.code)) {
    validatePurchaseLocations(s, d);
    validatePurchaseCompliance(s, d);
  }
  if (['approve', 'execute'].includes(type) && d.code === 'CMP') requireComplianceSnapshot(d);
  // G-GAP-60 master-purchase: approval and publication recheck the submitted rule results and the independent reviews
  // (F-BP-N04, F-RM-N03, F-PRC-N03/N04, F-SUP-N04, F-CMP-N03, F-CUS-N03) on the current business date; F-PRC-N06 order reference.
  if ((type === 'approve' && d.status === '待审核') || (type === 'execute' && d.status === '已批准')) {
    const on = [s.accessDate, d.date].filter(Boolean).sort().at(-1);
    if (d.code === 'PRC') {
      requirePriceTrial(d);
      requirePriceVersionBasis(s, d);
    }
    if (d.code === 'REC') requireRecipeSubmissionImpact(s, d);
    if (['BP', 'PRC', 'SUP'].includes(d.code)) requireMasterReview(d, d.code === 'BP' ? on : null);
    if (d.code === 'RM') d.measurementCheck = validateResourceMeasurement(s, d, on);
    if (d.code === 'CMP') d.ruleCheck = validateComplianceRuleSet(s, d, on);
    if (d.code === 'CUS') d.exposureCheck = requireCustomerAdmission(s, d, on);
    if (d.code === 'SO' && type === 'approve') validateOrderPriceReference(s, d);
  }
  if (type === 'sendPO' && d.code === 'PO') validatePurchaseCompliance(s, d);
  if (['submit', 'approve', 'execute'].includes(type) && d.code === 'MRB')
    validatePurchaseDisposition(s, d, {approved: type !== 'submit'});
  if (['submit', 'approve', 'execute'].includes(type) && d.code === 'MRB') requireConcessionConditions(d); // WP-FIX QA-01: every concession path
  if (['submit', 'approve', 'execute'].includes(type) && d.code === 'REL')
    validateRelease(s, d, batch(s, d.fields['批次']));
  if (['submit', 'approve'].includes(type) && d.code === 'TRACE') validateTraceVersion(s, d); // F-TRACE-N01: checked when signed and reviewed, not only at execution
  if (type === 'submit' && d.code === 'MD') validateMaterialHazard(d); // F-HAZ-N01
  if (type === 'submit' && d.code === 'EXEC') snapshotExecutionUnits(s, d); // WP-FIX QA-12: input units converted by rule or rejected
  if (['submit', 'approve'].includes(type)) requireSubmissionRules(s, d, type); // WP-FIX F7c UI-03/UI-04/UI-06/UI-09/UI-15: the real reason at submission and approval
  if (type === 'execute') requireOutboundCostingMethod(s, d, [d.date, s.accessDate].filter(Boolean).sort().at(-1)); // WP-FIX F8c R1 CST-11 (Q11): a method changed after approval stops the issue or shipment
  if (['submit', 'approve', 'execute'].includes(type) && d.code === 'FIN') {
    const order = s.docs[d.fields['工单']];
    ensure(
      order?.code === 'PLAN' && order.status === '已完成' && order.org === d.org,
      '完工工单未完成下达或组织不一致'
    );
    validateFinishSourceAllocations(s, d, order);
  }
  // G-GAP-60: the same gates at submission, approval and execution; a failure leaves the document where it was.
  if (['submit', 'approve', 'execute'].includes(type)) {
    const on = type === 'submit' ? d.date : [d.date, s.accessDate].filter(Boolean).sort().at(-1);
    if (d.code === 'SEED' && type !== 'execute') {
      const basis = validateSeedRequest(s, d);
      if (type === 'submit')
        d.seedSnapshot = {plan: basis.plan.id, product: basis.product, route: basis.route.key, rule: basis.rule.id};
    } // F-SEED-N01/N03
    if (d.code === 'OUT') {
      const basis = validateOutsourcingTask(s, d, on);
      if (type === 'submit') d.trusteeSnapshot = basis;
    } // F-OUT-N01/N03
    if (d.code === 'RECOV') {
      const basis = validateRecoveryRequest(s, d, {
        expectedPolicy: type === 'submit' ? undefined : d.recoverySnapshot?.policy,
        on
      });
      if (type === 'submit') d.recoverySnapshot = basis;
      else
        ensure(
          d.recoverySnapshot?.source === basis.source &&
            d.recoverySnapshot?.policy?.id === basis.policy.id &&
            d.recoverySnapshot?.policy?.fingerprint === basis.policy.fingerprint,
          '回收来源或策略已偏离送审版本，须退回重审'
        );
    } // F-RECOV-N01 / CFG-09
    if (d.code === 'JOINT') {
      const plan = jointPlan(s, d, type === 'submit' ? undefined : d.jointPolicyReference, on);
      if (type === 'submit') d.jointPolicyReference = plan.policy;
      if (type === 'execute') requireJointCountersign(s, d);
    } // CFG-10 / GAP-19
    if (d.code === 'ENV') {
      const basis = validateResidueDisposal(s, d, {on});
      if (type === 'submit') d.residueSnapshot = basis;
    } // F-ENV-N03
  }
  if (['submit', 'approve', 'execute', 'sendPO'].includes(type)) validateSourcedOrder(d, {state: s});
  if (['submit', 'approve', 'execute'].includes(type) && d.code === 'PO') validatePurchaseRequestBalance(s, d);
  if (
    ['submit', 'approve'].includes(type) ||
    (type === 'execute' && ['PO', 'SO', 'CTR', 'SRC', 'PLAN'].includes(d.code))
  )
    validateActiveMasters(s, d);
  // F-ALLOC-N04: the pool is entered before review, and a zero pool carries its basis; neither waits for execution.
  if (['submit', 'approve'].includes(type) && d.code === 'ALLOC')
    ensure(String(d.fields['费用池'] ?? '').trim() !== '', '请填写费用池；本期确无加工费用的填 0 并登记零费用声明');
  if (['submit', 'approve', 'execute'].includes(type) && d.code === 'ALLOC') {
    // WP-FIX CST-02 (U28): a supplier invoice is the same source whichever alias names it; all allocations and estimate
    // settlements on one payable stay within its amount.
    requireUniqueAllocationSource(s, d, allocationSource(s, d));
    if (
      d.allocationBasisContractVersion === 1 ||
      d.snapshot?.allocationBasisContractVersion === 1 ||
      d.allocationBasisRequests ||
      s.documentContractRegistry?.allocationBasis?.[d.id] === 1
    )
      requireAllocationBasis(s, d);
  }
  if (['submit', 'approve'].includes(type) && d.code === 'PAY' && isPrepayment(d)) validatePrepaymentSource(s, d);
  // F-RET-N05: the original shipment and returnable balance are checked when the commercial scope is submitted and approved.
  if (['submit', 'approve'].includes(type) && d.code === 'RET') validateSalesReturnSource(s, d);
  // F-EXPORT-N05/N06: the export is carried by an approved sales order of its organisation.
  if (['submit', 'approve'].includes(type) && d.code === 'EXPORT' && d.fields['订单']) exportOrder(s, d);
  // F-PLAN-N01: a plan from a demand summary re-reads its sales-order and forecast shares.
  if (['submit', 'approve'].includes(type) && d.code === 'PLAN') validateDemandAllocations(s, d);
  if (d.code === 'PLAN' && ['submit', 'approve', 'execute'].includes(type))
    requireMrpGate(s, d, {reserve: type === 'submit'});
  if (d.budgetContractVersion === 1 && ['approve', 'execute'].includes(type)) {
    requireBudgetReference(s, d);
    ensure(
      budgetReferenceMatchesSnapshot(d.snapshot?.budgetReference, d.budgetReference),
      '项目预算引用已偏离送审冻结版本，须退回重审'
    );
  }
  if (['submit', 'approve', 'execute'].includes(type) && d.code === 'PAY')
    validatePaymentAccount(s, d, type === 'submit');
  // F-PAY-X4: while an earlier instruction for the same payable has an unknown result, only the original is queried;
  // a new payment is stopped at submission and approval, not first at execution.
  if (['submit', 'approve'].includes(type) && d.code === 'PAY' && !isPrepayment(d))
    for (const l of d.lines) {
      const p = s.payables.find(p => p.source === (l.source || d.fields['来源单']) || p.id === l.source);
      if (p)
        ensure(
          !(s.paymentInstructions || []).some(
            i => i.status === '结果未知' && (i.allocations || []).some(a => a.payable === p.id)
          ),
          '原付款结果未知，请先查询原指令，不能另发付款'
        );
    }
  // The prototype depreciates on a straight line only; another method is never accepted and silently ignored.
  if (['submit', 'approve', 'execute'].includes(type) && d.code === 'FA')
    ensure(
      !String(d.fields['折旧方法'] || '').trim() || d.fields['折旧方法'] === '直线法',
      '原型仅按直线法计提折旧；其他折旧方法属企业会计政策（P-FIN-06），请撤回后按直线法重新送审'
    );
  if (['submit', 'approve', 'execute'].includes(type) && d.code === 'FA') requireAssetProjectBudget(s, d); // WP-FIX PUR-20: a named project is budget-bound
  if (
    ['submit', 'approve', 'execute'].includes(type) &&
    d.code === 'FA' &&
    (String(d.fields['项目'] || '').trim() || Number(d.fields['预算'] || 0) > 0)
  )
    requireProjectBudgetBasis(d);
  if (['submit', 'approve', 'sendPO'].includes(type) && d.code === 'PO')
    validateSupplierQualification(s, {...d, date: s.accessDate || d.date});

  context.user = user;
  context.settlementQuality = settlementQuality;
}
