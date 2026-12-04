import { existsSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

// Suites are risk-oriented convenience groups, not disjoint partitions.
const suites = {
  procurement: [
    'business-continuation', 'candidate-three-fixes', 'complete-flows', 'contracts',
    'gap60-master-purchase', // G-GAP-60: master data reviews, price terms, compliance rules and filings
    'purchase-adjustments', 'purchase-compliance', 'purchase-request-location', 'purchase-return-line',
    'wp-biz-gap01', 'wp-biz-gap03', 'wp-biz-gap05', 'purchase-stock', 'purchasing', 'quality-source', 'sourcing', 'wp-biz-gap02-gap16',
    'wp-fix-f6-purchase', // WP-FIX F6: purchase budget, settlement and outsourcing repairs
    'wp-fix-f6-purchase-r1', // WP-FIX F6 review round 1: separately entered invoices count as budget actual, settlement replacement after a red credit
    'wp-fix-f7a-purchase', // WP-FIX F7a: four receipt quantities, receipt tolerance, disputed invoice lines, verified supplier account, unload isolation, concession scope, quality-price rules, count excess loss
    'wp-fix-audit-r1-purchase-warehouse', // WP-FIX final audit round 1 (purchase-warehouse): no match before measurement review, review and loss-approval page entries, bank result by the cashier, bag price unit, account re-check at execution, decimal outsourcing quantities
  ],
  'warehouse-quality': [
    'business-continuation', 'complete-flows', 'gap60-warn-pkg', 'inventory-boundaries',
    'material-return-mrb', 'production-deviation-mrb', 'purchase-return-line', 'purchase-stock',
    'quality-source', 'shipment-weighing-review', 'transfers', 'warehouse', 'warehouse-configuration',
    'gap60-plan-sales-export',
    'gap60-hazard-sample-trace', // F-HAZ / F-SAMPLE / F-TRACE (G-GAP-60)
    'gap60-tank-3pl-count', 'wp-fix-f7a-purchase', 'wp-fix-audit-r1-purchase-warehouse', 'wp-fix-audit-r1-quality-production', 'inspection-configuration', 'wp-biz-gap06', 'wp-biz-gap07', 'wp-biz-gap08', 'wp-biz-g3-quality', 'wp-biz-gap11',
  ],
  'production-sales': [
    'business-continuation', 'complete-flows', 'production', 'production-deviation-mrb', 'production-finish-output',
    'research', 'revenue-approval-basis', 'sales', 'shipment-weighing-review', 'transfers',
    'gap60-plan-sales-export',
    'gap60-production', 'wp-cfg-c4-recovery-output', // G-GAP-60 / CFG09-10: recovery and output policy consumption
    'wp-fix-f7a-sales', // WP-FIX F7a: payment-term due dates and overdue stop, credit per legal entity, goods in transit, task guarantees, invoice before revenue
    'wp-fix-f7b', // WP-FIX F7b: process-loss judgement, main-product yield, cross-order merge, rework order, work-order life cycle, range release, FEFO, shipment documents
    'wp-fix-f7b-r1', // WP-FIX F7b review round 1: page entries for loss judgement, direct-capitalisation acceptance and work-order life cycle; shipment FEFO default and reason field; qualitative inspection entry and market layer; mutation survivors
    'wp-fix-audit-r1-sales-finance-cost', // WP-FIX final audit round 1 (sales-finance-cost): returns before recognition, return credit of pending invoice lines, credit release, legal-entity limits, customer/market shelf life
    'wp-fix-audit-r1-quality-production', // WP-FIX final audit round 1 (quality-production): kg completion limits, rejudge of split lots, concession COA, two-tank merge, weighing validators, work-order close, product-use identity, release duty separation, shelf-life scope, recall valuation, recovery balance
    'wp-fix-closeout-qa11-config', // WP-FIX closeout qa11-config (QA-11, U15/U16/U20): changeover cleaning and testing waits, trial batches and conversion, LIMS inbound versions — configuration records with SIM demo values
  ],
  'finance-close': [
    'assets-ledger', 'business-continuation', 'complete-flows', 'finance-loop', 'finance-total-review', 'gap60-finance', 'opening-continuation',
    'opening-evidence', 'opening-production', 'opening-production-estimate',
    'wp-biz-gap12-14', 'wp-biz-gap17', 'wp-biz-gap19-21-22', 'wp-biz-gap15', 'wp-biz-gap18', 'wp-biz-gap20',  'period-close-entry', 'receivable-reconciliation', 'revenue-approval-basis', 'treasury', 'gap60-cost', 'gap60-policy', 'wp-cfg-c4-recovery-output',
    'wp-fix-audit-r1-sales-finance-cost', // WP-FIX final audit round 1 (sales-finance-cost): 1131 reconciliation, sales corrections at close, later-period estimate settlement, allocation payable cap, asset department
  ],
  'cross-domain': ['u5-permission', 'u4-state-activation', 'u4-state-registry', 'u4-state-migration', 'u3-command-dispatch', 'cross-domain', 'finance-total-review', 'finance-loop',
    'wp-fix-u2src', // WP-FIX U2SRC: load-time rewrite, bag price basis, confirmer actions, default shipment batch
    'wp-fix-u2src-r1', // WP-FIX U2SRC review round 1: policy price unit, read-only plan guard, shipment default batch
    'wp-fix-u2src-r2', // WP-FIX U2SRC review round 2: submitted documents on load, SRC price unit label, frozen factor, policy form, batch preference
    'wp-fix-f0-governance', // WP-FIX F0 GOV-02: WP-CORE status follows the K8-REG-01 independent review
    'wp-fix-f1-state01', // WP-FIX F1 STATE-01 / UI-01: no load-time business values, audited load migrations, no write-back of the page view
    'wp-fix-f1-ui02', // WP-FIX F1 UI-02: named sampling-plan confirmer in status fields, workbench and plan view
    'wp-fix-f1-r1', // WP-FIX F1 review round 1: QC status after sample handoff/receipt, header-field restore, audited in-place domain upgrades, shared page load module
    'wp-fix-f1-r2', // WP-FIX F1 review round 2: real pre-U2SRC browser save, current-round sample handoff, named receiver workbench task, page-view guards
    'wp-fix-f2', // WP-FIX F2: receipt qualification re-check and isolation matrix, policy filing deadlines by direction, concession safety on every path, weighing tolerance/scale and input unit conversion
    'wp-fix-f3-state', // WP-FIX F3 STATE-02–08: repeated restores keep waiting facts, business-date numbering, drafts bound to the data epoch, page-load parity, separate restore archives, declared contract registry, guarded browser storage
    'wp-fix-audit-r1-data-integrity', // WP-FIX final audit round 1 (data-integrity): execution header field kept on load, no document number reused after a restore, post-backup audit kept, derived documents dated on the business date, no unaudited load write on cancelled documents
    'wp-fix-audit-r1-tokens-and-tests', // WP-FIX final audit round 1 (tokens-and-tests): shipment default lot on the shipment date, budget commitment/actual role gates, frozen source identity, named throws matchers
    'wp-fix-audit-r1-ui-e2e', // WP-FIX final audit round 1 (ui-e2e): page save of a new cleaning job, no code-default commercial terms or evidence on derived documents, blank added lines, optional PO quality-price terms, date+sequence batch numbers
    'wp-fix-closeout-ui-p2', // WP-FIX closeout ui-p2: status fields share the button checks, voucher accounts and batch-number rules from configuration records, settlement-first match reason, business labels, SIM demo evidence
    'wp-fix-closeout-desktop', // WP-FIX closeout desktop: contract quality-price terms optional like the order's, so receipt-price invoice matching stays reachable (CLOSE-desktop-6)
    'wp-fix-post-audit', // WP-FIX post-closeout audit POST-AUD-1..4: bare opening-import account codes map to configured voucher accounts, match availability follows the real match rule, legacy saves receive the closeout SIM configuration on load, U18 above-tolerance review without desktop scripts
    'wp-fix-f4-sales', // WP-FIX F4 SAL-01/02/03/04/15: credit released once on collection, unload restores the order, gate re-check and recall marking, gate states block the cutoff, returns reduce recognisable revenue
    'wp-fix-f5-cost', // WP-FIX F5 CST-01/02/08/12: WIP carried forward with frozen earlier batches, one payable per source and a separate tail record, no negative allocation row, estimate settled to actual or reversed
    'wp-fix-f5-inventory', // WP-FIX F5 CST-03/09: write-down provision released on issue, sale and scrap; recovered material identity, solution/pure/standard-equivalent quantities and configured reuse basis
    'wp-fix-f6-purchase', // WP-FIX F6 PUR-01/02/03/04/05/13/14/20: budget basis and reconciliation along the purchase chain, receipt-price match guard, settlement revision, outsourcing returns, project-bound assets
    'wp-fix-f7a-sales', // WP-FIX F7a SAL-05/06/07/08/09/10/11/16/18: due dates and overdue stop, legal-entity credit and one exposure measure, 1406 goods in transit, shipment-task guarantees, invoice before revenue, contract-asset prepayment and tax
    'wp-fix-f7a-purchase', // WP-FIX F7a PUR-06/07/08/09/11/12/16/17/18: receipt quantities and review, receipt tolerance, disputed invoice lines, verified account, unload isolation, concession scope, quality-price rules, count excess loss, CONT comparisons
    'wp-fix-f7b', // WP-FIX F7b CST-04/05/06/07/10/13, QA-02/04/05/06/08/09/10/14/15, SAL-12/13/14, DSH-01: cost, quality and production business rules
    'wp-fix-f7b-r1', // WP-FIX F7b review round 1 QA-10/QA-09/CST-04/CST-10/QA-15 and guards behind mutations R6–R17
    'wp-fix-f7c', // WP-FIX F7c UI-03/04/06/09–18: issue and execution checks at submission, bank result, business labels, sales header choices, PR due date and order, 提交/批准 labels, handlers, locations, date-time format, containment scope, dashboard keys
    'wp-fix-f8a', // WP-FIX F8a MD-01/02/03/04: unit system, material identity per use/market/spec version, no default class, product families, master fields, R2/R5 route templates
    'wp-fix-f8a-r1', // WP-FIX F8a review round 1: material identity on the compliance path and the PR/PO market field, revision identity guard, price unit by material base unit, generic mass/volume rule, route product by referenced identity, SO price reference unit
    'wp-fix-f8b', // WP-FIX F8b ORG-01/ORG-02/PUR-19/QA-02/UI-14: named posts, duty-separation matrix, approval routes by post and threshold, inspector bound to a post holder
    'wp-fix-f8b-r1', // WP-FIX F8b review round 1: account routes held to the post matrix and bound to the approver's post, maker excluded from post holders, inspector checked at QC submit/approve, receipt-path duty separation, approval-step post shown, list/EQ review entry for plan-less documents
    'wp-fix-f8c', // WP-FIX F8c SAL-17/CST-09/CST-11/CST-06: currency and FX policy, issue-cost method (FIFO option), cost objects and auxiliary allocation, cutoff withdrawal and reverse close policy, recovery valuation mode, depreciation cost centre — records and blocking only (Q07/Q10/Q11)
    'wp-fix-f8c-r1', // WP-FIX F8c review round 1: costing method resolved per product (scoped policies) for issues, shipments and other issues, checked again at execution; book-currency guard for currency policies; unconfigured currency blocks revenue in a state with policies; currency-specific revenue re-review message; cutoff withdrawal / reverse close entry on the ledger page
    'wp-fix-f8d', // WP-FIX F8d INT-01/DSH-01/MIG-01: §13.2 interface execution, acceptance and voucher states with interface → responsible-post routes; §13.4 indicator catalogue with 待企业确认 / not-implemented display; §14.2 migration kinds, templates and rollback plan — records and blocking only (Q11/Q12/Q13)
    'wp-fix-f8d-r1', // WP-FIX F8d review round 1: interface page renders with events (posts declared before use), ignored (duplicate / stale) events carry no voucher (U29), migration templates may be recorded as 待企业确认
    'wp-fix-audit-r1-master-org-integration', // WP-FIX final audit round 1 (master-org-integration): plan material identity field, frozen source identity on SHIP/PO, bag price unit guard, per-metric KPI wording and confirmed definitions, dashboard stock by base unit, no default product
    'wp-fix-f7c-r1', // WP-FIX F7c review round 1: execution line output not preset, bank result by the cashier only, containment scope without a record, FEFO issue location, F7b layer behaviour coverage (GOV-02)
    'wp-fix-f6-purchase-r1', // WP-FIX F6 review round 1 PUR-04/PUR-13: separately entered invoices form budget actual on their order, a superseded settlement's red-credited invoice no longer reserves the receipt; guards behind mutations R9/R16/R19/R27/R38/R43
  ],
  // WP-FIX GOV-01: §14.4 acceptance scenarios U01–U36 at their original numbers; open gaps are todo tests naming the fixing issue.
  'acceptance-scenarios': ['u-scenarios', 'u-scenarios-purchase', 'u-scenarios-quality-production', 'u-scenarios-sales-finance', 'u-scenarios-integration'],
  closeout: ['closeout-e2e', 'closeout-fixes', 'cross-domain', 'finance-total-review', 'flow-panorama'],
  flows: ['flow-panorama', 'gap60-flows-docs', 'node-fields',
    'wp-fix-f9-docs', // WP-FIX F9 GOV-04–GOV-08: node coverage evidence and requirement sections, generated counts, README scope, assert.throws matchers, truthful plan status
  ],
  // WP-FIX F9 (merged F10): no hand-written colours, lengths, weights, line heights, z-index, durations or shadows outside design-system/tokens.json
  styling: ['wp-fix-f9-css-tokens', 'closeout-fixes'],
  // WP-04 R0: self-tests of the code-shape metrics, syntax-tree and UI-string tools; R5-2: the code-shape gate itself
  'code-shape': ['wp04-tools', 'code-shape'],
  'platform-operations': [
    'authorization', 'business-date', 'f10-manual-checks', 'review-business-date', 'review-ledger', 'configuration-impact', 'c1-configuration', 'cfg01-material-coding', 'cfg02-resource-versions', 'cfg03-resource-adaptation', 'cfg05-production-route', 'cfg06-compliance-configuration', 'dashboard', 'domain-foundation', 'erp',
    'external-interface-contract', 'form-contract', 'imports', 'integration', 'flow-progress', 'node-route', 'recovery', 'reset', 'unified-review-fixes', 'wp-cfg-c3-commercial',
    'workbench-continuation', 'ux-flow-workbench', 'ux-flow-fields', 'cfg07-cleaning-standard', 'wp-cfg-c4-recovery-output', 'wp-biz-gap23', 'wp-biz-gap24', 'wp-biz-gap25',
    'wp-core-k1-partner-identity', 'wp-core-k1-partner-migration', 'wp-core-k2-mrp-gate', 'wp-core-k3-budget-control', 'wp-core-k4-inventory-impairment', 'wp-core-k5-organization-scope',
  ],
};

function help() {
  console.log(`用法：\n  npm run test:scope -- <分组>\n  npm run test:scope -- files tests/<文件名>.test.mjs [...]\n  npm run test:scope -- list\n\n分组：${Object.keys(suites).join(', ')}\n分组按风险场景组织，允许重叠；完整验收仍用 npm test。`);
}

const [scope, ...requested] = process.argv.slice(2);
if (!scope || scope === 'help' || scope === '--help') {
  help();
  process.exit(scope ? 0 : 2);
}
if (scope === 'list') {
  for (const [name, names] of Object.entries(suites)) {
    console.log(`${name}: ${names.map((name) => `tests/${name}.test.mjs`).join(' ')}`);
  }
  process.exit(0);
}

let files;
if (scope === 'files') {
  if (requested.length === 0) {
    console.error('files 模式至少需要一个 tests/*.test.mjs 路径');
    process.exit(2);
  }
  files = requested.map((entry) => {
    const normalized = path.normalize(entry);
    if (path.isAbsolute(entry) || normalized.startsWith('..') || !/^tests[\\/].+\.test\.mjs$/.test(entry)) {
      console.error(`拒绝非 tests/*.test.mjs 路径：${entry}`);
      process.exit(2);
    }
    return normalized;
  });
  if (new Set(files).size !== files.length) {
    console.error('同一测试文件重复出现');
    process.exit(2);
  }
} else if (Object.hasOwn(suites, scope)) {
  if (requested.length) {
    console.error('分组模式不接受额外路径；需要自选文件时使用 files');
    process.exit(2);
  }
  files = suites[scope].map((name) => path.join('tests', `${name}.test.mjs`));
} else {
  console.error(`未知分组：${scope}`);
  help();
  process.exit(2);
}

const missing = files.filter((file) => !existsSync(path.join(root, file)));
if (missing.length) {
  console.error(`测试文件不存在：\n${missing.join('\n')}`);
  process.exit(2);
}

console.log(`执行 ${files.length} 个测试文件（${scope}）：\n${files.join('\n')}`);
const result = spawnSync(process.execPath, ['--test', '--test-reporter=spec', ...files], {
  cwd: root,
  stdio: 'inherit',
});
if (result.error) {
  console.error(result.error.message);
  process.exit(1);
}
process.exit(result.status ?? 1);
