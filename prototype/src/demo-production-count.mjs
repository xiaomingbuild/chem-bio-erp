import {create, save, command, users} from './erp-store.mjs';
import {countSelectionDraft} from './domain/count-scope.mjs';

// Explicit SIM observations for a newly generated demonstration only. Loading or restoring data never calls this.
export function receiveDemoProductionCount(
  state,
  modules,
  {order, targetWip, date, line, wip, reason = 'SIM-月末现场盘点记录，数量由演练事实明确指定'}
) {
  const [maker, reviewer, counter] = users;
  let made = create(state, modules, 'COUNT', maker, date),
    s = made.s,
    id = made.id;
  const ids = [...line.map(x => 'line:' + order + ':' + x.lot), 'wip:' + order];
  const count = countSelectionDraft(s, {...s.docs[id], date, countIncludeZeroProduction: true}, ids);
  s = save(
    s,
    modules,
    id,
    {fields: {业务日期: date, 盘点范围: 'SIM-生产工单 ' + order, 盘点方式: '快照'}, lines: [], count},
    maker
  );
  const act = (type, user, values) => {
    s = command(s, modules, id, type, user, {requestId: id + '-' + type, ...values}, s.docs[id].version);
  };
  act('startCount', maker, {counter: counter.id, reviewer: reviewer.id});
  const attachment = {
    id: id + '-SIM-EVIDENCE',
    name: 'SIM-生产月末实盘.txt',
    size: 42,
    data: 'data:text/plain;base64,U0lNIGV4cGxpY2l0IHByb2R1Y3Rpb24gY291bnQgZXZpZGVuY2U='
  };
  const entries = s.docs[id].countBlind.objects.map(o => {
    const observation = o.sourceKind === 'workOrder' ? wip : line.find(x => x.lot === o.source)?.actual;
    if (observation === undefined) throw Error('SIM生产实盘必须为每个对象提供明确观察值');
    return {
      object: o.id,
      actual: observation,
      unit: 'kg',
      note: reason,
      components: [
        {
          id: 'SIM-' + o.id,
          process: o.sourceKind === 'workOrder' ? o.processes.at(-1) : o.processes[0],
          materialLot: o.sourceKind === 'materialLot' ? o.source : '',
          actual: observation,
          materialCompletion: 1,
          processingCompletion: 0,
          materialBasis: 'SIM材料实际来源已核对，现场观察量 ' + observation + ' kg',
          processingBasis:
            observation === 0 ? 'SIM已完成产出及损耗结清，现场确认无剩余加工在制' : 'SIM线边尚未投料，无加工完成量',
          attachments: [attachment]
        }
      ]
    };
  });
  act('recordCount', counter, {entries});
  act('handoffCount', counter, {});
  act('reviewCount', reviewer, {reason});
  act('submit', maker, {});
  act('approve', reviewer, {reason});
  act('sendProductionCount', counter, {receiver: maker.id, reason});
  if (targetWip) s = save(s, modules, targetWip, {fields: {业务日期: date}}, maker, s.docs[targetWip].version);
  act('receiveProductionCount', maker, {
    reason,
    ...(targetWip ? {targetWip, targetExpectedVersion: s.docs[targetWip].version} : {})
  });
  return {s, count: id, wip: s.docs[id].productionHandoff.receipt.wip};
}
