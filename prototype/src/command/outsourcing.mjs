import {allocate, pairJournal, periodOf} from '../domain/core.mjs';
import {takeBatchValue} from '../domain/inventory.mjs';
import {partnerReferenceSnapshot} from '../domain/partner-identity.mjs';

// WP-FIX PUR-14 (§9.3 OS-01, §14.4 U26): the material still outside after the dispatch (余料在外) is brought back by
// separate return events while the task stays 委外在外. A return settles part of an outside lot: as the same material
// (returned quantity plus any loss within the approved allowance), or processed into another output material, in which
// case the settled outside quantity is recorded as consumed (已耗用) and the output lot carries its value. A processing fee
// for this return (加工费) is charged to the trustee and carried by the output lot. Every return lot waits for inspection.
// The task completes when no outside lot of it holds quantity.
const text = value => String(value ?? '').trim();
export function handleReceiveOutsourcing(context, services) {
  const {d, modules, s, user, values} = context;
  const {addBatch, derived, ensure, ensureNotApprover, money, move, q} = services;
  ensure(d.code === 'OUT', '只有委外单可以登记余料收回');
  ensure(user.role === '执行员', '委外余料收回须由执行岗位登记');
  ensureNotApprover(d, user);
  const requestId = text(values.requestId);
  ensure(requestId, '委外余料收回须提供唯一请求标识');
  const qty = q(Number(values.qty || 0)),
    loss = q(Number(values.loss || 0)),
    fee = money(values.fee || 0),
    batchId = text(values.batch);
  const outside = s.batches.find(row => row.id === batchId),
    outputItem = text(values.outputItem) || outside?.item || '';
  const sameItem = outputItem === outside?.item,
    outputQty = sameItem ? qty : q(Number(values.outputQty || 0));
  const fingerprint = JSON.stringify({batch: batchId, qty, loss, outputItem, outputQty, fee});
  const prior = (d.outsourcingEvents || []).find(row => row.requestId === requestId);
  if (prior) {
    ensure(prior.fingerprint === fingerprint, '同一收回请求对应不同内容');
    return s;
  }
  ensure(d.status === '委外在外', '委外单没有待收回的在外余料');
  const line = d.lines.find(row => row.outsideBatch && row.outsideBatch === batchId);
  ensure(line && outside, '所选批次不是本委外单的在外余料');
  ensure(qty > 0 && loss >= 0 && fee >= 0, '收回数量须大于零，损耗和加工费不能为负');
  ensure(!fee || text(d.fields['受托方']), '请选择委外受托方');
  ensure(q(qty + loss) <= q(outside.qty), `收回与损耗合计超过在外余料 ${outside.qty} kg`);
  ensure(sameItem || outputQty > 0, '加工成其他产品时须填写产出数量');
  ensure(
    !sameItem || !Number(values.outputQty) || q(Number(values.outputQty)) === qty,
    '同一物料收回时产出数量即收回数量'
  );
  const approved = q(Number(d.fields['批准损耗'] || 0)),
    used = q(
      d.lines.reduce((n, row) => n + Number(row.loss || 0), 0) +
        (d.outsourcingEvents || []).reduce((n, row) => n + Number(row.loss || 0), 0)
    );
  ensure(q(used + loss) <= approved, `委外累计损耗超过批准损耗 ${approved}；须按实际损耗另行审批`);
  const on = s.accessDate && s.accessDate > d.date ? s.accessDate : d.date,
    eventId = `${d.id}:RETURN:${(d.outsourcingEvents || []).filter(row => row.kind === '收回').length + 1}`;
  const taken = takeBatchValue(outside, q(qty + loss)),
    [value, lossValue] = allocate(taken, [qty, loss]);
  move(s, d, outside, -q(qty + loss), '委外收回');
  const output = addBatch(s, d, `${outside.id}-R${s.batches.length}`, outputItem, outputQty, '委外待检区', outside.id);
  output.cost = value + fee;
  output.owner = outside.owner || '本法人';
  const payable = fee ? `AP-OUT-${eventId.replace(':RETURN:', '-R')}` : '';
  if (fee) {
    s.payables.push({
      id: payable,
      source: d.id,
      supplier: d.fields['受托方'],
      amount: fee,
      open: fee,
      date: on,
      org: d.org,
      type: '委外加工',
      ...(partnerReferenceSnapshot(d) || {})
    });
    pairJournal(
      s,
      {id: d.id, org: d.org, date: on, maker: d.maker, fields: {期间: periodOf(on)}},
      fee,
      '委外费用',
      '1403 原材料',
      '220202 应付货款',
      {sourceEvent: eventId + ':FEE', aux: d.fields['受托方']}
    );
  }
  derived(s, modules, d, 'QC', {'批次': output.id});
  if (lossValue)
    pairJournal(
      s,
      {id: d.id, org: d.org, date: on, maker: d.maker, fields: {期间: periodOf(on)}},
      lossValue,
      '委外批准损耗',
      '6602 管理费用',
      outside.account || '1403 原材料',
      {sourceEvent: eventId}
    );
  (d.outsourcingEvents ||= []).push({
    kind: '收回',
    id: eventId,
    requestId,
    fingerprint,
    line: line.id,
    batch: outside.id,
    qty,
    loss,
    outputItem,
    outputQty,
    consumed: sameItem ? 0 : qty,
    outputBatch: output.id,
    value,
    lossValue,
    fee,
    payable,
    by: user.id,
    on
  });
  const open = d.lines
    .filter(row => row.outsideBatch)
    .some(row => q(s.batches.find(b => b.id === row.outsideBatch)?.qty || 0) > 0);
  if (!open) {
    d.status = '已完成';
    d.execution = '余料已全部收回';
  }
  d.result = open
    ? `已收回 ${outputItem} ${outputQty} kg（待检），仍有余料在外`
    : `已收回 ${outputItem} ${outputQty} kg（待检），委外余料已全部收回`;
}
