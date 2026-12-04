// F-REC-N05 production countersign of a submitted recipe version and F-REC-N07 the itemised impact assessment of
// plans and released work orders once that version is published. History is never rewritten: a released work order
// keeps the recipe snapshot it was released with; a different recipe for it is a change-control decision the
// enterprise has not confirmed yet, so the prototype only records "维持原版本" for it.
import {copy, requireThat as check, notApprover, docApprovers, audit} from './core.mjs';
import {requireAccess} from './authorization.mjs';
import {physicalQuantity} from './configuration.mjs';
import {routeForRecipeTemplate} from './production.mjs';
import {productionPhysicalSource} from './production-count.mjs';

export const countersignItems = ['换线', '设备', '计量能力'];
export const countersignDecisions = ['通过', '不通过'];
export const impactDecisions = ['维持原版本', '转变更'];
const stable = value =>
  Array.isArray(value)
    ? value.map(stable)
    : value && typeof value === 'object'
      ? Object.fromEntries(
          Object.keys(value)
            .sort()
            .map(key => [key, stable(value[key])])
        )
      : value;
const snapshotFingerprint = d =>
  JSON.stringify(
    stable({
      date: d.snapshot?.date ?? null,
      fields: d.snapshot?.fields ?? null,
      lines: d.snapshot?.lines ?? null,
      route: d.snapshot?.routeSnapshot ?? null
    })
  );
const today = (s, d) => s.accessDate || d.date;
const text = value => String(value ?? '').trim();

function currentRecipeBaseline(s, d) {
  return (
    (s.published || [])
      .filter(
        row =>
          row.code === 'REC' &&
          row.status === '有效' &&
          row.org === d.org &&
          row.fields?.['产品'] === d.fields['产品'] &&
          row.source !== d.id
      )
      .at(-1) || null
  );
}
function recipeCandidateFingerprint(d) {
  return JSON.stringify(
    stable({
      product: d.fields['产品'],
      routeVersion: d.fields['路线版本'],
      routeTemplate: d.fields['路线模板'],
      recipeVersion: d.fields['配方版本'],
      baseline: d.fields['基准产量'],
      tolerance: d.fields['容差'],
      reuse: d.fields['回用比例'],
      conclusion: text(d.fields['影响结论']),
      lines: d.lines.map(line => ({
        id: line.id,
        item: line.item,
        qty: line.qty,
        unit: line.unit,
        phase: line.phase,
        loss: line.loss
      })),
      route: d.routeSnapshot || null
    })
  );
}
const recipeLines = rows =>
  (rows || []).map(line => ({
    id: line.id,
    item: line.item,
    qty: line.qty,
    unit: line.unit,
    phase: line.phase,
    loss: line.loss
  }));
function materialUses(s, lines, on, org) {
  return [...new Set(lines.map(line => line.item))].map(item => {
    const record = (s.published || [])
      .filter(
        row =>
          row.code === 'MD' &&
          row.status === '有效' &&
          row.org === org &&
          row.fields?.['产品'] === item &&
          (row.fields?.['生效日期'] || row.fields?.['有效日期'] || row.date || '') <= on
      )
      .at(-1);
    return {
      item,
      materialVersion: record?.source || '',
      use: record?.fields?.['用途'] || '',
      market: record?.fields?.['目标市场'] || ''
    };
  });
}

// GAP-04 / F-REC-N02: the author reviews candidate material, process, use and WIP impact before submission.
export function previewRecipeSubmissionImpact(s, d, user = {id: d.maker}) {
  if (d.code !== 'REC') return null;
  const conclusion = text(d.fields['影响结论']);
  const previous = currentRecipeBaseline(s, d),
    before = recipeLines(previous?.lines),
    after = recipeLines(d.lines),
    on = today(s, d);
  return {
    candidate: {
      document: d.id,
      version: d.version,
      recipeVersion: d.fields['配方版本'],
      fingerprint: recipeCandidateFingerprint(d)
    },
    previous: previous
      ? {
          document: previous.source,
          version: previous.version,
          recipeVersion: previous.fields?.['配方版本'] || '',
          lines: before,
          route: copy(previous.routeSnapshot || null)
        }
      : null,
    changes: {
      materials: {before, after},
      process: {
        before: [...new Set(before.map(line => line.phase).filter(Boolean))],
        after: [...new Set(after.map(line => line.phase).filter(Boolean))],
        routeBefore: previous?.fields?.['路线模板'] || '',
        routeAfter: d.fields['路线模板']
      },
      uses: {before: materialUses(s, before, on, d.org), after: materialUses(s, after, on, d.org)}
    },
    affectedWip: recipeImpactRows(s, d).map(row => ({
      object: row.object,
      kind: row.kind,
      status: row.status,
      planVersion: row.planVersion,
      recipe: row.recipe,
      recipeVersion: row.recipeVersion
    })),
    conclusion,
    assessor: user.id,
    assessedAt: on
  };
}
export function recipeSubmissionImpactForView(s, d, candidate = d, user = {id: d.maker}) {
  return ['草稿', '已退回'].includes(d.status)
    ? previewRecipeSubmissionImpact(s, candidate, user)
    : d.recipeSubmissionImpact || null;
}
export function captureRecipeSubmissionImpact(s, d, user) {
  if (d.code !== 'REC') return null;
  check(text(d.fields['影响结论']), '请填写配方提交前影响结论；该结论用于明确确认当前只读影响预览');
  const assessment = previewRecipeSubmissionImpact(s, d, user);
  d.recipeSubmissionImpact = assessment;
  return assessment;
}
export function requireRecipeSubmissionImpact(s, d) {
  if (d.code !== 'REC') return null;
  const assessment = d.recipeSubmissionImpact,
    snapshot = d.snapshot?.recipeSubmissionImpact;
  check(assessment && snapshot, '配方缺少送审前原料、工序、用途及在制影响分析，须退回重新评估');
  check(
    assessment.candidate.fingerprint === recipeCandidateFingerprint(d) &&
      JSON.stringify(stable(snapshot)) === JSON.stringify(stable(assessment)),
    '配方候选内容已改变，原提交前影响分析失效，须退回重新评估'
  );
  const previous = currentRecipeBaseline(s, d);
  check(
    (assessment.previous?.document || null) === (previous?.source || null) &&
      (assessment.previous?.version || null) === (previous?.version || null),
    '当前有效原配方版本已变化，须退回重新评估'
  );
  return assessment;
}

// Facts the countersigner sees beside each item; the decision itself is the production lead's.
export function recipeCountersignFacts(s, d) {
  const fields = d.snapshot?.fields || d.fields,
    lines = d.snapshot?.lines || d.lines,
    route = d.routeSnapshot?.definition || routeForRecipeTemplate(fields?.['路线模板']);
  const units = lines
    .map(line => {
      try {
        physicalQuantity(line, s, d.date, d.org);
        return null;
      } catch (error) {
        return `${line.item || '未选物料'}：${error.message}`;
      }
    })
    .filter(Boolean);
  return [
    {item: '换线', fact: route ? `路线 ${route.key}：${route.steps.join(' → ')}` : '路线模板未对应有效生产路线'},
    {
      item: '设备',
      fact: !route
        ? '路线未确定'
        : route.needsEquipment
          ? `本路线需要设备预约；已登记设备：${(s.equipment || []).map(e => `${e.id}（${e.state}）`).join('、') || '无'}`
          : '本路线无需设备预约'
    },
    {
      item: '计量能力',
      fact: !lines.length
        ? '配方尚无组成行'
        : units.length
          ? '计量换算缺失：' + units.join('；')
          : `${lines.length} 行组成均可换算为基本单位 kg`
    }
  ];
}
// Why the version cannot be published for lack of a production countersign on the very version quality approved.
export function recipeCountersignBlock(d) {
  if (d?.code !== 'REC') return '';
  const sign = d.productionCountersign;
  if (!sign) return '缺少生产会签（换线、设备、计量能力）';
  if (sign.snapshotVersion !== d.snapshot?.version || sign.snapshotFingerprint !== snapshotFingerprint(d))
    return '生产会签对应的送审版本已变化，须重新会签';
  if (sign.conclusion !== '通过') return '生产会签未通过';
  return '';
}
export function requireRecipeCountersign(d) {
  const block = recipeCountersignBlock(d);
  check(!block, '配方发布须质量批准与生产会签均基于同一送审版本完成：' + block);
  return d.productionCountersign;
}
function impactKind(s, plan) {
  if (plan.status === '待审核') return '待审核计划';
  if (plan.status === '已批准') return '已批准未下达计划';
  if (plan.status !== '已完成' || !s.workOrders?.[plan.id]) return '';
  const production = Object.values(s.docs).filter(
    x => ['ISS', 'EXEC', 'FIN'].includes(x.code) && (x.fields?.['工单'] === plan.id || x.source === plan.id)
  );
  const open =
    production.some(x => !['已完成', '已取消'].includes(x.status)) ||
    !production.some(x => x.code === 'FIN' && x.status === '已完成');
  if (open) return '已下达未完工工单';
  try {
    const physical = productionPhysicalSource(s, plan.id, today(s, plan));
    return physical.wip > 0 || physical.lineRows.some(row => row.qty > 0) ? '已下达未完工工单' : '';
  } catch {
    return '已下达未完工工单';
  }
}
// Plans and released, unfinished work orders of the same organisation and product that still use another recipe.
// Drafts and returned plans capture a published recipe again when they are submitted.
export function recipeImpactRows(s, recipe) {
  return Object.values(s.docs)
    .filter(plan => plan.code === 'PLAN' && plan.org === recipe.org && plan.fields?.['产品'] === recipe.fields['产品'])
    .flatMap(plan => {
      const kind = impactKind(s, plan),
        source = plan.recipeSnapshot?.source || plan.fields['配方版本'];
      if (!kind || source === recipe.id) return [];
      return [
        {
          object: plan.id,
          kind,
          status: plan.status,
          planVersion: plan.version,
          recipe: source || '',
          recipeVersion: plan.recipeSnapshot?.version || '',
          decision: '',
          reason: '',
          by: '',
          at: '',
          requestId: '',
          fingerprint: '',
          history: []
        }
      ];
    });
}
// Called by the publication of the version (execute REC): records which objects the planner must take over one by one.
export function startRecipeImpact(s, recipe, user) {
  const rows = recipeImpactRows(s, recipe);
  recipe.releaseBasis = {
    snapshotVersion: recipe.snapshot?.version,
    qualityApprovals: copy(recipe.approvalPlan?.approvals || []),
    productionCountersign: copy(recipe.productionCountersign || null)
  };
  recipe.impactAssessment = {
    status: rows.length ? '待评估' : '无影响',
    createdBy: user.id,
    createdAt: today(s, recipe),
    rows
  };
  return recipe.impactAssessment;
}
const decided = assessment => assessment.rows.every(row => row.decision);
function countersign(s, d, payload, user) {
  check(['待审核', '已批准'].includes(d.status) && d.snapshot, '只有已提交且尚未发布的配方版本可以办理生产会签');
  user = requireAccess(s, user, 'execute', d, 'REC');
  check(user.role === '执行员', '生产会签须由生产负责人（执行员）办理');
  check(user.id !== d.maker, '配方起草人不能会签本人起草的配方');
  notApprover(docApprovers(d), user);
  const requestId = String(payload.requestId || '').trim();
  check(requestId, '生产会签缺少本次办理标识');
  const rows = Array.isArray(payload.items) ? payload.items : [];
  check(
    rows.length === countersignItems.length &&
      countersignItems.every(name => rows.filter(row => row.item === name).length === 1),
    '生产会签须逐项登记换线、设备、计量能力三项结论'
  );
  const items = countersignItems.map(name => {
    const row = rows.find(entry => entry.item === name);
    return {item: name, decision: row.decision, basis: String(row.basis || '').trim()};
  });
  for (const row of items) {
    check(countersignDecisions.includes(row.decision), `请选择「${row.item}」会签结论`);
    check(row.basis, `请填写「${row.item}」会签依据`);
  }
  const fingerprint = JSON.stringify({snapshotVersion: d.snapshot.version, snapshot: snapshotFingerprint(d), items});
  const current = d.productionCountersign;
  if (current?.requestId === requestId) {
    check(current.fingerprint === fingerprint && current.by === user.id, '同一生产会签标识对应不同内容');
    return false;
  }
  check(
    !(d.productionCountersignHistory || []).some(row => row.requestId === requestId),
    '该办理标识已用于先前的生产会签'
  );
  // The same conclusions on the same version are already recorded.
  if (current && current.fingerprint === fingerprint && current.by === user.id && !recipeCountersignBlock(d))
    return false;
  if (current) (d.productionCountersignHistory ||= []).push(copy(current));
  const passed = items.every(row => row.decision === '通过'),
    at = today(s, d);
  d.productionCountersign = {
    conclusion: passed ? '通过' : '不通过',
    requestId,
    fingerprint,
    snapshotVersion: d.snapshot.version,
    snapshotFingerprint: snapshotFingerprint(d),
    items,
    by: user.id,
    at
  };
  if (!passed) {
    const reason =
      '生产会签不通过：' +
      items
        .filter(row => row.decision === '不通过')
        .map(row => row.item + '（' + row.basis + '）')
        .join('；');
    (d.approvalHistory ||= []).push({
      round: (d.approvalHistory?.length || 0) + 1,
      version: d.version,
      result: '已退回',
      kind: '生产会签',
      reviewer: user.id,
      reason,
      approvals: copy(d.approvalPlan?.approvals || []),
      snapshot: copy(d.snapshot),
      at
    });
    d.status = '已退回';
    d.approval = '已退回';
    d.reviewer = user.name;
    d.reviewNote = reason;
    d.execution = '生产会签退回';
  } else d.execution = d.status === '已批准' ? '生产会签已通过' : '生产会签已通过，待质量审核';
  return passed ? '生产会签通过' : '生产会签退回';
}
function impact(s, d, payload, user) {
  const assessment = d.impactAssessment;
  check(d.status === '已完成' && assessment, '配方发布后才评估已下达批次');
  user = requireAccess(s, user, 'execute', d, 'REC');
  check(['经办员', '执行员'].includes(user.role), '影响评估须由计划岗位办理');
  notApprover(docApprovers(d), user);
  const row = assessment.rows.find(entry => entry.object === payload.object);
  check(row, '影响清单中没有该对象');
  const plan = s.docs[row.object];
  requireAccess(s, user, 'read', plan, 'PLAN');
  const requestId = String(payload.requestId || '').trim(),
    reason = String(payload.reason || '').trim(),
    decision = payload.decision;
  check(requestId, '影响评估缺少本次办理标识');
  const fingerprint = JSON.stringify({object: row.object, decision, reason});
  if (row.requestId === requestId) {
    check(row.fingerprint === fingerprint && row.by === user.id, '同一影响评估标识对应不同内容');
    return false;
  }
  check(!row.history.some(entry => entry.requestId === requestId), '该办理标识已用于先前的承接登记');
  check(impactDecisions.includes(decision), '请选择承接方式：维持原版本或转变更');
  check(reason, decision === '转变更' ? '请填写变更依据' : '请填写维持原版本的依据');
  check(
    plan && impactKind(s, plan) === row.kind && plan.status === row.status,
    '影响对象状态已变化，请刷新影响清单后重新登记'
  );
  check(
    decision !== '转变更' || row.kind !== '已下达未完工工单',
    '已下达工单改用新配方所需的变更依据与审批属企业变更控制口径（待确认）；原型不切换已下达批次的配方，只能登记维持原版本'
  );
  if (row.decision) {
    check(reason !== row.reason, '改变已登记的承接决定须填写新的依据');
    row.history.push({
      decision: row.decision,
      reason: row.reason,
      by: row.by,
      at: row.at,
      requestId: row.requestId,
      fingerprint: row.fingerprint
    });
  }
  Object.assign(row, {
    decision,
    reason,
    by: user.id,
    at: today(s, d),
    requestId,
    fingerprint,
    followUp: decision === '转变更' ? '原计划由原经办人取消后，按新配方版本重建计划' : ''
  });
  assessment.status = decided(assessment) ? '已承接' : '待评估';
  return row.object + ' · ' + decision;
}
// Re-reads the affected objects: undecided rows take the current status; an object that no longer uses another
// recipe (cancelled, finished, or now on this version) is closed by the system with that fact.
function refresh(s, d, user) {
  const assessment = d.impactAssessment;
  check(d.status === '已完成' && assessment, '配方发布后才评估已下达批次');
  user = requireAccess(s, user, 'execute', d, 'REC');
  check(['经办员', '执行员'].includes(user.role), '影响评估须由计划岗位办理');
  notApprover(docApprovers(d), user);
  const current = recipeImpactRows(s, d),
    at = today(s, d);
  for (const row of assessment.rows.filter(entry => !entry.decision)) {
    const fresh = current.find(entry => entry.object === row.object);
    if (fresh)
      Object.assign(row, {
        kind: fresh.kind,
        status: fresh.status,
        planVersion: fresh.planVersion,
        recipe: fresh.recipe,
        recipeVersion: fresh.recipeVersion
      });
    else
      Object.assign(row, {
        status: s.docs[row.object]?.status || row.status,
        decision: '已不受影响',
        reason: '刷新时该对象已取消、已完工或已改用本配方版本',
        by: '系统',
        at
      });
  }
  for (const fresh of current)
    if (!assessment.rows.some(row => row.object === fresh.object)) assessment.rows.push(fresh);
  assessment.status = !assessment.rows.length ? '无影响' : decided(assessment) ? '已承接' : '待评估';
  assessment.refreshedAt = at;
  assessment.refreshedBy = user.id;
  return '影响清单已刷新';
}
export function recipeAction(state, action, payload, user) {
  const s = copy(state),
    d = s.docs[payload.id];
  check(d?.code === 'REC', '配方版本不存在');
  check(payload.version === undefined || payload.version === d.version, '配方已在其他窗口更新，请刷新后重试');
  const result =
    action === 'countersign'
      ? countersign(s, d, payload, user)
      : action === 'impact'
        ? impact(s, d, payload, user)
        : action === 'refreshImpact'
          ? refresh(s, d, user)
          : (() => {
              throw Error('不支持的配方办理动作');
            })();
  if (result === false) return s;
  d.version++;
  audit(
    s,
    d.id,
    user,
    {countersign: '生产会签', impact: '登记发布影响承接', refreshImpact: '刷新发布影响清单'}[action],
    result
  );
  s.revision++;
  return s;
}
