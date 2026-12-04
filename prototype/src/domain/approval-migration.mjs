import {copy, requireThat as check, audit} from './core.mjs';
import {users, effectiveUser, delegationActive, amount, money} from './context.mjs';
import {requireAccess} from './authorization.mjs';
import {
  ruleAt,
  configurationFingerprint,
  stableConfigurationValue as fingerprint,
  resolveConfiguration
} from './configuration-rules.mjs';
import {validateSettlementQualityRelease} from './purchasing.mjs';
import {approvalRouteSteps} from './post-authorization.mjs'; // WP-FIX F8b

const today = s => s.accessDate || '2026-09-30';
const routeReference = r => ({
  id: r.id,
  version: r.version,
  content: copy(r.content),
  fingerprint: configurationFingerprint(r)
});
function authority(s, id) {
  const base = users.find(u => u.id === id);
  check(base, '承接账号不存在');
  const user = effectiveUser(s, base);
  const references = ['permissionVersion', 'personVersion'].flatMap(k => {
    const r = s.configuration.find(r => r.id === user[k]);
    return r ? [{id: r.id, version: r.version, fingerprint: configurationFingerprint(r)}] : [];
  });
  const delegations = (s.published || []).filter(
    p => p.code === 'AUTH' && delegationActive(s, p) && p.lines?.some(l => l.user === base.name)
  );
  return {user: copy(user), references, delegations: copy(delegations)};
}
export function captureApprovalAuthority(s, d, route, steps) {
  return {
    version: 1,
    date: today(s),
    route: routeReference(route),
    nodes: steps.map((id, index) => ({index, ...authority(s, id)}))
  };
}
function currentActor(s, id, d) {
  const result = authority(s, id);
  for (const ref of result.references) {
    const r = s.configuration.find(r => r.id === ref.id),
      resolved = resolveConfiguration(s, {type: r.type, key: r.key, org: r.org, date: today(s)});
    check(resolved.ok && resolved.rule.id === r.id, '承接人的权限或人员版本无有效批准依据');
  }
  const user = requireAccess(s, result.user, 'approve', d, d.code);
  check(['审核员', '记账员'].includes(user.role) && user.id !== d.maker, '承接人无当前审核职责或与业务经办人冲突');
  return result;
}
const sourceBasis = d =>
  fingerprint({
    version: d.version,
    code: d.code,
    org: d.org,
    date: d.date,
    maker: d.maker,
    status: d.status,
    fields: d.fields,
    lines: d.lines,
    snapshot: d.snapshot,
    approvalPlan: d.approvalPlan,
    approvalAuthority: d.approvalAuthority,
    approvalHistory: d.approvalHistory
  });
const appliedSeal = r =>
  fingerprint({
    id: r.id,
    document: r.document,
    revision: r.revision,
    maker: r.maker,
    reason: r.reason,
    status: r.status,
    submitted: r.submitted,
    review: r.review,
    after: r.after
  });
export function requireApprovalMigration(d) {
  const applied = d.approvalMigrationApplied;
  const active = (d.approvalMigrations || []).filter(
    r => r.status === '已批准' && r.submitted?.snapshot === fingerprint(d.snapshot)
  );
  if (!applied) {
    check(
      !active.length &&
        (!d.approvalAuthority || fingerprint(d.approvalAuthority) === fingerprint(d.snapshot?.approvalAuthority)),
      '审批迁移承接标记缺失'
    );
    return;
  }
  const r = d.approvalMigrations?.find(r => r.id === applied.id && r.revision === applied.revision);
  check(r?.status === '已批准' && applied.seal === appliedSeal(r), '批准迁移记录缺失或变化，不得继续审批');
  const plan = d.approvalPlan,
    after = r.after;
  check(
    plan &&
      fingerprint({rule: plan.rule, steps: plan.steps, authority: d.approvalAuthority}) ===
        fingerprint({rule: after.plan.rule, steps: after.plan.steps, authority: after.authority}),
    '批准后的审批承接节点或授权依据已变化'
  );
  check(
    Number.isInteger(plan.index) &&
      plan.index >= after.plan.index &&
      plan.index <= plan.steps.length &&
      plan.approvals.length === plan.index,
    '批准后的审批进度不完整'
  );
  check(
    fingerprint(plan.approvals.slice(0, after.plan.index)) === fingerprint(after.plan.approvals),
    '已完成审批事实不得改写'
  );
  for (let i = after.plan.index; i < plan.index; i++) {
    const a = plan.approvals[i];
    check(
      a?.index === i &&
        a.user === plan.steps[i] &&
        a.role === after.authority.nodes[i].user.role &&
        a.rule === plan.rule,
      '迁移后的审批事实与指定承接不一致'
    );
  }
}
export function previewApprovalMigration(s, d) {
  check(d?.status === '待审核' && d.approvalPlan?.index < d.approvalPlan?.steps.length, '只允许迁移未完成的待审实例');
  requireApprovalMigration(d);
  const old = d.approvalAuthority,
    plan = d.approvalPlan;
  check(
    old?.version === 1 && old.nodes?.length === plan.steps.length,
    '历史实例缺少原节点角色与授权快照，请按原路由办理或退回重送后再申请迁移'
  );
  if (!d.approvalMigrationApplied)
    check(fingerprint(old) === fingerprint(d.snapshot?.approvalAuthority), '原审批授权快照缺失或变化');
  check(
    old.nodes.every((n, i) => n.index === i && n.user.id === plan.steps[i]) && plan.approvals.length === plan.index,
    '原审批节点与事实不一致'
  );
  check(
    plan.approvals.every((a, i) => a.index === i && a.user === plan.steps[i] && a.role === old.nodes[i].user.role),
    '已完成节点事实与原冻结职责不一致'
  );
  const on = today(s),
    route = ruleAt(s, 'approval', d.code, on, d.org) || ruleAt(s, 'approval', 'default', on, d.org);
  check(route, '当前授权日无适用已发布路由');
  const total = Math.max(
    amount(d),
    money(d.fields['申请金额'] || d.fields['资产原值'] || d.fields['收入金额'] || d.fields['费用池'] || 0)
  );
  const eligible = id => {
    const candidate = users.find(u => u.id === id);
    return !!candidate && ['审核员', '记账员'].includes(effectiveUser(s, candidate).role);
  };
  const resolved = approvalRouteSteps(s, route, {amount: total, maker: d.maker, on, org: d.org, eligible}),
    steps = resolved.steps; // WP-FIX ORG-02: approvers by post
  check(
    Array.isArray(steps) && steps.length >= plan.steps.length && new Set(steps).size === steps.length,
    '新路由不得减少待审节点或循环审批'
  );
  check(
    fingerprint(steps.slice(0, plan.index)) === fingerprint(plan.steps.slice(0, plan.index)),
    '新路由必须保留已完成节点原位置，不得跳过或重放'
  );
  const nodes = steps.map((id, index) =>
    index < plan.index ? copy(old.nodes[index]) : {index, ...currentActor(s, id, d)}
  );
  for (let i = plan.index; i < plan.steps.length; i++)
    check(nodes[i].user.role === old.nodes[i].user.role, '新承接人须保留原待审节点职责');
  if (d.code === 'SET') {
    const quality = validateSettlementQualityRelease(s, d);
    check(
      nodes.slice(plan.index).every(n => n.user.role === '记账员' && !quality.qualityReviewers.has(n.user.id)),
      '采购结算须由未参与质量放行的独立财务承接'
    );
  }
  if (d.code === 'VOUCH')
    check(
      users.some(u => {
        try {
          const actor = requireAccess(s, effectiveUser(s, u), 'execute', d);
          return actor.role === '记账员' && !steps.includes(actor.id);
        } catch {
          return false;
        }
      }),
      '新路由必须保留独立记账人'
    );
  const nextAuthority = {version: 1, date: on, route: routeReference(route), nodes};
  check(
    fingerprint({route: old.route, nodes: old.nodes.slice(plan.index)}) !==
      fingerprint({route: nextAuthority.route, nodes: nodes.slice(plan.index)}),
    '当前路由及待办授权未变化，无需迁移'
  );
  return {
    date: on,
    businessDate: d.date,
    snapshot: fingerprint(d.snapshot),
    source: sourceBasis(d),
    from: copy(old),
    to: nextAuthority,
    plan: {
      rule: route.id,
      steps: copy(steps),
      ...(resolved.stepPosts.some(Boolean) ? {stepPosts: copy(resolved.stepPosts), category: resolved.category} : {}),
      index: plan.index,
      approvals: copy(plan.approvals)
    }
  };
}
export function approvalMigrationCommand(state, action, payload, user) {
  const s = copy(state),
    d = s.docs[payload.document];
  check(d, '指定业务实例不存在');
  const actor = requireAccess(
    s,
    effectiveUser(s, user),
    action === 'draft' ? 'create' : action === 'save' ? 'save' : action === 'submit' ? 'submit' : 'approve',
    d,
    'AUTH'
  );
  requireAccess(s, actor, 'read', d, d.code);
  check(payload.requestId && typeof payload.requestId === 'string', '迁移申请须具名请求编号');
  const existing = Object.values(s.docs).flatMap(doc =>
    (doc.approvalMigrations || []).filter(r => r.id === payload.requestId).map(r => ({document: doc.id, request: r}))
  );
  check(existing.length <= 1 && existing.every(r => r.document === d.id), '请求编号已用于其他业务实例');
  let r = d.approvalMigrations?.find(r => r.id === payload.requestId);
  if (action === 'draft') {
    if (r) {
      check(r.maker === actor.id && r.reason === (payload.reason || ''), '请求编号已用于不同申请');
      return state;
    }
    const preview = previewApprovalMigration(s, d);
    r = {
      preview,
      id: payload.requestId,
      document: d.id,
      maker: actor.id,
      reason: payload.reason || '',
      status: '草稿',
      revision: 1,
      history: []
    };
    (d.approvalMigrations ||= []).push(r);
  } else {
    check(r, '迁移申请不存在');
    if (action === 'save' && r.maker === actor.id && r.lastSave?.revision === payload.revision) {
      check(r.lastSave.reason === String(payload.reason || ''), '相同编辑请求不能提交不同内容');
      return state;
    }
    check(payload.revision === r.revision, '迁移申请版本已变化，请重新打开');
    if (action === 'approve' && r.status === '已批准') {
      check(r.review?.user === actor.id && payload.reason === r.review.reason, '原批准人只能按同内容重试该请求');
      check(
        d.approvalMigrationApplied?.id === r.id && d.approvalMigrationApplied?.seal === appliedSeal(r),
        '旧迁移不能重放覆盖新承接'
      );
      requireApprovalMigration(d);
      return state;
    }
    if (action === 'save') {
      check(r.maker === actor.id && ['草稿', '已退回'].includes(r.status), '只有申请人可修改未批准申请');
      if (r.status === '已退回') r.history.push(copy({...r, history: undefined}));
      r.preview = previewApprovalMigration(s, d);
      r.reason = String(payload.reason || '');
      r.lastSave = {revision: r.revision, reason: r.reason};
      r.status = '草稿';
      r.revision++;
      delete r.submitted;
      delete r.review;
    } else if (action === 'submit') {
      if (r.maker === actor.id && r.status === '待审核') {
        check(payload.reason === undefined || payload.reason === r.submitted?.reason, '同请求不能更换送审内容');
        return state;
      }
      check(payload.reason === undefined || payload.reason === r.reason, '理由已变化，请先保存');
      check(r.maker === actor.id && r.status === '草稿', '只有申请人可提交草稿');
      check(r.reason.trim(), '请填写迁移理由');
      const preview = previewApprovalMigration(s, d);
      check(fingerprint(preview) === fingerprint(r.preview), '保存后实例或新授权已变化，请重新核对并保存迁移申请');
      r.submitted = {...preview, reason: r.reason, maker: r.maker, revision: r.revision};
      r.status = '待审核';
    } else if (['approve', 'reject'].includes(action)) {
      check(
        r.status === '待审核' &&
          actor.id !== r.maker &&
          actor.id !== d.maker &&
          ['审核员', '记账员'].includes(actor.role),
        '迁移须由独立审核岗位办理，不得本人批准'
      );
      check(String(payload.reason || '').trim(), '请填写迁移复核意见');
      if (action === 'approve') {
        const fresh = {...previewApprovalMigration(s, d), reason: r.reason, maker: r.maker, revision: r.revision};
        check(fingerprint(fresh) === fingerprint(r.submitted), '原实例、申请内容或新授权已变化，请退回修订后重新送审');
        r.after = {plan: copy(fresh.plan), authority: copy(fresh.to)};
        d.approvalPlan = copy(r.after.plan);
        d.approvalAuthority = copy(r.after.authority);
        d.version++;
      }
      r.status = action === 'approve' ? '已批准' : '已退回';
      r.review = {user: actor.id, role: actor.role, date: today(s), reason: payload.reason};
      if (action === 'approve') d.approvalMigrationApplied = {id: r.id, revision: r.revision, seal: appliedSeal(r)};
    } else check(false, '未知迁移动作');
  }
  audit(s, d.id, actor, '审批实例迁移' + action, r.id + ' · ' + r.status);
  s.revision = (s.revision || 0) + 1;
  return s;
}
