import {
  copy,
  requireThat as check,
  quantity,
  nextId,
  periodOf,
  assertPeriod,
  audit,
  validDate,
  pairJournal,
  journal,
  notApprover
} from './core.mjs';
import {portionWithCarry} from './commercial-values.mjs';
import {requireAccess} from './authorization.mjs';
import {
  inventoryStatus,
  inventoryMove,
  takeBatchValue,
  stockSnapshot,
  recordStockChanges,
  activeRecallFor,
  placeUnderRecall
} from './inventory.mjs';
import {ruleAt} from './configuration.mjs';
import {derived} from './document-create.mjs';
import {releaseInventoryProvision, restoreInventoryProvision} from './inventory-impairment.mjs';
import {requireIssueCostingMethod} from './finance-policy.mjs'; // WP-FIX F8c R1 CST-11 (Q11)

function sources(s, p, user, operation) {
  const b = s.batches.find(b => b.id === p.batch);
  check(b, '请选择来源库存批次');
  requireAccess(s, user, operation, b, 'STOCKOPS');
  const qty = quantity(p.qty);
  check(qty > 0, '基本数量须大于零');
  const rule = ruleAt(s, 'dictionary', 'other-stock', p.date, b.org);
  check(rule?.content.values.includes(p.purpose), '收发用途没有有效配置');
  if (p.purpose === '未用余料退库') {
    const origin = (s.otherStock || []).find(
      r => r.id === p.origin && r.status === '已执行' && r.purpose !== '未用余料退库'
    );
    check(origin && origin.batch === b.id, '退库必须引用同一批次的已执行其他领用');
    check(qty <= quantity(origin.qty - (origin.returned || 0)), '退回数量超过原领用未退余额');
    requireAccess(s, user, operation, origin, 'STOCKOPS');
    check(p.date >= origin.date, '退库日期不能早于原领用');
    return {b, qty, rule, origin};
  }
  const source = s.docs[p.source],
    code = p.purpose === '研发样品领用' ? 'RD' : p.purpose === '设备维护领用' ? 'EQ' : null;
  check(code && source?.code === code && source.org === b.org, '其他领用必须引用已批准执行的对应研发或设备作业');
  let trial, plan, line;
  if (code === 'RD') {
    check(['已批准', '已完成'].includes(source.status), '研发样品须引用已批准试验方案');
    trial = s.researchTrials?.find(r => r.id === p.trial);
    plan = s.researchPlans?.find(r => r.id === trial?.plan);
    line = plan?.snapshot.lines.find(r => r.id === p.trialLine);
    check(
      trial?.project === source.id &&
        trial.org === b.org &&
        ['待执行', '已完成'].includes(trial.status) &&
        plan?.status === '已批准' &&
        line,
      '样品领用须引用同项目已批准的试验版本和试验行'
    );
    check(p.date >= trial.date, '领用日期不能早于试验记录');
  } else check(source.status === '已完成', '设备维护领用须引用已完成作业');
  requireAccess(s, user, operation, source, 'STOCKOPS');
  check(p.date >= source.date, '领用日期不能早于业务来源');
  check(qty <= inventoryStatus(s, b, undefined, p.date).available, '数量超过可用库存或有质量、冻结、用途限制');
  // WP-FIX F8c R1 CST-11 (Q11): an issue takes the batch value, so an unconfirmed or unimplemented method (先进先出) stops
  // the request and its execution; a return of unused material restores the original issue's value and is not affected.
  requireIssueCostingMethod(s, {org: b.org, date: p.date, products: [b.item], purpose: '其他领用'});
  return {b, qty, rule, source, trial, plan, line};
}
function researchJournal(s, doc, cost, stockAccount, project, returning) {
  const value = cost / 100;
  journal(s, {
    source: doc.id,
    type: returning ? '研发样品未用退库' : '研发样品领用',
    period: periodOf(doc.date),
    date: doc.date,
    org: doc.org,
    maker: doc.maker,
    lines: returning
      ? [
          {account: stockAccount, debit: value, aux: doc.fields['批次'] || '', project},
          {account: '6602 管理费用', credit: value, aux: project, project}
        ]
      : [
          {account: '6602 管理费用', debit: value, aux: project, project},
          {account: stockAccount, credit: value, aux: doc.fields['批次'] || '', project}
        ]
  });
}
export function otherStockAction(state, action, payload, user, modules) {
  const s = copy(state);
  let r = s.otherStock.find(r => r.id === payload.id);
  user = requireAccess(
    s,
    user,
    ['approve', 'reject'].includes(action) ? 'approve' : ['request', 'cancel'].includes(action) ? 'create' : 'execute',
    null,
    'STOCKOPS'
  );
  if (action === 'request') {
    check(['经办员', '执行员'].includes(user.role), '需要仓库办理权限');
    validDate(payload.date);
    assertPeriod(s, periodOf(payload.date), true);
    check(payload.reason?.trim(), '请填写收发依据');
    const result = sources(s, payload, user, 'create');
    r = {
      ...copy(payload),
      id: nextId(s, 'OTHERSTOCK'),
      source: result.source?.id || result.origin?.source,
      origin: result.origin?.id,
      trial: result.trial?.id || result.origin?.trial,
      plan: result.plan?.id || result.origin?.plan,
      trialLine: result.line?.id || result.origin?.trialLine,
      qty: result.qty,
      org: result.b.org,
      period: periodOf(payload.date),
      item: result.b.item,
      location: result.b.location,
      rule: result.rule.id,
      status: '待审核',
      maker: user.id
    };
    s.otherStock.push(r);
  } else {
    check(r, '其他收发申请不存在');
    requireAccess(
      s,
      user,
      ['approve', 'reject'].includes(action) ? 'approve' : action === 'cancel' ? 'create' : 'execute',
      r,
      'STOCKOPS'
    );
    if (action === 'approve' || action === 'reject') {
      check(user.role === '审核员' && user.id !== r.maker && r.status === '待审核', '需要独立仓储审核员');
      if (action === 'reject') check(payload.reason?.trim(), '请填写驳回依据');
      r.status = action === 'approve' ? '已批准' : '已驳回';
      r.reviewer = user.id;
      r.reviewNote = payload.reason;
    } else if (action === 'execute') {
      check(user.role === '执行员', '需要仓库执行权限');
      if (r.status === '已执行') return s;
      check(r.status === '已批准', '收发申请须先批准');
      notApprover(r.reviewer, user);
      assertPeriod(s, r.period, true);
      const {b, qty, origin} = sources(s, r, user, 'execute'),
        before = stockSnapshot(s),
        doc = {
          id: r.id,
          code: 'STOCKOPS',
          date: r.date,
          org: r.org,
          maker: r.maker,
          fields: {期间: r.period, 批次: r.batch}
        };
      const stockAccount = b.item === '生物多糖A' || b.item === '生物多糖B' ? '1405 库存商品' : '1403 原材料';
      const research = r.purpose === '研发样品领用' || origin?.purpose === '研发样品领用';
      if (origin) {
        const adjustedCost =
          origin.cost +
          (s.valueEvents || []).filter(e => e.destination === origin.id).reduce((n, e) => n + e.amount, 0);
        // WP-FIX CST-03 R1: the returned share of the provision released at issue is restored to the return batch.
        const released = Number(origin.provisionReleased || 0),
          restoring =
            released > 0
              ? portionWithCarry(released, origin.qty, origin.returned || 0, qty, origin.provisionRestored || 0).net
              : 0;
        r.cost = portionWithCarry(adjustedCost, origin.qty, origin.returned || 0, qty, origin.returnedValue || 0).net;
        origin.returned = quantity((origin.returned || 0) + qty);
        origin.returnedValue = (origin.returnedValue || 0) + r.cost;
        const returned = {
          ...copy(b),
          id: nextId(s, 'OTHERRETURN'),
          qty: 0,
          cost: r.cost,
          ranges: [],
          rangeEnd: 0,
          quality: '待检',
          freeze: 0,
          source: r.id
        };
        s.batches.push(returned);
        inventoryMove(s, doc, returned, qty, '其他领用退库');
        r.returnBatch = returned.id;
        s.genealogy.push({from: b.id, to: returned.id, qty, source: r.id});
        if (restoring) {
          r.provisionRestored = restoreInventoryProvision(s, {
            batch: returned,
            amount: restoring,
            source: r.id,
            date: r.date,
            period: r.period,
            org: r.org,
            maker: r.maker,
            account: '6602 管理费用',
            type: '其他领用退库',
            ...(research ? {project: r.source} : {})
          });
          origin.provisionRestored = (origin.provisionRestored || 0) + r.provisionRestored;
        }
        const recall = activeRecallFor(s, [b.id]);
        if (recall) placeUnderRecall(s, recall, returned, '召回后未用余料退库，已冻结');
        r.inspection = derived(s, modules, doc, 'QC', {批次: returned.id, 检验类型: '其他退库'}).id;
        if (research) researchJournal(s, doc, r.cost, stockAccount, r.source, true);
        else pairJournal(s, doc, r.cost, '其他领用退库', stockAccount, '6602 管理费用', {aux: origin.source});
      } else {
        // WP-FIX CST-03: a write-down provision on the issued share moves out with it, to the account that takes the issue.
        // WP-FIX CST-03 R1 (note 1): for a research sample the credit carries the research project, like the issue debit.
        r.provisionReleased = releaseInventoryProvision(s, {
          batch: b,
          qty,
          source: r.id,
          date: r.date,
          period: r.period,
          org: r.org,
          maker: r.maker,
          account: '6602 管理费用',
          type: '其他领用',
          ...(research ? {project: r.source} : {})
        });
        r.cost = takeBatchValue(b, qty);
        inventoryMove(s, doc, b, -qty, '其他领用');
        if (research) researchJournal(s, doc, r.cost, stockAccount, r.source, false);
        else pairJournal(s, doc, r.cost, '其他领用', '6602 管理费用', stockAccount, {aux: r.source});
      }
      // WP-FIX CST-03 R1 (note 1): the research project carries the carrying amount (cost less the provision moved with it).
      const provisionMoved = origin ? Number(r.provisionRestored || 0) : Number(r.provisionReleased || 0),
        carrying = r.cost - provisionMoved;
      if (research)
        s.researchCostEvents.push({
          id: nextId(s, 'RDCOST'),
          source: r.id,
          project: r.source,
          plan: r.plan,
          trial: r.trial,
          trialLine: r.trialLine,
          batch: r.batch,
          qty: origin ? -qty : qty,
          cost: origin ? -carrying : carrying,
          ...(provisionMoved
            ? {
                grossCost: origin ? -r.cost : r.cost,
                [origin ? 'provisionRestored' : 'provisionReleased']: provisionMoved
              }
            : {}),
          period: r.period,
          date: r.date,
          type: origin ? '未用样品退库' : '试验样品领用'
        });
      r.status = '已执行';
      r.executor = user.id;
      recordStockChanges(s, before, {source: r.id, period: r.period, org: r.org});
    } else if (action === 'cancel') {
      // Generic X5: an unexecuted request is withdrawn by its applicant with history kept.
      check(user.id === r.maker && ['待审核', '已批准'].includes(r.status), '仅申请人可撤回未执行的其他收发');
      check(payload.reason?.trim(), '请填写撤回依据');
      r.cancelledFrom = r.status;
      r.status = '已撤回';
      r.cancelReason = payload.reason.trim();
    } else throw Error('不支持的其他收发动作');
  }
  audit(
    s,
    r.id,
    user,
    {
      request: '申请其他收发',
      approve: '批准其他收发',
      reject: '驳回其他收发',
      execute: '执行其他收发',
      cancel: '撤回其他收发'
    }[action],
    r.purpose + ' · ' + (payload.reason || r.reason)
  );
  s.revision++;
  return s;
}
