// F-RECOV-N01/N05/N06/N07: recovered material has a completed production source, a source process step, a material-master
// identity and a concentration type; its batch carries the approved target route and reuse quantity; reuse is checked on
// every issue (production.mjs issueMaterials); a period reconciliation confirms the quantity boundary with an input
// fingerprint. Valuation, source-cost offset, plant-wide elimination and remainder value carry-over wait for Q04/Q07 and the
// costing policy: the prototype values nothing here and posts no voucher.
import {copy, requireThat as check, quantity, nextId, periodOf, audit, notApprover, docApprovers} from './core.mjs';
import {requireAccess} from './authorization.mjs';
import {inactiveMaster} from './master-references.mjs';
import {productionRoutes} from './production.mjs';
import {stockAt} from './inventory.mjs';
import {recoveryPolicySnapshot, requireRecoveryPolicySnapshot} from './recovery-policy.mjs';
import {executionBaseQuantities} from './weighing-control.mjs';

export const concentrationTypes = ['质量分数', '体积分数'];
const sum = (rows, key) => rows.reduce((n, row) => n + Number(row[key] || 0), 0);
export function recoverySourceRoute(source) {
  if (source?.code === 'EXEC') return productionRoutes.find(route => route.key === source.fields?.['生产路线']) || null;
  if (source?.code === 'CONT') return productionRoutes.find(route => route.key === '连续装置') || null;
  return null;
}
export function recoverySources(s, org) {
  return Object.values(s.docs).filter(d => ['EXEC', 'CONT'].includes(d.code) && d.status === '已完成' && d.org === org);
}
// Run at submission, approval and execution: the source may not change meaning between them.
export function validateRecoveryRequest(s, d, {expectedPolicy, on = d.date} = {}) {
  const x = d.fields || {},
    sourceId = String(x['来源单'] || '').trim();
  check(sourceId, '请选择回收来源单（已完成的生产报工或连续生产报产）');
  const source = s.docs[sourceId];
  check(
    source && ['EXEC', 'CONT'].includes(source.code) && source.status === '已完成' && source.org === d.org,
    '回收来源须为本组织已完成的生产报工或连续生产报产'
  );
  check(source.date <= d.date, '回收业务日期不能早于来源单日期');
  const route = recoverySourceRoute(source);
  check(route, '来源单缺少有效生产路线');
  const step = String(x['来源工序'] || '').trim();
  check(step, '请选择来源工序');
  check(route.steps.includes(step), `来源工序「${step}」不属于来源生产路线「${route.key}」`);
  const item = String(x['回收物料'] || '').trim();
  check(
    item &&
      (s.published || []).some(p => p.code === 'MD' && p.fields?.['产品'] === item && (!p.org || p.org === d.org)),
    '回收物料须从已发布的物料档案选择'
  );
  const inactive = inactiveMaster(s, 'MD', '产品', item, d.org);
  check(!inactive, `回收物料 ${item} 的物料档案已于 ${inactive?.deactivatedOn} 停用`);
  check(concentrationTypes.includes(x['浓度类型']), '请选择浓度类型');
  check(
    x['浓度类型'] === '质量分数',
    '体积分数不能直接折纯；体积分数的密度换算依据待企业确认（Q04/Q07），确认前请按质量分数登记'
  );
  const target = String(x['目标路线'] || '').trim();
  check(
    productionRoutes.some(row => row.key === target),
    '请选择批准再投的目标路线'
  );
  check(
    target === route.key,
    `目标路线「${target}」不同于来源路线「${route.key}」；跨线利用待 Q04/Q07 确认，确认前不能申请`
  );
  const policy = expectedPolicy
    ? requireRecoveryPolicySnapshot(s, expectedPolicy, on)
    : recoveryPolicySnapshot(s, {item, sourceRoute: route.key, targetRoute: target, date: d.date, org: d.org});
  check(
    policy.context.org === d.org &&
      policy.context.product === item &&
      policy.content.sourceRoute === route.key &&
      policy.content.targetRoute === target,
    '批准回收策略与当前组织、物料或路线不一致'
  );
  check(x['浓度类型'] === policy.content.concentrationType, '浓度类型与已发布回收策略不一致');
  check(
    Number(x['允许比例']) > 0 && Number(x['允许比例']) <= Number(policy.content.maxRatio),
    `允许比例须大于0且不超过策略上限 ${policy.content.maxRatio}`
  );
  // WP-FIX AUD-1-quality-production-14 (§10.3 RE06, §10.4 material balance): the pure component recovered from a production
  // report, cumulated over the live recoveries of the same report, cannot exceed what the report put in (kg).
  if (source.code === 'EXEC' && Number(x['溶液质量']) > 0 && Number(x['质量分数']) > 0) {
    const input = executionBaseQuantities(s, source).qty,
      pure = recoveryQuantities(d).pure;
    const others = Object.values(s.docs).filter(
      o =>
        o.code === 'RECOV' &&
        o.id !== d.id &&
        o.org === d.org &&
        String(o.fields?.['来源单'] || '').trim() === source.id &&
        ['待审核', '已批准', '已完成'].includes(o.status)
    );
    const total = quantity(
      pure +
        others.reduce((n, o) => {
          try {
            return n + recoveryQuantities(o).pure;
          } catch {
            return n;
          }
        }, 0)
    );
    check(
      total <= input,
      `回收折纯量 ${pure} kg${others.length ? `（同一来源累计 ${total} kg）` : ''}超过来源报工 ${source.id} 的实投量 ${input} kg；回收量须与来源物料平衡（§10.3 RE06），请核对溶液质量与质量分数`
    );
  }
  return {
    source: source.id,
    sourceCode: source.code,
    sourceVersion: source.version,
    route: route.key,
    step,
    item,
    targetRoute: target,
    policy
  };
}
// The quantity a recovery batch may be reused, fixed at approval (F-RECOV-N04). The basis of the ratio is a parameter of
// the approved policy (WP-FIX CST-09, Q07): under 接收工单投料比例 the whole batch may be reused and the ratio caps the
// recovered share of each receiving work order (production.mjs issueMaterials); under 回收批溶液质量比例 it is
// solution mass × ratio. A document without its policy keeps the older solution × ratio reading.
export const approvedReuse = (d, policy) =>
  policy?.content?.reuseBasis === '接收工单投料比例'
    ? quantity(Number(d.fields?.['溶液质量'] || 0))
    : quantity(Number(d.fields?.['溶液质量'] || 0) * Number(d.fields?.['允许比例'] || 0));
// WP-FIX CST-09 (§10.4): solution, pure component and standard equivalent are separate quantities with their own names.
// 折纯质量 = 溶液质量 × 质量分数; 标准当量 = 折纯质量 ÷ 指定基准质量分数 (only when a base concentration is given).
export function recoveryQuantities(d) {
  const x = d.fields || {},
    solution = quantity(Number(x['溶液质量'])),
    fraction = Number(x['质量分数']);
  check(solution > 0, '溶液质量须大于零');
  check(fraction > 0 && fraction <= 1, '质量分数须在0到1之间');
  const pure = quantity(solution * fraction),
    rawBase = String(x['基准浓度'] ?? '').trim(),
    base = rawBase === '' ? null : Number(rawBase);
  if (base !== null) check(Number.isFinite(base) && base > 0 && base <= 1, '基准浓度须为大于0且不超过1的质量分数');
  return {
    solution,
    fraction,
    pure,
    baseConcentration: base,
    standardEquivalent: base === null ? null : quantity(pure / base),
    unit: 'kg'
  };
}
// Issues, consumption and line-side returns of the batches of one recovery document, across all work orders.
export function recoveryReuse(s, documentId) {
  const batches = new Set(s.batches.filter(b => b.recovery?.document === documentId).map(b => b.id));
  return Object.entries(s.workOrders || {}).flatMap(([order, w]) =>
    (w.materialLots || [])
      .filter(lot => batches.has(lot.batch))
      .map(lot => ({
        id: lot.id,
        order,
        issue: lot.source,
        batch: lot.batch,
        period: lot.period,
        date: lot.date,
        issued: lot.qty,
        used: lot.used,
        returned: lot.returned,
        net: quantity(lot.qty - lot.returned)
      }))
  );
}
const moveClass = m =>
  m.qty > 0
    ? m.type === '入库'
      ? 'received'
      : m.type === '线边退料待检入库'
        ? 'lineReturn'
        : m.type === '盘点调整'
          ? 'counted'
          : 'unclassified'
    : m.type === '生产发料'
      ? 'issued'
      : /^质量/.test(m.type) || m.type === '采购退货'
        ? 'disposed'
        : m.type === '盘点调整'
          ? 'counted'
          : 'unclassified';
// F-RECOV-N07: per recovery batch of the organization, opening + movements of the period = the period-end stock ledger.
export function recoveryBalance(s, period, org = s.organization) {
  check(/^\d{4}-(0[1-9]|1[0-2])$/.test(String(period || '')), '请选择有效对账期间');
  const documents = new Map(
    Object.values(s.docs)
      .filter(d => d.code === 'RECOV' && d.status === '已完成' && d.org === org)
      .map(d => [d.id, d])
  );
  const ledger = new Map(stockAt(s, period, org).map(b => [b.id, b.qty]));
  return s.batches
    .filter(b => b.org === org && documents.has(b.recovery?.document))
    .map(b => {
      const moves = s.moves.filter(m => m.batch === b.id),
        periodOfMove = m => m.period || periodOf(m.date);
      const before = moves.filter(m => periodOfMove(m) < period),
        within = moves.filter(m => periodOfMove(m) === period);
      if (!before.length && !within.length) return null;
      const totals = {received: 0, lineReturn: 0, issued: 0, disposed: 0, counted: 0, unclassified: 0};
      for (const m of within) totals[moveClass(m)] = quantity(totals[moveClass(m)] + m.qty);
      const opening = quantity(sum(before, 'qty')),
        closing = quantity(opening + sum(within, 'qty')),
        ledgerClosing = quantity(ledger.get(b.id) || 0);
      const reuse = recoveryReuse(s, b.recovery.document).filter(row => row.period <= period);
      const doc = documents.get(b.recovery.document);
      return {
        id: b.id,
        batch: b.id,
        item: b.item,
        document: doc.id,
        maker: doc.maker,
        targetRoute: b.recovery.targetRoute,
        approvedReuse: b.recovery.approvedReuse,
        opening,
        received: totals.received,
        lineReturn: totals.lineReturn,
        issued: quantity(-totals.issued),
        disposed: quantity(-totals.disposed),
        counted: totals.counted,
        unclassified: totals.unclassified,
        unclassifiedMoves: within.filter(m => moveClass(m) === 'unclassified').map(m => m.id),
        closing,
        ledgerClosing,
        reused: quantity(sum(reuse, 'net')),
        used: quantity(sum(reuse, 'used')),
        balanced: closing === ledgerClosing && !within.some(m => moveClass(m) === 'unclassified')
      };
    })
    .filter(Boolean);
}
export function recoveryReconciliationStatus(s, period, org = s.organization) {
  const rows = recoveryBalance(s, period, org),
    fingerprint = JSON.stringify(rows);
  const last = (s.recoveryReconciliations || []).filter(r => r.period === period && r.org === org).at(-1);
  return {rows, fingerprint, last, status: last ? (last.fingerprint === fingerprint ? '已确认' : '已失效') : '待核对'};
}
// The cost accountant (a COSTRUN executor with the whole organization) confirms a balanced period; the same request
// returns its first result, a changed request with the same mark is refused, and any later movement invalidates it.
export function recoveryReconciliationAction(state, action, payload, user) {
  check(action === 'confirm', '不支持的回收对账动作');
  const org = payload.org || state.organization,
    period = String(payload.period || '');
  user = requireAccess(state, user, 'execute', {org}, 'COSTRUN');
  check(user.role === '执行员', '回收对账须由具成本核算执行权限的岗位确认');
  check(!user.warehouses?.length && (!user.scope || user.scope === org), '回收对账需要完整组织范围');
  const requestId = String(payload.requestId || '').trim(),
    reason = String(payload.reason || '').trim();
  check(requestId, '回收对账缺少本次操作标识');
  check(reason, '请填写对账依据');
  const prior = (state.recoveryReconciliations || []).find(r => r.requestId === requestId);
  if (prior) {
    check(
      prior.period === period && prior.org === org && prior.reason === reason && prior.confirmedBy === user.id,
      '同一回收对账标识对应不同内容'
    );
    return state;
  }
  const status = recoveryReconciliationStatus(state, period, org);
  check(status.rows.length, '本期没有可核对的回收批');
  check(!status.rows.some(row => row.maker === user.id), '回收作业经办人不能确认本人回收单的对账');
  notApprover([...new Set(status.rows.flatMap(row => docApprovers(state.docs[row.document])))], user);
  const blocked = status.rows.filter(row => !row.balanced);
  check(
    !blocked.length,
    '存在不平衡或未归类的移动，不能确认：' +
      blocked
        .map(
          row =>
            `${row.batch}（账面 ${row.ledgerClosing}，推算 ${row.closing}${row.unclassifiedMoves.length ? '，未归类 ' + row.unclassifiedMoves.join('、') : ''}）`
        )
        .join('；')
  );
  if (status.status === '已确认') return state;
  const s = copy(state);
  const record = {
    id: nextId(s, 'RECOVREC'),
    period,
    org,
    fingerprint: status.fingerprint,
    rows: copy(status.rows),
    confirmedBy: user.id,
    date: s.accessDate || payload.date || '2026-09-30',
    reason,
    requestId,
    status: '已确认',
    valueBasis: '价值口径待确认（Q04/Q07 与成本政策），本对账只确认数量边界'
  };
  s.recoveryReconciliations.push(record);
  audit(s, record.id, user, '确认回收对账', `${period} · ${status.rows.length} 个回收批数量平衡`);
  s.revision++;
  return s;
}
