import {validDate} from '../domain/core.mjs';
// Sole declarations for the existing top-level state keys. Domain records keep their existing model.
// WP-FIX STATE-07: version 3 declares documentContractRegistry; saves of versions 1 and 2 are migrated as legacy.
export const STATE_REGISTRY_VERSION = 3;
export const stateRegistry = Object.freeze({
  schema: {
    'type': 'number',
    'requiredLegacy': true,
    'seedPresent': true,
    'defaultKind': 'number',
    'activationPrefixes': []
  },
  revision: {
    'type': 'number',
    'requiredLegacy': true,
    'seedPresent': true,
    'defaultKind': 'number',
    'activationPrefixes': []
  },
  docs: {
    'type': 'object',
    'requiredLegacy': true,
    'seedPresent': true,
    'defaultKind': 'object',
    'activationPrefixes': []
  },
  events: {
    'type': 'array',
    'requiredLegacy': true,
    'seedPresent': true,
    'defaultKind': 'array',
    'activationPrefixes': []
  },
  batches: {
    'type': 'array',
    'requiredLegacy': true,
    'seedPresent': true,
    'defaultKind': 'array',
    'activationPrefixes': []
  },
  moves: {
    'type': 'array',
    'requiredLegacy': true,
    'seedPresent': true,
    'defaultKind': 'array',
    'activationPrefixes': []
  },
  estimates: {
    'type': 'array',
    'requiredLegacy': true,
    'seedPresent': true,
    'defaultKind': 'array',
    'activationPrefixes': []
  },
  payables: {
    'type': 'array',
    'requiredLegacy': true,
    'seedPresent': true,
    'defaultKind': 'array',
    'activationPrefixes': []
  },
  receivables: {
    'type': 'array',
    'requiredLegacy': true,
    'seedPresent': true,
    'defaultKind': 'array',
    'activationPrefixes': []
  },
  funds: {
    'type': 'array',
    'requiredLegacy': true,
    'seedPresent': true,
    'defaultKind': 'array',
    'activationPrefixes': []
  },
  allocations: {
    'type': 'array',
    'requiredLegacy': true,
    'seedPresent': true,
    'defaultKind': 'array',
    'activationPrefixes': []
  },
  vouchers: {
    'type': 'array',
    'requiredLegacy': true,
    'seedPresent': true,
    'defaultKind': 'array',
    'activationPrefixes': []
  },
  reservations: {
    'type': 'array',
    'requiredLegacy': true,
    'seedPresent': true,
    'defaultKind': 'array',
    'activationPrefixes': []
  },
  genealogy: {
    'type': 'array',
    'requiredLegacy': true,
    'seedPresent': true,
    'defaultKind': 'array',
    'activationPrefixes': []
  },
  creditLimits: {
    'type': 'object',
    'requiredLegacy': true,
    'seedPresent': true,
    'defaultKind': 'object',
    'activationPrefixes': []
  },
  creditLimitsByPartner: {
    'type': 'object',
    'requiredLegacy': false,
    'seedPresent': false,
    'defaultKind': 'object',
    'activationPrefixes': []
  },
  partners: {
    'type': 'array',
    'requiredLegacy': false,
    'seedPresent': false,
    'defaultKind': 'array',
    'activationPrefixes': ['PARTNER']
  },
  partnerRoles: {
    'type': 'array',
    'requiredLegacy': false,
    'seedPresent': false,
    'defaultKind': 'array',
    'activationPrefixes': []
  },
  partnerMigrationIssues: {
    'type': 'array',
    'requiredLegacy': false,
    'seedPresent': false,
    'defaultKind': 'array',
    'activationPrefixes': []
  },
  mrpRuns: {
    'type': 'array',
    'requiredLegacy': false,
    'seedPresent': false,
    'defaultKind': 'array',
    'activationPrefixes': ['MRPRUN']
  },
  mrpReservations: {
    'type': 'array',
    'requiredLegacy': false,
    'seedPresent': false,
    'defaultKind': 'array',
    'activationPrefixes': ['MRPRES']
  },
  mrpExceptions: {
    'type': 'array',
    'requiredLegacy': false,
    'seedPresent': false,
    'defaultKind': 'array',
    'activationPrefixes': ['MRPEX']
  },
  mrpSupplyApprovals: {
    'type': 'array',
    'requiredLegacy': false,
    'seedPresent': false,
    'defaultKind': 'array',
    'activationPrefixes': []
  },
  mrpSubstitutionVersions: {
    'type': 'array',
    'requiredLegacy': false,
    'seedPresent': false,
    'defaultKind': 'array',
    'activationPrefixes': ['MRPSUB']
  },
  budgetVersions: {
    'type': 'array',
    'requiredLegacy': false,
    'seedPresent': false,
    'defaultKind': 'array',
    'activationPrefixes': ['BUDGET']
  },
  budgetEvents: {
    'type': 'array',
    'requiredLegacy': false,
    'seedPresent': false,
    'defaultKind': 'array',
    'activationPrefixes': ['BUDGETEVENT']
  },
  budgetAdjustments: {
    'type': 'array',
    'requiredLegacy': false,
    'seedPresent': false,
    'defaultKind': 'array',
    'activationPrefixes': ['BUDGETADJ']
  },
  budgetRequests: {
    'type': 'object',
    'requiredLegacy': false,
    'seedPresent': false,
    'defaultKind': 'object',
    'activationPrefixes': []
  },
  inventoryImpairmentAssessments: {
    'type': 'array',
    'requiredLegacy': false,
    'seedPresent': false,
    'defaultKind': 'array',
    'activationPrefixes': ['INVIMP']
  },
  inventoryImpairmentEvents: {
    'type': 'array',
    'requiredLegacy': false,
    'seedPresent': false,
    'defaultKind': 'array',
    'activationPrefixes': ['INVIMPEVENT']
  },
  inventoryImpairmentRequests: {
    'type': 'object',
    'requiredLegacy': false,
    'seedPresent': false,
    'defaultKind': 'object',
    'activationPrefixes': []
  },
  organizationUnits: {
    'type': 'array',
    'requiredLegacy': false,
    'seedPresent': false,
    'defaultKind': 'array',
    'activationPrefixes': []
  },
  roleTemplates: {
    'type': 'array',
    'requiredLegacy': false,
    'seedPresent': false,
    'defaultKind': 'array',
    'activationPrefixes': []
  },
  organizationAssignments: {
    'type': 'array',
    'requiredLegacy': false,
    'seedPresent': false,
    'defaultKind': 'array',
    'activationPrefixes': ['ORGASSIGN']
  },
  workOrders: {
    'type': 'object',
    'requiredLegacy': true,
    'seedPresent': true,
    'defaultKind': 'object',
    'activationPrefixes': []
  },
  costs: {
    'type': 'array',
    'requiredLegacy': true,
    'seedPresent': true,
    'defaultKind': 'array',
    'activationPrefixes': []
  },
  periods: {
    'type': 'object',
    'requiredLegacy': true,
    'seedPresent': true,
    'defaultKind': 'object',
    'activationPrefixes': []
  },
  published: {
    'type': 'array',
    'requiredLegacy': true,
    'seedPresent': true,
    'defaultKind': 'array',
    'activationPrefixes': []
  },
  receipts: {
    'type': 'array',
    'requiredLegacy': true,
    'seedPresent': true,
    'defaultKind': 'array',
    'activationPrefixes': []
  },
  effects: {
    'type': 'array',
    'requiredLegacy': true,
    'seedPresent': true,
    'defaultKind': 'array',
    'activationPrefixes': []
  },
  equipment: {
    'type': 'array',
    'requiredLegacy': true,
    'seedPresent': true,
    'defaultKind': 'array',
    'activationPrefixes': []
  },
  recalls: {
    'type': 'array',
    'requiredLegacy': true,
    'seedPresent': true,
    'defaultKind': 'array',
    'activationPrefixes': []
  },
  purchaseMatchExceptions: {
    'type': 'array',
    'requiredLegacy': false,
    'seedPresent': true,
    'defaultKind': 'array',
    'activationPrefixes': ['APX']
  },
  domainVersion: {
    'type': 'number',
    'requiredLegacy': true,
    'seedPresent': true,
    'defaultKind': 'number',
    'activationPrefixes': []
  },
  organization: {
    'type': 'string',
    'requiredLegacy': true,
    'seedPresent': true,
    'defaultKind': 'string',
    'activationPrefixes': []
  },
  configuration: {
    'type': 'array',
    'requiredLegacy': true,
    'seedPresent': true,
    'defaultKind': 'array',
    'activationPrefixes': []
  },
  configRuns: {
    'type': 'array',
    'requiredLegacy': true,
    'seedPresent': true,
    'defaultKind': 'array',
    'activationPrefixes': []
  },
  holds: {
    'type': 'array',
    'requiredLegacy': true,
    'seedPresent': true,
    'defaultKind': 'array',
    'activationPrefixes': []
  },
  invoices: {
    'type': 'array',
    'requiredLegacy': true,
    'seedPresent': true,
    'defaultKind': 'array',
    'activationPrefixes': []
  },
  invoiceMatches: {
    'type': 'array',
    'requiredLegacy': true,
    'seedPresent': true,
    'defaultKind': 'array',
    'activationPrefixes': []
  },
  valueEvents: {
    'type': 'array',
    'requiredLegacy': true,
    'seedPresent': true,
    'defaultKind': 'array',
    'activationPrefixes': []
  },
  cashEvents: {
    'type': 'array',
    'requiredLegacy': true,
    'seedPresent': true,
    'defaultKind': 'array',
    'activationPrefixes': []
  },
  assetCards: {
    'type': 'array',
    'requiredLegacy': true,
    'seedPresent': true,
    'defaultKind': 'array',
    'activationPrefixes': []
  },
  assetEvents: {
    'type': 'array',
    'requiredLegacy': true,
    'seedPresent': true,
    'defaultKind': 'array',
    'activationPrefixes': []
  },
  costRuns: {
    'type': 'array',
    'requiredLegacy': true,
    'seedPresent': true,
    'defaultKind': 'array',
    'activationPrefixes': []
  },
  interfaceEvents: {
    'type': 'array',
    'requiredLegacy': true,
    'seedPresent': true,
    'defaultKind': 'array',
    'activationPrefixes': []
  },
  prepayments: {
    'type': 'array',
    'requiredLegacy': true,
    'seedPresent': true,
    'defaultKind': 'array',
    'activationPrefixes': []
  },
  salesInvoices: {
    'type': 'array',
    'requiredLegacy': true,
    'seedPresent': true,
    'defaultKind': 'array',
    'activationPrefixes': []
  },
  matchReversals: {
    'type': 'array',
    'requiredLegacy': true,
    'seedPresent': true,
    'defaultKind': 'array',
    'activationPrefixes': []
  },
  openingStocks: {
    'type': 'array',
    'requiredLegacy': true,
    'seedPresent': true,
    'defaultKind': 'array',
    'activationPrefixes': []
  },
  openingPeriod: {
    'type': 'string',
    'requiredLegacy': true,
    'seedPresent': true,
    'defaultKind': 'string',
    'activationPrefixes': []
  },
  openingLedger: {
    'type': 'array',
    'requiredLegacy': true,
    'seedPresent': true,
    'defaultKind': 'array',
    'activationPrefixes': []
  },
  sequences: {
    'type': 'object',
    'requiredLegacy': true,
    'seedPresent': true,
    'defaultKind': 'object',
    'activationPrefixes': []
  },
  inspectionStandardsInitialized: {
    'type': 'boolean',
    'requiredLegacy': false,
    'seedPresent': true,
    'defaultKind': 'boolean',
    'activationPrefixes': []
  },
  researchAgreements: {
    'type': 'array',
    'requiredLegacy': false,
    'seedPresent': true,
    'defaultKind': 'array',
    'activationPrefixes': []
  },
  researchPlans: {
    'type': 'array',
    'requiredLegacy': false,
    'seedPresent': true,
    'defaultKind': 'array',
    'activationPrefixes': []
  },
  researchTrials: {
    'type': 'array',
    'requiredLegacy': false,
    'seedPresent': true,
    'defaultKind': 'array',
    'activationPrefixes': []
  },
  researchTransfers: {
    'type': 'array',
    'requiredLegacy': false,
    'seedPresent': true,
    'defaultKind': 'array',
    'activationPrefixes': []
  },
  seedBank: {
    'type': 'array',
    'requiredLegacy': false,
    'seedPresent': true,
    'defaultKind': 'array',
    'activationPrefixes': []
  },
  stockValueChanges: {
    'type': 'array',
    'requiredLegacy': false,
    'seedPresent': false,
    'defaultKind': 'array',
    'activationPrefixes': ['STOCKVALUE']
  },
  matchRequests: {
    'type': 'object',
    'requiredLegacy': false,
    'seedPresent': false,
    'defaultKind': 'object',
    'activationPrefixes': []
  },
  paymentInstructions: {
    'type': 'array',
    'requiredLegacy': false,
    'seedPresent': false,
    'defaultKind': 'array',
    'activationPrefixes': ['PAYMENT']
  },
  bankCallbacks: {
    'type': 'array',
    'requiredLegacy': false,
    'seedPresent': false,
    'defaultKind': 'array',
    'activationPrefixes': []
  },
  paymentMatches: {
    'type': 'array',
    'requiredLegacy': false,
    'seedPresent': false,
    'defaultKind': 'array',
    'activationPrefixes': ['PAYMATCH']
  },
  productionEvents: {
    'type': 'array',
    'requiredLegacy': false,
    'seedPresent': false,
    'defaultKind': 'array',
    'activationPrefixes': ['PROD']
  },
  businessDateChanges: {
    'type': 'array',
    'requiredLegacy': false,
    'seedPresent': false,
    'defaultKind': 'array',
    'activationPrefixes': []
  },
  accessDate: {
    'hydrateDefault': '2026-09-30',
    'type': 'string',
    'requiredLegacy': false,
    'seedPresent': false,
    'defaultKind': 'undefined',
    'activationPrefixes': []
  },
  demoVersion: {
    'type': 'string',
    'requiredLegacy': false,
    'seedPresent': false,
    'defaultKind': 'undefined',
    'activationPrefixes': []
  },
  demoScenarios: {
    'type': 'object',
    'requiredLegacy': false,
    'seedPresent': false,
    'defaultKind': 'object',
    'activationPrefixes': []
  },
  capitalProjectEvents: {
    'type': 'array',
    'requiredLegacy': false,
    'seedPresent': false,
    'defaultKind': 'array',
    'activationPrefixes': ['CIPEVENT']
  },
  assetRequests: {
    'type': 'array',
    'requiredLegacy': false,
    'seedPresent': false,
    'defaultKind': 'array',
    'activationPrefixes': ['ACHANGE']
  },
  capitalProjects: {
    'type': 'array',
    'requiredLegacy': false,
    'seedPresent': false,
    'defaultKind': 'array',
    'activationPrefixes': ['CIP']
  },
  assetPeriods: {
    'type': 'object',
    'requiredLegacy': false,
    'seedPresent': false,
    'defaultKind': 'object',
    'activationPrefixes': []
  },
  bankStatements: {
    'type': 'array',
    'requiredLegacy': false,
    'seedPresent': false,
    'defaultKind': 'array',
    'activationPrefixes': ['BSTMT']
  },
  bankReconciliations: {
    'type': 'array',
    'requiredLegacy': false,
    'seedPresent': false,
    'defaultKind': 'array',
    'activationPrefixes': ['BREC']
  },
  reconciliationRequests: {
    'type': 'object',
    'requiredLegacy': false,
    'seedPresent': false,
    'defaultKind': 'object',
    'activationPrefixes': []
  },
  reportSnapshots: {
    'type': 'array',
    'requiredLegacy': false,
    'seedPresent': false,
    'defaultKind': 'array',
    'activationPrefixes': []
  },
  contractAssetRequests: {
    'type': 'array',
    'requiredLegacy': false,
    'seedPresent': false,
    'defaultKind': 'array',
    'activationPrefixes': ['CONDITION']
  },
  contracts: {
    'type': 'array',
    'requiredLegacy': false,
    'seedPresent': false,
    'defaultKind': 'array',
    'activationPrefixes': []
  },
  contractStops: {
    'type': 'array',
    'requiredLegacy': false,
    'seedPresent': false,
    'defaultKind': 'array',
    'activationPrefixes': []
  },
  jointAllocations: {
    'type': 'array',
    'requiredLegacy': false,
    'seedPresent': false,
    'defaultKind': 'array',
    'activationPrefixes': []
  },
  lossClaims: {
    'type': 'array',
    'requiredLegacy': false,
    'seedPresent': false,
    'defaultKind': 'array',
    'activationPrefixes': ['LOSSCLAIM']
  },
  lossAdjustments: {
    'type': 'array',
    'requiredLegacy': false,
    'seedPresent': false,
    'defaultKind': 'array',
    'activationPrefixes': []
  },
  hazardWarnings: {
    'type': 'array',
    'requiredLegacy': false,
    'seedPresent': false,
    'defaultKind': 'array',
    'activationPrefixes': ['HAZWARN']
  },
  hazardChecks: {
    'type': 'array',
    'requiredLegacy': false,
    'seedPresent': false,
    'defaultKind': 'array',
    'activationPrefixes': ['HAZCHECK']
  },
  hazardPlatformReceipts: {
    'type': 'array',
    'requiredLegacy': false,
    'seedPresent': false,
    'defaultKind': 'array',
    'activationPrefixes': ['SIM-HAZ-ACK']
  },
  importRows: {
    'type': 'array',
    'requiredLegacy': false,
    'seedPresent': false,
    'defaultKind': 'array',
    'activationPrefixes': []
  },
  openingReceipts: {
    'type': 'array',
    'requiredLegacy': false,
    'seedPresent': false,
    'defaultKind': 'array',
    'activationPrefixes': []
  },
  importJobs: {
    'type': 'array',
    'requiredLegacy': false,
    'seedPresent': false,
    'defaultKind': 'array',
    'activationPrefixes': ['IMPORT']
  },
  externalObjects: {
    'type': 'array',
    'requiredLegacy': false,
    'seedPresent': false,
    'defaultKind': 'array',
    'activationPrefixes': ['U8-OBJECT']
  },
  externalReceipts: {
    'type': 'array',
    'requiredLegacy': false,
    'seedPresent': false,
    'defaultKind': 'array',
    'activationPrefixes': ['U8-ACK']
  },
  recoveryReconciliations: {
    'type': 'array',
    'requiredLegacy': false,
    'seedPresent': false,
    'defaultKind': 'array',
    'activationPrefixes': ['RECOVREC']
  },
  monthlyValuations: {
    'type': 'array',
    'requiredLegacy': false,
    'seedPresent': false,
    'defaultKind': 'array',
    'activationPrefixes': ['MONTHVALUE']
  },
  estimateEvidenceRequests: {
    'type': 'array',
    'requiredLegacy': false,
    'seedPresent': false,
    'defaultKind': 'array',
    'activationPrefixes': ['OPEN-EVIDENCE']
  },
  orderChanges: {
    'type': 'array',
    'requiredLegacy': false,
    'seedPresent': false,
    'defaultKind': 'array',
    'activationPrefixes': ['OCHANGE']
  },
  otherStock: {
    'type': 'array',
    'requiredLegacy': false,
    'seedPresent': false,
    'defaultKind': 'array',
    'activationPrefixes': ['OTHERSTOCK']
  },
  researchCostEvents: {
    'type': 'array',
    'requiredLegacy': false,
    'seedPresent': false,
    'defaultKind': 'array',
    'activationPrefixes': ['RDCOST']
  },
  packageReturns: {
    'type': 'array',
    'requiredLegacy': false,
    'seedPresent': false,
    'defaultKind': 'array',
    'activationPrefixes': ['PKGRET']
  },
  depositSettlements: {
    'type': 'array',
    'requiredLegacy': false,
    'seedPresent': false,
    'defaultKind': 'array',
    'activationPrefixes': ['DEPSET']
  },
  periodTransferRuns: {
    'type': 'array',
    'requiredLegacy': false,
    'seedPresent': false,
    'defaultKind': 'array',
    'activationPrefixes': ['PERIODTRANSFER']
  },
  arrivals: {
    'type': 'array',
    'requiredLegacy': false,
    'seedPresent': false,
    'defaultKind': 'array',
    'activationPrefixes': []
  },
  materialReturns: {
    'type': 'array',
    'requiredLegacy': false,
    'seedPresent': false,
    'defaultKind': 'array',
    'activationPrefixes': ['MRET']
  },
  productionRequests: {
    'type': 'object',
    'requiredLegacy': false,
    'seedPresent': false,
    'defaultKind': 'object',
    'activationPrefixes': []
  },
  purchaseReturns: {
    'type': 'array',
    'requiredLegacy': false,
    'seedPresent': false,
    'defaultKind': 'array',
    'activationPrefixes': ['PURCHASE-RETURN']
  },
  purchaseAdjustmentRequests: {
    'type': 'array',
    'requiredLegacy': false,
    'seedPresent': false,
    'defaultKind': 'array',
    'activationPrefixes': ['PURCHASE-ADJUST']
  },
  purchaseCredits: {
    'type': 'array',
    'requiredLegacy': false,
    'seedPresent': false,
    'defaultKind': 'array',
    'activationPrefixes': ['PURCHASE-CREDIT']
  },
  complianceFilings: {
    'type': 'array',
    'requiredLegacy': false,
    'seedPresent': false,
    'defaultKind': 'array',
    'activationPrefixes': ['CMPF']
  },
  receivableStatements: {
    'type': 'array',
    'requiredLegacy': false,
    'seedPresent': false,
    'defaultKind': 'array',
    'activationPrefixes': ['ARSTMT']
  },
  restoreRuns: {
    'type': 'array',
    'requiredLegacy': false,
    'seedPresent': false,
    'defaultKind': 'array',
    'activationPrefixes': ['RESTORE']
  },
  recoveryQueue: {
    'type': 'array',
    'requiredLegacy': false,
    'seedPresent': false,
    'defaultKind': 'array',
    'activationPrefixes': ['RECOVERY']
  },
  restoreArchives: {
    'type': 'array',
    'requiredLegacy': false,
    'seedPresent': false,
    'defaultKind': 'array',
    'activationPrefixes': ['RESTORE']
  },
  residues: {
    'type': 'array',
    'requiredLegacy': false,
    'seedPresent': false,
    'defaultKind': 'array',
    'activationPrefixes': ['RES']
  },
  deliveries: {
    'type': 'array',
    'requiredLegacy': false,
    'seedPresent': false,
    'defaultKind': 'array',
    'activationPrefixes': ['DELIVERY']
  },
  salesAdjustments: {
    'type': 'array',
    'requiredLegacy': false,
    'seedPresent': false,
    'defaultKind': 'array',
    'activationPrefixes': ['SALESADJ']
  },
  salesCredits: {
    'type': 'array',
    'requiredLegacy': false,
    'seedPresent': false,
    'defaultKind': 'array',
    'activationPrefixes': ['SCREDIT']
  },
  salesReturnLines: {
    'type': 'array',
    'requiredLegacy': false,
    'seedPresent': false,
    'defaultKind': 'array',
    'activationPrefixes': ['RETURNLINE']
  },
  salesAdjustmentRequests: {
    'type': 'array',
    'requiredLegacy': false,
    'seedPresent': false,
    'defaultKind': 'array',
    'activationPrefixes': ['SALES-ADJUST']
  },
  salesRequests: {
    'type': 'object',
    'requiredLegacy': false,
    'seedPresent': false,
    'defaultKind': 'object',
    'activationPrefixes': []
  },
  retainedSamples: {
    'type': 'array',
    'requiredLegacy': false,
    'seedPresent': false,
    'defaultKind': 'array',
    'activationPrefixes': []
  },
  sampleRequests: {
    'type': 'array',
    'requiredLegacy': false,
    'seedPresent': false,
    'defaultKind': 'array',
    'activationPrefixes': ['SAMPLEREQ']
  },
  tankMeasurements: {
    'type': 'array',
    'requiredLegacy': false,
    'seedPresent': false,
    'defaultKind': 'array',
    'activationPrefixes': ['TANKM']
  },
  externalReconciliations: {
    'type': 'array',
    'requiredLegacy': false,
    'seedPresent': false,
    'defaultKind': 'array',
    'activationPrefixes': ['EXTREC']
  },
  transferReceipts: {
    'type': 'array',
    'requiredLegacy': false,
    'seedPresent': false,
    'defaultKind': 'array',
    'activationPrefixes': ['TRANSFERRECEIPT']
  },
  transferDifferences: {
    'type': 'array',
    'requiredLegacy': false,
    'seedPresent': false,
    'defaultKind': 'array',
    'activationPrefixes': ['TRANSFERDIFF']
  },
  fundReleases: {
    'type': 'array',
    'requiredLegacy': false,
    'seedPresent': false,
    'defaultKind': 'array',
    'activationPrefixes': ['RELEASE']
  },
  cashMatches: {
    'type': 'array',
    'requiredLegacy': false,
    'seedPresent': false,
    'defaultKind': 'array',
    'activationPrefixes': ['CASHMATCH']
  },
  clearingReversals: {
    'type': 'array',
    'requiredLegacy': false,
    'seedPresent': false,
    'defaultKind': 'array',
    'activationPrefixes': ['UNCLEAR']
  },
  clearingFailures: {
    'type': 'array',
    'requiredLegacy': false,
    'seedPresent': false,
    'defaultKind': 'array',
    'activationPrefixes': ['CLEARFAIL']
  },
  bankConflicts: {
    'type': 'array',
    'requiredLegacy': false,
    'seedPresent': false,
    'defaultKind': 'array',
    'activationPrefixes': ['BANKCONFLICT']
  },
  treasuryRequests: {
    'type': 'object',
    'requiredLegacy': false,
    'seedPresent': false,
    'defaultKind': 'object',
    'activationPrefixes': []
  },
  stockTransformations: {
    'type': 'array',
    'requiredLegacy': false,
    'seedPresent': false,
    'defaultKind': 'array',
    'activationPrefixes': ['TRANSFORM']
  },
  warningScans: {
    'type': 'array',
    'requiredLegacy': false,
    'seedPresent': false,
    'defaultKind': 'array',
    'activationPrefixes': ['WARNSCAN']
  },
  warningTasks: {
    'type': 'array',
    'requiredLegacy': false,
    'seedPresent': false,
    'defaultKind': 'array',
    'activationPrefixes': ['WARNTASK']
  },
  // WP-FIX STATE-07: document contract markers kept outside the documents (allocation-basis contract of ALLOC). An older
  // save gets an empty table, unless its documents carry the contract: then the missing table is rejected (migration).
  documentContractRegistry: {
    type: 'object',
    requiredLegacy: false,
    seedPresent: false,
    defaultKind: 'object',
    activationPrefixes: [],
    sinceRegistryVersion: 3
  },
  // WP-FIX STATE-04: the data generation, renewed by every restore and demo reset; form drafts are bound to it.
  dataEpoch: {
    type: 'string',
    requiredLegacy: false,
    seedPresent: false,
    defaultKind: 'undefined',
    activationPrefixes: [],
    sinceRegistryVersion: 3
  },
  stateRegistryVersion: {
    type: 'number',
    requiredLegacy: false,
    seedPresent: false,
    defaultKind: 'registryVersion',
    activationPrefixes: []
  }
});
export function stateDefault(key) {
  const entry = stateRegistry[key];
  if (!entry) throw Error('未声明的状态键：' + key);
  if (entry.defaultKind === 'array') return [];
  if (entry.defaultKind === 'object') return {};
  if (entry.defaultKind === 'boolean') return false;
  if (entry.defaultKind === 'registryVersion') return STATE_REGISTRY_VERSION;
  if (entry.defaultKind === 'undefined') return undefined;
  throw Error('核心状态必须由已有业务初始化器提供：' + key);
}
// Called only while making a new seed, never to repair a loaded state.
export function initializeStateCollections(state) {
  for (const [key, entry] of Object.entries(stateRegistry))
    if (!Object.hasOwn(state, key) && ['array', 'object'].includes(entry.type) && key !== 'seedBank')
      state[key] = stateDefault(key);
  return state;
}
export function completeSeedState(state) {
  for (const [key, entry] of Object.entries(stateRegistry))
    if (!Object.hasOwn(state, key) && !entry.requiredLegacy) state[key] = stateDefault(key);
  validateStateLayout(state);
  return state;
}
export function validateStateLayout(state, {legacy = false} = {}) {
  if (!state || typeof state !== 'object' || Array.isArray(state)) throw Error('本地业务数据结构无效，原数据已保留');
  if (state.schema !== 2 || state.domainVersion !== 3)
    throw Error('本地数据版本不兼容，原数据已保留，请通过备份恢复处理');
  if (
    state.stateRegistryVersion !== undefined &&
    state.stateRegistryVersion !== STATE_REGISTRY_VERSION &&
    !(legacy && [1, 2].includes(state.stateRegistryVersion))
  )
    throw Error('状态声明版本不受支持，原数据已保留');
  if (!Number.isSafeInteger(state.revision) || state.revision < 0) throw Error('业务数据版本号无效，原数据已保留');
  for (const [key, entry] of Object.entries(stateRegistry)) {
    const present = Object.hasOwn(state, key),
      value = state[key];
    // WP-FIX STATE-07: a pre-registry save (unversioned or version 1) may lack any optional table; a save of an older
    // registry version may lack only the tables declared after it (sinceRegistryVersion). Anything else is corruption.
    if (!present) {
      if (
        entry.defaultKind === 'undefined' ||
        (legacy &&
          !entry.requiredLegacy &&
          (state.stateRegistryVersion === undefined ||
            state.stateRegistryVersion === 1 ||
            (entry.sinceRegistryVersion || 0) > state.stateRegistryVersion))
      )
        continue;
      throw Error('本地业务数据缺少' + (entry.type === 'array' ? '数据表：' : '核心字段：') + key + '，原数据已保留');
    }
    if (entry.defaultKind === 'undefined' && value === undefined) continue;
    const valid =
      entry.type === 'array'
        ? Array.isArray(value)
        : entry.type === 'object'
          ? value !== null &&
            typeof value === 'object' &&
            !Array.isArray(value) &&
            (Object.getPrototypeOf(value) === Object.prototype || Object.getPrototypeOf(value) === null)
          : typeof value === entry.type;
    if (!valid) throw Error('本地业务数据类型错误：' + key + '，原数据已保留');
  }
  if (state.accessDate !== undefined) validDate(state.accessDate);
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(state.openingPeriod) || !state.organization.trim())
    throw Error('账簿期间或组织无效，原数据已保留');
  if (Object.values(state.sequences).some(value => !Number.isSafeInteger(value) || value < 0))
    throw Error('业务编号序列无效，原数据已保留');
  return state;
}
