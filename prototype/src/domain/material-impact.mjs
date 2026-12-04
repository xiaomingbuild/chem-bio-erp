import {copy, requireThat as check, validDate, validDateTime, quantity} from './core.mjs';
import {stableConfigurationValue as signature} from './configuration-rules.mjs';
import {productionPhysicalSource} from './production-count.mjs';
import {executionBaseQuantities} from './weighing-control.mjs';

const text = value => typeof value === 'string' && value.trim().length > 0;
const same = (a, b) => signature(a) === signature(b);
const identity = row => row.materialIdentity || row.source || row.id;
const version = row => row.materialVersion ?? 1;
// Undefined optional object metadata has no JSON value. Preserve missing vs null;
// reject non-JSON evidence instead of silently converting it to another fact.
function data(value, seen = new Set()) {
  if (value === null || ['string', 'boolean'].includes(typeof value)) return value;
  if (typeof value === 'number') {
    check(Number.isFinite(value), '影响依据须是有限 JSON 数据');
    return value;
  }
  check(
    value &&
      typeof value === 'object' &&
      !seen.has(value) &&
      (Array.isArray(value) || Object.getPrototypeOf(value) === Object.prototype),
    '影响依据须是可备份的 JSON 数据'
  );
  seen.add(value);
  const result = Array.isArray(value)
    ? value.map(row => data(row, seen))
    : Object.fromEntries(
        Object.entries(value)
          .filter(([, v]) => v !== undefined)
          .map(([key, v]) => [key, data(v, seen)])
      );
  seen.delete(value);
  return result;
}
const seal = body => ({...body, fingerprint: signature(body)});
const reseal = record => {
  const {fingerprint, ...body} = record;
  return seal(body);
};
function integrity(record) {
  check(record && text(record.fingerprint), '缺少影响依据指纹');
  const {fingerprint, ...body} = record;
  check(signature(body) === fingerprint, '影响原始依据或派生内容已变化');
  return body;
}
export function materialPublicationContract(state, id) {
  const matches = (state.published || []).filter(row => row.code === 'MD' && row.source === id),
    d = state.docs[id];
  check(
    matches.length === 1 && d?.code === 'MD' && d.status === '已完成' && d.approval === '已批准',
    '只有实际完成批准发布的物料版本可下发影响'
  );
  const p = matches[0];
  check(
    p.org === d.org &&
      identity(p) === (d.materialIdentity || d.id) &&
      version(p) === (d.materialVersion || 1) &&
      Number.isSafeInteger(version(p)) &&
      version(p) > 0,
    '物料发布身份、组织或不可变版本不一致'
  );
  check(
    ['有效', '停用'].includes(p.status) && same(p.fields, d.fields) && same(p.lines, d.lines),
    '物料已发布内容与原单据不一致'
  );
  check(
    d.snapshot && same(d.snapshot.lines, d.lines) && same(d.snapshot.fields, d.fields),
    '物料原批准版本或内容不一致'
  );
  if (version(p) > 1) {
    const prior = (state.published || []).find(
      row => row.source === d.materialRevisionOf && row.code === 'MD' && row.org === d.org
    );
    check(
      prior && identity(prior) === identity(p) && version(prior) + 1 === version(p),
      '物料新版缺少同身份连续已发布前版'
    );
  }
  const origin = data({
    id: d.id,
    code: d.code,
    org: d.org,
    date: d.date,
    maker: d.maker,
    approval: d.approval,
    status: d.status,
    materialIdentity: d.materialIdentity,
    materialVersion: d.materialVersion,
    materialCode: d.materialCode,
    materialRevisionOf: d.materialRevisionOf,
    fields: d.fields,
    lines: d.lines,
    snapshot: d.snapshot,
    codingSnapshot: d.codingSnapshot,
    classSnapshot: d.classSnapshot,
    regulatoryClassification: d.regulatoryClassification,
    complianceSnapshot: d.complianceSnapshot,
    masterReview: d.masterReview
  });
  return seal({identity: identity(p), version: version(p), source: id, org: p.org, published: data(p), origin});
}
function changes(before, after, path = '', rows = []) {
  const keys = new Set([...Object.keys(before || {}), ...Object.keys(after || {})]);
  for (const key of keys) {
    const a = Object.hasOwn(before || {}, key),
      b = Object.hasOwn(after || {}, key),
      left = before?.[key],
      right = after?.[key],
      where = path ? `${path}.${key}` : key;
    if (a && b && same(left, right)) continue;
    if (
      a &&
      b &&
      left &&
      right &&
      !Array.isArray(left) &&
      !Array.isArray(right) &&
      typeof left === 'object' &&
      typeof right === 'object'
    )
      changes(left, right, where, rows);
    else
      rows.push({
        path: where,
        before: a ? {present: true, value: data(left)} : {present: false},
        after: b ? {present: true, value: data(right)} : {present: false}
      });
  }
  return rows;
}
export function materialDifferenceContract(previous, next) {
  integrity(previous);
  integrity(next);
  check(
    previous.org === next.org && previous.identity === next.identity && previous.version < next.version,
    '物料差异须比较同组织同身份的实际旧版与新版'
  );
  return changes(previous.published, next.published).filter(
    row => !['source', 'version', 'materialVersion', 'status'].includes(row.path)
  );
}
function verified(state, source, ref, path, item) {
  check(
    ref.org === source.org && text(ref.source) && Number.isSafeInteger(ref.version),
    '物料引用缺少组织、原版来源或版本'
  );
  const old = materialPublicationContract(state, ref.source);
  check(
    old.identity === ref.id && old.version === ref.version && old.published.fields?.['产品'] === item,
    '物料引用身份、版本或行物料与实际原版不一致'
  );
  if (old.identity !== source.identity || old.version >= source.version) return null;
  return {
    kind: '已核对身份引用',
    identityUnverified: false,
    path,
    item,
    reference: data(ref),
    previous: old,
    differences: materialDifferenceContract(old, source)
  };
}
function references(state, plan, source) {
  const work = state.workOrders?.[plan.id],
    result = [],
    names = new Set(
      (state.published || [])
        .filter(row => row.code === 'MD' && row.org === source.org && identity(row) === source.identity)
        .map(row => row.fields?.['产品'])
    );
  const clue = (path, item, original, reason) => {
    if (names.has(item))
      result.push({kind: '旧来源待核对', identityUnverified: true, path, item, original: data(original), reason});
  };
  for (const [path, part] of [
    ['plan', plan],
    ['plan.snapshot', plan.snapshot]
  ].filter(([, p]) => p)) {
    const refs = (part.materialReferences || []).filter(ref => ref.line === 'product');
    if (refs.length) {
      check(refs.length === 1, '计划产品引用重复');
      const hit = verified(state, source, refs[0], path + '.materialReferences[product]', part.fields?.['产品']);
      if (hit) result.push(hit);
    } else
      clue(
        path + '.fields.产品',
        part.fields?.['产品'],
        part.fields || {},
        '原计划产品没有稳定物料来源，不能用当前同名档案补造身份'
      );
  }
  const paths = [
    ['plan.recipeSnapshot.lines', plan.recipeSnapshot?.lines],
    ['plan.snapshot.recipeSnapshot.lines', plan.snapshot?.recipeSnapshot?.lines],
    ['workOrder.recipe.lines', work?.recipe?.lines],
    ['workOrder.approvedMaterials', work?.approvedMaterials]
  ];
  for (const [path, lines] of paths)
    for (const [index, line] of (lines || []).entries())
      clue(`${path}[${index}]`, line.item, line, '冻结原料行只有名称，须核对原批准物料身份');
  for (const [index, lot] of (work?.materialLots || []).entries()) {
    const path = `workOrder.materialLots[${index}]`,
      issue = state.docs[lot.source],
      batch = (state.batches || []).find(row => row.id === lot.batch),
      line = issue?.lines?.find(row => row.id === lot.line && row.batch === lot.batch && row.item === lot.item);
    const receipts = (state.moves || [])
      .filter(move => move.batch === lot.batch && move.qty > 0 && state.docs[move.document]?.code === 'RCV')
      .map(move => state.docs[move.document]);
    const receipt = [...new Map(receipts.map(row => [row.id, row])).values()];
    let found = false;
    if (
      issue?.code === 'ISS' &&
      issue.status === '已完成' &&
      issue.org === plan.org &&
      issue.fields?.['工单'] === plan.id &&
      line &&
      batch?.org === plan.org &&
      batch.item === lot.item &&
      receipt.length === 1
    ) {
      const r = receipt[0],
        rLines = r.lines.filter(row => row.batch === lot.batch && row.item === lot.item),
        order = state.docs[r.source || r.fields?.['采购订单']];
      if (
        r.status === '已完成' &&
        r.org === plan.org &&
        rLines.length === 1 &&
        order?.code === 'PO' &&
        order.org === plan.org &&
        ['已批准', '已完成'].includes(order.status)
      ) {
        const refs = (order.materialReferences || []).filter(
          ref => ref.line === (rLines[0].sourceLine || rLines[0].id) && ref.item === lot.item
        );
        if (refs.length === 1 && same(order.materialReferences, order.snapshot?.materialReferences)) {
          const hit = verified(state, source, refs[0], path + '.ISS→RCV→PO.materialReferences', lot.item);
          found = true;
          if (hit)
            result.push({
              ...hit,
              lineage: data({lot, issue, issueLine: line, batch, receipt: r, receiptLine: rLines[0], order})
            });
        }
      }
    }
    if (!found) clue(path, lot.item, lot, '领料原批次到原采购物料身份的完整链尚不能核对');
  }
  return result;
}
function lifecycle(state, plan, on) {
  const work = state.workOrders?.[plan.id],
    children = Object.values(state.docs || {}).filter(
      row =>
        row.org === plan.org &&
        ['ISS', 'EXEC', 'FIN'].includes(row.code) &&
        (row.fields?.['工单'] === plan.id || row.source === plan.id)
    );
  if (!work) {
    if (['已取消', '已作废'].includes(plan.status) && children.every(row => ['已取消', '已作废'].includes(row.status)))
      return {kind: '已终止计划', active: false, proof: data({planStatus: plan.status, children})};
    if (['草稿', '已退回', '待审核', '已批准'].includes(plan.status))
      return {
        kind: plan.status === '已批准' ? '已批准未下达' : plan.status === '待审核' ? '待审核计划' : '草稿待重新预览',
        active: true,
        proof: data({planStatus: plan.status, children})
      };
    return {
      kind: '生产状态待核对',
      active: true,
      unresolved: true,
      reason: '单据状态与工单来源不足以证明已结清',
      proof: data({planStatus: plan.status, children})
    };
  }
  if (!work.materialLots?.length)
    return {
      kind: '未生产或来源待核对',
      active: true,
      unresolved: true,
      reason: '缺少实际领料来源，不能将累计数或一张完工单当作结清',
      proof: data({work, children})
    };
  let physical;
  try {
    physical = productionPhysicalSource(state, plan.id, on);
  } catch (error) {
    return {
      kind: '实物来源待核对',
      active: true,
      unresolved: true,
      reason: error.message,
      proof: data({work, children})
    };
  }
  const open = children.filter(row => !['已完成', '已取消', '已作废'].includes(row.status));
  const target = Number(plan.snapshot?.fields?.['计划数量'] ?? plan.fields?.['计划数量']),
    output = physical.completed + Number(work.opening?.completed || 0);
  const remaining = [];
  for (const finish of children.filter(row => row.code === 'FIN' && row.status === '已完成')) {
    const entries = finish.finishSourceAllocations || [],
      ids = new Set();
    for (const entry of entries) {
      if (
        !text(entry.id) ||
        ids.has(entry.id) ||
        !Number.isFinite(entry.sourceQty) ||
        entry.sourceQty <= 0 ||
        [entry.outputQty, entry.sampleQty ?? 0, entry.lossQty ?? 0].some(value => !Number.isFinite(value) || value < 0)
      )
        remaining.push({source: finish.id, reason: '完工分配身份或数量待核对'});
      ids.add(entry.id);
    }
  }
  for (const execution of children.filter(row => row.code === 'EXEC' && row.status === '已完成')) {
    // WP-FIX AUD-1-quality-production-1 (QA-12): allocations are in kg, so the report input is read in kg (a report may be stated in g or t).
    let input;
    try {
      input = executionBaseQuantities(state, execution).qty;
    } catch {
      input = NaN;
    }
    const allocations = children
      .filter(row => row.code === 'FIN' && row.status === '已完成')
      .flatMap(row => row.finishSourceAllocations || [])
      .filter(row => row.source === execution.id);
    if (
      !Number.isFinite(input) ||
      !allocations.length ||
      allocations.some(
        row =>
          !Number.isFinite(row.sourceQty) ||
          row.sourceQty !== quantity(Number(row.outputQty) + Number(row.sampleQty || 0) + Number(row.lossQty || 0))
      )
    )
      remaining.push({source: execution.id, reason: '报工完工来源分配待核对'});
    else {
      const used = quantity(allocations.reduce((n, row) => n + row.sourceQty, 0));
      if (used !== input)
        remaining.push({
          source: execution.id,
          remaining: quantity(input - used),
          reason: used > input ? '来源分配矛盾' : '报工尚有未分配来源'
        });
    }
  }
  const unsettled =
    physical.lineRows.some(row => row.qty > 0) ||
    physical.wip > 0 ||
    open.length > 0 ||
    remaining.length > 0 ||
    !Number.isFinite(target) ||
    target <= 0 ||
    output < target;
  return {
    kind: unsettled ? '已下达未结清工单' : '实物及计划目标已核对结清',
    active: unsettled,
    proof: data({
      physical,
      approvedTarget: Number.isFinite(target) ? target : null,
      completed: output,
      open,
      remaining,
      opening: work.opening || null
    })
  };
}
function rowContract(state, plan, source, on) {
  const refs = references(state, plan, source);
  if (!refs.length) return null;
  const life = lifecycle(state, plan, on),
    basis = data({
      object: plan.id,
      org: plan.org,
      planVersion: plan.version,
      plan,
      workOrder: state.workOrders?.[plan.id] || null,
      references: refs,
      lifecycle: life
    });
  return {object: plan.id, org: plan.org, basis, fingerprint: signature(basis), receipt: null, history: []};
}
export function materialImpactRowsContract(state, id, on, {includeClosed = false} = {}) {
  validDate(on);
  const source = materialPublicationContract(state, id);
  check(on >= source.origin.date, '影响识别日期不能早于物料版本发布日期');
  return Object.values(state.docs || {})
    .filter(plan => plan.code === 'PLAN' && plan.org === source.org)
    .map(plan => rowContract(state, plan, source, on))
    .filter(row => row && (includeClosed || row.basis.lifecycle.active));
}
const status = rows =>
  !rows.length
    ? '无影响'
    : rows.every(row => row.closedObservation || (row.receipt && row.receipt.decision !== '待核对'))
      ? '已接收'
      : '待接收';
export function materialImpactAssessmentContract(state, id, on) {
  const publication = materialPublicationContract(state, id),
    rows = materialImpactRowsContract(state, id, on);
  return seal({
    contractVersion: 1,
    source: id,
    org: publication.org,
    publication,
    on,
    revision: 1,
    status: status(rows),
    rows,
    requests: []
  });
}
function assessmentIntegrity(state, assessment) {
  integrity(assessment);
  check(
    assessment?.contractVersion === 1 &&
      assessment.source === assessment.publication?.source &&
      assessment.org === assessment.publication?.org &&
      Number.isSafeInteger(assessment.revision) &&
      assessment.revision > 0,
    '影响清单版本、来源或组织无效'
  );
  integrity(assessment.publication);
  check(
    same(assessment.publication, materialPublicationContract(state, assessment.publication.source)),
    '物料发布源已变化'
  );
  const objects = new Set();
  for (const row of assessment.rows) {
    check(
      !objects.has(row.object) &&
        row.object === row.basis?.object &&
        row.org === assessment.publication.org &&
        row.org === row.basis.org &&
        row.fingerprint === signature(row.basis),
      '影响对象重复或原始依据已变化'
    );
    objects.add(row.object);
  }
}
function actorAllowed(actor, row) {
  check(
    text(actor?.id) &&
      ['经办员', '执行员'].includes(actor.role) &&
      actor.org === row.org &&
      Array.isArray(actor.objects) &&
      actor.objects.includes(row.object),
    '仅具备该对象范围的计划岗位可接收影响'
  );
}
export function receiveMaterialImpactContract(state, assessment, input, actor) {
  assessmentIntegrity(state, assessment);
  const row = assessment.rows.find(row => row.object === input.object);
  check(row, '影响清单没有该对象');
  actorAllowed(actor, row);
  check(
    input.publication === assessment.publication.fingerprint &&
      text(input.requestId) &&
      text(input.reason) &&
      ['维持原版本', '请求受控变更', '待核对'].includes(input.decision),
    '接收须绑定本物料版本、请求、处置意见与依据'
  );
  const at = validDateTime(input.at);
  check(
    at.slice(0, 10) >= assessment.on && at.slice(0, 10) <= (state.accessDate || assessment.on),
    '接收时间超出可办理业务日期'
  );
  const fingerprint = signature({input, actor: actor.id}),
    prior = assessment.requests.find(row => row.id === input.requestId);
  if (prior) {
    check(prior.fingerprint === fingerprint, '同一接收请求对应不同内容或人员');
    return copy(assessment);
  }
  check(
    input.expectedRevision === assessment.revision &&
      input.expectedDocumentVersion === state.docs[assessment.publication.source].version,
    '影响清单或物料详情已更新'
  );
  const current = materialImpactRowsContract(state, assessment.publication.source, state.accessDate || assessment.on, {
    includeClosed: true
  }).find(fresh => fresh.object === row.object);
  check(
    current && current.fingerprint === row.fingerprint && input.objectFingerprint === row.fingerprint,
    '影响对象依据已变化，请显式刷新；原输入保留'
  );
  check(row.basis.lifecycle.active && !row.closedObservation, '当前对象已明确结清或终止');
  check(
    input.decision === '待核对' ||
      (!row.basis.references.some(ref => ref.identityUnverified) && !row.basis.lifecycle.unresolved),
    '旧来源或实物事实待核对，不能直接标为已承接'
  );
  const receipt = {
    decision: input.decision,
    reason: input.reason,
    by: actor.id,
    at,
    publication: input.publication,
    objectFingerprint: row.fingerprint,
    requestId: input.requestId,
    followUp: input.decision === '请求受控变更' ? '待原责任人按现有变更程序办理；本接收不批准改单' : ''
  };
  if (row.receipt && same({...row.receipt, requestId: '', at: ''}, {...receipt, requestId: '', at: ''})) {
    const next = copy(assessment);
    next.requests.push({id: input.requestId, fingerprint, object: row.object, receipt: copy(row.receipt)});
    return reseal(next);
  }
  const next = copy(assessment),
    target = next.rows.find(r => r.object === row.object);
  if (target.receipt)
    target.history.push({basis: copy(target.basis), fingerprint: target.fingerprint, receipt: copy(target.receipt)});
  target.receipt = receipt;
  next.requests.push({id: input.requestId, fingerprint, object: row.object, receipt: copy(receipt)});
  next.revision++;
  next.status = status(next.rows);
  return reseal(next);
}
export function refreshMaterialImpactContract(state, assessment, {expectedRevision, on}) {
  assessmentIntegrity(state, assessment);
  check(expectedRevision === assessment.revision, '影响清单已更新');
  validDate(on);
  check(on >= assessment.on && on <= (state.accessDate || on), '刷新日期无效');
  const current = materialImpactRowsContract(state, assessment.publication.source, on, {includeClosed: true}),
    next = copy(assessment);
  for (const row of next.rows) {
    const fresh = current.find(r => r.object === row.object);
    if (!fresh) {
      row.history.push({
        basis: copy(row.basis),
        fingerprint: row.fingerprint,
        receipt: copy(row.receipt),
        observedOn: on,
        reason: '当前原引用已无法核对'
      });
      row.receipt = null;
      row.pendingObservation = {on, reason: '原对象或引用已变化，须核对；未伪造接收或结清'};
      continue;
    }
    if (fresh.fingerprint !== row.fingerprint) {
      row.history.push({
        basis: copy(row.basis),
        fingerprint: row.fingerprint,
        receipt: copy(row.receipt),
        observedOn: on
      });
      Object.assign(row, {basis: fresh.basis, fingerprint: fresh.fingerprint, receipt: null});
      delete row.pendingObservation;
    }
    if (!fresh.basis.lifecycle.active) row.closedObservation = {on, reason: fresh.basis.lifecycle.kind};
    else delete row.closedObservation;
  }
  for (const fresh of current.filter(row => row.basis.lifecycle.active))
    if (!next.rows.some(row => row.object === fresh.object)) next.rows.push(fresh);
  next.on = on;
  next.revision++;
  next.status = status(next.rows);
  return reseal(next);
}
export function resolveMaterialImpact(state, source) {
  const assessment = state.docs?.[source]?.materialImpactAssessment;
  check(assessment?.source === source, '物料发布版本没有唯一影响清单');
  assessmentIntegrity(state, assessment);
  return copy(assessment);
}
