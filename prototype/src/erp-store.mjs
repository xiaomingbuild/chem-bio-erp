import {
  hasComplianceContract,
  compliancePublishedFields,
  previewDocumentCompliance,
  requireComplianceSourceAccess
} from './domain/compliance-configuration.mjs';
import {captureShipmentUseQualification, previewPartnerTradeScope} from './domain/partner-trade-scope.mjs';
import {requireProductionRoute, hasProductionRouteContract, routeForPlan} from './domain/production-route.mjs';
import {captureVoucherAuxiliary, requireVoucherAuxiliary} from './domain/voucher-auxiliary.mjs';
import {publishDemoResourceFit} from './domain/demo-resource-fit.mjs';
import {
  saveResourcePreview,
  resolveResourceReference,
  requireResourceReference,
  requireDocumentResourceReferences
} from './domain/resource-references.mjs';
import {saveMaterialReferencePreview} from './domain/material-coding.mjs';
import {requireContainment, beginContainedReturn} from './domain/quality-containment.mjs';
import {initializeStateCollections, completeSeedState} from './state/registry.mjs';
import {amount} from './domain/context.mjs';
import {approvedAmountFields} from './domain/document-edit.mjs';
import {baseQty} from './domain/context.mjs';
import {checkClosePeriod} from './domain/context.mjs';
import {clone} from './domain/context.mjs';
import {configuredPurchaseLocations} from './domain/document-model.mjs';
import {create} from './domain/document-create.mjs';
import {currentAccountVersion} from './domain/document-model.mjs';
import {date} from './domain/context.mjs';
import {defaultPurchaseLocation} from './domain/document-model.mjs';
import {defaultValues} from './domain/document-model.mjs';
import {delegationActive} from './domain/context.mjs';
import {derived} from './domain/document-create.mjs';
import {editable} from './domain/document-edit.mjs';
import {effectiveUser} from './domain/context.mjs';
import {ensure} from './domain/context.mjs';
import {executionKeys} from './domain/document-edit.mjs';
import {foreignAmount} from './domain/context.mjs';
import {headers} from './domain/document-model.mjs';
import {isPrepayment} from './domain/context.mjs';
import {lineDefaults} from './domain/document-model.mjs';
import {log} from './domain/context.mjs';
import {makeDoc} from './domain/document-model.mjs';
import {money} from './domain/context.mjs';
import {numericField} from './domain/document-model.mjs';
import {options} from './domain/document-model.mjs';
import {org} from './domain/context.mjs';
import {prepaymentRoom} from './domain/context.mjs';
import {q} from './domain/context.mjs';
import {rate} from './domain/context.mjs';
import {refreshOrderGuarantee} from './domain/order-state.mjs';
import {markRecallShipments} from './domain/shipment-gate.mjs';
import {refreshPurchaseSource} from './domain/order-state.mjs';
import {remaining} from './domain/order-state.mjs';
import {requireApprovedAmounts} from './domain/document-edit.mjs';
import {requireProductionApprovalSnapshot} from './domain/document-edit.mjs';
import {requireSettlementSnapshot} from './domain/document-edit.mjs';
import {reserve} from './domain/order-state.mjs';
import {
  recordShipmentGuarantee,
  requireNoOverdueReceivable,
  shipmentTaskGuarantee,
  shipmentTasks
} from './domain/sales-credit.mjs';
import {goodsInTransitAccount, recordGoodsIssued} from './domain/sales-goods-in-transit.mjs';
import {reconcilePurchaseBudget} from './domain/budget.mjs';
import {sameApprovedValue} from './domain/document-edit.mjs';
import {save} from './domain/document-edit.mjs';
import {schema} from './domain/document-model.mjs';
import {shipmentWeighingBasis} from './domain/document-edit.mjs';
import {sum} from './domain/context.mjs';
import {users} from './domain/context.mjs';
import {applyReceiptIsolation, requireReceiptQualification} from './domain/receipt-qualification.mjs';
import {executionBaseQuantities} from './domain/weighing-control.mjs';
import {dispatchCommandAction} from './command/registry.mjs';
import {preflightCommand} from './command/preflight.mjs';
import {
  validateMasterIdentity,
  validateActiveMasters,
  captureTransport,
  requireCustomerAdmission
} from './domain/master-references.mjs';
import {materialMasterOptionalFields} from './domain/master-data-configuration.mjs';
import {nextBatchNumber} from './domain/batch-numbering.mjs'; // WP-FIX AUD-1-ui-e2e-5
import {applyDemoEvidence} from './domain/demo-evidence.mjs'; // WP-FIX CLOSE-ui-p2-5
import {
  capturePartnerReference,
  copyCustomerRestriction,
  copyPartnerReference,
  migratePartnerIdentity,
  partnerReferenceSnapshot,
  publishPartnerIdentity,
  recordCreditLimit,
  requirePartnerReference,
  sameCustomerRestriction
} from './domain/partner-identity.mjs';
import {
  validateSourcing,
  syncSourcingSource,
  reviewSourcing,
  requireSourcingReview,
  sourcingOrderLines,
  validateSourcedOrder,
  validateSourcedContract
} from './domain/sourcing.mjs';
import {confirmJoint, confirmLoss} from './domain/cost-adjustments.mjs';
import {dispatchTransfer} from './domain/transfers.mjs';
import {returnApprovedQualityStock} from './domain/purchase-adjustments.mjs';
import {
  validateInspection,
  requireInspectionResultSnapshot,
  validateRelease,
  requireReleaseSnapshot,
  validatePurchaseDisposition,
  purchaseDispositionSource,
  requireConcessionScope,
  inspectionLinePassed,
  inspectionResultInput,
  productionBatchMarket,
  inspectionDefinition as qualityInspectionDefinition
} from './domain/quality.mjs';
import {
  preparePreUnload,
  recordPreUnloadResult,
  decidePreUnload,
  consumePreUnload,
  preUnloadArrival
} from './domain/pre-unload.mjs';
import {orderQuantityLimit, orderChildren, orderReservedQuantity, orderEffectiveDate} from './domain/order-balance.mjs';
import {validateOrderFulfilment} from './domain/order-fulfilment.mjs';
import {
  activateContract,
  validateContract,
  validateOrderContract,
  contractRecord,
  contractOrderPatch,
  contractApprovalContent
} from './domain/contracts.mjs';
import {resolveUser, requireAccess, administratorDuty} from './domain/authorization.mjs';
import {
  recognizeRevenue,
  receiveSalesReturn,
  revenueApprovalBasis,
  requireRevenueApprovalBasis,
  validateSalesReturnSource,
  salesReturnPrices
} from './domain/sales.mjs';
// F-REC-N05/N07, F-PLAN-N01, F-EXPORT-N05/N06: production countersign and release impact, demand summary, export receipts.
import {requireRecipeCountersign, startRecipeImpact} from './domain/recipe-change.mjs';
import {
  summarizeDemand,
  demandRequest,
  demandAllocationsOf,
  validateDemandAllocations,
  demandPolicyNote
} from './domain/demand.mjs';
import {
  exportOrder,
  confirmExportDelivery,
  exportAdmission,
  requireExportAdmission,
  requireExportShipmentApproval
} from './domain/export-trade.mjs';
import {openingCompletionBalance} from './domain/opening-production.mjs';
import {releaseMrpReservations} from './domain/mrp.mjs';
import {registerAssets, depreciateAssets, nextDepreciationPeriod} from './domain/assets.mjs';
import {requireAllocationBasis} from './domain/allocation-basis.mjs';
import {closingChecks, financeAction, requireCloseCostVersions} from './domain/ledger.mjs';
// G-GAP-60: F-VAR-N01/N03/N05 variance analysis; F-CLOSE-N07, F-WIP-N01/N02, F-CREDIT-N02 system-written fields.
import {
  varianceCommands,
  varianceCommand,
  submitVariance,
  approveVariance,
  publishVariance
} from './domain/variance.mjs';
import {
  prepareCloseSubmission,
  prepareCreditSubmission,
  validateCreditTarget,
  recordWipTrial
} from './domain/finance-fields.mjs';
import {registerIncoming, allocateIncoming, clearIncoming, createPayment, paymentResult} from './domain/treasury.mjs';
import {
  issueMaterials,
  consumeMaterials,
  trialCost,
  confirmCost,
  costObjectStatus,
  productionRoutes,
  costInputs,
  materialReturnCount,
  costRunInUse,
  requireCostSource
} from './domain/production.mjs';
import {requireCompletionOutputClasses} from './domain/output-classification.mjs';
import {requireWorkOrderOpen} from './domain/work-order-lifecycle.mjs';
import {
  paymentSeparationCheck,
  receiptSeparationCheck,
  releaseSeparationCheck,
  requireInspectorBinding
} from './domain/post-authorization.mjs'; // WP-FIX F8b (Q13)
import {
  shipmentQualityDocuments,
  requireFefoChoice,
  requireLegacyShipmentAdmission,
  releaseCertificate,
  fefoOrder,
  qualityReleaseDutyCheck
} from './domain/stock-release-controls.mjs';
import {issueHeaderLocation} from './domain/page-business-rules.mjs'; // WP-FIX F7c UI-15
import {
  confirmInvoiceDocument,
  validateInvoiceLineIds,
  validateSupplierQualification,
  validateSettlementQualityRelease,
  settlementPricing
} from './domain/purchasing.mjs';
import {
  validatePurchaseCompliance,
  requireComplianceSnapshot,
  validateComplianceRuleSet,
  complianceStages
} from './domain/purchase-compliance.mjs';
import {
  validateReceiptMeasurement,
  requireReceiptMeasurementSnapshot,
  settlementDraftQuantity
} from './domain/receipt-measurement.mjs';
import {requireUnloadIsolation, applyUnloadIsolation, releaseUnloadIsolation} from './domain/unload-isolation.mjs';
import {continuousComparisons} from './domain/continuous-measurement.mjs';
// G-GAP-60 master-purchase: F-BP-N04, F-RM-N03/N06, F-PRC-N03/N04/N06, F-SUP-N04, F-CMP-N03, F-CUS-N03.
import {
  masterReviewTypes,
  reviewMasterData,
  requireMasterReview,
  validatePartnerSubmission
} from './domain/master-reviews.mjs';
import {
  validateResourceMeasurement,
  reviewResourceCalibration,
  requireResourceCalibrationReview,
  registerPublishedResource,
  equipmentResourceBlock
} from './domain/resources.mjs';
import {
  trialPriceTerms,
  requirePriceTrial,
  publishPriceVersion,
  validateOrderPriceReference,
  tierBoundaries
} from './domain/price-terms.mjs';
import {
  cents,
  quantity,
  lineAmount,
  periodOf,
  allocate,
  validDate,
  validDateTime,
  assertPeriod,
  journal,
  clearOperationFailure,
  validateAccountLines,
  requireThat
} from './domain/core.mjs';
import {poolShares, tailRecord} from './domain/cost-allocation.mjs';
import {releaseInventoryProvision} from './domain/inventory-impairment.mjs';
import {
  initializeDomain,
  snapshotUnits,
  physicalQuantity,
  captureDocumentTemplate,
  validateDocumentExtensions
} from './domain/configuration.mjs';
import {
  seedResearch,
  researchAgreementChoices,
  validateResearchReferences,
  validateRecipeTransfer,
  capturePlanRecipe,
  captureResearchSubmission,
  recordResearchReview,
  startResearchTransfer
} from './domain/research.mjs';
import {
  prepareStock,
  inventoryStatus,
  inventoryMove,
  holdStock,
  releaseStock,
  stockSnapshot,
  recordStockChanges,
  inheritBatchControls,
  activeRecallFor,
  placeUnderRecall
} from './domain/inventory.mjs';
import {validateMaterialHazard, requireInboundChecks} from './domain/hazard.mjs'; // F-HAZ-N01/N05
import {registerRetainedSample, recordRetestResult} from './domain/sample.mjs'; // F-SAMPLE-N02/N05
import {finishEdgeFacts} from './domain/finish-trace.mjs'; // WP-FIX AUD-1-quality-production-11
import {recallValueRecord} from './domain/recall-valuation.mjs'; // WP-FIX AUD-1-quality-production-12
import {changeoverWaits} from './domain/changeover-wait.mjs'; // WP-FIX CLOSE-qa11-config-1
import {
  validateTraceVersion,
  openRecallScope,
  recallControlCommands,
  recallCommand,
  requireRecallScope,
  requireRecallClosure,
  recallClosureFacts,
  recallProductionScope,
  rejudgeSplitLots
} from './domain/recall.mjs'; // F-TRACE-N01/N04/N05/N07
// G-GAP-60 production package: F-SEED, F-OUT, F-RECOV, F-ENV and F-PLAN-N06 domain rules.
import {initializeStrainBank, validateSeedRequest, executeSeedUse} from './domain/seed.mjs';
import {validateOutsourcingTask} from './domain/outsourcing.mjs';
import {validateRecoveryRequest, approvedReuse, recoveryQuantities} from './domain/material-recovery.mjs';
import {validateResidueDisposal, transferResidues} from './domain/residues.mjs';
import {decidePlanPreparation} from './domain/plan-preparation.mjs';
import {
  validateWarningRule,
  submitWarningRule,
  enableWarningRule,
  requireNoExpiryExtension
} from './domain/warnings.mjs';
import {
  packageSources,
  packageLinesWithIdentity,
  validatePackageIssue,
  packageCheck,
  issuePackages,
  packageProgress
} from './domain/packages.mjs';
import {
  saveCleaningPreview,
  requireCleaningRequirement,
  validateCleaningActualContract,
  requireCleaningReleaseForPlan
} from './domain/cleaning-standard.mjs';
// G-GAP-60 F-TANK-N01/N02/N03/N06, F-3PL-N01/N02/N05/N06, F-COUNT-N02/N06, F-STK-N02
import {
  submitTankMeasurement,
  approveTankRoute,
  executeTankTransfer,
  tankReviewReplay,
  reviewTankMeasurement
} from './domain/tank.mjs';
import {
  externalReceiptSource,
  validateExternalReceipt,
  executeExternalReceipt,
  externalReconciliationReplay,
  reconcileExternalStock,
  followExternalCount
} from './domain/third-party-storage.mjs';
import {
  countMethods,
  applyInventoryDraft,
  stockControlScope,
  captureCountMethod,
  releaseCountFreeze,
  requireFrozenCountUnchanged,
  countDifferenceSummary,
  allocateCountExcess,
  countExcessAccount
} from './domain/inventory-controls.mjs';
// WP-04 R4a: helpers moved out of this file; the export lists below re-export the moved names.
import {financeWithdrawCodes, physicalWithdrawable, commitmentWithdrawable} from './domain/withdrawal.mjs';
import {
  validateWeighingEntry,
  requireWeighingReview,
  validateProcessEntry,
  requireProcessReview
} from './domain/weighing-review.mjs';
import {batch, usable, takeValue, move, addBatch} from './domain/stock-movement.mjs';
import {createSeedRequestFromPlan} from './domain/plan-handoff.mjs';
import {
  validatePurchaseLocations,
  returnCountTarget,
  issueReceiptBasis,
  validateInspectionSequence,
  validateStockControlRequest,
  validatePurchaseRequestBalance,
  validateAuthorization
} from './domain/execution-checks.mjs';
import {
  finishSourceAllocations,
  validateFinishSourceAllocations,
  addVoucher,
  allocationSource,
  releaseCancelledSources,
  replaceQualityTask,
  wipParameters
} from './domain/execution-helpers.mjs';
import {optionalHeaderFields, requiredExecutionFields, fieldPrecision} from './domain/document-fields.mjs';
import {ensureNotApprover, cutoffPermission, invariants, trace, recordError} from './command/store-guards.mjs';
const KEY = 'cb-erp-v3';

const pickOptions = {
  priceBasis: ['含税', '不含税'],
  item: [.../* @__PURE__ */ new Set([...options['物料'], ...options['产品']])],
  unit: ['kg', 't', '袋'],
  outputClass: ['主产品', '联产品', '副产品'],
  supplier: options['供应商'],
  customer: options['客户'],
  account: [
    '1403 原材料',
    '2202 应付账款',
    '1002 银行存款',
    '1122 应收账款',
    '6001 主营业务收入',
    '5001 生产成本',
    '1405 库存商品',
    '6602 管理费用'
  ],
  location: ['原料库 A-01', '待检区 A-02', '成品库 C-02', '储罐区 T-01']
};
pickOptions.packageSource = packageSources; // F-PKG-N02: each line names whether the container is new or reused after cleaning

Object.assign(defaultValues, {
  '适用客户': '华北食品配料有限公司',
  '项目': '生物多糖A工艺优化',
  '研发方式': '合作研发',
  '权属协议': '技术合作协议2026-01',
  '试验版本': 'V1',
  '转移包': '工艺转移包V1',
  '需求来源': '销售预测2026-10',
  '定标理由': '质量与交期符合采购要求',
  '质价条款': '按检验含量折算结算价',
  '交付说明': '随货提供批次检验报告',
  '样品报告': '供应商样品报告2026-01',
  '业务方向': '采购',
  '许可编号': '',
  '适用市场': '国内',
  '审核结论': '符合采购要求',
  '发票号': 'FP20260925',
  '银行指令': 'FK20260925',
  '罐组': '原料储罐组',
  '预警类型': '安全库存',
  '范围': '原料库',
  '责任人': '陈敏',
  '包装物': '25kg包装袋',
  '保管方': '示例物流仓储有限公司',
  '库区': '原料库',
  '危险属性': '普通原料',
  '人员资格': '仓储作业授权2026',
  '批记录': '生产批记录20260925',
  '偏差结案': '无未结偏差',
  '留样编号': 'LY20260925',
  '父批': 'JZ20260901',
  '装置': '生物多糖A发酵线',
  '受托方': '江南生物材料有限公司',
  '发出批次': 'RM20260901',
  '回收物料': '回收溶液',
  '目标路线': '原路线回用',
  '残余物名称': '发酵残渣',
  '暂存位置': '环保暂存区',
  '接收方': '示例环保服务有限公司',
  '银行流水': 'YH20260925',
  '车次': '',
  '处理方式': '退回待检',
  '目的市场': '东南亚',
  '报关单': '',
  '提单': '',
  '成本对象': '生物多糖A生产',
  '联合批': 'LP20260925',
  '产品族': '发酵多糖',
  '成本版本': 'V1',
  '互斥职责': '经办与审核分离',
  '来源系统': 'ERP',
  '对象': '采购订单',
  '责任岗位': '采购员',
  '结果状态': '已恢复',
  '批次号': 'QC20260925',
  '清洗证据': '清洗验收20260925',
  '转运证据': '环保交接20260925',
  '原始证据': '检验原始记录20260925',
  '卸货检验': '未检'
});
defaultValues['费用来源类型'] = '批准预估';
// F-SHIP-N02 / F-EXPORT-N05: 车次, 报关单 and 提单 above start empty: no demo plate or receipt number is prefilled.
for (const k of [
  '请购来源',
  '采购订单',
  '收货单',
  '实收单',
  '结算版本',
  '来源单',
  '工单',
  '来源批',
  '原发出单',
  '订单',
  '销售订单',
  '原发货单',
  '来源事件',
  '处置单',
  '原指令'
])
  defaultValues[k] = '';
// G-GAP-60 master-purchase: line choices without a default and fields the user enters with no preset value
// (F-PRC-N03 tier convention and deduction cap, F-CMP-N03 check stage, F-RM-N03 capacity unit, F-BP-N02/N04, F-PRC-N06).
Object.assign(pickOptions, {tierBoundary: tierBoundaries, checkStage: complianceStages});
Object.assign(defaultValues, {
  容量单位: '',
  扣减上限: '',
  价目版本: '',
  适用品种: '',
  运输资格编号: '',
  运输资格有效日期: ''
});
options['classification'] = ['联产品', '副产品'];
options['生产路线'] = productionRoutes.map(r => r.key);
options['路线模板'] = ['发酵工艺', ...productionRoutes.filter(r => r.key !== '发酵制造').map(r => r.key)];
options['合同方向'] = ['采购', '销售'];
options['额度控制'] = ['数量', '金额', '数量及金额'];
options['研发方式'] = ['合作研发', '自主研发'];
Object.assign(defaultValues, {
  合同版本: '',
  合同方向: '采购',
  合同名称: '原料采购框架协议（演练）',
  额度控制: '数量及金额',
  到期日: '2027-09-30',
  变更依据: ''
});
defaultValues['生产路线'] = '发酵制造';
// WP-FIX AUD-1-sales-finance-cost-13: no default using department (it decides the depreciation account); the user selects it.
Object.assign(defaultValues, {
  '磅单来源': '外部地磅回执（原型记录）',
  '磅单号': 'WB-20260925-001',
  '地磅编号': 'SCALE-01',
  '毛重时间': '2026-09-25T08:00',
  '皮重时间': '2026-09-25T09:00'
});
Object.assign(defaultValues, {
  '检验结果来源': 'LIMS结果引用（原型记录）',
  'LIMS检验单号': 'LIMS-20260925-001',
  '取样人': '陈敏',
  '取样时间': '2026-09-25T10:00',
  '检验人': '李涛',
  '检验完成时间': '2026-09-25T14:00',
  '报告附件': 'LIMS检验报告-20260925.pdf',
  '报告版本': 1,
  '定级结果': '食品级',
  '留样编号': 'LY20260925'
});
defaultValues['加工完工程度'] = 0.5;
// G-GAP-60: no default trustee, recovery identity, route, residue destination or qualification (F-OUT-N01, F-RECOV-N01, F-ENV-N03).
Object.assign(defaultValues, {
  受托方: '',
  委外工序: '',
  工艺依据: '',
  回收物料: '',
  来源工序: '',
  浓度类型: '',
  目标路线: '',
  去向: '',
  接收资格编号: '',
  接收资格有效期: ''
});
defaultValues['范围起点'] = 0;
// F-HAZ-N01 / F-SAMPLE-N03: optional, user-entered; an empty value means no confirmed hazard class or legal retention.
const optionalEntryFields = ['危险属性分类', '危险分类依据', '危险分类生效日期', '法定留存截止日期', '法定留存依据'];
for (const k of optionalEntryFields) defaultValues[k] = '';
// F-WARN-N01 / F-PKG-N01: warning thresholds, scope and owner and the container deposit, rent basis and refund method are
// entered by the user — the flow forbids enterprise defaults (「阈值由业务确认；不默认企业制度」).
Object.assign(defaultValues, {
  预警类型: '',
  范围: '',
  责任人: '',
  使用范围: '',
  押金金额: '',
  计租依据: '',
  退还方式: '',
  押金到账流水: ''
});
// F-COUNT-N02/N06, F-TANK-N02, F-3PL-N01: no policy value or enterprise custodian is defaulted; 盘点方式 offers 快照 first.
options['盘点方式'] = countMethods;
Object.assign(defaultValues, {
  发货量: '',
  罐增量: '',
  同期出罐: '',
  让步范围: '',
  限定对象: '',
  盘点方式: '快照',
  快照时点: '',
  定额损耗: '',
  计量主源: '',
  修正方法及版本: '',
  回执类型: '',
  保管方: '',
  回执编号: '',
  来源凭证: '',
  回执来源: externalReceiptSource
});
options['让步范围'] = ['客户', '用途', '产品', '工单']; // WP-FIX PUR-12: a concession is limited to a customer, a use, a product or one work order

function createInitialState(modules) {
  const s = {
    schema: 2,
    revision: 0,
    docs: {},
    events: [],
    batches: [
      {
        id: 'RM20260901',
        item: '葡萄糖',
        qty: 500,
        unit: 'kg',
        location: '原料库 A-01',
        org,
        quality: '已放行',
        freeze: 0,
        cost: 1e6,
        account: '1403 原材料',
        reportVersion: 1,
        inspection: 'OPENING-QC-RM20260901',
        inspectionExternalId: 'OPENING-LIMS-RM20260901'
      },
      {
        id: 'FG20260901',
        item: '生物多糖A',
        qty: 200,
        unit: 'kg',
        location: '成品库 C-02',
        org,
        quality: '已放行',
        purpose: '食品配料',
        freeze: 0,
        cost: 3e5,
        account: '1405 库存商品',
        reportVersion: 1,
        inspection: 'OPENING-QC-FG20260901',
        inspectionExternalId: 'OPENING-LIMS-FG20260901'
      }
    ],
    moves: [],
    estimates: [],
    payables: [],
    receivables: [],
    funds: [],
    allocations: [],
    vouchers: [],
    reservations: [],
    genealogy: [{from: 'RM20260901', to: 'FG20260901', qty: 200, source: '期初结转'}],
    creditLimits: {'华北食品配料有限公司': 1e7, '华东生物科技有限公司': 1e7},
    workOrders: {},
    costs: [],
    periods: {'2026-09': {quantity: false, cost: false, closed: false}},
    published: [],
    receipts: [],
    effects: [],
    equipment: [
      {id: '发酵罐 T-01', clean: true, state: '可预约'},
      {id: '发酵罐 T-02', clean: false, state: '待清洗'}
    ],
    recalls: []
  };
  initializeStateCollections(s);
  for (const m of modules) {
    const d = makeDoc(s, m, users[0]);
    // F-10: only explicit seed examples carry simulated completed checks; manual rows stay unchecked.
    if (['checks', 'maintenance'].includes(m.kind))
      d.lines.forEach(line => {
        line.pass = true;
      });
    if (m.kind === 'documents')
      d.lines.forEach(line => {
        line.received = true;
      });
    if (m.code === 'RD') d.lines[0].result = '小试产出率75%，已核对原始记录，提交技术转移评审';
    // WP-FIX UI-05: the demo disposition draft names a SIM concession with its reason and risk basis; the restricted customer and
    // the safety conclusion stay empty, so it cannot be submitted until the quality officer enters them (QA-01).
    if (m.code === 'MRB')
      Object.assign(d.fields, {
        处置方式: '让步',
        原因: 'SIM-演示：含量偏差',
        风险依据: 'SIM-演示：偏差调查与风险评估记录'
      });
    // WP-FIX MD-03 / MD-01 (Q01/Q08): the demo material draft selects the SIM class FOOD explicitly (no code default), and
    // the demo price list states its SIM price unit.
    if (m.code === 'MD') Object.assign(d.fields, {存货分类: 'FOOD', 产品族: ''}); // 产品族 is not taken from the VAR default 发酵多糖
    if (m.code === 'PRC') d.fields['计价单位'] = 'kg';
    // WP-FIX AUD-1-sales-finance-cost-13 (CST-06, §12.5 FA-04): the demo asset draft names its using department (the SIM
    // department record FERMENT); new asset documents have no default department.
    if (m.code === 'FA') d.fields['使用部门'] = '发酵车间';
    // WP-FIX QA-03 (F2 review r1): the demo opening recipe baseline states its 基准产量 (the same SIM demo value as the demo
    // recipe REC), so a weighing scales the recipe to the order instead of reading its lines 1:1.
    if (m.code === 'PLAN') {
      d.fields['配方版本'] = '期初已核对配方基线';
      d.legacyRecipeBaseline = {plan: d.id};
      d.recipeSnapshot = {
        source: '期初已核对配方基线',
        version: '演示期初',
        fields: {产品: d.fields['产品'], 路线模板: d.fields['路线模板'], 基准产量: defaultValues['基准产量']},
        lines: [lineDefaults('recipe')]
      };
    }
    s.docs[d.id] = d;
  }
  for (const [code, fields] of [
    ...options['供应商'].map(name => ['BP', {'主体名称': name, '角色标签': '供应商'}]),
    ...options['客户'].map(name => ['BP', {'主体名称': name, '角色标签': '客户'}]),
    ...options['物料'].map(name => ['MD', {'产品': name}])
  ]) {
    const m = modules.find(m2 => m2.code === code),
      d = makeDoc(s, m, users[4]);
    d.fields = {...d.fields, ...fields};
    if (code === 'BP') d.fields['适用品种'] = 'SIM-演练适用品种（待企业确认）'; // F-BP-N02: seeded partners carry their applicable scope
    if (code === 'BP')
      d.fields['信用代码'] = {
        '东海原料供应有限公司': '91610000MA00123455',
        '江南生物材料有限公司': '91610000MA00123456',
        '华北食品配料有限公司': '91610000MA00123457',
        '华东生物科技有限公司': '91610000MA00123458'
      }[fields['主体名称']];
    if (code === 'MD')
      Object.assign(d.fields, {
        存货分类: 'FOOD',
        产品族: '',
        监管类别: '非管制',
        监管分类依据: 'SIM-演练物料监管分类基线，非企业正式政策',
        监管生效日期: '2026-09-25'
      }); // WP-FIX MD-03: SIM class selected explicitly
    d.status = '已完成';
    d.approval = '已批准';
    d.execution = '已执行';
    d.result = '有效档案';
    s.docs[d.id] = d;
    publish(s, d);
  }
  const seededMaterials = s.published.filter(row => row.code === 'MD' && row.status === '有效');
  for (const partner of Object.values(s.docs).filter(row => row.code === 'BP' && row.status === '已完成')) {
    partner.partnerTradeContractVersion = 1;
    const attachment = {
      id: `SIM-TRADE-${partner.id}`,
      version: 1,
      org: partner.org,
      document: partner.id,
      name: `SIM-客商范围依据-${partner.id}.txt`,
      size: 3,
      data: 'data:text/plain;base64,U0lN',
      scope: '客商产品用途范围'
    };
    partner.attachments = [attachment];
    partner.partnerTradeScope = {
      contractVersion: 1,
      version: 1,
      previous: null,
      rows: seededMaterials.map((material, index) => ({
        id: `R${index + 1}`,
        material: {
          id: material.materialIdentity || material.source,
          source: material.source,
          version: material.materialVersion || 1
        },
        use: material.fields['用途'],
        market: material.fields['目标市场'] || '国内',
        effective: '2026-09-25',
        until: partner.fields['证照有效期'],
        evidence: `SIM-演练客商范围依据-${partner.id}-${material.source}`,
        attachment: {id: attachment.id, version: attachment.version}
      }))
    };
    partner.snapshot = {
      fields: clone(partner.fields),
      lines: clone(partner.lines),
      attachments: clone(partner.attachments),
      date: partner.date,
      version: partner.version,
      partnerTradeScope: clone(partner.partnerTradeScope)
    };
    partner.masterReview = {
      type: 'reviewPartnerQualification',
      reviewer: users[1].id,
      reviewerName: users[1].name,
      version: partner.version,
      on: partner.date,
      snapshot: clone(partner.snapshot),
      lines: [
        {line: 'business', decision: '适用', evidence: 'SIM-独立核对经营资格'},
        ...partner.partnerTradeScope.rows.map(row => ({
          line: 'trade:' + row.id,
          decision: '适用',
          evidence: 'SIM-逐项核对客商产品用途范围'
        }))
      ]
    };
    const published = s.published.find(row => row.code === 'BP' && row.source === partner.id);
    published.partnerTradeScope = clone(partner.partnerTradeScope);
    published.review = clone(partner.masterReview);
  }
  const supplierModule = modules.find(module => module.code === 'SUP');
  for (const supplier of options['供应商']) {
    const d = makeDoc(s, supplierModule, users[4]);
    d.fields = {
      ...d.fields,
      供应商: supplier,
      信用代码: {'东海原料供应有限公司': '91610000MA00123455', '江南生物材料有限公司': '91610000MA00123456'}[supplier],
      证照有效期: '2027-12-31',
      评价期间: '2026-09',
      样品报告: `SIM-样品验证-${supplier}`,
      评价依据: 'SIM-演练准入评审记录'
    };
    d.lines = options['物料'].map((item, index) => ({
      id: `L${index + 1}`,
      name: '适用物料资质',
      number: `SIM-${supplier}-Q${index + 1}`,
      valid: '2027-12-31',
      scope: item
    }));
    d.status = '已完成';
    d.approval = '已批准';
    d.execution = '已执行';
    d.result = '演练样例：已准入';
    s.docs[d.id] = d;
    publish(s, d);
  }
  const customerModule = modules.find(module => module.code === 'CUS');
  for (const customer of options['客户']) {
    const d = makeDoc(s, customerModule, users[4]);
    d.fields = {
      ...d.fields,
      客户: customer,
      产品用途: '食品配料',
      目标市场: '国内',
      有效期: '2027-12-31',
      评估依据: `SIM-演练客户准入-${customer}`
    };
    d.status = '已完成';
    d.approval = '已批准';
    d.execution = '已执行';
    d.result = '演练样例：已准入';
    s.docs[d.id] = d;
    publish(s, d);
  }
  // Seed drafts created before partners were published take their partner's credit code.
  for (const d of Object.values(s.docs).filter(d => d.code === 'SUP' && d.status === '草稿')) {
    const candidates = s.published.filter(
        p =>
          p.code === 'BP' &&
          p.org === d.org &&
          p.status === '有效' &&
          p.fields['主体名称'] === d.fields['供应商'] &&
          (!p.fields?.['角色标签'] || p.fields['角色标签'] === '供应商')
      ),
      identities = new Set(candidates.map(p => p.partnerId || p.source));
    if (identities.size === 1) d.fields['信用代码'] = candidates.at(-1).fields['信用代码'];
  }
  // CFG03: only newly generated SIM examples use the real resource and configuration lifecycle.
  const resourceModule = modules.find(module => module.code === 'RM'),
    simResourceIds = [];
  const examples = [
    ...s.equipment.map(tank => ({name: tank.id, type: '储罐', capacity: 10000, material: '生物多糖A、生物多糖B'})),
    ...['SIM-SCALE-01', 'SIM-SCALE-OUT-01'].map(name => ({
      name,
      type: '器具',
      capacity: 60000,
      material: '演练收发物料'
    }))
  ];
  if (resourceModule)
    for (const example of examples) {
      const d = makeDoc(s, resourceModule, users[0]);
      d.resourceContractVersion = 1;
      d.resourceIdentity = d.id;
      d.resourceVersion = 1;
      d.fields = {
        ...d.fields,
        资源名称: example.name,
        资源类型: example.type,
        容积: example.capacity,
        有效容量: example.capacity,
        容量维度: '质量',
        容量单位: 'kg',
        允许物料: example.material,
        资源规格: 'SIM-演练资源规格',
        规格依据: 'SIM-演练额定与有效容量证据',
        资料属性: '演示资料',
        证书版本: 'SIM-CERT-V1',
        生效日期: d.date,
        检定有效期: '2027-12-31',
        检定证书号: `SIM-CERT-${example.name}`,
        标定版本: 'SIM-CAL-V1'
      };
      d.lines = [
        {
          id: 'L1',
          name: example.name,
          capacity: example.capacity,
          effectiveCapacity: example.capacity,
          material: example.material,
          clean: 'SIM-另按实际清洗验收'
        }
      ];
      s.docs[d.id] = d;
      simResourceIds.push(d.id);
    }
  initializeDomain(s);
  seedResearch(s);
  initializeStrainBank(s);
  s.batches.forEach(b => prepareStock(s, b));
  migratePartnerIdentity(s);
  applyDemoEvidence(s, defaultValues); // WP-FIX CLOSE-ui-p2-5 (UI-05): demo evidence fields take the SIM demoEvidence record text
  return publishDemoResourceFit(completeSeedState(s), modules, simResourceIds, {command, users});
}

function createMaterialReturnDisposition(state, modules, returnId, user) {
  const row = (state.materialReturns || []).find(item => item.id === returnId);
  ensure(row, '退料记录不存在');
  user = requireAccess(state, user, 'create', row, 'MRB');
  const existing =
    Object.values(state.docs).find(
      d => d.code === 'MRB' && d.materialReturn === row.id && !['已取消', '已作废', '已完成'].includes(d.status)
    ) || (row.status === '已处置' ? state.docs[row.disposition?.document] : null);
  if (existing) return {s: state, id: existing.id, existing: true};
  ensure(
    row.status === '不合格待处置' && row.review?.decision === '不合格',
    '只有独立质量复核判定不合格的退料可发起处置'
  );
  const count = materialReturnCount(state, row);
  ensure(count.matched && count.expected > 0, '退料批数量与已批准盘点差异未核对，不能发起处置');
  const dispositionDate = [
    row.review.date,
    ...(row.countAdjustments || []).map(event => event.date),
    ...(row.dispositions || []).map(event => event.date)
  ]
    .sort()
    .at(-1);
  const draft = create(state, modules, 'MRB', user);
  delete draft.s.docs[draft.id].containmentContractVersion; // Automated return disposition keeps its original isolation chain.
  draft.s.docs[draft.id].materialReturn = row.id;
  const s = save(
    draft.s,
    modules,
    draft.id,
    {
      fields: {
        业务日期: dispositionDate,
        批次: row.batch,
        处置数量: count.expected,
        处置方式: '',
        原因: '线边退料 ' + row.id + ' 经独立质量复核判定不合格；请补充处置方式与风险依据'
      },
      lines: [{id: 'L1', batch: row.batch, qty: count.expected, method: '', reason: row.review.reason}]
    },
    user
  );
  const d = s.docs[draft.id];
  d.materialReturn = row.id;
  d.source = row.id;
  d.sourceSnapshot = {
    return: row.id,
    issue: row.issue,
    issueLine: row.issueLine,
    materialLot: row.materialLot,
    originBatch: row.originBatch,
    batch: row.batch,
    qty: row.qty,
    countDelta: count.countDelta,
    countAdjustments: clone(row.countAdjustments || []),
    priorDisposedQty: count.disposedQty,
    availableQty: count.expected,
    dispositionQty: count.expected,
    review: clone(row.review)
  };
  log(s, d, user, '承接线边退料', row.id + ' → ' + row.batch);
  return {s, id: d.id, existing: false};
}
function createRecipeFromTransfer(state, modules, transferId, user) {
  const transfer = state.researchTransfers?.find(r => r.id === transferId);
  ensure(transfer?.status === '已批准', '技术转移评审未全部通过，不能建立商业配方');
  requireAccess(state, user, 'read', transfer, 'RD');
  if (transfer.recipe) {
    const existing = state.docs[transfer.recipe];
    if (existing && existing.status !== '已取消') return {s: state, id: existing.id};
  }
  const source = state.docs[transfer.project];
  ensure(source?.code === 'RD' && source.org === transfer.org, '技术转移来源项目无效');
  const result = create(state, modules, 'REC', user),
    s = result.s,
    d = s.docs[result.id],
    linked = s.researchTransfers.find(r => r.id === transferId);
  d.org = source.org;
  d.date = s.accessDate || transfer.created;
  d.source = source.id;
  d.sourceTransfer = transferId;
  d.sourcePlan = transfer.plan;
  d.sourceTrial = transfer.trial;
  d.sourceSnapshot = {
    plan: transfer.plan,
    trial: transfer.trial,
    agreement: clone(transfer.agreement),
    stage: clone(transfer.stage),
    planSnapshot: clone(transfer.planSnapshot),
    trialSnapshot: clone(transfer.trialSnapshot)
  };
  d.fields['产品'] = source.fields['产品'];
  d.fields['配方版本'] =
    'V' + Object.values(s.docs).filter(r => r.code === 'REC' && r.fields['产品'] === d.fields['产品']).length;
  d.recipeVersion = d.fields['配方版本'];
  d.lines = [];
  linked.recipe = d.id;
  linked.recipeHistory ||= [];
  linked.recipeHistory.push({action: '建立配方草稿', recipe: d.id, user: user.id});
  log(s, d, user, '承接技术转移', transferId);
  s.revision++;
  return result;
}
function createEquipmentPreparationFromPlan(state, modules, planId, user) {
  const plan = state.docs[planId],
    equipment = state.equipment.find(row => row.id === plan?.fields['设备']);
  ensure(plan?.code === 'PLAN' && plan.status === '已批准', '只有已批准的生产计划可以发起设备清洗验收');
  requireAccess(state, user, 'read', plan, 'PLAN');
  requireAccess(state, user, 'read', {...plan, code: 'EQ'}, 'EQ');
  ensure(
    equipment &&
      (plan.cleaningContractVersion === 1 ||
        !equipment.clean ||
        (equipment.lastClean && !equipment.lastClean.reviewedAt)),
    '该设备无需清洗验收或设备不存在'
  );
  const existing = Object.values(state.docs).find(
    row =>
      row.code === 'EQ' &&
      row.source === planId &&
      !['已完成', '已取消', '已失效'].includes(row.status) &&
      (row.sourceSnapshot?.useRevision || 0) === (equipment.useRevision || 0)
  );
  if (existing) return {s: state, id: existing.id};
  const result = create(state, modules, 'EQ', user),
    s = result.s,
    d = s.docs[result.id];
  if (equipment.clean && !equipment.lastClean.reviewedAt) {
    const pending = s.equipment.find(row => row.id === equipment.id);
    pending.clean = false;
    pending.state = '待清洗';
  }
  d.org = plan.org;
  d.date = plan.date;
  d.source = plan.id;
  d.sourceSnapshot = {
    plan: plan.id,
    version: plan.version,
    equipment: equipment.id,
    plannedStart: plan.fields['开始时间'],
    useRevision: equipment.useRevision || 0
  };
  if (plan.cleaningContractVersion === 1) d.cleaningContractVersion = 1;
  else delete d.cleaningContractVersion;
  d.fields['设备'] = equipment.id;
  d.fields['工单'] = plan.id;
  d.lines = [{...lineDefaults('maintenance'), pass: false, result: '待验收', operator: ''}];
  saveResourcePreview(s, d);
  saveCleaningPreview(s, d);
  log(s, d, user, '承接生产计划设备清洗', plan.id);
  s.revision++;
  return result;
}
// F-PLAN-N01: the planner turns a demand summary into a plan draft that keeps its sales-order and forecast shares.
export function createPlanFromDemand(state, modules, payload, user) {
  user = effectiveUser(state, user);
  const requestId = String(payload.requestId || '').trim();
  ensure(requestId, '需求汇总缺少本次办理标识');
  const fingerprint = JSON.stringify(demandRequest(payload)),
    existing = Object.values(state.docs).find(d => d.code === 'PLAN' && d.demandSnapshot?.requestId === requestId);
  if (existing) {
    ensure(existing.demandSnapshot.fingerprint === fingerprint, '同一需求汇总标识对应不同内容');
    return {s: state, id: existing.id, existing: true};
  }
  requireAccess(state, user, 'read', null, 'SO');
  const summary = summarizeDemand(state, {...payload, org: state.organization || user.scope || org});
  const result = create(state, modules, 'PLAN', user),
    s = result.s,
    d = s.docs[result.id],
    number = 'DMD-' + d.id;
  Object.assign(d.fields, {产品: summary.product, 需求来源: number, 计划数量: summary.net});
  d.demandAllocations = demandAllocationsOf(summary);
  d.demandSnapshot = {
    number,
    requestId,
    fingerprint,
    product: summary.product,
    from: summary.from,
    to: summary.to,
    firm: summary.firm,
    forecast: summary.forecast,
    firmQty: summary.firmQty,
    forecastQty: summary.forecastQty,
    countedQty: summary.countedQty,
    net: summary.net,
    createdBy: user.id,
    createdOn: s.accessDate || d.date,
    policy: demandPolicyNote
  };
  saveMaterialReferencePreview(s, d);
  saveResourcePreview(s, d);
  log(s, d, user, '需求汇总建立计划草稿', number + ' · 净需求 ' + summary.net + ' kg');
  return result;
}

const budgetWithdrawable = (d, s) =>
  d.budgetContractVersion === 1 &&
  ['PR', 'PO', 'FA'].includes(d.code) &&
  !d.orderDispatch &&
  Object.values(d.transferRequests || {}).every(request => s?.docs?.[request.child]?.status === '已取消');
function cancellable(d, s) {
  return (
    editable(d) ||
    (([...['PLAN', 'ISS', 'EXEC', 'FIN'], ...financeWithdrawCodes].includes(d.code) ||
      physicalWithdrawable(d) ||
      commitmentWithdrawable(d, s) ||
      budgetWithdrawable(d, s)) &&
      ['待审核', '已批准'].includes(d.status))
  );
}

// F-RM-N05: only a published scale with a current certificate, calibration version and independent review can evidence a ticket.
function validateScaleCalibration(s, d) {
  if (d.resourceReferenceContractVersion === 1 && d.fields?.['地磅编号']) {
    const on = String(d.fields['毛重时间'] || '').slice(0, 10) || d.date,
      reference =
        d.resourceReferences?.find(row => row.slot === '地磅') ||
        resolveResourceReference(s, {slot: '地磅', org: d.org, date: on, resource: d.fields['地磅编号']});
    ensure(reference.context.resource === d.fields['地磅编号'], '地磅已偏离冻结资源来源');
    requireResourceReference(s, reference, {
      org: d.org,
      date: on,
      executionDate: [s.accessDate, on, d.date].filter(Boolean).sort().at(-1),
      requiresCalibration: true
    });
    return;
  }
  const scale = String(d.fields?.['地磅编号'] || '').trim();
  if (!scale) return;
  const at = String(d.fields?.['毛重时间'] || '').slice(0, 10) || d.date;
  const record = s.published
    .filter(p => p.code === 'RM' && p.org === d.org && p.status === '有效' && p.fields?.['资源名称'] === scale)
    .at(-1);
  ensure(record, `地磅 ${scale} 没有已发布的计量资源档案，不能出结算磅单（F-RM-N05）`);
  ensure(record.calibrationReview?.status === '已通过', `地磅 ${scale} 缺少独立计量复核，不能出结算磅单（F-RM-N05）`);
  ensure(
    String(record.fields['检定证书号'] || '').trim() && String(record.fields['标定版本'] || '').trim(),
    `地磅 ${scale} 缺少检定证书号或标定版本，不能出结算磅单（F-RM-N05）`
  );
  ensure(
    String(record.fields['检定有效期'] || '') >= at,
    `地磅 ${scale} 的检定有效期 ${record.fields['检定有效期']} 已过，不能出结算磅单（F-RM-N05）`
  );
}
// One external weighbridge ticket evidences one receipt or one shipment.
function validateWeighbridgeTicket(s, d) {
  validateScaleCalibration(s, d);
  const ticket = String(d.fields?.['磅单号'] || '').trim();
  if (!ticket) return;
  ensure(
    !Object.values(s.docs).some(
      other =>
        other.id !== d.id &&
        other.code === d.code &&
        other.org === d.org &&
        !['草稿', '已退回', '已取消'].includes(other.status) &&
        String(other.fields?.['磅单号'] || '').trim() === ticket
    ),
    '外部磅单号已被其他' + (d.code === 'RCV' ? '收货' : '发货') + '单使用：' + ticket
  );
}
function validateShipmentWeighing(s, d) {
  validateWeighbridgeTicket(s, d);
  ensure(d.code === 'SHIP' && d.status === '已批准', '装车计量复核只适用于已批准且未出库的销售发货单');
  validateOrderFulfilment(s, d, {executing: true});
  ensure(String(d.fields['磅单号'] || '').trim(), '请填写磅单号');
  ensure(String(d.fields['地磅编号'] || '').trim(), '请填写地磅编号');
  const grossAt = validDateTime(d.fields['毛重时间']),
    tareAt = validDateTime(d.fields['皮重时间']);
  ensure(grossAt.slice(0, 10) >= d.date, '毛重时间不能早于发货业务日期');
  ensure(tareAt >= grossAt, '皮重时间不能早于毛重时间');
  const gross = q(d.fields['毛重']),
    tare = q(d.fields['皮重']);
  ensure(gross > 0 && tare >= 0 && gross > tare, '毛重须大于皮重，且计量值不得为负');
  ensure(String(d.fields['出厂复核依据'] || '').trim(), '请填写出厂复核依据');
  ensure(d.lines.length > 0, '发货明细不能为空');
  let total = 0;
  for (const line of d.lines) {
    const quantity = q(physicalQuantity(line, s, d.date, d.org)),
      weight = q(line.weight);
    ensure(weight > 0 && weight === quantity, '每行复磅实重须与本次发货基本数量一致');
    total = q(total + weight);
  }
  ensure(total === q(gross - tare), '毛重减皮重须等于发货明细复磅实重合计');
  return shipmentWeighingBasis(d);
}
function requireShipmentWeighingReview(s, d) {
  const basis = validateShipmentWeighing(s, d),
    review = d.shipmentWeighingReview;
  ensure(review?.status === '已通过', '销售出库须先完成装车计量独立复核');
  ensure(JSON.stringify(review.basis) === JSON.stringify(basis), '装车计量数据已偏离复核版本，请重新提交独立复核');
  ensure(review.submittedBy !== review.reviewedBy, '装车计量提交人与复核人必须分离');
  return review;
}

export function createContractOrder(state, modules, contract, date, quantities, user, requestId, context = {}) {
  const r = contractRecord(state, contract);
  requireAccess(state, user, 'read', r, 'CTR');
  user = requireAccess(state, user, 'create', {org: r.org}, r.direction === '采购' ? 'PO' : 'SO');
  const market = String(context.market || state.docs[r.sourcingOrigin?.request]?.fields?.['适用市场'] || '').trim();
  ensure(market, '合同本身不含交易市场，请明确本次订单适用市场后再生成草稿');
  const request = JSON.stringify({
    date,
    market,
    quantities: Object.fromEntries(Object.entries(quantities || {}).sort(([a], [b]) => a.localeCompare(b)))
  });
  const previous = requestId && state.docs[contract]?.orderRequests?.[requestId];
  if (previous) {
    ensure(previous.request === request, '同一合同下单请求内容已变化');
    ensure(state.docs[previous.child]?.status !== '已取消', '原合同下单请求已取消，请重新发起');
    return {s: state, id: previous.child};
  }
  const patch = contractOrderPatch(state, contract, r.direction === '采购' ? 'PO' : 'SO', validDate(date), quantities);
  const result = create({...state, organization: r.org}, modules, r.direction === '采购' ? 'PO' : 'SO', user),
    d = result.s.docs[result.id];
  result.s.organization = state.organization;
  d.org = r.org;
  d.date = date;
  d.source = r.id;
  d.fields = {
    ...headers(modules.find(m => m.code === d.code)),
    ...patch.fields,
    ...(d.code === 'PO'
      ? {
          '承诺交期': patch.lines
            .map(line => line.due)
            .sort()
            .at(-1)
        }
      : {})
  };
  d.fields[d.code === 'PO' ? '适用市场' : '目标市场'] = market;
  d.lines = patch.lines;
  d.contractTerms = patch.contractTerms;
  d.contractTradeReference = clone(r.partnerTradeReferences);
  saveMaterialReferencePreview(result.s, d);
  copyPartnerReference(r, d);
  requirePartnerReference(result.s, d);
  if (d.code === 'PO') validatePurchaseLocations(result.s, d);
  if (r.sourcingOrigin) {
    const basis = r.sourcingOrigin,
      parent = result.s.docs[basis.request];
    ensure(
      parent?.code === 'PR' && ['已批准', '已完成'].includes(parent.status) && parent.org === d.org,
      '合同的请购来源已失效'
    );
    const available = remaining(result.s, parent);
    for (const line of d.lines) {
      const demand = available.find(row => row.id === line.sourceLine);
      ensure(demand && Number(line.qty) <= demand.remaining, '合同下单数量超过请购实时未转余额');
    }
    d.source = parent.id;
    d.fields = {...d.fields, '请购来源': parent.id, '收货模式': '', '交付说明': ''};
    d.sourceLines = d.lines.map(line => ({source: parent.id, line: line.sourceLine, qty: line.qty}));
    d.sourcingOrigin = {...clone(basis), allocation: clone(d.lines)};
    validateSourcedOrder(d, {submitting: false, state: result.s});
    if (hasComplianceContract(result.s, d)) {
      const compliancePreview = previewDocumentCompliance(result.s, d);
      requireComplianceSourceAccess(result.s, {...d, compliancePreview}, user);
    } else validatePurchaseCompliance(result.s, d);
    refreshPurchaseSource(result.s, parent);
  }

  if (d.partnerTradeContractVersion === 1) d.partnerTradePreview = previewPartnerTradeScope(result.s, d);

  if (requestId) {
    result.s.docs[contract].orderRequests ||= {};
    result.s.docs[contract].orderRequests[requestId] = {request, child: d.id};
  }
  log(result.s, d, user, '承接合同', r.number + ' V' + r.version);
  return result;
}
function collectLineIssues(d, m, execute2 = false) {
  if (m.code === 'COUNT' && !d.lines.length && d.countSelection?.length) return [];
  if (
    m.kind === 'allocation' ||
    (['cost', 'closing'].includes(m.kind) && !execute2) ||
    ['recall', 'recovery'].includes(m.kind) ||
    m.code === 'STK'
  )
    return [];
  if (!d.lines.length)
    return [
      {scope: 'lines', code: 'LINES_REQUIRED', message: '请添加至少一行' + (m.kind === 'voucher' ? '分录' : '业务明细')}
    ];
  const issues = [],
    cols = schema[m.kind] || [];
  for (const [i, l] of d.lines.entries()) {
    for (const [k, label, t] of cols) {
      if (d.code === 'RM' && k === 'effectiveCapacity' && d.resourceContractVersion !== 1) continue;
      if (
        (k === 'rangeStart' && d.fields['调拨用途'] !== '受控隔离') ||
        (m.kind === 'settlement' && ['deductionStart', 'deductionQty'].includes(k)) ||
        (m.kind === 'warnings' && k === 'threshold') ||
        (m.kind === 'inspection' && k === 'result' && !execute2 && (l[k] === '' || l[k] == null)) ||
        (m.kind === 'execution' && k === 'output' && !execute2 && (l[k] === '' || l[k] == null)) ||
        (m.kind === 'inspection' && inspectionResultInput(l, k)) ||
        (m.kind === 'environment' && k === 'actual' && !execute2 && (l[k] === '' || l[k] == null))
      )
        continue;
      const issue = (code, message) =>
        issues.push({scope: 'line', line: i, lineId: l.id, field: k, label, code, message});
      if (['number', 'money'].includes(t) && !(l[k] !== '' && l[k] != null && Number.isFinite(Number(l[k]))))
        issue('NUMBER_REQUIRED', `第${i + 1}行：${label}须为数字`);
      else if (['number', 'money'].includes(t) && Number(l[k]) < 0)
        issue('NUMBER_NEGATIVE', `第${i + 1}行：${label}不能为负数`);
      if (['item', 'batch', 'account'].includes(t) && !l[k])
        issue('REFERENCE_REQUIRED', `第${i + 1}行：请选择${label}`);
    }
    if (
      [
        'material',
        'purchaseMaterial',
        'contract',
        'sales',
        'receipt',
        'issue',
        'shipping',
        'output',
        'transfer',
        'stockTransfer',
        'returns',
        'migration'
      ].includes(m.kind) &&
      l.qty !== '' &&
      l.qty != null &&
      Number.isFinite(Number(l.qty)) &&
      !(Number(l.qty) > 0)
    )
      issues.push({
        scope: 'line',
        line: i,
        lineId: l.id,
        field: 'qty',
        label: '数量',
        code: 'QUANTITY_POSITIVE',
        message: `第${i + 1}行数量必须大于零`
      });
  }
  return issues;
}
function validLines(d, m, execute2 = false, genericChecked = false) {
  if (m.code === 'COUNT' && !d.lines.length && d.countSelection?.length) return;
  // F-CREDIT-N02: prepayment allocation has no lines (execution reads 订单/分配金额); F-WIP-N01, F-CLOSE-N07: cost and
  // closing lines are written by the system at submission.
  if (m.kind === 'allocation' || (['cost', 'closing'].includes(m.kind) && !execute2)) return;
  if (m.kind === 'recall') return; // F-TRACE-N01: the recall scope is generated from genealogy at execution, not typed as draft lines
  if (m.kind === 'recovery') return; // F-RECOV-N05: header-only document
  if (m.code === 'STK') return; // F-STK-N02: a hold or release request has no lines; its scope is the header lot, quantity and range
  if (!genericChecked) {
    const issues = collectLineIssues(d, m, execute2);
    ensure(!issues.length, issues.length === 1 ? issues[0].message : `请修正 ${issues.length} 处明细错误`, {
      code: 'LINE_VALIDATION',
      issues
    });
  }
  ensure(d.lines.length > 0, '请添加至少一行' + (m.kind === 'voucher' ? '分录' : '业务明细'));
  if (m.kind === 'invoice') validateInvoiceLineIds(d.lines);
  if (execute2 && ['receipt', 'shipping'].includes(m.kind)) {
    for (const l of d.lines) {
      const approved = d.snapshot?.lines.find(x => x.id === l.id);
      ensure(approved && baseQty(l) <= baseQty(approved), '本次执行数量超过送审基本数量');
    }
  }
  if (m.kind === 'voucher') {
    ensure(
      money(sum(d.lines, 'debit')) === money(sum(d.lines, 'credit')) && sum(d.lines, 'debit') > 0,
      '凭证借贷不平或金额为零'
    );
    for (const l of d.lines) ensure(!(Number(l.debit) > 0 && Number(l.credit) > 0), '同一分录不能同时有借方与贷方金额');
  }
  if (m.kind === 'inspection' && execute2)
    for (const l of d.lines) {
      ensure(inspectionResultInput(l, 'high') || Number(l.high) >= Number(l.low), '检验上下限有误'); // WP-FIX QA-09 R1: a qualitative test has no limits
      ensure(l.result !== '' && l.result != null, '请填写全部检验结果');
    }
  if (m.kind === 'experiments' && execute2)
    for (const l of d.lines) {
      ensure(
        String(l.result || '').trim() && !['待分析', '待确认'].includes(String(l.result).trim()),
        '试验结论尚未确认'
      );
      const approved = d.snapshot?.lines.find(x => x.id === l.id);
      ensure(approved, '试验记录缺少批准版本');
      if (Number(l.input) !== Number(approved.input) || Number(l.output) !== Number(approved.output))
        ensure(String(l.deviation || '').trim(), '试验投入或产出偏离批准方案，请登记偏差与处理依据');
    }
}
function requiredHeaderField(d, m, k, execute2 = false) {
  // WP-FIX AUD-1-ui-e2e-3 (§6.2 PU10–PU11): quality-price terms are agreed per order; an order without them is matched to the invoice at the receipt price.
  // WP-FIX CLOSE-desktop-6 (PU10–PU11, Q08): a contract may agree no quality-price terms either; its orders inherit the blank terms.
  if (['PO', 'CTR'].includes(d.code) && k === '质价条款') return false;
  if (
    d.code === 'OUT' &&
    k === '委外合同' &&
    d.commercialConfigurationContractVersion !== 1 &&
    !(d.events || []).some(event => event.commercialConfigurationContractVersion === 1)
  )
    return false;
  if (
    d.code === 'RM' &&
    ['有效容量', '容量维度', '证书版本', '资源规格', '规格依据', '资料属性', '生效日期'].includes(k) &&
    d.resourceContractVersion !== 1
  )
    return false;
  if (d.code === 'RM' && k === '允许物料') return false; // CFG03 supplies explicit suitability rules; this historical text is informational.
  if (
    d.code === 'MD' &&
    (k === '物料编码' || (k === '编码规则' && (d.masterContractVersion !== 1 || d.materialRevisionOf)))
  )
    return false;
  if (d.code === 'MD' && materialMasterOptionalFields.includes(k)) return false; // WP-FIX MD-01/02/04: required per the class's requiredFields
  if (!m.fields.includes(k) && !(execute2 && requiredExecutionFields[d.code]?.has(k))) return false;
  if (d.code === 'MD' && d.complianceContractVersion !== 1 && (k === '监管活动' || (k === '生效日期' && !execute2)))
    return false;
  if (d.code === 'CMP' && d.complianceContractVersion !== 1 && k === '用途') return false;
  if (d.complianceContractVersion === 1 && d.code === 'CMP' && ['许可编号', '截止日期'].includes(k)) return false;
  if (optionalHeaderFields.has(k) || optionalEntryFields.includes(k)) return false;
  if (['让步安全结论', '检验版本'].includes(k) && d.code === 'MRB') return false;
  if (
    k === '让步扣减依据' &&
    d.code === 'SET' &&
    Number(d.fields['让步扣减'] || 0) === 0 &&
    !d.lines.some(line => Number(line.adjust || 0) > 0)
  )
    return false;
  if (k === '变更依据' && !d.contractPrevious) return false;
  if (k === '权属协议' && d.code === 'RD' && d.fields['研发方式'] === '自主研发') return false;
  if (
    d.code === 'RM' &&
    ['检定证书号', '标定版本', '证书版本'].includes(k) &&
    !['储罐', '器具'].includes(d.fields['资源类型'])
  )
    return false;
  if (k === '隔离依据' && d.fields['调拨用途'] !== '受控隔离') return false;
  if (
    (k === '扣减上限' && d.code === 'PRC') ||
    (k === '价目版本' && d.code === 'SO') ||
    (['运输资格编号', '运输资格有效日期'].includes(k) && d.code === 'BP')
  )
    return false;
  if (
    d.code === 'PKG' &&
    (k === '押金到账流水' ||
      (['押金金额', '计租依据', '退还方式'].includes(k) && !d.lines.some(line => line.identity === '周转')))
  )
    return false;
  if (['设备', '开始时间', '结束时间'].includes(k) && d.fields['生产路线'] === '复配加工') return false;
  return true;
}
function validate(d, m, execute2 = false) {
  if (d.fields['币种'] === 'CNY') ensure(Number(d.fields['汇率'] ?? 1) === 1, '本位币 CNY 的汇率必须为 1');
  if (d.code !== 'SRC' && d.fields['币种'] === 'USD') ensure(Number(d.fields['汇率']) > 0, '请填写有效的本位币汇率');
  // F-COUNT-N06: 定额损耗 is registered only (its policy is pending), so it is not required.
  const issues = [];
  // Keep execution-specific prerequisites in their domain command so their business message and ordering remain intact.
  for (const k of m.fields)
    if (requiredHeaderField(d, m, k, execute2) && (d.fields[k] === '' || d.fields[k] == null))
      issues.push({scope: 'header', field: k, code: 'REQUIRED', message: '请填写' + k});
  issues.push(...collectLineIssues(d, m, execute2));
  ensure(
    !issues.length,
    issues.length === 1
      ? issues[0].message
      : `请填写或修正 ${issues.length} 处表单错误：${issues.map(issue => issue.message).join('；')}`,
    {code: 'FORM_VALIDATION', issues}
  );
  // F-EXPORT-N05/N06: an export names the sales order its customs, bills and revenue are carried by.
  if (d.code === 'EXPORT') ensure(String(d.fields['订单'] || '').trim(), '请填写订单');
  validLines(d, m, execute2, true);
  if (d.code === 'CMP' && d.complianceContractVersion !== 1 && String(d.fields['监管类别'] || '') !== '非管制')
    ensure(String(d.fields['许可编号'] || '').trim(), '受控物料缺少购前许可或备案编号');
  if (d.fields['开始时间'] || d.fields['结束时间']) {
    const start = validDateTime(d.fields['开始时间']),
      end = validDateTime(d.fields['结束时间']);
    ensure(end > start, '结束时间须晚于开始时间');
    if (d.code === 'PLAN') ensure(start.slice(0, 10) >= d.date, '计划开始时间不能早于业务日期');
  }
}

// Releasing a reservation restores a visible balance; it never creates a replacement order.

// A shipment (generated from the order or re-filled on the shipment page) proposes a batch the order can actually ship
// (WP-FIX U2SRC-04, U05): same organization, approved for the order's use, released or released by concession, not
// restricted to another customer. Among those it prefers a lot with enough usable quantity on the shipment date (expiry,
// freeze, reservation and transit are judged by inventoryStatus), then one with some usable quantity, then the first
// qualified lot. When no lot qualifies, the last fallback is the first released lot of the item whatever its organization,
// use or customer; submission (organization scope) and execution (usable quantity) then name the reason. Qualified lots
// are taken earliest expiry first (WP-FIX QA-10 R1, the order requireFefoChoice applies at execution).
function defaultShipmentBatch(s, order, item, need, on) {
  const customer = order.fields?.['客户'];
  const qualified = fefoOrder(
    s.batches.filter(
      b =>
        b.item === item &&
        ['已放行', '让步放行'].includes(b.quality) &&
        b.org === order.org &&
        (!order.fields?.['用途'] || b.purpose === order.fields['用途']) &&
        (!b.customer || sameCustomerRestriction(b, order, {leftName: b.customer, rightName: customer}))
    )
  );
  const usableQty = b => inventoryStatus(s, b, {name: customer, partnerId: order.partnerId}, on).available;
  const chosen =
    qualified.find(b => usableQty(b) >= need) ||
    qualified.find(b => usableQty(b) > 0) ||
    qualified[0] ||
    s.batches.find(b => b.item === item && b.quality === '已放行');
  return chosen?.id || '';
}

function transfer(s, modules, d, values) {
  const target = {PR: 'PO', PO: 'RCV', SO: 'SHIP'}[d.code];
  const available = remaining(s, d);
  const quantities = values.quantities || Object.fromEntries(available.map(l => [l.id, l.remaining]));
  const lines = [];
  for (const l of available) {
    const n = Number(quantities[l.id] || 0);
    ensure(n >= 0 && n <= l.remaining, '转单数量超过未转余额');
    if (n)
      lines.push({
        ...l,
        qty: n,
        sourceLine: l.id,
        remaining: void 0,
        ...(target === 'RCV'
          ? {
              batch: nextBatchNumber(
                s,
                'RM',
                [s.accessDate, d.date].filter(Boolean).sort().at(-1),
                lines.map(row => row.batch)
              ),
              location: '待检区 A-02'
            }
          : target === 'SHIP'
            ? {
                batch: defaultShipmentBatch(
                  s,
                  d,
                  l.item,
                  n * (Number(l.unitFactor) || 1),
                  [s.accessDate, d.date].filter(Boolean).sort().at(-1)
                ),
                weight: 0
              }
            : {})
      });
  }
  ensure(lines.length, '没有可转数量');
  // F-SHIP-N02: like a receipt, a generated shipment starts without a vehicle (车次) and records its own trip.
  const fields = {
    ...d.fields,
    ...(target === 'PO'
      ? {'请购来源': d.id}
      : target === 'RCV'
        ? {
            '采购订单': d.id,
            '车次': '',
            '供方批号': '',
            '磅单来源': '外部地磅回执（原型记录）',
            '磅单号': '',
            '地磅编号': '',
            '毛重时间': '',
            '毛重': '',
            '皮重时间': '',
            '皮重': ''
          }
        : {
            '销售订单': d.id,
            '车次': '',
            '磅单号': '',
            '地磅编号': '',
            '毛重时间': '',
            '毛重': '',
            '皮重时间': '',
            '皮重': '',
            '出厂复核依据': ''
          })
  };
  const child = derived(s, modules, d, target, fields, lines);
  if (d.partnerId) {
    copyPartnerReference(d, child);
    requirePartnerReference(s, child);
  } else capturePartnerReference(s, child);
  if (target === 'RCV' || target === 'SHIP') {
    const notBefore = [orderEffectiveDate(s, d), d.orderDispatch?.confirmation?.confirmedOn || d.date].sort().at(-1);
    // WP-FIX AUD-1-data-integrity-6 (STATE-03): dated on the business date when its period (the number period) is later than the order hand-over date.
    child.date = s.accessDate && s.accessDate.slice(0, 7) > String(notBefore).slice(0, 7) ? s.accessDate : notBefore;
    // WP-FIX AUD-1-tokens-and-tests-3 (U05, QA-10): the default shipment lot is judged on the shipment's own date, the date execution checks FEFO on.
    if (target === 'SHIP')
      for (const line of child.lines)
        line.batch = defaultShipmentBatch(
          s,
          d,
          line.item,
          Number(line.qty) * (Number(line.unitFactor) || 1),
          child.date
        );
    child.transferAllocation = {
      source: d.id,
      requestId: values.requestId || '',
      notBefore,
      lines: lines.map(line => ({
        sourceLine: line.sourceLine,
        item: line.item,
        qty: physicalQuantity(line, s, child.date, child.org)
      }))
    };
  }
  // WP-FIX AUD-1-ui-e2e-2: a purchase order from a request names no supplier until the buyer selects one; the scope preview then runs on save.
  if (target === 'PO' && child.partnerTradeContractVersion === 1 && String(child.fields['供应商'] || '').trim())
    child.partnerTradePreview = previewPartnerTradeScope(s, child);
  if (target === 'SHIP' && child.partnerTradeContractVersion === 1)
    child.shipmentUseQualification = captureShipmentUseQualification(s, child);
  if (values.requestId) {
    d.transferRequests ||= {};
    d.transferRequests[values.requestId] = {
      quantities: Object.fromEntries(Object.entries(quantities).sort(([a], [b]) => a.localeCompare(b))),
      child: child.id,
      notBefore: child.transferAllocation?.notBefore
    };
  }
  d.execution = remaining(s, d).every(l => l.remaining === 0) ? '全部转单' : '部分转单';
  return child.id;
}

function execute(s, modules, d, values, user) {
  const x = d.fields,
    c = d.code;
  const lines = d.lines;
  let awaitingUnloadPermit = false,
    awaitingIssueReceipt = false,
    awaitingDispositionClose = false,
    awaitingShipmentGate = false,
    awaitingOutsideReturn = false;
  if (c === 'SRC') {
    const available = remaining(s, d),
      quantities = values.quantities || Object.fromEntries(available.map(line => [line.id, line.remaining]));
    const orderLines = sourcingOrderLines(d, available, quantities),
      parent = s.docs[d.fields['请购来源']];
    ensure(['PO', 'CTR'].includes(values.target || 'PO'), '请选择合同或订单承接');
    if ((values.target || 'PO') === 'PO') validatePurchaseCompliance(s, parent);
    if (values.target === 'CTR') requireAccess(s, user, 'read', {...d, code: 'CTR'}, 'CTR');
    const child =
      values.target === 'CTR'
        ? derived(
            s,
            modules,
            d,
            'CTR',
            {},
            orderLines.map(line => ({...line, limit: ''}))
          )
        : derived(
            s,
            modules,
            parent,
            'PO',
            {
              '请购来源': parent.id,
              '供应商': x['推荐供方'],
              '币种': x['币种'],
              '汇率': x['币种'] === 'CNY' ? 1 : '',
              '合同版本': '',
              '承诺交期': orderLines
                .map(line => line.due)
                .sort()
                .at(-1),
              '收货模式': '',
              '付款条件': '',
              '质价条款': '',
              '交付说明': '',
              '用途': parent.fields['用途'] || ''
            },
            orderLines
          );
    child.date = d.date;
    child.maker = d.maker;
    child.owner = d.owner;
    if (values.target === 'CTR') {
      const definition = modules.find(m => m.code === 'CTR');
      child.fields = {
        ...Object.fromEntries([...definition.fields, ...definition.executionFields].map(key => [key, ''])),
        合同编号: child.id,
        合同方向: '采购',
        客商: x['推荐供方'],
        币种: x['币种'],
        汇率: x['币种'] === 'CNY' ? 1 : '',
        用途: parent.fields['用途'] || ''
      };
    }
    child.sourcingOrigin = {
      award: d.id,
      request: parent.id,
      version: d.snapshot.version,
      documentVersion: d.version,
      snapshot: clone(d.snapshot),
      approval: clone(d.approvalPlan),
      review: clone(d.sourcingReview),
      allocation: clone(orderLines)
    };
    copyPartnerReference(d, child);
    requirePartnerReference(s, child);
    if (child.partnerTradeContractVersion === 1) child.partnerTradePreview = previewPartnerTradeScope(s, child);
    if (values.requestId) {
      d.transferRequests ||= {};
      d.transferRequests[values.requestId] = {
        quantities: Object.fromEntries(Object.entries(quantities).sort(([a], [b]) => a.localeCompare(b))),
        child: child.id,
        target: values.target || 'PO'
      };
    }
    d.execution =
      values.target === 'CTR'
        ? '已交合同起草'
        : remaining(s, d).every(line => line.remaining === 0)
          ? '全部转单'
          : '部分转单';
    d.status = d.execution === '全部转单' ? '已完成' : '已批准';
    parent.status = remaining(s, parent).every(line => line.remaining === 0) ? '已完成' : '已批准';
    parent.version++;
    return '已生成 ' + child.id;
  }
  if (c === 'CTR') {
    const result = activateContract(s, d, user);
    d.status = '已完成';
    d.execution = '已登记签署';
    return result;
  }
  if (['PR', 'PO', 'SO'].includes(c)) {
    validateOrderContract(s, d);
    // WP-FIX SAL-05: an overdue receivable stops the order guarantee. WP-FIX SAL-08: a strict prepayment order released
    // task by task (explicit quantities) guarantees each task separately; a task without enough prepayment is created
    // with its shortfall recorded and stays unshipped. Releasing the whole order at once still needs full prepayment.
    const strictTasks = c === 'SO' && x['结算方式'] === '严格款到' && values.quantities;
    if (c === 'SO') {
      requireNoOverdueReceivable(s, d, [s.accessDate, d.date].filter(Boolean).sort().at(-1));
      if (!strictTasks) reserve(s, d, amount(d));
    }
    const child = transfer(s, modules, d, values);
    if (c === 'SO') {
      recordShipmentGuarantee(s, d, s.docs[child]);
      if (strictTasks)
        reserve(s, d, amount(d), {
          strictAmount: shipmentTasks(s, d).reduce((n, task) => {
            const g = shipmentTaskGuarantee(s, d, task);
            return n + g.required - g.shortfall;
          }, 0)
        });
    }
    d.status = remaining(s, d).every(l => l.remaining === 0) ? '已完成' : '已批准';
    return '已生成 ' + child;
  }
  if (c === 'RCV') {
    const po = s.docs[x['采购订单'] || d.source];
    ensure(po?.code === 'PO' && ['已批准', '已完成'].includes(po.status), '请选择有效采购订单');
    validateOrderFulfilment(s, d, {executing: true});
    ensure(String(x['供方批号'] || '').trim(), '请填写供方批号');
    d.dutySeparation = receiptSeparationCheck(s, d, user);
    d.receivedBy = user.id; // WP-FIX PUR-19 (Q13): the receiver is kept for the receipt–payment separation
    // WP-FIX PUR-06: four quantities kept apart; a difference goes to the measurement review (not a rejection).
    d.measurementResult = validateReceiptMeasurement(d, {
      complete: true,
      receivedQty: lines.reduce((a, l) => a + baseQty(l), 0),
      state: s
    });
    if (d.measurementResult.review)
      d.measurementReview = {...clone(d.measurementResult.review), raisedOn: s.accessDate || d.date, raisedBy: user.id};
    // WP-FIX PUR-11 (§6.2): unload-then-inspect goods enter a quarantine location, or a registered isolation permit
    // places them under a controlled hold wherever they are unloaded.
    if ((x['收货模式'] || '先卸后检') === '先卸后检') requireUnloadIsolation(s, d);
    const preUnload =
      x['收货模式'] === '先检后卸' ? lines.map(line => consumePreUnload(s, d, line, baseQty(line))) : [];
    for (const l of lines) {
      const b = addBatch(s, d, l.batch, l.item, baseQty(l), l.location);
      Object.assign(b, {
        unitRule: l.unitRule,
        unitVersion: l.unitVersion,
        packageSpec: l.packageSpec || '',
        packageRule: l.packageRule,
        packageVersion: l.packageVersion
      });
      b.cost = !x['货权'] || x['货权'] === '本法人' ? lineAmount(l.qty, l.price, rate(d)) : 0;
      l.receiptValue = b.cost;
      b.originReceipt = d.id;
      b.originLine = l.id;
      b.owner = x['货权'] || '本法人';
      const pre = preUnload.find(row => row.arrival.receiptLine === l.id);
      if (pre) {
        b.arrival = pre.arrival.id;
        b.quality = '合格待放行';
        b.reportVersion = pre.inspection.inspectionResult?.reportVersion;
        b.inspection = pre.inspection.id;
        b.inspectionExternalId = pre.inspection.inspectionResult?.externalId;
        if (pre.arrival.expires) b.expires = pre.arrival.expires;
        derived(s, modules, pre.inspection, 'REL', {
          '批次': b.id,
          '检验版本': pre.inspection.id,
          '放行数量': baseQty(l)
        });
      } else derived(s, modules, d, 'QC', {'批次': b.id, '检验类型': '原料'});
    }
    applyReceiptIsolation(s, d, requireReceiptQualification(s, d, {type: 'execute'}), user); // WP-FIX PUR-10/PUR-10b
    if ((x['收货模式'] || '先卸后检') === '先卸后检') applyUnloadIsolation(s, d, user); // WP-FIX PUR-11
    const n = amount(d);
    if (!x['货权'] || x['货权'] === '本法人') {
      s.estimates.push({id: 'ZG-' + d.id, source: d.id, amount: n, open: n, org: d.org});
      addVoucher(s, d, n, '采购暂估');
      derived(
        s,
        modules,
        d,
        'SET',
        {'收货单': d.id, '币种': x['币种'] || 'CNY', '汇率': rate(d)},
        lines.map(l => ({...l, receiptLine: l.id, adjust: 0, qty: settlementDraftQuantity(d, l)}))
      ); // WP-FIX F7a R1 (PUR-06): draft at the settlement quantity
    }
    d.quality = preUnload.length ? '合格待放行' : '待检';
    d.financial = !x['货权'] || x['货权'] === '本法人' ? '已暂估' : '代管库存，不计入本企业资产与应付';
  } else if (c === 'QC') {
    const arrival = preUnloadArrival(s, d);
    const b = arrival?.arrival || batch(s, x['批次']);
    validateInspection(s, d, {executing: true});
    const inspector = requireInspectorBinding(
      s,
      d,
      users.map(u => effectiveUser(s, u))
    ); // WP-FIX ORG-01 (Q13): 检验人 is a holder of an inspection post
    d.inspectionResult = {
      source: x['检验结果来源'],
      externalId: x['LIMS检验单号'],
      reportVersion: Number(x['报告版本']),
      sample: {number: x['样品编号'], person: x['取样人'], time: x['取样时间']},
      inspection: {
        person: x['检验人'],
        completedAt: x['检验完成时间'],
        report: x['报告附件'],
        evidence: x['原始证据'],
        grade: x['定级结果'] || '',
        retentionSample: x['留样编号'] || ''
      },
      rule: {id: d.inspectionSnapshot.id, version: d.inspectionSnapshot.version},
      review: {approvals: clone(d.approvalPlan?.approvals || [])}
    };
    if (inspector)
      d.inspectionResult.inspection = {
        ...d.inspectionResult.inspection,
        account: inspector.account,
        post: inspector.post
      };
    if (x.批次有效期) {
      requireNoExpiryExtension(b, x.批次有效期);
      b.expires = x.批次有效期;
    } // F-WARN-N05/N06: inspection never moves a label expiry later
    const passed = lines.every(inspectionLinePassed); // WP-FIX QA-09: qualitative lines pass on their expected result
    if (arrival) {
      recordPreUnloadResult(s, d, passed, user);
      d.quality = passed ? '合格待许可' : '不合格';
      awaitingUnloadPermit = true;
    } else {
      validateInspectionSequence(s, d);
      b.reportVersion = d.inspectionResult.reportVersion;
      b.inspection = d.id;
      b.inspectionExternalId = d.inspectionResult.externalId;
      b.quality = passed ? '合格待放行' : '不合格';
      d.quality = b.quality;
      const qualityTask = derived(s, modules, d, passed ? 'REL' : 'MRB', {
        '批次': b.id,
        '检验版本': d.id,
        '放行数量': b.qty,
        ...(passed && b.seed ? {'用途': b.purpose} : {})
      }); // F-SEED-N06: a stage release keeps its work-order purpose
      // WP-FIX QA-01: every disposition derived from a failed inspection starts without a method, customer, reason, risk basis
      // or safety conclusion; a non-purchase one also contains the failed batch under the containment contract.
      if (!passed) {
        if (s.docs[d.source]?.code === 'RCV') qualityTask.purchaseInspectionSource = d.id;
        else qualityTask.containmentContractVersion = 1;
        delete qualityTask.fields['放行数量'];
        Object.assign(qualityTask.fields, {
          处置数量: b.qty,
          处置方式: '',
          限定客户: '',
          原因: '',
          风险依据: '',
          让步安全结论: ''
        });
        qualityTask.lines = [{id: 'L1', batch: b.id, qty: b.qty, method: '', reason: ''}];
      }
    }
  } else if (c === 'REL') {
    const b = batch(s, x['批次']);
    ensure(b.quality === '合格待放行', '该批次尚无合格检验报告');
    releaseUnloadIsolation(s, b, d, user); // WP-FIX F7a R1 (PUR-11): the 先卸后检 isolation hold ends with the quality release
    ensure(!b.freeze, '批次存在冻结，不能放行');
    const scope = validateRelease(s, d, b),
      duty = qualityReleaseDutyCheck(s, d, b, user); // WP-FIX QA-02 (Q13)
    d.dutySeparation = releaseSeparationCheck(s, d, b, user); // WP-FIX QA-02 / ORG-01 (Q13): inspection record vs release
    // WP-FIX QA-15 (§8.2 QC-03): a release covers an inventory range. Releasing part of the batch splits the released
    // quantity into its own lot (value, controls and genealogy carried); the rest stays 合格待放行 with a new release task.
    let target = b,
      remainder = null;
    if (q(scope.qty) < q(b.qty)) {
      const value = takeValue(b, scope.qty),
        movement = inventoryMove(s, d, b, -scope.qty, '部分放行拆批');
      target = addBatch(s, d, b.id + '-P' + Object.keys(s.docs).length, b.item, scope.qty, b.location, b.id);
      target.cost = value;
      inheritBatchControls(s, b, movement, target);
      for (const key of ['reportVersion', 'inspection', 'inspectionExternalId', 'seed', 'productionDeviation'])
        if (b[key] !== undefined) target[key] = clone(b[key]);
      target.quality = '合格待放行';
      remainder = b;
    }
    if (scope.customer) {
      target.customer = scope.customer;
      copyCustomerRestriction(d, target);
    }
    target.purpose = scope.purpose;
    target.qualityReviewedAt = d.date;
    target.quality = '已放行';
    d.quality = '已放行';
    const coa = releaseCertificate(s, d, target);
    if (coa) {
      target.coaBasis = coa;
      d.coaBasis = coa;
    } // WP-FIX QA-09: COA template and report version of the released range
    d.releaseScope = {
      ...scope,
      releasedBatch: target.id,
      ...(remainder ? {sourceBatch: b.id, range: clone(target.ranges || []), remainder: q(remainder.qty)} : {}),
      mode: '人工',
      releasedBy: user.id,
      releasedOn: d.date,
      approvals: clone(d.approvalPlan?.approvals || []),
      ...(duty ? {dutyCheck: duty} : {})
    };
    if (remainder) {
      const next = derived(s, modules, d, 'REL', {
        '批次': remainder.id,
        '检验版本': x['检验版本'],
        '放行数量': q(remainder.qty),
        '用途': x['用途'] || ''
      });
      next.source = x['检验版本'];
      d.remainderRelease = next.id;
    }
  } else if (c === 'SET') {
    validateSettlementQualityRelease(s, d);
    const rc = s.docs[x['收货单']];
    ensure(rc?.status === '已完成', '收货尚未完成');
    ensure(!rc.fields.货权 || rc.fields.货权 === '本法人', '代管收货不形成本企业采购结算');
    const pricing = settlementPricing(s, d);
    d.settlement = pricing.net;
    d.settlementResult = {
      net: pricing.net,
      gross: pricing.gross,
      rows: pricing.rows.map(r => ({
        receiptLine: r.source.id,
        qty: r.qty,
        price: r.line.price,
        net: r.net,
        tax: r.tax,
        deduction: r.deduction,
        deductionScope: r.deductionScope
      }))
    };
    derived(
      s,
      modules,
      d,
      'AP',
      {
        '实收单': rc.id,
        '采购订单': rc.fields['采购订单'],
        '供应商': rc.fields['供应商'],
        '结算版本': d.id,
        '发票金额': pricing.gross / 100,
        '币种': rc.fields['币种'] || 'CNY',
        '汇率': rate(rc)
      },
      pricing.rows.map(r => ({
        ...r.line,
        tax: r.source.tax || 0,
        discount: (r.basis - r.net) / 100,
        source: rc.id,
        receiptLine: r.source.id,
        deductionScopeKey: r.deductionScope?.key || ''
      }))
    );
  } else if (c === 'AP') {
    const invoice = confirmInvoiceDocument(s, d);
    const payable = s.payables.find(p => p.invoiceId === invoice.id);
    if (payable)
      derived(s, modules, d, 'PAY', {'来源单': d.id, '供应商': invoice.supplier, '申请金额': payable.open / 100}, [
        {id: 'L1', source: d.id, amount: payable.open / 100, due: payable.due || d.fields['到期日'] || d.date}
      ]);
  } else if (c === 'PAY') {
    const prepayment = isPrepayment(d);
    if (prepayment) validatePrepaymentSource(s, d);
    const rows = prepayment
      ? []
      : lines.map(l => {
          const p = s.payables.find(p => p.source === (l.source || x['来源单']) || p.id === l.source);
          ensure(p, '应付单不存在');
          return {payable: p.id, amount: money(l.amount)};
        });
    d.dutySeparation = paymentSeparationCheck(s, {
      account: user.id,
      payables: rows.map(r => r.payable),
      documents: [d.id],
      on: d.date,
      org: d.org
    });
    d.paidBy = user.id; // WP-FIX PUR-19 (Q13)
    const instruction = createPayment(
      s,
      {
        number: x['银行指令'],
        source: d.id,
        kind: prepayment ? '预付' : '付款',
        party: x['供应商'],
        amount: money(x['申请金额']),
        allocations: rows,
        date: d.date,
        org: d.org
      },
      {id: d.maker},
      {approved: true}
    );
    d.paymentInstruction = instruction.id;
    paymentResult(s, instruction, {eventId: instruction.id + '-INITIAL', result: x['银行结果'], sequence: 1});
    d.financial = instruction.status;
    if (instruction.status !== '成功') {
      d.status = instruction.status === '结果未知' ? '待查证' : '执行失败';
      d.execution = instruction.status;
      return '已保存原付款指令及银行结果，请查证后继续';
    }
  } else if (c === 'PLAN') {
    ensure(d.recipeSnapshot && d.recipeSnapshot.source === x['配方版本'], '生产计划缺少已批准时固定的配方版本快照');
    ensure(d.snapshot?.fields['计划数量'] === x['计划数量'], '计划数量与批准版本不一致');
    if (!d.legacyRecipeBaseline || hasProductionRouteContract(s, d)) capturePlanRecipe(s, d);
    const route = requireProductionRoute(s, d);
    ensure(route, '请选择有效生产路线');
    const e = s.equipment.find(e => e.id === x['设备']),
      equipmentBlock = planEquipmentBlock(s, d);
    ensure(!equipmentBlock, equipmentBlock);
    if (route.needsEquipment) {
      // F-PLAN-N06: a release after a workshop return keeps the superseded reservation and adds a new version.
      s.reservations.push({
        id:
          'RS-' +
          d.id +
          (s.reservations.some(r => r.order === d.id)
            ? '-' + (s.reservations.filter(r => r.order === d.id && !r.wait).length + 1)
            : ''),
        order: d.id,
        equipment: e.id,
        start: x['开始时间'],
        end: x['结束时间'],
        status: '已预约'
      });
      s.reservations.push(...changeoverWaits(s, d, e, s.reservations.at(-1))); // WP-FIX CLOSE-qa11-config-1 (U15, Q05/Q06): changeover cleaning and testing waits
    }
    s.workOrders[d.id] = {
      route: route.key,
      ...(d.routeSnapshot ? {routeSnapshot: clone(d.routeSnapshot)} : {}),
      recipe: clone(d.recipeSnapshot),
      approvedMaterials: clone(lines),
      issued: 0,
      used: 0,
      output: 0,
      material: 0,
      expense: 0,
      returned: 0,
      materialLots: []
    };
    // WP-FIX QA-10 (ISS N03): the default issue lot is the earliest-expiring released lot of this organisation with stock.
    // WP-FIX UI-15: each line carries the lot's actual location and the header location follows the lines.
    const issueLines = lines.map(l => {
      const lot =
        fefoOrder(
          s.batches.filter(b => b.item === l.item && b.quality === '已放行' && b.org === d.org && b.qty > 0)
        )[0] || s.batches.find(b => b.item === l.item && b.quality === '已放行');
      return {...l, batch: lot?.id || '', location: lot?.location || '', returned: 0};
    });
    derived(s, modules, d, 'ISS', {'工单': d.id, '库位': issueHeaderLocation(s, issueLines)}, issueLines);
    const ex = derived(s, modules, d, 'EXEC', {
      '工单': d.id,
      '产品': x['产品'],
      '设备': route.needsEquipment ? e?.id || '' : '',
      '生产路线': route.key,
      '工序产出量': ''
    });
    ex.lines = ex.lines.map(l => ({...l, phase: route.needsSeed ? '发酵' : route.steps[0], output: ''})); // WP-FIX UI-04: the process output is entered at execution, never preset
  } else if (c === 'ISS') {
    requireWorkOrderOpen(s, x['工单'], c); // WP-FIX QA-15
    // WP-FIX QA-10: issuing a later-expiring lot while an earlier-expiring usable lot could cover the line needs a reason.
    for (const l of lines) {
      const b = s.batches.find(row => row.id === l.batch);
      if (!b || b.seed || b.recovery) continue;
      const fefo = requireFefoChoice(s, {
        line: l,
        batch: b,
        item: b.item,
        org: d.org,
        need: physicalQuantity(l, s, d.date, d.org),
        label: '发料',
        eligible: z => !z.seed && !z.recovery && (!z.owner || z.owner === '本法人'),
        usable: z => inventoryStatus(s, z, undefined, d.date).available
      });
      if (fefo) (d.fefoChoices ||= {})[l.id] = fefo;
    }
    issueMaterials(s, d);
    const plan = s.docs[x['工单']];
    if (plan?.code === 'PLAN') releaseMrpReservations(s, plan, '生产领料已执行：' + d.id);
    d.issueDispatch = {
      status: '已发料待签收',
      executedBy: user.id,
      executedOn: s.accessDate || d.date,
      basis: issueReceiptBasis(s, d)
    };
    awaitingIssueReceipt = true;
  } else if (c === 'EXEC') {
    requireWorkOrderOpen(s, x['工单'], c); // WP-FIX QA-15
    const result = consumeMaterials(s, d);
    const output = derived(
      s,
      modules,
      d,
      'FIN',
      {
        '工单': x['工单'],
        '来源批': d.id,
        '来源数量': result.qty,
        '留样数量': 0,
        '损耗数量': result.qty - result.output
      },
      [
        {
          id: 'L1',
          item: x['产品'] || '生物多糖A',
          outputClass: '主产品',
          batch: nextBatchNumber(s, 'FG', d.date),
          qty: result.output,
          unit: 'kg',
          location: '成品库 C-02'
        }
      ]
    );
    if (d.processReview?.status === '偏差已登记') {
      const deviation = {
        reason: d.processReview.deviationReason,
        containmentEvidence: d.processReview.containmentEvidence,
        registeredBy: d.processReview.reviewedBy,
        registeredAt: d.processReview.reviewedAt
      };
      const task = derived(
        s,
        modules,
        d,
        'MRB',
        {
          '批次': output.lines[0].batch,
          '处置数量': result.output,
          '处置方式': '',
          '限定客户': '',
          '原因': deviation.reason,
          '检验版本': '',
          '让步安全结论': '未完成安全评估',
          '风险依据': deviation.containmentEvidence
        },
        [{id: 'L1', batch: output.lines[0].batch, qty: result.output, method: '', reason: deviation.reason}]
      );
      task.productionDeviation = d.id;
      task.sourceOutput = output.id;
      task.sourceSnapshot = {
        execution: d.id,
        workOrder: x['工单'],
        processReview: clone(d.processReview),
        actualInputs: clone(d.lines),
        plannedOutput: clone(output.lines),
        approvedVersion: d.snapshot?.version
      };
      output.productionDeviation = {
        execution: d.id,
        mrb: task.id,
        reason: deviation.reason,
        containmentEvidence: deviation.containmentEvidence
      };
      d.processDeviation = {...deviation, status: '待质量处置', output: output.id, mrb: task.id};
    }
  } else if (c === 'FIN') {
    const order = s.docs[x['工单']];
    ensure(order?.code === 'PLAN' && order.status === '已完成', '工单未完成下达');
    requireWorkOrderOpen(s, order.id, c); // WP-FIX QA-15
    ensure(order.org === d.org, '来源工单与完工组织不一致');
    ensure(
      q(x['来源数量']) > 0 && Number(x['留样数量']) >= 0 && Number(x['损耗数量']) >= 0,
      '来源数量须为正数，留样和损耗不得为负'
    );
    const outputQuantity = lines.reduce((total, line) => total + physicalQuantity(line, s, d.date, d.org), 0);
    ensure(
      q(outputQuantity + Number(x['留样数量']) + Number(x['损耗数量'])) === q(x['来源数量']),
      '产出、留样、损耗按基本单位换算后与来源数量不守恒'
    );
    ensure(
      lines.some(line => (line.outputClass || '主产品') === '主产品'),
      '完工产出必须包含主产品'
    );
    ensure(
      lines.every(line => ['主产品', '联产品', '副产品'].includes(line.outputClass || '主产品')),
      '完工产出角色只能为主产品、联产品或副产品'
    );
    ensure(
      lines
        .filter(line => (line.outputClass || '主产品') === '主产品')
        .every(line => line.item === order.fields['产品']),
      '主产品须与已下达工单一致'
    );
    const outputPolicy = requireCompletionOutputClasses(s, {
      product: order.fields['产品'],
      route: s.workOrders[order.id]?.route || order.fields['生产路线'],
      lines,
      date: d.date,
      org: d.org
    });
    if (outputPolicy) d.outputClassificationPolicy = outputPolicy; // WP-FIX QA-14
    const sourceBasis = validateFinishSourceAllocations(s, d, order),
      origin = sourceBasis.sourceDocs[0];
    if (origin.code === 'PLAN') {
      ensure(q(x['来源数量']) <= openingCompletionBalance(s, order.id), '本次完工超过期初在制来源余额');
    } else {
      const prior = Object.values(s.docs).filter(z => z.code === 'FIN' && z.status === '已完成' && z.id !== d.id); // WP-FIX QA-04: a report may have been merged into another order's completion
      for (const source of sourceBasis.sources) {
        const report = s.docs[source],
          currentRows = sourceBasis.allocations.filter(row => row.source === source),
          priorRows = prior
            .flatMap(document => finishSourceAllocations(s, document))
            .filter(row => row.source === source);
        const currentSource = currentRows.reduce((total, row) => total + row.sourceQty, 0),
          currentOutput = currentRows.reduce((total, row) => total + row.outputQty, 0);
        const reported = executionBaseQuantities(s, report); // WP-FIX AUD-1-quality-production-1 (QA-12, U14): limits in kg, not the report's own unit
        ensure(
          q(priorRows.reduce((total, row) => total + row.sourceQty, 0) + currentSource) <= q(reported.qty),
          '累计完工超过报工来源数量：' + source
        );
        ensure(
          q(priorRows.reduce((total, row) => total + row.outputQty, 0) + currentOutput) <= q(reported.output),
          '累计完工产品超过报工产出量：' + source
        );
      }
    }
    const market = productionBatchMarket(s, order); // WP-FIX QA-09 R1: market layer of the derived inspection
    for (const l of lines) {
      const outputBatch = addBatch(s, d, l.batch, l.item, physicalQuantity(l, s, d.date, d.org), l.location);
      if (market) outputBatch.market = market;
      const outputSources = sourceBasis.allocations.filter(row => row.outputLine === l.id && row.outputQty > 0);
      for (const allocation of outputSources)
        s.genealogy.push({
          from: allocation.source,
          to: l.batch,
          qty: q(allocation.outputQty),
          source: d.id,
          sourceQty: q(allocation.sourceQty),
          sampleQty: q(allocation.sampleQty),
          lossQty: q(allocation.lossQty),
          ...(allocation.workOrder ? {order: allocation.workOrder, equipment: allocation.equipment} : {}),
          ...finishEdgeFacts(s, allocation)
        }); // WP-FIX AUD-1-quality-production-11 (QA-16): source quality and transferred cost
      const recall = activeRecallFor(
        s,
        outputSources.map(row => row.source)
      );
      if (recall) placeUnderRecall(s, recall, outputBatch, '召回后由召回范围报工完工，已冻结');
      const controlled = outputSources.map(row => s.docs[row.source]).filter(source => source?.processDeviation?.mrb);
      if (controlled.length === 1)
        outputBatch.productionDeviation = {
          execution: controlled[0].id,
          mrb: controlled[0].processDeviation.mrb,
          output: d.id
        };
      derived(s, modules, d, 'QC', {'批次': l.batch, '检验类型': '成品'});
    }
    d.finishSourceAllocations = clone(sourceBasis.allocations);
    d.sourceLines = sourceBasis.allocations.map(row => ({
      source: row.source,
      line: row.outputLine,
      qty: row.outputQty,
      sourceQty: row.sourceQty
    }));
    if (q(x['损耗数量']) > 0 && origin.code !== 'PLAN')
      d.processLoss = {qty: q(x['损耗数量']), status: '待判定', basis: '工序平衡差额，不自动判为正常损耗'}; // WP-FIX CST-04
    d.executedBy = user.id;
    if (s.workOrders[order.id]?.opening) {
      d.status = '已完成';
      const period = periodOf(d.date),
        input = costInputs(s, order.id, period),
        cost = derived(
          s,
          modules,
          d,
          'WIP',
          {
            工单: order.id,
            期间: period,
            本期投入: (input.material + input.expense + input.lineValue) / 100,
            完工数量: input.completed,
            在制数量: input.wip,
            材料完工程度: input.materialCompletion,
            加工完工程度: input.processingCompletion
          },
          [
            {
              id: 'L1',
              object: order.legacyKey || order.id,
              input: (input.material + input.expense + input.lineValue) / 100,
              completed: input.completed,
              wip: input.wip,
              equivalent: input.processingCompletion
            }
          ]
        );
      cost.date = d.date;
      cost.openingContinuation = true;
    } else derived(s, modules, d, 'WIP', {'工单': x['工单'], '期间': periodOf(d.date)});
    d.quality = '待检';
  } else if (c === 'SHIP') {
    const so = s.docs[x['销售订单'] || d.source];
    ensure(so?.code === 'SO' && ['已批准', '已完成'].includes(so.status), '销售订单尚未审核');
    requireExportShipmentApproval(s, so);
    requireShipmentWeighingReview(s, d);
    validateOrderFulfilment(s, d, {executing: true});
    const n = amount(d);
    let issuedCost = 0;
    const stockAccounts = new Map();
    // Credit is re-reserved within the order's current (closure-limited) quantities, or the issued quantity when an
    // approved tolerance lets this shipment exceed the order (WP-FIX SAL-10); a strict order covers the issued tasks.
    refreshOrderGuarantee(s, so, undefined, {shipment: d});
    const admission = requireLegacyShipmentAdmission(s, d, so);
    if (admission) d.customerAdmissionCheck = admission; // WP-FIX SAL-13
    for (const l of lines) {
      ensure(Number(l.weight) === baseQty(l), '复磅实重与出库数量不一致');
      const b = usable(s, l.batch, baseQty(l), {name: x['客户'], partnerId: d.partnerId}, d.date);
      // WP-FIX SAL-14 / QA-10: shelf life, COA and label version of the line, and first-expiry-first-out among the lots this order may use.
      (d.releaseDocuments ||= {})[l.id] = shipmentQualityDocuments(s, d, l, b);
      const fefo = requireFefoChoice(s, {
        line: l,
        batch: b,
        item: l.item,
        org: d.org,
        need: baseQty(l),
        label: '发货',
        eligible: z => (!so.fields?.['用途'] || z.purpose === so.fields['用途']) && (!z.owner || z.owner === '本法人'),
        usable: z => inventoryStatus(s, z, {name: x['客户'], partnerId: d.partnerId}, d.date).available
      });
      if (fefo) (d.fefoChoices ||= {})[l.id] = fefo;
      ensure(!b.qualityReviewedAt || d.date >= b.qualityReviewedAt, '出库日期不能早于批次质量放行日期：' + b.id);
      ensure(!b.owner || b.owner === '本法人', '代管或他人货权库存不能作为本企业销售出库');
      ensure(b.item === l.item, '产品与批次不匹配');
      ensure(b.account, '库存批次缺少账务科目，请先修复批次账务属性');
      const cost = Math.round(((b.cost || 0) * baseQty(l)) / b.qty);
      // WP-FIX CST-03: the sold share of an inventory write-down provision moves out with the goods (Dr 1409 / Cr 6401).
      const provision = releaseInventoryProvision(s, {
        batch: b,
        qty: baseQty(l),
        source: d.id,
        date: d.date,
        period: x['期间'] || periodOf(d.date),
        org: d.org,
        maker: d.maker,
        account: '6401 主营业务成本',
        type: '销售出库'
      });
      if (provision) l.provisionReleased = provision;
      stockAccounts.set(b.account, (stockAccounts.get(b.account) || 0) + cost);
      b.cost -= cost;
      l.issuedCost = cost;
      l.shippedValue = lineAmount(l.qty, l.price, rate(d));
      issuedCost += cost;
      move(s, d, b, -baseQty(l), '销售出库');
      s.genealogy.push({from: b.id, to: x['客户'], qty: baseQty(l), source: d.id});
    }
    d.deliveryCost = issuedCost;
    // WP-FIX SAL-07 (§11.3, §12.4): issued goods stay in 1406 发出商品 until revenue is recognised; recognition moves
    // the matching cost to 6401 (sales-goods-in-transit.mjs). The voucher type stays 销售成本 so the unload reversal finds it.
    if (s.configuration.some(r => r.type === 'posting' && r.key === 'SHIP:销售成本' && r.org === d.org))
      addVoucher(s, d, issuedCost, '销售成本', goodsInTransitAccount, '1405 库存商品');
    else
      journal(s, {
        source: d.id,
        type: '销售成本',
        period: x['期间'] || periodOf(d.date),
        date: d.date,
        org: d.org,
        maker: d.maker,
        ruleVersion: 'SIM-DEFAULT:SHIP:发出商品',
        lines: [
          {account: goodsInTransitAccount, debit: issuedCost / 100, aux: x['客户']},
          ...[...stockAccounts].map(([account, value]) => ({account, credit: value / 100, aux: x['客户']}))
        ]
      });
    recordGoodsIssued(s, d, issuedCost, x['期间'] || periodOf(d.date));
    d.shippedAmount = n;
    d.valuationBasis = {
      version: 'BASE-LINE-1',
      currency: x['币种'] || 'CNY',
      exchange: rate(d),
      method: '数量乘原单价乘汇率，逐行取本位币分后汇总'
    };
    d.deliveryStatus = '待签收';
    d.shipmentGate = {
      status: '待复核',
      executedBy: user.id,
      executedOn: s.accessDate || d.date,
      basis: {
        order: so.id,
        trip: x['车次'],
        ticket: x['磅单号'],
        scale: x['地磅编号'],
        lines: clone(
          lines.map(line => ({id: line.id, batch: line.batch, qty: baseQty(line), issuedCost: line.issuedCost}))
        ),
        deliveryCost: issuedCost
      }
    };
    awaitingShipmentGate = true;
    derived(s, modules, d, 'AR', {'销售订单': so.id, '交付证据': d.id, '收入金额': n / 100, '开票金额': n / 100}, [
      {id: 'L1', source: d.id, amount: n / 100, right: '无条件应收'}
    ]);
  } else if (c === 'CREDIT') {
    validateCreditTarget(s, d); // F-CREDIT-N03: the order may have been cancelled after approval
    const f = registerIncoming(s, {
      number: x['银行流水'],
      customer: x['客户'],
      amount: money(x['到账金额']),
      currency: x['币种'],
      source: d.id,
      org: d.org,
      date: d.date,
      maker: d.maker
    });
    allocateIncoming(s, {fund: f.id, order: x['订单'], amount: money(x['分配金额']), source: d.id});
  } else if (c === 'AR') {
    const ar = recognizeRevenue(s, d),
      n = ar.amount;
    d.financial = ar.type;
    derived(
      s,
      modules,
      d,
      'CASH',
      {
        '来源单': d.id,
        '订单': ar.order,
        '客户': s.docs[ar.order]?.fields['客户'],
        '币种': 'CNY',
        '到账金额': n / 100,
        '核销金额': n / 100
      },
      [{id: 'L1', source: d.id, amount: n / 100}]
    );
  } else if (c === 'CASH') {
    const ar = s.receivables.find(a => a.source === x['来源单']);
    ensure(ar, '应收来源不存在');
    const n = money(x['核销金额']);
    let rest = n;
    const rows = [];
    for (const a of s.allocations.filter(a => a.order === ar.order && a.amount > a.used)) {
      const take = Math.min(rest, a.amount - a.used);
      if (take) rows.push({receivable: ar.id, fund: a.fund, amount: take});
      rest -= take;
      if (!rest) break;
    }
    if (rest > 0) {
      const f = registerIncoming(s, {
        number: x['银行流水'],
        customer: x['客户'],
        amount: money(x['到账金额']),
        currency: x['币种'],
        source: d.id,
        org: d.org,
        date: d.date,
        maker: d.maker
      });
      rows.push({receivable: ar.id, fund: f.id, amount: rest});
    }
    clearIncoming(s, d, rows);
    d.financial = ar.open ? '部分核销' : '已核销';
  } else if (c === 'COUNT') {
    requireFrozenCountUnchanged(s, d);
    releaseCountFreeze(s, d, '盘点执行：按审批实盘调整'); // F-COUNT-N02: a freeze count releases its holds before adjusting
    // WP-FIX PUR-17: loss within the registered quota goes to 6602; the excess goes to 1901 pending a loss approval.
    const countSummary = countDifferenceSummary(lines, x),
      excessByLine = allocateCountExcess(countSummary.rows, countSummary.excess),
      excessLines = [];
    for (const l of lines) {
      const b = batch(s, l.batch);
      const snapshot = l.countSnapshot;
      ensure(snapshot, '缺少已确认的盘点快照');
      const delta = q(Number(l.actual) - snapshot.qty);
      const returned = returnCountTarget(s, d, b);
      if (returned) {
        ensure(
          snapshot.returnCountVersion === (returned.countAdjustments || []).length,
          '退料隔离批盘点快照已过期，期间已有其他盘点执行，请重新盘点'
        );
        ensure(
          q(b.qty) === q(snapshot.qty) && b.cost === snapshot.cost,
          '退料隔离批盘点快照已过期，期间已有其他库存或处置执行，请重新盘点'
        );
      }
      if (returned && delta) {
        ensure(
          !['已处置', '已盘亏结案'].includes(returned.status),
          '已结案的退料批须先办理受控差异恢复，不能直接盘点增量'
        );
        const prior = materialReturnCount(s, returned);
        ensure(prior.matched, '退料批现存数量与已批准盘点记录不一致');
        if (delta > 0 && returned.status === '已放行') {
          (returned.reviewHistory ||= []).push(clone(returned.review));
          returned.review = null;
          returned.status = '待质量复核';
          b.quality = '待检';
        }
      }
      ensure(!delta || l.reason || x['差异原因'], '盘点差异须填写原因');
      ensure(q(b.qty + delta) >= 0, '盘点差异叠加后续移动导致库存为负，请核对来源');
      const cost = snapshot.qty ? Math.round((snapshot.cost * delta) / snapshot.qty) : money(l.price || 0) * delta;
      ensure(b.cost + cost >= 0, '盘点调整导致价值为负');
      b.cost += cost;
      move(s, d, b, delta, '盘点调整');
      if (returned && delta) {
        (returned.countAdjustments ||= []).push({
          document: d.id,
          line: l.id,
          delta,
          date: d.date,
          reason: l.reason || x['差异原因'],
          reviewer: d.approvalPlan?.approvals?.at(-1)?.user
        });
        const exhausted = q(b.qty) === 0;
        if (exhausted) {
          returned.status = '已盘亏结案';
          returned.countClosure = {
            document: d.id,
            originalQty: returned.qty,
            countDelta: q((returned.countAdjustments || []).reduce((total, event) => total + event.delta, 0)),
            disposedQty: q(
              (returned.dispositions || [returned.disposition].filter(Boolean)).reduce(
                (total, event) => total + event.qty,
                0
              )
            ),
            remainingQty: 0,
            date: d.date
          };
        }
        for (const disposition of Object.values(s.docs).filter(
          doc =>
            doc.code === 'MRB' &&
            doc.materialReturn === returned.id &&
            ['草稿', '已退回', '待审核', '已批准'].includes(doc.status)
        )) {
          if (exhausted) {
            disposition.status = '已取消';
            disposition.approval = '盘亏结案';
            disposition.result = '隔离批已由盘点差异全量盘亏，原处置申请终止';
          } else if (['待审核', '已批准'].includes(disposition.status)) {
            disposition.status = '已退回';
            disposition.approval = '已退回';
            disposition.reviewNote = '隔离批盘点数量已变化，请按原退料量与盘点增减量重新核对并送审';
          } else continue;
          disposition.version++;
          log(
            s,
            disposition,
            user,
            exhausted ? '盘亏结案终止处置' : '盘点差异退回处置审批',
            d.id + ' · ' + delta + ' kg'
          );
        }
      }
      ensure(b.account, '库存批次缺少账务科目，请先修复批次账务属性');
      const excessQty = excessByLine.get(l.id) || 0,
        excessCost = excessQty && delta ? Math.round((cost * excessQty) / Math.abs(delta)) : 0;
      if (cost - excessCost) addVoucher(s, d, cost - excessCost, '盘点差异 ' + l.id, b.account, '6602 管理费用');
      if (excessCost) {
        addVoucher(s, d, excessCost, '盘点超定额损耗 ' + l.id, b.account, countExcessAccount);
        excessLines.push({line: l.id, batch: b.id, qty: excessQty, value: -excessCost});
      }
      l.adjustedQty = delta;
      l.subsequentMovements = s.moves
        .slice(snapshot.moveIndex)
        .filter(m => m.batch === b.id && m.document !== d.id)
        .map(m => m.id);
    }
    if (excessLines.length)
      d.excessLoss = {
        qty: q(excessLines.reduce((n, row) => n + row.qty, 0)),
        value: excessLines.reduce((n, row) => n + row.value, 0),
        quota: countSummary.quota,
        quotaRegistered: countSummary.quotaRegistered,
        loss: countSummary.loss,
        account: countExcessAccount,
        lines: excessLines,
        status: '待损失审批',
        executedBy: user.id
      };
    followExternalCount(s, d); // F-3PL-N06: a count derived from a three-way reconciliation closes it
  } else if (c === 'STK') {
    const b = batch(s, x['批次']);
    if (x['动作'] === '解除') {
      const active = s.holds.filter(h => h.batch === b.id && h.active);
      ensure(x['冻结记录'] || active.length === 1, '请选择需要解除的冻结记录');
      releaseStock(s, b, x['冻结记录'] || active[0]?.id, x['解除依据']);
    } else
      holdStock(s, b, d.id, {start: Number(x['范围起点'] || 0), qty: Number(x['冻结数量']), reason: x['冻结原因']});
  } else if (c === 'TRACE') {
    const root = batch(s, x['批次']);
    // F-SAMPLE-N06: a re-test hand-over cites the re-test report the QC already issued; no second version is signed.
    if (d.retestSource) {
      validateTraceVersion(s, d);
      d.traceSource = {
        batch: root.id,
        inspection: root.inspection,
        externalId: root.inspectionExternalId,
        reportVersion: Number(root.reportVersion),
        mode: '复检改判承接',
        retest: d.retestSource
      };
    } else {
      const currentVersion = Number(root.reportVersion),
        nextVersion = Number(x['新报告版本']);
      ensure(
        Number.isInteger(currentVersion) && currentVersion > 0 && String(root.inspectionExternalId || '').trim(),
        '批次缺少当前有效检验报告版本或来源，不能直接改判'
      );
      ensure(Number.isInteger(nextVersion) && nextVersion > currentVersion, '新报告版本须为大于当前有效版本的正整数');
      d.traceSource = {
        batch: root.id,
        inspection: root.inspection,
        externalId: root.inspectionExternalId,
        reportVersion: currentVersion
      };
      (root.reportHistory ||= []).push({
        ...d.traceSource,
        status: '已被替代',
        replacedBy: nextVersion,
        replacement: d.id
      });
      root.reportVersion = nextVersion;
      root.inspection = d.id;
      root.inspectionExternalId = 'TRACE-' + d.id;
      d.rejudgedSplitLots = rejudgeSplitLots(s, root, d.traceSource, nextVersion, d); // WP-FIX AUD-1-quality-production-2 (U20, QA-15): lots split under the same report
    }
    root.quality = '不合格';
    const seen = /* @__PURE__ */ new Set([root.id]);
    let changed = true;
    while (changed) {
      changed = false;
      for (const e of s.genealogy)
        if (seen.has(e.from) && !seen.has(e.to)) {
          seen.add(e.to);
          changed = true;
        }
    }
    const bs = s.batches.filter(b => seen.has(b.id) && b.qty > 0);
    const external = b => /在外|外协|委外/.test(String(b.location || '')) || b.quality === '委外在制';
    const inventory = bs.filter(b => !b.transit && !external(b));
    const transit = bs.filter(b => b.transit);
    const outside = bs.filter(b => !b.transit && external(b));
    for (const b of [...inventory, ...transit]) {
      prepareStock(s, b);
      holdStock(s, b, d.id, {
        ranges: clone(b.ranges),
        reason: '召回 ' + d.id,
        kind: b.transit ? '召回在途控制' : '召回'
      });
    }
    const sold = s.moves
      .filter(m => m.type === '销售出库' && seen.has(m.batch))
      .map(movement => {
        const shipment = s.docs[movement.document];
        return {
          movement: movement.id,
          document: movement.document,
          batch: movement.batch,
          partnerId: shipment?.partnerId || '',
          customer: shipment?.partnerNameSnapshot || shipment?.fields?.['客户'] || '待核对客户',
          date: movement.date,
          qty: q(-movement.qty)
        };
      });
    const cancellableStatus = new Set(['草稿', '已退回', '待审核', '已批准']),
      instructionCodes = new Set(['REL', 'SHIP', 'ISS', 'MOV', 'OUT']);
    const touchesAffected = instruction =>
      instructionCodes.has(instruction.code) &&
      (seen.has(instruction.fields?.['批次']) || (instruction.lines || []).some(line => seen.has(line.batch)));
    const cancelledInstructions = [];
    for (const instruction of Object.values(s.docs).filter(
      instruction =>
        instruction.id !== d.id && cancellableStatus.has(instruction.status) && touchesAffected(instruction)
    )) {
      const physicallyStarted =
        Boolean(instruction.transfer) || s.moves.some(movement => movement.document === instruction.id);
      if (physicallyStarted) continue;
      instruction.status = '已取消';
      instruction.approval = '召回撤令';
      instruction.execution = '已撤销未执行指令';
      instruction.cancelReason = '来源批次改判召回：' + d.id;
      instruction.result = '未执行指令已撤销；已发生实物事实仍保留';
      instruction.version++;
      cancelledInstructions.push({
        document: instruction.id,
        code: instruction.code,
        status: '已取消',
        reason: instruction.cancelReason
      });
      log(s, instruction, user, '召回撤销未执行指令', d.id);
      releaseCancelledSources(s, instruction);
    }
    const production = recallProductionScope(s, seen); // WP-FIX QA-08: line-side and in-process quantities belong to the scope
    s.recalls.push({
      id: 'ZH-' + d.id,
      source: d.id,
      root: root.id,
      batches: bs.map(b => b.id),
      scope: [...seen],
      lineSide: production.lineSide,
      wip: production.wip,
      lineSideQty: production.lineSideQty,
      wipQty: production.wipQty,
      affected: q(
        sum(inventory, 'qty') +
          sum(transit, 'qty') +
          sum(outside, 'qty') +
          sum(sold, 'qty') +
          production.lineSideQty +
          production.wipQty
      ),
      moveIndex: s.moves.length,
      finishedBefore: Object.values(s.docs)
        .filter(doc => doc.code === 'FIN' && doc.status === '已完成')
        .map(doc => doc.id),
      inventory: inventory.map(b => ({
        batch: b.id,
        item: b.item,
        location: b.location,
        qty: q(b.qty),
        status: '在库已冻结'
      })),
      transit: transit.map(b => ({
        batch: b.id,
        item: b.item,
        location: b.location,
        destination: b.destination || '待核对目的地',
        qty: q(b.qty),
        status: '在途系统锁定，待接收隔离'
      })),
      outside: outside.map(b => ({
        batch: b.id,
        item: b.item,
        location: b.location,
        qty: q(b.qty),
        status: '在外待协同，未标记为已冻结'
      })),
      sold,
      controlled: q(sum(inventory, 'qty')),
      transitQty: q(sum(transit, 'qty')),
      outsideQty: q(sum(outside, 'qty')),
      shipped: q(sum(sold, 'qty')),
      recovered: 0,
      recoveries: [],
      cancelledInstructions,
      active: true,
      createdAt: d.date
    });
    s.recalls.at(-1).gateShipments = markRecallShipments(s, s.recalls.at(-1), seen); // WP-FIX SAL-03: loaded shipments waiting at the gate
    s.recalls.at(-1).value = recallValueRecord(s, s.recalls.at(-1), d); // WP-FIX AUD-1-quality-production-12 (QA-17, U20): value difference by the configured basis (Q11)
    d.recall = '召回中';
  } else if (c === 'MRB') {
    const containment = requireContainment(s, d, {executing: true});
    const b = batch(s, x['批次']),
      n = Number(x['处置数量']);
    ensure(n > 0 && n <= b.qty, '处置数量超范围');
    ensure(['让步', '退货', '报废', '返工'].includes(x['处置方式']), '请选择有效的质量处置方式');
    if (d.productionDeviation) {
      const output = s.docs[d.sourceOutput],
        origin = s.docs[d.productionDeviation];
      ensure(
        origin?.code === 'EXEC' &&
          origin.processDeviation?.mrb === d.id &&
          output?.code === 'FIN' &&
          output.status === '已完成',
        '生产偏差来源或待检产出尚未完成交接'
      );
      ensure(
        output.lines.some(line => line.batch === b.id) && b.productionDeviation?.mrb === d.id,
        '生产偏差处置只能引用本次隔离产出批次'
      );
      ensure(x['处置方式'] !== '退货', '生产偏差产出没有采购退货来源，不能选择退货');
    }
    const before = {qty: q(b.qty), cost: money(b.cost), quality: b.quality, freeze: q(b.freeze)},
      affectedBatches = [];
    if (x['处置方式'] === '让步') {
      // WP-FIX PUR-12: the concession scope is a customer (as before) or a use, product or work order.
      const scope = requireConcessionScope(d, '让步须指定客户', s);
      const limit = target => {
        if (scope.kind === '客户') {
          target.customer = x['限定客户'];
          copyCustomerRestriction(d, target);
        } else {
          delete target.customer;
          target.concession = {kind: scope.kind, target: scope.target, mrb: d.id};
        }
      };
      if (n < b.qty) {
        const value = takeValue(b, n);
        const transfer = inventoryMove(s, d, b, -n, '让步拆批', {
          ignoreHolds: true,
          ...(containment ? {requestedRanges: containment.ranges} : {})
        });
        const child = addBatch(s, d, b.id + '-R' + Object.keys(s.docs).length, b.item, n, b.location, b.id);
        child.cost = value;
        inheritBatchControls(s, b, transfer, child);
        for (const key of ['reportVersion', 'inspection', 'inspectionExternalId', 'coaBasis'])
          if (b[key] !== undefined) child[key] = clone(b[key]); // WP-FIX AUD-1-quality-production-3 (U05): the conceded lot keeps its inspection report
        child.quality = '让步放行';
        limit(child);
        affectedBatches.push(child.id);
      } else {
        b.quality = '让步放行';
        limit(b);
        // A quality concession does not remove independent inventory holds.
        b.freeze = inventoryStatus(s, b, x['限定客户']).frozen;
      }
    } else if (x['处置方式'] === '退货') {
      const ranges = containment ? beginContainedReturn(s, d) : undefined;
      d.purchaseReturn = returnApprovedQualityStock(s, d, b, n, user, ranges).id;
    } else if (x['处置方式'] === '报废') {
      // WP-FIX CST-03: the scrapped share of a write-down provision is released against the same loss account.
      const provision = releaseInventoryProvision(s, {
        batch: b,
        qty: n,
        source: d.id,
        date: d.date,
        period: x['期间'] || periodOf(d.date),
        org: d.org,
        maker: d.maker,
        account: '6602 管理费用',
        type: '质量报废'
      });
      if (provision) d.scrapProvisionReleased = provision;
      const value = takeValue(b, n);
      d.scrapValue = value;
      if (containment)
        inventoryMove(s, d, b, -n, '质量' + x['处置方式'], {ignoreHolds: true, requestedRanges: containment.ranges});
      else move(s, d, b, -n, '质量' + x['处置方式']);
      addVoucher(
        s,
        d,
        value,
        '质量处置损失',
        '6602 管理费用',
        b.account || (['生物多糖A', '生物多糖B'].includes(b.item) ? '1405 库存商品' : '1403 原材料')
      );
    } else {
      // WP-FIX QA-05 (§7.4 返工): the disposition opens a rework order. Its input is the restricted quantity with its value —
      // split into its own lot when only part of the batch is reworked, so the rest of the batch keeps its own state — and
      // its output is that lot under a controlled re-inspection; the source batch, deviation history and genealogy stay.
      let target = b;
      if (n < b.qty) {
        const value = takeValue(b, n),
          transfer = containment
            ? inventoryMove(s, d, b, -n, '人工偏差返工拆批', {ignoreHolds: true, requestedRanges: containment.ranges})
            : inventoryMove(s, d, b, -n, '返工拆批');
        target = addBatch(s, d, b.id + '-W' + Object.keys(s.docs).length, b.item, n, b.location, b.id);
        target.cost = value;
        inheritBatchControls(s, b, transfer, target);
        affectedBatches.push(target.id);
        for (const key of ['reportVersion', 'inspection', 'inspectionExternalId'])
          if (b[key] !== undefined) target[key] = clone(b[key]);
      }
      target.quality = '返工中';
      const order = {
        id: 'RW-' + d.id,
        mrb: d.id,
        org: d.org,
        date: d.date,
        sourceBatch: b.id,
        input: {batch: target.id, qty: q(n), value: target.cost},
        output: {batch: target.id, mode: target === b ? '受控复检范围' : '返工新批'},
        status: '返工中',
        createdBy: user.id
      };
      (s.reworkOrders ||= []).push(order);
      d.reworkOrder = order.id;
      const inspection = derived(s, modules, d, 'QC', {'批次': target.id, '检验类型': '返工'});
      d.reinspection = inspection.id;
      order.reinspection = inspection.id;
      if (containment || target !== b) d.reinspectionBatch = target.id;
    }
    b.freeze = Math.min(b.freeze, b.qty);
    if (!affectedBatches.length) affectedBatches.push(b.id);
    d.dispositionExecution = {
      method: x['处置方式'],
      qty: q(n),
      batch: b.id,
      before,
      after: {qty: q(b.qty), cost: money(b.cost), quality: b.quality, freeze: q(b.freeze)},
      affectedBatches,
      executedBy: user.id,
      executedOn: s.accessDate || d.date,
      reinspection: d.reinspection || ''
    };
    awaitingDispositionClose = true;
    if (d.materialReturn) {
      const returned = s.materialReturns.find(row => row.id === d.materialReturn);
      const event = {document: d.id, method: x['处置方式'], qty: n, date: d.date};
      returned.dispositions ||= [returned.disposition].filter(Boolean);
      returned.dispositions.push(event);
      returned.disposition = event;
      returned.status = b.qty === 0 ? '已处置' : '不合格待处置';
    }
  } else if (c === 'MOV') {
    return dispatchTransfer(s, d, user);
  } else if (c === 'TANK') {
    executeTankTransfer(s, d, user); // F-TANK-N05: two ends moved once by the frozen check; the difference waits in a held in-pipe lot for N06
  } else if (c === 'OUT') {
    // F-OUT-N04/N06: the loss actually recorded stays within the loss allowance approved for this order.
    ensure(
      q(sum(lines, 'loss')) <= q(Number(x['批准损耗'] || 0)),
      '委外实际损耗超过批准损耗 ' + Number(x['批准损耗'] || 0) + '；须撤回后按实际损耗重新送审'
    );
    ensure(String(x['加工费'] ?? '').trim() !== '', '请填写加工费；本次无加工费请填 0');
    const fee = money(x['加工费']),
      fees = allocate(
        fee,
        lines.map(l => Number(l.sent))
      );
    let lossValue = 0;
    for (const [index, l] of lines.entries()) {
      ensure(q(Number(l.sent)) === q(Number(l.received) + Number(l.remaining) + Number(l.loss)), '委外数量不守恒'); // WP-FIX AUD-1-purchase-warehouse-6 (U26): decimal quantities compared at quantity precision
      const b = usable(s, l.batch, Number(l.sent), undefined, d.date);
      ensure(l.item === b.item, '委外物料须与发出批次物料一致：' + b.id); // F-OUT-N05
      ensure(!b.owner || b.owner === '本法人', '他人货权库存不能作为本企业委外成本');
      const value = takeValue(b, Number(l.sent));
      const [receivedValue, remainingValue, loss] = allocate(value, [
        Number(l.received),
        Number(l.remaining),
        Number(l.loss)
      ]);
      move(s, d, b, -Number(l.sent), '委外发出');
      ensure(Number(l.received) > 0 || !fees[index], '本次无委外收回量时，加工费用应留在后续结算');
      if (Number(l.received) > 0) {
        const child = addBatch(s, d, b.id + '-W' + s.batches.length, l.item, Number(l.received), '委外待检区', b.id);
        child.cost = receivedValue + fees[index];
        child.owner = b.owner || '本法人';
        l.receivedBatch = child.id;
        derived(s, modules, d, 'QC', {'批次': child.id});
      }
      if (Number(l.remaining) > 0) {
        const outside = addBatch(
          s,
          d,
          b.id + '-OUT' + s.batches.length,
          l.item,
          Number(l.remaining),
          '委外在外仓',
          b.id
        );
        outside.cost = remainingValue;
        outside.quality = '委外在制';
        outside.owner = b.owner || '本法人';
        l.outsideBatch = outside.id;
      }
      d.outsideCost = (d.outsideCost || 0) + remainingValue;
      lossValue += loss;
      l.lossValue = loss;
    }
    if (fee) {
      ensure(x['受托方'], '请选择委外受托方');
      s.payables.push({
        id: 'AP-OUT-' + d.id,
        source: d.id,
        supplier: x['受托方'],
        amount: fee,
        open: fee,
        date: d.date,
        org: d.org,
        type: '委外加工',
        ...(partnerReferenceSnapshot(d) || {})
      });
      addVoucher(s, d, fee, '委外费用', '1403 原材料', '220202 应付货款');
    }
    if (lossValue) addVoucher(s, d, lossValue, '委外批准损耗', '6602 管理费用', '1403 原材料');
    d.outsourcingExecution = {
      by: user.id,
      on: s.accessDate || d.date,
      payable: fee ? 'AP-OUT-' + d.id : '',
      fee,
      status: fee ? '待会计对账' : '无加工费无需对账'
    };
    // WP-FIX PUR-14 (§9.3 OS-01, §14.4 U26): dispatch and return are separate events. Material still outside keeps the task
    // open (委外在外) until receiveOutsourcing brings it back, as the same or another output material.
    d.outsourcingEvents = [
      {
        kind: '发出',
        by: user.id,
        on: s.accessDate || d.date,
        lines: lines.map(l => ({
          line: l.id,
          batch: l.batch,
          sent: Number(l.sent),
          received: Number(l.received),
          remaining: Number(l.remaining),
          loss: Number(l.loss),
          receivedBatch: l.receivedBatch || '',
          outsideBatch: l.outsideBatch || ''
        }))
      }
    ];
    awaitingOutsideReturn = lines.some(l => Number(l.remaining) > 0);
  } else if (c === 'RECOV') {
    // F-RECOV-N05: the batch keeps the approved target route and reuse quantity that every later issue checks (F-RECOV-N06).
    ensure(Number(x['溶液质量']) > 0, '溶液质量须大于零');
    ensure(Number(x['质量分数']) > 0 && Number(x['质量分数']) <= 1, '质量分数须在0到1之间');
    const basis = validateRecoveryRequest(s, d, {
      expectedPolicy: d.recoverySnapshot?.policy,
      on: [d.date, s.accessDate].filter(Boolean).sort().at(-1)
    });
    // WP-FIX CST-09: the batch carries the recovered material's own identity from the approved policy, keeps solution,
    // pure and standard-equivalent quantities apart, and records its valuation basis (the policy's value mode).
    const amounts = recoveryQuantities(d),
      policy = basis.policy;
    const b = addBatch(
      s,
      d,
      'HS' + s.batches.length,
      policy.content.recoveredItem,
      amounts.solution,
      '回收待检区',
      basis.source
    );
    b.recovery = {
      document: d.id,
      source: basis.source,
      sourceStep: basis.step,
      targetRoute: x['目标路线'],
      approvedReuse: approvedReuse(d, policy),
      ratio: Number(x['允许比例']),
      reuseBasis: policy.content.reuseBasis,
      policy: clone(policy),
      material: basis.item,
      ...amounts,
      valuation: {
        policy: {id: policy.id, version: policy.version, fingerprint: policy.fingerprint},
        mode: policy.content.valueMode,
        amount: 0,
        basis: policy.content.basis
      }
    };
    const recall = activeRecallFor(s, [basis.source]);
    if (recall) placeUnderRecall(s, recall, b, '召回范围回收产出，已冻结');
    d.pure = amounts.pure;
    d.standardEquivalent = amounts.standardEquivalent;
    d.recoveredItem = b.item;
    d.approvedReuse = b.recovery.approvedReuse;
    d.recoveryBatch = b.id;
    derived(s, modules, d, 'QC', {'批次': b.id});
  } else if (c === 'CONT') {
    ensure(!d.exception || d.exception.status !== '待处理', `存在未解决业务异常：${d.exception?.reason || ''}`);
    const primary = lines.filter(line => String(line.name || '').trim() === String(x['主计量源'] || '').trim());
    const basis = primary.length ? primary : lines.length === 1 && !String(lines[0].name || '').trim() ? lines : [];
    ensure(basis.length === 1, '须且只能有一条明细匹配主计量源');
    const n = sum(basis, 'end') - sum(basis, 'start') + sum(basis, 'outflow') - sum(basis, 'inflow');
    ensure(n >= 0, '期间报产为负');
    ensure(
      !s.published.some(p => p.code === 'CONT' && p.fields['装置'] === x['装置'] && p.fields['期间'] === x['期间']),
      '该装置期间已经报产'
    );
    d.output = n;
    // WP-FIX PUR-18 (v1.0 §9.3; §14.4 U34): the primary source alone books the output. Every other measurement line is
    // only compared with it and its difference recorded; tank transfers already posted in the period are identified as
    // in-group movements (CONT boundary = posted movements), never booked again.
    d.comparisons = continuousComparisons(s, d, basis[0], n);
    publish(s, d);
  } else if (c === 'EQ') {
    if (d.cleaningContractVersion === 1) {
      const requirement = requireCleaningRequirement(s, d),
        requestId = String(values.requestId || '').trim();
      ensure(requestId, '清洗实际办理缺少请求标识');
      const actual = {
        ...clone(d.cleaningActual || {}),
        id: 'CLEAN-' + d.id + '-' + ((d.cleaningAttempts?.length || 0) + 1),
        requestId,
        expectedVersion: d.version,
        user: user.id,
        standardFingerprint: requirement.source.fingerprint,
        useRevision: s.equipment.find(row => row.id === d.fields['设备'])?.useRevision || 0
      };
      validateCleaningActualContract(requirement, actual);
      ensure(
        actual.rows.every(row => row.operator === user.id),
        '清洗检查操作人必须使用当前执行账号，不能手工代填身份'
      );
      d.cleaningAttempts ||= [];
      d.cleaningAttempts.push(actual);
      d.cleaningActual = clone(actual);
      d.status = '待质量复核';
      d.execution = '清洗实际待独立质量复核';
      return '清洗实际已提交质量复核';
    }
    ensure(
      lines.every(l => l.pass),
      '设备验收项尚未全部通过'
    );
    ensure(
      lines.every(
        l =>
          String(l.result || '').trim() &&
          !['待验收', '待分析'].includes(String(l.result).trim()) &&
          String(l.operator || '').trim()
      ),
      '设备验收须填写实际结果和操作人'
    );
    const e = s.equipment.find(e2 => e2.id === x['设备']);
    ensure(e, '设备不存在');
    ensure(!e.clean, '设备已清洗放行，无需重复清洗作业');
    ensure(
      (d.sourceSnapshot?.useRevision ?? d.equipmentUseRevision ?? 0) === (e.useRevision || 0),
      '设备在本次清洗后已被使用，请重新发起清洗作业'
    );
    const actualStart = validDateTime(x['实际清洗开始时间']),
      actualEnd = validDateTime(x['实际清洗完成时间']);
    ensure(actualStart < actualEnd, '实际清洗完成时间须晚于开始时间');
    if (e.lastUse)
      ensure(actualStart > (e.lastUse.actualEnd || e.lastUse.date + 'T23:59'), '实际清洗须发生在设备最近一次使用后');
    if (d.source) {
      const plan = s.docs[d.source];
      ensure(
        plan?.code === 'PLAN' &&
          plan.status === '已批准' &&
          plan.org === d.org &&
          plan.fields['设备'] === e.id &&
          d.sourceSnapshot?.equipment === e.id &&
          x['工单'] === plan.id,
        '设备验收与来源生产计划不一致'
      );
    }
    if (d.source) ensure(actualEnd <= d.sourceSnapshot.plannedStart, '实际清洗完成时间不得晚于计划开始时间');
    ensure(x['清洗证据'], '请填写清洗证据');
    if (d.returnedAttempt) {
      const previous = d.cleaningAttempts?.at(-1);
      ensure(
        JSON.stringify({lines, evidence: x['清洗证据'], reviewBasis: x['复核依据'], actualStart, actualEnd}) !==
          JSON.stringify({
            lines: previous.lines,
            evidence: previous.evidence,
            reviewBasis: previous.reviewBasis,
            actualStart: previous.actualStart,
            actualEnd: previous.actualEnd
          }),
        '退回补正后须修改实际记录或补充证据'
      );
    }
    d.cleaningAttempts ||= [];
    d.cleaningAttempts.push({
      number: d.cleaningAttempts.length + 1,
      user: user.id,
      lines: clone(lines),
      evidence: x['清洗证据'],
      reviewBasis: x['复核依据'],
      actualStart,
      actualEnd,
      useRevision: e.useRevision || 0,
      date: d.date
    });
    d.returnedAttempt = false;
  } else if (c === 'ALLOC') {
    // F-ALLOC-N04/N05: the approved source model is frozen with the pool; allocation never invents a supplier payable.
    ensure(String(x['费用池'] ?? '').trim() !== '', '请填写费用池；本期确无加工费用的填 0 并在来源事件中写明依据');
    const frozen = d.allocationBasisContractVersion === 1 ? requireAllocationBasis(s, d) : null;
    const source = allocationSource(s, d),
      pool = source.pool;
    // WP-FIX CST-08 / CST-02 (U28): one cent arithmetic with the frozen contract, no negative cost row, tail recorded.
    const shares = frozen
      ? {amounts: lines.map(l => frozen.lines.find(row => row.object === l.object).amount)}
      : poolShares(
          pool,
          lines.map(l => l.driver)
        );
    const tail = frozen
      ? frozen.tail
      : tailRecord(
          shares.tail,
          lines.map(l => l.object)
        );
    lines.forEach((l, i) => {
      const n = shares.amounts[i];
      ensure(s.workOrders[l.object], '请选择已下达的工单作为分配对象');
      l.amount = n / 100;
      s.costs.push({
        id: d.id + '-' + l.id,
        source: d.id,
        order: l.object,
        period: x['期间'],
        type: '费用分配',
        amount: n,
        org: d.org,
        sourceType: source.type,
        sourceDocument: source.reference,
        basis: source.basis,
        allocationEvidence: frozen
          ? {
              fingerprint: frozen.fingerprint,
              records: frozen.records.map(row => ({identity: row.identity, version: row.recordVersion, row: row.row})),
              shares: frozen.lines.find(row => row.object === l.object)?.shares || []
            }
          : undefined,
        ...(pool === 0 ? {zeroDeclared: true} : {}),
        ...(tail.order === l.object && tail.amount ? {tail: tail.amount} : {})
      });
    });
    d.costSource = clone(source);
    d.allocationTail = clone(tail);
    if (pool > 0 && source.type === '批准预估') {
      s.estimates.push({
        id: 'EST-' + d.id,
        source: d.id,
        amount: pool,
        open: pool,
        org: d.org,
        date: d.date,
        type: '制造费用批准预估',
        basis: source.basis
      });
      addVoucher(s, d, pool, '批准预估制造费用归集', '5001 生产成本', '220201 应付暂估');
    }
    if (pool > 0 && source.type === '内部成本')
      addVoucher(s, d, pool, '内部成本重分类', '5001 生产成本', '6602 管理费用');
    if (pool > 0 && source.type === '供应商发票')
      addVoucher(s, d, pool, '发票费用重分类', '5001 生产成本', '6602 管理费用');
  } else if (c === 'WIP') {
    const parameters = wipParameters(d);
    ensure(d.costReview, '该计算单批准时未携带试算结果，请取消后新建计算单送审，或在成本台账试算、复核后确认');
    ensure(
      JSON.stringify(parameters) === JSON.stringify(d.costReview.parameters),
      '在制数量或完工程度已偏离送审试算版本，请恢复送审参数，或取消本计算单后新建计算单送审'
    );
    const run = trialCost(s, d, parameters);
    ensure(
      run.id === d.costReview.run && run.review?.fingerprint === run.fingerprint,
      '成本投入或费用在复核后已变化，请在成本台账重新试算并复核后确认，或取消本计算单后新建计算单送审'
    );
    confirmCost(s, d, run.id);
  } else if (c === 'JOINT') {
    confirmJoint(s, d);
    publish(s, d);
  } else if (c === 'LOSS') {
    confirmLoss(s, d);
    publish(s, d);
  } else if (c === 'VAR') {
    // F-VAR-N06: publish the frozen result (rechecked) once every significant line has a registered reason; no stock,
    // payable or voucher is touched.
    d.calculation = publishVariance(s, d);
    d.financial = '差异分析已确认；有来源的价值调整另行办理';
    publish(s, d);
  } else if (c === 'VOUCH') {
    ensure(!s.periods[x['期间']]?.closed, '期间已经关闭');
    ensure(!s.vouchers.some(v => v.source === d.id), '该凭证已记账');
    requireVoucherAuxiliary(s, d);
    validateAccountLines(s, lines, d.date, d.org);
    // WP-FIX CST-07 (§12.4 已生成、已审核、已记账不合并): executing a manual voucher document generates the voucher; it is then
    // reviewed and posted in the voucher workbench like every other voucher.
    s.vouchers.push({
      id: d.id,
      source: d.id,
      org: d.org,
      period: x['期间'],
      type: '手工凭证',
      amount: money(sum(lines, 'debit')),
      status: '待审核',
      maker: d.maker,
      date: d.date,
      auxiliaryContractVersion: 1,
      auxiliarySnapshot: clone(d.auxiliarySnapshot),
      lines: clone(lines)
    });
    d.financial = '已生成凭证，待审核记账';
  } else if (c === 'CLOSE') {
    ensure(!user.warehouses?.length, '月结需要完整组织账簿权限');
    requireCloseCostVersions(s, d); // F-CLOSE-N07: cost versions frozen at submission
    const blockers = closingChecks(s, {period: x['期间'], org: d.org}).filter(r => !r.ok);
    ensure(!blockers.length, blockers.map(r => r.name + '：' + r.detail).join('；'));
    (s.periods[x['期间']] ||= {}).closed = true;
    d.financial = '已结账';
  } else if (c === 'RET') {
    const received = receiveSalesReturn(s, d);
    for (const row of received) derived(s, modules, d, 'QC', {'批次': row.batch, '检验类型': '退货'});
  } else if (c === 'PKG') {
    issuePackages(s, d, user); // F-PKG-N04: confirm the approved issue; returns and deposit settlement follow on the document panel
  } else if (c === '3PL') {
    executeExternalReceipt(s, d, user); // F-3PL-N05: outside stock changes by the reviewed receipt; reconciliation follows (N06)
  } else if (c === 'HAZ') {
    ensure(Number(x['拟入数量']) <= Number(x['库容上限']), '受控库区库容不足');
    ensure(
      lines.every(l => l.pass),
      '受控入库检查未通过'
    );
    publish(s, d);
  } else if (c === 'ENV') {
    ensure(
      lines.every(l => Number(l.qty) === Number(l.actual)),
      '环保交接数量不符'
    );
    ensure(x['转运证据'], '请填写转运凭证');
    // F-ENV-N07: disposal fees are period expense owed to the receiving party, never capitalised as material.
    const fee = money(x['处理费用']);
    transferResidues(s, d); // F-ENV-N05: the handover reduces each registration's open balance
    if (fee) {
      ensure(String(x['接收方'] || '').trim(), '请填写接收方');
      s.payables.push({
        id: 'AP-ENV-' + d.id,
        source: d.id,
        supplier: x['接收方'],
        amount: fee,
        open: fee,
        org: d.org,
        date: d.date,
        type: '环保处理',
        ...(partnerReferenceSnapshot(d) || {})
      });
      addVoucher(s, d, fee, '环保处理费用', '6602 管理费用', '220202 应付货款');
    }
    d.environmentExecution = {by: user.id, on: s.accessDate || d.date, payable: fee ? 'AP-ENV-' + d.id : '', fee};
    d.environmentReceipt = {
      total: q(lines.reduce((total, line) => total + Number(line.actual ?? line.qty ?? 0), 0)),
      received: 0,
      remaining: q(lines.reduce((total, line) => total + Number(line.actual ?? line.qty ?? 0), 0)),
      unit: 'kg',
      status: '待回执',
      receipts: []
    };
    publish(s, d);
  } else if (c === 'SEED') {
    // F-SEED-N05/N06: deduct each tube once, create stage batches with their genealogy and one stage inspection each.
    executeSeedUse(s, d, {
      addBatch,
      deriveInspection: (stageBatch, standard) =>
        derived(
          s,
          modules,
          d,
          'QC',
          {
            '批次': stageBatch.id,
            '检验类型': '菌种阶段',
            ...(standard ? {'标准版本': standard.content.standard, '方法版本': standard.content.methodVersion} : {})
          },
          standard
            ? standard.content.tests.map((test, index) => ({...test, id: 'L' + (index + 1), result: null}))
            : undefined
        )
    });
    publish(s, d);
  } else if (c === 'SAMPLE') {
    ensure(Number(x['留样数量']) > 0, '留样数量须大于零');
    registerRetainedSample(s, d); // F-SAMPLE-N02: the registration opens the retained-sample ledger
    publish(s, d);
  } else if (c === 'FA') {
    registerAssets(s, d);
    publish(s, d);
  } else if (c === 'MIG') {
    const job = (s.importJobs || []).find(
      j => j.id === d.importJob && j.legacyDocument === d.id && j.status === '已导入'
    );
    ensure(job, '请从“期初导入与对账”建立来源作业，完成文件明细校验、独立对账和审核后执行导入');
    d.execution = '已导入';
    publish(s, d);
  } else if (c === 'AUTH') {
    ensure(
      lines.every(l => users.some(u => u.name === l.user) && users.some(u => u.role === l.role)),
      '用户或角色不存在'
    );
    ensure(
      lines.every(l => !(l.role === '系统管理员' && l.operation.includes('付款'))),
      '管理员不能自授付款权'
    );
    publish(s, d);
  } else if (c === 'MD') {
    ensure(user.id !== d.maker, '物料发布须由非起草人办理');
    validateMasterIdentity(s, d);
    ensure(Number(x['换算系数']) > 0, '换算系数须大于零');
    ensure(
      String(x['监管类别'] || '').trim() && String(x['监管分类依据'] || '').trim(),
      '物料监管分类须填写类别及依据'
    );
    validDate(x['监管生效日期']);
    ensure(x['监管生效日期'] <= d.date, '监管分类生效日期不能晚于物料版本业务日期');
    validateMaterialHazard(d); // F-HAZ-N01
    publish(s, d);
  } else if (c === 'SUP' || c === 'BP' || c === 'CUS') {
    if (c === 'BP' || c === 'SUP') validateMasterIdentity(s, d);
    if (c === 'CUS') {
      ensure(Number(x['信用额度']) >= 0, '信用额度不能为负');
      recordCreditLimit(s, d, money(x['信用额度'])); // WP-FIX SAL-06: per legal entity and partner
    }
    ensure(String(x['证照有效期'] || x['有效期']) >= d.date, '资质已过期');
    if (c === 'SUP') {
      ensure(
        String(x['样品报告'] || '').trim() && String(x['评价依据'] || '').trim(),
        '供应商准入须留存样品报告和评价依据'
      );
      ensure(
        lines.length > 0 &&
          lines.every(
            line =>
              String(line.name || '').trim() &&
              String(line.number || '').trim() &&
              String(line.valid || '') >= d.date &&
              String(line.scope || '').trim()
          ),
        '供应商准入须逐项记录证照编号、有效期和适用物料'
      );
    }
    publish(s, d);
  } else if (c === 'CMP') {
    ensure(
      lines.filter(l => l.stage !== '购后').every(l => l.pass),
      '合规检查尚有未通过项'
    ); // F-CMP-N03: post-purchase filings are tasks (F-CMP-N06), not gates
    publish(s, d);
  } else if (c === 'EXPORT') {
    ensure(
      lines.every(l => l.received),
      '出口单证未收齐'
    );
    confirmExportDelivery(s, d, user); // F-EXPORT-N05: customs release and bills of lading recorded first
    publish(s, d);
  } else if (c === 'RD') {
    const transfer = startResearchTransfer(s, d);
    d.transfer = transfer.id;
    publish(s, d);
  } else if (c === 'REC') {
    requireRecipeCountersign(d); // F-REC-N05: quality approval and production countersign on the same version
    const transfer = validateRecipeTransfer(s, d);
    ensure(!transfer.recipePublished || transfer.recipePublished === d.id, '该技术转移已有其他生效配方');
    publish(s, d);
    transfer.recipePublished = d.id;
    transfer.recipeHistory ||= [];
    transfer.recipeHistory.push({action: '配方已发布', recipe: d.id, version: d.fields['配方版本']});
    startRecipeImpact(s, d, user); // F-REC-N07: plans and released work orders still on another recipe, one by one
  } else if (c === 'WARN') {
    enableWarningRule(s, d, user, {asOf: values.asOf || s.accessDate || d.date}); // F-WARN-N05: the version takes effect and its first scan creates tasks
    publish(s, d);
  } else if (c === 'CO') {
    throw Error('旧成本对象单据不再执行；成本政策在基础配置发布，成本对象及归集任务在成本核算工作台办理');
  } else if (['RM', 'PRC', 'SRC', 'WARN', 'EVENT'].includes(c)) {
    // F-PRC-N06: dated price version closing the previous one; F-RM-N06: published vessels become bookable equipment.
    if (c === 'RM') {
      ensure(d.resourceContractVersion !== 1 || d.maker !== user.id, '资源发布须由非起草人办理');
      requireResourceCalibrationReview(s, d);
    }
    if (c === 'PRC') publishPriceVersion(s, d, [s.accessDate, d.date].filter(Boolean).sort().at(-1), publish);
    else publish(s, d);
    if (c === 'RM') registerPublishedResource(s, d, s.published.at(-1));
  } else throw Error('该模块尚无可执行处理');
  // F-BP-N04 / F-PRC-N04 / F-SUP-N04: the published version keeps its independent review beside the commercial content.
  if (d.masterReview && s.published.at(-1)?.source === d.id) s.published.at(-1).review = clone(d.masterReview);
  // F-TANK-N06 / F-3PL-N06: tank transfers wait for the independent metering review, outside receipts for reconciliation.
  d.status =
    c === 'EQ'
      ? '待质量复核'
      : c === 'TANK'
        ? '待计量复核'
        : c === '3PL'
          ? '待三方对账'
          : awaitingUnloadPermit
            ? '待卸货许可'
            : awaitingIssueReceipt
              ? '待领料签收'
              : awaitingDispositionClose
                ? '待关闭复核'
                : awaitingShipmentGate
                  ? '待门岗复核'
                  : awaitingOutsideReturn
                    ? '委外在外'
                    : '已完成';
  d.execution =
    c === 'EQ'
      ? '待质量复核'
      : c === 'TANK'
        ? '两端移动已记录，待计量复核'
        : c === '3PL'
          ? '在外库存已确认，待三方对账'
          : awaitingUnloadPermit
            ? '检验结果待许可复核'
            : awaitingIssueReceipt
              ? '已发料待签收'
              : awaitingDispositionClose
                ? '处置已执行待质量关闭'
                : awaitingShipmentGate
                  ? '已出库待门岗复核'
                  : awaitingOutsideReturn
                    ? '部分收回，余料在外待收回'
                    : '已执行';
  return (
    {
      TANK: '两端实际移动已记录，待独立计量复核',
      '3PL': '在外库存变化已确认，待三方对账',
      QC: '检验报告已生成',
      TRACE: '相关批次已冻结，召回任务已创建',
      VOUCH: '凭证已记账',
      RD: '技术转移评审已建立，待质量、生产和财务确认',
      EQ: '清洗实际已记录，待独立质量复核',
      SHIP: '库存与发出成本已记录，待独立门岗复核后交客户签收'
    }[c] || '业务处理已完成'
  );
}
function publish(s, d) {
  if (d.code === 'BP') publishPartnerIdentity(s, d);
  s.published.push({
    ...compliancePublishedFields(s, d),
    ...partnerReferenceSnapshot(d),
    source: d.id,
    code: d.code,
    org: d.org,
    ...(d.code === 'REC' && d.routeSnapshot ? {routeSnapshot: clone(d.routeSnapshot)} : {}),
    fields: clone(d.fields),
    lines: clone(d.lines),
    version: d.version,
    status: '有效',
    ...(d.code === 'BP' && d.partnerTradeScope ? {partnerTradeScope: clone(d.partnerTradeScope)} : {}),
    ...(d.code === 'MD'
      ? {
          materialIdentity: d.materialIdentity || d.id,
          materialVersion: d.materialVersion || 1,
          materialCode: d.materialCode || '',
          codingSnapshot: clone(d.codingSnapshot),
          classSnapshot: clone(d.classSnapshot),
          provenance: d.masterContractVersion === 1 ? '受控物料版本' : '历史编号与依据待核对'
        }
      : {})
  });
}

// Approved payment and cost-pool amounts are the authorised scope; execution may
// record bank results but must not widen or replace the approved amount.
// Only values the flow fixes at its approval node: F-PAY-N04, F-ALLOC-N04, F-WIP-N04, F-LOSS-N03/N04 (net adjustment),
// F-OUT-N02/N04 (fee agreement and loss allowance), F-RECOV-N02/N04 (submitted mass and mass fraction, ratio permission), F-VAR-N02/N04 (analysis data
// version) and F-STK-N02/N04 (hold scope). The CASH clearing amount has no approval node (its flow F-CASH describes
// bank reconciliation, P-FIN-08), prepayment allocation happens at F-CREDIT-N05 after approval, and disposal fees
// come from the receipt (F-ENV-N06/N07, P-XD-03); these stay execution entries.

approvedAmountFields.PKG = ['押金金额', '计租依据', '退还方式', '押金到账流水']; // F-PKG-N04: deposit and rent basis are confirmed with the approval and stay locked

// F-PAY-N04「限定账户」/ N05「再次查账户」: the payment names the supplier's current verified account version;
// if the partner's account is re-published after approval the payment is returned for a new approval.
// A blank version at submission captures the current one into the approval snapshot; a payment approved
// before this rule with a blank version keeps its approval (legacy data) and is not re-checked.
// Only the supplier-role record counts (F-BP-N01): a customer record of the same company has its own account.

function validatePaymentAccount(s, d, capture = false) {
  const current = currentAccountVersion(s, d.org, d.fields['供应商'], d.partnerId);
  // WP-FIX PUR-09: a payment document needs a verified account version of the supplier (no version, no payment).
  ensure(
    current,
    `供应商 ${d.fields['供应商'] || ''} 没有已核验的收款账户版本（客商档案供应商角色的账户版本），不能付款`
  );
  if (!String(d.fields['账户版本'] || '').trim()) {
    if (capture) d.fields['账户版本'] = current;
    return;
  }
  ensure(
    String(d.fields['账户版本'] || '').trim() === current,
    `收款账户版本须为客商档案当前核验版本 ${current}；账户变更后须按新账户重新送审`
  );
}
// F-PAY-N01: a contract prepayment needs no invoice but only occupies its source's unpaid amount: the
// source amount less what is already invoiced against it (paid through payables) and less prepayments
// still open or in flight for it.

// F-PAY-N01 / P-FIN-01: a prepayment names an approved purchase contract or order of the same supplier and stays within
// its unpaid amount (source − invoiced − prepayments in flight or not yet cleared), whether it comes from a payment
// document or straight from the funds workbench.

function validatePrepaymentSource(s, d) {
  const {source, invoiced, prepaid, unpaid} = prepaymentRoom(s, {
    source: d.fields['来源单'],
    supplier: d.fields['供应商'],
    org: d.org,
    exclude: d.id,
    partnerId: d.partnerId
  });
  ensure(
    money(d.fields['申请金额']) <= unpaid,
    `合同预付超过来源未付余额：来源 ${(amount(source) / 100).toFixed(2)}，已开票 ${(invoiced / 100).toFixed(2)}，在途及未核销预付 ${(prepaid / 100).toFixed(2)}`
  );
}
function orderSnapshotMatches(d) {
  const equal = (a, b) => {
    if (a === b) return true;
    if (!a || !b || typeof a !== 'object' || typeof b !== 'object' || Array.isArray(a) !== Array.isArray(b))
      return false;
    const keys = Object.keys(a).sort(),
      other = Object.keys(b).sort();
    return keys.length === other.length && keys.every((key, i) => key === other[i] && equal(a[key], b[key]));
  };
  const snapshot = d?.snapshot;
  if (!snapshot?.fields || !Array.isArray(snapshot.lines) || snapshot.lines.length !== d.lines.length) return false;
  if (!Object.entries(snapshot.fields).every(([key, value]) => equal(d.fields[key], value))) return false;
  const current = new Map(d.lines.map(line => [line.id, line]));
  return snapshot.lines.every(line => {
    const candidate = current.get(line.id);
    return candidate && Object.entries(line).every(([key, value]) => equal(candidate[key], value));
  });
}
function command(state, modules, id, type, user, values = {}, expectedVersion) {
  user = effectiveUser(state, user);
  const s = clone(state),
    d = s.docs[id],
    m = modules.find(m2 => m2.code === d?.code);
  const stockBefore = stockSnapshot(s),
    valueStart = s.valueEvents.length;
  const hazardMoveStart = s.moves.length; // F-HAZ-N05
  const context = {
    state,
    modules,
    id,
    type,
    user,
    values,
    expectedVersion,
    s,
    d,
    m,
    stockBefore,
    valueStart,
    hazardMoveStart
  };
  const services = commandServices();
  const early = preflightCommand(context, services);
  if (early !== undefined) return early;
  user = context.user;
  const replay = dispatchCommandAction(context, services);
  if (replay !== undefined) return replay;

  if (['execute', 'cancel'].includes(type) && ['PR', 'PO', 'RCV', 'SRC'].includes(d.code))
    refreshPurchaseSource(s, d.code === 'SRC' ? s.docs[d.source] : d);
  reconcilePurchaseBudget(s, d.code === 'SRC' ? s.docs[d.source] : d, user); // WP-FIX PUR-01/PUR-03/PUR-04: budget follows the purchase chain
  requireInboundChecks(s, d, s.moves.slice(hazardMoveStart)); // F-HAZ-N05: governed locations need the keeper's passing check
  d.version++;
  recordStockChanges(s, stockBefore, {source: d.id, period: d.fields['期间'] || periodOf(d.date), org: d.org});
  for (const event of [
    ...(s.stockValueChanges || []).slice(stockBefore.eventCount),
    ...s.valueEvents.slice(valueStart)
  ])
    requireAccess(s, user, 'execute', event, d.code);
  if (type !== 'exception') clearOperationFailure(d);
  log(
    s,
    d,
    user,
    {
      reviewPartnerQualification: '经营与运输资格审查',
      reviewPriceQuality: '质量指标确认',
      reviewSupplierSample: '样品与试验确认',
      reviewCalibration: '检定及标定版本复核',
      reviewSourcing: '技术适配复核',
      submitWeighing: '提交称量复核',
      reviewWeighing: '独立确认称量',
      rejectWeighing: '退回称量记录',
      submitShipmentWeighing: '提交装车计量复核',
      reviewShipmentWeighing: '独立确认装车计量',
      rejectShipmentWeighing: '退回装车计量记录',
      reviewShipmentGate: '门岗复核放行',
      returnShipmentGate: '门岗拒绝并转待卸回',
      confirmShipmentUnloadReturn: '确认原批次卸回',
      submitProcess: '提交过程记录确认',
      reviewProcess: '确认过程记录与转序',
      rejectProcess: '退回过程记录',
      confirmIssueReceipt: '确认领料签收',
      closeDisposition: '独立复核并关闭质量处置',
      reviewTank: '计量复核',
      reconcileExternal: '三方对账',
      requestInspectionPlan: '提交取样方案',
      confirmInspectionPlan: '独立确认取样方案',
      rejectInspectionPlan: '退回取样方案',
      reopenInspectionPlan: '重开取样方案',
      handoffInspectionSample: '登记样品交出',
      receiveInspectionSample: '登记样品接收',
      issueCoa: '签发受控 COA',
      receiveCoa: '销售接收 COA',
      receiveMaterialImpact: '接收物料新版影响',
      refreshMaterialImpact: '刷新物料新版影响',
      receiveSupplierRenewal: '接收供应商续证任务',
      calculateMRP: '需求测算',
      purchaseMRP: '生成缺料申请',
      requestMrpException: '申请缺料例外',
      approveMrpException: '审批缺料例外',
      requestMrpSubstitution: '申请替代料版本',
      approveMrpSubstitution: '审批替代料版本',
      depreciate: '计提折旧',
      submit: '提交审核',
      approve: '批准',
      reject: '驳回',
      execute: m.action,
      sendPO: '模拟发送采购订单',
      confirmPO: '登记供方确认',
      verifyEquipment: '质量复核放行设备',
      returnEquipment: '退回清洗记录',
      permitUnload: '签发卸货许可',
      rejectUnload: '卸货前拒收',
      cancel: '取消',
      acceptPreparation: '车间接收执行准备任务',
      returnPreparation: '车间退回计划',
      exception: '登记异常',
      recover: '恢复',
      prepareClose: '生成损益结转凭证',
      cutoff: '数量截止',
      uncondition: '转为应收',
      recoverRecall: '召回追回',
      closeRecall: '召回结案',
      approveRecallScope: '批准召回范围',
      rejectRecallScope: '驳回召回范围',
      notifyRecallCustomer: '登记客户通知',
      registerRecallReceipt: '登记客户回执',
      reviewRecallValue: '确认召回价值交接',
      reviseSettlement: '修订采购结算（先冲后替）',
      receiveOutsourcing: '登记委外余料收回'
    }[type],
    values.reason || d.result || d.status
  );
  s.revision++;
  invariants(s);
  return s;
}
function voucherAction(state, ids, type, user, reason = '') {
  user = effectiveUser(state, user);
  const s = clone(state);
  ensure(ids.length, '请选择凭证');
  ensure(user.role === (type === 'approve' ? '审核员' : '记账员'), '当前用户无凭证处理权限');
  for (const id of ids) {
    const v = s.vouchers.find(v2 => v2.id === id);
    ensure(v, '凭证不存在');
    user = requireAccess(s, user, type === 'approve' ? 'approve' : 'post', v, 'VOUCH');
    if (['sign', 'archive', 'void', 'reissue'].includes(type)) {
      ensure(reason.trim(), '请填写凭证办理依据');
      ensure(!s.periods[v.period]?.closed || type === 'archive', '凭证期间已关闭');
      if (type === 'sign') {
        ensure(
          ['待审核', '已审核'].includes(v.status) && v.lines.some(l => String(l.account).startsWith('1002')),
          '仅未记账的资金凭证适用签字'
        );
        ensure(v.maker !== user.id, '制单与资金签字须分离');
        ensure(!v.signedBy, '该凭证已经签字');
        v.signedBy = user.id;
        v.signedAt = new Date().toISOString();
        v.signReason = reason;
      }
      if (type === 'archive') {
        ensure(v.status === '已记账' && !v.archive, '仅未归档的已记账凭证可整理');
        v.archive = {
          number: v.period + '/' + v.id,
          lines: clone(v.lines),
          source: v.source,
          user: user.id,
          reason,
          time: new Date().toISOString()
        };
      }
      if (type === 'void') {
        ensure(['待审核', '已审核'].includes(v.status), '已记账凭证须作关联冲销');
        v.status = '已作废';
        v.voidReason = reason;
        v.voidBy = user.id;
      }
      if (type === 'reissue') {
        ensure(v.status === '已作废' && !v.reissuedAs, '仅撤销且未重新生成的凭证可办理');
        const n = clone(v);
        n.id = v.id + '-R' + (s.vouchers.length + 1);
        n.status = '待审核';
        n.reissuedFrom = v.id;
        n.maker = user.id;
        delete n.voidReason;
        delete n.voidBy;
        delete n.signedBy;
        delete n.signedAt;
        delete n.archive;
        captureVoucherAuxiliary(s, n, {refresh: true});
        v.reissuedAs = n.id;
        s.vouchers.push(n);
      }
      log(
        s,
        s.docs[v.source],
        user,
        {sign: '资金凭证签字', archive: '整理归档凭证', void: '撤销未记账凭证', reissue: '重新生成凭证'}[type],
        id + ' ' + reason
      );
      continue;
    }
    ensure(['approve', 'post'].includes(type), '不支持的凭证操作');
    if (type === 'post' && v.signatureRequired) ensure(v.signedBy, '该凭证规则要求资金签字后记账');
    if (type === 'approve') ensure(v.maker !== user.id, '凭证制单与审核必须分离');
    ensure(v.status === (type === 'approve' ? '待审核' : '已审核'), '选中凭证状态不满足操作要求');
    ensure(money(sum(v.lines, 'debit')) === money(sum(v.lines, 'credit')), '凭证借贷不平');
    ensure(!s.periods[v.period]?.closed, '凭证期间已关闭');
    requireVoucherAuxiliary(s, v);
    validateAccountLines(s, v.lines, v.date || v.period + '-01', v.org);
    v.status = type === 'approve' ? '已审核' : '已记账';
    log(s, s.docs[v.source], user, type === 'approve' ? '审核凭证' : '凭证记账', id + ' ' + reason);
  }
  s.revision++;
  return s;
}
function batchAction(state, modules, ids, type, user, {vouchers = false} = {}) {
  let s = clone(state);
  const results = [];
  for (const id of [...new Set(ids)]) {
    try {
      s = vouchers ? voucherAction(s, [id], type, user) : command(s, modules, id, type, user);
      results.push({
        id,
        result: '成功',
        detail: vouchers
          ? type === 'approve'
            ? '凭证已审核'
            : '凭证已记账'
          : s.docs[id]?.status === '待审核'
            ? '本级已批准，待下一审批人'
            : '单据已批准'
      });
    } catch (e) {
      results.push({id, result: '失败', detail: e.message});
      log(s, null, user, '批量动作失败', id + '：' + e.message);
      s.revision++;
    }
  }
  return {s, results};
}
// F-AUTH-N06 到期失效: an AUTH delegation applies only inside its 代理起止 window. An empty window or
// 长期有效 stays open-ended (P-XD-05); an unreadable window never grants anything.

// Equipment preconditions of executing a production plan, shared by the command and the page's disabled reason.
function planEquipmentBlock(s, d) {
  const x = d.fields,
    route = routeForPlan(d);
  if (!route?.needsEquipment) return null;
  const e = s.equipment.find(e => e.id === x['设备']);
  if (!e) return '设备不存在';
  if (!e.clean) return '设备尚未清洗放行';
  if (d.cleaningContractVersion === 1) {
    try {
      requireCleaningReleaseForPlan(s, d, e);
    } catch (error) {
      return error.message;
    }
  }
  const resourceBlock =
    d.resourceReferenceContractVersion === 1
      ? (() => {
          try {
            requireDocumentResourceReferences(s, d, {executing: true});
            return '';
          } catch (error) {
            return error.message;
          }
        })()
      : equipmentResourceBlock(s, e, {org: d.org, date: d.date, executionDate: s.accessDate});
  if (resourceBlock) return resourceBlock; // F-RM-N06: only published, active resources are booked
  if (
    (e.lastClean || e.useRevision) &&
    !(
      e.lastClean?.useRevision === (e.useRevision || 0) &&
      e.lastClean.actualEnd <= x['开始时间'] &&
      e.lastClean.reviewedAt <= x['开始时间']
    )
  )
    return '设备清洗与质量放行须在本计划开始前完成';
  // F-PLAN-N06: superseded reservations no longer block. WP-FIX QA-07 (§5 PL-03, §14.4 U33): an opening reservation imported by
  // the go-live migration (status 期初预约) occupies its equipment window like any booked one.
  if (
    s.reservations.some(
      r =>
        ['已预约', '期初预约'].includes(r.status || '已预约') &&
        r.equipment === e.id &&
        r.start < x['结束时间'] &&
        r.end > x['开始时间']
    )
  )
    return '设备预约时间冲突';
  return null;
}
export {
  createSeedRequestFromPlan,
  planEquipmentBlock,
  batchAction,
  KEY,
  amount,
  baseQty,
  command,
  cancellable,
  create,
  createMaterialReturnDisposition,
  createRecipeFromTransfer,
  createEquipmentPreparationFromPlan,
  date,
  editable,
  effectiveUser,
  executionKeys,
  fieldPrecision,
  foreignAmount,
  headers,
  invariants,
  lineDefaults,
  numericField,
  options,
  org,
  pickOptions,
  rate,
  recordError,
  requiredHeaderField,
  remaining,
  save,
  schema,
  createInitialState,
  createInitialState as seed,
  defaultShipmentBatch,
  sum,
  trace,
  users,
  validate,
  voucherAction,
  approvedAmountFields
};

function commandServices() {
  return {
    addBatch,
    addVoucher,
    allocationSource,
    amount,
    approvedAmountFields,
    baseQty,
    batch,
    cancellable,
    checkClosePeriod,
    clone,
    cutoffPermission,
    derived,
    editable,
    effectiveUser,
    ensure,
    ensureNotApprover,
    execute,
    headers,
    isPrepayment,
    issueReceiptBasis,
    log,
    makeDoc,
    money,
    move,
    orderSnapshotMatches,
    publish,
    q,
    refreshPurchaseSource,
    releaseCancelledSources,
    remaining,
    replaceQualityTask,
    requireApprovedAmounts,
    requireProcessReview,
    requireProductionApprovalSnapshot,
    requireSettlementSnapshot,
    requireWeighingReview,
    returnCountTarget,
    users,
    validate,
    validateAuthorization,
    validateFinishSourceAllocations,
    validateInspectionSequence,
    validatePaymentAccount,
    validatePrepaymentSource,
    validateProcessEntry,
    validatePurchaseLocations,
    validatePurchaseRequestBalance,
    validateShipmentWeighing,
    validateStockControlRequest,
    validateWeighbridgeTicket,
    validateWeighingEntry,
    wipParameters
  };
}

export {prepaymentRoom, derived, refreshPurchaseSource, refreshOrderGuarantee};
