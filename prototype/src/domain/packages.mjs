// F-PKG: packaging and returnable containers. The PKG document is the issue only: its draft names the shipment the
// containers leave with (原发出单), each container's identity (一次性 / 周转, read from its registered 器具 resource)
// and source (new, or reused after cleaning), and for returnable containers the contract deposit, rent basis and refund
// method — all entered by the user, no default amounts (N01). Submission checks scope, cleaning/quality validity and the
// deposit source (N02/N03); approval confirms deposit and rent basis, which stay locked (N04); execution confirms the
// physical issue. Returns are recorded afterwards, several times, never above the outstanding quantity, and returned
// containers are reusable only after a confirmed cleaning (N05). The AR/AP accountant settles the deposit: a refund
// becomes a customer refund instruction in the independent payment flow, a damage deduction a retained-deposit record
// (N06). Rent rates, deduction rates and the deduction account stay with the enterprise.
import {
  copy,
  requireThat as check,
  quantity,
  cents,
  nextId,
  validDate,
  audit,
  notApprover,
  docApprovers
} from './core.mjs';
import {requireAccess} from './authorization.mjs';
import {fundBalance, createPayment} from './treasury.mjs';
import {copyPartnerReference, samePartnerReference} from './partner-identity.mjs';

export const packageSources = ['新启用', '清洗回用'];
const blank = value => value === '' || value == null;
const identityOf = value =>
  /周转/.test(String(value || '')) ? '周转' : /一次性/.test(String(value || '')) ? '一次性' : '';
const sum = (rows, key) => quantity(rows.reduce((n, r) => n + Number(r[key] || 0), 0));
// Registered containers: published 仓储资源 of type 器具 whose 包装方式 names the identity.
export function packageResources(s, org) {
  const latest = new Map();
  for (const p of s.published || [])
    if (p.code === 'RM' && p.status === '有效' && (!org || p.org === org) && p.fields?.['资源类型'] === '器具')
      latest.set(p.fields['资源名称'], p);
  return [...latest.values()].map(p => ({
    name: p.fields['资源名称'],
    identity: identityOf(p.fields['包装方式']),
    resource: p.source
  }));
}
export const packageIdentity = (s, name, org) => packageResources(s, org).find(r => r.name === name)?.identity || '';
// F-PKG-N01: the identity column is never typed; it follows the container resource.
export const packageLinesWithIdentity = (s, d) =>
  (d.lines || []).map(line => ({...line, identity: packageIdentity(s, line.name, d.org)}));
const issued = (s, org) => Object.values(s.docs).filter(d => d.code === 'PKG' && d.packageIssue && d.org === org);
const returnsOf = (s, d, line) => (s.packageReturns || []).filter(r => r.source === d.id && (!line || r.line === line));
export function packageLineBalance(s, d, line) {
  const rows = returnsOf(s, d, line.line),
    received = sum(rows, 'received'),
    damaged = sum(rows, 'damaged');
  return {
    sent: quantity(line.sent),
    received,
    damaged,
    outstanding: quantity(line.sent - received - damaged),
    pendingCleaning: sum(
      rows.filter(r => !r.cleaning),
      'received'
    )
  };
}
// Reuse pool of one container type: cleaned returns minus containers already reissued from it.
export function packagePool(s, name, org) {
  const rows = (s.packageReturns || []).filter(r => r.package === name && r.org === org);
  const cleaned = sum(
      rows.filter(r => r.cleaning),
      'received'
    ),
    reused = sum(
      issued(s, org)
        .flatMap(d => d.packageIssue.lines)
        .filter(l => l.name === name && l.source === '清洗回用'),
      'sent'
    );
  return {
    cleaned,
    reused,
    available: quantity(cleaned - reused),
    pendingCleaning: sum(
      rows.filter(r => !r.cleaning),
      'received'
    ),
    damaged: sum(rows, 'damaged')
  };
}
export function customerOutstanding(s, customer, name, org, except, reference) {
  return quantity(
    issued(s, org)
      .filter(
        d =>
          d.id !== except &&
          samePartnerReference(d.packageIssue, reference || {}, {
            leftName: d.packageIssue.customer,
            rightName: customer
          })
      )
      .flatMap(d =>
        d.packageIssue.lines
          .filter(l => l.identity === '周转' && l.name === name)
          .map(l => packageLineBalance(s, d, l).outstanding)
      )
      .reduce((n, x) => n + x, 0)
  );
}
// Outstanding of every returnable line issued with the same original shipment, across its PKG documents.
export function shipmentOutstanding(s, ship, org) {
  const rows = {};
  for (const d of issued(s, org).filter(d => d.packageIssue.ship === ship))
    for (const l of d.packageIssue.lines.filter(l => l.identity === '周转')) {
      const b = packageLineBalance(s, d, l);
      rows[l.name] = quantity((rows[l.name] || 0) + b.outstanding);
    }
  return rows;
}
function depositFund(s, d, id, amount) {
  const fund = s.funds.find(f => f.id === id);
  check(
    fund && samePartnerReference(fund, d, {leftName: fund.customer, rightName: d.fields['客户']}) && fund.org === d.org,
    '押金到账流水须为本客户、本组织的银行到账'
  );
  check(fund.purpose !== '押金' || fund.depositFor === d.id, '该到账已登记为其他器具单的押金');
  // F-PKG-N03 「押金不得当作货款保障」: a receipt already guaranteeing an order or clearing a receivable is not a deposit.
  check(
    !fund.allocated && !(s.cashMatches || []).some(m => m.fund === fund.id),
    '该到账已分配为订单保障或用于应收核销，押金不得当作货款保障'
  );
  check(fundBalance(s, fund).free >= amount, '押金到账可用余额不足本单押金');
  return fund;
}
// F-PKG-N02/N03: scope, identities, cleaning/quality validity, original shipment, deposit source and outstanding counts.
export function validatePackageIssue(s, d) {
  const customer = d.fields['客户'],
    ship = s.docs[d.fields['原发出单']];
  check(
    ship?.code === 'SHIP' &&
      ship.org === d.org &&
      samePartnerReference(ship, d, {leftName: ship.fields?.['客户'], rightName: customer}) &&
      ['已批准', '已完成'].includes(ship.status),
    '原发出单须为同一客户、同一组织已批准或已完成的销售出库单'
  );
  check(String(d.fields['使用范围'] || '').trim(), '请填写包装使用范围');
  check(d.lines.length > 0, '请至少添加一行包装物');
  const lines = d.lines.map((l, index) => {
    const row = `第${index + 1}行：`,
      identity = packageIdentity(s, l.name, d.org);
    check(identity, row + '包装物「' + (l.name || '未选择') + '」未在仓储资源（资源类型：器具）登记一次性或周转身份');
    check(l.identity === identity, row + '器具身份与仓储资源档案不一致，请重新保存');
    check(!blank(l.sent) && Number.isInteger(Number(l.sent)) && Number(l.sent) > 0, row + '发出数须为大于零的整数件');
    check(packageSources.includes(l.source), row + '请选择器具来源：新启用或清洗回用');
    check(identity === '周转' || l.source === '新启用', row + '一次性包装不能回用');
    if (l.source === '新启用') check(String(l.quality || '').trim(), row + '新启用器具须填写包装质量依据');
    return {
      line: l.id,
      name: l.name,
      identity,
      source: l.source,
      sent: quantity(l.sent),
      quality: String(l.quality || '').trim()
    };
  });
  const reuse = {};
  for (const l of lines) if (l.source === '清洗回用') reuse[l.name] = quantity((reuse[l.name] || 0) + l.sent);
  const pools = {};
  for (const [name, need] of Object.entries(reuse)) {
    const pool = packagePool(s, name, d.org);
    pools[name] = pool;
    check(
      pool.available >= need,
      `${name} 已清洗可回用 ${pool.available} 件，不足本单回用 ${need} 件；回收后未确认清洗的 ${pool.pendingCleaning} 件不能再用`
    );
  }
  const returnable = lines.some(l => l.identity === '周转'),
    fundId = String(d.fields['押金到账流水'] || '').trim();
  let deposit = null;
  if (returnable) {
    check(
      !blank(d.fields['押金金额']) &&
        Number.isFinite(Number(d.fields['押金金额'])) &&
        Number(d.fields['押金金额']) >= 0,
      '周转器具须按合同填写押金金额（无押金填 0；金额由合同确认，系统不设默认）'
    );
    check(String(d.fields['计租依据'] || '').trim(), '周转器具须填写合同计租依据');
    check(String(d.fields['退还方式'] || '').trim(), '请填写押金退还方式');
    const amount = cents(d.fields['押金金额']),
      fund = fundId ? depositFund(s, d, fundId, amount) : null;
    check(!fund || amount > 0, '押金金额为 0 时不关联押金到账');
    deposit = {
      amount,
      fund: fund?.id || null,
      source: fund
        ? '押金到账 ' + fund.id
        : amount
          ? '合同约定押金，尚未关联到账（是否须先收押金后发出待企业确认）'
          : '合同约定无押金'
    };
  } else
    check(
      !fundId && (blank(d.fields['押金金额']) || Number(d.fields['押金金额']) === 0),
      '一次性包装不收取押金，请清空押金金额与押金到账流水'
    );
  const outstanding = Object.fromEntries(
    [...new Set(lines.filter(l => l.identity === '周转').map(l => l.name))].map(name => {
      const before = customerOutstanding(s, customer, name, d.org, d.id, d);
      return [
        name,
        {
          before,
          after: quantity(
            before + lines.filter(l => l.name === name && l.identity === '周转').reduce((n, l) => n + l.sent, 0)
          )
        }
      ];
    })
  );
  return {ship: ship.id, customer, lines, pools, deposit, outstanding};
}
// F-PKG-N03 result frozen at submission and shown to the confirming reviewer.
export function packageCheck(s, d) {
  const result = validatePackageIssue(s, d);
  return {...copy(result), asOf: d.date, fingerprint: JSON.stringify(result)};
}
// F-PKG-N04 output: the approved issue is confirmed by the warehouse executor; the deposit receipt is bound.
export function issuePackages(s, d, user) {
  const result = validatePackageIssue(s, d);
  if (result.deposit?.fund) {
    const fund = s.funds.find(f => f.id === result.deposit.fund);
    fund.purpose = '押金';
    fund.depositFor = d.id;
    fund.version = (fund.version || 0) + 1;
  }
  d.packageIssue = copyPartnerReference(d, {
    ship: result.ship,
    customer: result.customer,
    date: d.date,
    executedBy: user.id,
    lines: result.lines,
    deposit: result.deposit
  });
}

export function packageDepositBalance(s, d) {
  const amount = d.packageIssue?.deposit?.amount || 0,
    rows = (s.depositSettlements || []).filter(r => r.source === d.id);
  const instructions = rows
    .filter(r => r.instruction)
    .map(r => (s.paymentInstructions || []).find(i => i.id === r.instruction))
    .filter(Boolean);
  const refunded = instructions.filter(i => i.status === '成功').reduce((n, i) => n + i.amount, 0);
  const inFlight = instructions
    .filter(i => !['成功', '失败', '已取消', '已驳回'].includes(i.status))
    .reduce((n, i) => n + i.amount, 0);
  const released = instructions
    .filter(i => ['失败', '已取消', '已驳回'].includes(i.status))
    .reduce((n, i) => n + i.amount, 0);
  const deducted = rows.reduce((n, r) => n + r.deduction, 0);
  return {
    amount,
    refunded,
    inFlight,
    released,
    deducted,
    balance: amount - refunded - inFlight - deducted,
    fund: d.packageIssue?.deposit?.fund || null,
    unknown: instructions.some(i => ['结果未知', '已发送'].includes(i.status))
  };
}
// Document progress after the issue: containers outstanding, deposit to settle, or complete (refunds handed to F-PAY).
export function packageProgress(s, d) {
  if (!d.packageIssue) return {};
  const lines = d.packageIssue.lines.filter(l => l.identity === '周转');
  if (!lines.length) return {status: '已完成', execution: '一次性包装已发出'};
  const outstanding = quantity(lines.reduce((n, l) => n + packageLineBalance(s, d, l).outstanding, 0)),
    deposit = packageDepositBalance(s, d);
  if (outstanding > 0) return {status: '在外待回收', execution: `周转器具在外 ${outstanding} 件`};
  if (deposit.balance > 0)
    return {status: '押金待核销', execution: `器具已回收，押金余额 ${(deposit.balance / 100).toFixed(2)} 元待核销`};
  return {status: '已完成', execution: deposit.inFlight ? '押金已核销，退款已交付款流程' : '器具已回收，押金已核销'};
}

export function packageAction(state, action, payload, user) {
  const s = copy(state),
    d = s.docs[payload.document];
  check(d?.code === 'PKG', '包装与器具单不存在');
  user = requireAccess(s, user, 'execute', d, 'PKG');
  check(!user.scope || user.scope === d.org, '不在该单据的组织范围');
  check(d.packageIssue, '器具尚未确认发出');
  const requestId = String(payload.requestId || '').trim();
  check(requestId, '缺少本次办理标识');

  if (action === 'return') {
    // F-PKG-N05: partial returns, never above the line's outstanding quantity; damaged pieces are not reusable.
    const line = d.packageIssue.lines.find(l => l.line === payload.line),
      received = quantity(payload.received || 0),
      damaged = quantity(payload.damaged || 0),
      evidence = String(payload.evidence || '').trim(),
      date = validDate(payload.date);
    const fingerprint = JSON.stringify({line: payload.line, received, damaged, date, evidence}),
      prior = s.packageReturns.find(r => r.requestId === requestId);
    if (prior) {
      check(
        prior.fingerprint === fingerprint && prior.source === d.id && prior.executor === user.id,
        '同一回收标识对应不同回收内容'
      );
      return state;
    }
    check(user.role === '执行员', '器具回收验收须由仓储执行岗位办理');
    notApprover(docApprovers(d), user);
    check(line?.identity === '周转', '只有周转器具登记回收；一次性包装不回收');
    check(
      Number.isInteger(received) &&
        Number.isInteger(damaged) &&
        received >= 0 &&
        damaged >= 0 &&
        received + damaged > 0,
      '请填写本次回收的完好数和破损数（整数件，合计大于零）'
    );
    check(date >= d.packageIssue.date, '回收日期不能早于发出日期');
    check(evidence, '请填写回收验收依据');
    const balance = packageLineBalance(s, d, line);
    check(
      received + damaged <= balance.outstanding,
      `本次回收 ${received + damaged} 件超过 ${line.name} 当前在外数量 ${balance.outstanding} 件`
    );
    const row = copyPartnerReference(d.packageIssue, {
      id: nextId(s, 'PKGRET'),
      requestId,
      fingerprint,
      source: d.id,
      ship: d.packageIssue.ship,
      line: line.line,
      package: line.name,
      customer: d.packageIssue.customer,
      org: d.org,
      received,
      damaged,
      date,
      evidence,
      executor: user.id,
      cleaning: null
    });
    s.packageReturns.push(row);
    audit(s, d.id, user, '登记器具回收', `${row.id} · ${line.name} 完好 ${received} 件，破损 ${damaged} 件`);
  } else if (action === 'clean') {
    // F-PKG-N05 「清洗后才可再用」: only a confirmed cleaning puts returned containers back into the reuse pool.
    const row = s.packageReturns.find(r => r.id === payload.return && r.source === d.id),
      evidence = String(payload.evidence || '').trim(),
      date = validDate(payload.date);
    check(row, '回收记录不存在');
    const fingerprint = JSON.stringify({date, evidence});
    if (row.cleaning?.requestId === requestId) {
      check(row.cleaning.fingerprint === fingerprint && row.cleaning.by === user.id, '同一清洗确认标识对应不同内容');
      return state;
    }
    check(user.role === '执行员', '清洗确认须由仓储执行岗位办理');
    notApprover(docApprovers(d), user);
    check(!row.cleaning, '该回收记录已确认清洗');
    check(row.received > 0, '该回收记录没有完好待清洗器具');
    check(date >= row.date, '清洗日期不能早于回收日期');
    check(evidence, '请填写清洗及包装质量验收依据');
    row.cleaning = {requestId, fingerprint, by: user.id, date, evidence, qty: row.received};
    audit(s, d.id, user, '确认器具清洗', `${row.id} · ${row.package} ${row.received} 件可回用`);
  } else if (action === 'settle') {
    // F-PKG-N06: refund plus deduction within the deposit balance; refunds go to the independent payment flow.
    const refund = cents(payload.refund || 0),
      deduction = cents(payload.deduction || 0),
      reason = String(payload.reason || '').trim(),
      date = validDate(payload.date),
      number = String(payload.number || '').trim();
    const fingerprint = JSON.stringify({refund, deduction, reason, date, number, fund: payload.fund || ''}),
      prior = s.depositSettlements.find(r => r.requestId === requestId);
    if (prior) {
      check(
        prior.fingerprint === fingerprint && prior.source === d.id && prior.by === user.id,
        '同一押金核销标识对应不同内容'
      );
      return state;
    }
    check(user.role === '记账员', '押金退款或破损扣款须由往来会计（记账员）确认');
    notApprover(docApprovers(d), user);
    const returns = returnsOf(s, d);
    check(returns.length, '尚无回收记录，不能核销押金');
    check(!returns.some(r => r.executor === user.id), '押金核销人不能是器具回收验收人');
    check(
      Number.isSafeInteger(refund) &&
        Number.isSafeInteger(deduction) &&
        refund >= 0 &&
        deduction >= 0 &&
        refund + deduction > 0,
      '请填写退款金额或破损扣款金额（金额由业务按合同确认录入）'
    );
    check(reason, '请填写核销依据');
    check(date >= returns.map(r => r.date).sort()[0], '核销日期不能早于回收日期');
    const balance = packageDepositBalance(s, d);
    check(
      refund + deduction <= balance.balance,
      `退款与扣款合计 ${((refund + deduction) / 100).toFixed(2)} 元超过押金余额 ${(balance.balance / 100).toFixed(2)} 元（在途退款已占用余额）`
    );
    if (deduction) check(sum(returns, 'damaged') > 0, '没有破损回收记录，不能扣款');
    let fund = balance.fund ? s.funds.find(f => f.id === balance.fund) : null,
      instruction = null;
    if (refund) {
      check(!balance.unknown, '本单有退款结果未知或已发送待回执的指令，请先在收付款管理查询原指令，不能另发退款');
      if (!fund) {
        check(payload.fund, '押金尚未关联到账流水，请选择本客户的押金到账流水');
        fund = depositFund(s, d, payload.fund, refund);
        fund.purpose = '押金';
        fund.depositFor = d.id;
        fund.version = (fund.version || 0) + 1;
        d.packageIssue.deposit.fund = fund.id;
      }
      check(number, '请填写唯一退款指令号');
      instruction = createPayment(
        s,
        {
          kind: '退款',
          number,
          fund: fund.id,
          party: d.packageIssue.customer,
          amount: refund,
          date,
          org: d.org,
          source: d.id,
          reason: '器具押金退款：' + reason,
          evidence: '包装与器具 ' + d.id + ' 回收记录 ' + returns.map(r => r.id).join('、')
        },
        user
      );
    }
    if (deduction && fund) {
      fund.retained = (fund.retained || 0) + deduction;
      fund.version = (fund.version || 0) + 1;
    }
    const row = {
      id: nextId(s, 'DEPSET'),
      requestId,
      fingerprint,
      source: d.id,
      customer: d.packageIssue.customer,
      org: d.org,
      refund,
      deduction,
      reason,
      date,
      number,
      fund: fund?.id || null,
      instruction: instruction?.id || null,
      returns: returns.map(r => r.id),
      by: user.id,
      deductionAccounting: deduction ? '扣款科目待企业确认，未生成凭证' : ''
    };
    s.depositSettlements.push(row);
    audit(
      s,
      d.id,
      user,
      '确认押金退款或破损扣款',
      `${row.id} · 退款 ${(refund / 100).toFixed(2)} 元${instruction ? '（指令 ' + instruction.number + ' 待资金审核）' : ''}，扣款 ${(deduction / 100).toFixed(2)} 元`
    );
  } else throw Error('不支持的器具操作');
  Object.assign(d, packageProgress(s, d));
  d.version++;
  s.revision++;
  return s;
}

// Who may record returns and cleanings from the workbench: a warehouse executor who did not approve the issue.
function warehouseActor(d, user) {
  try {
    check(user.role === '执行员', '');
    notApprover(docApprovers(d), user);
    return true;
  } catch {
    return false;
  }
}
// Workbench rows: containers outstanding or awaiting cleaning (warehouse) and deposits to settle (finance).
export function packageQueueRows(s, user, stage) {
  return Object.values(s.docs)
    .filter(d => d.code === 'PKG' && d.packageIssue)
    .flatMap(d => {
      const lines = d.packageIssue.lines.filter(l => l.identity === '周转'),
        balances = lines.map(l => packageLineBalance(s, d, l));
      const outstanding = quantity(balances.reduce((n, b) => n + b.outstanding, 0)),
        cleaning = quantity(balances.reduce((n, b) => n + b.pendingCleaning, 0)),
        deposit = packageDepositBalance(s, d);
      if (stage === 'warehouse' && (outstanding > 0 || cleaning > 0))
        return [
          {
            id: d.id,
            name: d.id,
            status: d.status,
            detail: `${d.packageIssue.customer} · 在外 ${outstanding} 件 · 待清洗 ${cleaning} 件`,
            code: 'PKG',
            view: 'D',
            source: d.id,
            action: warehouseActor(d, user) ? '登记回收或清洗' : '查看器具在外'
          }
        ];
      if (stage === 'finance' && returnsOf(s, d).length && deposit.balance > 0)
        return [
          {
            id: d.id,
            name: d.id,
            status: d.status,
            detail: `${d.packageIssue.customer} · 押金余额 ${(deposit.balance / 100).toFixed(2)} 元`,
            code: 'PKG',
            view: 'D',
            source: d.id,
            action: user.role === '记账员' ? '核销押金' : '查看押金'
          }
        ];
      return [];
    });
}
