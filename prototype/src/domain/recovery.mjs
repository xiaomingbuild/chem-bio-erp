import {migrateState} from '../state/migration.mjs';
import {copy, requireThat as check, nextId, audit, validDate, periodOf, assertPeriod, notApprover} from './core.mjs';
import {requireAccess, captureOwnership} from './authorization.mjs';
import {registerIncoming, paymentResult} from './treasury.mjs';
import {initializeDomain} from './configuration.mjs';

const stable = value => JSON.stringify(value);
const factKey = e =>
  stable([e.kind, e.number, e.org, e.direction, e.amount, e.customer || e.party, e.actualDate || e.date]);
function physicalOwnership(current, snapshot, changes, physical, consumption) {
  const records = [];
  for (const change of changes) {
    const entries = value =>
      Array.isArray(value)
        ? value.map((r, i) => [r?.id ?? String(i), r])
        : value && typeof value === 'object'
          ? Object.entries(value)
          : [];
    const before = new Map(entries(change.before)),
      after = new Map(entries(change.after));
    for (const key of new Set([...before.keys(), ...after.keys()]))
      if (stable(before.get(key)) !== stable(after.get(key))) {
        for (const value of [before.get(key), after.get(key)])
          if (value && typeof value === 'object')
            records.push({
              ...value,
              document: value.document || (change.key === 'docs' || change.key === 'workOrders' ? key : undefined)
            });
      }
  }
  const input = {org: current.organization, inputs: [...physical, ...consumption, ...records]};
  const a = captureOwnership(current, input),
    b = captureOwnership(snapshot, input);
  return {
    organizations: [...new Set([...a.organizations, ...b.organizations])].sort(),
    warehouses: [...new Set([...a.warehouses, ...b.warehouses])].sort()
  };
}
function administrator(s, user, operation) {
  const u = requireAccess(s, user, operation, null, 'OPS');
  check(u.role === '系统管理员' && !u.scope && !u.warehouses?.length, '完整备份与恢复需要未限制组织和仓库范围的管理员');
  return u;
}
async function digest(value) {
  const data = new TextEncoder().encode(stable(value));
  return [...new Uint8Array(await globalThis.crypto.subtle.digest('SHA-256', data))]
    .map(n => n.toString(16).padStart(2, '0'))
    .join('');
}
export function backupTotals(s) {
  return {
    documents: Object.keys(s.docs).length,
    batches: s.batches.length,
    quantity: s.batches.reduce((n, b) => n + b.qty, 0),
    stockValue: s.batches.reduce((n, b) => n + b.cost, 0),
    payable: s.payables.reduce((n, p) => n + p.open, 0),
    receivable: s.receivables.reduce((n, p) => n + p.open, 0),
    vouchers: s.vouchers.length,
    bankFacts: s.cashEvents.length,
    pendingRecovery: (s.recoveryQueue || []).filter(r => r.status !== '已承接').length
  };
}
function validateSnapshot(s) {
  check(s?.schema === 2 && s.domainVersion === 3, '备份数据版本不受支持');
  check(
    s.docs && typeof s.docs === 'object' && !Array.isArray(s.docs) && s.periods && s.workOrders,
    '备份缺少业务字典'
  );
  for (const key of [
    'batches',
    'moves',
    'payables',
    'receivables',
    'funds',
    'allocations',
    'vouchers',
    'events',
    'configuration',
    'cashEvents',
    'estimates',
    'openingLedger',
    'openingStocks',
    'costRuns',
    'assetCards',
    'assetEvents',
    'invoices',
    'invoiceMatches',
    'valueEvents',
    'costs',
    'genealogy',
    'published',
    'reservations',
    'equipment',
    'prepayments',
    'holds'
  ])
    check(Array.isArray(s[key]), '备份缺少数据表：' + key);
  for (const d of Object.values(s.docs))
    check(d.id && d.code && d.org && d.fields && Array.isArray(d.lines), '备份含不完整业务单据');
  const unique = rows => new Set(rows.map(r => r.id)).size === rows.length;
  for (const key of ['batches', 'vouchers', 'payables', 'receivables', 'funds'])
    check(unique(s[key]), '备份含重复标识：' + key);
  check(
    s.batches.every(b => b.id && Number.isFinite(b.qty) && b.qty >= 0 && Number.isSafeInteger(b.cost) && b.cost >= 0),
    '备份库存数量或价值异常'
  );
  for (const rows of [s.payables, s.receivables])
    check(
      rows.every(
        r => Number.isSafeInteger(r.amount) && Number.isSafeInteger(r.open) && r.open >= 0 && r.open <= r.amount
      ),
      '备份往来余额异常'
    );
  check(
    s.allocations.every(a => a.used >= 0 && a.amount >= a.used && s.funds.some(f => f.id === a.fund)),
    '备份资金分配或来源异常'
  );
  for (const v of s.vouchers) {
    check(Array.isArray(v.lines) && v.lines.length > 0, '备份凭证明细缺失');
    const delta = v.lines.reduce(
      (n, l) => n + Math.round(Number(l.debit || 0) * 100) - Math.round(Number(l.credit || 0) * 100),
      0
    );
    check(Number.isFinite(delta) && delta === 0, '备份凭证借贷不平衡：' + v.id);
  }
  migrateState(s);
  return s;
}
export async function makeBackup(s, user) {
  administrator(s, user, 'export');
  validateSnapshot(s);
  const snapshot = copy(s);
  return {
    format: 'CB-ERP-PROTOTYPE',
    version: 1,
    createdAt: new Date().toISOString(),
    revision: s.revision,
    checksum: await digest(snapshot),
    totals: backupTotals(snapshot),
    snapshot
  };
}
export async function verifyBackup(pack) {
  check(pack?.format === 'CB-ERP-PROTOTYPE' && pack.version === 1, '请选择本版本生成的完整备份文件');
  validateSnapshot(pack.snapshot);
  check(pack.checksum === (await digest(pack.snapshot)), '备份校验码不符，文件可能不完整或已经修改');
  check(stable(pack.totals) === stable(backupTotals(pack.snapshot)), '备份汇总与明细不一致');
  return backupTotals(pack.snapshot);
}
// Facts still waiting from an earlier restore. They are not part of the current tables (they were never booked), so a
// later restore carries them over whatever else changed (WP-FIX STATE-02).
const waitingFacts = current =>
  (current.recoveryQueue || [])
    .filter(r => r.status !== '已承接')
    .map(r => ({
      type: r.type,
      number: r.number,
      org: r.org,
      amount: r.amount,
      date: r.date,
      externalStatus: r.externalStatus,
      fact: copy(r.fact),
      bankEvent: copy(r.bankEvent || null)
    }));
const PHYSICAL = '实物及关联业务事实';
export function recoveryDifferences(current, snapshot) {
  const pending = waitingFacts(current);
  const physical = current.moves.filter(m => !snapshot.moves.some(b => b.id === m.id));
  const consumption = (current.productionEvents || []).filter(
    e => e.type === '实投报工' && !(snapshot.productionEvents || []).some(b => b.id === e.id)
  );
  if (physical.length || consumption.length) {
    // A frontend recovery fixture retains one consistent continuation: stock,
    // source documents, costing and their financial effects are reviewed together.
    // It restores recorded results and never runs the physical operation again.
    // The waiting queue is carried separately below; the state epoch only identifies the data generation (STATE-04).
    const excluded = new Set([
      'events',
      'configuration',
      'configRuns',
      'revision',
      'sequences',
      'restoreRuns',
      'restoreArchives',
      'recoveryQueue',
      'dataEpoch'
    ]);
    const changes = Object.keys(current)
      .filter(key => !excluded.has(key) && stable(current[key]) !== stable(snapshot[key]))
      .map(key => ({key, before: copy(snapshot[key]), after: copy(current[key])}));
    const dates = [...physical, ...consumption]
      .map(e => e.date || current.docs[e.source || e.document]?.date || e.period + '-01')
      .sort();
    // WP-FIX STATE-02: facts still waiting from an earlier restore are kept next to the physical continuation; they
    // are not in the current tables, so the physical change set does not contain them.
    return [
      {
        type: PHYSICAL,
        number: 'PHYSICAL-' + current.revision,
        org: current.organization,
        amount: physical.reduce((n, m) => n + Math.abs(m.amount || 0), 0),
        date: dates.at(-1),
        externalStatus: '已发生',
        fact: {
          ownershipEvidence: physicalOwnership(current, snapshot, changes, physical, consumption),
          physical: copy(physical),
          consumption: copy(consumption),
          changes,
          quantity: physical.reduce((n, m) => n + Math.abs(m.qty), 0),
          rules: copy(current.configuration),
          bankFacts: current.cashEvents.filter(e => !snapshot.cashEvents.some(b => factKey(b) === factKey(e))).length
        }
      },
      ...pending
    ];
  }
  const incoming = current.cashEvents
    .filter(e => e.direction === 1 && !snapshot.cashEvents.some(b => factKey(b) === factKey(e)))
    .map(e => ({
      type: '到账事实',
      number: e.number,
      org: e.org,
      amount: e.amount,
      date: e.actualDate || e.date,
      externalStatus: '成功',
      fact: {...copy(e), ownershipEvidence: captureOwnership(current, e)}
    }));
  const payments = (current.paymentInstructions || [])
    .filter(i => ['成功', '失败', '结果未知', '已发送'].includes(i.status))
    .filter(i => {
      const old = (snapshot.paymentInstructions || []).find(o => o.number === i.number && o.org === i.org);
      return (
        !old ||
        old.status !== i.status ||
        old.bankVersion !== i.bankVersion ||
        (i.status === '成功' &&
          !snapshot.cashEvents.some(e => e.number === i.number && e.direction === -1 && e.org === i.org))
      );
    })
    .map(i => {
      const bank = current.cashEvents.find(e => e.source === i.id && e.direction === -1),
        last = i.history?.at(-1);
      const date =
        i.actualResultDate ||
        bank?.actualDate ||
        bank?.date ||
        last?.actualDate ||
        last?.date ||
        i.paymentDate ||
        i.date;
      return {
        type: '付款结果',
        number: i.number,
        org: i.org,
        amount: i.amount,
        date,
        externalStatus: i.status,
        fact: {...copy(i), ownershipEvidence: captureOwnership(current, i)},
        bankEvent: copy(bank || null)
      };
    });
  const rows = [...incoming, ...payments, ...pending],
    seen = new Set();
  return rows.filter(r => {
    const key = stable([r.type, r.number, r.org, r.externalStatus, r.fact.bankVersion || 0, r.amount]);
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}
export async function restoreBackup(current, pack, user, {reason, expectedRevision} = {}) {
  user = administrator(current, user, 'config');
  check(reason?.trim(), '请填写恢复依据');
  check(current.revision === expectedRevision, '预览后业务数据已改变，请重新预览备份差异');
  await verifyBackup(pack);
  const s = migrateState(pack.snapshot),
    prior = backupTotals(current);
  for (const [key, n] of Object.entries(current.sequences || {})) s.sequences[key] = Math.max(s.sequences[key] || 0, n);
  // WP-FIX AUD-1-data-integrity-4 (§13.2 恢复后不能覆盖已有事件): every document number of the replaced state stays reserved,
  // so a document created after the restore never takes the number (or the FK- bank instruction) of one that existed before.
  for (const docId of Object.keys(current.docs || {})) {
    const match = /^(.+-)(\d+)$/.exec(docId);
    if (match) s.sequences['DOC:' + match[1]] = Math.max(s.sequences['DOC:' + match[1]] || 0, Number(match[2]));
  }
  // A restored backup gets the same domain migrations as a reloaded state,
  // before differences are computed against the current state.
  initializeDomain(s);
  const differences = recoveryDifferences(current, s);
  s.revision = Math.max(current.revision, s.revision) + 1;
  s.restoreRuns = copy(current.restoreRuns || []);
  const id = nextId(s, 'RESTORE'),
    restoredAt = new Date().toISOString();
  // WP-FIX STATE-04: a new data generation; form drafts kept in any tab for the replaced data are no longer loaded.
  s.dataEpoch = id + '@' + restoredAt;
  // Keep a complete pre-restore recovery point. Existing archive payloads live in
  // the carried archive list, so repeated restores do not nest full archives.
  // WP-FIX STATE-06: the storage adapter keeps each snapshot under its own key (state/restore-archives.mjs); the
  // business state stores only the list.
  const archive = copy(current);
  delete archive.restoreArchives;
  s.restoreArchives = copy(current.restoreArchives || []);
  s.restoreArchives.push({id, createdAt: restoredAt, reason, snapshot: archive});
  for (const record of differences) {
    const existing = s.recoveryQueue.find(
      r => r.type === record.type && r.number === record.number && r.org === record.org && r.status !== '已承接'
    );
    const row = {
      ...record,
      id: existing?.id || nextId(s, 'RECOVERY'),
      restore: id,
      status: '待复核',
      history: [],
      version: 1
    };
    if (existing) Object.assign(existing, row);
    else s.recoveryQueue.push(row);
  }
  // WP-FIX AUD-1-data-integrity-5 (§2.3 审计只追加): audit events recorded after the backup stay in the operation audit,
  // marked as coming from the replaced data; the restore event follows them.
  const known = new Set(s.events.map(e => e.id));
  for (const event of current.events || []) if (!known.has(event.id)) s.events.push({...copy(event), preRestore: id});
  s.restoreRuns.push({
    id,
    checksum: pack.checksum,
    backupCreatedAt: pack.createdAt,
    restoredAt,
    reason,
    user: user.id,
    before: prior,
    restored: backupTotals(s),
    pending: differences.length
  });
  audit(s, id, user, '恢复演示备份', reason + '；承接队列 ' + differences.length + ' 项；已保存恢复前快照');
  return s;
}
function replay(s, r, user) {
  if (r.type === '实物及关联业务事实') {
    for (const change of r.fact.changes)
      check(
        stable(s[change.key]) === stable(change.before),
        '恢复待办期间关联业务已改变：' + change.key + '；请重新核对恢复快照'
      );
    for (const change of r.fact.changes) s[change.key] = copy(change.after);
    // Historical references remain resolvable without publishing restored drafts.
    for (const rule of r.fact.rules)
      if (!s.configuration.some(c => c.id === rule.id))
        s.configuration.push({...copy(rule), status: '历史', recoveryReference: true});
    const retained = s.recoveryQueue.find(x => x.id === r.id);
    Object.assign(retained, {
      status: '已承接',
      executor: user.id,
      executedAt: new Date().toISOString(),
      result: '实物与关联业务结果整体承接；未重新执行收发或消耗'
    });
    return retained;
  }
  const date = r.bookDate || r.date;
  validDate(date);
  assertPeriod(s, periodOf(date));
  const start = s.cashEvents.length;
  let instruction;
  if (r.type === '到账事实') {
    const f = r.fact,
      receipt = registerIncoming(s, {
        number: f.number,
        customer: f.customer,
        amount: f.amount,
        currency: f.currency || (f.currencyVersion ? undefined : 'CNY'),
        org: f.org,
        date,
        source: r.id,
        maker: r.preparer
      });
    receipt.ownershipEvidence = copy(f.ownershipEvidence);
  } else {
    const fact = r.fact;
    let i = s.paymentInstructions.find(i => i.number === fact.number && i.org === fact.org);
    if (i)
      check(
        i.amount === fact.amount && i.party === fact.party && i.kind === fact.kind,
        '恢复后的指令内容与已知外部事实冲突'
      );
    else {
      i = {...copy(fact), status: '已批准', bankVersion: 0, history: [], version: 1};
      s.paymentInstructions.push(i);
    }
    i.ownershipEvidence = copy(fact.ownershipEvidence);
    if (r.externalStatus === '成功' && !s.cashEvents.some(e => e.source === i.id && e.direction === -1))
      i.status = '已批准';
    if (r.externalStatus === '已发送') i.status = '已发送';
    else
      paymentResult(
        s,
        i,
        {
          eventId: r.id + '-FACT',
          result: r.externalStatus,
          sequence: Math.max(i.bankVersion + 1, fact.bankVersion || 1),
          evidence: '恢复承接：' + r.reason,
          date
        },
        {externalFact: true}
      ); // WP-FIX AUD-1-purchase-warehouse-5: a known bank fact is not re-sent
    instruction = s.paymentInstructions.find(x => x.id === i.id);
    instruction.actualResultDate = r.date;
    if (instruction.history?.length) instruction.history.at(-1).actualDate = r.date;
  }
  for (const event of s.cashEvents.slice(start)) {
    event.actualDate = r.date;
    event.restoreSource = r.id;
    event.externalEvidence = copy(r.bankEvent || r.fact);
    event.ownershipEvidence = copy(r.fact.ownershipEvidence);
  }
  const retained = s.recoveryQueue.find(x => x.id === r.id);
  Object.assign(retained, {
    status: '已承接',
    executor: user.id,
    executedAt: new Date().toISOString(),
    instruction: instruction?.id,
    clearingStatus: instruction?.clearingStatus
  });
  return retained;
}
export function recoveryAction(state, action, payload, user) {
  const s = copy(state);
  let r = (s.recoveryQueue || []).find(r => r.id === payload.id);
  check(r, '恢复待处理事实不存在');
  user = requireAccess(s, user, action === 'prepare' ? 'save' : action === 'approve' ? 'approve' : 'execute', r, 'OPS');
  requireAccess(s, user, action === 'prepare' ? 'save' : action === 'approve' ? 'approve' : 'execute', r.fact, 'OPS');
  if (action === 'prepare') {
    check(['经办员', '记账员'].includes(user.role), '需要财务经办人复核恢复事实');
    check(r.status === '待复核', '本项已经送审或完成');
    validDate(payload.bookDate);
    check(payload.bookDate >= r.date, '承接记账日期不能早于外部事实');
    assertPeriod(s, periodOf(payload.bookDate));
    check(payload.reason?.trim(), '请填写承接依据');
    r.bookDate = payload.bookDate;
    r.reason = payload.reason;
    r.preparer = user.id;
    r.status = '待审核';
  } else if (action === 'approve') {
    check(user.role === '审核员' && user.id !== r.preparer, '需要独立财务审核人');
    check(r.status === '待审核', '本项不在待审核状态');
    r.status = '已批准';
    r.reviewer = user.id;
  } else if (action === 'execute') {
    check(user.role === '执行员', '需要资金执行员承接已知事实');
    if (r.status === '已承接') return s;
    check(r.status === '已批准', '恢复事实尚未批准');
    notApprover(r.reviewer, user);
    // WP-FIX STATE-02: a physical continuation restores the related tables (cash events included) as a whole and checks
    // them against the restored values, so it is taken over before any money fact waiting next to it.
    const physicalFirst =
      r.type !== PHYSICAL && s.recoveryQueue.find(x => x.type === PHYSICAL && x.status !== '已承接');
    check(!physicalFirst, '请先承接实物及关联业务事实 ' + (physicalFirst?.number || '') + '，再承接资金事实');
    r = replay(s, r, user);
  } else throw Error('不支持的恢复办理动作');
  r.version++;
  r.history.push({action, user: user.id, date: new Date().toISOString(), reason: payload.reason || r.reason});
  audit(
    s,
    r.id,
    user,
    {prepare: '复核恢复事实', approve: '批准恢复承接', execute: '承接恢复事实'}[action],
    payload.reason || r.reason
  );
  s.revision++;
  return s;
}
