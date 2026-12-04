import {hasComplianceContract, requireDocumentCompliance} from './compliance-configuration.mjs';
import {configurationFingerprint, configurationSnapshot, stableConfigurationValue} from './configuration-rules.mjs';
// F-EXPORT-N05 customs and logistics receipts and F-EXPORT-N06 control-transfer assessment and foreign-currency
// collection. Customs, carriers and banks are external parties: every event is recorded as a prototype simulation,
// never as a real declaration or bank fact; an unknown result is queried on its original event, and a failed
// transmission is retried on that same event. The export revenue rule (which delivery evidence transfers control for
// which trade term) and FX accounting are enterprise policy not yet confirmed: finance records its own judgement per
// export, revenue for an export order is blocked until that judgement says 确认, and no FX voucher is generated.
import {
  copy,
  requireThat as check,
  notApprover,
  docApprovers,
  audit,
  validDate,
  quantity,
  lineAmount
} from './core.mjs';
import {requireAccess} from './authorization.mjs';
import {physicalQuantity, ruleAt} from './configuration.mjs';
import {foreignCurrencyBasis} from './finance-policy.mjs'; // WP-FIX SAL-17 (Q10/Q11)

export const exportChannel = '原型模拟：未连接海关单一窗口、承运人或银行系统，不代表已实际申报、签发或到账';
export const declarationOutcomes = ['已受理', '发送失败', '未知已受理', '未知未接收'];
export const customsResults = ['放行', '退单'];
export const evidenceTypes = ['交付签收', '提单'];
export const controlDecisions = ['确认', '暂不确认'];
export const collectionOutcomes = ['成功', '失败', '结果未知（银行已入账）', '结果未知（银行未入账）'];
export const controlPolicyNote =
  '出口收入控制权转移口径（贸易术语与交付证据的对应）待企业确认；贸易术语不是唯一收入依据，由财务复核人逐单选择证据并判断。';
export const fxPolicyNote =
  '入账汇率来源、汇差会计处理及资金账户与币种（P-FIN-02）待企业确认；原型只登记模拟到账事实，不计算汇差、不生成汇差凭证。';
const live = d => d && !['已取消', '已作废'].includes(d.status);
const today = (s, d, value) => validDate(value || s.accessDate || d.date);
const exportsOf = s => Object.values(s.docs).filter(x => x.code === 'EXPORT' && live(x));
const logistics = d => (d.exportLogistics ||= {declarations: [], bills: [], channel: exportChannel});
const text = value => String(value ?? '').trim();

export function exportOrder(s, d) {
  const order = s.docs[d.fields?.['订单']];
  check(
    order?.code === 'SO' && ['已批准', '已完成'].includes(order.status) && order.org === d.org,
    '出口业务须关联本组织已批准的销售订单，供报关、提单与收入确认承接'
  );
  return order;
}
export function exportAdmission(s, d, {capture = false} = {}) {
  const order = exportOrder(s, d),
    market = text(d.fields?.['目的市场']),
    use = text(order.fields?.['用途']);
  check(market && market !== '国内', '出口业务须填写非国内目的市场');
  check(use, '销售订单须填写产品用途');
  const strict = hasComplianceContract(s, d),
    frozen = strict && !capture && d.exportAdmission?.ruleSources;
  if (strict) requireDocumentCompliance(s, d);
  check(!strict || market === order.fields['目标市场'], '出口目的市场须与原批准销售订单目标市场一致');
  const ruleSources = [];
  const rules = (order.lines || []).map((line, index) => {
    const key = `${market}:${line.item}:${use}`;
    if (frozen) {
      const source = frozen[index],
        rule = s.configuration.find(
          r => r.id === source?.id && r.org === d.org && r.type === 'exportMarket' && r.key === key
        );
      check(
        rule &&
          rule.status === '有效' &&
          source.version === rule.version &&
          source.fingerprint === configurationFingerprint(rule) &&
          stableConfigurationValue(source.content) === stableConfigurationValue(rule.content),
        '原出口准入版本已停用或内容被改写'
      );
      if (rule.contractVersion === 1)
        check(
          rule.publishedFingerprint === source.fingerprint && rule.approvedFingerprint === source.fingerprint,
          '出口准入原批准发布指纹失效'
        );
      const now = [s.accessDate, d.date].filter(Boolean).sort().at(-1);
      check(
        !s.configuration.some(
          r => r.org === d.org && r.type === 'exportMarket' && r.key === key && r.retiredAt && r.retiredAt <= now
        ),
        '出口准入已强制停用'
      );
      check(
        source.context.date === d.date && source.context.org === d.org && source.context.key === key,
        '出口准入上下文已变化'
      );
      ruleSources.push(copy(source));
      return rule;
    }
    const rule = ruleAt(s, 'exportMarket', key, d.date, d.org);
    check(rule, '目的市场、产品和用途没有已生效的出口准入及单证清单：' + key);
    if (strict) ruleSources.push(configurationSnapshot(s, {type: 'exportMarket', key, org: d.org, date: d.date}));
    return rule;
  });
  const required = [...new Set(rules.flatMap(rule => rule.content.documents.map(name => String(name).trim())))];
  const supplied = new Map((d.lines || []).map(line => [String(line.name || '').trim(), line]));
  check(
    required.every(name => supplied.get(name)?.received === true),
    '出口市场准入要求的单证尚未收齐：' + required.filter(name => supplied.get(name)?.received !== true).join('、')
  );
  const snapshot = {
    market,
    use,
    order: order.id,
    ...(strict ? {ruleSources} : {}),
    rules: rules.map(rule => ({id: rule.id, key: rule.key, version: rule.version, effective: rule.effective})),
    documents: required
  };
  if (capture) d.exportAdmission = copy(snapshot);
  return snapshot;
}
export function requireExportAdmission(s, d) {
  const current = exportAdmission(s, d);
  check(
    d.exportAdmission && JSON.stringify(d.exportAdmission) === JSON.stringify(current),
    '出口市场准入、产品用途或单证清单已偏离送审版本，须退回重审'
  );
  return d.exportAdmission;
}
export function requireExportShipmentApproval(s, order) {
  const market = text(order?.fields?.['目标市场']);
  const candidates = exportsOf(s).filter(row => row.org === order.org && row.fields?.['订单'] === order.id);
  if ((!market || market === '国内') && !candidates.length) return null;
  check(market && market !== '国内', '存在出口业务时销售订单目标市场须明确为非国内市场');
  const approved = candidates.find(row => ['已批准', '已完成'].includes(row.status));
  check(approved, '出口订单须先完成市场准入与单证审批，批准后才能生成或执行发货');
  requireExportAdmission(s, approved);
  return approved;
}
export const customsRelease = d =>
  (d?.exportLogistics?.declarations || []).find(event => event.status === '已放行') || null;
// Why 确认出口交付 cannot run yet; the execute command checks the same.
export function exportDeliveryBlock(s, d) {
  if (d?.code !== 'EXPORT') return '';
  if (!customsRelease(d)) return '尚未登记海关放行回执';
  if (!(d.exportLogistics?.bills || []).length) return '尚未登记提单';
  return '';
}
// Execute EXPORT: the customs declaration number and bill numbers become system-written results of the document.
export function confirmExportDelivery(s, d, user) {
  exportOrder(s, d);
  const block = exportDeliveryBlock(s, d);
  check(!block, '确认出口交付前须完成报关与物流回执：' + block);
  const record = d.exportLogistics,
    release = customsRelease(d);
  d.fields['报关单'] = release.number;
  d.fields['提单'] = record.bills.map(bill => bill.number).join('、');
  record.confirmed = {
    customs: release.number,
    bills: record.bills.map(bill => bill.number),
    qty: quantity(record.bills.reduce((n, bill) => n + bill.qty, 0)),
    by: user.id,
    on: d.date
  };
}
export function shipmentBillBalance(s, shipment) {
  const shipped = quantity((shipment.lines || []).reduce((n, line) => n + physicalQuantity(line), 0));
  const billed = quantity(
    exportsOf(s)
      .flatMap(x => x.exportLogistics?.bills || [])
      .filter(bill => bill.shipment === shipment.id)
      .reduce((n, bill) => n + bill.qty, 0)
  );
  return {shipped, billed, open: quantity(Math.max(0, shipped - billed))};
}
// Completed shipments of the export's order that a bill of lading may cite.
export function exportShipments(s, d) {
  const order = s.docs[d.fields?.['订单']];
  if (!order) return [];
  return Object.values(s.docs).filter(
    x =>
      x.code === 'SHIP' && x.status === '已完成' && x.org === d.org && (x.fields?.['销售订单'] || x.source) === order.id
  );
}
export function exportCollectionSummary(s, d) {
  const order = s.docs[d.fields?.['订单']],
    collected = (d.fxCollections || [])
      .filter(event => event.status === '成功')
      .reduce((n, event) => n + Math.round(Number(event.amount) * 100), 0);
  const orderAmount = order ? order.lines.reduce((n, line) => n + lineAmount(line.qty || 0, line.price || 0), 0) : 0;
  return {
    currency: d.fields?.['币种'] || 'CNY',
    orderCurrency: order?.fields?.['币种'] || 'CNY',
    collected,
    orderAmount,
    outstanding: Math.max(0, orderAmount - collected),
    receivables: (s.receivables || []).filter(row => order && row.order === order.id)
  };
}
// F-EXPORT-N06 → F-AR: revenue of an order that has a submitted export carries the current finance assessment of each
// such export into its approval basis; a missing, pending or 暂不确认 assessment blocks the revenue submission.
export function exportControlBasis(s, orders, org) {
  const exports = exportsOf(s).filter(
    x => x.org === org && orders.includes(x.fields?.['订单']) && !['草稿', '已退回'].includes(x.status)
  );
  if (!exports.length) return null;
  return exports.map(x => {
    check(x.status === '已完成', '出口业务 ' + x.id + ' 尚未确认出口交付；出口订单收入须在财务控制权评估后送审');
    const a = x.controlAssessment;
    check(a, '出口业务 ' + x.id + ' 缺少财务控制权评估；' + controlPolicyNote);
    check(a.decision === '确认', '出口业务 ' + x.id + ' 控制权评估为「' + a.decision + '」，收入不能送审');
    return {
      export: x.id,
      order: x.fields['订单'],
      version: a.version,
      decision: a.decision,
      evidenceType: a.evidenceType,
      evidenceId: a.evidenceId
    };
  });
}
function trader(s, d, user) {
  user = requireAccess(s, user, 'execute', d, 'EXPORT');
  check(user.role === '执行员', '报关与物流回执由外贸执行岗位（执行员）登记');
  notApprover(docApprovers(d), user);
  check(d.status === '已批准', '只有已批准且尚未确认出口交付的出口业务可登记报关与物流回执');
  exportOrder(s, d);
  return user;
}
function finance(s, d, user) {
  user = requireAccess(s, user, 'post', d, 'EXPORT');
  check(user.role === '记账员', '控制权评估与收结汇由财务复核人（记账员）办理');
  check(user.id !== d.maker, '出口业务经办人不能评估本人出口业务');
  notApprover(docApprovers(d), user);
  check(d.status === '已完成', '确认出口交付后才评估控制权与收结汇');
  return user;
}
function declarationOf(d, eventId) {
  const event = (d.exportLogistics?.declarations || []).find(row => row.eventId === eventId);
  check(event, '原申报事件不存在');
  return event;
}
function transmit(event, outcome, user, action, date, requestId = '') {
  check(declarationOutcomes.includes(outcome), '请选择模拟传输结果');
  const status = {已受理: '处理中', 发送失败: '发送失败'}[outcome] || '结果未知';
  event.status = status;
  event.remote = status === '结果未知' ? {accepted: outcome === '未知已受理'} : null;
  event.history.push({action, outcome, status: event.status, user: user.id, date, requestId});
}
// Repeating a recorded step with the same request returns it; the same request with other content is refused.
function replayed(history, requestId, fingerprint, label) {
  const prior = history.find(row => row.requestId === requestId);
  if (!prior) return false;
  check(prior.fingerprint === fingerprint, '同一' + label + '标识对应不同内容');
  return true;
}
const handlers = {
  declare(s, d, payload, user) {
    user = trader(s, d, user);
    const record = logistics(d),
      eventId = text(payload.eventId),
      basis = text(payload.basis),
      date = payload.date;
    check(eventId, '模拟申报缺少事件标识');
    const fingerprint = JSON.stringify({eventId, basis, date, outcome: payload.outcome});
    const prior = record.declarations.find(row => row.eventId === eventId);
    if (prior) {
      check(prior.fingerprint === fingerprint, '同一申报事件内容已改变');
      return false;
    }
    check(
      !exportsOf(s).some(
        x => x.id !== d.id && (x.exportLogistics?.declarations || []).some(row => row.eventId === eventId)
      ),
      '申报事件标识已被其他出口业务使用'
    );
    const open = record.declarations.find(row => ['处理中', '结果未知', '发送失败', '已放行'].includes(row.status));
    check(
      !open,
      {
        处理中: '原申报海关处理中，请登记海关回执',
        结果未知: '原申报结果未知，请先查询原申报事件，不能新建申报',
        发送失败: '原申报发送失败，请按原事件重试',
        已放行: '本出口业务已报关放行，不能重复申报'
      }[open?.status]
    );
    check(basis, '请填写申报依据（报关资料、品名、数量与单证版本）');
    validDate(date);
    check(date >= d.date, '申报日期不能早于出口业务日期');
    const event = {
      eventId,
      fingerprint,
      declaredOn: date,
      basis,
      by: user.id,
      attempts: 1,
      number: '',
      status: '',
      remote: null,
      channel: exportChannel,
      history: []
    };
    transmit(event, payload.outcome, user, '模拟申报', date);
    record.declarations.push(event);
    return eventId + ' · ' + event.status;
  },
  retryDeclaration(s, d, payload, user) {
    user = trader(s, d, user);
    const event = declarationOf(d, payload.eventId),
      requestId = text(payload.requestId);
    check(requestId, '重试缺少本次办理标识');
    const fingerprint = JSON.stringify({outcome: payload.outcome});
    if (
      replayed(
        event.history
          .filter(row => row.action === '重试原申报')
          .map(row => ({...row, fingerprint: JSON.stringify({outcome: row.outcome})})),
        requestId,
        fingerprint,
        '重试'
      )
    )
      return false;
    check(event.status === '发送失败', '只有发送失败的原申报可以按原事件重试');
    const date = today(s, d, payload.date);
    event.attempts++;
    transmit(event, payload.outcome, user, '重试原申报', date, requestId);
    return event.eventId + ' 第 ' + event.attempts + ' 次 · ' + event.status;
  },
  queryDeclaration(s, d, payload, user) {
    user = trader(s, d, user);
    const event = declarationOf(d, payload.eventId),
      requestId = text(payload.requestId);
    check(requestId, '查询缺少本次办理标识');
    if (event.history.some(row => row.requestId === requestId && row.action === '查询原申报')) return false;
    check(event.status === '结果未知', '只查询结果未知的原申报事件');
    const accepted = !!event.remote?.accepted;
    event.status = accepted ? '处理中' : '发送失败';
    event.remote = null;
    event.history.push({
      action: '查询原申报',
      result: accepted ? '海关已受理原申报' : '海关未接收原申报，可按原事件重试',
      status: event.status,
      user: user.id,
      date: today(s, d, payload.date),
      requestId
    });
    return event.eventId + ' · ' + event.status;
  },
  customsReceipt(s, d, payload, user) {
    user = trader(s, d, user);
    const event = declarationOf(d, payload.eventId),
      requestId = text(payload.requestId),
      number = text(payload.number),
      reason = text(payload.reason),
      date = payload.date;
    check(requestId, '海关回执缺少本次办理标识');
    const fingerprint = JSON.stringify({result: payload.result, number, reason, date});
    if (
      replayed(
        event.history.filter(row => row.action === '登记海关回执'),
        requestId,
        fingerprint,
        '海关回执'
      )
    )
      return false;
    check(event.status === '处理中', '只有海关处理中的原申报可以登记回执');
    check(customsResults.includes(payload.result), '请选择海关回执结果');
    validDate(date);
    check(date >= event.declaredOn, '回执日期不能早于申报日期');
    if (payload.result === '放行') {
      check(number, '请填写报关单号');
      const used = exportsOf(s).find(x =>
        (x.exportLogistics?.declarations || []).some(row => row.status === '已放行' && row.number === number)
      );
      check(!used, '报关单号已被出口业务 ' + used?.id + ' 使用：' + number);
      Object.assign(event, {status: '已放行', number, releasedOn: date});
    } else {
      check(reason, '请填写退单原因');
      Object.assign(event, {status: '已退单', returnReason: reason, returnedOn: date});
    }
    event.history.push({
      action: '登记海关回执',
      result: payload.result,
      number,
      reason,
      date,
      user: user.id,
      requestId,
      fingerprint
    });
    return event.eventId + ' · ' + event.status + (number ? ' · ' + number : '');
  },
  billOfLading(s, d, payload, user) {
    user = trader(s, d, user);
    const record = logistics(d),
      requestId = text(payload.requestId),
      number = text(payload.number),
      carrier = text(payload.carrier),
      date = payload.date;
    check(requestId, '提单登记缺少本次办理标识');
    const fingerprint = JSON.stringify({number, shipment: payload.shipment, qty: Number(payload.qty), date, carrier});
    if (replayed(record.bills, requestId, fingerprint, '提单登记')) return false;
    check(customsRelease(d), '海关放行后才能登记提单');
    check(number, '请填写提单号');
    check(carrier, '请填写签发提单的承运人');
    const used = exportsOf(s).find(x => (x.exportLogistics?.bills || []).some(bill => bill.number === number));
    check(!used, '提单号已被出口业务 ' + used?.id + ' 登记：' + number);
    const order = exportOrder(s, d),
      shipment = s.docs[payload.shipment];
    check(
      shipment?.code === 'SHIP' &&
        shipment.status === '已完成' &&
        shipment.org === d.org &&
        (shipment.fields?.['销售订单'] || shipment.source) === order.id,
      '提单须对应本出口订单已完成的销售出库'
    );
    validDate(date);
    check(date >= shipment.date, '提单签发日期不能早于出库日期');
    const qty = Number(payload.qty);
    check(Number.isFinite(qty) && qty > 0, '装运数量须大于零');
    const balance = shipmentBillBalance(s, shipment);
    check(
      quantity(qty) <= balance.open,
      `提单累计装运数量超过出库数量：出库 ${balance.shipped} kg，已登记提单 ${balance.billed} kg`
    );
    record.bills.push({
      requestId,
      fingerprint,
      number,
      shipment: shipment.id,
      qty: quantity(qty),
      issuedOn: date,
      carrier,
      by: user.id,
      at: today(s, d),
      channel: exportChannel
    });
    return number + ' · ' + quantity(qty) + ' kg';
  },
  assessControl(s, d, payload, user) {
    user = finance(s, d, user);
    const requestId = text(payload.requestId),
      basis = text(payload.basis),
      evidenceId = text(payload.evidenceId),
      {evidenceType, decision, date} = payload;
    check(requestId, '控制权评估缺少本次办理标识');
    const fingerprint = JSON.stringify({evidenceType, evidenceId, basis, decision, date});
    const current = d.controlAssessment;
    if (current?.requestId === requestId) {
      check(current.fingerprint === fingerprint && current.by === user.id, '同一控制权评估标识对应不同内容');
      return false;
    }
    check(
      !(d.controlAssessmentHistory || []).some(row => row.requestId === requestId),
      '该办理标识已用于先前的控制权评估'
    );
    check(evidenceTypes.includes(evidenceType), '请选择控制权转移证据类型');
    check(controlDecisions.includes(decision), '请选择评估结论');
    check(basis, '请填写控制权评估依据');
    validDate(date);
    check(date >= d.date, '评估日期不能早于出口业务日期');
    const order = exportOrder(s, d);
    let evidence;
    if (evidenceType === '交付签收') {
      const event = (s.deliveries || []).find(row => row.id === evidenceId);
      check(event && event.order === order.id && event.org === d.org, '请选择本出口订单的客户签收事件');
      evidence = {id: event.id, date: event.date, shipment: event.shipment, net: event.net};
    } else {
      const bill = (d.exportLogistics?.bills || []).find(row => row.number === evidenceId);
      check(bill, '请选择本出口业务已登记的提单');
      evidence = {id: bill.number, date: bill.issuedOn, shipment: bill.shipment, qty: bill.qty};
    }
    check(date >= evidence.date, '评估日期不能早于所选证据日期');
    if (current) (d.controlAssessmentHistory ||= []).push({...copy(current), status: '已被替代'});
    d.controlAssessment = {
      version: (d.controlAssessmentHistory?.length || 0) + 1,
      decision,
      evidenceType,
      evidenceId,
      evidence,
      basis,
      date,
      by: user.id,
      requestId,
      fingerprint,
      policy: controlPolicyNote
    };
    return '控制权评估 V' + d.controlAssessment.version + ' · ' + decision;
  },
  registerCollection(s, d, payload, user) {
    user = finance(s, d, user);
    const record = (d.fxCollections ||= []),
      eventId = text(payload.eventId),
      bankRef = text(payload.bankRef),
      date = payload.date,
      amount = Number(payload.amount);
    check(eventId, '模拟到账缺少事件标识');
    const fingerprint = JSON.stringify({
      eventId,
      amount,
      bankRef,
      date,
      outcome: payload.outcome,
      ...(payload.rate !== undefined ? {rate: Number(payload.rate)} : {})
    });
    const prior = record.find(row => row.eventId === eventId);
    if (prior) {
      check(prior.fingerprint === fingerprint, '同一到账事件内容已改变');
      return false;
    }
    check(!record.some(row => row.status === '结果未知'), '原到账事件结果未知，请先查询原事件，不能另行登记');
    check(collectionOutcomes.includes(payload.outcome), '请选择模拟银行结果');
    check(Number.isFinite(amount) && amount > 0, '到账外币金额须大于零');
    check(bankRef, '请填写银行回执号');
    const used = exportsOf(s).find(x =>
      (x.fxCollections || []).some(row => row.bankRef === bankRef && row.status !== '失败')
    );
    check(!used, '银行回执号已被出口业务 ' + used?.id + ' 登记：' + bankRef);
    validDate(date);
    check(date >= d.date, '到账日期不能早于出口业务日期');
    // WP-FIX SAL-17 (Q10/Q11): the event keeps its original currency and amount, base currency, rate, rate source and the
    // currency-policy version; a missing, pending or unimplemented policy stops the registration.
    const order = s.docs[d.fields?.['订单']],
      currency = d.fields['币种'] || 'CNY';
    const currencyBasis = foreignCurrencyBasis(s, {
      currency,
      amount,
      date,
      org: d.org,
      orderRate: order?.fields?.['汇率'] ?? d.fields['汇率'],
      enteredRate: payload.rate,
      purpose: '外币到账'
    });
    const status = ['成功', '失败'].includes(payload.outcome) ? payload.outcome : '结果未知';
    record.push({
      eventId,
      fingerprint,
      currency,
      amount,
      ...(currencyBasis ? {currencyBasis} : {}),
      bankRef,
      receivedOn: date,
      status,
      remote: status === '结果未知' ? {received: payload.outcome === '结果未知（银行已入账）'} : null,
      by: user.id,
      channel: exportChannel,
      history: [{action: '登记模拟到账', outcome: payload.outcome, status, user: user.id, date}]
    });
    return eventId + ' · ' + status;
  },
  queryCollection(s, d, payload, user) {
    user = finance(s, d, user);
    const event = (d.fxCollections || []).find(row => row.eventId === payload.eventId),
      requestId = text(payload.requestId);
    check(event, '原到账事件不存在');
    check(requestId, '查询缺少本次办理标识');
    if (event.history.some(row => row.requestId === requestId)) return false;
    check(event.status === '结果未知', '只查询结果未知的原到账事件');
    const received = !!event.remote?.received;
    event.status = received ? '成功' : '失败';
    event.remote = null;
    event.history.push({
      action: '查询原到账',
      result: received ? '银行已入账' : '银行未入账',
      status: event.status,
      user: user.id,
      date: today(s, d, payload.date),
      requestId
    });
    return event.eventId + ' · ' + event.status;
  }
};
const labels = {
  declare: '登记模拟申报',
  retryDeclaration: '重试原申报',
  queryDeclaration: '查询原申报',
  customsReceipt: '登记海关回执',
  billOfLading: '登记提单',
  assessControl: '登记控制权评估',
  registerCollection: '登记模拟到账',
  queryCollection: '查询原到账'
};
export function exportAction(state, action, payload, user) {
  const s = copy(state),
    d = s.docs[payload.id];
  check(d?.code === 'EXPORT', '出口业务单不存在');
  check(handlers[action], '不支持的出口业务办理动作');
  check(payload.version === undefined || payload.version === d.version, '出口业务单已在其他窗口更新，请刷新后重试');
  const result = handlers[action](s, d, payload, user);
  if (result === false) return s;
  d.version++;
  audit(s, d.id, user, labels[action], result);
  s.revision++;
  return s;
}
