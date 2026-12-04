import {activeWarehouseRules} from './warehouse-configuration.mjs';
import {
  openingObligationKinds,
  openingObligationColumns,
  normalizeOpeningObligation,
  openingObligationChecks,
  previewOpeningObligations,
  commitOpeningObligations,
  requireOpeningObligationAccess
} from './opening-obligations.mjs';
import {
  copy,
  requireThat as check,
  cents,
  quantity,
  nextId,
  validDate,
  periodOf,
  assertPeriod,
  audit,
  notApprover
} from './core.mjs';
import {requireAccess, captureOwnership} from './authorization.mjs';
import {holdStock} from './inventory.mjs';
import {ruleAt} from './configuration.mjs';
import {estimateStockQty, existingProductionSource, openingReceiptLines} from './opening-receipts.mjs';
import {productionRoutes} from './production.mjs';
import {productionImportKinds, productionImportChecks, commitOpeningProduction} from './opening-production.mjs';
import {resolvePartnerReference} from './partner-identity.mjs';
import {
  migrationKinds,
  migrationColumns,
  normalizeMigrationRow,
  migrationChecks,
  requireMigrationReadiness
} from './migration-template.mjs'; // WP-FIX MIG-01 (§14.2, Q12)

export const importKinds = [
  '库存',
  '冻结',
  '应付',
  '暂估',
  '应收',
  '合同资产',
  '预付',
  '预收',
  '资产',
  '在建',
  ...productionImportKinds,
  ...openingObligationKinds,
  ...migrationKinds,
  '总账'
];
export const importColumns = [
  ['kind', '类型'],
  ['key', '原系统明细号'],
  ['item', '物料'],
  ['batch', '批号'],
  ['qty', '数量'],
  ['unit', '单位'],
  ['amount', '金额'],
  ['location', '库位'],
  ['owner', '货主'],
  ['quality', '质量状态'],
  ['customer', '客户'],
  ['supplier', '供应商'],
  ['date', '原业务日期'],
  ['due', '到期日'],
  ['account', '科目编码'],
  ['aux', '辅助项'],
  ['department', '部门'],
  ['project', '项目'],
  ['original', '资产原值'],
  ['depreciation', '累计折旧'],
  ['impairment', '减值准备'],
  ['months', '总折旧月数'],
  ['depreciatedMonths', '已折旧月数'],
  ['residual', '残值率'],
  ['stock', '库存明细号'],
  ['start', '冻结起点'],
  ['reason', '依据'],
  ['debit', '借方'],
  ['credit', '贷方'],
  ['expires', '有效期'],
  ['purpose', '用途'],
  ['currency', '币种'],
  ['expenseQty', '暂估已结转损益数量'],
  ['expenseAccount', '暂估损益承接科目'],
  ['workQty', '暂估生产材料数量'],
  ['material', '生产材料明细号'],
  ['order', '工单明细号'],
  ['route', '生产路线'],
  ['completedQty', '历史完工数量'],
  ['wipQty', '期初工序在制量'],
  ['usedQty', '期初实投量'],
  ['usedAmount', '实投材料成本'],
  ['element', '成本要素'],
  ['equipment', '设备'],
  ['plannedStart', '预约开始时间'],
  ['plannedEnd', '预约结束时间'],
  ...openingObligationColumns,
  ...migrationColumns
];
const title = Object.fromEntries(importColumns),
  mapping = Object.fromEntries(importColumns.map(([k, v]) => [v, k]));
export function parseImportCSV(text) {
  check(typeof text === 'string', '导入文件内容无效');
  text = text.replace(/^\uFEFF/, '');
  const table = [];
  let row = [],
    field = '',
    quoted = false,
    closed = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (c === '"') {
      if (quoted && text[i + 1] === '"') {
        field += '"';
        i++;
      } else if (quoted) {
        quoted = false;
        closed = true;
      } else {
        check(!field && !closed, 'CSV引号必须位于字段开头');
        quoted = true;
      }
    } else if (c === ',' && !quoted) {
      row.push(field);
      field = '';
      closed = false;
    } else if ((c === '\n' || c === '\r') && !quoted) {
      if (c === '\r' && text[i + 1] === '\n') i++;
      row.push(field);
      if (row.some(c => c.trim())) table.push(row);
      row = [];
      field = '';
      closed = false;
    } else {
      check(!closed || quoted, 'CSV闭合引号后缺少分隔符');
      field += c;
    }
  }
  check(!quoted, 'CSV引号未闭合');
  if (field || row.length) {
    row.push(field);
    if (row.some(c => c.trim())) table.push(row);
  }
  check(table.length >= 2, 'CSV至少需要表头和一行明细');
  const headers = table.shift().map(v => v.trim()),
    keys = headers.map(v => mapping[v] || v);
  check(new Set(keys).size === keys.length, 'CSV存在重复列');
  check(keys.includes('kind') && keys.includes('key'), 'CSV缺少类型或原系统明细号');
  check(
    keys.every(k => k in title),
    'CSV包含未定义的列：' + keys.filter(k => !(k in title)).join('、')
  );
  return table.map((r, index) => {
    check(r.length === keys.length, 'CSV第' + (index + 2) + '行列数与表头不一致');
    return Object.fromEntries(keys.map((k, i) => [k, r[i].trim()]));
  });
}
export function importCSV(rows) {
  const quote = v => '"' + String(v ?? '').replaceAll('"', '""') + '"';
  return (
    '\uFEFF' +
    [
      importColumns.map(([, v]) => quote(v)).join(','),
      ...rows.map(r => importColumns.map(([k]) => quote(r[k])).join(','))
    ].join('\r\n')
  );
}
const internalId = (job, r) => 'OPEN-' + encodeURIComponent(job.org) + '-' + r.kind + '-' + encodeURIComponent(r.key);
const identity = r => r.kind + '|' + r.key;
function rulesAt(s, job, type) {
  if (type === 'warehouse') return activeWarehouseRules(s, job.org, job.cutoff);
  return [...new Set(s.configuration.filter(c => c.type === type && c.org === job.org).map(c => c.key))]
    .map(key => ruleAt(s, type, key, job.cutoff, job.org))
    .filter(Boolean);
}
export function normalizeImportRow(s, job, raw) {
  if (openingObligationKinds.includes(raw.kind)) return normalizeOpeningObligation(s, job, raw);
  if (migrationKinds.includes(String(raw.kind || '').trim())) return normalizeMigrationRow(s, job, raw); // WP-FIX MIG-01: §14.2 master data, strains, in-flight PO/SO
  const r = {kind: String(raw.kind || '').trim(), key: String(raw.key || '').trim(), org: job.org},
    errors = [];
  const fail = (field, message) => errors.push({field, message}),
    need = key => {
      const v = String(raw[key] ?? '').trim();
      if (!v) fail(key, '请填写' + title[key]);
      r[key] = v;
      return v;
    };
  const number = (key, decimals = 2, optional = false) => {
    if (optional && (raw[key] == null || raw[key] === '')) {
      r[key] = 0;
      return 0;
    }
    const v = Number(raw[key]);
    if (
      raw[key] == null ||
      raw[key] === '' ||
      !Number.isFinite(v) ||
      v < 0 ||
      !(decimals === 0 ? /^\d+$/ : new RegExp('^\\d+(?:\\.\\d{1,' + decimals + '})?$')).test(String(raw[key]))
    ) {
      fail(key, title[key] + '须为非负数，最多' + decimals + '位小数');
      r[key] = 0;
      return 0;
    }
    try {
      r[key] = decimals === 2 ? cents(raw[key]) : decimals === 6 ? quantity(raw[key]) : v;
    } catch (e) {
      fail(key, e.message);
      r[key] = 0;
    }
    return r[key];
  };
  const date = (key, required = true) => {
    if (!required && !raw[key]) return;
    try {
      r[key] = validDate(raw[key]);
    } catch (e) {
      fail(key, e.message);
    }
  };
  if (!importKinds.includes(r.kind)) fail('kind', '请选择支持的期初类型');
  if (!r.key) fail('key', '请填写原系统明细号');
  if (raw.currency && raw.currency !== 'CNY') fail('currency', '此账簿期初使用CNY；外币须先提交批准的本位币折算明细');
  r.currency = 'CNY';
  if (r.kind === '工单') {
    need('item');
    need('department');
    need('route');
    need('unit');
    need('reason');
    date('date');
    number('qty', 6);
    number('completedQty', 6);
    number('wipQty', 6);
    if (r.unit !== 'kg') fail('unit', '期初工单数量须为基本单位kg');
    if (!r.qty || r.completedQty >= r.qty || r.wipQty > quantity(r.qty - r.completedQty))
      fail('qty', '未完工单计划数量须大于历史完工数量，且剩余计划量不得小于期初在制量');
    if (r.date && r.date > job.cutoff) fail('date', '原工单日期不能晚于期初截止日');
    const route = productionRoutes.find(o => o.key === r.route);
    if (!route) fail('route', '生产路线不存在');
    if (route?.needsEquipment) {
      need('equipment');
      need('plannedStart');
      need('plannedEnd');
      if (!s.equipment.some(e => e.id === r.equipment && (!e.org || e.org === job.org)))
        fail('equipment', '工单设备不存在或组织不符');
      for (const k of ['plannedStart', 'plannedEnd']) {
        if (!/^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}(?::\d{2})?$/.test(r[k]) || !Number.isFinite(Date.parse(r[k])))
          fail(k, '设备预约须为有效日期时间');
        else {
          try {
            validDate(r[k].slice(0, 10));
          } catch (e) {
            fail(k, e.message);
          }
          r[k] = r[k].replace('T', ' ').slice(0, 16);
        }
      }
      if (r.plannedEnd <= r.plannedStart) fail('plannedEnd', '设备预约结束须晚于开始');
    }
  } else if (r.kind === '生产材料') {
    need('order');
    need('department');
    need('item');
    need('batch');
    need('location');
    need('owner');
    need('quality');
    need('unit');
    need('account');
    need('reason');
    number('qty', 6);
    number('amount');
    number('usedQty', 6);
    number('usedAmount');
    if (
      !r.qty ||
      r.usedQty > r.qty ||
      r.usedAmount > r.amount ||
      (!r.usedQty && r.usedAmount) ||
      (r.usedQty === r.qty && r.usedAmount !== r.amount)
    )
      fail('usedQty', '生产材料领用、实投和成本不守恒');
    if (r.unit !== 'kg' || r.owner !== '本法人' || r.account !== '1403')
      fail('account', '生产材料须为本法人以基本单位kg核对的原材料1403');
    if (!['已放行', '让步放行'].includes(r.quality)) fail('quality', '期初生产材料须有有效放行依据');
    try {
      if (!rulesAt(s, job, 'warehouse').some(c => c.content.locations?.includes(r.location)))
        fail('location', '原领料库位在期初截止日无有效配置');
    } catch (e) {
      fail('location', e.message);
    }
    date('expires', false);
    if (raw.purpose) r.purpose = String(raw.purpose);
  } else if (r.kind === '在制费用') {
    need('order');
    need('department');
    need('element');
    need('reason');
    number('amount');
    if (!r.amount) fail('amount', '在制费用须大于零');
    if (!['直接人工', '制造费用', '能源', '其他加工费用'].includes(r.element))
      fail('element', '请选择直接人工、制造费用、能源或其他加工费用');
  } else if (r.kind === '库存') {
    need('item');
    need('batch');
    need('location');
    need('owner');
    need('quality');
    need('unit');
    need('account');
    number('qty', 6);
    number('amount');
    if (r.qty <= 0) fail('qty', '库存数量须大于零');
    if (r.unit !== 'kg') fail('unit', '库存期初须提供基本单位kg数量及已核对的换算依据');
    if (!['1403', '1405'].includes(r.account)) fail('account', '库存须使用原材料1403或库存商品1405科目');
    if (!['待检', '合格待放行', '已放行', '不合格', '让步放行'].includes(r.quality)) fail('quality', '质量状态无效');
    try {
      if (!rulesAt(s, job, 'warehouse').some(c => c.content.locations?.includes(r.location)))
        fail('location', '库位在期初截止日不存在、未生效或已停用');
    } catch (e) {
      fail('location', e.message);
    }
    for (const k of ['customer', 'purpose']) if (raw[k]) r[k] = String(raw[k]);
    date('expires', false);
  } else if (r.kind === '冻结') {
    need('stock');
    need('reason');
    number('start', 6);
    number('qty', 6);
    if (!r.qty) fail('qty', '冻结数量须大于零');
  } else if (['应付', '暂估', '应收', '合同资产', '预付', '预收'].includes(r.kind)) {
    need(['应付', '暂估', '预付'].includes(r.kind) ? 'supplier' : 'customer');
    number('amount');
    date('date');
    date('due', false);
    if (r.amount <= 0) fail('amount', '未清金额须大于零');
    if (r.date && r.date > job.cutoff) fail('date', '原业务日期不能晚于期初截止日');
    if (r.due && r.date && r.due < r.date) fail('due', '到期日不能早于原业务日期');
    if (r.kind === '暂估') {
      need('item');
      need('unit');
      need('reason');
      number('qty', 6);
      number('expenseQty', 6, true);
      number('workQty', 6, true);
      if (r.qty <= 0 || quantity(r.expenseQty + r.workQty) > r.qty)
        fail('qty', '未票基本数量须为正数且不小于生产材料与已结转损益数量合计');
      if (r.unit !== 'kg') fail('unit', '暂估须提供基本单位kg的未票数量');
      if (estimateStockQty(r) > 0) need('stock');
      if (r.workQty) need('material');
      if (r.expenseQty) {
        need('expenseAccount');
        if (!['6401', '6602'].includes(r.expenseAccount))
          fail('expenseAccount', '已结转损益部分须明确主营业务成本6401或管理费用6602演练去向');
      }
    }
    if (r.kind === '合同资产') need('reason');
  } else if (r.kind === '资产') {
    need('item');
    need('department');
    date('date');
    number('original');
    number('depreciation');
    number('impairment');
    number('months', 0);
    number('depreciatedMonths', 0);
    number('residual', 6);
    if (
      !r.months ||
      !Number.isInteger(r.months) ||
      !Number.isInteger(r.depreciatedMonths) ||
      r.depreciatedMonths > r.months
    )
      fail('months', '折旧月数或已折旧月数不合法');
    if (r.original <= 0 || r.depreciation + r.impairment > r.original || r.residual > 100)
      fail('original', '原值、累计额或残值率不合法');
    if (r.date && r.date > job.cutoff) fail('date', '资产可使用日期不能晚于期初截止日');
  } else if (r.kind === '在建') {
    need('item');
    need('department');
    number('amount');
    if (!r.amount) fail('amount', '在建余额须大于零');
  } else if (r.kind === '总账') {
    need('account');
    for (const key of ['aux', 'department', 'project']) r[key] = String(raw[key] || '');
    number('debit', 2, true);
    number('credit', 2, true);
    if (!(r.debit || r.credit) || (r.debit && r.credit)) fail('debit', '一行只能有借方或贷方正余额');
  }
  if (r.department)
    try {
      if (!rulesAt(s, job, 'department').some(c => c.content.name === r.department))
        fail('department', '部门在期初截止日不存在、未生效或已停用');
    } catch (e) {
      fail('department', e.message);
    }
  const partyField = r.supplier ? 'supplier' : r.customer ? 'customer' : null;
  if (partyField)
    try {
      const role = partyField === 'supplier' ? '供应商' : '客户',
        reference = resolvePartnerReference(s, {org: job.org, name: r[partyField], role});
      Object.assign(r, {
        partnerId: reference.partnerId,
        partnerRole: reference.role,
        partnerRoleVersion: reference.roleVersion,
        partnerNameSnapshot: reference.nameSnapshot,
        creditCodeSnapshot: reference.creditCodeSnapshot,
        partnerReferenceVersion: 1,
        partnerReference: copy(reference)
      });
    } catch (e) {
      fail(partyField, e.message);
    }
  const ledgerRole =
    r.kind === '总账' && ['220201', '220202', '1123'].includes(r.account)
      ? '供应商'
      : r.kind === '总账' && ['1122', '1131', '2203'].includes(r.account)
        ? '客户'
        : null;
  if (!partyField && ledgerRole && r.aux)
    try {
      const reference = resolvePartnerReference(s, {org: job.org, name: r.aux, role: ledgerRole});
      Object.assign(r, {
        partnerId: reference.partnerId,
        partnerRole: reference.role,
        partnerRoleVersion: reference.roleVersion,
        partnerNameSnapshot: reference.nameSnapshot,
        creditCodeSnapshot: reference.creditCodeSnapshot,
        partnerReferenceVersion: 1,
        partnerReference: copy(reference)
      });
    } catch (e) {
      fail('aux', e.message);
    }
  if (r.account)
    try {
      if (!ruleAt(s, 'account', r.account, job.cutoff, job.org)) fail('account', '科目不存在、未生效或已停用');
    } catch (e) {
      fail('account', e.message);
    }
  if (r.expenseAccount)
    try {
      if (!ruleAt(s, 'account', r.expenseAccount, job.cutoff, job.org))
        fail('expenseAccount', '承接科目在截止日无有效版本');
    } catch (e) {
      fail('expenseAccount', e.message);
    }
  return {row: r, errors};
}
const glKey = (account, aux = '', department = '', project = '') => [account, aux, department, project].join('|');
function expectedLedger(rows) {
  const map = new Map(),
    add = (a, n, aux = '', department = '', project = '') => {
      const key = glKey(a, aux, department, project);
      map.set(key, (map.get(key) || 0) + n);
    };
  for (const r of rows) {
    if (r.kind === '库存') add(r.account, r.amount, r.key);
    if (['生产材料', '在制费用'].includes(r.kind)) add('5001', r.amount, r.order, r.department);
    if (r.kind === '应付') add('220202', -r.amount, r.supplier);
    if (r.kind === '暂估') add('220201', -r.amount, r.supplier);
    if (r.kind === '应收') add('1122', r.amount, r.customer);
    if (r.kind === '合同资产') add('1131', r.amount, r.customer);
    if (r.kind === '预付') add('1123', r.amount, r.supplier);
    if (r.kind === '预收') add('2203', -r.amount, r.customer);
    if (r.kind === '资产') {
      add('1601', r.original, r.key, r.department);
      add('1602', -r.depreciation, r.key);
      add('1603', -r.impairment, r.key);
    }
    if (r.kind === '在建') add('1604', r.amount, r.key, r.department, r.key);
  }
  return map;
}
const controlled = new Set([
  '5001',
  '122101',
  '2202',
  '1403',
  '1405',
  '220201',
  '220202',
  '1122',
  '1131',
  '1123',
  '2203',
  '1601',
  '1602',
  '1603',
  '1604'
]);
function compare(s, job, rows, control) {
  const results = [],
    add = (kind, key, expected, actual, message) =>
      results.push({
        id: 'CHECK-' + results.length,
        kind,
        key,
        expected,
        actual,
        ok: expected === actual,
        message: expected === actual ? '一致' : message
      });
  for (const [label, items] of [
    ['导入明细', rows],
    ['独立核对明细', control]
  ]) {
    const seen = new Set();
    for (const r of items) {
      const key = identity(r);
      if (seen.has(key)) add('唯一性', label + ' ' + key, '唯一', '重复', '类型和原系统明细号重复');
      seen.add(key);
    }
  }
  const left = new Map(rows.map(r => [identity(r), r])),
    right = new Map(control.map(r => [identity(r), r]));
  for (const key of new Set([...left.keys(), ...right.keys()])) {
    const l = left.get(key),
      r = right.get(key);
    add(
      '来源对账',
      key,
      r ? JSON.stringify(r) : '无此明细',
      l ? JSON.stringify(l) : '缺少明细',
      '字段、批次/位置、客商、金额或累计额与独立核对资料不一致'
    );
  }
  const stock = new Map(rows.filter(r => r.kind === '库存').map(r => [r.key, r]));
  // Include committed job snapshots to protect data imported by earlier versions
  // which did not retain total-ledger provenance in importRows.
  const imported = new Set(
    [
      ...(s.importRows || []).filter(r => r.org === job.org),
      ...(s.importJobs || []).filter(j => j.org === job.org && j.status === '已导入').flatMap(j => j.lines)
    ].map(identity)
  );
  for (const r of rows) {
    if (r.kind === '冻结') {
      const b = stock.get(r.stock);
      add(
        '冻结范围',
        r.key,
        true,
        !!b && r.start >= 0 && quantity(r.start + r.qty) <= b.qty,
        '冻结须引用本作业库存明细且不超出范围'
      );
    }
    if (r.kind === '暂估' && estimateStockQty(r) > 0) {
      const b = stock.get(r.stock);
      add(
        '暂估来源',
        r.key,
        true,
        !!b && b.item === r.item && b.owner === '本法人' && estimateStockQty(r) <= b.qty,
        '未结转损益的暂估须引用同物料自有期初库存，关联数量不得超过该库存量'
      );
    }
    add('导入防重', identity(r), false, imported.has(identity(r)), '该原系统明细已导入，禁止重复增加期初');
  }
  const materialSources = new Map(rows.filter(r => r.kind === '生产材料').map(r => [r.key, {raw: r, existing: false}]));
  for (const r of rows.filter(r => r.kind === '暂估' && r.workQty)) {
    const found =
      materialSources.get(r.material) ||
      (() => {
        const p = existingProductionSource(s, job, r.material);
        return p && {...p, existing: true};
      })();
    add(
      '暂估生产来源',
      r.key,
      true,
      !!found && found.raw.item === r.item && found.raw.owner === '本法人' && r.workQty <= found.raw.qty,
      '生产材料部分须引用同组织、启用期间和物料的自有期初领料行，数量不得超原领用量'
    );
    if (found) materialSources.set(r.material, found);
  }
  for (const [key, source] of materialSources) {
    const previous = source.existing
      ? (s.openingReceipts || [])
          .flatMap(r => r.lines)
          .filter(l => l.materialLot === source.raw.importedId)
          .reduce((n, l) => n + (l.openingWorkQty || 0), 0)
      : 0;
    const current = rows.filter(r => r.kind === '暂估' && r.material === key).reduce((n, r) => n + (r.workQty || 0), 0);
    add(
      '暂估生产来源总量',
      key,
      true,
      quantity(previous + current) <= source.raw.qty,
      '多笔暂估关联的生产材料数量合计超过原领用量'
    );
  }
  for (const c of productionImportChecks(s, rows)) add('期初生产', c.key, true, c.ok, c.message);
  for (const c of openingObligationChecks(s, job, rows)) add('期初占用及未清', c.key, true, c.ok, c.message);
  for (const c of migrationChecks(s, job)) add('迁移模板与回退计划', c.key, true, c.ok, c.message); // WP-FIX MIG-01 (Q12)
  const gl = rows.filter(r => r.kind === '总账');
  add(
    '借贷平衡',
    '期初总账',
    0,
    gl.reduce((n, r) => n + r.debit - r.credit, 0),
    '期初总账借贷不平衡'
  );
  add('账簿完整', '总账行', true, gl.length > 0, '必须提供独立总账期初行，不能自动生成平衡数');
  for (const [key, b] of stock) {
    const n = quantity(
      rows.filter(r => r.kind === '暂估' && r.stock === key).reduce((n, r) => n + estimateStockQty(r), 0)
    );
    add('暂估来源总量', key, true, n <= b.qty, '多条暂估关联的在库数量合计超过期初库存量');
  }
  const expected = expectedLedger(rows),
    actual = new Map();
  for (const r of gl) {
    const key = glKey(r.account, r.aux, r.department, r.project);
    actual.set(key, (actual.get(key) || 0) + r.debit - r.credit);
  }
  for (const key of new Set([
    ...expected.keys(),
    ...[...actual.keys()].filter(k => [...controlled].some(parent => k.split('|')[0].startsWith(parent)))
  ]))
    add('子账与总账', key, expected.get(key) || 0, actual.get(key) || 0, '科目及辅助维度与子账期初不一致');
  return results;
}
export function inspectImport(s, job) {
  const rows = job.lines.map(r => normalizeImportRow(s, job, r)),
    reference = job.reference.map(r => normalizeImportRow(s, job, r));
  const errors = [
    ...rows.flatMap((r, i) => r.errors.map(e => ({...e, group: '导入明细', line: i + 1}))),
    ...reference.flatMap((r, i) => r.errors.map(e => ({...e, group: '核对明细', line: i + 1})))
  ];
  const checks = compare(
    s,
    job,
    rows.map(r => r.row),
    reference.map(r => r.row)
  );
  return {errors, checks, ok: errors.length === 0 && checks.every(r => r.ok), rows: rows.map(r => r.row)};
}
function commit(s, job, rows, user) {
  const date = job.period + '-01',
    ids = new Map(rows.map(r => [identity(r), internalId(job, r)]));
  for (const r of rows.filter(r => !['总账', '冻结', ...openingObligationKinds].includes(r.kind))) {
    const id = ids.get(identity(r)),
      source = id + '-SOURCE',
      record = {...copy(r), id: source, job: job.id, importedId: id, cutoff: job.cutoff};
    s.importRows.push(record);
    const partner = r.partnerId
      ? {
          partnerId: r.partnerId,
          partnerRole: r.partnerRole,
          partnerRoleVersion: r.partnerRoleVersion,
          partnerNameSnapshot: r.partnerNameSnapshot,
          creditCodeSnapshot: r.creditCodeSnapshot,
          partnerReferenceVersion: 1,
          partnerReference: copy(r.partnerReference)
        }
      : {};
    const common = {
      id,
      source,
      org: job.org,
      date,
      legacyDate: r.date,
      legacyKey: r.key,
      importJob: job.id,
      ...partner
    };
    if (r.kind === '库存') {
      const b = {
        ...common,
        item: r.item,
        batchNo: r.batch,
        qty: r.qty,
        unit: r.unit,
        cost: r.amount,
        location: r.location,
        owner: r.owner,
        quality: r.quality,
        customer: r.customer,
        purpose: r.purpose,
        expires: r.expires,
        account: r.account,
        freeze: 0
      };
      s.batches.push(b);
      s.openingStocks.push(copy(b));
    }
    if (r.kind === '应付')
      s.payables.push({
        ...common,
        supplier: r.supplier,
        amount: r.amount,
        open: r.amount,
        due: r.due,
        type: '期初未清'
      });
    if (r.kind === '暂估') {
      const receipt = source + '-RECEIPT',
        batch = ids.get('库存|' + r.stock),
        raw = rows.find(p => p.kind === '生产材料' && p.key === r.material),
        existing = r.workQty && !raw ? existingProductionSource(s, job, r.material) : undefined;
      const material = raw
        ? {
            batch: ids.get('生产材料|' + raw.key) + '-BATCH',
            lot: ids.get('生产材料|' + raw.key),
            order: ids.get('工单|' + raw.order)
          }
        : existing
          ? {batch: existing.batch, lot: existing.lot.id, order: existing.order}
          : undefined;
      s.openingReceipts.push({
        id: receipt,
        source,
        org: job.org,
        date,
        legacyDate: r.date,
        legacyKey: r.key,
        importJob: job.id,
        opening: true,
        evidence: r.reason,
        ...partner,
        fields: {供应商: r.supplier},
        lines: openingReceiptLines(s, job, r, {batch, material})
      });
      s.estimates.push({...common, source: receipt, supplier: r.supplier, amount: r.amount, open: r.amount});
    }
    if (['应收', '合同资产'].includes(r.kind))
      s.receivables.push({
        ...common,
        customer: r.customer,
        amount: r.amount,
        open: r.amount,
        due: r.due,
        condition: r.reason,
        version: 1,
        type: r.kind === '应收' ? '无条件应收' : '附条件合同资产',
        initialType: r.kind === '应收' ? '无条件应收' : '附条件合同资产'
      });
    if (r.kind === '预付') s.prepayments.push({...common, supplier: r.supplier, amount: r.amount, open: r.amount});
    if (r.kind === '预收')
      s.funds.push({
        ...common,
        customer: r.customer,
        amount: r.amount,
        allocated: 0,
        refunded: 0,
        status: '期初未清',
        version: 1
      });
    if (r.kind === '资产')
      s.assetCards.push({
        ...common,
        name: r.item,
        department: r.department,
        original: r.original,
        depreciation: r.depreciation,
        impairment: r.impairment,
        months: r.months,
        depreciatedMonths: r.depreciatedMonths,
        residual: r.residual,
        date: r.date,
        status: '在用',
        method: '直线法',
        version: 1,
        history: [],
        depreciationPeriods: [],
        acceptance: '期初已验收资产：' + r.key
      });
    if (r.kind === '在建')
      s.capitalProjects.push({
        ...common,
        name: r.item,
        department: r.department,
        amount: r.amount,
        open: r.amount,
        opening: true,
        events: []
      });
  }
  commitOpeningProduction(s, job, rows, ids, user);
  commitOpeningObligations(s, job, rows, user);
  for (const r of rows.filter(r => r.kind === '冻结')) {
    const b = s.batches.find(b => b.id === ids.get('库存|' + r.stock));
    holdStock(s, b, job.id, {id: internalId(job, r), start: r.start, qty: r.qty, reason: r.reason, kind: '期初冻结'});
    s.importRows.push({...r, id: internalId(job, r) + '-SOURCE', job: job.id, importedId: internalId(job, r)});
  }
  for (const r of rows.filter(r => r.kind === '总账')) {
    const rule = ruleAt(s, 'account', r.account, job.cutoff, job.org),
      account = rule.name;
    const aux = ['1403', '1405'].includes(r.account)
      ? ids.get('库存|' + r.aux)
      : ['1601', '1602', '1603'].includes(r.account)
        ? ids.get('资产|' + r.aux)
        : r.account === '1604'
          ? ids.get('在建|' + r.aux)
          : r.account === '5001'
            ? ids.get('工单|' + r.aux)
            : r.aux;
    const id = internalId(job, r),
      source = id + '-SOURCE';
    s.importRows.push({...copy(r), id: source, job: job.id, importedId: id, cutoff: job.cutoff});
    s.openingLedger.push({
      id,
      account,
      accountRule: rule.id,
      accountVersion: rule.version,
      debit: r.debit,
      credit: r.credit,
      aux,
      department: r.department,
      project: r.account === '1604' ? ids.get('在建|' + r.project) : r.project,
      org: job.org,
      source,
      importJob: job.id,
      legacyKey: r.key,
      period: job.period,
      ...(r.partnerId
        ? {
            partnerId: r.partnerId,
            partnerRole: r.partnerRole,
            partnerRoleVersion: r.partnerRoleVersion,
            partnerNameSnapshot: r.partnerNameSnapshot,
            creditCodeSnapshot: r.creditCodeSnapshot,
            partnerReferenceVersion: 1,
            partnerReference: copy(r.partnerReference)
          }
        : {})
    });
  }
  const doc = s.docs[job.legacyDocument];
  if (doc) {
    check(!doc.importJob, '该来源已经由其他作业导入');
    doc.status = '已完成';
    doc.execution = '已导入';
    doc.importJob = job.id;
    doc.version++;
    audit(s, doc.id, user, '执行导入', job.id + ' 已完成明细与总账核对');
  }
}
export function exportImport(state, id, user, original = false) {
  const s = copy(state),
    job = s.importJobs?.find(j => j.id === id);
  check(job, '导入作业不存在');
  user = requireAccess(s, user, 'export', job, 'MIG');
  const csv = importCSV(original ? job.originalLines : job.lines);
  audit(s, job.id, user, '导出期初明细', job.number + (original ? ' 原始明细' : ' 当前明细'));
  s.revision++;
  return {state: s, csv};
}
function retainProductionReferences(s, job) {
  const inputs = new Map((job.inputs || []).map(r => [r.batch, r]));
  for (const r of [...job.lines, ...job.reference, ...(job.originalLines || []), ...(job.originalReference || [])]) {
    if (r.kind !== '暂估' || !(Number(r.workQty) > 0)) continue;
    const source = existingProductionSource(s, job, String(r.material || '').trim());
    if (source) inputs.set(source.batch, {batch: source.batch, order: source.order});
  }
  job.inputs = [...inputs.values()];
}
export function importAction(state, action, payload, user) {
  const s = copy(state);
  const operation =
    action === 'approve' || action === 'reject'
      ? 'approve'
      : action === 'commit'
        ? 'execute'
        : action === 'create'
          ? 'create'
          : 'save';
  if (action === 'approve' && user.role === '系统管理员') check(false, '导入须由独立审核人批准');
  user = requireAccess(s, user, operation, null, 'MIG');
  let job = s.importJobs.find(j => j.id === payload.id);
  if (action === 'create') {
    check(['系统管理员', '经办员'].includes(user.role), '需要导入经办权限');
    check(payload.number?.trim(), '请填写导入批次号');
    const org = payload.org || s.organization,
      period = payload.period || s.openingPeriod;
    check(period === s.openingPeriod, '导入期间必须等于当前账簿启用期间');
    assertPeriod(s, period, true);
    const cutoff = validDate(payload.cutoff);
    check(
      cutoff ===
        new Date(Date.UTC(Number(period.slice(0, 4)), Number(period.slice(5, 7)) - 1, 0)).toISOString().slice(0, 10),
      '期初截止日必须为启用期间的前一日'
    );
    check(
      Array.isArray(payload.lines) && payload.lines.length > 0 && payload.lines.length <= 20000,
      '导入明细须为1至20000行'
    );
    check(Array.isArray(payload.reference), '请提供独立核对资料');
    const fingerprint = JSON.stringify({org, period, cutoff, lines: payload.lines, reference: payload.reference});
    const old = s.importJobs.find(j => j.number === payload.number && j.org === org);
    if (old) {
      check(old.fingerprint === fingerprint, '相同导入批次号对应不同内容');
      return s;
    }
    job = {
      id: nextId(s, 'IMPORT'),
      number: payload.number,
      org,
      period,
      cutoff,
      lines: copy(payload.lines),
      reference: copy(payload.reference),
      originalFiles: copy(payload.files || []),
      originalLines: copy(payload.lines),
      originalReference: copy(payload.reference),
      fingerprint,
      maker: user.id,
      status: '草稿',
      version: 1,
      cursor: 0,
      rowResults: [],
      history: [],
      legacyDocument: payload.legacyDocument
    };
    retainProductionReferences(s, job);
    requireAccess(s, user, operation, job, 'MIG');
    if (job.legacyDocument) {
      const d = s.docs[job.legacyDocument];
      check(d?.code === 'MIG' && d.org === org, '导入来源单据无效或组织不同');
      requireAccess(s, user, operation, d, 'MIG');
      check(d.status === '已批准', '迁移来源单须先提交并独立批准，不能由导入作业绕过来源审批');
      check(!d.importJob, '该来源已导入，不可再次建立入账作业');
      job.legacyDocumentVersion = d.version;
    }
    s.importJobs.push(job);
  } else {
    check(job, '导入作业不存在');
    retainProductionReferences(s, job);
    requireAccess(s, user, operation, job, 'MIG');
    check(payload.version === undefined || payload.version === job.version, '导入作业已改变，请刷新后核对');
    if (['submit', 'approve', 'commit'].includes(action) && job.status !== '已导入') requireMigrationReadiness(s, job); // WP-FIX MIG-01: template 待企业确认 or not implemented, rollback plan (Q12)
    if (action === 'correct') {
      check(
        ['系统管理员', '经办员'].includes(user.role) &&
          ['草稿', '校验中', '校验失败', '已校验', '已驳回'].includes(job.status),
        '当前作业不能修改，须先退回'
      );
      check(payload.reason?.trim(), '请填写修正依据');
      check(payload.group === 'lines' || payload.group === 'reference', '请选择导入或核对明细');
      const rows = job[payload.group];
      check(Number.isInteger(payload.index) && rows[payload.index], '修正行不存在');
      check(payload.row && typeof payload.row === 'object', '修正内容无效');
      job.history.push({
        action: '修正行',
        group: payload.group,
        index: payload.index,
        before: copy(rows[payload.index]),
        after: copy(payload.row),
        reason: payload.reason,
        user: user.id
      });
      rows[payload.index] = copy(payload.row);
      requireAccess(s, user, operation, job, 'MIG');
      job.status = '草稿';
      job.cursor = 0;
      job.rowResults = [];
      delete job.validation;
    } else if (action === 'reference' || action === 'replace') {
      check(
        ['系统管理员', '经办员'].includes(user.role) &&
          ['草稿', '校验中', '校验失败', '已校验', '已驳回'].includes(job.status),
        '当前作业不能更换资料'
      );
      check(
        Array.isArray(payload.rows) && payload.rows.length > 0 && payload.rows.length <= 20000,
        '替换明细须为1至20000行'
      );
      check(payload.reason?.trim(), '请填写资料更换依据');
      const group = action === 'reference' ? 'reference' : payload.group;
      check(['lines', 'reference'].includes(group), '请选择导入或核对明细');
      job.history.push({
        action: group === 'lines' ? '更换导入明细' : '更换核对资料',
        group,
        before: copy(job[group]),
        after: copy(payload.rows),
        reason: payload.reason,
        user: user.id
      });
      job[group] = copy(payload.rows);
      if (payload.file)
        (job.fileRevisions ||= []).push({...copy(payload.file), group, reason: payload.reason, user: user.id});
      job.status = '草稿';
      job.cursor = 0;
      job.rowResults = [];
      delete job.validation;
    } else if (action === 'validate') {
      check(
        ['系统管理员', '经办员'].includes(user.role) &&
          ['草稿', '校验中', '校验失败', '已校验', '已驳回'].includes(job.status),
        '当前作业不能重新校验'
      );
      if (job.status !== '校验中') {
        job.cursor = 0;
        job.rowResults = [];
      }
      const limit = Math.max(1, Math.min(1000, Math.floor(Number(payload.limit) || 200))),
        end = Math.min(job.lines.length, job.cursor + limit);
      for (let index = job.cursor; index < end; index++) {
        const result = normalizeImportRow(s, job, job.lines[index]);
        job.rowResults.push({index, ok: result.errors.length === 0, errors: result.errors});
      }
      job.cursor = end;
      job.status = '校验中';
      if (end === job.lines.length) {
        job.validation = inspectImport(s, job);
        job.status = job.validation.ok ? '已校验' : '校验失败';
        job.validatedAt = new Date().toISOString();
      }
    } else if (action === 'submit') {
      check(['系统管理员', '经办员'].includes(user.role) && job.status === '已校验', '先完成全部校验和明细对账');
      const validation = inspectImport(s, job);
      check(validation.ok, '当前来源或配置已改变，请重新校验');
      job.validation = validation;
      if (job.lines.some(r => openingObligationKinds.includes(r.kind)))
        job.obligationSnapshot = previewOpeningObligations(s, job, validation.rows).basis;
      job.approvalSnapshot = JSON.stringify({lines: job.lines, reference: job.reference});
      job.status = '待审核';
    } else if (action === 'approve' || action === 'reject') {
      check(user.role === '审核员' && user.id !== job.maker, '需要独立财务审核人');
      check(job.status === '待审核', '作业不在待审核状态');
      if (action === 'approve' && job.lines.some(r => openingObligationKinds.includes(r.kind))) {
        const current = inspectImport(s, job);
        check(
          current.ok && job.obligationSnapshot === previewOpeningObligations(s, job, current.rows).basis,
          '送审后原占用来源或余额版本已改变，请退回重新核对'
        );
      }
      if (action === 'reject') check(payload.reason?.trim(), '请填写驳回依据');
      job.status = action === 'approve' ? '已批准' : '已驳回';
      job.reviewer = user.id;
    } else if (action === 'commit') {
      check(user.role === '执行员', '需要导入执行权限');
      if (job.status === '已导入') return s;
      notApprover(job.reviewer, user);
      check(job.status === '已批准', '导入尚未独立批准');
      const source = job.legacyDocument && s.docs[job.legacyDocument];
      if (source) {
        check(source.status === '已批准', '迁移来源单不再处于已批准状态，不能执行导入');
        check(source.version === job.legacyDocumentVersion, '迁移来源单在建立作业后已改变，请重新建立并审核作业');
      }
      assertPeriod(s, job.period, true);
      check(job.period === s.openingPeriod, '账簿启用期间已改变，请重新核对');
      check(
        job.approvalSnapshot === JSON.stringify({lines: job.lines, reference: job.reference}),
        '送审后明细被改变，请重新审核'
      );
      const validation = inspectImport(s, job);
      check(validation.ok, '执行前校验未通过，请退回修正或处理重复来源');
      if (job.lines.some(r => openingObligationKinds.includes(r.kind)))
        check(
          job.obligationSnapshot === previewOpeningObligations(s, job, validation.rows).basis,
          '原占用来源或余额版本已改变，请退回重新核对'
        );
      commit(s, job, validation.rows, user);
      job.validation = validation;
      job.status = '已导入';
      job.executor = user.id;
      job.committedAt = new Date().toISOString();
    } else if (action === 'withdraw') {
      check(
        ['系统管理员', '经办员'].includes(user.role) && ['待审核', '已批准'].includes(job.status),
        '只能退回尚未导入的作业'
      );
      check(payload.reason?.trim(), '请填写退回依据');
      job.status = '草稿';
      job.cursor = 0;
      job.rowResults = [];
      delete job.validation;
      delete job.approvalSnapshot;
      delete job.reviewer;
    } else throw Error('不支持的导入作业操作');
  }
  retainProductionReferences(s, job);
  if (action === 'commit')
    for (const receipt of s.openingReceipts || [])
      if (receipt.importJob === job.id) requireAccess(s, user, operation, receipt, 'MIG');
  const obligationOwnership = requireOpeningObligationAccess(s, job, user, operation);
  const originalOwnership = captureOwnership(s, job);
  job.ownershipEvidence = {
    organizations: [...new Set([...originalOwnership.organizations, ...obligationOwnership.organizations])].sort(),
    warehouses: [...new Set([...originalOwnership.warehouses, ...obligationOwnership.warehouses])].sort()
  };
  requireAccess(s, user, operation, job, 'MIG');
  job.version++;
  job.history.push({action, user: user.id, time: new Date().toISOString(), reason: payload.reason});
  audit(
    s,
    job.id,
    user,
    {
      create: '建立期初导入作业',
      correct: '修正导入行',
      reference: '更换核对资料',
      replace: '更换导入资料',
      validate: '校验导入明细',
      submit: '提交期初导入',
      approve: '批准期初导入',
      reject: '驳回期初导入',
      commit: '提交完整期初账套增量',
      withdraw: '退回导入作业'
    }[action],
    job.number
  );
  s.revision++;
  return s;
}
