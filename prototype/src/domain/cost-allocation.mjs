// WP-FIX F5 (§12.3 CO-02, F-ALLOC-N05): shared cost-pool arithmetic, source identity and estimate settlement for
// manufacturing-cost allocations (ALLOC).
// - poolShares: one cent arithmetic for both the frozen basis contract and the older execute path. Drivers must be
//   non-negative; every row is rounded to the cent and the rounding difference (尾差) is carried by the last row and
//   recorded separately. When that would make the last row negative, the core cumulative allocate() is used so that no
//   cost row is ever negative (CST-08); the per-row rounding differences are then recorded instead (CST-02 / U28).
// - allocationSourceKey / payableConsumption: a source whose reference resolves to a registered payable is identified by
//   that payable, whichever alias (payable id, invoice id, source document) and whichever source type the allocation
//   names (review round 1: also 内部成本 naming the payable's source document), and all effective allocations and
//   estimate settlements on one payable never exceed its amount (CST-02 / U28).
// - allocationEstimateAction: an approved-estimate allocation (Dr 5001 / Cr 220201) is later either settled against the
//   actual supplier payable (暂估转实际) or reversed (暂估冲回); the difference reaches the same work orders (CST-12).
import {
  copy,
  requireThat as check,
  allocate,
  cents,
  nextId,
  periodOf,
  validDate,
  assertPeriod,
  journal,
  audit,
  notApprover,
  docApprovers
} from './core.mjs';
import {requireAccess} from './authorization.mjs';
import {materialPosition, distributeFinishedValue} from './production.mjs';

const INACTIVE = ['草稿', '已退回', '已取消'];
const total = rows => rows.reduce((n, value) => n + value, 0);
export const ESTIMATE_SETTLEMENT_TYPES = {settle: '暂估转实际', reverse: '暂估冲回'};

export function poolShares(pool, drivers) {
  check(Number.isSafeInteger(pool) && pool >= 0, '费用池须为明确的非负金额');
  const weights = drivers.map(Number);
  check(weights.length > 0 && weights.every(weight => Number.isFinite(weight) && weight >= 0), '分配动因须非负');
  const sum = total(weights);
  check(sum > 0, '分配动因合计须大于零');
  const rounded = weights.map(weight => Math.round((pool * weight) / sum)),
    last = weights.length - 1;
  let amounts = rounded.map((amount, index) => (index === last ? pool - total(rounded.slice(0, last)) : amount)),
    method = '逐行四舍五入到分，尾差由末行承接';
  if (amounts[last] < 0) {
    amounts = allocate(pool, weights);
    method = '末行承接尾差后为负，改按累计舍入分配，每行不为负';
  }
  check(
    amounts.every(amount => Number.isSafeInteger(amount) && amount >= 0) && total(amounts) === pool,
    '分配金额不守恒或出现负数成本行'
  );
  const tailIndex = method.startsWith('逐行') ? last : null;
  return {
    amounts,
    tail: {
      amount: pool - total(rounded),
      index: tailIndex,
      method,
      rows: amounts.map((amount, index) => ({
        index,
        rounded: rounded[index],
        amount,
        difference: amount - rounded[index]
      }))
    }
  };
}
// The tail record kept on the document and on the absorbing cost row.
export function tailRecord(tail, objects) {
  return {
    amount: tail.amount,
    order: tail.index === null ? null : objects[tail.index],
    method: tail.method,
    rows: tail.rows.map(row => ({...row, order: objects[row.index]}))
  };
}

export function resolvePayable(s, org, reference) {
  const text = String(reference || '').trim();
  if (!text) return null;
  return (
    (s.payables || []).find(
      row => row.org === org && (row.id === text || row.invoiceId === text || row.source === text)
    ) || null
  );
}
// A stable identity for "the same source": a resolved supplier payable, otherwise the type with its reference or basis.
// WP-FIX CST-02 R1: the payable is resolved whatever the source type, so naming the payable's source document as an
// internal cost (or any other type) is the same source as the supplier invoice.
export function allocationPayable(s, d) {
  return resolvePayable(s, d.org, d.fields?.['来源单据']);
}
export function allocationSourceKey(s, d) {
  const type = String(d.fields?.['费用来源类型'] || '').trim(),
    reference = String(d.fields?.['来源单据'] || '').trim(),
    basis = String(d.fields?.['来源事件'] || '').trim();
  const payable = allocationPayable(s, d);
  if (payable) return 'payable|' + payable.id;
  return [type, reference || basis].join('|');
}
const effectiveAllocation = o => o?.code === 'ALLOC' && !INACTIVE.includes(o.status);
// Amount of a payable already carried by effective allocations (other than `exclude`) and by estimate settlements.
export function payableConsumption(s, payableId, {exclude} = {}) {
  const allocations = Object.values(s.docs).filter(
    o => effectiveAllocation(o) && o.id !== exclude && allocationPayable(s, o)?.id === payableId
  );
  const settlements = (s.estimates || []).flatMap(e =>
    (e.settlements || []).filter(r => r.type === ESTIMATE_SETTLEMENT_TYPES.settle && r.payable === payableId)
  );
  return {
    allocations: allocations.map(o => o.id),
    settlements: settlements.map(r => r.id),
    amount: total(allocations.map(o => cents(o.fields['费用池']))) + total(settlements.map(r => r.actual))
  };
}
// F-ALLOC-N05: run at submission, approval and execution of an allocation.
export function requireUniqueAllocationSource(s, d, source) {
  const key = allocationSourceKey(s, d);
  const duplicate = Object.values(s.docs).find(
    o => effectiveAllocation(o) && o.id !== d.id && o.org === d.org && allocationSourceKey(s, o) === key
  );
  check(
    !duplicate,
    '该费用来源已由其他费用分配承接，同来源不重复分配（F-ALLOC-N05）：' +
      (source.reference || source.basis) +
      (duplicate ? '（' + duplicate.id + '）' : '')
  );
  const payable = source.payable ? (s.payables || []).find(row => row.id === source.payable) : allocationPayable(s, d);
  if (payable) {
    const used = payableConsumption(s, payable.id, {exclude: d.id});
    check(
      used.amount + source.pool <= Number(payable.amount || 0),
      `该供应商应付 ${payable.id} 已由费用分配或暂估结算承接 ${(used.amount / 100).toFixed(2)} 元，加上本单 ${(source.pool / 100).toFixed(2)} 元超过应付金额 ${(Number(payable.amount || 0) / 100).toFixed(2)} 元，不能重复分配`
    );
  }
  return key;
}

// WP-FIX AUD-1-sales-finance-cost-3 (§12.3 CO-02, 关账 N03/N04): a settlement difference reaching a work order whose cost
// was confirmed in an earlier period and which has nothing left in process (no WIP, no line-side material, no new
// consumption) cannot be absorbed by a cost run of the settlement period. It follows the subsequent-adjustment path:
// to the finished batches of the confirmed run, or where they went (stock, cost of sales, expense).
export function settlementRoute(s, order, period) {
  const latest = (s.costRuns || []).filter(r => r.order === order && r.status === '已确认').at(-1);
  if (!latest || latest.period >= period || !(latest.result.outputs || []).length) return null;
  const position = materialPosition(s, order, period);
  if (latest.result.inProcess || latest.result.lineValue || position.unused || position.used !== latest.result.used)
    return null;
  return {run: latest.id, period: latest.period, outputs: latest.result.outputs};
}
const estimateOpen = e => Number(e.amount || 0) - total((e.settlements || []).map(r => r.amount));
export function allocationEstimates(s, org) {
  return (s.estimates || [])
    .filter(e => e.type === '制造费用批准预估' && (!org || e.org === org))
    .map(e => ({...copy(e), open: estimateOpen(e), allocation: e.source}));
}
// CST-12: 暂估转实际 / 暂估冲回. The estimate's open balance is cleared in one controlled event with its own voucher;
// a difference between the actual payable and the estimate (or a full reversal) is spread over the original
// allocation's work orders in proportion to the original amounts and recorded as a cost row of the settlement period.
export function allocationEstimateAction(state, action, payload, user) {
  const type = ESTIMATE_SETTLEMENT_TYPES[action];
  check(type, '不支持的暂估处理动作');
  const original = (state.estimates || []).find(e => e.id === payload.estimate);
  check(original && original.type === '制造费用批准预估', '请选择费用分配产生的制造费用暂估');
  const requestId = String(payload.requestId || '').trim();
  check(requestId, '暂估处理缺少本次操作标识');
  const prior = (original.settlements || []).find(r => r.requestId === requestId);
  if (prior) {
    check(
      prior.type === type &&
        prior.payable === (payload.payable || '') &&
        prior.actual === (action === 'settle' ? cents(payload.amount) : 0) &&
        prior.reason === String(payload.reason || '').trim(),
      '同一暂估处理标识对应不同内容'
    );
    return state;
  }
  const s = copy(state),
    estimate = s.estimates.find(e => e.id === original.id),
    d = s.docs[estimate.source];
  check(d?.code === 'ALLOC' && d.status === '已完成', '暂估来源费用分配单不存在或尚未执行');
  user = requireAccess(s, user, 'execute', d, 'ALLOC');
  check(['经办员', '执行员'].includes(user.role), '需要成本或往来办理权限');
  check(!user.scope || user.scope === d.org, '不在暂估组织权限范围');
  notApprover(docApprovers(d), user);
  const reason = String(payload.reason || '').trim();
  check(reason, '请填写暂估处理依据');
  const date = validDate(payload.date || s.accessDate || d.date),
    period = periodOf(date);
  assertPeriod(s, period);
  check(date >= d.date, '暂估处理日期不能早于费用分配日期');
  const open = estimateOpen(estimate);
  check(open > 0, '该暂估已全部转实际或冲回');
  let payable = null,
    actual = 0;
  if (action === 'settle') {
    payable = (s.payables || []).find(row => row.id === payload.payable && row.org === d.org);
    check(payable, '请选择同组织已登记的供应商应付作为实际费用');
    actual = cents(payload.amount);
    check(actual > 0, '实际费用金额须大于零');
    const used = payableConsumption(s, payable.id);
    check(
      used.amount + actual <= Number(payable.amount || 0),
      `供应商应付 ${payable.id} 已由费用分配或暂估结算承接 ${(used.amount / 100).toFixed(2)} 元，本次 ${(actual / 100).toFixed(2)} 元超过应付金额`
    );
  }
  const difference = action === 'settle' ? actual - open : -open;
  const lines = (d.lines || []).filter(l => s.workOrders[l.object]),
    weights = lines.map(l => Math.abs(cents(l.amount)));
  check(lines.length && weights.some(w => w > 0), '原费用分配没有可承接差额的工单');
  const id = nextId(s, 'ESTSET'),
    shares = difference
      ? allocate(Math.abs(difference), weights).map(n => (difference < 0 ? -n : n))
      : lines.map(() => 0);
  const department = order => s.docs[order]?.fields?.领用部门 || s.docs[order]?.fields?.部门 || '';
  const voucherLines = [{account: '220201 应付暂估', debit: open / 100, aux: payable?.supplier || ''}];
  // WP-FIX AUD-1-sales-finance-cost-3: an order closed out in an earlier period takes its share through its finished batches.
  const routes = lines.map((l, index) => (shares[index] ? settlementRoute(s, l.object, period) : null));
  const routed = lines.map((l, index) =>
    routes[index]
      ? distributeFinishedValue(s, routes[index].outputs, shares[index], id, period, date).map(e =>
          Object.assign(e, {order: l.object, estimateSettlement: id, costRun: routes[index].run})
        )
      : []
  );
  const orderLines = (amount, index) =>
    routes[index]
      ? routed[index]
          .filter(e => e.amount)
          .map(e => ({
            account: e.account,
            [e.amount > 0 ? 'debit' : 'credit']: Math.abs(e.amount) / 100,
            aux: e.destination
          }))
      : [
          {
            account: '5001 生产成本',
            [amount > 0 ? 'debit' : 'credit']: Math.abs(amount) / 100,
            aux: lines[index].object,
            department: department(lines[index].object)
          }
        ];
  shares.forEach((amount, index) => {
    if (amount) voucherLines.push(...orderLines(amount, index));
  });
  if (action === 'settle')
    voucherLines.push({account: '6602 管理费用', credit: actual / 100, aux: payable.supplier || ''});
  const voucher = journal(s, {
    source: id,
    type,
    period,
    date,
    org: d.org,
    maker: user.id,
    ruleVersion: 'SIM-DEFAULT:ALLOC:' + type,
    lines: voucherLines
  });
  shares.forEach((amount, index) => {
    if (amount && !routes[index])
      s.costs.push({
        id: id + '-' + lines[index].id,
        source: id,
        order: lines[index].object,
        period,
        type: '费用分配',
        amount,
        org: d.org,
        sourceType: type,
        sourceDocument: d.id,
        basis: reason,
        estimate: estimate.id,
        ...(payable ? {payable: payable.id} : {})
      });
  });
  const record = {
    id,
    type,
    requestId,
    estimate: estimate.id,
    allocation: d.id,
    amount: open,
    actual,
    difference,
    payable: payable?.id || '',
    date,
    period,
    reason,
    by: user.id,
    voucher: voucher.id,
    lines: lines.map((l, index) => ({
      order: l.object,
      amount: shares[index],
      ...(routes[index]
        ? {route: '前期已确认完工成本去向', costRun: routes[index].run, valueEvents: routed[index].map(e => e.id)}
        : {})
    }))
  };
  (estimate.settlements ||= []).push(record);
  estimate.open = estimateOpen(estimate);
  estimate.status = action === 'settle' ? '已转实际' : '已冲回';
  audit(
    s,
    d.id,
    user,
    type,
    `${estimate.id} · 暂估 ${(open / 100).toFixed(2)} 元${action === 'settle' ? ' · 实际 ' + (actual / 100).toFixed(2) + ' 元' : ''} · ${reason}`
  );
  s.revision++;
  return s;
}
