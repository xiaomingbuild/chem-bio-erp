// WP-FIX F8d (§7 / §7.1, Q11/Q12/Q13): the configuration types of the interface routes (INT-01), the §13.4 indicator
// catalogue (DSH-01) and the migration templates (MIG-01) — their validation and the records of a new demo state (SIM
// for U8 and the indicators the dashboard already computes, 待企业确认 for everything else). Saved states are not upgraded.
// WP-FIX AUD-1-quality-production-12 registers the recall valuation basis (QA-17, Q11) through the same extension point.
import {validateInterfaceRoute, simInterfaceRoutes} from './interface-routing.mjs';
import {validateDashboardKpi, simDashboardKpis} from './dashboard-kpi.mjs';
import {validateMigrationTemplate, simMigrationTemplates} from './migration-structure.mjs';
import {validateRecallValuation, simRecallValuations, recallValuationLabel} from './recall-valuation.mjs'; // WP-FIX AUD-1-quality-production-12 (QA-17, Q11)
// WP-FIX CLOSE-qa11-config (QA-11; U15/U16 Q05/Q06, U20 Q12): changeover waits, trial-batch conversion and LIMS inbound scope.
import {validateChangeoverWait, simChangeoverWaits, changeoverWaitLabel} from './changeover-wait.mjs';
import {validateTrialBatchConversion, simTrialBatchConversions, trialBatchConversionLabel} from './trial-batch.mjs';
import {validateLimsInbound, simLimsInbound, limsInboundLabel} from './lims-inbound.mjs';
// WP-FIX CLOSE-ui-p2 (AUD-1-ui-e2e-10 Q11, -5 Q06/Q08, -8 UI-05): voucher accounts, batch-number rules and demo evidence text.
import {validateVoucherAccounts, simVoucherAccounts, voucherAccountsLabel} from './voucher-posting.mjs';
import {validateBatchNumbering, simBatchNumbering, batchNumberingLabel} from './batch-numbering.mjs';
import {validateDemoEvidence, simDemoEvidence, demoEvidenceLabel} from './demo-evidence.mjs';

export const f8dConfigurationTypes = [
  {key: 'interfaceRoute', name: '接口范围与责任路由', owner: '系统管理员'},
  {key: 'dashboardKpi', name: '经营指标口径', owner: '经办员'},
  {key: 'migrationTemplate', name: '期初迁移模板', owner: '系统管理员'},
  {key: 'recallValuation', name: recallValuationLabel, owner: '经办员'},
  {key: 'changeoverWait', name: changeoverWaitLabel, owner: '经办员'},
  {key: 'trialBatchConversion', name: trialBatchConversionLabel, owner: '经办员'},
  {key: 'limsInbound', name: limsInboundLabel, owner: '系统管理员'},
  {key: 'voucherAccounts', name: voucherAccountsLabel, owner: '经办员'},
  {key: 'batchNumbering', name: batchNumberingLabel, owner: '经办员'},
  {key: 'demoEvidence', name: demoEvidenceLabel, owner: '系统管理员'}
];
export function validateF8dConfiguration(r, s) {
  if (r.type === 'interfaceRoute') validateInterfaceRoute(s, r);
  if (r.type === 'dashboardKpi') validateDashboardKpi(r);
  if (r.type === 'migrationTemplate') validateMigrationTemplate(r);
  if (r.type === 'recallValuation') validateRecallValuation(r); // WP-FIX AUD-1-quality-production-12
  if (r.type === 'changeoverWait') validateChangeoverWait(r); // WP-FIX CLOSE-qa11-config-1
  if (r.type === 'trialBatchConversion') validateTrialBatchConversion(r); // WP-FIX CLOSE-qa11-config-2
  if (r.type === 'limsInbound') validateLimsInbound(r); // WP-FIX CLOSE-qa11-config-3
  if (r.type === 'voucherAccounts') validateVoucherAccounts(r, s); // WP-FIX CLOSE-ui-p2-2
  if (r.type === 'batchNumbering') validateBatchNumbering(r); // WP-FIX CLOSE-ui-p2-6
  if (r.type === 'demoEvidence') validateDemoEvidence(r); // WP-FIX CLOSE-ui-p2-5
}
export const f8dSimConfigurations = () => [
  ...simInterfaceRoutes(),
  ...simDashboardKpis(),
  ...simMigrationTemplates(),
  ...simRecallValuations(),
  ...simChangeoverWaits(),
  ...simTrialBatchConversions(),
  ...simLimsInbound(),
  ...simVoucherAccounts(),
  ...simBatchNumbering(),
  ...simDemoEvidence()
];
