import {copy, nextId, requireThat as check} from './core.mjs';
import {organizationContext} from './organization.mjs';

const text = value => String(value ?? '').trim();
const roles = new Set(['供应商', '客户', '承运商']);
const supplierCodes = new Set(['SUP', 'SRC', 'PO', 'RCV', 'SET', 'PI', 'AP', 'PAY', 'OUT', 'ENV', 'FA']);
const customerCodes = new Set(['CUS', 'SO', 'SHIP', 'RET', 'SI', 'AR', 'CREDIT', 'CASH']);

export function normalizeCreditCode(value) {
  return text(value).toUpperCase().replace(/\s+/g, '');
}

export function partnerParty(document) {
  const fields = document?.fields || {};
  let role, name;
  if (document?.code === 'BP') {
    role = fields['角色标签'];
    name = fields['主体名称'];
  } else if (document?.code === 'CTR') {
    role = fields['合同方向'] === '销售' ? '客户' : '供应商';
    name = fields['客商'];
  } else if (document?.code === 'PRC') {
    role = '客户';
    name = fields['适用客户'];
  } else if (document?.code === 'SRC') {
    role = '供应商';
    name = fields['推荐供方'];
  } else if (supplierCodes.has(document?.code) || fields['供应商']) {
    role = '供应商';
    name = fields['供应商'] || fields['受托方'] || fields['接收方'];
  } else if (customerCodes.has(document?.code) || fields['客户']) {
    role = '客户';
    name = fields['客户'];
  }
  if (!roles.has(role) || !text(name) || !text(document?.org)) return null;
  return {org: document.org, role, name: text(name), creditCode: normalizeCreditCode(fields['信用代码'])};
}

const roleRows = (state, partnerId, role) =>
  (state.partnerRoles || [])
    .filter(row => row.partnerId === partnerId && row.role === role)
    .sort((a, b) => b.version - a.version);

export function preparePartnerIdentity(state, document) {
  if (document.code !== 'BP') return null;
  const party = partnerParty(document),
    creditCode = normalizeCreditCode(document.fields?.['信用代码']);
  check(party && creditCode, '客商主体、角色、组织和信用代码不能为空');
  const matches = (state.partners || []).filter(row => row.org === document.org && row.creditCode === creditCode);
  check(matches.length <= 1, '同一组织和信用代码存在多个客商主体，须先核对迁移问题');
  const partner = matches[0],
    partnerId = partner?.id || document.partnerId || `PARTNER:${document.id}`;
  check(!partner || !document.partnerId || document.partnerId === partner.id, '客商版本不能改挂到另一主体');
  const current = roleRows(state, partnerId, party.role)[0];
  const roleVersion = current?.source === document.id ? current.version : Number(current?.version || 0) + 1;
  Object.assign(document, {
    partnerId,
    partnerRole: party.role,
    partnerRoleVersion: roleVersion,
    partnerNameSnapshot: party.name,
    creditCodeSnapshot: creditCode,
    partnerReferenceVersion: 1
  });
  return {
    partnerId,
    role: party.role,
    roleVersion,
    nameSnapshot: party.name,
    creditCodeSnapshot: creditCode,
    org: document.org,
    source: document.id
  };
}

export function publishPartnerIdentity(state, document) {
  const reference = preparePartnerIdentity(state, document);
  let partner = (state.partners || []).find(row => row.id === reference.partnerId);
  if (!partner) {
    check(
      !(state.partners || []).some(row => row.org === document.org && row.creditCode === reference.creditCodeSnapshot),
      '该信用代码已有另一客商主体'
    );
    partner = {
      id: reference.partnerId || nextId(state, 'PARTNER'),
      org: document.org,
      creditCode: reference.creditCodeSnapshot,
      currentName: reference.nameSnapshot,
      status: '有效',
      version: 1,
      createdFrom: document.id,
      nameHistory: []
    };
    state.partners.push(partner);
  }
  check(
    partner.org === document.org && partner.creditCode === reference.creditCodeSnapshot,
    '客商身份与信用代码不一致'
  );
  if (partner.currentName !== reference.nameSnapshot) {
    partner.nameHistory.push({name: partner.currentName, until: document.date, source: document.id});
    partner.currentName = reference.nameSnapshot;
    partner.version++;
  }
  if (!partner.nameHistory.some(row => row.name === reference.nameSnapshot))
    partner.nameHistory.push({name: reference.nameSnapshot, effective: document.date, source: document.id});
  const current = roleRows(state, partner.id, reference.role)[0];
  if (!current || current.source !== document.id) {
    if (current && current.status === '有效') current.status = '已替代';
    state.partnerRoles.push({
      partnerId: partner.id,
      role: reference.role,
      version: reference.roleVersion,
      source: document.id,
      status: '有效',
      effective: document.date,
      nameSnapshot: reference.nameSnapshot,
      creditCodeSnapshot: reference.creditCodeSnapshot
    });
  }
  Object.assign(document, {
    partnerId: partner.id,
    partnerRole: reference.role,
    partnerRoleVersion: reference.roleVersion,
    partnerNameSnapshot: reference.nameSnapshot,
    creditCodeSnapshot: reference.creditCodeSnapshot,
    partnerReferenceVersion: 1
  });
  return copy(reference);
}

export function resolvePartnerReference(state, {org, name, role, partnerId, currentName = true} = {}) {
  check(text(org) && roles.has(role), '客商组织和角色不能为空');
  let candidates = (state.partners || []).filter(row => row.org === org && row.status !== '停用');
  if (partnerId) candidates = candidates.filter(row => row.id === partnerId);
  else if (text(name))
    candidates = candidates.filter(
      row =>
        row.currentName === text(name) ||
        (!currentName && (row.nameHistory || []).some(item => item.name === text(name)))
    );
  check(
    candidates.length === 1,
    candidates.length
      ? '同名客商存在多个稳定身份，请按客商 ID 选择'
      : '客商没有找到唯一有效对象（没有找到唯一有效的客商身份）'
  );
  const partner = candidates[0],
    roleVersion = roleRows(state, partner.id, role).find(row => row.status === '有效');
  check(roleVersion, `客商 ${partner.currentName} 没有有效的${role}角色资格（已停用或未生效）`);
  if (currentName) check(!name || partner.currentName === text(name), '该名称不是客商当前名称，请使用当前客商档案');
  return {
    partnerId: partner.id,
    role,
    roleVersion: roleVersion.version,
    nameSnapshot: partner.currentName,
    creditCodeSnapshot: partner.creditCode,
    org,
    source: roleVersion.source
  };
}

export function capturePartnerReference(state, document) {
  const party = partnerParty(document);
  if (!party) return null;
  if (document.code === 'BP') return preparePartnerIdentity(state, document);
  const current = document.partnerId && (state.partners || []).find(row => row.id === document.partnerId),
    editable = ['草稿', '已退回'].includes(document.status) && !document.snapshot;
  const partnerId = editable && current && current.currentName !== party.name ? undefined : document.partnerId;
  const reference = resolvePartnerReference(state, {...party, partnerId});
  Object.assign(document, {
    partnerId: reference.partnerId,
    partnerRole: reference.role,
    partnerRoleVersion: reference.roleVersion,
    partnerNameSnapshot: reference.nameSnapshot,
    creditCodeSnapshot: reference.creditCodeSnapshot,
    partnerReferenceVersion: 1,
    partnerReference: copy(reference)
  });
  return reference;
}

export function requirePartnerReference(state, document) {
  const party = partnerParty(document);
  if (!party) return null;
  const frozen = document.partnerReference || {
    partnerId: document.partnerId,
    role: document.partnerRole,
    roleVersion: document.partnerRoleVersion,
    nameSnapshot: document.partnerNameSnapshot,
    creditCodeSnapshot: document.creditCodeSnapshot,
    org: document.org
  };
  check(
    frozen.partnerId && frozen.role && frozen.roleVersion && frozen.nameSnapshot && frozen.creditCodeSnapshot,
    '业务单据缺少稳定客商身份快照'
  );
  check(
    party.role === frozen.role && party.name === frozen.nameSnapshot && document.org === frozen.org,
    '业务单据客商字段已偏离批准身份快照、批准内容或签约组织'
  );
  const partner = (state.partners || []).find(
    row => row.id === frozen.partnerId && row.org === frozen.org && row.creditCode === frozen.creditCodeSnapshot
  );
  check(partner && partner.status !== '停用', '客商稳定身份已停用或不存在');
  check(
    roleRows(state, partner.id, frozen.role).some(row => row.status === '有效'),
    '客商角色资格已停用'
  );
  return copy(frozen);
}

export function partnerReferenceSnapshot(document) {
  if (!document?.partnerId) return null;
  return {
    partnerId: document.partnerId,
    partnerRole: document.partnerRole,
    partnerRoleVersion: document.partnerRoleVersion,
    partnerNameSnapshot: document.partnerNameSnapshot,
    creditCodeSnapshot: document.creditCodeSnapshot,
    partnerReferenceVersion: 1,
    partnerReference: copy(document.partnerReference)
  };
}

export function copyPartnerReference(source, target) {
  const snapshot = partnerReferenceSnapshot(source);
  if (snapshot) Object.assign(target, snapshot);
  return target;
}

export function captureCustomerRestriction(state, document, name = document?.fields?.['限定客户']) {
  name = text(name);
  if (!name) {
    delete document.customerRestriction;
    return null;
  }
  const existing = document.customerRestriction?.partnerId;
  const reference = resolvePartnerReference(state, {org: document.org, name, role: '客户', partnerId: existing});
  document.customerRestriction = {
    partnerId: reference.partnerId,
    partnerRole: '客户',
    partnerRoleVersion: reference.roleVersion,
    partnerNameSnapshot: name,
    creditCodeSnapshot: reference.creditCodeSnapshot,
    org: reference.org,
    source: reference.source
  };
  return copy(document.customerRestriction);
}

export function requireCustomerRestriction(state, document, name = document?.fields?.['限定客户']) {
  name = text(name);
  if (!name) return null;
  const frozen = document.customerRestriction;
  check(
    frozen?.partnerId &&
      frozen.partnerRole === '客户' &&
      Number.isSafeInteger(frozen.partnerRoleVersion) &&
      frozen.partnerNameSnapshot &&
      frozen.creditCodeSnapshot,
    '限定客户缺少稳定身份快照'
  );
  check(name === frozen.partnerNameSnapshot && document.org === frozen.org, '限定客户字段已偏离稳定身份快照');
  const partner = (state.partners || []).find(
    row => row.id === frozen.partnerId && row.org === frozen.org && row.creditCode === frozen.creditCodeSnapshot
  );
  check(partner && partner.status !== '停用', '限定客户稳定身份已停用或不存在');
  check(
    roleRows(state, partner.id, '客户').some(row => row.status === '有效'),
    '限定客户角色资格已停用'
  );
  return copy(frozen);
}

export function copyCustomerRestriction(source, target) {
  if (source?.customerRestriction) target.customerRestriction = copy(source.customerRestriction);
  return target;
}
export function sameCustomerRestriction(
  left,
  right,
  {leftName = left?.customer, rightName = right?.fields?.['客户'] || right?.customer} = {}
) {
  const a = left?.customerRestriction,
    b = right?.customerRestriction || right;
  if (
    left?.customerIdentityStatus === '待核对' ||
    right?.customerIdentityStatus === '待核对' ||
    a?.customerIdentityStatus === '待核对' ||
    b?.customerIdentityStatus === '待核对'
  )
    return false;
  if (a?.partnerId && b?.partnerId)
    return (
      a.partnerId === b.partnerId &&
      (!leftName || leftName === a.partnerNameSnapshot) &&
      (!rightName || rightName === (b.partnerNameSnapshot || rightName))
    );
  if (Boolean(a?.partnerId) !== Boolean(b?.partnerId)) return false;
  return Boolean(text(leftName) && text(leftName) === text(rightName));
}

export function samePartnerReference(left, right, {leftName = '', rightName = ''} = {}) {
  const leftId = left?.partnerId || '',
    rightId = right?.partnerId || '';
  if (left?.partnerIdentityStatus === '待核对' || right?.partnerIdentityStatus === '待核对') return false;
  if (leftId && left?.partnerNameSnapshot && text(leftName) && text(leftName) !== text(left.partnerNameSnapshot))
    return false;
  if (rightId && right?.partnerNameSnapshot && text(rightName) && text(rightName) !== text(right.partnerNameSnapshot))
    return false;
  if (leftId && rightId) return leftId === rightId;
  if (Boolean(leftId) !== Boolean(rightId)) return false;
  return Boolean(text(leftName) && text(leftName) === text(rightName));
}

export function propagatePartnerReference(state, document) {
  if (!document.partnerId) return;
  const arrays = [
    'payables',
    'receivables',
    'funds',
    'prepayments',
    'invoices',
    'salesInvoices',
    'paymentInstructions',
    'contracts',
    'batches',
    'deliveries',
    'salesCredits',
    'purchaseCredits'
  ];
  for (const key of arrays)
    for (const row of state[key] || [])
      if (
        !row.partnerId &&
        row.org === document.org &&
        [row.source, row.document, row.order, row.receipt, row.shipment].includes(document.id)
      )
        copyPartnerReference(document, row);
}

export function deactivatePartnerRole(state, document, {on, reason} = {}) {
  if (document.code !== 'BP' || !document.partnerId) return;
  const row =
    roleRows(state, document.partnerId, document.partnerRole).find(item => item.source === document.id) ||
    roleRows(state, document.partnerId, document.partnerRole)[0];
  if (row) {
    row.status = '停用';
    row.ended = on;
    row.reason = reason;
  }
}

function issue(state, {sourceType, source, org, role, name, creditCode, reason}) {
  const id = ['PMI', sourceType, source, role || '', name || ''].join(':');
  if (!(state.partnerMigrationIssues || []).some(row => row.id === id))
    state.partnerMigrationIssues.push({
      id,
      sourceType,
      source,
      org,
      role,
      nameSnapshot: name || '',
      creditCodeSnapshot: creditCode || '',
      reason,
      status: '待核对'
    });
}

const effectivePartnerDocument = (state, document) =>
  document.status === '已完成' ||
  (state.published || []).some(row => row.code === 'BP' && row.source === document.id && row.status === '有效');
const byBusinessOrder = (a, b) =>
  String(a.date || '').localeCompare(String(b.date || '')) || String(a.id).localeCompare(String(b.id));

function migratePublishedPartner(state, document, {latestIdentityVersion = false} = {}) {
  const party = partnerParty(document),
    creditCode = normalizeCreditCode(document.fields?.['信用代码']);
  if (!party || !creditCode) {
    issue(state, {
      sourceType: 'document',
      source: document.id,
      org: document.org,
      role: party?.role,
      name: party?.name,
      creditCode,
      reason: '客商主数据缺少组织、角色、名称或信用代码'
    });
    return;
  }
  const byCredit = state.partners.filter(row => row.org === document.org && row.creditCode === creditCode);
  const byId = document.partnerId ? state.partners.filter(row => row.id === document.partnerId) : [];
  if (
    byCredit.length > 1 ||
    byId.length > 1 ||
    (byCredit.length === 1 && byId.length === 1 && byCredit[0] !== byId[0]) ||
    (document.partnerId && byCredit.length === 1 && byCredit[0].id !== document.partnerId)
  ) {
    issue(state, {
      sourceType: 'document',
      source: document.id,
      org: document.org,
      role: party.role,
      name: party.name,
      creditCode,
      reason: '客商稳定 ID 与组织信用代码存在矛盾映射'
    });
    return;
  }
  let partner = byCredit[0] || byId[0];
  if ((partner && partner.org !== document.org) || (partner && partner.creditCode !== creditCode)) {
    issue(state, {
      sourceType: 'document',
      source: document.id,
      org: document.org,
      role: party.role,
      name: party.name,
      creditCode,
      reason: '客商稳定 ID 指向另一组织或信用代码'
    });
    return;
  }
  if (!partner) {
    partner = {
      id: document.partnerId || `PARTNER:${document.id}`,
      org: document.org,
      creditCode,
      currentName: party.name,
      status: '有效',
      version: 1,
      createdFrom: document.id,
      nameHistory: []
    };
    state.partners.push(partner);
  }
  partner.nameHistory ||= [];
  if (latestIdentityVersion && partner.currentName !== party.name) {
    if (partner.currentName && !partner.nameHistory.some(row => row.name === partner.currentName))
      partner.nameHistory.push({name: partner.currentName, until: document.date, source: document.id});
    partner.currentName = party.name;
    partner.version = Math.max(1, Number(partner.version || 1) + 1);
  }
  if (!partner.nameHistory.some(row => row.name === party.name))
    partner.nameHistory.push({name: party.name, effective: document.date, source: document.id});
  let role = roleRows(state, partner.id, party.role).find(row => row.source === document.id);
  if (!role) {
    const previous = roleRows(state, partner.id, party.role).find(row => row.status === '有效');
    if (previous) previous.status = '已替代';
    const version = Math.max(0, ...roleRows(state, partner.id, party.role).map(row => Number(row.version || 0))) + 1;
    role = {
      partnerId: partner.id,
      role: party.role,
      version,
      source: document.id,
      status: document.deactivated ? '停用' : '有效',
      effective: document.date,
      nameSnapshot: party.name,
      creditCodeSnapshot: creditCode
    };
    state.partnerRoles.push(role);
  }
  Object.assign(document, {
    partnerId: partner.id,
    partnerRole: party.role,
    partnerRoleVersion: role.version,
    partnerNameSnapshot: party.name,
    creditCodeSnapshot: creditCode,
    partnerReferenceVersion: 1
  });
  for (const published of (state.published || []).filter(row => row.code === 'BP' && row.source === document.id))
    Object.assign(published, partnerReferenceSnapshot(document));
}

export function migratePartnerIdentity(state) {
  state.partners ||= [];
  state.partnerRoles ||= [];
  state.partnerMigrationIssues ||= [];
  state.creditLimitsByPartner ||= {};
  const bpDocs = Object.values(state.docs || {})
    .filter(row => row.code === 'BP')
    .sort(byBusinessOrder);
  const effective = bpDocs.filter(row => effectivePartnerDocument(state, row)),
    latestByIdentity = new Map();
  for (const document of effective) {
    const creditCode = normalizeCreditCode(document.fields?.['信用代码']);
    if (document.org && creditCode) latestByIdentity.set(`${document.org}\u0000${creditCode}`, document.id);
  }
  for (const document of effective)
    migratePublishedPartner(state, document, {
      latestIdentityVersion:
        latestByIdentity.get(`${document.org}\u0000${normalizeCreditCode(document.fields?.['信用代码'])}`) ===
        document.id
    });
  for (const document of bpDocs.filter(row => !effectivePartnerDocument(state, row))) {
    const party = partnerParty(document),
      creditCode = normalizeCreditCode(document.fields?.['信用代码']);
    if (!party || !creditCode) {
      issue(state, {
        sourceType: 'document',
        source: document.id,
        org: document.org,
        role: party?.role,
        name: party?.name,
        creditCode,
        reason: '客商草稿缺少组织、角色、名称或信用代码'
      });
      continue;
    }
    const matches = state.partners.filter(row => row.org === document.org && row.creditCode === creditCode);
    if (matches.length > 1)
      issue(state, {
        sourceType: 'document',
        source: document.id,
        org: document.org,
        role: party.role,
        name: party.name,
        creditCode,
        reason: '同一组织和信用代码存在多个主体'
      });
    else if (!matches.length)
      issue(state, {
        sourceType: 'document',
        source: document.id,
        org: document.org,
        role: party.role,
        name: party.name,
        creditCode,
        reason: '未发布草稿不能建立客商主体'
      });
  }
  const attach = (record, sourceType, source) => {
    if (!record) return;
    const party = partnerParty(record);
    if (!party) return;
    if (record.partnerId) {
      const partner = state.partners.find(row => row.id === record.partnerId && row.org === party.org);
      const claimedRole = record.partnerRole || party.role,
        rows = partner ? roleRows(state, partner.id, claimedRole) : [];
      const role =
        record.partnerRoleVersion === undefined ? rows[0] : rows.find(row => row.version === record.partnerRoleVersion);
      const claimedName = text(record.partnerNameSnapshot || party.name),
        ownedName =
          partner &&
          (partner.currentName === claimedName || (partner.nameHistory || []).some(row => row.name === claimedName));
      const reference = record.partnerReference,
        roleVersion = record.partnerRoleVersion ?? role?.version,
        creditCode = normalizeCreditCode(record.creditCodeSnapshot || partner?.creditCode);
      const referenceValid =
        !reference ||
        (reference.partnerId === partner?.id &&
          reference.role === claimedRole &&
          reference.roleVersion === roleVersion &&
          reference.nameSnapshot === claimedName &&
          normalizeCreditCode(reference.creditCodeSnapshot) === creditCode &&
          reference.org === party.org);
      const consistent =
        partner &&
        claimedRole === party.role &&
        role &&
        creditCode === partner.creditCode &&
        claimedName === party.name &&
        ownedName &&
        referenceValid;
      if (consistent) {
        delete record.partnerIdentityStatus;
        Object.assign(record, {
          partnerRole: claimedRole,
          partnerRoleVersion: role.version,
          partnerNameSnapshot: claimedName,
          creditCodeSnapshot: partner.creditCode,
          partnerReferenceVersion: 1,
          partnerReference: {
            partnerId: partner.id,
            role: claimedRole,
            roleVersion: role.version,
            nameSnapshot: claimedName,
            creditCodeSnapshot: partner.creditCode,
            org: party.org,
            source: role.source
          }
        });
        return;
      }
      record.partnerIdentityStatus = '待核对';
      issue(state, {
        sourceType,
        source,
        org: party.org,
        role: party.role,
        name: party.name,
        creditCode: record.creditCodeSnapshot,
        reason: '记录中的客商稳定 ID 或角色版本无法核对'
      });
      return;
    }
    let matches = (state.partners || []).filter(
      row =>
        row.org === party.org &&
        (row.currentName === party.name || (row.nameHistory || []).some(item => item.name === party.name))
    );
    const qualified = matches.filter(partner => roleRows(state, partner.id, party.role).length);
    if (qualified.length === 1) {
      const rows = roleRows(state, qualified[0].id, party.role),
        dated = rows.filter(row => !record.date || !row.effective || row.effective <= record.date),
        role = dated[0] || rows.at(-1);
      delete record.partnerIdentityStatus;
      Object.assign(record, {
        partnerId: qualified[0].id,
        partnerRole: party.role,
        partnerRoleVersion: role.version,
        partnerNameSnapshot: party.name,
        creditCodeSnapshot: qualified[0].creditCode,
        partnerReferenceVersion: 1,
        partnerReference: {
          partnerId: qualified[0].id,
          role: party.role,
          roleVersion: role.version,
          nameSnapshot: party.name,
          creditCodeSnapshot: qualified[0].creditCode,
          org: party.org,
          source: role.source
        }
      });
    } else {
      record.partnerIdentityStatus = '待核对';
      issue(state, {
        sourceType,
        source,
        org: party.org,
        role: party.role,
        name: party.name,
        reason: qualified.length ? '同名对应多个客商主体，禁止自动绑定' : '没有可核对的客商主体或角色'
      });
    }
  };
  const documents = Object.values(state.docs || {});
  // Old derived documents (for example AR created from SHIP) may not repeat the party
  // display field. Their source document is the authoritative identity link.
  // WP-FIX AUD-1-data-integrity-7 (STATE-01): a cancelled or voided document is closed; loading never adds identity metadata to it.
  const closed = document => ['已取消', '已作废'].includes(document.status);
  for (const document of documents) {
    if (document.code === 'BP' || closed(document)) continue;
    const source = state.docs?.[document.source];
    if (!partnerParty(document) && source?.partnerId) copyPartnerReference(source, document);
    else attach(document, 'document', document.id);
  }
  const migrateRestriction = (record, sourceType, source, name, org) => {
    name = text(name);
    if (!name) return;
    const probe = {code: 'CUS', org, date: record.date, fields: {客户: name}};
    attach(probe, sourceType, source);
    if (probe.partnerId && probe.partnerIdentityStatus !== '待核对') {
      delete record.customerIdentityStatus;
      record.customerRestriction = {
        partnerId: probe.partnerId,
        partnerRole: '客户',
        partnerRoleVersion: probe.partnerRoleVersion,
        partnerNameSnapshot: name,
        creditCodeSnapshot: probe.creditCodeSnapshot,
        org,
        source: probe.partnerReference?.source
      };
    } else record.customerIdentityStatus = '待核对';
  };
  for (const document of Object.values(state.docs || {}))
    if (!closed(document))
      migrateRestriction(
        document,
        'documentCustomerRestriction',
        document.id,
        document.fields?.['限定客户'],
        document.org
      );
  for (const batch of state.batches || [])
    migrateRestriction(batch, 'batchCustomerRestriction', batch.id, batch.customer, batch.org);
  for (const published of state.published || []) {
    if (published.code === 'BP' || published.partnerId) continue;
    const source = state.docs?.[published.source];
    if (source?.partnerId) copyPartnerReference(source, published);
    else attach(published, 'published', published.source);
  }
  for (const [key, roleField, nameField] of [
    ['payables', '供应商', 'supplier'],
    ['estimates', '供应商', 'supplier'],
    ['receivables', '客户', 'customer'],
    ['funds', '客户', 'customer'],
    ['prepayments', '供应商', 'supplier']
  ])
    for (const row of state[key] || []) {
      const name = text(row[nameField]);
      if (!name) continue;
      const probe = {...row, code: roleField === '供应商' ? 'AP' : 'AR', org: row.org, fields: {[roleField]: name}};
      attach(probe, key, row.id || row.source);
      if (probe.partnerId && probe.partnerIdentityStatus !== '待核对') {
        delete row.partnerIdentityStatus;
        Object.assign(row, partnerReferenceSnapshot(probe));
      } else if (probe.partnerIdentityStatus) row.partnerIdentityStatus = probe.partnerIdentityStatus;
    }
  // Historical transaction rows inherit only from their exact source document. This
  // preserves the original snapshot and avoids guessing by a mutable display name.
  for (const key of [
    'deliveries',
    'salesInvoices',
    'invoices',
    'paymentInstructions',
    'contracts',
    'batches',
    'salesCredits',
    'purchaseCredits'
  ])
    for (const row of state[key] || []) {
      if (row.partnerId) continue;
      const sourceIds = [row.source, row.document, row.order, row.receipt, row.shipment].filter(Boolean),
        source = sourceIds.map(id => state.docs?.[id]).find(document => document?.partnerId);
      if (source) copyPartnerReference(source, row);
    }
  // WP-FIX AUD-2-sales-finance-cost-3 (v1.0 §11.2, SAL-06): the name key is migrated to a partner-only limit only for a
  // save from before SAL-06. Once the partner has any limit (entity-keyed admission, or a limit migrated earlier), the name
  // key that admissions still write is display only, so a reload never carries one legal entity's limit to another.
  for (const [name, amount] of Object.entries(state.creditLimits || {})) {
    const matches = state.partners.filter(
      row => row.currentName === name || (row.nameHistory || []).some(item => item.name === name)
    );
    if (matches.length === 1) {
      if (
        !Object.keys(state.creditLimitsByPartner).some(
          key => key === matches[0].id || key.startsWith(matches[0].id + '@')
        )
      )
        state.creditLimitsByPartner[matches[0].id] = amount;
    } else
      issue(state, {
        sourceType: 'creditLimit',
        source: 'creditLimit:' + name,
        org: state.organization,
        role: '客户',
        name,
        reason: matches.length ? '信用额度名称对应多个客商主体，禁止自动迁移' : '信用额度名称没有可核对的客商主体'
      });
  }
  return state;
}

// WP-FIX SAL-06 (v1.0 §11.2: the credit ledger is keyed by legal entity and partner): a customer admission records its
// limit for the legal entity of its organization (`partnerId@legalEntity`). Limits recorded before this rule keep their
// partner-only key and apply only where no entity limit exists; an admission of another entity never overwrites them.
export function creditLimitKey(state, org, partnerId) {
  return `${partnerId}@${organizationContext(state, org)?.legalEntity || org}`;
}
export function recordCreditLimit(state, document, amount) {
  state.creditLimits ||= {};
  state.creditLimitsByPartner ||= {};
  state.creditLimits[document.fields['客户']] = amount;
  if (document.partnerId) state.creditLimitsByPartner[creditLimitKey(state, document.org, document.partnerId)] = amount;
}
export function creditLimitFor(state, documentOrCustomer) {
  const partnerId = typeof documentOrCustomer === 'object' ? documentOrCustomer.partnerId : null,
    name = typeof documentOrCustomer === 'string' ? documentOrCustomer : documentOrCustomer?.fields?.['客户'];
  const entityKey =
    partnerId && documentOrCustomer.org ? creditLimitKey(state, documentOrCustomer.org, partnerId) : null;
  if (entityKey && state.creditLimitsByPartner?.[entityKey] !== undefined)
    return state.creditLimitsByPartner[entityKey];
  // WP-FIX AUD-1-sales-finance-cost-4 (v1.0 §11.2, SAL-06): a known partner never falls back to the name key. An admission
  // still writes that key (display and old saves), so reading it would carry one legal entity's limit to an entity without
  // its own admission. A partner-only limit recorded before SAL-06 (migrated) still applies where no entity limit exists.
  if (partnerId) return state.creditLimitsByPartner?.[partnerId] ?? 0;
  return partnerId && state.creditLimitsByPartner?.[partnerId] !== undefined
    ? state.creditLimitsByPartner[partnerId]
    : (state.creditLimits?.[name] ?? 0);
}
