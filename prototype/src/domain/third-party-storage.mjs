import {activeWarehouseRules} from './warehouse-configuration.mjs';
import {requireThat as check, quantity, nextId, validDate} from './core.mjs';
import {transferRows, transferAction} from './transfers.mjs';
import {holdStock, frozenRanges, prepareStock} from './inventory.mjs';

// F-3PL 第三方代储与对账. 实际代储业务待企业确认: this file carries only the structure and the rules written in the flow
// (货主与保管方独立, 原移动事件与保管凭证, 回执唯一与来源余额, 回执不自动质量放行, 分批回执承接/未收留在途, 账面·第三方·
// 抽盘三方对账、差异交盘点). No external warehouse or custodian is seeded: an external warehouse is a 仓库与库位
// configuration naming its 保管方; until one is in force every submission is blocked with the pending item named.
const q = value => quantity(value || 0);
const text = value => String(value ?? '').trim();
export const externalReceiptTypes = ['入库', '出库', '冻结'];
export const externalReceiptSource = '外仓回执引用（原型记录，未连接外仓系统）';
export const externalBusinessPending = '实际代储业务待企业确认（F-3PL 来源行）';
const pendingStatuses = ['待审核', '已批准'],
  executedStatuses = ['待三方对账', '差异待盘点', '已完成'];

function activeWarehouses(s, org, on) {
  return activeWarehouseRules(s, org, on);
}
export function externalWarehouses(s, org, on) {
  return activeWarehouses(s, org, on).filter(r => text(r.content?.custodian));
}
export function externalCustodians(s, org, on) {
  return [...new Set(externalWarehouses(s, org, on).map(r => r.content.custodian))];
}
export function custodianLocations(s, org, custodian, on) {
  return [
    ...new Set(
      externalWarehouses(s, org, on)
        .filter(r => !custodian || r.content.custodian === custodian)
        .flatMap(r => r.content.locations || [])
    )
  ];
}

// Quantity other receipts of the same type already claim on one source line: pending receipts reserve it; an outbound
// confirmation stays claimed after execution because it does not move stock again.
function claimed(s, d, type, line) {
  return q(
    Object.values(s.docs)
      .filter(
        o =>
          o.code === '3PL' &&
          o.id !== d.id &&
          o.fields?.['回执类型'] === type &&
          o.fields?.['来源凭证'] === d.fields['来源凭证'] &&
          (pendingStatuses.includes(o.status) || (type === '出库' && executedStatuses.includes(o.status)))
      )
      .flatMap(o => o.lines || [])
      .filter(l => l.sourceLine === line)
      .reduce((n, l) => n + Number(l.actual || 0), 0)
  );
}
// The lines a receipt may take from its source: 入库 — transit lines of a dispatched transfer into the custodian's
// warehouse; 出库 — transfer lines dispatched from it; 冻结 — lots received
// under an executed inbound receipt (the custody voucher) of the same custodian.
export function externalSourceRows(s, d) {
  const x = d.fields,
    type = x['回执类型'],
    source = s.docs[x['来源凭证']],
    locations = new Set(custodianLocations(s, d.org, x['保管方'], d.date));
  if (!source || source.org !== d.org || !locations.size) return [];
  if (type === '入库' && source.code === 'MOV' && source.transfer)
    return transferRows(s, source.id)
      .filter(r => locations.has(r.destination))
      .map(r => ({
        line: r.line,
        batch: r.transitBatch,
        location: r.destination,
        qty: r.qty,
        book: q(r.remaining),
        available: q(r.available - claimed(s, d, type, r.line))
      }));
  if (type === '出库' && source.code === 'MOV' && source.transfer)
    return source.transfer.lines
      .filter(l => locations.has(l.location))
      .map(l => ({
        line: l.id,
        batch: l.batch,
        location: l.location,
        qty: l.qty,
        book: q(l.qty),
        available: q(l.qty - claimed(s, d, type, l.id))
      }));
  if (
    type === '冻结' &&
    source.code === '3PL' &&
    source.fields?.['回执类型'] === '入库' &&
    source.externalExecution &&
    source.fields['保管方'] === x['保管方']
  )
    return source.externalExecution.lines
      .map(l => {
        const b = s.batches.find(row => row.id === l.reconBatch);
        if (!b || !locations.has(b.location)) return null;
        prepareStock(s, b);
        return {
          line: l.id,
          batch: b.id,
          location: b.location,
          qty: b.qty,
          book: q(b.qty),
          available: q(b.qty - b.freeze - claimed(s, d, type, l.id))
        };
      })
      .filter(Boolean);
  return [];
}
// Documents a receipt of this type can reference (for the draft form).
export function externalSourceChoices(s, d, type, custodian) {
  const locations = new Set(custodianLocations(s, d.org, custodian, d.date)),
    docs = Object.values(s.docs).filter(o => o.org === d.org && o.id !== d.id && o.status !== '已取消');
  if (type === '入库')
    return docs.filter(
      o =>
        o.code === 'MOV' &&
        o.transfer &&
        o.transfer.lines.some(l => locations.has(l.destination)) &&
        transferRows(s, o.id).some(r => r.available > 0)
    );
  if (type === '出库')
    return docs.filter(o => o.code === 'MOV' && o.transfer && o.transfer.lines.some(l => locations.has(l.location)));
  if (type === '冻结')
    return docs.filter(
      o =>
        o.code === '3PL' &&
        o.fields?.['回执类型'] === '入库' &&
        o.externalExecution &&
        (!custodian || o.fields['保管方'] === custodian)
    );
  return [];
}
export function externalReceiptLines(s, d) {
  return externalSourceRows(s, d)
    .filter(r => r.available > 0)
    .map((r, index) => ({id: 'L' + (index + 1), sourceLine: r.line, batch: r.batch, book: '', actual: ''}));
}

// F-3PL-N01/N02/N03 (also rechecked at N04 and N05): 货主与保管方独立、原移动事件与保管凭证、回执唯一与来源余额.
// write=true (submission) records the system book quantity on each line; it is never typed in.
export function validateExternalReceipt(s, d, {write = false} = {}) {
  if (write) d.fields['回执来源'] = externalReceiptSource;
  const x = d.fields,
    type = x['回执类型'],
    number = text(x['回执编号']),
    custodian = text(x['保管方']),
    owner = text(x['货主']);
  check(externalReceiptTypes.includes(type), '请选择回执类型：入库、出库或冻结');
  check(number, '请填写外仓回执编号');
  check(custodian && owner, '请填写保管方与货主');
  check(custodian !== owner, '货主与保管方须独立：保管方不能是货主本身');
  check(
    externalCustodians(s, d.org, d.date).includes(custodian),
    `「${custodian}」不是本组织在 ${d.date} 已生效的外部代储仓保管方：${externalBusinessPending}，外仓及保管方须先在仓库与库位配置中登记并生效`
  );
  check(
    !(s.receipts || []).includes(number) &&
      !Object.values(s.docs).some(
        o =>
          o.code === '3PL' &&
          o.id !== d.id &&
          !['草稿', '已退回', '已取消'].includes(o.status) &&
          text(o.fields?.['回执编号']) === number
      ),
    '外仓回执编号已被其他回执使用：' + number
  );
  const source = s.docs[x['来源凭证']];
  const sourceRule = {
    入库: '入库回执须引用已调出至该保管方外仓的调拨单',
    出库: '出库回执须引用自该保管方外仓调出的调拨单',
    冻结: '冻结回执须引用该保管方已确认在外库存的外仓入库回执（保管凭证）'
  }[type];
  check(
    source && source.org === d.org && source.status !== '已取消' && source.code === (type === '冻结' ? '3PL' : 'MOV'),
    sourceRule
  );
  const rows = externalSourceRows(s, d);
  check(rows.length, sourceRule + '；所选来源没有属于该外仓的可承接明细');
  check(
    rows.some(r => r.available > 0),
    '所选来源凭证在该外仓已无可承接余额（已由其他回执承接或占用）'
  );
  check(d.lines.length > 0, '请从来源凭证带出回执明细');
  check(new Set(d.lines.map(l => l.sourceLine)).size === d.lines.length, '同一来源行只能列一次');
  const lines = d.lines.map((l, index) => {
    const row = rows.find(r => r.line === l.sourceLine),
      label = `第${index + 1}行`;
    check(row, label + '：来源行不属于所选来源凭证或该保管方外仓，请重新带出明细');
    check(l.batch === row.batch, label + '：批次须与来源行一致');
    check(
      l.actual !== '' && l.actual != null && Number.isFinite(Number(l.actual)) && q(l.actual) > 0,
      label + '：请填写回执数量'
    );
    check(q(l.actual) <= row.available, `${label}：回执数量 ${q(l.actual)} kg 超过来源可承接余额 ${row.available} kg`);
    const b = s.batches.find(r => r.id === row.batch);
    check(b, label + '：来源批次不存在');
    check(
      (b.owner || '本法人') === owner,
      `${label}：批次 ${b.id} 货权为「${b.owner || '本法人'}」，与回执货主「${owner}」不一致`
    );
    if (write) l.book = row.book;
    return {
      id: l.id,
      sourceLine: row.line,
      batch: row.batch,
      location: row.location,
      qty: q(l.actual),
      book: row.book,
      available: row.available,
      owner: b.owner || '本法人'
    };
  });
  check((d.attachments || []).length > 0, '请上传外仓回执或保管凭证附件');
  return {
    type,
    number,
    source: source.id,
    custodian,
    owner,
    locations: custodianLocations(s, d.org, custodian, d.date),
    lines
  };
}

function freeRanges(s, b, qty) {
  prepareStock(s, b);
  const frozen = frozenRanges(s, b);
  let rest = q(qty);
  const out = [];
  for (const range of b.ranges) {
    let parts = [{start: range.start, end: range.end}];
    for (const f of frozen)
      parts = parts.flatMap(p =>
        p.end <= f.start || p.start >= f.end
          ? [p]
          : [
              {start: p.start, end: Math.min(p.end, f.start)},
              {start: Math.max(p.start, f.end), end: p.end}
            ].filter(r => r.end > r.start)
      );
    for (const p of parts) {
      const take = Math.min(rest, q(p.end - p.start));
      if (take > 0) {
        out.push({start: p.start, end: q(p.start + take)});
        rest = q(rest - take);
      }
      if (!rest) break;
    }
    if (!rest) break;
  }
  check(!rest, '批次 ' + b.id + ' 未冻结数量不足以承接外仓冻结回执');
  return out;
}
// F-3PL-N05 原文「分批回执承接；未收留在途」「回执不自动质量放行」: an inbound receipt receives part or all of the transfer's
// transit through the transfer receipt itself (transfers.mjs, same idempotent request per line); the rest stays in
// transit. An outbound receipt confirms the movement already recorded; a freeze receipt holds the lot. Quality is untouched.
export function executeExternalReceipt(s, d, user) {
  const basis = validateExternalReceipt(s, d),
    lines = [];
  for (const line of basis.lines) {
    if (basis.type === '入库') {
      const requestId = `3PL-${d.id}-${line.id}`;
      const next = transferAction(
        s,
        'receive',
        {
          document: basis.source,
          line: line.sourceLine,
          qty: line.qty,
          date: d.date,
          requestId,
          reason: `外仓入库回执 ${basis.number}（保管方 ${basis.custodian}）`
        },
        user
      );
      Object.assign(s, next);
      s.docs[d.id] = d;
      const receipt = s.transferReceipts.find(r => r.requestId === requestId);
      lines.push({
        id: line.id,
        sourceLine: line.sourceLine,
        qty: line.qty,
        transit: line.batch,
        reconBatch: receipt.batch,
        receipt: receipt.id
      });
    } else if (basis.type === '出库')
      lines.push({id: line.id, sourceLine: line.sourceLine, qty: line.qty, reconBatch: line.batch});
    else {
      const b = s.batches.find(r => r.id === line.batch);
      const hold = holdStock(s, b, d.id, {
        ranges: freeRanges(s, b, line.qty),
        reason: `外仓冻结回执 ${basis.number}（保管方 ${basis.custodian}）`,
        kind: '外仓冻结'
      });
      lines.push({id: line.id, sourceLine: line.sourceLine, qty: line.qty, reconBatch: b.id, hold: hold.id});
    }
  }
  s.receipts.push(basis.number);
  d.externalExecution = {
    type: basis.type,
    source: basis.source,
    custodian: basis.custodian,
    locations: basis.locations,
    executedBy: user.id,
    executedOn: s.accessDate || d.date,
    lines
  };
}

const reconciliationFingerprint = values =>
  JSON.stringify({
    lines: (values.lines || [])
      .map(l => ({id: l.id, thirdParty: text(l.thirdParty), spotCheck: text(l.spotCheck)}))
      .sort((a, b) => a.id.localeCompare(b.id)),
    reason: text(values.reason),
    reconciledOn: text(values.reconciledOn)
  });
export function externalReconciliationReplay(d, values, user) {
  const prior = (d.externalReconciliations || []).find(r => r.requestId === text(values.requestId));
  if (!prior) return false;
  check(
    prior.fingerprint === reconciliationFingerprint(values) && prior.reconciledBy === user.id,
    '同一三方对账标识对应不同内容'
  );
  return true;
}
// F-3PL-N06 原文「账面、第三方、抽盘；差异交盘点」: the book is the system quantity of the lot at the external warehouse; the
// finance reviewer enters the third-party statement and the spot count. All equal → done; a missing spot count stays
// pending (抽盘比例待企业确认, no line is assumed counted); any difference becomes a count draft — never adjusted here.
export function reconcileExternalStock(s, modules, d, values, user, derive) {
  check(
    d.code === '3PL' && d.status === '待三方对账' && d.externalExecution,
    '当前外仓回执没有待三方对账的在外库存变化'
  );
  check(
    user.role === '记账员' && user.id !== d.maker && user.id !== d.externalExecution.executedBy,
    '三方对账须由不同于经办人与执行人的财务复核人（记账员）办理'
  );
  const requestId = text(values.requestId),
    reason = text(values.reason);
  check(requestId, '三方对账缺少本次操作标识');
  check(reason, '请填写对账依据（第三方对账单与抽盘记录）');
  const reconciledOn = validDate(values.reconciledOn || s.accessDate || d.date);
  check(reconciledOn >= d.externalExecution.executedOn, '对账日期不能早于在外库存变化确认日期');
  const rows = d.externalExecution.lines.map(line => {
    const input = (values.lines || []).find(r => r.id === line.id) || {},
      b = s.batches.find(r => r.id === line.reconBatch);
    check(b, '对账批次不存在：' + line.reconBatch);
    check(
      text(input.thirdParty) !== '' && Number.isFinite(Number(input.thirdParty)) && Number(input.thirdParty) >= 0,
      `请填写批次 ${b.id} 的第三方对账数量`
    );
    const spot = text(input.spotCheck);
    check(spot === '' || (Number.isFinite(Number(spot)) && Number(spot) >= 0), `批次 ${b.id} 的抽盘数量须为数字`);
    const book = q(b.qty),
      thirdParty = q(input.thirdParty),
      spotCheck = spot === '' ? null : q(spot);
    const result =
      book !== thirdParty || (spotCheck != null && spotCheck !== book)
        ? '差异'
        : spotCheck == null
          ? '未抽盘待补'
          : '一致';
    return {id: line.id, batch: b.id, location: b.location, book, thirdParty, spotCheck, result};
  });
  const differences = rows.filter(r => r.result === '差异'),
    missing = rows.filter(r => r.result === '未抽盘待补');
  const entry = {
    id: nextId(s, 'EXTREC'),
    requestId,
    fingerprint: reconciliationFingerprint(values),
    document: d.id,
    org: d.org,
    reconciledBy: user.id,
    reconciledOn,
    reason,
    rows,
    conclusion: differences.length ? '差异交盘点' : missing.length ? '未抽盘待补' : '三方一致'
  };
  if (differences.length) {
    const count = derive(
      s,
      modules,
      d,
      'COUNT',
      {盘点范围: [...new Set(differences.map(r => r.location))].join('、'), 差异原因: ''},
      differences.map((r, index) => ({
        id: 'L' + (index + 1),
        batch: r.batch,
        location: r.location,
        book: '',
        actual: '',
        reason: ''
      }))
    );
    count.date = reconciledOn;
    count.externalReconciliation = entry.id;
    entry.count = count.id;
    d.status = '差异待盘点';
    d.execution = '三方对账差异已交盘点';
    d.result = `三方对账差异 ${differences.length} 批，已生成盘点 ${count.id}；本单不直接调账`;
  } else if (missing.length) {
    d.execution = '三方对账待补抽盘';
    d.result = `${missing.length} 批未抽盘：抽盘比例待企业确认，补录抽盘后重新对账`;
  } else {
    d.status = '已完成';
    d.execution = '账面、第三方与抽盘三方一致';
    d.result = '三方对账一致';
  }
  (d.externalReconciliations ||= []).push(entry);
  s.externalReconciliations.push(entry);
  return entry;
}
// A count derived from a reconciliation closes the receipt once it has counted every difference lot; a cancelled count
// hands the receipt back to reconciliation.
export function followExternalCount(s, count, {cancelled = false} = {}) {
  const parent = s.docs[count.source],
    last = parent?.externalReconciliations?.at(-1);
  if (parent?.code !== '3PL' || parent.status !== '差异待盘点' || last?.count !== count.id) return;
  if (cancelled) {
    parent.status = '待三方对账';
    parent.execution = '派生盘点已取消，待重新三方对账';
    parent.result = '盘点 ' + count.id + ' 已取消，请重新办理三方对账';
    parent.version++;
    return;
  }
  const covered = last.rows.filter(r => r.result === '差异').every(r => count.lines.some(l => l.batch === r.batch));
  if (!covered) {
    parent.result = '派生盘点未覆盖全部差异批次，外仓对账保持差异待盘点';
    parent.version++;
    return;
  }
  // The count fixes the book; a third-party statement that still differs from the counted quantity stays open.
  const open = last.rows
    .filter(r => r.result === '差异')
    .map(r => ({
      batch: r.batch,
      thirdParty: r.thirdParty,
      counted: q(count.lines.find(l => l.batch === r.batch)?.actual)
    }))
    .filter(r => r.counted !== r.thirdParty);
  last.countClosed = {document: count.id, date: count.date, thirdPartyOpen: open};
  if (open.length) {
    parent.status = '待三方对账';
    parent.execution = '盘点已调整账面，第三方对账数仍不一致';
    parent.result =
      '盘点 ' +
      count.id +
      ' 已调整账面；第三方对账数与盘点数仍不一致（' +
      open.map(r => `${r.batch} 第三方 ${r.thirdParty} kg / 盘点 ${r.counted} kg`).join('；') +
      '），须与保管方核对后重新三方对账';
    parent.version++;
    return;
  }
  parent.status = '已完成';
  parent.execution = '三方对账差异已由盘点调整';
  parent.result = '差异已由盘点 ' + count.id + ' 按审批结果调整';
  parent.version++;
}
