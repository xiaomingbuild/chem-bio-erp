import {
  captureDocumentCompliance,
  complianceSnapshotFields,
  requireDocumentCompliance
} from '../domain/compliance-configuration.mjs';
import {
  isProductionCount,
  productionCountEvidence,
  requireProductionEntries,
  requireProductionCountSource,
  requireProductionCostApproval
} from '../domain/production-count.mjs';
import {countStrict} from '../domain/count-read-model.mjs';
import {requireBlindCount, closeCountRound} from '../domain/count-blind.mjs';
import {captureProductionRoute, requireProductionRoute} from '../domain/production-route.mjs';
import {captureVoucherAuxiliary, requireVoucherAuxiliary} from '../domain/voucher-auxiliary.mjs';
import {captureApprovalAuthority, requireApprovalMigration} from '../domain/approval-migration.mjs';
import {requireDocumentResourceReferences, resourceSubmissionFingerprint} from '../domain/resource-references.mjs';
import {captureContainment, requireContainment} from '../domain/quality-containment.mjs';
import {reserveMaterialCode, requireMaterialReferences} from '../domain/material-coding.mjs';
import {requireCountScope, requireCountExecution} from '../domain/count-scope.mjs';
import {assertPeriod, periodOf, validDate} from '../domain/core.mjs';
import {captureCountMethod, stockControlScope, releaseCountFreeze} from '../domain/inventory-controls.mjs';
import {captureDocumentTemplate, ruleAt, snapshotUnits, validateDocumentExtensions} from '../domain/configuration.mjs';
import {
  capturePlanRecipe,
  captureResearchSubmission,
  validateRecipeTransfer,
  recordResearchReview,
  validateResearchReferences
} from '../domain/research.mjs';
import {captureTransport, requireCustomerAdmission, validateMasterIdentity} from '../domain/master-references.mjs';
import {contractApprovalContent, validateContract, validateOrderContract} from '../domain/contracts.mjs';
import {exportAdmission, requireExportAdmission, requireExportShipmentApproval} from '../domain/export-trade.mjs';
import {packageCheck, validatePackageIssue, packageProgress} from '../domain/packages.mjs';
import {
  prepareCloseSubmission,
  prepareCreditSubmission,
  recordWipTrial,
  validateCreditTarget
} from '../domain/finance-fields.mjs';
import {productionRoutes, requireCostSource, trialCost, costInputs, costRunInUse} from '../domain/production.mjs';
import {requireAccess} from '../domain/authorization.mjs';
import {requireNoExpiryExtension, submitWarningRule, validateWarningRule} from '../domain/warnings.mjs';
import {revenueApprovalBasis} from '../domain/sales.mjs';
import {submitTankMeasurement, approveTankRoute} from '../domain/tank.mjs';
import {submitVariance, approveVariance} from '../domain/variance.mjs';
import {capturePriceVersionBasis, trialPriceTerms, validateOrderPriceReference} from '../domain/price-terms.mjs';
import {validateComplianceRuleSet} from '../domain/purchase-compliance.mjs';
import {validateExternalReceipt} from '../domain/third-party-storage.mjs';
import {validateInspection} from '../domain/quality.mjs';
import {qualityChainSnapshot, requireInspectionSampleHandoff} from '../domain/quality-chain.mjs';
import {requireConfirmedInspectionPlanContract} from '../domain/inspection-plan.mjs';
import {validateOrderFulfilment} from '../domain/order-fulfilment.mjs';
import {validatePartnerSubmission} from '../domain/master-reviews.mjs';
import {requireShipmentRelease} from '../domain/sales-credit.mjs';
import {validateReceiptMeasurement} from '../domain/receipt-measurement.mjs';
import {validateResourceMeasurement} from '../domain/resources.mjs';
import {captureSourcingPartners, validateSourcedContract} from '../domain/sourcing.mjs';
import {preparePreUnload} from '../domain/pre-unload.mjs';
import {openRecallScope} from '../domain/recall.mjs';
import {recordRetestResult} from '../domain/sample.mjs';
import {captureCleaningRequirement, requireCleaningRequirement} from '../domain/cleaning-standard.mjs';
import {
  capturePartnerTradeScope,
  requirePartnerTradeScope,
  validatePartnerTradeScope,
  captureShipmentUseQualification,
  requireShipmentUseQualification
} from '../domain/partner-trade-scope.mjs';
import {
  captureOutsourcingTerms,
  capturePricePolicy,
  hasCommercialConfigurationContract,
  pricePolicyApprovalSteps,
  requireOutsourcingContract,
  requireOutsourcingTerms,
  requirePricePolicy,
  validateOutsourcingContract
} from '../domain/commercial-configuration.mjs';
import {materialImpactAssessmentContract} from '../domain/material-impact.mjs';
import {
  approvalRouteSteps,
  legacyApprovalPlan,
  requireInspectorBinding,
  requireStepPost,
  resolveApprovalKeys
} from '../domain/post-authorization.mjs'; // WP-FIX F8b
import {captureRecipeSubmissionImpact} from '../domain/recipe-change.mjs';
import {
  partnerReferenceSnapshot,
  propagatePartnerReference,
  requireCustomerRestriction,
  requirePartnerReference
} from '../domain/partner-identity.mjs';
import {releaseMrpReservations} from '../domain/mrp.mjs';
import {
  occupyBudgetOnSubmit,
  budgetSubmissionSnapshot,
  commitBudgetOnOrderApproval,
  actualizeBudgetOnExecute,
  releaseDocumentBudget
} from '../domain/budget.mjs';
// Existing command branches, moved without business-rule changes. Early state returns preserve replay semantics.
export function handleSubmit(context, services) {
  const {d, m, s, settlementQuality, user} = context;
  const {
    amount,
    batch,
    clone,
    editable,
    effectiveUser,
    ensure,
    money,
    returnCountTarget,
    users,
    validate,
    validateAuthorization,
    validateInspectionSequence,
    validateStockControlRequest,
    validateWeighbridgeTicket,
    wipParameters
  } = services;

  ensure(editable(d) && d.maker === user.id, '只有经办人可以提交草稿或退回单据');
  if (d.code === 'SRC') captureSourcingPartners(s, d);
  if (d.code === 'MD') reserveMaterialCode(s, d);
  validateMasterIdentity(s, d);
  captureTransport(s, d);
  validDate(d.date);
  assertPeriod(s, d.fields['期间'] || periodOf(d.date));
  snapshotUnits(s, d);
  captureDocumentTemplate(s, d);
  validateDocumentExtensions(s, d);
  if (d.code === 'QC') {
    if (d.inspectionPlanContractVersion === 1) {
      requireConfirmedInspectionPlanContract(s, d.id, user);
      requireInspectionSampleHandoff(s, d, user);
    }
    validateInspection(s, d, {snapshot: true, executing: true});
    validateInspectionSequence(s, d);
    requireInspectorBinding(
      s,
      d,
      users.map(u => effectiveUser(s, u))
    ); // WP-FIX F8b R1 (ORG-01): 检验人 checked at submission, not only at execution
  }
  if (d.code === 'QC')
    requireNoExpiryExtension(
      s.batches.find(b => b.id === d.fields['批次']),
      d.fields['批次有效期']
    ); // F-WARN-N06: re-inspection never extends the label expiry
  if (d.code === 'STK') {
    stockControlScope(s, d);
    validateStockControlRequest(s, d);
  } // F-STK-N02: scope read from the lot
  if (d.code === 'TANK') d.tankCheck = submitTankMeasurement(s, d); // F-TANK-N01/N02/N03: readings, boundary, frozen check
  if (d.code === '3PL') d.externalReceipt = validateExternalReceipt(s, d, {write: true}); // F-3PL-N01/N02/N03
  if (d.code === 'AUTH') validateAuthorization(d);
  if (d.code === 'SUP')
    ensure(
      d.lines.length > 0 &&
        d.lines.every(
          line =>
            String(line.name || '').trim() &&
            String(line.number || '').trim() &&
            String(line.valid || '') >= d.date &&
            String(line.scope || '').trim()
        ),
      '供应商准入须逐项记录证照编号、有效期和适用物料'
    );
  if (d.code === 'BP') validatePartnerTradeScope(s, d);
  validateOrderFulfilment(s, d);
  if (d.code === 'RCV') validateReceiptMeasurement(d);
  if (d.code === 'RCV') validateWeighbridgeTicket(s, d);
  if (d.code === 'RCV' && d.fields.收货模式 === '先检后卸') {
    ensure(d.lines.length === 1, '先检后卸请按来料批分别建立收货任务');
    ensure(
      d.fields.毛重 !== '' &&
        d.fields.毛重 != null &&
        Number.isFinite(Number(d.fields.毛重)) &&
        Number(d.fields.毛重) > 0,
      '先检后卸请先登记有效毛重，再提交来料请验'
    );
  }
  if (d.code === 'CTR') {
    validateSourcedContract(d);
    validateOutsourcingContract(s, d);
    validateContract(s, d);
    d.contractApproval = contractApprovalContent(d);
  }
  if (d.code === 'RD') captureResearchSubmission(s, d);
  captureProductionRoute(s, d);
  if (d.code === 'REC') validateRecipeTransfer(s, d);
  if (d.code === 'PLAN') capturePlanRecipe(s, d);
  if (d.code === 'EXEC') {
    const order = s.docs[d.fields['工单']],
      work = s.workOrders[d.fields['工单']];
    ensure(order?.code === 'PLAN' && work, '报工须关联已下达工单');
    ensure(d.fields['产品'] === order.fields['产品'], '报工产品与已下达工单不一致');
    ensure(d.fields['生产路线'] === work.route, '报工路线与已下达工单不一致');
    if (!requireProductionRoute(s, d)?.needsEquipment)
      ensure(!d.fields['设备'], '当前生产路线无需设备预约，报工不得引用其他路线设备');
  }
  if (d.code === 'EQ') {
    const equipment = s.equipment.find(row => row.id === d.fields['设备']);
    ensure(equipment, '设备不存在');
    if (d.cleaningContractVersion !== 1) ensure(!equipment.clean, '设备已清洗放行，无需重复清洗作业');
    d.equipmentUseRevision = equipment.useRevision || 0;
    captureCleaningRequirement(s, d);
  }
  validateOrderContract(s, d, {binding: true});
  if (d.code === 'COUNT' && countStrict(s, d)) for (const l of d.lines) returnCountTarget(s, d, batch(s, l.batch));
  if (d.code === 'COUNT' && !countStrict(s, d))
    for (const l of d.lines) {
      const b = batch(s, l.batch),
        returned = returnCountTarget(s, d, b);
      l.book = b.qty;
      l.countSnapshot = {
        qty: b.qty,
        cost: b.cost,
        moveIndex: s.moves.length,
        date: d.date,
        ...(returned ? {returnCountVersion: (returned.countAdjustments || []).length} : {})
      };
    }
  // F-CLOSE-N07, F-CREDIT-N02, F-VAR-N02/N03: system-written values are refreshed before validation and frozen with the snapshot.
  if (d.code === 'CLOSE') prepareCloseSubmission(s, d);
  else if (d.code === 'CREDIT') prepareCreditSubmission(s, d);
  else if (d.code === 'VAR') submitVariance(s, d);
  if (d.code === 'MRB') captureContainment(s, d, user);
  if (d.code === 'VOUCH') captureVoucherAuxiliary(s, d);
  if (d.code === 'COUNT') {
    if (countStrict(s, d)) requireBlindCount(s, d);
    else captureCountMethod(s, d, user);
  } // F-COUNT-N02: system snapshot moment; freeze method holds the counted lots
  validate(d, m);
  requireMaterialReferences(s, d);
  if (d.code === 'REC') captureRecipeSubmissionImpact(s, d, user);
  if (['SRC', 'CTR', 'PO', 'SO'].includes(d.code)) capturePartnerTradeScope(s, d);
  if (d.code === 'SHIP') d.shipmentUseQualification = captureShipmentUseQualification(s, d);
  if (hasCommercialConfigurationContract(d) && ['PRC', 'SRC', 'PO', 'SO'].includes(d.code)) capturePricePolicy(s, d);
  if (hasCommercialConfigurationContract(d) && d.code === 'OUT') captureOutsourcingTerms(s, d);
  requireDocumentResourceReferences(s, d);
  // G-GAP-60 master-purchase submission rules: F-BP-N02/N04 evidence, F-RM-N03 measurement, F-PRC-N03 trial,
  // F-CMP-N03 rule completeness, F-CUS-N03 admission and exposure, F-PRC-N06 explicit price-version reference.
  {
    const on = [s.accessDate, d.date].filter(Boolean).sort().at(-1);
    if (d.code === 'BP') {
      validatePartnerSubmission(d);
      validatePartnerTradeScope(s, d);
    }
    if (d.code === 'RM') d.measurementCheck = validateResourceMeasurement(s, d, on);
    if (d.code === 'PRC') {
      d.priceTrial = trialPriceTerms(d);
      capturePriceVersionBasis(s, d);
    }
    if (d.code === 'CMP') d.ruleCheck = validateComplianceRuleSet(s, d, on);
    if (d.code === 'CUS') d.exposureCheck = requireCustomerAdmission(s, d, on);
    validateOrderPriceReference(s, d, {capture: true});
  }
  const route = ruleAt(s, 'approval', d.code, d.date, d.org) || ruleAt(s, 'approval', 'default', d.date, d.org);
  ensure(route, '缺少适用审批路由');
  const approvalAmount = Math.max(
    amount(d),
    money(d.fields['申请金额'] || d.fields['资产原值'] || d.fields['收入金额'] || d.fields['费用池'] || 0)
  );
  // WP-FIX ORG-02 (§2.5, Q13): approvers are resolved from the posts of the route (B/C category by amount threshold).
  const eligible = id => {
    const candidate = users.find(u => u.id === id);
    return !!candidate && ['审核员', '记账员'].includes(effectiveUser(s, candidate).role);
  };
  const resolved = approvalRouteSteps(s, route, {
    amount: approvalAmount,
    maker: d.maker,
    on: d.date,
    org: d.org,
    eligible
  });
  let steps = resolved.steps,
    stepPosts = resolved.stepPosts;
  let approvalRoute = route;
  const commercialSteps = pricePolicyApprovalSteps(d.pricePolicyReference),
    baseApprovalRoute = route;
  if (commercialSteps.length) {
    const extra = resolveApprovalKeys(
      s,
      commercialSteps.filter(key => !stepPosts.includes(key)),
      {maker: d.maker, on: d.date, org: d.org, eligible, taken: steps}
    );
    extra.steps.forEach((id, i) => {
      if (!steps.includes(id)) {
        steps = [...steps, id];
        stepPosts = [...stepPosts, extra.stepPosts[i]];
      }
    });
    approvalRoute = s.configuration.find(row => row.id === d.pricePolicyReference.approvalRoute.id);
    ensure(approvalRoute, '价格例外审批路由来源不存在');
  }
  ensure(Array.isArray(steps) && steps.length > 0 && new Set(steps).size === steps.length, '审批路由为空或存在循环');
  ensure(
    steps.every(id => users.some(u => u.id === id) && id !== d.maker),
    '审批人不存在或与经办职责冲突'
  );
  // F-VOUCH-N04/N05: whichever route applies, a manual voucher is reviewed by someone other than the bookkeeper who posts it.
  // A bookkeeper counts only if the voucher's own execution check would let them post it now (current authorization,
  // execute permission, VOUCH module, the voucher's organization scope).
  if (d.code === 'VOUCH') {
    const posters = users
      .map(u => effectiveUser(s, u))
      .filter(u => {
        if (u.role !== '记账员') return false;
        try {
          requireAccess(s, u, 'execute', d);
          return true;
        } catch {
          return false;
        }
      });
    ensure(
      posters.some(u => !steps.includes(u.id)),
      posters.length
        ? '审批路由已包含全部能办理本凭证记账的记账员，凭证批准后将无人可记账；请发布不含记账人的凭证审批路由'
        : '没有能办理本凭证记账的记账员（无人担任记账员，或其授权已到期或停用、无执行权限、无凭证功能授权、不在本凭证组织范围），凭证批准后将无人可记账；请先核对记账授权'
    );
  }
  if (d.code === 'SET') {
    const financeSteps = steps.map(id =>
      effectiveUser(
        s,
        users.find(candidate => candidate.id === id)
      )
    );
    ensure(
      financeSteps.length > 0 &&
        financeSteps.every(step => step.role === '记账员' && !settlementQuality.qualityReviewers.has(step.id)),
      '采购结算审批须由独立的财务岗位办理，且不得复用质量放行审核人'
    );
  }
  if (d.code === 'AR') d.revenueApprovalBasis = revenueApprovalBasis(s, d);
  if (d.code === 'EXPORT') d.exportAdmission = exportAdmission(s, d, {capture: true});
  if (d.code === 'WARN') d.warningTrial = submitWarningRule(s, d);
  if (d.code === 'PKG') d.packageCheck = packageCheck(s, d); // F-WARN-N02/N03, F-PKG-N02/N03: validated and trial frozen with the submission
  if (d.code === 'WIP') {
    // F-WIP-N03/N04: submission carries a concrete trial result; approval
    // of the document is the independent review of that result.
    const parameters = d.productionCostContractVersion === 1 ? {} : wipParameters(d),
      run = trialCost(s, d, parameters);
    ensure(run.status === '已试算', '相同投入的成本版本已确认，无需再送审；可取消本计算单');
    requireCostSource(run.result);
    run.maker ||= d.maker;
    d.costReview = {
      run: run.id,
      fingerprint: run.fingerprint,
      parameters:
        d.productionCostContractVersion === 1
          ? {
              wip: run.result.wip,
              materialCompletion: run.result.materialCompletion,
              processingCompletion: run.result.processingCompletion
            }
          : parameters
    };
  }
  if (d.code === 'PAY') {
    // F-PAY-N03: one bank instruction number identifies one payment; a reused
    // number could never be executed or cancelled after approval.
    const number = String(d.fields['银行指令'] || '').trim();
    ensure(number, '请填写唯一银行指令号');
    ensure(
      !(s.paymentInstructions || []).some(i => i.number === number) &&
        !Object.values(s.docs).some(
          other =>
            other.code === 'PAY' &&
            other.id !== d.id &&
            String(other.fields['银行指令'] || '').trim() === number &&
            !['草稿', '已退回', '已取消', '已作废'].includes(other.status)
        ),
      '银行指令号已被其他付款单或付款指令使用，请更换后提交'
    );
  }
  if (d.code === 'WIP') recordWipTrial(s, d); // F-WIP-N01/N02: lines, 本期投入 and 完工数量 come from the submitted trial
  d.approvalPlan = {
    rule: approvalRoute.id,
    steps: clone(steps),
    ...(stepPosts.some(Boolean) ? {stepPosts: clone(stepPosts), category: resolved.category} : {}),
    index: 0,
    approvals: [],
    ...(commercialSteps.length ? {baseRule: baseApprovalRoute.id, commercialRule: approvalRoute.id} : {})
  };
  d.approvalAuthority = captureApprovalAuthority(s, d, approvalRoute, steps);
  delete d.approvalMigrationApplied;
  if (d.code === 'SET') {
    d.settlementQualityBasis = clone(settlementQuality.rows);
    delete d.fields['检验版本'];
  }
  captureDocumentCompliance(s, d);
  occupyBudgetOnSubmit(s, d, user);
  d.snapshot = {
    ...complianceSnapshotFields(s, d),
    ...(partnerReferenceSnapshot(d) ? {partnerReference: partnerReferenceSnapshot(d)} : {}),
    ...(d.customerRestriction ? {customerRestriction: clone(d.customerRestriction)} : {}),
    ...(isProductionCount(d) ? {productionCountEvidence: productionCountEvidence(d)} : {}),
    ...(d.code === 'WIP'
      ? {
          productionCountSource: clone(requireProductionCountSource(s, d)),
          productionCostReview: clone(d.costReview),
          productionCostResult: clone(s.costRuns.find(r => r.id === d.costReview.run).result)
        }
      : {}),
    ...(d.routeSnapshot ? {routeSnapshot: clone(d.routeSnapshot)} : {}),
    ...(d.code === 'PLAN' ? {mrpRunId: d.mrpRunId, mrpGate: clone(d.mrpGate)} : {}),
    ...(budgetSubmissionSnapshot(d) ? {budgetReference: budgetSubmissionSnapshot(d)} : {}),
    approvalAuthority: clone(d.approvalAuthority),
    fields: clone(d.fields),
    lines: clone(d.lines),
    attachments: clone(d.attachments || []),
    date: d.date,
    version: d.version,
    ...(d.materialReferences ? {materialReferences: clone(d.materialReferences)} : {}),
    ...(d.partnerTradeScope ? {partnerTradeScope: clone(d.partnerTradeScope)} : {}),
    ...(d.partnerTradeReferences ? {partnerTradeReferences: clone(d.partnerTradeReferences)} : {}),
    ...(d.shipmentUseQualification ? {shipmentUseQualification: clone(d.shipmentUseQualification)} : {}),
    ...(d.pricePolicyReference
      ? {
          pricePolicyReference: clone(d.pricePolicyReference),
          commercialExceptionReason: d.commercialExceptionReason || ''
        }
      : {}),
    ...(d.priceBasisReference ? {priceBasisReference: clone(d.priceBasisReference)} : {}),
    ...(d.recipeSubmissionImpact ? {recipeSubmissionImpact: clone(d.recipeSubmissionImpact)} : {}),
    ...(d.outsourcingTerms ? {outsourcingTerms: clone(d.outsourcingTerms)} : {}),
    ...(d.outsourcingTermsReference ? {outsourcingTermsReference: clone(d.outsourcingTermsReference)} : {}),
    ...(d.trusteeSnapshot ? {trusteeSnapshot: clone(d.trusteeSnapshot)} : {}),
    ...(d.resourceReferences ? {resourceReferences: clone(d.resourceReferences)} : {}),
    ...(d.cleaningRequirement ? {cleaningRequirement: clone(d.cleaningRequirement)} : {}),
    ...(d.resourceContractVersion === 1 ? {resourceFingerprint: resourceSubmissionFingerprint(d)} : {}),
    ...(d.code === 'COUNT' ? {countScope: clone(d.countScope)} : {}),
    ...(d.containment ? {containment: clone(d.containment)} : {}),
    ...(d.code === 'QC' && d.inspectionPlanContractVersion === 1 ? {qualityChain: qualityChainSnapshot(d)} : {}),
    ...(d.code === 'VOUCH' ? {auxiliaryContractVersion: 1, auxiliarySnapshot: clone(d.auxiliarySnapshot)} : {}),
    ...(d.code === 'ALLOC' && d.allocationBasisContractVersion === 1
      ? {allocationBasisContractVersion: 1, allocationBasis: clone(d.allocationBasis)}
      : {}),
    ...(d.code === 'FA' && d.projectBudgetContractVersion === 1
      ? {projectBudgetContractVersion: 1, projectBudgetBasis: clone(d.projectBudgetBasis)}
      : {})
  };
  if (['PLAN', 'ISS', 'EXEC', 'FIN'].includes(d.code))
    d.productionApprovalBasis = {code: d.code, org: d.org, source: d.source ?? null};
  d.status = '待审核';
  d.approval = '待审核';
}

export function handleApprove(context, services) {
  const {d, modules, s, settlementQuality, type, user, values} = context;
  const {clone, derived, effectiveUser, ensure, users, validateStockControlRequest} = services;
  if (type === 'approve') {
    requireDocumentCompliance(s, d);
    if (d.code !== 'BP') requirePartnerReference(s, d);
    if (String(d.fields?.['限定客户'] || '').trim()) {
      requireCustomerRestriction(s, d);
      ensure(
        JSON.stringify(d.customerRestriction) === JSON.stringify(d.snapshot?.customerRestriction),
        '限定客户稳定身份已偏离送审快照'
      );
    }
  }
  if (type === 'approve' && ['SRC', 'CTR', 'PO', 'SO'].includes(d.code)) requirePartnerTradeScope(s, d);
  if (type === 'approve' && d.code === 'SHIP') requireShipmentUseQualification(s, d);
  if (type === 'approve' && d.code === 'SHIP')
    requireShipmentRelease(s, d, [s.accessDate, d.date].filter(Boolean).sort().at(-1)); // WP-FIX SAL-05 / SAL-08
  if (type === 'approve' && hasCommercialConfigurationContract(d) && ['PRC', 'SRC', 'PO', 'SO'].includes(d.code))
    requirePricePolicy(s, d);
  if (type === 'approve' && hasCommercialConfigurationContract(d) && d.code === 'CTR') requireOutsourcingContract(s, d);
  if (type === 'approve' && hasCommercialConfigurationContract(d) && d.code === 'OUT') requireOutsourcingTerms(s, d);
  requireApprovalMigration(d);
  requireProductionRoute(s, d);
  if (type === 'approve' && isProductionCount(d)) {
    requireProductionEntries(s, d);
    ensure(
      JSON.stringify(d.snapshot?.productionCountEvidence) === JSON.stringify(productionCountEvidence(d)),
      '生产实盘组分已偏离送审证据'
    );
  }
  if (type === 'approve' && d.code === 'WIP') requireProductionCountSource(s, d);
  if (d.approvalMigrationApplied && type === 'approve')
    ensure(user.role === d.approvalAuthority.nodes[d.approvalPlan.index]?.user.role, '当前职责已变化，请重新申请迁移');
  if (d.code === 'COUNT') {
    requireCountScope(d);
    if (type === 'approve') requireBlindCount(s, d, {reviewer: user});
  }
  requireDocumentResourceReferences(s, d);
  if (d.code === 'EQ') requireCleaningRequirement(s, d);
  if (d.code === 'MRB') requireContainment(s, d);
  if (d.code === 'VOUCH' && type === 'approve') requireVoucherAuxiliary(s, d);

  if (type === 'approve') validateOrderContract(s, d);
  if (type === 'approve' && d.code === 'EXPORT') requireExportAdmission(s, d);
  if (type === 'approve' && d.code === 'SHIP')
    requireExportShipmentApproval(s, s.docs[d.fields['销售订单'] || d.source]);
  if (type === 'approve' && d.code === 'STK') validateStockControlRequest(s, d);
  if (type === 'approve' && d.code === 'WARN') validateWarningRule(s, d);
  if (type === 'approve' && d.code === 'PKG') validatePackageIssue(s, d); // F-WARN-N04 / F-PKG-N04: owner, pool and deposit source still valid
  if (type === 'approve' && d.code === 'TANK') approveTankRoute(s, d, values); // F-TANK-N03→N04: frozen check rechecked, difference needs a basis
  if (type === 'approve' && d.code === '3PL') validateExternalReceipt(s, d); // F-3PL-N04: title, source balance and uniqueness rechecked
  const plan = d.approvalPlan || legacyApprovalPlan(s, d); // WP-FIX ORG-02: a document without a plan follows the current route, not a fixed account
  ensure(
    user.id === plan.steps[plan.index] && ['审核员', '记账员'].includes(user.role),
    '需要当前审批路由指定审核人的权限'
  );
  const stepPost = requireStepPost(s, d, plan, user.id); // WP-FIX ORG-02: the approver still holds the post of this step
  if (type === 'approve' && d.code === 'QC')
    requireInspectorBinding(
      s,
      d,
      users.map(u => effectiveUser(s, u))
    ); // WP-FIX F8b R1 (ORG-01): 检验人 still holds the inspection post at approval
  if (d.code === 'SET' && type === 'approve')
    ensure(
      user.role === '记账员' && !settlementQuality.qualityReviewers.has(user.id),
      '采购结算财务复核须由未参与质量放行的记账岗位办理'
    );
  ensure(d.maker !== user.id, '经办人与审核人必须分离');
  ensure(d.status === '待审核', '该单据不在待审核状态');
  if (type === 'reject') ensure(values.reason?.trim(), '请填写驳回原因');
  if (type === 'approve') {
    plan.approvals.push({
      user: user.id,
      role: user.role,
      rule: plan.rule,
      index: plan.index,
      ...(stepPost ? {post: stepPost} : {})
    });
    plan.index++;
  }
  d.status = type === 'reject' ? '已退回' : plan.index === plan.steps.length ? '已批准' : '待审核';
  // Each submission round keeps its reviewed content and real reviewers.
  if (type === 'reject' || d.status === '已批准')
    (d.approvalHistory ||= []).push({
      round: (d.approvalHistory?.length || 0) + 1,
      version: d.version,
      result: d.status,
      reviewer: user.id,
      reason: values.reason || '审核通过',
      approvals: clone(plan.approvals),
      snapshot: clone(d.snapshot),
      at: s.accessDate || d.date
    });
  d.approvalPlan = plan;
  d.approval = d.status;
  d.reviewer = user.name;
  d.reviewNote = values.reason || '审核通过';
  if (d.code === 'RCV' && d.status === '已批准' && d.fields.收货模式 === '先检后卸') {
    preparePreUnload(s, d, arrival => derived(s, modules, d, 'QC', {'批次': arrival.id, '检验类型': '原料'}));
  }
  if (d.code === 'RD' && (type === 'reject' || d.status === '已批准'))
    recordResearchReview(s, d, type === 'approve', user);
  if (d.code === 'VAR') approveVariance(s, d, type);
  else if (d.code === 'CREDIT' && type === 'approve') validateCreditTarget(s, d); // F-VAR-N04/N05, F-CREDIT-N03
  if (d.code === 'COUNT' && type === 'reject') {
    releaseCountFreeze(s, d, '盘点退回：' + values.reason);
    closeCountRound(s, d, '审批退回：' + values.reason);
  } // F-COUNT-N02
  if (d.code === 'PLAN' && type === 'reject') releaseMrpReservations(s, d, '生产计划审批退回：' + values.reason);
  if (type === 'reject' && d.budgetContractVersion === 1)
    releaseDocumentBudget(s, d, user, '审批退回：' + values.reason);
  if (type === 'approve' && d.status === '已批准' && d.code === 'PO') commitBudgetOnOrderApproval(s, d, user);
  if (d.code === 'WIP' && d.status === '已批准') {
    const run = s.costRuns.find(r => r.id === d.costReview?.run);
    ensure(
      run?.status === '已试算' &&
        run.fingerprint === JSON.stringify(costInputs(s, run.order, run.period, run.parameters)),
      '送审后成本投入或费用已变化，请退回重新试算送审'
    );
    requireCostSource(run.result);
    ensure(run.maker !== user.id, '成本复核人不能复核本人试算');
    // A run shared with another document keeps its first review; each approval is still recorded.
    run.review ||= {
      reviewer: user.id,
      fingerprint: run.fingerprint,
      reason: values.reason || '未填写复核意见（异常单位成本口径待确认 P-FIN-11）',
      document: d.id
    };
    (run.reviewedBy ||= []).push({reviewer: user.id, document: d.id});
  }
  if (d.code === 'WIP' && type === 'reject') {
    const run = s.costRuns.find(r => r.id === d.costReview?.run);
    if (run?.status === '已试算' && !run.review && !costRunInUse(s, run, d.id)) {
      run.status = '已撤销';
      run.reason = '成本计算单已退回：' + values.reason;
    }
  }
}

export function handleExecute(context, services) {
  const {d, m, modules, s, settlementQuality, user, values} = context;
  const {
    approvedAmountFields,
    ensure,
    ensureNotApprover,
    execute,
    remaining,
    requireApprovedAmounts,
    requireProcessReview,
    requireWeighingReview,
    validate,
    validateWeighbridgeTicket
  } = services;

  // F-SET-N05/N06: finance approves the settlement and the buyer (executor) confirms it.
  ensure(user.role === (d.code === 'VOUCH' ? '记账员' : '执行员'), '当前用户无执行权限');
  // F-SHIP-N08: warehouse execution is already complete while the document waits for the independent gate decision.
  // A repeated execute click must not issue inventory, cost or the draft receivable a second time.
  if (
    d.code === 'SHIP' &&
    d.shipmentGate?.executedBy &&
    ['待门岗复核', '待卸回', '已完成', '已取消'].includes(d.status)
  )
    return s;
  ensureNotApprover(d, user);
  ensure(d.status === '已批准', '单据须审核批准后执行');
  if (d.code !== 'BP') requirePartnerReference(s, d);
  if (String(d.fields?.['限定客户'] || '').trim()) {
    requireCustomerRestriction(s, d);
    ensure(
      JSON.stringify(d.customerRestriction) === JSON.stringify(d.snapshot?.customerRestriction),
      '限定客户稳定身份已偏离批准快照'
    );
  }
  if (['RCV', 'SHIP'].includes(d.code)) validateWeighbridgeTicket(s, d);
  if (d.code === 'SET')
    ensure(
      (d.approvalPlan?.approvals || []).some(
        approval =>
          approval.role === '记账员' &&
          approval.user !== d.maker &&
          !settlementQuality.qualityReviewers.has(approval.user)
      ),
      '采购结算缺少独立财务复核'
    );
  if (d.code === 'EXEC') {
    requireWeighingReview(s, d);
    requireProcessReview(s, d);
  }
  if (d.code === 'COUNT') {
    requireCountExecution(d);
    requireBlindCount(s, d);
  }
  if (d.code === 'WIP')
    requireProductionCostApproval(
      s,
      d,
      s.costRuns.find(r => r.id === d.costReview?.run)
    );
  requireProductionRoute(s, d);
  requireDocumentResourceReferences(s, d, {executing: true});
  if (d.code === 'EQ') requireCleaningRequirement(s, d);
  if (d.code === 'MRB') requireContainment(s, d, {executing: true});
  if (d.code === 'VOUCH') requireVoucherAuxiliary(s, d);
  if (d.code === 'COUNT')
    ensure(
      d.fields.差异原因 === d.snapshot?.fields?.差异原因 &&
        JSON.stringify(d.lines.map(line => [line.id, line.batch, line.actual, line.reason])) ===
          JSON.stringify((d.snapshot?.lines || []).map(line => [line.id, line.batch, line.actual, line.reason])),
      '盘点实盘数量或差异说明已偏离审批快照，须退回重审'
    );
  if (d.code === 'RD') validateResearchReferences(s, d);
  if (d.code === 'PO')
    ensure(d.orderDispatch?.status === '供方已确认', '采购订单须先发送批准版本并登记供方一致确认，才能建立到货计划');
  if (['SRC', 'CTR', 'PO', 'SO'].includes(d.code)) requirePartnerTradeScope(s, d);
  if (d.code === 'SHIP') requireShipmentUseQualification(s, d);
  if (hasCommercialConfigurationContract(d) && ['PRC', 'SRC', 'PO', 'SO'].includes(d.code)) requirePricePolicy(s, d);
  if (hasCommercialConfigurationContract(d) && d.code === 'CTR') requireOutsourcingContract(s, d);
  if (hasCommercialConfigurationContract(d) && d.code === 'OUT') requireOutsourcingTerms(s, d);
  if (approvedAmountFields[d.code]) requireApprovedAmounts(d);
  validate(d, m, true);
  const result = execute(s, modules, d, values, user);
  // WP-FIX PUR-04: an invoice's budget actual follows the payable it forms (reconcilePurchaseBudget after the command).
  if (d.code === 'FA' && d.budgetContractVersion === 1) actualizeBudgetOnExecute(s, d, user);
  propagatePartnerReference(s, d);
  d.result = result;
  if (d.code === 'MD') {
    ensure(!d.materialImpactAssessment, '该物料发布版本已生成影响清单');
    const assessment = materialImpactAssessmentContract(s, d.id, s.accessDate || d.date);
    d.materialImpactAssessment = assessment;
  }
  if (d.code === 'TRACE') openRecallScope(s, d, user); // F-TRACE-N04: containment is in force; the scope awaits approval
  if (d.code === 'QC' && d.sampleRequest) recordRetestResult(s, d, user); // F-SAMPLE-N05/N06
  if (d.code === 'PKG') Object.assign(d, packageProgress(s, d));
  if (d.code === 'WARN') d.execution = '规则版本已生效'; // F-PKG-N05 / F-WARN-N05: progress after the issue or enabling
  if (['RCV', 'SHIP'].includes(d.code) && d.source) {
    d.sourceLines = d.lines.map(l => ({source: d.source, line: l.sourceLine || l.id, qty: Number(l.qty)}));
    const parent = s.docs[d.source];
    if (parent && remaining(s, parent).some(l => l.remaining > 0)) {
      parent.status = '已批准';
      parent.execution = '部分转单';
      parent.version++;
    }
  }
}
