// F-ENV-N01/N03: residues are registered in a controlled staging ledger kept outside stock batches, so they can never be
// issued, shipped or transferred as material; an environmental handover moves only registered open quantity to a receiver
// with a current qualification. Identity confirmation (which would allow sale or reuse) depends on enterprise policy
// (Q04/Q07) and is not built: every residue stays 待判, and only 委托处置 can pass.
import {copy, requireThat as check, quantity, nextId, validDate, periodOf, assertPeriod, audit} from './core.mjs';
import {requireAccess} from './authorization.mjs';
import {inactiveMaster} from './master-references.mjs';

export const residueDestinations = ['委托处置', '回收再用', '对外销售'];
// Documents that can give rise to a residue, with the statuses in which their fact is complete.
export const residueSourceStatuses = {
  EXEC: ['已完成'],
  FIN: ['已完成'],
  CONT: ['已完成'],
  RECOV: ['已完成'],
  MRB: ['待关闭复核', '已完成']
};
const handoverLive = ['待审核', '已批准'];
export function residueReserved(s, id, {exclude} = {}) {
  return quantity(
    Object.values(s.docs)
      .filter(d => d.code === 'ENV' && d.id !== exclude && handoverLive.includes(d.status))
      .flatMap(d => d.lines || [])
      .filter(l => l.residue === id)
      .reduce((n, l) => n + Number(l.qty || 0), 0)
  );
}
export function residueOpen(s, id, {exclude} = {}) {
  const row = (s.residues || []).find(r => r.id === id);
  if (!row || row.status === '已撤销') return 0;
  return quantity(row.qty - (row.transferred || 0) - residueReserved(s, id, {exclude}));
}
export function residueSources(s, org) {
  return Object.values(s.docs).filter(
    d =>
      d.org === org &&
      residueSourceStatuses[d.code]?.includes(d.status) &&
      (d.code !== 'MRB' || d.dispositionExecution?.method === '报废')
  );
}
export function residueAction(state, action, payload, user) {
  const s = copy(state);
  if (action === 'register') {
    user = requireAccess(s, user, 'create', {org: s.organization}, 'ENV');
    check(user.role === '经办员', '残余物登记须由车间经办岗位办理');
    const requestId = String(payload.requestId || '').trim();
    check(requestId, '残余物登记缺少本次操作标识');
    const fields = {
      source: String(payload.source || '').trim(),
      name: String(payload.name || '').trim(),
      qty: quantity(payload.qty || 0),
      location: String(payload.location || '').trim(),
      basis: String(payload.basis || '').trim(),
      date: String(payload.date || s.accessDate || '2026-09-30')
    };
    const fingerprint = JSON.stringify(fields),
      prior = s.residues.find(r => r.requestId === requestId);
    if (prior) {
      check(prior.fingerprint === fingerprint && prior.registeredBy === user.id, '同一残余物登记标识对应不同内容');
      return state;
    }
    validDate(fields.date);
    assertPeriod(s, periodOf(fields.date));
    check(fields.name, '请填写残余物名称');
    check(fields.qty > 0, '登记数量须大于零');
    check(fields.location, '请填写受控暂存位置');
    check(fields.basis, '请填写产生依据');
    let org = s.organization;
    if (fields.source) {
      const source = s.docs[fields.source];
      check(source && residueSourceStatuses[source.code], '产生来源须为生产报工、完工、连续报产、回收作业或报废处置');
      check(
        residueSourceStatuses[source.code].includes(source.status),
        `产生来源 ${source.id} 尚未完成，不能登记残余物`
      );
      check(!user.scope || source.org === user.scope, '产生来源不在授权组织范围');
      check(fields.date >= source.date, '登记日期不能早于产生来源日期');
      org = source.org;
      if (source.code === 'MRB') {
        check(source.dispositionExecution?.method === '报废', '质量处置来源须为已执行的报废处置');
        const registered = s.residues
          .filter(r => r.source === source.id && r.status !== '已撤销')
          .reduce((n, r) => n + r.qty, 0);
        check(
          quantity(registered + fields.qty) <= quantity(source.dispositionExecution.qty),
          `报废来源累计登记 ${quantity(registered + fields.qty)} kg 超过报废数量 ${source.dispositionExecution.qty} kg`
        );
      }
    }
    const row = {
      id: nextId(s, 'RES'),
      org,
      ...fields,
      sourceCode: s.docs[fields.source]?.code || '',
      unit: 'kg',
      identity: '待判',
      storage: '受控暂存',
      status: '待处理',
      transferred: 0,
      transfers: [],
      registeredBy: user.id,
      registeredOn: fields.date,
      period: periodOf(fields.date),
      requestId,
      fingerprint,
      history: [{action: '登记待判残余物', user: user.id, date: fields.date, qty: fields.qty}]
    };
    s.residues.push(row);
    audit(
      s,
      fields.source || row.id,
      user,
      '登记待判残余物',
      `${row.id} · ${row.name} ${row.qty} kg · ${row.location}`
    );
  } else if (action === 'cancel') {
    const row = s.residues.find(r => r.id === payload.id);
    check(row, '残余物登记不存在');
    user = requireAccess(s, user, 'approve', row, 'ENV');
    const requestId = String(payload.requestId || '').trim(),
      reason = String(payload.reason || '').trim();
    if (row.status === '已撤销' && row.cancellation?.requestId === requestId) {
      check(row.cancellation.reason === reason && row.cancellation.by === user.id, '同一撤销标识对应不同内容');
      return state;
    }
    check(user.role === '审核员' && user.id !== row.registeredBy, '残余物登记须由非登记人的环保审核岗位撤销');
    check(requestId, '撤销登记缺少本次操作标识');
    check(reason, '请填写撤销原因');
    check(row.status === '待处理' && !row.transferred, '残余物已有移交事实，不能撤销登记；须按关联更正处理');
    const refs = Object.values(s.docs).filter(
      d =>
        d.code === 'ENV' &&
        ['待审核', '已批准', '已完成'].includes(d.status) &&
        (d.lines || []).some(l => l.residue === row.id)
    );
    check(!refs.length, `残余物已被环保交接单 ${refs.map(d => d.id).join('、')} 引用，须先撤回该单`);
    row.status = '已撤销';
    row.cancellation = {by: user.id, on: s.accessDate || '2026-09-30', reason, requestId};
    row.history.push({action: '撤销登记', user: user.id, date: row.cancellation.on, reason});
    audit(s, row.source || row.id, user, '撤销残余物登记', `${row.id}：${reason}`);
  } else throw Error('不支持的残余物操作');
  s.revision++;
  return s;
}
// F-ENV-N03: run on submission, approval and execution of a handover. Open balance is computed live from the ledger and
// other handovers in approval, so a cancelled handover gives its quantity back without a release step.
export function validateResidueDisposal(s, d, {on = d.date} = {}) {
  const x = d.fields || {},
    destination = x['去向'];
  check(residueDestinations.includes(destination), '请选择去向（委托处置、回收再用或对外销售）');
  check((d.lines || []).length > 0, '请添加引用残余物登记的交接明细');
  const totals = new Map();
  for (const [index, line] of d.lines.entries()) {
    const row = `第${index + 1}行：`,
      residue = (s.residues || []).find(r => r.id === line.residue);
    check(residue, row + '请选择受控暂存的残余物登记');
    check(residue.org === d.org, row + `残余物 ${residue.id} 不属于本组织`);
    check(residue.status === '待处理', row + `残余物 ${residue.id} 当前为${residue.status}，不能再安排移交`);
    check(quantity(line.qty) > 0, row + '转出数量须大于零');
    if (['回收再用', '对外销售'].includes(destination))
      check(
        residue.identity === '已确认',
        row +
          `残余物 ${residue.id}（${residue.name}）身份未确认，禁止${destination}；身份确认依据与确认岗位待企业确认（Q04/Q07），目前仅可委托处置`
      );
    totals.set(residue.id, quantity((totals.get(residue.id) || 0) + quantity(line.qty)));
  }
  for (const [id, qty] of totals) {
    const open = residueOpen(s, id, {exclude: d.id});
    check(qty <= open, `残余物 ${id} 本次转出 ${qty} kg 超过未清余额 ${open} kg（已扣除已移交及其他在办交接）`);
  }
  const receiver = String(x['接收方'] || '').trim();
  check(receiver, '请填写接收方');
  const inactive = inactiveMaster(s, 'BP', '主体名称', receiver, d.org);
  check(!inactive, `接收方 ${receiver} 的客商档案已于 ${inactive?.deactivatedOn} 停用，不能移交`);
  check(String(x['接收资格编号'] || '').trim(), '请填写接收方资格证照编号');
  const valid = String(x['接收资格有效期'] || '');
  check(/^\d{4}-\d{2}-\d{2}$/.test(valid), '请填写接收方资格有效期');
  check(valid >= on, `接收方资格已于 ${valid} 到期，不能办理移交`);
  return [...totals].map(([residue, qty]) => ({residue, qty, open: residueOpen(s, residue, {exclude: d.id})}));
}
// F-ENV-N05: the executed handover reduces the open balance of each registration it moves.
export function transferResidues(s, d) {
  for (const line of d.lines) {
    const row = s.residues.find(r => r.id === line.residue);
    row.transferred = quantity((row.transferred || 0) + quantity(line.qty));
    row.transfers.push({
      document: d.id,
      line: line.id,
      qty: quantity(line.qty),
      received: quantity(line.actual),
      date: d.date,
      destination: d.fields['去向'],
      receiver: d.fields['接收方']
    });
    if (row.transferred >= row.qty) row.status = '已处置';
  }
}
