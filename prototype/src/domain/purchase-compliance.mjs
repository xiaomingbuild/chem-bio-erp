import {hasComplianceContract, requireDocumentCompliance} from './compliance-configuration.mjs';
import {validDate, requireThat as check, nextId, audit} from './core.mjs';
import {requireAccess} from './authorization.mjs';

const requireFact = (ok, message) => {
  if (!ok) throw Error(message);
};

export function requireComplianceSnapshot(document) {
  const snapshot = document.snapshot;
  if (document.complianceContractVersion === 1)
    requireFact(
      snapshot &&
        JSON.stringify(document.licenseContentSnapshot) === JSON.stringify(snapshot.licenseContentSnapshot) &&
        JSON.stringify(document.licenseEvidence) ===
          JSON.stringify(snapshot.licenseContentSnapshot?.evidence.map(({identity, attachmentSources, ...row}) => row)),
      '实际证照正文已偏离送审版本'
    );
  const approvedFields = Object.fromEntries(Object.entries(document.fields).filter(([key]) => key !== '审核结论'));
  const sourceFields =
    snapshot && Object.fromEntries(Object.entries(snapshot.fields).filter(([key]) => key !== '审核结论'));
  requireFact(
    snapshot &&
      snapshot.date === document.date &&
      JSON.stringify(sourceFields) === JSON.stringify(approvedFields) &&
      JSON.stringify(snapshot.lines) === JSON.stringify(document.lines),
    '采购合规的物料、类别、凭证或检查明细已偏离送审版本，须退回重审'
  );
}

export function materialRegulatoryClassification(state, item, org, on) {
  const effectiveDate = value => {
    try {
      return validDate(value);
    } catch {
      return '';
    }
  };
  const effective = (state.published || [])
    .filter(row => row.code === 'MD' && row.status === '有效' && row.org === org && row.fields?.['产品'] === item)
    .map(row => ({row, document: state.docs[row.source]}))
    .filter(
      ({row, document}) =>
        document?.code === 'MD' &&
        document.status === '已完成' &&
        document.execution === '已执行' &&
        String(row.fields['监管类别'] || '').trim() &&
        String(row.fields['监管分类依据'] || '').trim() &&
        effectiveDate(row.fields['监管生效日期']) &&
        effectiveDate(row.fields['监管生效日期']) <= on
    )
    .sort(
      (a, b) =>
        String(b.row.fields['监管生效日期']).localeCompare(String(a.row.fields['监管生效日期'])) ||
        b.document.date.localeCompare(a.document.date) ||
        b.document.version - a.document.version ||
        b.document.id.localeCompare(a.document.id)
    );
  requireFact(effective.length, `物料 ${item} 缺少当前有效的监管分类发布版本`);
  return {
    source: effective[0].document.id,
    category: String(effective[0].row.fields['监管类别']).trim(),
    basis: String(effective[0].row.fields['监管分类依据']).trim(),
    effectiveDate: effective[0].row.fields['监管生效日期']
  };
}

// The effective published material version decides whether each purchase line
// is controlled. Header declarations are explanatory and cannot bypass MD.
export function validatePurchaseCompliance(
  state,
  document,
  on = [state.accessDate, document.date].filter(Boolean).sort().at(-1)
) {
  if (hasComplianceContract(state, document)) {
    requireDocumentCompliance(state, document);
    return;
  }
  const request = document.code === 'PR' ? document : state.docs[document.source];
  for (const [index, line] of document.lines.entries()) {
    const classification = materialRegulatoryClassification(state, line.item, document.org, on),
      category = classification.category;
    const source =
      document.code === 'PR'
        ? line
        : request?.code === 'PR'
          ? request.lines.find(row => row.id === line.sourceLine)
          : line;
    requireFact(source && source.item === line.item, `第${index + 1}行：采购物料须保留可核对的来源行`);
    if (category === '非管制') continue;
    const market = String((request?.code === 'PR' ? request : document).fields['适用市场'] || '').trim();
    requireFact(market, `第${index + 1}行：受控物料须填写适用市场`);
    const id = String(source.complianceSource || '').trim();
    requireFact(id, `第${index + 1}行：请选择已批准的购前合规记录`);
    const record = state.docs[id];
    const published = state.published.some(
      row => row.code === 'CMP' && row.source === id && row.status === '有效' && row.version + 1 === record?.version
    );
    requireFact(
      record?.code === 'CMP' &&
        record.status === '已完成' &&
        record.approval === '已批准' &&
        record.execution === '已执行' &&
        published,
      `第${index + 1}行：购前合规记录尚未批准生效`
    );
    requireFact(
      record.org === document.org &&
        record.fields['物料'] === line.item &&
        record.fields['监管类别'] === category &&
        record.fields['业务方向'] === '采购' &&
        record.fields['适用市场'] === market,
      `第${index + 1}行：购前合规记录与物料、类别、方向、组织或市场不符`
    );
    // F-CMP-N03/N05: only pre-purchase checks gate the order; post-purchase filings are tracked as tasks (F-CMP-N06).
    const preChecks = (record.lines || []).filter(row => row.stage !== '购后');
    requireFact(
      String(record.fields['许可编号'] || '').trim() &&
        validDate(record.fields['截止日期']) >= on &&
        validDate(record.date) <= on &&
        preChecks.length > 0 &&
        preChecks.every(row => row.pass === true),
      `第${index + 1}行：购前合规凭证缺失、已过期或检查未通过`
    );
  }
}

export const complianceStages = ['购前', '购后'];
// F-CMP-N03: the rule set of a compliance record is complete before review: its category is the material's effective
// published classification, the market and deadline are stated, every check names its stage and basis, a controlled
// category has at least one pre-purchase check, and a post-purchase filing is never pre-marked as done (its time limit
// is entered by the user; the enterprise's mandatory checklist per category stays pending and is not preset).
export function validateComplianceRuleSet(state, d, on) {
  if (hasComplianceContract(state, d)) {
    const refs = requireDocumentCompliance(state, d),
      pre = [],
      post = [];
    for (const [index, line] of d.lines.entries()) {
      requireFact(
        complianceStages.includes(line.stage) && String(line.name || '').trim() && String(line.evidence || '').trim(),
        `第${index + 1}行：请明确检查阶段、检查项及依据`
      );
      // WP-FIX PUR-15: the filing deadline is the published policy's (per classification and direction), not this line's.
      if (line.stage === '购后') {
        requireFact(line.pass !== true, `第${index + 1}行：购后备案不能预填完成，完成情况由备案任务登记回执`);
        post.push({line: line.id, name: line.name, evidence: line.evidence, deadline: '按已发布合规政策'});
      } else pre.push({line: line.id, name: line.name, evidence: line.evidence, pass: line.pass === true});
    }
    if (refs.rows.some(row => row.policy.content.requiredTypes.length))
      requireFact(pre.length > 0, '受控类别须至少有一项购前许可或备案检查');
    return {asOf: on, category: d.fields['监管类别'], classification: refs.rows[0].material, pre, post};
  }
  const category = String(d.fields['监管类别'] || '').trim(),
    item = d.fields['物料'];
  const classification = materialRegulatoryClassification(state, item, d.org, on);
  requireFact(
    classification.category === category,
    `监管类别「${category}」与物料 ${item} 当前有效的监管分类「${classification.category}」（${classification.source}）不一致；分类以已发布物料版本为准`
  );
  requireFact(String(d.fields['适用市场'] || '').trim(), '请填写适用市场；合规规则须明确适用地域');
  requireFact(validDate(d.fields['截止日期']) >= on, `合规截止日期 ${d.fields['截止日期']} 已早于业务日期 ${on}`);
  const pre = [],
    post = [];
  for (const [index, line] of d.lines.entries()) {
    const row = `第${index + 1}行`;
    requireFact(complianceStages.includes(line.stage), `${row}：请选择检查阶段（购前或购后）`);
    requireFact(String(line.name || '').trim() && String(line.evidence || '').trim(), `${row}：请填写检查项及依据`);
    if (line.stage === '购后') {
      requireFact(line.pass !== true, `${row}：购后备案项在提交时不能标为已通过，完成情况由购后备案任务登记回执`);
      const days = Number(line.days);
      requireFact(
        String(line.days ?? '').trim() !== '' && Number.isInteger(days) && days > 0,
        `${row}：请填写购后备案时限（天，正整数）`
      );
      post.push({line: line.id, name: line.name, evidence: line.evidence, days});
    } else pre.push({line: line.id, name: line.name, evidence: line.evidence, pass: line.pass === true});
  }
  if (category !== '非管制') requireFact(pre.length > 0, '受控类别须至少有一项购前许可或备案检查');
  return {asOf: on, category, classification, pre, post};
}

const addDays = (value, days) =>
  new Date(Date.parse(validDate(value) + 'T00:00:00Z') + days * 86400000).toISOString().slice(0, 10);
// F-CMP-N06: a completed receipt of a line bought under a compliance record owes one filing per post-purchase check of
// that record. Tasks are derived from the receipt and the published record, so a repeated receipt execution or a
// partial receipt never duplicates or invents obligations; a cancelled source keeps its recorded filing history.
export function complianceFilingTasks(state, {compliance, org} = {}) {
  const tasks = [];
  // WP-FIX PUR-15: under the strict compliance contract the deadline of every post-event filing comes from the published
  // policy of the line's classification and direction, frozen with the order evidence; a receipt owes the 采购 filings and a
  // completed shipment the 销售 filings, each timed from its own event. A policy that does not declare its filings leaves the
  // record's post-event checks as tasks without a deadline (待企业确认), in either direction; a controlled classification
  // (licence types required) whose record has no such check still leaves one undeclared task, never silently none. No
  // user-entered day count is used. Undeclared tasks keep the pre-F2 id (event|line|record|check) of saved filings.
  const undeclared = '合规政策未定义备案时限（待企业确认）';
  const policyTasks = (event, line, order, row, direction, dateKey) => {
    const sources = [...new Set((row.evidence?.licenses || []).map(x => x.document))],
      policy = row.evidence?.policy,
      filings = policy?.content?.filings;
    if (compliance && !sources.includes(compliance)) return;
    const base = {
      org: event.org,
      order: order?.id || null,
      compliance: sources[0] || null,
      direction,
      policy: policy?.id || null,
      policyVersion: policy?.version ?? null,
      classification: policy?.content?.classificationCode || null,
      item: line.item,
      qty: line.qty,
      unit: line.unit,
      [dateKey]: event.date,
      ...(direction === '采购'
        ? {receipt: event.id, receiptLine: line.id}
        : {shipment: event.id, shipmentLine: line.id})
    };
    if (Array.isArray(filings)) {
      for (const filing of filings) {
        const days = Number(filing.days);
        tasks.push({
          ...base,
          id: [event.id, line.id, policy.id, filing.id].join('|'),
          obligation: filing.id,
          name: filing.name,
          basis: filing.basis,
          days,
          due: addDays(event.date, days),
          deadlineSource: '已发布合规政策 ' + policy.id + ' V' + policy.version
        });
      }
      return;
    }
    const before = tasks.length;
    for (const source of sources) {
      const frozen = row.evidence.licenses.find(x => x.document === source);
      const content = JSON.parse(frozen.snapshotFingerprint);
      for (const obligation of (content.checkLines || []).filter(check => check.stage === '购后'))
        tasks.push({
          ...base,
          compliance: source,
          id: [event.id, line.id, source, obligation.id].join('|'),
          obligation: obligation.id,
          name: obligation.name,
          basis: obligation.evidence,
          days: null,
          due: null,
          deadlineSource: undeclared
        });
    }
    if (tasks.length === before && policy?.content?.requiredTypes?.length)
      tasks.push({
        ...base,
        id: [event.id, line.id, policy.id, 'UNDECLARED'].join('|'),
        obligation: 'UNDECLARED',
        name:
          direction +
          '后备案要求未声明（' +
          (policy.content.classificationName || policy.content.classificationCode || policy.id) +
          '）',
        basis: policy.content.basis || '',
        days: null,
        due: null,
        deadlineSource: undeclared
      });
  };
  for (const shipment of Object.values(state.docs).filter(
    row => row.code === 'SHIP' && row.status === '已完成' && (!org || row.org === org)
  )) {
    const order = state.docs[shipment.fields?.['销售订单'] || shipment.source];
    for (const line of shipment.lines || []) {
      const row = shipment.complianceReferences?.rows?.find(entry => entry.line === line.id);
      if (row) policyTasks(shipment, line, order, row, '销售', 'shippedOn');
    }
  }
  for (const receipt of Object.values(state.docs).filter(
    row => row.code === 'RCV' && row.status === '已完成' && (!org || row.org === org)
  )) {
    const order = state.docs[receipt.source];
    for (const line of receipt.lines || []) {
      const orderLine = order?.lines?.find(row => row.id === (line.sourceLine || line.id));
      const strictRow = order?.complianceReferences?.rows?.find(row => row.line === orderLine?.id);
      if (strictRow) {
        policyTasks(receipt, line, order, strictRow, '采购', 'receivedOn');
        continue;
      }
      const source = String(line.complianceSource || orderLine?.complianceSource || '').trim();
      if (!source || (compliance && source !== compliance)) continue;
      const record = (state.published || []).filter(row => row.code === 'CMP' && row.source === source).at(-1);
      for (const obligation of (record?.lines || []).filter(row => row.stage === '购后')) {
        const days = Number(obligation.days);
        tasks.push({
          id: [receipt.id, line.id, source, obligation.id].join('|'),
          org: receipt.org,
          direction: '采购',
          receipt: receipt.id,
          receiptLine: line.id,
          order: order?.id || null,
          compliance: source,
          obligation: obligation.id,
          name: obligation.name,
          basis: obligation.evidence,
          item: line.item,
          qty: line.qty,
          unit: line.unit,
          receivedOn: receipt.date,
          days,
          due: addDays(receipt.date, days)
        });
      }
    }
  }
  return tasks;
}
const filingChannel = '原型模拟（未连接监管平台）';
// Filing states reuse the shared status tokens: 未提交 → 已发送 (accepted, waiting for the external receipt) or 发送失败 /
// 结果未知 → 回执待核对 (receipt registered, waiting for the deadline review) or 已驳回 (filing rejected) → 已关闭.
export const filingStates = {
  pending: '未提交',
  sent: '已发送',
  failed: '发送失败',
  unknown: '结果未知',
  receipt: '回执待核对',
  rejected: '已驳回',
  closed: '已关闭'
};
const submitOutcomes = {
  已受理: filingStates.sent,
  失败: filingStates.failed,
  未知已接收: filingStates.unknown,
  未知未接收: filingStates.unknown
};
export function complianceFilingView(state, task, on = state.accessDate || '2026-09-30') {
  const record = (state.complianceFilings || []).find(row => row.task === task.id);
  const current = record?.status || filingStates.pending;
  return {
    ...task,
    record,
    status: current,
    overdue: current !== filingStates.closed && on > task.due,
    lateReceipt: !!record?.receipt?.date && !record.receipt.failed && record.receipt.date > task.due
  };
}
// F-CMP-N06: the compliance specialist registers a simulated filing (one event per task, retried under the same event
// id after a transport failure), queries an event whose result is unknown instead of filing again, registers the
// platform's receipt, and closes the task after reviewing receipt and deadline. A rejected filing is refiled under a
// new event. Nothing here claims a connection to a regulatory platform.
export function complianceFilingAction(state, action, payload, user) {
  const s = structuredClone(state);
  const task = complianceFilingTasks(s).find(row => row.id === payload.task);
  check(task, '备案任务不存在或来源实收、发货未完成');
  check(task.due, '该备案项的时限未在已发布合规政策中定义（待企业确认），请先发布合规政策的事后备案时限');
  const source = s.docs[task.compliance] || s.docs[task.receipt || task.shipment];
  user = requireAccess(s, user, action === 'close' ? 'approve' : 'save', source, 'CMP');
  check(
    action === 'close' ? user.role === '审核员' : user.role === '经办员',
    action === 'close' ? '购后备案闭环须由独立合规审核人办理' : '购后备案登记与回执由合规专员（经办岗位）办理'
  );
  let record = s.complianceFilings.find(row => row.task === task.id);
  const on = validDate(payload.date || s.accessDate || '2026-09-30');
  const requestId = String(payload.requestId || '').trim();
  const fingerprint = value => JSON.stringify(value);
  if (action === 'submit') {
    const eventId = String(payload.eventId || '').trim();
    check(eventId, '模拟提交缺少事件标识');
    const outcome = payload.outcome;
    check(['已受理', '失败', '未知已接收', '未知未接收'].includes(outcome), '请选择模拟提交结果');
    const other = s.complianceFilings.find(
      row =>
        row.task !== task.id &&
        (row.event?.id === eventId || (row.previousEvents || []).some(event => event.id === eventId))
    );
    check(!other, '该事件标识已用于其他备案任务');
    if (record?.event?.id === eventId) {
      check(
        record.event.content === fingerprint({task: task.id, compliance: task.compliance, receipt: task.receipt}),
        '同一备案事件对应不同任务内容'
      );
      if ([filingStates.sent, filingStates.receipt, filingStates.closed].includes(record.status)) return state;
      check(record.status !== filingStates.unknown, '原提交结果未知，请先查询原提交，不能重复提交');
      check(record.status === filingStates.failed, '当前状态不能重试提交');
    } else {
      check(
        !record || record.status === filingStates.rejected,
        record?.status === filingStates.failed
          ? '原提交失败，请按原事件标识重试'
          : record?.status === filingStates.unknown
            ? '原提交结果未知，请先查询原提交，不能另建提交'
            : '该任务已有有效提交，不能重复提交'
      );
      if (!record) {
        record = {
          id: nextId(s, 'CMPF'),
          task: task.id,
          org: task.org,
          compliance: task.compliance,
          receipt: task.receipt,
          receiptLine: task.receiptLine,
          ...(task.shipment ? {shipment: task.shipment, shipmentLine: task.shipmentLine} : {}),
          due: task.due,
          channel: filingChannel,
          previousEvents: [],
          history: []
        };
        s.complianceFilings.push(record);
      } else {
        record.previousEvents.push(structuredClone(record.event));
        delete record.receipt;
      }
      record.event = {
        id: eventId,
        content: fingerprint({task: task.id, compliance: task.compliance, receipt: task.receipt}),
        attempts: 0,
        submittedBy: user.id,
        submittedOn: on
      };
    }
    record.event.attempts++;
    record.event.received = ['已受理', '未知已接收'].includes(outcome);
    record.status = submitOutcomes[outcome];
    record.error =
      outcome === '失败'
        ? '模拟平台未接收，可按原事件标识重试'
        : outcome.startsWith('未知')
          ? '模拟响应超时，须查询原提交'
          : '';
  } else if (action === 'query') {
    // A repeated query under the same request id replays the recorded result; the id cannot be reused for other content.
    const content = fingerprint({task: task.id, event: record?.event?.id || ''});
    if (requestId) {
      const prior = s.complianceFilings.flatMap(row => row.queries || []).find(row => row.requestId === requestId);
      if (prior) {
        check(prior.content === content, '同一查询标识对应不同备案任务或提交事件');
        return state;
      }
    }
    check(record?.status === filingStates.unknown, '只查询结果未知的原提交');
    record.status = record.event.received ? filingStates.sent : filingStates.failed;
    record.error = record.event.received ? '' : '原提交未被接收，可按原事件标识重试';
    if (requestId) (record.queries ||= []).push({requestId, content, status: record.status});
  } else if (action === 'receipt') {
    check(requestId, '回执登记缺少本次操作标识');
    const content = fingerprint({
      result: payload.result,
      number: String(payload.number || '').trim(),
      date: payload.receiptDate || '',
      reason: String(payload.reason || '').trim()
    });
    if (record?.receiptRequest?.requestId === requestId) {
      check(record.receiptRequest.content === content, '同一回执登记标识对应不同内容');
      return state;
    }
    check(record?.status === filingStates.sent, '只有已受理待回执的提交可以登记回执；无回执时保持待外部');
    check(['成功', '失败'].includes(payload.result), '请选择回执结果');
    if (payload.result === '成功') {
      const number = String(payload.number || '').trim();
      check(number, '请填写回执编号');
      const date = validDate(payload.receiptDate);
      check(date >= record.event.submittedOn, '回执日期不能早于提交日期');
      record.receipt = {number, date, late: date > task.due, registeredBy: user.id};
      record.status = filingStates.receipt;
      record.error = '';
    } else {
      const reason = String(payload.reason || '').trim();
      check(reason, '请填写回执失败原因');
      record.receipt = {failed: true, reason, registeredBy: user.id, date: on};
      record.status = filingStates.rejected;
      record.error = reason + '；补正后以新的提交事件重新备案';
    }
    record.receiptRequest = {requestId, content};
  } else if (action === 'close') {
    check(requestId, '闭环复核缺少本次操作标识');
    const reason = String(payload.reason || '').trim(),
      content = fingerprint({reason});
    if (record?.closure?.requestId === requestId) {
      check(record.closure.content === content, '同一闭环复核标识对应不同内容');
      return state;
    }
    check(record?.status === filingStates.receipt, '只有已登记成功回执的备案任务可以复核闭环');
    check(
      user.id !== record.event?.submittedBy && user.id !== record.receipt?.registeredBy,
      '备案提交或回执登记人不能复核闭环'
    );
    check(!record.receipt.late || reason, '回执晚于备案期限，请填写逾期说明后闭环');
    record.closure = {requestId, content, reason, closedBy: user.id, closedOn: on, late: record.receipt.late};
    record.status = filingStates.closed;
  } else throw Error('不支持的购后备案操作');
  record.history.push({action, status: record.status, event: record.event?.id, user: user.id, on});
  audit(
    s,
    task.compliance || task.receipt || task.shipment,
    user,
    {submit: '登记模拟备案提交', query: '查询原备案提交', receipt: '登记备案回执', close: '复核备案回执并闭环'}[action],
    (task.receipt || task.shipment) + ' · ' + task.name + ' · ' + record.status
  );
  s.revision = (s.revision || 0) + 1;
  return s;
}
