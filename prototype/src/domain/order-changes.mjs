import {
  copy,
  requireThat as check,
  quantity,
  validDate,
  periodOf,
  assertPeriod,
  nextId,
  audit,
  notApprover
} from './core.mjs';
import {requireAccess} from './authorization.mjs';
import {physicalQuantity} from './configuration.mjs';
import {validateOrderContract, rebindControlledOrder} from './contracts.mjs';
import {orderChildren, orderAllocatedQuantity, orderQuantityLimit, orderEffectiveDate} from './order-balance.mjs';
import {refreshOrderGuarantee, refreshPurchaseSource, remaining} from './order-state.mjs';
import {reconcilePurchaseBudget} from './budget.mjs';

// WP-FIX PUR-03: a purchase request's unconverted remainder can be terminated through the same independent change
// workflow as an order remainder. The converted quantity is what its live orders hold.
function requestConverted(s, request, line) {
  return quantity(
    Object.values(s.docs)
      .filter(doc => doc.code === 'PO' && doc.source === request.id && doc.status !== '已取消')
      .reduce(
        (n, doc) =>
          n +
          doc.lines
            .filter(row => (row.sourceLine || row.id) === line.id)
            .reduce(
              (total, row) =>
                total +
                (doc.orderClosure ? orderQuantityLimit(s, doc, row) : physicalQuantity(row, s, doc.date, doc.org)),
              0
            ),
        0
      )
  );
}
const allocatedFor = (s, d, line) =>
  d.code === 'PR' ? requestConverted(s, d, line) : orderAllocatedQuantity(s, d, line);

function checkPurchaseDemand(s, proposed) {
  if (proposed.code !== 'PO' || !proposed.source) return;
  const request = s.docs[proposed.source];
  if (request?.code !== 'PR') return;
  check(['已批准', '已完成'].includes(request.status), '采购申请来源已失效，不能扩大或重办订单');
  const peers = Object.values(s.docs).filter(
    row => row.id !== proposed.id && row.code === 'PO' && row.source === request.id && row.status !== '已取消'
  );
  for (const line of request.lines) {
    const allocated = peers.reduce(
      (n, doc) =>
        n +
        doc.lines
          .filter(row => (row.sourceLine || row.id) === line.id)
          .reduce(
            (total, row) =>
              total +
              (doc.orderClosure ? orderQuantityLimit(s, doc, row) : physicalQuantity(row, s, doc.date, doc.org)),
            0
          ),
      0
    );
    const proposedQty = proposed.lines
      .filter(row => (row.sourceLine || row.id) === line.id)
      .reduce((n, row) => n + physicalQuantity(row, s, proposed.date, proposed.org), 0);
    // A terminated request remainder can no longer be ordered: the cap is the quantity converted when it was closed.
    const cap = request.orderClosure
      ? Math.min(
          physicalQuantity(line, s, request.date, request.org),
          Number(request.orderClosure.limits?.[line.id] || 0)
        )
      : physicalQuantity(line, s, request.date, request.org);
    check(
      quantity(allocated + proposedQty) <= cap,
      request.orderClosure
        ? '请购剩余数量已终止，变更后采购订单合计不能超过终止时已转数量'
        : '变更后采购订单合计超过请购批准数量'
    );
  }
}

export function orderChangeAction(state, action, payload, user) {
  const s = copy(state);
  const request = s.orderChanges.find(r => r.id === payload.id),
    d = s.docs[payload.order || request?.order];
  check(d && ['PO', 'SO', 'PR'].includes(d.code), '请选择采购或销售订单');
  if (d.code === 'PR') check(action !== 'request' || payload.kind === '终止未转数量', '请购只能申请终止未转数量');
  user = requireAccess(
    s,
    user,
    {request: 'create', approve: 'approve', reject: 'approve', withdraw: 'save', execute: 'execute'}[action],
    d,
    d.code
  );
  let r = request;
  if (action === 'request') {
    check(user.role === '经办员', '需要订单经办权限');
    check(['已批准', '已完成'].includes(d.status) && !d.orderClosure, '仅可对批准且未终止的订单申请变更');
    check(
      !s.orderChanges.some(r => r.order === d.id && ['待审核', '已批准'].includes(r.status)),
      '该订单已有待处理变更'
    );
    validDate(payload.date);
    check(payload.date >= orderEffectiveDate(s, d), '变更日期不能早于原订单、已执行变更或供方交接');
    assertPeriod(s, periodOf(payload.date));
    check(payload.reason?.trim(), '请填写变更依据');
    check(['数量与交期变更', '终止未转数量'].includes(payload.kind), '请选择变更类型');
    validateOrderContract(s, d);
    const proposed = copy(d);
    if (payload.kind === '数量与交期变更') {
      for (const line of proposed.lines) {
        const next = Number(payload.quantities?.[line.id]);
        check(Number.isFinite(next) && next >= 0, '请填写有效的变更后订单数量');
        line.qty = quantity(next);
        check(
          physicalQuantity(line) >= orderAllocatedQuantity(s, d, line),
          '变更后数量不能低于已生成且未取消的收发任务'
        );
      }
      validDate(payload.due);
      check(payload.due >= d.date, '交期不能早于订单日期');
      proposed.fields[d.code === 'PO' ? '承诺交期' : '交期'] = payload.due;
      check(
        JSON.stringify(proposed.lines) !== JSON.stringify(d.lines) ||
          proposed.fields[d.code === 'PO' ? '承诺交期' : '交期'] !== d.fields[d.code === 'PO' ? '承诺交期' : '交期'],
        '数量与交期没有变化'
      );
      rebindControlledOrder(s, proposed);
      checkPurchaseDemand(s, proposed);
    } else
      check(
        d.code === 'PR'
          ? remaining(s, d).some(l => l.remaining > 0)
          : d.lines.some(l => physicalQuantity(l) > orderAllocatedQuantity(s, d, l)),
        '没有可终止的未转数量'
      );
    r = {
      id: nextId(s, 'OCHANGE'),
      order: d.id,
      source: d.id,
      org: d.org,
      kind: payload.kind,
      date: payload.date,
      period: periodOf(payload.date),
      reason: payload.reason,
      status: '待审核',
      maker: user.id,
      version: d.version,
      allocated: Object.fromEntries(d.lines.map(l => [l.id, allocatedFor(s, d, l)])),
      before: {fields: copy(d.fields), lines: copy(d.lines)},
      after: {fields: copy(proposed.fields), lines: copy(proposed.lines)}
    };
    s.orderChanges.push(r);
  } else {
    check(r, '订单变更申请不存在');
    if (action === 'approve' || action === 'reject') {
      check(user.role === '审核员' && user.id !== r.maker && r.status === '待审核', '需要独立审核员处理变更申请');
      if (action === 'reject') check(payload.reason?.trim(), '请填写驳回原因');
      check(d.version === r.version, '订单在送审后已变化，请撤回并重新申请');
      r.status = action === 'approve' ? '已批准' : '已退回';
      r.reviewer = user.id;
      r.reviewNote = payload.reason;
    } else if (action === 'withdraw') {
      check(user.id === r.maker && ['待审核', '已批准', '已退回'].includes(r.status), '仅申请人可撤回未执行变更');
      r.status = '已撤回';
    } else if (action === 'execute') {
      check(user.role === '执行员', '需要订单执行权限');
      if (r.status === '已执行') return s;
      check(r.status === '已批准', '变更须先独立批准');
      notApprover(r.reviewer, user);
      assertPeriod(s, r.period);
      check(d.version === r.version, '订单在送审后已变化，请撤回并重新申请');
      check(!d.orderClosure, '订单剩余量已终止');
      validateOrderContract(s, d);
      if (r.kind === '终止未转数量') {
        check(
          JSON.stringify(r.allocated) ===
            JSON.stringify(Object.fromEntries(d.lines.map(l => [l.id, allocatedFor(s, d, l)]))),
          '收发任务余额在送审后改变，请重新核对并申请'
        );
        d.orderClosure = {
          source: r.id,
          date: r.date,
          reason: r.reason,
          children:
            d.code === 'PR'
              ? Object.values(s.docs)
                  .filter(x => x.code === 'PO' && x.source === d.id && x.status !== '已取消')
                  .map(x => x.id)
              : orderChildren(s, d).map(x => x.id),
          limits: Object.fromEntries(d.lines.map(l => [l.id, allocatedFor(s, d, l)]))
        };
        d.status = '已完成';
        d.execution = '未转数量已终止';
      } else {
        for (const line of r.after.lines)
          check(
            physicalQuantity(line) >= orderAllocatedQuantity(s, d, line),
            '当前收发任务已超过变更后数量，请重新申请'
          );
        d.fields = copy(r.after.fields);
        d.lines = copy(r.after.lines);
        rebindControlledOrder(s, d);
        checkPurchaseDemand(s, d);
        // Supplier acknowledgement belongs to the superseded commercial terms.
        // Existing receipt tasks keep their original source evidence.
        if (d.code === 'PO' && d.orderDispatch) {
          (d.orderDispatchHistory ||= []).push({change: r.id, dispatch: copy(d.orderDispatch)});
          delete d.orderDispatch;
        }
        d.status = d.lines.some(l => physicalQuantity(l) > orderAllocatedQuantity(s, d, l)) ? '已批准' : '已完成';
        d.execution = d.status === '已完成' ? '全部转单' : '订单已变更';
      }
      refreshPurchaseSource(s, d);
      refreshOrderGuarantee(s, d, orderQuantityLimit);
      d.version++;
      r.status = '已执行';
      r.executor = user.id;
      r.appliedVersion = d.version;
      reconcilePurchaseBudget(s, d, user); // WP-FIX PUR-03: commitment and occupancy follow the changed or terminated quantity
      (d.orderHistory ||= []).push(r.id);
      d.snapshot = {...d.snapshot, fields: copy(d.fields), lines: copy(d.lines), version: d.version};
    } else throw Error('不支持的订单变更动作');
  }
  audit(
    s,
    r.id,
    user,
    {
      request: '申请订单变更',
      approve: '批准订单变更',
      reject: '驳回订单变更',
      withdraw: '撤回订单变更',
      execute: '执行订单变更'
    }[action],
    r.order + ' · ' + (payload.reason || r.reason)
  );
  s.revision++;
  return s;
}
