import {copy, requireThat as check, nextId, validDate, audit} from './core.mjs';

const businessRoles = new Set(['经办员', '审核员', '执行员', '记账员']);
const businessOperations = ['read', 'export', 'create', 'save', 'submit', 'approve', 'execute', 'post', 'config'];
export const secondaryOrganization = '示例化工生物 · 二工厂';

export function initializeOrganizationModel(state) {
  state.organizationUnits ??= [];
  state.roleTemplates ??= [];
  state.organizationAssignments ??= [];
  if (!state.organizationUnits.length) {
    const units = [
      ['LEGAL-A', '法人', '示例化工生物科技有限公司', null, null],
      ['BOOK-A', '账簿', '示例化工生物主账簿', 'LEGAL-A', null],
      ['FACTORY-A', '工厂', '一工厂', 'BOOK-A', state.organization],
      ['WH-A-RM', '仓库', '原料库', 'FACTORY-A', state.organization],
      ['WH-A-FG', '仓库', '成品库', 'FACTORY-A', state.organization],
      ['DEPT-A-FERMENT', '部门', '发酵车间', 'FACTORY-A', state.organization],
      ['COST-A-FERMENT', '成本中心', '制造中心', 'DEPT-A-FERMENT', state.organization],
      ['LEGAL-B', '法人', '示例化工生物供应链有限公司', null, null],
      ['BOOK-B', '账簿', '示例化工生物供应链账簿', 'LEGAL-B', null],
      ['FACTORY-B', '工厂', '二工厂', 'BOOK-B', secondaryOrganization],
      ['WH-B-RM', '仓库', '二工厂原料库', 'FACTORY-B', secondaryOrganization],
      ['DEPT-B-SUPPLY', '部门', '供应链部', 'FACTORY-B', secondaryOrganization],
      ['COST-B-SUPPLY', '成本中心', '供应链中心', 'DEPT-B-SUPPLY', secondaryOrganization]
    ];
    state.organizationUnits = units.map(([id, type, name, parent, org]) => ({
      id,
      type,
      name,
      parent,
      org,
      status: '有效',
      effective: '2026-01-01'
    }));
  }
  if (!state.roleTemplates.length)
    state.roleTemplates = [
      {id: 'ROLE-MAKER', name: '业务经办', role: '经办员', operations: copy(businessOperations)},
      {id: 'ROLE-REVIEWER', name: '独立审核', role: '审核员', operations: copy(businessOperations)},
      {id: 'ROLE-EXECUTOR', name: '业务执行', role: '执行员', operations: copy(businessOperations)},
      {id: 'ROLE-POSTER', name: '财务记账', role: '记账员', operations: copy(businessOperations)},
      {id: 'ROLE-ADMIN', name: '系统管理', role: '系统管理员', operations: ['read', 'export', 'config']}
    ];
  if (!state.organizationAssignments.length)
    state.organizationAssignments = [
      ['ASSIGN-u1', 'u1', 'ROLE-MAKER'],
      ['ASSIGN-u2', 'u2', 'ROLE-REVIEWER'],
      ['ASSIGN-u3', 'u3', 'ROLE-EXECUTOR'],
      ['ASSIGN-u4', 'u4', 'ROLE-POSTER'],
      ['ASSIGN-u5', 'u5', 'ROLE-ADMIN']
    ].map(([id, account, template]) => ({
      id,
      account,
      template,
      legalEntity: 'LEGAL-A',
      book: 'BOOK-A',
      factory: 'FACTORY-A',
      warehouses: [],
      effective: '2026-01-01',
      status: '有效'
    }));
  return state;
}

export function organizationContext(state, org) {
  const factory = (state.organizationUnits || []).find(row => row.type === '工厂' && row.org === org);
  if (!factory) return null;
  const book = state.organizationUnits.find(row => row.id === factory.parent),
    legalEntity = state.organizationUnits.find(row => row.id === book?.parent);
  return {legalEntity: legalEntity?.id, book: book?.id, factory: factory.id, org};
}
function descendantOf(state, unitId, scopeId) {
  let row = state.organizationUnits.find(item => item.id === unitId),
    seen = new Set();
  while (row && !seen.has(row.id)) {
    if (row.id === scopeId) return true;
    seen.add(row.id);
    row = state.organizationUnits.find(item => item.id === row.parent);
  }
  return false;
}
export function organizationScopeAllows(state, scope, recordOrg) {
  if (!scope) return true;
  if (scope === recordOrg) return true;
  const context = organizationContext(state, recordOrg);
  return (
    !!context &&
    [context.legalEntity, context.book, context.factory].some(id => id === scope || descendantOf(state, id, scope))
  );
}
export function assignmentUser(state, user) {
  const scopeExplicit = user.scopeExplicit ?? user.scope !== undefined,
    booksExplicit = user.booksExplicit ?? user.books !== undefined;
  const assignments = state.organizationAssignments || [];
  if (!assignments.some(row => row.account === user.id)) return user;
  const on = state.accessDate || '2026-09-30',
    active = assignments.filter(
      row => row.account === user.id && row.status === '有效' && row.effective <= on && (!row.ended || on < row.ended)
    );
  const assignment = user.assignmentId
    ? active.find(row => row.id === user.assignmentId)
    : active.length === 1
      ? active[0]
      : null;
  if (!assignment) return {...user, expired: true, operations: [], assignmentRequired: active.length > 1};
  const template = state.roleTemplates.find(row => row.id === assignment.template);
  check(template, '岗位模板不存在');
  const factory = state.organizationUnits.find(row => row.id === assignment.factory),
    administrator = template.role === '系统管理员';
  let warehouses = (assignment.warehouses || [])
    .map(id => state.organizationUnits.find(row => row.id === id)?.name)
    .filter(Boolean);
  if (user.warehouses?.length)
    warehouses = warehouses.length
      ? user.warehouses.filter(name => warehouses.some(allowed => name === allowed || name.startsWith(allowed + ' ')))
      : copy(user.warehouses);
  const assignedScope = factory?.org || assignment.legalEntity,
    scope = administrator
      ? user.scope
      : user.scope
        ? organizationScopeAllows(state, assignedScope, user.scope)
          ? user.scope
          : '__DENIED_ORGANIZATION__'
        : assignedScope;
  return {
    ...user,
    role: template.role,
    operations: user.operations ? copy(user.operations) : copy(template.operations),
    scope,
    scopeExplicit,
    booksExplicit,
    organizationScope: administrator ? undefined : assignedScope,
    legalEntities: administrator ? [] : [assignment.legalEntity],
    books: administrator ? [] : [assignment.book],
    factories: administrator ? [] : [assignment.factory],
    warehouses: administrator ? copy(user.warehouses || []) : warehouses,
    assignmentId: assignment.id
  };
}

export function organizationAction(state, action, payload, user) {
  const s = initializeOrganizationModel(copy(state));
  check(user.id === 'u5' && user.role === '系统管理员', '需要系统管理员维护组织岗位');
  let source;
  if (action === 'assign') {
    const template = s.roleTemplates.find(row => row.id === payload.template),
      legal = s.organizationUnits.find(row => row.id === payload.legalEntity && row.type === '法人'),
      book = s.organizationUnits.find(row => row.id === payload.book && row.type === '账簿'),
      factory = s.organizationUnits.find(row => row.id === payload.factory && row.type === '工厂');
    check(template && legal && book && factory, '请选择有效法人、账簿、工厂和岗位模板');
    check(book.parent === legal.id && factory.parent === book.id, '组织层级不一致');
    check(
      payload.account !== 'u5' || !businessRoles.has(template.role),
      '系统管理员不能取得业务审批、付款、执行或记账职责'
    );
    validDate(payload.effective);
    if (payload.ended) validDate(payload.ended);
    check(!payload.ended || payload.ended > payload.effective, '授权失效日须晚于生效日');
    const warehouses = payload.warehouses || [];
    check(
      warehouses.every(id =>
        s.organizationUnits.some(row => row.id === id && row.type === '仓库' && descendantOf(s, row.id, factory.id))
      ),
      '仓库范围不属于所选工厂'
    );
    source = nextId(s, 'ORGASSIGN');
    s.organizationAssignments.push({
      id: source,
      account: payload.account,
      template: template.id,
      legalEntity: legal.id,
      book: book.id,
      factory: factory.id,
      warehouses: copy(warehouses),
      effective: payload.effective,
      ended: payload.ended || null,
      status: '有效',
      evidence: String(payload.evidence || '').trim()
    });
    check(s.organizationAssignments.at(-1).evidence, '请填写授权依据');
  } else if (action === 'revoke') {
    const row = s.organizationAssignments.find(item => item.id === payload.id);
    check(row && row.status === '有效', '组织岗位授权不存在或已失效');
    validDate(payload.date);
    check(payload.date >= row.effective, '撤销日期不能早于生效日期');
    row.ended = payload.date;
    row.status = '已撤销';
    row.revokeReason = String(payload.reason || '').trim();
    check(row.revokeReason, '请填写撤销依据');
    source = row.id;
  } else throw Error('组织岗位操作类型无效');
  audit(s, source, user, action === 'assign' ? '授予组织岗位' : '撤销组织岗位', payload.evidence || payload.reason);
  s.revision++;
  return s;
}

export function sameLegalEntity(state, leftOrg, rightOrg) {
  const left = organizationContext(state, leftOrg),
    right = organizationContext(state, rightOrg);
  return !!left && !!right && left.legalEntity === right.legalEntity;
}

// UX-FLOW-01: cost centers a document of this organization may reference on the given business date.
export function costCenterOptions(state, org, date) {
  return (state.organizationUnits || [])
    .filter(
      row =>
        row.type === '成本中心' &&
        row.status === '有效' &&
        row.org === org &&
        (!row.effective || !date || row.effective <= date)
    )
    .map(row => row.name);
}
