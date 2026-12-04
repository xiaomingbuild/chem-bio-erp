import {
  copy,
  requireThat as check,
  cents,
  nextId,
  audit,
  notApprover,
  docApprovers,
  lineAmount as exchangedAmount,
  quantity
} from './core.mjs';
import {requireAccess} from './authorization.mjs';
import {ruleAt, physicalQuantity} from './configuration-rules.mjs';
import {orderQuantityLimit} from './order-balance.mjs';

const activeStatus = new Set(['已批准', '已完成']);
const text = value => String(value ?? '').trim();
const lineAmount = line => cents(Number(line.qty || 0) * Number(line.price || 0));
// WP-FIX PUR-02 (§12.5 FA-01; enterprise parameter Q11): every budget amount — request occupancy, order commitment,
// invoice actual — is measured on one basis: tax-inclusive or tax-exclusive as the published `budgetBasis` record
// says, always in CNY (foreign lines converted at the document's rate). There is no code default: a missing record,
// or one marked 待企业确认, stops new budget versions and bindings. A version freezes the basis it was created on.
export const budgetBasisPending = '待企业确认';
export function budgetBasisRule(state, org, on) {
  const rule = ruleAt(state, 'budgetBasis', 'default', on, org);
  check(rule, '项目预算口径（含税／不含税）未发布，待企业确认（Q11）；不能办理项目预算');
  const taxBasis = text(rule.content?.taxBasis);
  check(taxBasis !== budgetBasisPending, '项目预算口径（含税／不含税）待企业确认（Q11），不能办理项目预算');
  check(['含税', '不含税'].includes(taxBasis), '项目预算口径须为含税或不含税（Q11）');
  return {rule: rule.id, version: rule.version, taxBasis, currency: 'CNY'};
}
const versionBasis = (state, version) => version.basis || budgetBasisRule(state, version.org, version.effective);
function documentRate(document) {
  const currency = text(document.fields?.['币种']) || 'CNY',
    rate = currency === 'CNY' ? 1 : Number(document.fields?.['汇率']);
  check(Number.isFinite(rate) && rate > 0, '外币单据须填写有效汇率，项目预算按人民币计量');
  return rate;
}
// One order or request line on the budget basis: CNY net, plus the line's tax rate when the basis is tax-inclusive
// (the same rounding as supplier invoice registration).
function basisLine(line, rate, basis, qty = Number(line.qty || 0)) {
  const net = exchangedAmount(qty, Number(line.price || 0), rate);
  return basis.taxBasis === '含税' ? net + exchangedAmount(net / 100, Number(line.tax || 0) / 100) : net;
}
const matchValue = (row, basis) =>
  basis.taxBasis === '含税' ? Number(row.gross ?? Number(row.net || 0) + Number(row.tax || 0)) : Number(row.net || 0);

export function initializeBudgetState(state) {
  state.budgetVersions ??= [];
  state.budgetEvents ??= [];
  state.budgetAdjustments ??= [];
  state.budgetRequests ??= {};
  return state;
}

function scope(user, org) {
  check(!user.scope || user.scope === org, '不在项目预算组织权限范围');
}
function versionById(s, id) {
  const row = s.budgetVersions.find(item => item.id === id);
  check(row, '项目预算版本不存在');
  return row;
}
function lineById(version, id) {
  const row = version.lines.find(item => item.id === id);
  check(row, '项目预算行不存在');
  return row;
}
function versionLineage(s, version) {
  const rows = [];
  let current = version,
    seen = new Set();
  while (current && !seen.has(current.id)) {
    rows.push(current);
    seen.add(current.id);
    current = current.previous ? s.budgetVersions.find(row => row.id === current.previous) : null;
  }
  return rows;
}
function currentRevision(s, version) {
  const versions = new Set(versionLineage(s, version).map(row => row.id));
  return (
    1 +
    (s.budgetEvents || []).filter(row => versions.has(row.budgetVersion)).length +
    (s.budgetAdjustments || []).filter(row => versions.has(row.budgetVersion) && row.status === '已批准').length
  );
}
function approvedAdjustment(s, version, line) {
  return s.budgetAdjustments
    .filter(row => row.budgetVersion === version.id && row.line === line.id && row.status === '已批准')
    .reduce((sum, row) => sum + row.amount, 0);
}
function bucketTotal(s, version, line, bucket) {
  const versions = new Set(versionLineage(s, version).map(row => row.id));
  return s.budgetEvents
    .filter(row => versions.has(row.budgetVersion) && row.line === line.id && row.bucket === bucket)
    .reduce((sum, row) => sum + row.amount, 0);
}

export function budgetBalance(state, versionId, lineId) {
  const s = initializeBudgetState(state),
    version = versionById(s, versionId),
    line = lineById(version, lineId);
  const approved = line.amount,
    adjustment = approvedAdjustment(s, version, line),
    occupied = bucketTotal(s, version, line, '占用'),
    committed = bucketTotal(s, version, line, '承诺'),
    actual = bucketTotal(s, version, line, '实际');
  return {
    budgetVersion: version.id,
    project: version.project,
    line: line.id,
    category: line.category,
    approved,
    adjustment,
    occupied,
    committed,
    actual,
    available: approved + adjustment - occupied - committed - actual,
    revision: currentRevision(s, version)
  };
}

function requestOnce(s, requestId, fingerprint) {
  check(text(requestId), '预算操作须提供唯一请求标识');
  const prior = s.budgetRequests[requestId];
  if (prior) {
    check(prior.fingerprint === fingerprint, '相同预算操作标识对应不同内容');
    return prior.result;
  }
  return null;
}
function remember(s, requestId, fingerprint, result) {
  s.budgetRequests[requestId] = {fingerprint, result};
}
function documentAmount(document, basis) {
  check(basis, '项目预算口径缺失（Q11）');
  if (document.code === 'FA') return cents(document.fields['资产原值'] || document.fields['预算'] || 0);
  const rate = documentRate(document);
  if (document.code === 'AP') {
    if (!(document.lines || []).length) return cents(document.fields['发票金额'] || 0);
    return document.lines.reduce((sum, line) => {
      const net = exchangedAmount(Number(line.qty || 0), Number(line.price || 0), rate) - cents(line.discount || 0);
      return sum + (basis.taxBasis === '含税' ? net + exchangedAmount(net / 100, Number(line.tax || 0) / 100) : net);
    }, 0);
  }
  return document.lines.reduce((sum, line) => sum + basisLine(line, rate, basis), 0);
}
function budgetEvent(s, {version, line, bucket, amount, source, kind, requestId, user, evidence, document, order}) {
  check(Number.isInteger(amount) && amount !== 0, '预算台账金额须为非零整数分');
  const fingerprint = JSON.stringify({
      version: version.id,
      line: line.id,
      bucket,
      amount,
      source,
      kind,
      evidence: text(evidence)
    }),
    prior = requestOnce(s, requestId, fingerprint);
  if (prior) return s.budgetEvents.find(row => row.id === prior);
  const row = {
    id: nextId(s, 'BUDGETEVENT'),
    requestId,
    budgetVersion: version.id,
    project: version.project,
    line: line.id,
    bucket,
    amount,
    source,
    document: document || source,
    ...(order ? {order} : {}),
    kind,
    evidence: text(evidence),
    org: version.org,
    by: user.id,
    date: s.accessDate || version.effective
  };
  s.budgetEvents.push(row);
  remember(s, requestId, fingerprint, row.id);
  return row;
}

export function budgetAction(state, action, payload, user) {
  const s = initializeBudgetState(copy(state));
  let source;
  const target =
    action === 'createVersion'
      ? {org: payload.org || s.organization}
      : action === 'bindDocument'
        ? s.docs[payload.document]
        : action === 'approveVersion'
          ? versionById(s, payload.id)
          : action === 'requestAdjustment'
            ? versionById(s, payload.budgetVersion)
            : s.budgetAdjustments.find(row => row.id === payload.id);
  user = requireAccess(
    s,
    user,
    ['approveVersion', 'approveAdjustment'].includes(action) ? 'approve' : 'create',
    target
  );
  if (action === 'createVersion') {
    check(user.role === '经办员', '需要项目预算经办权限');
    const org = payload.org || s.organization;
    scope(user, org);
    check(text(payload.project) && text(payload.name) && text(payload.effective), '请填写项目、版本名称和生效日期');
    const lines = (payload.lines || []).map((row, index) => ({
      id: text(row.id) || `L${index + 1}`,
      category: text(row.category),
      amount: cents(row.amount)
    }));
    check(
      lines.length &&
        lines.every(row => row.category && row.amount > 0) &&
        new Set(lines.map(row => row.id)).size === lines.length,
      '预算行须有唯一标识、科目和正金额'
    );
    const fingerprint = JSON.stringify({
        action,
        project: text(payload.project),
        name: text(payload.name),
        effective: payload.effective,
        org,
        lines
      }),
      prior = requestOnce(s, payload.requestId, fingerprint);
    if (prior) return state;
    const previous = s.budgetVersions
      .filter(row => row.project === text(payload.project) && row.org === org)
      .sort((a, b) => a.sequence - b.sequence)
      .at(-1);
    const basis = budgetBasisRule(s, org, payload.effective); // WP-FIX PUR-02: the version is compiled on the published basis
    const version = {
      id: nextId(s, 'BUDGET'),
      project: text(payload.project),
      name: text(payload.name),
      sequence: (previous?.sequence || 0) + 1,
      effective: payload.effective,
      org,
      lines,
      basis,
      status: '待审核',
      maker: user.id,
      requestId: payload.requestId,
      previous: previous?.id || null
    };
    s.budgetVersions.push(version);
    remember(s, payload.requestId, fingerprint, version.id);
    source = version.id;
  } else if (action === 'approveVersion') {
    const version = versionById(s, payload.id);
    scope(user, version.org);
    check(user.role === '审核员' && user.id !== version.maker, '项目预算版本须由独立审核员批准');
    check(version.status === '待审核', '项目预算版本不在待审核状态');
    const latest = s.budgetVersions
      .filter(row => row.project === version.project && row.org === version.org)
      .sort((a, b) => b.sequence - a.sequence)[0];
    check(latest.id === version.id, '项目预算版本发生并发变化，旧草稿不能覆盖新版本');
    if (payload.expectedSequence != null)
      check(Number(payload.expectedSequence) === version.sequence, '项目预算版本发生并发变化');
    const previous = version.previous && versionById(s, version.previous);
    if (previous)
      check(
        !previous.basis || !version.basis || previous.basis.taxBasis === version.basis.taxBasis,
        '新预算版本须沿用原版本的预算口径（含税／不含税）'
      );
    if (previous) {
      check(
        previous.lines.length === version.lines.length &&
          previous.lines.every(old => version.lines.some(row => row.id === old.id && row.category === old.category)),
        '新预算版本须承接原预算行稳定标识和科目'
      );
      for (const row of version.lines) {
        const balance = budgetBalance(s, previous.id, row.id);
        check(
          row.amount >= balance.occupied + balance.committed + balance.actual,
          '新预算版本金额低于历史占用、承诺和实际'
        );
      }
    }
    for (const older of s.budgetVersions.filter(
      row => row.project === version.project && row.org === version.org && row.status === '已批准'
    ))
      older.status = '已替代';
    version.status = '已批准';
    version.reviewer = user.id;
    version.approvedOn = s.accessDate || version.effective;
    source = version.id;
  } else if (action === 'requestAdjustment') {
    const version = versionById(s, payload.budgetVersion),
      line = lineById(version, payload.line);
    scope(user, version.org);
    check(user.role === '经办员', '需要项目预算经办权限');
    check(version.status === '已批准', '只能调整已批准预算版本');
    const amount = cents(payload.amount);
    check(text(payload.requestId), '预算调整须提供唯一请求标识');
    check(amount !== 0 && text(payload.reason), '请填写非零调整金额和调整依据');
    const fingerprint = JSON.stringify({
        action,
        version: version.id,
        line: line.id,
        amount,
        reason: text(payload.reason)
      }),
      prior = s.budgetRequests[payload.requestId];
    if (prior) {
      check(prior.fingerprint === fingerprint, '相同预算操作标识对应不同内容');
      return state;
    }
    check(Number(payload.expectedRevision) === currentRevision(s, version), '项目预算台账发生并发变化，请刷新后重试');
    const row = {
      id: nextId(s, 'BUDGETADJ'),
      requestId: payload.requestId,
      budgetVersion: version.id,
      project: version.project,
      line: line.id,
      amount,
      reason: text(payload.reason),
      expectedRevision: Number(payload.expectedRevision),
      org: version.org,
      status: '待审核',
      maker: user.id
    };
    s.budgetAdjustments.push(row);
    remember(s, payload.requestId, fingerprint, row.id);
    source = row.id;
  } else if (action === 'approveAdjustment') {
    const row = s.budgetAdjustments.find(item => item.id === payload.id);
    check(row, '预算调整申请不存在');
    const version = versionById(s, row.budgetVersion),
      line = lineById(version, row.line);
    scope(user, row.org);
    check(user.role === '审核员' && user.id !== row.maker, '追加预算须由独立审核员批准');
    check(row.status === '待审核', '预算调整申请不在待审核状态');
    check(row.expectedRevision === currentRevision(s, version), '预算调整送审后台账已变化，请退回重提');
    const balance = budgetBalance(s, version.id, line.id);
    check(
      balance.approved + balance.adjustment + row.amount >= balance.occupied + balance.committed + balance.actual,
      '调整后预算低于已占用、承诺和实际'
    );
    row.status = '已批准';
    row.reviewer = user.id;
    row.approvedOn = s.accessDate || version.effective;
    source = row.id;
  } else if (action === 'bindDocument') {
    const document = s.docs[payload.document];
    check(document && ['草稿', '已退回'].includes(document.status), '仅草稿或退回单据可绑定预算');
    check(document.maker === user.id && user.role === '经办员', '仅制单经办人可绑定项目预算');
    const version = versionById(s, payload.budgetVersion),
      line = lineById(version, payload.line);
    scope(user, version.org);
    check(version.status === '已批准' && version.org === document.org, '预算版本未批准或与单据组织不一致');
    const project = text(payload.project || version.project);
    check(project === version.project, '预算项目与所选版本不一致');
    if (text(document.fields?.['项目'])) check(text(document.fields['项目']) === project, '单据项目与预算项目不一致');
    const amount = cents(payload.amount) || documentAmount(document, versionBasis(s, version));
    check(amount > 0, '预算绑定金额须大于零');
    const balance = budgetBalance(s, version.id, line.id);
    check(amount <= balance.available, '项目可用预算不足');
    const fingerprint = JSON.stringify({
        action,
        document: document.id,
        version: version.id,
        line: line.id,
        project,
        amount
      }),
      prior = requestOnce(s, payload.requestId, fingerprint);
    if (prior) return state;
    document.budgetContractVersion = 1;
    document.budgetReference = {
      budgetVersion: version.id,
      project,
      line: line.id,
      amount,
      expectedRevision: balance.revision,
      requestId: payload.requestId,
      boundBy: user.id
    };
    remember(s, payload.requestId, fingerprint, document.id);
    source = document.id;
  } else throw Error('预算操作类型无效');
  audit(
    s,
    source,
    user,
    {
      createVersion: '新建项目预算版本',
      approveVersion: '批准项目预算版本',
      requestAdjustment: '申请预算调整',
      approveAdjustment: '批准预算调整',
      bindDocument: '绑定项目预算'
    }[action],
    text(payload.reason) || text(payload.name) || text(payload.project)
  );
  s.revision++;
  return s;
}

export function copyBudgetReference(parent, child) {
  if (parent?.budgetContractVersion === 1 && parent.budgetReference) {
    child.budgetContractVersion = 1;
    child.budgetReference = copy(parent.budgetReference);
  }
}
export function budgetSubmissionSnapshot(document) {
  return document.budgetContractVersion === 1 ? copy(document.budgetReference) : undefined;
}
export function budgetReferenceMatchesSnapshot(snapshot, current) {
  if (!snapshot || !current) return false;
  const stable = reference => ({
    budgetVersion: reference.budgetVersion,
    project: reference.project,
    line: reference.line,
    amount: reference.amount,
    requestId: reference.requestId,
    boundBy: reference.boundBy
  });
  return JSON.stringify(stable(snapshot)) === JSON.stringify(stable(current));
}
export function requireBudgetReference(state, document) {
  if (document.budgetContractVersion !== 1) return null;
  initializeBudgetState(state);
  const ref = document.budgetReference;
  check(ref, '项目预算引用缺失');
  const version = versionById(state, ref.budgetVersion),
    line = lineById(version, ref.line);
  check(
    ['已批准', '已替代'].includes(version.status) && version.project === ref.project && version.org === document.org,
    '项目预算版本、项目或组织已失效'
  );
  if (text(document.fields?.['项目'])) check(text(document.fields['项目']) === ref.project, '单据项目与预算引用不一致');
  if (['PR', 'FA'].includes(document.code)) {
    const amount = documentAmount(document, versionBasis(state, version));
    check(amount > 0 && amount === ref.amount, '单据金额已偏离预算绑定金额，须重新绑定预算');
  }
  return {ref, version, line};
}

export function occupyBudgetOnSubmit(state, document, user) {
  user = requireAccess(state, user, 'submit', document, document.code);
  check(user.role === '经办员' && user.id === document.maker, '预算占用须由单据实际经办岗位形成');
  const found = requireBudgetReference(state, document);
  if (!found || !['PR', 'FA'].includes(document.code)) return null;
  const {ref, version, line} = found,
    balance = budgetBalance(state, version.id, line.id);
  check(ref.expectedRevision === balance.revision, '项目预算台账发生并发变化，请重新绑定预算');
  check(ref.amount <= balance.available, '项目可用预算不足，不能送审');
  const event = budgetEvent(state, {
    version,
    line,
    bucket: '占用',
    amount: ref.amount,
    source: document.id,
    kind: '送审占用',
    requestId: `BUDGET-OCCUPY:${document.id}:V${document.version}`,
    user,
    evidence: '单据送审形成占用'
  });
  ref.expectedRevision = currentRevision(state, version);
  return event;
}
function openForSource(state, version, line, bucket, source) {
  return state.budgetEvents
    .filter(
      row => row.budgetVersion === version.id && row.line === line.id && row.bucket === bucket && row.source === source
    )
    .reduce((sum, row) => sum + row.amount, 0);
}
function sourceOrder(state, document) {
  let current = document,
    seen = new Set();
  while (current && !seen.has(current.id)) {
    seen.add(current.id);
    if (current.code === 'PO') return current;
    current = state.docs[current.source];
  }
  return null;
}
// WP-FIX F6 R1 (PUR-04): the purchase orders an invoice document draws on. Besides its derivation chain (AP → SET → RCV
// → PO), an invoice entered separately reaches its orders through the receipt and settlement version it cites, its
// lines' receipt sources and, above all, the receipts its matches actually consumed.
function invoiceOrders(state, invoiceDocument) {
  const orders = new Map(),
    add = document => {
      const order = sourceOrder(state, document);
      if (order) orders.set(order.id, order);
    };
  add(invoiceDocument);
  add(state.docs[text(invoiceDocument.fields?.['实收单'])]);
  add(state.docs[text(invoiceDocument.fields?.['结算版本'])]);
  for (const line of invoiceDocument.lines || []) if (text(line.source)) add(state.docs[text(line.source)]);
  const invoices = new Set((state.invoices || []).filter(row => row.source === invoiceDocument.id).map(row => row.id));
  for (const match of state.invoiceMatches || []) if (invoices.has(match.invoice)) add(state.docs[match.receipt]);
  return [...orders.values()];
}

export function commitBudgetOnOrderApproval(state, document, user) {
  if (document.code !== 'PO') return null;
  const found = requireBudgetReference(state, document);
  if (!found) return null;
  user = requireAccess(state, user, 'approve', document, document.code);
  // WP-FIX PUR-02: the final approver of the real route forms the commitment — a commercial-exception route ends with
  // the bookkeeper. The request's frozen reference amount is never overwritten (PUR-01): the commitment is kept apart.
  const approvals = document.approvalPlan?.approvals || [];
  check(
    ['审核员', '记账员'].includes(user.role) &&
      user.id !== document.maker &&
      (!approvals.length || approvals.at(-1).user === user.id),
    '采购预算承诺须由实际岗位审核员形成'
  );
  check(document.status === '已批准', '采购订单须经真实审批路径批准后形成预算承诺');
  const {version, line} = found,
    request = state.docs[document.source];
  check(
    request?.code === 'PR' && request.budgetReference?.project === version.project,
    '采购订单预算来源不是同项目请购'
  );
  const amount = documentAmount(document, versionBasis(state, version)) || document.budgetReference.amount,
    prior = state.budgetEvents.find(row => row.requestId === `BUDGET-COMMIT:${document.id}`);
  if (prior) {
    check(prior.amount === amount && prior.source === document.id, '采购承诺重复请求内容不一致');
    return prior;
  }
  // The order draws the request's open occupancy; a price above the request estimate takes the excess from the
  // project's available budget, or the approval stops.
  const open = openForSource(state, version, line, '占用', request.id),
    take = Math.min(amount, Math.max(0, open)),
    excess = amount - take;
  check(
    amount > 0 && excess <= budgetBalance(state, version.id, line.id).available,
    '采购承诺超过请购剩余预算占用，且项目可用预算不足'
  );
  if (take)
    budgetEvent(state, {
      version,
      line,
      bucket: '占用',
      amount: -take,
      source: request.id,
      kind: '转采购承诺',
      requestId: `BUDGET-OCCUPY-TO-COMMIT:${document.id}`,
      user,
      evidence: document.id,
      document: document.id
    });
  const event = budgetEvent(state, {
    version,
    line,
    bucket: '承诺',
    amount,
    source: document.id,
    kind: '采购订单批准',
    requestId: `BUDGET-COMMIT:${document.id}`,
    user,
    evidence: request.id
  });
  document.budgetReference.committed = amount;
  document.budgetReference.expectedRevision = currentRevision(state, version);
  return event;
}

export function actualizeBudgetOnExecute(state, document, user) {
  if (!['AP', 'FA'].includes(document.code)) return null;
  const found = requireBudgetReference(state, document);
  if (!found) return null;
  user = requireAccess(state, user, 'execute', document, document.code);
  check(user.role === '执行员', '预算实际须由实际执行岗位形成');
  notApprover(docApprovers(document), user);
  const {ref, version, line} = found,
    amount = documentAmount(document, versionBasis(state, version)) || ref.amount;
  check(amount > 0, '项目预算实际金额须大于零');
  const order = sourceOrder(state, document),
    source = order?.id || document.id,
    bucket = order ? '承诺' : '占用',
    prior = state.budgetEvents.find(row => row.requestId === `BUDGET-ACTUAL:${document.id}`);
  if (prior) {
    check(prior.amount === amount && prior.source === document.id, '预算实际重复请求内容不一致');
    return prior;
  }
  const open = openForSource(state, version, line, bucket, source);
  check(amount <= open, '实际金额超过未结预算占用或承诺');
  budgetEvent(state, {
    version,
    line,
    bucket,
    amount: -amount,
    source,
    kind: '转实际',
    requestId: `BUDGET-${bucket}-TO-ACTUAL:${document.id}`,
    user,
    evidence: document.id,
    document: document.id
  });
  const event = budgetEvent(state, {
    version,
    line,
    bucket: '实际',
    amount,
    source: document.id,
    kind: document.code === 'AP' ? '采购发票实际' : '资产验收实际',
    requestId: `BUDGET-ACTUAL:${document.id}`,
    user,
    evidence: source,
    ...(order ? {order: order.id} : {})
  });
  ref.expectedRevision = currentRevision(state, version);
  return event;
}

export function releaseDocumentBudget(state, document, user, reason) {
  user = requireAccess(state, user, 'save', document, document.code);
  check(
    (user.role === '经办员' && user.id === document.maker) || user.role === '审核员',
    '预算释放须由单据经办岗位或实际审核岗位形成'
  );
  const found = requireBudgetReference(state, document);
  if (!found) return [];
  const {ref, version, line} = found,
    events = [];
  if (['PR', 'FA'].includes(document.code)) {
    const amount = openForSource(state, version, line, '占用', document.id);
    if (amount > 0)
      events.push(
        budgetEvent(state, {
          version,
          line,
          bucket: '占用',
          amount: -amount,
          source: document.id,
          kind: '占用释放',
          requestId: `BUDGET-RELEASE-OCCUPY:${document.id}:${document.version}`,
          user,
          evidence: reason
        })
      );
  }
  if (document.code === 'PO') {
    const amount = openForSource(state, version, line, '承诺', document.id);
    if (amount > 0) {
      events.push(
        budgetEvent(state, {
          version,
          line,
          bucket: '承诺',
          amount: -amount,
          source: document.id,
          kind: '承诺释放',
          requestId: `BUDGET-RELEASE-COMMIT:${document.id}`,
          user,
          evidence: reason
        })
      );
      const request = state.docs[document.source];
      if (request?.code === 'PR' && activeStatus.has(request.status))
        events.push(
          budgetEvent(state, {
            version,
            line,
            bucket: '占用',
            amount,
            source: request.id,
            kind: '采购取消恢复占用',
            requestId: `BUDGET-RESTORE-OCCUPY:${document.id}`,
            user,
            evidence: reason
          })
        );
    }
  }
  ref.expectedRevision = currentRevision(state, version);
  return events;
}

// ── WP-FIX PUR-01 / PUR-03 / PUR-04: budget follows the purchase as it really develops ─────────────────────────────
// After every purchase command the request → order → invoice chain is reconciled against the facts, so occupancy and
// commitment never outlive their purpose and an invoice counts as actual only once it has formed a payable:
// · an invoice's actual equals its matched (payable-forming) amount, less red credits — also for an invoice entered
//   separately, which follows its order's budget reference (WP-FIX F6 R1). A suspended invoice (价税差异待处理)
//   or a voided one forms none. A credit hands the amount back to the order's commitment while the order is still open.
// · an order's open commitment is its current amount (after quantity changes or a terminated remainder) less the actual
//   already drawn; a reduction returns to the request's occupancy while the request can still be ordered. When the order
//   is final — complete, every receipt task done and every received quantity invoiced or returned — the rest (settlement
//   deductions, lower invoice prices) is released. A supplier decline or cancellation releases it back to the request.
// · a completed (or terminated) request releases its remaining occupancy once every live order on it has committed.
const committedOrder = (state, order) => state.budgetEvents.some(row => row.requestId === `BUDGET-COMMIT:${order.id}`);
function actualForOrder(state, version, line, order) {
  return state.budgetEvents
    .filter(
      row =>
        row.budgetVersion === version.id &&
        row.line === line.id &&
        row.bucket === '实际' &&
        (row.order === order.id || (!row.order && row.kind === '采购发票实际' && row.evidence === order.id))
    )
    .reduce((sum, row) => sum + row.amount, 0);
}
function orderBudgetAmount(state, order, basis) {
  const rate = documentRate(order);
  return order.lines.reduce((sum, line) => {
    const whole = physicalQuantity(line, state, order.date, order.org),
      limit = order.orderClosure ? orderQuantityLimit(state, order, line) : whole;
    return sum + basisLine(line, rate, basis, whole > 0 ? quantity((Number(line.qty || 0) * limit) / whole) : 0);
  }, 0);
}
function receiptLineOpen(state, receipt, line) {
  const matches = (state.invoiceMatches || []).filter(
    m => !m.reversed && m.receipt === receipt.id && m.receiptLine === line.id
  );
  const matched = matches.reduce(
    (n, m) =>
      n +
      Number(m.qty || 0) -
      (state.purchaseCredits || []).filter(c => c.match === m.id).reduce((t, c) => t + Number(c.qty || 0), 0),
    0
  );
  const returned = (state.purchaseReturns || [])
    .filter(r => r.receipt === receipt.id && r.receiptLine === line.id)
    .reduce((n, r) => n + Number(r.qty || 0), 0);
  return quantity(physicalQuantity(line, state, receipt.date, receipt.org) - matched - returned);
}
export function orderBudgetFinal(state, order) {
  if (order.status !== '已完成') return false;
  const receipts = Object.values(state.docs).filter(
    doc => doc.code === 'RCV' && doc.source === order.id && doc.status !== '已取消'
  );
  return receipts.every(
    receipt =>
      receipt.status === '已完成' &&
      ((receipt.fields?.['货权'] && receipt.fields['货权'] !== '本法人') ||
        receipt.lines.every(line => receiptLineOpen(state, receipt, line) <= 0))
  );
}
function reconcileKey(state, source) {
  return state.budgetEvents.filter(row => row.reconcile === source).length + 1;
}
function reconcileEvent(state, args, source, seq, suffix) {
  const row = budgetEvent(state, {...args, requestId: `BUDGET-RECONCILE:${source}:${seq}:${suffix}`});
  row.reconcile = source;
  return row;
}
// The invoice's actual on one order equals the matched amount on that order's receipts, less red credits on those
// matches. An invoice bound to a budget uses its own reference; one entered separately (unbound) follows the order's
// budget reference, so every payable on a budget-bound order counts as actual (WP-FIX F6 R1, PUR-04).
function syncInvoiceActual(state, invoiceDocument, order, user) {
  const found =
    invoiceDocument.budgetContractVersion === 1
      ? requireBudgetReference(state, invoiceDocument)
      : requireBudgetReference(state, order);
  if (!found) return [];
  const {version, line} = found,
    basis = versionBasis(state, version);
  const invoice = (state.invoices || []).find(row => row.source === invoiceDocument.id);
  const onOrder = invoice
      ? (state.invoiceMatches || []).filter(
          m => m.invoice === invoice.id && sourceOrder(state, state.docs[m.receipt])?.id === order.id
        )
      : [],
    ids = new Set(onOrder.map(m => m.id));
  const formed =
    onOrder.filter(m => !m.reversed).reduce((sum, m) => sum + matchValue(m, basis), 0) -
    (state.purchaseCredits || [])
      .filter(c => c.invoice === invoice?.id && ids.has(c.match))
      .reduce((sum, c) => sum + matchValue(c, basis), 0);
  const recorded = state.budgetEvents
    .filter(
      row =>
        row.budgetVersion === version.id &&
        row.line === line.id &&
        row.bucket === '实际' &&
        row.source === invoiceDocument.id &&
        (row.order === order.id || (!row.order && row.evidence === order.id))
    )
    .reduce((sum, row) => sum + row.amount, 0);
  const delta = formed - recorded;
  if (!delta) return [];
  const seq = reconcileKey(state, invoiceDocument.id),
    base = {version, line, user, document: invoiceDocument.id, order: order.id},
    events = [];
  if (delta > 0) {
    const open = openForSource(state, version, line, '承诺', order.id),
      take = Math.min(delta, Math.max(0, open)),
      excess = delta - take;
    check(
      excess <= budgetBalance(state, version.id, line.id).available,
      '发票形成的预算实际超过未结采购承诺，且项目可用预算不足'
    );
    if (take)
      events.push(
        reconcileEvent(
          state,
          {...base, bucket: '承诺', amount: -take, source: order.id, kind: '转实际', evidence: invoiceDocument.id},
          invoiceDocument.id,
          seq,
          'commit'
        )
      );
    events.push(
      reconcileEvent(
        state,
        {...base, bucket: '实际', amount: delta, source: invoiceDocument.id, kind: '采购发票实际', evidence: order.id},
        invoiceDocument.id,
        seq,
        'actual'
      )
    );
  } else {
    events.push(
      reconcileEvent(
        state,
        {
          ...base,
          bucket: '实际',
          amount: delta,
          source: invoiceDocument.id,
          kind: '发票红冲冲回实际',
          evidence: order.id
        },
        invoiceDocument.id,
        seq,
        'actual'
      )
    );
    if (order.status !== '已取消' && committedOrder(state, order) && !orderBudgetFinal(state, order))
      events.push(
        reconcileEvent(
          state,
          {
            ...base,
            bucket: '承诺',
            amount: -delta,
            source: order.id,
            kind: '红冲恢复采购承诺',
            evidence: invoiceDocument.id
          },
          invoiceDocument.id,
          seq,
          'commit'
        )
      );
  }
  return events;
}
function reconcileOrderCommitment(state, order, request, user) {
  if (!committedOrder(state, order)) return [];
  const found = requireBudgetReference(state, order);
  if (!found) return [];
  const {version, line} = found,
    basis = versionBasis(state, version);
  const open = openForSource(state, version, line, '承诺', order.id),
    final = order.status !== '已取消' && orderBudgetFinal(state, order);
  const target =
    order.status === '已取消' || final
      ? 0
      : Math.max(0, orderBudgetAmount(state, order, basis) - actualForOrder(state, version, line, order));
  const delta = target - open;
  if (!delta) return [];
  const seq = reconcileKey(state, order.id),
    base = {version, line, user, document: order.id},
    events = [];
  if (delta < 0) {
    const kind = order.status === '已取消' ? '订单取消释放承诺' : final ? '订单完成释放剩余承诺' : '订单变更释放承诺';
    events.push(
      reconcileEvent(
        state,
        {...base, bucket: '承诺', amount: delta, source: order.id, kind, evidence: order.id},
        order.id,
        seq,
        'commit'
      )
    );
    if (!final && request && activeStatus.has(request.status))
      events.push(
        reconcileEvent(
          state,
          {...base, bucket: '占用', amount: -delta, source: request.id, kind: '恢复请购占用', evidence: order.id},
          order.id,
          seq,
          'occupy'
        )
      );
  } else {
    const open = request ? openForSource(state, version, line, '占用', request.id) : 0,
      take = Math.min(delta, Math.max(0, open)),
      excess = delta - take;
    check(
      excess <= budgetBalance(state, version.id, line.id).available,
      '采购订单金额超过请购剩余预算占用，且项目可用预算不足'
    );
    if (take)
      events.push(
        reconcileEvent(
          state,
          {...base, bucket: '占用', amount: -take, source: request.id, kind: '转采购承诺', evidence: order.id},
          order.id,
          seq,
          'occupy'
        )
      );
    events.push(
      reconcileEvent(
        state,
        {...base, bucket: '承诺', amount: delta, source: order.id, kind: '订单变更追加承诺', evidence: order.id},
        order.id,
        seq,
        'commit'
      )
    );
  }
  return events;
}
function reconcileRequestOccupancy(state, request, orders, user) {
  if (request.status !== '已完成' || orders.some(order => order.status !== '已取消' && !committedOrder(state, order)))
    return [];
  const found = requireBudgetReference(state, request);
  if (!found) return [];
  const {version, line} = found;
  const open = openForSource(state, version, line, '占用', request.id);
  if (open <= 0) return [];
  return [
    reconcileEvent(
      state,
      {
        version,
        line,
        user,
        document: request.id,
        bucket: '占用',
        amount: -open,
        source: request.id,
        kind: request.orderClosure ? '请购剩余终止释放占用' : '请购完成释放剩余占用',
        evidence: request.id
      },
      request.id,
      reconcileKey(state, request.id),
      'occupy'
    )
  ];
}
export function reconcilePurchaseBudget(state, document, user) {
  if (!document || !['PR', 'PO', 'RCV', 'SET', 'AP'].includes(document.code)) return [];
  // An invoice entered separately may draw on several orders; each order's chain is reconciled (WP-FIX F6 R1, PUR-04).
  const orders =
    document.code === 'PR'
      ? [null]
      : document.code === 'PO'
        ? [document]
        : document.code === 'AP'
          ? invoiceOrders(state, document)
          : [sourceOrder(state, document)];
  return (orders.length ? orders : [null]).flatMap(order => reconcileChain(state, document, order, user));
}
function reconcileChain(state, document, order, user) {
  const request =
    document.code === 'PR' ? document : state.docs[order?.source]?.code === 'PR' ? state.docs[order.source] : null;
  if (![document, order, request].some(row => row?.budgetContractVersion === 1)) return [];
  initializeBudgetState(state);
  const orders = request
    ? Object.values(state.docs).filter(
        row => row.code === 'PO' && row.source === request.id && row.budgetContractVersion === 1
      )
    : order?.budgetContractVersion === 1
      ? [order]
      : [];
  const events = [];
  for (const row of orders) {
    for (const invoiceDocument of Object.values(state.docs).filter(
      doc => doc.code === 'AP' && invoiceOrders(state, doc).some(item => item.id === row.id)
    ))
      events.push(...syncInvoiceActual(state, invoiceDocument, row, user));
    events.push(...reconcileOrderCommitment(state, row, request, user));
  }
  if (request?.budgetContractVersion === 1) events.push(...reconcileRequestOccupancy(state, request, orders, user));
  if (events.length)
    for (const row of [request, ...orders].filter(Boolean))
      if (row.budgetReference)
        row.budgetReference.expectedRevision = currentRevision(
          state,
          versionById(state, row.budgetReference.budgetVersion)
        );
  return events;
}

// ── WP-FIX PUR-20 (§12.5 FA-01, §14.4 U27): a project named on an asset or construction-in-progress is budget-bound ──
// A capitalisation (FA) that names a project must be bound to that project's approved budget version, unless it is
// transferred from a construction-in-progress project that is itself bound (the actual was taken at acceptance and is
// not counted twice). A construction-in-progress project registered with a project occupies the budget on registration
// and turns each accepted amount into actual. projectBudgetReconciliation compares the asset actuals with 1604/1601.
export function requireAssetProjectBudget(state, document) {
  if (document?.code !== 'FA') return null;
  const project = text(document.fields?.['项目']);
  if (!project) return null;
  const capital = (state.capitalProjects || []).find(row => row.id === text(document.fields?.['在建项目']));
  if (capital?.budgetContractVersion === 1) {
    check(
      document.budgetContractVersion !== 1,
      '资产由已绑定项目预算的在建项目转固，预算实际已在在建验收时记入，不能重复绑定'
    );
    check(capital.budgetReference?.project === project, '资产单项目与在建项目绑定的预算项目不一致');
    return capital.budgetReference;
  }
  check(
    document.budgetContractVersion === 1 && document.budgetReference?.project === project,
    `资产单已填写项目「${project}」，须先绑定项目预算（该项目已批准的预算版本与预算行）`
  );
  return document.budgetReference;
}
export function bindCapitalBudget(state, capital, payload, user) {
  const project = text(payload.project);
  if (!project && !payload.budgetVersion) return null;
  check(
    project && text(payload.budgetVersion) && text(payload.budgetLine),
    `在建项目已填写项目「${project || '—'}」，须绑定项目预算（该项目已批准的预算版本与预算行）`
  );
  initializeBudgetState(state);
  const version = versionById(state, payload.budgetVersion),
    line = lineById(version, payload.budgetLine);
  scope(user, version.org);
  check(
    version.status === '已批准' && version.org === capital.org && version.project === project,
    '预算版本未批准，或与在建项目的组织、项目不一致'
  );
  versionBasis(state, version);
  const balance = budgetBalance(state, version.id, line.id);
  check(capital.amount <= balance.available, '项目可用预算不足，不能登记在建项目');
  capital.budgetContractVersion = 1;
  capital.budgetReference = {
    budgetVersion: version.id,
    project,
    line: line.id,
    amount: capital.amount,
    requestId: `BUDGET-BIND:${capital.id}`,
    boundBy: user.id
  };
  budgetEvent(state, {
    version,
    line,
    bucket: '占用',
    amount: capital.amount,
    source: capital.id,
    kind: '在建项目登记占用',
    requestId: `BUDGET-OCCUPY:${capital.id}`,
    user,
    evidence: capital.evidence,
    document: capital.id
  });
  capital.budgetReference.expectedRevision = currentRevision(state, version);
  return capital.budgetReference;
}
export function actualizeCapitalBudget(state, capital, acceptance, user) {
  if (capital?.budgetContractVersion !== 1) return null;
  initializeBudgetState(state);
  const ref = capital.budgetReference,
    version = versionById(state, ref.budgetVersion),
    line = lineById(version, ref.line);
  const prior = state.budgetEvents.find(row => row.requestId === `BUDGET-ACTUAL:${acceptance.id}`);
  if (prior) return prior;
  const open = openForSource(state, version, line, '占用', capital.id),
    take = Math.min(acceptance.amount, Math.max(0, open)),
    excess = acceptance.amount - take;
  check(
    excess <= budgetBalance(state, version.id, line.id).available,
    '在建验收金额超过项目预算占用，且项目可用预算不足'
  );
  if (take)
    budgetEvent(state, {
      version,
      line,
      bucket: '占用',
      amount: -take,
      source: capital.id,
      kind: '转实际',
      requestId: `BUDGET-OCCUPY-TO-ACTUAL:${acceptance.id}`,
      user,
      evidence: acceptance.id,
      document: capital.id
    });
  const event = budgetEvent(state, {
    version,
    line,
    bucket: '实际',
    amount: acceptance.amount,
    source: capital.id,
    kind: '在建验收实际',
    requestId: `BUDGET-ACTUAL:${acceptance.id}`,
    user,
    evidence: acceptance.id,
    document: capital.id
  });
  ref.expectedRevision = currentRevision(state, version);
  return event;
}
export function projectBudgetReconciliation(state, {project, org = state.organization}) {
  const name = text(project),
    capital = (state.capitalProjects || []).filter(
      row => row.org === org && row.budgetContractVersion === 1 && row.budgetReference?.project === name
    );
  const capitalIds = new Set(capital.map(row => row.id));
  const assets = Object.values(state.docs).filter(
    doc =>
      doc.code === 'FA' &&
      doc.org === org &&
      ((doc.budgetContractVersion === 1 && doc.budgetReference?.project === name) ||
        capitalIds.has(text(doc.fields?.['在建项目'])))
  );
  const sources = new Set([...capitalIds, ...assets.map(doc => doc.id)]);
  const budgetActual = (state.budgetEvents || [])
    .filter(row => row.org === org && row.project === name && row.bucket === '实际' && sources.has(row.source))
    .reduce((sum, row) => sum + row.amount, 0);
  const ledgerRows = (state.vouchers || [])
    .filter(voucher => voucher.org === org && voucher.status !== '已作废' && sources.has(voucher.source))
    .flatMap(voucher =>
      voucher.lines
        .filter(row => /^160[14]\b/.test(String(row.account)))
        .map(row => ({
          source: voucher.source,
          account: String(row.account).slice(0, 4),
          amount: cents(row.debit || 0) - cents(row.credit || 0)
        }))
    );
  const ledger = ledgerRows.reduce((sum, row) => sum + row.amount, 0);
  return {
    project: name,
    org,
    budgetActual,
    ledger,
    cip: ledgerRows.filter(row => row.account === '1604').reduce((n, row) => n + row.amount, 0),
    fixedAssets: ledgerRows.filter(row => row.account === '1601').reduce((n, row) => n + row.amount, 0),
    difference: budgetActual - ledger,
    sources: [...sources]
  };
}
