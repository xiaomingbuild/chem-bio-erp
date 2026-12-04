import {handleSubmit, handleApprove, handleExecute} from './lifecycle.mjs';
import {handlePermitUnload, handleReviewSourcing, handleSendPO} from './purchasing.mjs';
import {
  handleReviewCalibration,
  handleReviewPartnerQualification,
  handleCloseDisposition,
  handleVerifyEquipment
} from './quality.mjs';
import {
  handleSubmitWeighing,
  handleReviewWeighing,
  handleSubmitShipmentWeighing,
  handleReviewShipmentWeighing,
  handleSubmitProcess,
  handleReviewProcess,
  handleReviewShipmentGate,
  handleConfirmShipmentUnloadReturn,
  handleConfirmIssueReceipt,
  handleReviewTank,
  handleReconcileExternal,
  handleCalculateMRP,
  handlePurchaseMRP,
  handleRequestMrpException,
  handleApproveMrpException,
  handleRequestMrpSubstitution,
  handleApproveMrpSubstitution,
  handleAcceptPreparation
} from './production.mjs';
import {handleBankQuery, handleDepreciate, handlePrepareClose, handleCutoff, handleUncondition} from './finance.mjs';
import {
  handleDeactivate,
  handleCancel,
  handleException,
  handleRecover,
  handleRecoverRecall,
  handleCloseRecall,
  handleApproveRecallScope
} from './control.mjs';
import {handleQualityChainCommand} from '../domain/quality-chain.mjs';
import {handleReceiveMaterialImpact, handleRefreshMaterialImpact} from './material-impact.mjs';
import {handleReceiveSupplierRenewal} from './supplier-renewal.mjs';
import {handleReviseSettlement} from './settlement.mjs';
import {handleReceiveOutsourcing} from './outsourcing.mjs';
export const commandHandlers = Object.freeze({
  submit: handleSubmit,
  approve: handleApprove,
  reject: handleApprove,
  permitUnload: handlePermitUnload,
  rejectUnload: handlePermitUnload,
  reviewSourcing: handleReviewSourcing,
  reviewCalibration: handleReviewCalibration,
  reviewPartnerQualification: handleReviewPartnerQualification,
  reviewPriceQuality: handleReviewPartnerQualification,
  reviewSupplierSample: handleReviewPartnerQualification,
  sendPO: handleSendPO,
  confirmPO: handleSendPO,
  submitWeighing: handleSubmitWeighing,
  reviewWeighing: handleReviewWeighing,
  rejectWeighing: handleReviewWeighing,
  submitShipmentWeighing: handleSubmitShipmentWeighing,
  reviewShipmentWeighing: handleReviewShipmentWeighing,
  rejectShipmentWeighing: handleReviewShipmentWeighing,
  submitProcess: handleSubmitProcess,
  reviewProcess: handleReviewProcess,
  reviewProcessDeviation: handleReviewProcess,
  rejectProcess: handleReviewProcess,
  reviewShipmentGate: handleReviewShipmentGate,
  returnShipmentGate: handleReviewShipmentGate,
  confirmShipmentUnloadReturn: handleConfirmShipmentUnloadReturn,
  confirmIssueReceipt: handleConfirmIssueReceipt,
  closeDisposition: handleCloseDisposition,
  reviewTank: handleReviewTank,
  reconcileExternal: handleReconcileExternal,
  execute: handleExecute,
  verifyEquipment: handleVerifyEquipment,
  returnEquipment: handleVerifyEquipment,
  bankQuery: handleBankQuery,
  calculateMRP: handleCalculateMRP,
  purchaseMRP: handlePurchaseMRP,
  requestMrpException: handleRequestMrpException,
  approveMrpException: handleApproveMrpException,
  requestMrpSubstitution: handleRequestMrpSubstitution,
  approveMrpSubstitution: handleApproveMrpSubstitution,
  depreciate: handleDepreciate,
  deactivate: handleDeactivate,
  cancel: handleCancel,
  exception: handleException,
  recover: handleRecover,
  prepareClose: handlePrepareClose,
  cutoff: handleCutoff,
  uncondition: handleUncondition,
  acceptPreparation: handleAcceptPreparation,
  returnPreparation: handleAcceptPreparation,
  recoverRecall: handleRecoverRecall,
  closeRecall: handleCloseRecall,
  approveRecallScope: handleApproveRecallScope,
  rejectRecallScope: handleApproveRecallScope,
  notifyRecallCustomer: handleApproveRecallScope,
  registerRecallReceipt: handleApproveRecallScope,
  reviewRecallValue: handleApproveRecallScope,
  requestInspectionPlan: handleQualityChainCommand,
  confirmInspectionPlan: handleQualityChainCommand,
  rejectInspectionPlan: handleQualityChainCommand,
  reopenInspectionPlan: handleQualityChainCommand,
  handoffInspectionSample: handleQualityChainCommand,
  receiveInspectionSample: handleQualityChainCommand,
  issueCoa: handleQualityChainCommand,
  receiveCoa: handleQualityChainCommand,
  receiveMaterialImpact: handleReceiveMaterialImpact,
  refreshMaterialImpact: handleRefreshMaterialImpact,
  receiveSupplierRenewal: handleReceiveSupplierRenewal,
  reviseSettlement: handleReviseSettlement, // WP-FIX PUR-13 (U32): reverse first, then replace
  receiveOutsourcing: handleReceiveOutsourcing // WP-FIX PUR-14 (U26): return of material still outside
});
export const earlyCommandActions = Object.freeze([
  'buildVarianceScope',
  'markVarianceLines',
  'registerVarianceImprovement',
  'reassignVarianceImprovement'
]);
export function dispatchCommandAction(context, services) {
  if (!Object.hasOwn(commandHandlers, context.type)) throw Error('不支持该操作');
  return commandHandlers[context.type](context, services);
}
