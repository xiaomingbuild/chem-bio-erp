import {
  copy,
  validDate,
  periodOf,
  assertPeriod,
  requireThat as check,
  audit,
  notApprover,
  docApprovers
} from './core.mjs';
import {requireAccess} from './authorization.mjs';
import {users} from './context.mjs';
import {stableConfigurationValue as stable} from './configuration-rules.mjs';
import {requireCommonPlanRouteSource} from './production-route.mjs';
import {requireBlindCount, requireBlindCountEvidence, closeCountRound} from './count-blind.mjs';
import {releaseCountFreeze} from './inventory-controls.mjs';
import {
  text,
  today,
  isProductionCount,
  productionPeriodEnd,
  productionPhysicalSource,
  requireProductionEntries
} from './production-count-entries.mjs';
export {
  isProductionCount,
  productionPeriodEnd,
  productionPhysicalSource,
  productionCountStart,
  productionComponents,
  requireProductionEntries
} from './production-count-entries.mjs';

export const productionCountCommands = new Set([
  'sendProductionCount',
  'receiveProductionCount',
  'rejectProductionCount',
  'withdrawProductionCount',
  'reviseProductionCost'
]);
export function initializeProductionCost(s, d, user, identity) {
  if (d.code !== 'WIP') return;
  d.productionCostContractVersion = 1;
  d.costRevision = identity || {rootWip: d.id, previousWip: null, revisionOrdinal: 1, creationVersion: d.version};
  const e = audit(s, d.id, user, '初始化生产成本契约', '新成本办理须明确接收生产实盘；历史单据不自动补证');
  e.productionCostContract = 1;
  e.costRevision = copy(d.costRevision);
}
export function requireProductionCostIdentity(s, d) {
  check(
    d?.code === 'WIP' && d.productionCostContractVersion === 1 && d.costRevision,
    '历史成本单须从生产实盘接收新版本，不能在原历史单补造来源'
  );
  const e = (s.events || []).find(e => e.document === d.id && e.productionCostContract === 1);
  const current = copy(d.costRevision);
  for (const k of ['count', 'round', 'receipt']) if (!Object.hasOwn(e?.costRevision || {}, k)) delete current[k];
  check(e && stable(e.costRevision) === stable(current), '成本版本身份或创建审计已变化');
  if (d.productionCountSource)
    check(
      (s.events || []).some(
        e =>
          e.document === d.id &&
          e.productionCountBinding === stable({revision: d.costRevision, source: d.productionCountSource})
      ),
      '成本实盘来源缺少明确绑定审计'
    );
  return d.costRevision;
}
export function productionCountEvidence(d) {
  if (!isProductionCount(d)) return undefined;
  const r = d.countBlind;
  return copy({
    round: r.round,
    entries: r.entries,
    recordVersion: r.recordVersion,
    review: r.review,
    productionBasis: r.productionBasis
  });
}
function approvedProductionCount(s, d, {receivedEvidence = false} = {}) {
  check(
    d?.code === 'COUNT' && d.approval === '已批准' && ['已批准', '已完成'].includes(d.status),
    '生产成本交接须先完成原盘点单审批'
  );
  if (receivedEvidence) requireBlindCountEvidence(s, d);
  else requireBlindCount(s, d);
  requireProductionEntries(s, d);
  check(
    d.snapshot?.productionCountEvidence &&
      stable(d.snapshot.productionCountEvidence) === stable(productionCountEvidence(d)),
    '生产实盘已偏离送审批准证据，须退回重审'
  );
  const rows = d.countScope.rows;
  check(
    rows.length && rows.every(o => ['materialLot', 'workOrder'].includes(o.sourceKind)),
    '生产交接须使用生产专用盘点，不能夹带普通库存或在外对象'
  );
  const orders = [...new Set(rows.map(o => o.order))];
  check(orders.length === 1, '生产成本交接须同一工单，多个工单请分别盘点');
  const order = orders[0],
    period = periodOf(d.date);
  check(d.date === productionPeriodEnd(period), '月度成本接收须真实月末盘点，月中实盘不能冒充月末事实');
  const physical = productionPhysicalSource(s, order, d.date),
    expected = [
      ...physical.lineRows.filter(l => l.qty > 0).map(l => l.id),
      ...(physical.used > 0 ? ['wip:' + order] : [])
    ];
  check(
    expected.length === rows.length && expected.every(id => rows.some(r => r.id === id)),
    '成本承接须覆盖本工单截止时全部线边与在制对象，包括已投料的零在制'
  );
  for (const row of rows) {
    const qty = row.sourceKind === 'workOrder' ? physical.wip : physical.lineRows.find(l => l.id === row.id)?.qty,
      entry = d.countBlind.entries.find(e => e.object === row.id);
    check(entry && entry.actual === qty, '实盘与原业务数量存在差异，须先更正领料、退料、报工或完工来源后重新盘点');
  }
  return {order, period, physical};
}
function actor(s, id, d) {
  const raw = users.find(u => u.id === id);
  check(raw, '请选择已有具名成本接收人');
  const user = requireAccess(s, raw, 'execute', d, 'COSTRUN');
  check(['经办员', '执行员'].includes(user.role), '成本接收须由实际成本办理岗位承担');
  return user;
}
function sourceOf(d, h, base) {
  return {
    count: d.id,
    round: d.countBlind.round,
    countVersion: d.version + 1,
    receipt: h.requestId,
    receivedBy: h.receiver,
    order: base.order,
    period: base.period,
    date: d.date,
    physicalFingerprint: base.physical.fingerprint,
    route: copy(d.countBlind.productionBasis.sources[base.order].route),
    entries: copy(d.countBlind.entries)
  };
}
export function requireProductionCountSource(s, d) {
  requireProductionCostIdentity(s, d);
  const source = d.productionCountSource;
  check(source, '成本单尚未明确接收已批准生产实盘');
  const count = s.docs[source.count],
    receipt = count?.productionHandoff;
  check(
    receipt?.stage === '已接收' &&
      count.status === '已完成' &&
      count.version === source.countVersion &&
      receipt.receipt &&
      stable(receipt.receipt.source) === stable(source),
    '生产实盘接收来源、版本或回执已变化'
  );
  check(
    d.org === count.org && d.fields.工单 === source.order && d.fields.期间 === source.period && d.date >= source.date,
    '成本单组织、工单、期间或日期与实盘来源不一致'
  );
  const root = s.docs[d.costRevision.rootWip];
  check(
    root && receipt.receipt.wip === root.id && stable(root.productionCountSource) === stable(source),
    '成本修订不属于原实盘已接收谱系'
  );
  if (d.id !== root.id) {
    const prev = s.docs[d.costRevision.previousWip];
    check(
      prev?.costRevision?.rootWip === root.id &&
        d.previousCostDocument === prev.id &&
        prev.status === '已完成' &&
        prev.calculation?.version === d.previousRun,
      '成本修订前驱及确认来源不一致'
    );
  }
  const base = approvedProductionCount(s, count, {receivedEvidence: true});
  check(base.physical.fingerprint === source.physicalFingerprint, '实物来源已变化，须重新盘点');
  check(
    stable(requireCommonPlanRouteSource(s, {order: source.order, org: d.org, date: source.date})) ===
      stable(source.route),
    '共同批准路线来源不一致'
  );
  if (d.snapshot?.productionCountSource)
    check(stable(d.snapshot.productionCountSource) === stable(source), '成本实盘来源已偏离批准快照');
  return source;
}
export function requireProductionCostApproval(s, d, run) {
  requireProductionCountSource(s, d);
  check(run, '请先选择本次批准的成本试算');
  check(
    d.approval === '已批准' &&
      d.snapshot?.productionCostReview &&
      stable(d.snapshot.productionCostReview) === stable(d.costReview),
    '本次成本结果须按同版本重新送审批准'
  );
  check(
    d.costReview.run === run.id && d.costReview.fingerprint === run.fingerprint && run.source === d.id,
    '成本试算不属于本单据同版批准'
  );
  check(stable(d.snapshot.productionCostResult) === stable(run.result), '当前成本金额与批准结果不一致');
}
export function productionCountCommand(s, d, type, user, values, expectedVersion, modules, {makeDoc}) {
  const revision = type === 'reviseProductionCost';
  user = requireAccess(
    s,
    user,
    revision
      ? 'execute'
      : type === 'withdrawProductionCount'
        ? 'save'
        : ['receiveProductionCount', 'rejectProductionCount'].includes(type)
          ? 'read'
          : 'execute',
    d,
    revision ? 'COSTRUN' : 'COUNT'
  );
  check(user.role !== '系统管理员', '管理员不能代办生产实盘与成本事实');
  check(text(values.requestId) && text(values.reason), '请填写本次请求标识与办理依据');
  const fingerprint = stable({type, user: user.id, values}),
    prior = d.productionCountRequests?.[values.requestId];
  // Idempotent replay preserves the original result but never preserves revoked authority.
  if (revision || ['receiveProductionCount', 'rejectProductionCount'].includes(type)) actor(s, user.id, d);
  if (type === 'sendProductionCount') {
    check(user.role === '执行员', '仅执行岗位可转交生产实盘');
    notApprover(docApprovers(d), user);
    actor(s, values.receiver, d);
  }
  if (type === 'withdrawProductionCount') check(user.id === d.maker, '仅原协调者可撤回');
  if (prior) {
    check(prior.fingerprint === fingerprint, '同一生产成本请求不能提交不同内容');
    if (['receiveProductionCount', 'rejectProductionCount'].includes(type)) {
      const handoff =
        d.productionHandoff ||
        (d.productionHandoffHistory || []).find(h => h.closedBy === user.id && h.result === '已拒绝');
      check(handoff?.receiver === user.id, '仅原指定成本接收人可重试');
    }
    if (prior.target) requireAccess(s, user, 'save', s.docs[prior.target], 'WIP');
    if (revision) {
      const source = requireProductionCountSource(s, d);
      assertPeriod(s, source.period);
    } else if (['sendProductionCount', 'receiveProductionCount'].includes(type)) {
      const receipt = d.productionHandoff?.receipt,
        source = receipt ? requireProductionCountSource(s, s.docs[receipt.wip]) : approvedProductionCount(s, d);
      assertPeriod(s, source.period);
    }
    return s;
  }
  check(expectedVersion !== undefined && expectedVersion === d.version, '单据版本已更新或缺少并发版本，请刷新后重试');
  let target;
  if (revision) {
    const source = requireProductionCountSource(s, d);
    actor(s, user.id, d);
    check(d.status === '已完成' && d.calculation?.version, '仅已确认的严格成本单可建立修订版');
    assertPeriod(s, source.period);
    check(
      !Object.values(s.docs).some(x => x.previousCostDocument === d.id && !['已取消', '已作废'].includes(x.status)),
      '该版本已有有效成本修订，请办理现有修订版本'
    );
    const date = validDate(values.date);
    check(
      date >= d.date && date >= source.date && date <= today(s),
      '成本修订日期须为实际办理日期且不早于原实盘及成本单'
    );
    target = makeDoc(
      s,
      modules.find(m => m.code === 'WIP'),
      user,
      true,
      date
    );
    target.date = date;
    target.org = d.org;
    target.fields = {工单: source.order, 期间: source.period};
    target.source = d.source;
    target.sourceLines = copy(d.sourceLines || []);
    s.docs[target.id] = target;
    const ordinal =
      Math.max(
        ...Object.values(s.docs)
          .filter(x => x.costRevision?.rootWip === d.costRevision.rootWip)
          .map(x => x.costRevision.revisionOrdinal)
      ) + 1;
    target.costRevision = {
      rootWip: d.costRevision.rootWip,
      previousWip: d.id,
      revisionOrdinal: ordinal,
      creationVersion: target.version,
      count: source.count,
      round: source.round,
      receipt: source.receipt
    };
    initializeProductionCost(s, target, user, target.costRevision);
    target.previousCostDocument = d.id;
    target.previousRun = d.calculation.version;
    target.productionCountSource = copy(source);
  } else {
    const base = ['sendProductionCount', 'receiveProductionCount'].includes(type)
        ? approvedProductionCount(s, d)
        : null,
      h = d.productionHandoff;
    if (base) assertPeriod(s, base.period);
    if (type === 'sendProductionCount') {
      check(user.role === '执行员' && d.status === '已批准' && !h, '仅执行岗位可转交已批准且尚未交接的生产实盘');
      notApprover(docApprovers(d), user);
      actor(s, values.receiver, d);
      d.productionHandoff = {
        stage: '待成本接收',
        receiver: values.receiver,
        sentBy: user.id,
        reason: text(values.reason),
        requestId: values.requestId,
        round: d.countBlind.round,
        sentAt: new Date().toISOString()
      };
    } else {
      check(h?.stage === '待成本接收' && h.round === d.countBlind.round, '本轮生产实盘不在待成本接收状态');
      if (type === 'receiveProductionCount') {
        check(user.id === h.receiver, '仅指定成本接收人可接收');
        actor(s, user.id, d);
        if (values.targetWip) {
          target = s.docs[values.targetWip];
          requireAccess(s, user, 'save', target, 'WIP');
          requireProductionCostIdentity(s, target);
          check(target.version === values.targetExpectedVersion, '目标成本草稿版本已变化');
          check(
            target.org === d.org &&
              target.fields.工单 === base.order &&
              target.fields.期间 === base.period &&
              target.date >= d.date &&
              target.maker === user.id,
            '目标须为本人同组织、工单、期间的月末成本草稿'
          );
          check(
            target.status === '草稿' &&
              target.approval === '未提交' &&
              !target.snapshot &&
              !target.costReview &&
              !target.calculation &&
              !target.productionCountSource &&
              !target.previousCostDocument &&
              !(target.approvalHistory || []).length &&
              !s.costRuns.some(r => r.source === target.id || r.review?.document === target.id),
            '只能明确接收至未经任何成本或审批办理的新严格草稿'
          );
        } else {
          target = makeDoc(
            s,
            modules.find(m => m.code === 'WIP'),
            user,
            true,
            d.date
          );
          target.date = d.date;
          target.org = d.org;
          target.fields = {工单: base.order, 期间: base.period};
          s.docs[target.id] = target;
          initializeProductionCost(s, target, user);
        }
        target.productionCountSource = sourceOf(d, h, base);
        target.costRevision = {...target.costRevision, count: d.id, round: d.countBlind.round, receipt: h.requestId};
        h.stage = '已接收';
        h.receipt = {
          wip: target.id,
          by: user.id,
          reason: text(values.reason),
          at: new Date().toISOString(),
          source: copy(target.productionCountSource)
        };
        target.version++;
        d.status = '已完成';
        d.execution = '已执行';
        releaseCountFreeze(s, d, '生产实盘已交成本接收');
      } else {
        if (type === 'rejectProductionCount') actor(s, user.id, d);
        check(
          type === 'rejectProductionCount'
            ? user.id === h.receiver
            : type === 'withdrawProductionCount' && user.id === d.maker,
          '仅指定接收人可拒绝，或原协调者可撤回'
        );
        (d.productionHandoffHistory ||= []).push({
          ...copy(h),
          result: type === 'rejectProductionCount' ? '已拒绝' : '已撤回',
          closedBy: user.id,
          closedReason: text(values.reason)
        });
        delete d.productionHandoff;
        closeCountRound(s, d, values.reason);
        d.status = '草稿';
        d.approval = '未提交';
        d.execution = '未执行';
      }
    }
  }
  (d.productionCountRequests ||= {})[values.requestId] = {fingerprint, target: target?.id};
  d.version++;
  s.revision++;
  audit(s, d.id, user, type, values.reason);
  if (target) {
    const event = audit(
      s,
      target.id,
      user,
      revision ? '创建成本修订版本' : '接收生产实盘',
      d.id + '；' + values.reason
    );
    event.productionCountBinding = stable({revision: target.costRevision, source: target.productionCountSource});
  }
  return s;
}
