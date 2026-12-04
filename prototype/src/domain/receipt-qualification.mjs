import {copy, requireThat as check} from './core.mjs';
import {ruleAt} from './configuration-rules.mjs';
import {validateSupplierQualification} from './purchasing.mjs';
import {hasComplianceContract, requireComplianceEvidence} from './compliance-configuration.mjs';
import {validatePurchaseCompliance} from './purchase-compliance.mjs';
import {holdStock} from './inventory.mjs';
import {qualificationKinds, qualificationPending, matrixKey, text} from './qualification-matrix.mjs';
export {
  qualificationKinds,
  qualificationActions,
  qualificationPending,
  qualificationMatrixEvents,
  validateQualificationMatrix
} from './qualification-matrix.mjs';

// WP-FIX PUR-10 / PUR-10b (§14.4 U04, §6.2 PU03): a receipt re-checks, on its own business date, the supplier
// qualification and the material compliance licences of the order lines it receives. A hard condition that failed
// while the goods were in transit is never waived because the goods have already left the supplier.
// The certificate–event matrix (§14.3 Q09) is an enterprise parameter: a published `qualificationEventMatrix` record
// for the event 收货 says, per qualification kind, whether the receipt is blocked or may be received into isolation.
// Without a published, confirmed matrix the receipt is blocked; isolation also needs an explicit basis and a named
// exception owner, puts every received batch on hold and leaves an open business exception.
// WP-04 R0-pre: the matrix values and validateQualificationMatrix live in qualification-matrix.mjs (below configuration).

export function receiptQualificationDate(s, d) {
  return [s.accessDate, d.date].filter(Boolean).sort().at(-1);
}

// The order lines this receipt carries, with every failed hard condition on the given date.
export function receiptQualificationFailures(s, d, on = receiptQualificationDate(s, d)) {
  const po = s.docs[d.fields?.['采购订单'] || d.source];
  if (d.code !== 'RCV' || po?.code !== 'PO') return [];
  const failures = [];
  try {
    validateSupplierQualification(s, {...po, date: on});
  } catch (error) {
    failures.push({kind: qualificationKinds.supplier, message: error.message});
  }
  const orderLines = (d.lines || [])
    .map(line => po.lines.find(row => row.id === (line.sourceLine || line.id)))
    .filter(Boolean);
  if (hasComplianceContract(s, po)) {
    for (const line of orderLines) {
      const row = po.complianceReferences?.rows?.find(entry => entry.line === line.id);
      try {
        check(row, `订单行 ${line.id} 缺少批准的合规来源`);
        requireComplianceEvidence(s, row.evidence, {...row.context, executionDate: on});
      } catch (error) {
        failures.push({kind: qualificationKinds.license, line: line.id, item: line.item, message: error.message});
      }
    }
  } else if (orderLines.length) {
    try {
      validatePurchaseCompliance(s, {...po, lines: orderLines}, on);
    } catch (error) {
      failures.push({kind: qualificationKinds.license, message: error.message});
    }
  }
  return failures;
}

function matrixAction(s, d, kind, on) {
  const rule = ruleAt(s, 'qualificationEventMatrix', '收货', on, d.org);
  if (!rule) return {action: '拦截', reason: `证照—事件矩阵未发布（${qualificationPending}，Q09），只能拦截`};
  const action = rule.content?.[matrixKey[kind]];
  if (action === qualificationPending)
    return {
      action: '拦截',
      reason: `证照—事件矩阵 ${rule.id} 对「${kind}」失效的处理${qualificationPending}（Q09），只能拦截`,
      rule
    };
  return {action, reason: `按证照—事件矩阵 ${rule.id} V${rule.version}：${kind}失效${action}`, rule};
}

// Submission records the isolation request; approval and execution re-check on their own date and require the same
// request. The returned plan is applied after the receipt has created its batches (applyReceiptIsolation).
export function requireReceiptQualification(s, d, {type, values = {}} = {}) {
  if (d.code !== 'RCV' || !['submit', 'approve', 'execute'].includes(type)) return null;
  const on = receiptQualificationDate(s, d),
    failures = receiptQualificationFailures(s, d, on);
  if (!failures.length) {
    if (type === 'submit') delete d.qualificationIsolation;
    return null;
  }
  const decisions = failures.map(failure => ({...failure, ...matrixAction(s, d, failure.kind, on)}));
  const summary = decisions.map(row => `${row.kind}：${row.message}`).join('；');
  const blocked = decisions.find(row => row.action !== '隔离接收');
  check(!blocked, `收货日 ${on} 资格复核未通过（${summary}）。已在途的货不能因此放行；${blocked?.reason}`);
  let request = d.qualificationIsolation;
  if (type === 'submit' && values.qualificationIsolation) {
    const basis = text(values.qualificationIsolation.basis),
      owner = text(values.qualificationIsolation.owner);
    check(basis && owner, '资格失效隔离接收须填写明确依据并指定异常责任人');
    request = {basis, owner, requestedOn: on, kinds: [...new Set(decisions.map(row => row.kind))]};
    d.qualificationIsolation = request;
  }
  check(
    request?.basis && request?.owner,
    `收货日 ${on} 资格复核未通过（${summary}）。按证照—事件矩阵可隔离接收，须提交明确依据并指定异常责任人`
  );
  check(
    decisions.every(row => request.kinds.includes(row.kind)),
    '资格失效项已变化，须退回重新提交隔离接收依据'
  );
  return {on, failures: decisions, request};
}

export function applyReceiptIsolation(s, d, plan, user) {
  if (!plan) return;
  const reason = '资格失效隔离接收：' + plan.failures.map(row => row.kind).join('、');
  const holds = [];
  for (const line of d.lines) {
    const b = s.batches.find(row => row.id === line.batch && row.originReceipt === d.id);
    if (b && Number(b.qty) > 0) holds.push(holdStock(s, b, d.id, {qty: b.qty, reason, kind: '资格失效隔离'}).id);
  }
  d.qualificationIsolation = {
    ...plan.request,
    failures: copy(
      plan.failures.map(({rule, ...row}) => ({...row, rule: rule ? {id: rule.id, version: rule.version} : null}))
    ),
    holds,
    executedOn: plan.on,
    executedBy: user.id
  };
  d.exception = {
    reason: reason + '；依据：' + plan.request.basis,
    owner: plan.request.owner,
    status: '待处理',
    origin: '资格失效隔离'
  };
}
