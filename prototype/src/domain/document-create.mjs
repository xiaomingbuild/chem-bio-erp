import {markComplianceContract} from './compliance-configuration.mjs';
import {initializeProductionCost} from './production-count.mjs';
import {initializeCountBlind} from './count-read-model.mjs';
import {markProductionRouteContract, previewProductionRoute} from './production-route.mjs';
import {saveResourcePreview} from './resource-references.mjs';
import {saveMaterialReferencePreview} from './material-coding.mjs';
import {saveCleaningPreview} from './cleaning-standard.mjs';
import {markPartnerTradeContract} from './partner-trade-scope.mjs';
import {markCommercialConfigurationContract} from './commercial-configuration.mjs';
import {copyPartnerReference} from './partner-identity.mjs';
import {copyBudgetReference} from './budget.mjs';
// Shared existing helpers extracted without rule or state-schema changes.
import {clone} from './context.mjs';
import {currentAccountVersion} from './document-model.mjs';
import {defaultPurchaseLocation} from './document-model.mjs';
import {effectiveUser} from './context.mjs';
import {ensure} from './context.mjs';
import {initializeResearch} from './research.mjs';
import {log} from './context.mjs';
import {makeDoc} from './document-model.mjs';
import {org} from './context.mjs';
import {requireAccess} from './authorization.mjs';
import {users} from './context.mjs';
import {inspectionDefinition} from './quality.mjs';

export function create(state, modules, code, user, idDate) {
  user = effectiveUser(state, user);
  const s = clone(state),
    m = modules.find(m2 => m2.code === code);
  ensure(m, '功能不存在');
  ensure(
    user.role === '经办员' || (user.role === '系统管理员' && ['AUTH', 'MIG', 'EVENT'].includes(code)),
    '当前用户没有新增权限'
  );
  user = requireAccess(s, user, 'create', {org: s.organization}, code);
  const d = makeDoc(s, m, user, true, idDate);
  d.org = s.organization || user.scope || org;
  // WP-FIX MD-03 (§1.3, Q01/Q02): a new material master is not filed under any class; use, market, quality template and
  // base unit come from the class the user selects (no default 食品配料 / 食品级 / kg).
  if (code === 'MD') {
    d.masterContractVersion = 1;
    for (const key of ['存货分类', '用途', '目标市场', '质量模板', '基本单位', '产品族']) d.fields[key] = '';
  }
  // WP-FIX AUD-1-master-org-integration-10 (MD-03, §3.3 MD01, §7.1): a new material master or production plan names no product
  // until the user enters or selects one (no default 生物多糖A).
  if (code === 'MD' || code === 'PLAN') d.fields['产品'] = '';
  if (code === 'BP') {
    d.partnerTradeContractVersion = 1;
    d.partnerTradeScope = {contractVersion: 1, version: 1, previous: null, rows: []};
  }
  if (code === 'RM') {
    d.resourceContractVersion = 1;
    d.resourceIdentity = d.id;
    d.resourceVersion = 1;
  }
  if (['PLAN', 'EQ', 'RCV', 'SHIP', 'TANK'].includes(code)) {
    d.resourceReferenceContractVersion = 1;
    d.resourceFitContractVersion = 1;
  }
  if (['PLAN', 'EQ', 'EXEC'].includes(code)) d.cleaningContractVersion = 1;
  if (code === 'MRB') d.containmentContractVersion = 1;
  if (code === 'QC') d.inspectionPlanContractVersion = 1;
  if (code === 'ALLOC') {
    d.allocationBasisContractVersion = 1;
    s.documentContractRegistry ??= {};
    s.documentContractRegistry.allocationBasis ??= {};
    s.documentContractRegistry.allocationBasis[d.id] = 1;
  }
  if (['PR', 'PO', 'SO', 'PLAN'].includes(code)) d.masterReferenceContractVersion = 1;
  if (['SRC', 'CTR', 'PO', 'SO', 'SHIP'].includes(code)) d.partnerTradeContractVersion = 1;
  if (['PR', 'PO'].includes(code))
    d.lines = d.lines.map(line => ({...line, location: defaultPurchaseLocation(s, d.org, d.date)}));
  if (code === 'CLOSE') {
    const period = s.openingPeriod || '2026-09';
    d.fields['期间'] = period;
    d.date = new Date(Date.UTC(Number(period.slice(0, 4)), Number(period.slice(5, 7)), 0)).toISOString().slice(0, 10);
  }
  initializeCountBlind(s, d);
  initializeProductionCost(s, d, user);
  s.docs[d.id] = d;
  markProductionRouteContract(s, d, user);
  markComplianceContract(s, d, user);
  markPartnerTradeContract(s, d, user);
  markCommercialConfigurationContract(s, d, user);
  if (code === 'RD') initializeResearch(s);
  log(s, d, user, '新建', '创建草稿');
  s.revision++;
  return {s, id: d.id};
}

// WP-FIX QA-09: an inspection derived for a batch lists the tests of the standard that applies to that batch's product,
// market and customer instead of one default line; results stay empty until the laboratory records them.
function inspectionTemplateLines(s, d) {
  const b = (s.batches || []).find(row => row.id === d.fields['批次']);
  if (!b) return;
  let definition;
  try {
    definition = inspectionDefinition(s, d);
  } catch {
    return;
  }
  d.lines = definition.tests.map((t, i) =>
    t.resultType === '定性'
      ? {
          id: 'L' + (i + 1),
          item: t.item,
          method: t.method,
          unit: t.unit || '',
          resultType: '定性',
          expected: t.expected,
          result: null
        }
      : {id: 'L' + (i + 1), item: t.item, method: t.method, low: t.low, high: t.high, unit: t.unit, result: null}
  );
}
const derivedCommercialKeys = [
  '供应商',
  '客户',
  '客商',
  '推荐供方',
  '付款条件',
  '承诺交期',
  '交期',
  '质价条款',
  '交付说明',
  '适用客户',
  '签署证据',
  '结算方式',
  '保障方式'
];
export function derived(s, modules, parent, target, fields = {}, lines) {
  const m = modules.find(m2 => m2.code === target),
    d = makeDoc(s, m, users[0]);
  d.source = parent.id;
  if (['PLAN', 'EQ', 'RCV', 'SHIP', 'TANK'].includes(target)) {
    d.resourceReferenceContractVersion = 1;
    d.resourceFitContractVersion = 1;
  }
  if (['PLAN', 'EQ', 'EXEC'].includes(target)) d.cleaningContractVersion = 1;
  if (target === 'QC') d.inspectionPlanContractVersion = 1;
  if (target === 'ALLOC') {
    d.allocationBasisContractVersion = 1;
    s.documentContractRegistry ??= {};
    s.documentContractRegistry.allocationBasis ??= {};
    s.documentContractRegistry.allocationBasis[d.id] = 1;
  }
  if (['PR', 'PO', 'SO', 'PLAN'].includes(target)) d.masterReferenceContractVersion = 1;
  if (['SRC', 'CTR', 'PO', 'SO'].includes(target) || (target === 'SHIP' && parent.partnerTradeContractVersion === 1))
    d.partnerTradeContractVersion = 1;
  if (target === 'AP') {
    d.fields['发票号'] = '';
    d.fields['到期日'] = '';
  }
  if (target === 'REL') {
    d.fields['批记录'] = '';
    d.fields['偏差结案'] = '';
    d.lines = d.lines.map(line => ({...line, evidence: '', pass: false}));
  }
  if (target === 'QC' && fields['批次']) {
    Object.assign(d.fields, {
      '检验结果来源': 'LIMS结果引用（原型记录）',
      '样品编号': '',
      'LIMS检验单号': '',
      '取样人': '',
      '取样时间': '',
      '检验人': '',
      '检验完成时间': '',
      '报告附件': '',
      '报告版本': '',
      '定级结果': '',
      '留样编号': '',
      '原始证据': '',
      '批次有效期': ''
    });
    d.lines = d.lines.map(line => ({...line, result: null}));
    d.sourceBatch = fields['批次'];
    d.sourceItem =
      s.batches.find(batch => batch.id === fields['批次'])?.item ||
      (s.arrivals || []).find(row => row.id === fields['批次'])?.item ||
      '';
  }
  // WP-FIX AUD-1-data-integrity-6 (STATE-03, §12.4): a derived document numbered in a later period than its source is dated
  // on the business date that gave its number period; the source date is kept as a reference. In the source's own period, or
  // without a business date, it keeps the source date as before.
  d.sourceDate = parent.date;
  d.date = s.accessDate && s.accessDate.slice(0, 7) > String(parent.date).slice(0, 7) ? s.accessDate : parent.date;
  if (s.accessDate && Object.hasOwn(d.fields, '期间')) d.fields['期间'] = d.date.slice(0, 7);
  // WP-FIX AUD-1-ui-e2e-2/-8 (§7.1, Q08/Q10, UI-05 QL02): a derived document takes its parties, commercial terms and
  // evidence only from the source (fields) or from the user; code defaults (first supplier/customer, 月结30日, 质价条款,
  // 交付说明, 2026-10-01, 业务记录已核对) are not carried into the draft.
  for (const [k, v] of Object.entries(d.fields))
    if (v === '业务记录已核对' || (['PO', 'SO', 'CTR'].includes(target) && derivedCommercialKeys.includes(k)))
      d.fields[k] = '';
  d.fields = {...d.fields, ...fields};
  // The payment term of an order or contract may come from configuration: when exactly one published 付款条件 record
  // (paymentTerm; SIM-labelled in the demo) applies to the organisation on the document date, it is proposed with its record.
  if (
    ['PO', 'SO', 'CTR'].includes(target) &&
    Object.hasOwn(d.fields, '付款条件') &&
    !String(d.fields['付款条件'] || '').trim()
  ) {
    const terms = (s.configuration || []).filter(
      r =>
        r.type === 'paymentTerm' &&
        r.status === '有效' &&
        (!r.org || r.org === parent.org) &&
        (!r.effective || r.effective <= d.date) &&
        (!r.ended || d.date < r.ended)
    );
    if (terms.length === 1) {
      d.fields['付款条件'] = terms[0].key;
      d.paymentTermSource = {id: terms[0].id, version: terms[0].version, key: terms[0].key};
    }
  }
  if (target === 'PO' && !Object.hasOwn(fields, '承诺交期') && !String(d.fields['承诺交期'] || '').trim())
    d.fields['承诺交期'] =
      (lines || [])
        .map(l => l.due)
        .filter(Boolean)
        .sort()
        .at(-1) || '';
  if (target === 'QC') {
    const inspected = (s.batches || []).find(row => row.id === d.fields['批次']);
    if (Number(inspected?.reportVersion) && !d.fields['报告版本'])
      d.fields['报告版本'] = Number(inspected.reportVersion) + 1;
  }
  d.org = parent.org;
  copyPartnerReference(parent, d);
  copyBudgetReference(parent, d);
  if (target === 'PAY' && d.fields['供应商']) {
    const current = currentAccountVersion(s, d.org, d.fields['供应商'], d.partnerId);
    if (current) d.fields['账户版本'] = current;
  }
  if (lines) d.lines = clone(lines);
  else if (target === 'QC') inspectionTemplateLines(s, d); // WP-FIX QA-09 (§8.2 QC-01): items follow the applicable template
  if (target === 'PR')
    d.lines = d.lines.map(line => ({...line, location: line.location || defaultPurchaseLocation(s, d.org, d.date)}));
  d.sourceLines = d.lines.map(l => ({source: parent.id, line: l.sourceLine || l.id, qty: Number(l.qty || 0)}));
  saveMaterialReferencePreview(s, d);
  saveResourcePreview(s, d);
  saveCleaningPreview(s, d);
  initializeCountBlind(s, d);
  initializeProductionCost(s, d, users[0]);
  s.docs[d.id] = d;
  markProductionRouteContract(s, d, users[0]);
  markComplianceContract(s, d, users[0]);
  if (target !== 'SHIP' || parent.partnerTradeContractVersion === 1) markPartnerTradeContract(s, d, users[0]);
  markCommercialConfigurationContract(s, d, users[0]);
  if (['SEED', 'EXEC', 'FIN', 'OUT'].includes(target) && parent.routeSnapshot) {
    const route = previewProductionRoute(s, d);
    if (route) d.routeSnapshot = route;
  }
  return d;
}
