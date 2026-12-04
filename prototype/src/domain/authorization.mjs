import {countDocumentView, countBlindActor} from './count-read-model.mjs';
import {requireThat as check, copy} from './core.mjs';
import {assignmentUser, organizationScopeAllows} from './organization.mjs';

// F-AUTH-N03/N04: the system administrator never holds a business duty role or approval, payment or posting duties —
// neither when a grant is recorded nor when an older or directly written grant is resolved.
export const systemAdministrators = ['u5'];
export function administratorDuty(account, role, operations = []) {
  return (
    systemAdministrators.includes(account) &&
    (['审核员', '执行员', '记账员'].includes(role) ||
      operations.some(x => /付款|记账|过账|审核|批准|approve|post|全部/.test(String(x || ''))))
  );
}
export const permissionOperations = [
  ['read', '查询'],
  ['export', '导出'],
  ['create', '新建'],
  ['save', '保存'],
  ['submit', '提交'],
  ['approve', '审核'],
  ['execute', '执行'],
  ['post', '记账'],
  ['config', '配置维护']
];
export function resolveUser(s, user) {
  user = assignmentUser(s, user);
  const on = s.accessDate || '2026-09-30';
  const personnel = (s.configuration || [])
    .filter(
      r =>
        r.type === 'person' &&
        r.content.account === user.id &&
        r.status === '有效' &&
        r.effective <= on &&
        (!r.ended || on < r.ended)
    )
    .sort((a, b) => b.effective.localeCompare(a.effective) || b.version - a.version)[0];
  if (personnel) {
    user = {
      ...user,
      name: personnel.content.name,
      employee: personnel.key,
      department: personnel.content.department,
      personVersion: personnel.id
    };
    if (personnel.content.active === false) return {...user, expired: true, operations: []};
  }
  const rules = (s.configuration || [])
    .filter(
      r =>
        r.type === 'permission' &&
        r.content.user === user.id &&
        r.status === '有效' &&
        r.effective <= on &&
        !administratorDuty(user.id, r.content.role, r.content.operations || [])
    )
    .sort((a, b) => b.effective.localeCompare(a.effective) || b.version - a.version);
  const rule = rules[0];
  if (!rule) return user;
  const c = rule.content,
    expired = (c.until && c.until < on) || (rule.ended && rule.ended <= on);
  const scope =
    user.organizationScope && c.scope && !organizationScopeAllows(s, user.organizationScope, c.scope)
      ? '__DENIED_ORGANIZATION__'
      : (c.scope ?? user.organizationScope);
  return {
    ...user,
    role: c.role,
    scope,
    operations: expired ? [] : c.operations,
    modules: c.modules,
    warehouses: c.warehouses ?? user.warehouses,
    hiddenFields: c.hiddenFields || [],
    permissionVersion: rule.id,
    expired: !!expired
  };
}
export function operationAllowed(user, action) {
  if (user.expired) return false;
  if (!user.operations) return true;
  const label = permissionOperations.find(([key]) => key === action)?.[1];
  return user.operations.includes(action) || user.operations.includes(label) || user.operations.includes('全部');
}
export function moduleAllowed(user, code) {
  return (
    !user.expired &&
    (!user.modules?.length || ['HOME', 'COVERAGE', 'DASH'].includes(code) || user.modules.includes(code))
  );
}
export function warehouseAllowed(user, location) {
  return (
    !user.warehouses?.length || !location || user.warehouses.some(w => location === w || location.startsWith(w + ' '))
  );
}
function ownershipIndex(s) {
  const index = new Map([...s.batches, ...Object.values(s.docs)].map(r => [r.id, r]));
  for (const rows of Object.values(s))
    if (Array.isArray(rows)) for (const r of rows) if (r?.id && !index.has(r.id)) index.set(r.id, r);
  return index;
}
const locationKeys = ['仓库', '库位', '位置', '调出位置', '调入位置', '来源罐', '目标罐', '盘点范围'];
const referenceKeys = [
  'document',
  'source',
  'receipt',
  'shipment',
  'ship',
  'invoice',
  'invoiceId',
  'asset',
  'batch',
  'originBatch',
  'issue',
  'materialLot',
  'order',
  'destination',
  'aux',
  'prepayment',
  'payable',
  'receivable',
  'match',
  'fund',
  'instruction',
  'object',
  'event'
];
const childKeys = ['lines', 'inputs', 'outputs', 'allocations', 'inputResults', 'outputResults', 'impacts'];
function retainedImportRows(r) {
  if (!Array.isArray(r.originalLines)) return [];
  const list = value => (Array.isArray(value) ? value : value && typeof value === 'object' ? [value] : []);
  return [
    ...r.originalLines,
    ...list(r.reference),
    ...list(r.originalReference),
    ...(r.history || []).flatMap(h => [...list(h.before), ...list(h.after)])
  ];
}
function archivedEvent(r) {
  if (r.kind !== '接口未清' || typeof r.eventSnapshot !== 'string') return null;
  try {
    return JSON.parse(r.eventSnapshot);
  } catch {
    return null;
  }
}
const referencesOf = r => [...Object.values(r.fields || {}), ...referenceKeys.map(k => r[k])];
// Freeze only ownership evidence, not the authorization of the operator. Current
// permissions must still be checked after a restore removes source documents.
export function captureOwnership(s, record) {
  const index = ownershipIndex(s),
    seen = new Set(),
    organizations = new Set(),
    warehouses = new Set();
  function visit(r) {
    if (!r || typeof r !== 'object' || seen.has(r)) return;
    seen.add(r);
    if (r.org) organizations.add(r.org);
    if (r.location) warehouses.add(r.location);
    for (const k of locationKeys) if (r.fields?.[k]) warehouses.add(r.fields[k]);
    for (const org of r.ownershipEvidence?.organizations || []) organizations.add(org);
    for (const w of [...(r.ownershipEvidence?.warehouses || []), ...(r.dataScope?.warehouses || [])]) warehouses.add(w);
    visit(r.payload);
    visit(r.fact);
    visit(archivedEvent(r));
    for (const k of childKeys) for (const line of r[k] || []) visit(line);
    for (const line of retainedImportRows(r)) visit(line);
    for (const ref of referencesOf(r)) if (typeof ref === 'string') visit(index.get(ref));
  }
  visit(record);
  return {organizations: [...organizations].sort(), warehouses: [...warehouses].sort()};
}
export function recordAllowed(s, user, r, index = ownershipIndex(s)) {
  if (!r || user.expired) return false;
  const seen = new Set();
  function inspect(record) {
    if (seen.has(record)) return true;
    seen.add(record);
    if (
      (user.scope && record.org && !organizationScopeAllows(s, user.scope, record.org)) ||
      (record.location && !warehouseAllowed(user, record.location))
    )
      return false;
    if (record.ownershipEvidence) {
      if (user.scope && record.ownershipEvidence.organizations.some(org => org !== user.scope)) return false;
      if (!record.ownershipEvidence.warehouses.every(w => warehouseAllowed(user, w))) return false;
    }
    for (const key of locationKeys) {
      const location = record.fields?.[key];
      if (location && !warehouseAllowed(user, location)) return false;
    }
    if (record.dataScope && user.warehouses?.length) {
      if (!record.dataScope.warehouses?.length || !record.dataScope.warehouses.every(w => warehouseAllowed(user, w)))
        return false;
    }
    const references = referencesOf(record);
    const archived = archivedEvent(record);
    if (archived && typeof archived === 'object' && !inspect(archived)) return false;
    if (record.kind === '接口未清' && record.eventSnapshot && !archived && (user.scope || user.warehouses?.length))
      return false;
    if (record.payload && !inspect(record.payload)) return false;
    if (record.fact && !inspect(record.fact)) return false;
    for (const key of childKeys)
      for (const line of record[key] || record.payload?.[key] || []) {
        if (!inspect(line)) return false;
      }
    for (const line of retainedImportRows(record)) if (!inspect(line)) return false;
    for (const ref of references) {
      const target = typeof ref === 'string' && index.get(ref);
      if (target && !inspect(target)) return false;
    }
    return true;
  }
  return inspect(r);
}
export function requireAccess(s, user, action, record, code) {
  if (!['read', 'export'].includes(action) && code !== 'OPS')
    check(
      !(s.recoveryQueue || []).some(r => r.type === '实物及关联业务事实' && r.status !== '已承接'),
      '存在备份后的实物与关联业务事实，请先到运行与数据管理复核承接，再继续业务办理'
    );
  const targetCode = code || record?.code;
  const u = resolveUser(s, user),
    administrativeOperation =
      u.role === '系统管理员' &&
      u.operations?.includes('config') &&
      ['CFG', 'MIG', 'OPS', 'AUTH', 'EVENT'].includes(targetCode) &&
      ['create', 'save', 'submit', 'execute', 'config'].includes(action);
  check(
    operationAllowed(u, action) || administrativeOperation,
    '当前授权不允许' +
      (permissionOperations.find(([key]) => key === action)?.[1] || action) +
      (u.expired ? '：授权已到期或停用' : u.role === '系统管理员' ? '：系统管理员无该业务权限' : '')
  );
  if (targetCode) check(moduleAllowed(u, targetCode), '当前岗位没有该功能授权');
  if (targetCode === 'CLOSE' && !['read', 'export'].includes(action))
    check(!u.warehouses?.length, '月结申请、审核与执行需要完整组织账簿权限');
  if (record) check(recordAllowed(s, u, record), '不在授权组织或仓库范围');
  return u;
}
// Preserve authorized source records needed by subledgers and selectors even
// when their editing module is not granted. Routes and actions check modules
// separately; ownership is enforced recursively here and on every mutation.
export function visibleState(s, user) {
  user = resolveUser(s, user);
  const view = copy(s),
    index = ownershipIndex(s),
    allowed = r => recordAllowed(s, user, r, index);
  view.docs = Object.fromEntries(
    Object.entries(s.docs)
      .filter(([, r]) => allowed(r))
      .map(([id, d]) => [id, countDocumentView(s, d, user)])
  );
  for (const [key, value] of Object.entries(s))
    if (Array.isArray(value))
      view[key] = value.filter(r => {
        if (typeof r !== 'object' || r === null) return true;
        if (!allowed(r)) return false;
        const doc = s.docs[r.document || r.source];
        if (doc && !allowed(doc)) return false;
        const b = s.batches.find(b => b.id === r.batch);
        if (b && !allowed(b)) return false;
        return true;
      });
  view.events = view.events.map(event =>
    countBlindActor(s, s.docs[event.document], user)
      ? Object.fromEntries(
          ['id', 'document', 'code', 'org', 'user', 'action', 'time', 'version']
            .filter(k => event[k] !== undefined)
            .map(k => [k, event[k]])
        )
      : event
  );
  view.workOrders = Object.fromEntries(Object.entries(s.workOrders).filter(([id]) => view.docs[id]));
  if (user.role !== '系统管理员' || user.scope || user.warehouses?.length) {
    view.restoreArchives = [];
    view.restoreRuns = [];
  }
  return view;
}
