import {copy, requireThat as check, audit, cents, docApprovers} from './core.mjs';
import {requireAccess} from './authorization.mjs';
import {stableConfigurationValue as signature} from './configuration-rules.mjs';
import {jointPlan} from './cost-adjustments.mjs';

const text = value => String(value || '').trim();
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
function evidenceAttachment(file) {
  check(
    file &&
      text(file.id) &&
      Number.isSafeInteger(file.version) &&
      file.version > 0 &&
      text(file.name) &&
      Number.isSafeInteger(file.size) &&
      file.size > 0 &&
      /^data:[^,]*;base64,[A-Za-z0-9+/]+={0,2}$/.test(file.data || ''),
    '项目依据须上传有标识、版本、名称、大小及实际内容的附件'
  );
  const encoded = file.data.slice(file.data.indexOf(',') + 1);
  let decoded;
  try {
    check(encoded.length % 4 === 0, '项目依据附件编码不完整');
    decoded = atob(encoded);
    check(btoa(decoded) === encoded, '项目依据附件编码不规范');
  } catch {
    check(false, '项目依据附件没有有效文件字节');
  }
  check(decoded.length === file.size, '项目依据附件声明大小与实际文件字节不一致');
  return {id: text(file.id), version: file.version, name: text(file.name), size: file.size, data: file.data};
}
function jointFingerprint(state, document) {
  const plan = jointPlan(
    state,
    document,
    document.jointPolicyReference,
    [document.date, state.accessDate].filter(Boolean).sort().at(-1)
  );
  return signature({
    document: document.id,
    version: document.version,
    run: plan.run,
    rule: plan.rule,
    policy: plan.policy,
    lines: plan.lines.map(row => ({
      batch: row.batch,
      item: row.item,
      classification: row.classification,
      qty: row.qty,
      price: row.price,
      recovery: row.recovery,
      amount: row.amount
    })),
    total: plan.total,
    recovered: plan.recovered
  });
}
export function jointCountersignAction(state, id, kind, payload, user) {
  const s = copy(state),
    d = s.docs[id];
  check(d?.code === 'JOINT' && d.status === '已批准', '联副产单须已批准后办理共同确认');
  check(['工艺', '财务'].includes(kind), '请选择工艺或财务确认');
  user = requireAccess(s, user, kind === '财务' ? 'approve' : 'execute', d, 'JOINT');
  check(kind === '工艺' ? user.role === '执行员' : user.role === '记账员', `${kind}确认岗位不匹配`);
  check(user.id !== d.maker && !docApprovers(d).includes(user.id), '共同确认人须独立于制单及原审批人');
  const opinion = text(payload.opinion),
    requestId = text(payload.requestId);
  check(opinion, `请填写${kind}确认意见`);
  check(requestId, '共同确认缺少操作标识');
  const fingerprint = jointFingerprint(s, d),
    current =
      d.jointCountersign?.fingerprint === fingerprint
        ? d.jointCountersign
        : {
            fingerprint,
            confirmations: {},
            history: [
              ...(d.jointCountersign?.history || []),
              ...(d.jointCountersign?.confirmations ? Object.values(d.jointCountersign.confirmations) : [])
            ]
          };
  const prior = current.confirmations[kind];
  const record = {kind, by: user.id, opinion, requestId, fingerprint};
  if (prior) {
    check(prior.requestId === requestId && same(prior, record), '同一岗位已确认当前版本，内容不一致须先变更业务版本');
    return state;
  }
  check(!Object.values(current.confirmations).some(row => row.by === user.id), '工艺与财务确认必须由不同人员完成');
  current.confirmations[kind] = record;
  d.jointCountersign = current;
  audit(s, d.id, user, `确认联副产${kind}依据`, opinion);
  s.revision++;
  return s;
}
export function requireJointCountersign(state, document) {
  const current = jointFingerprint(state, document),
    sign = document.jointCountersign;
  check(sign?.fingerprint === current, '联副产分类或分配依据已变化，须重新完成工艺与财务共同确认');
  const process = sign.confirmations?.['工艺'],
    finance = sign.confirmations?.['财务'];
  check(process && finance && process.by !== finance.by, '联副产须由工艺与财务两个不同岗位确认同一版本');
  return sign;
}

function projectBudgetFingerprint(document, payload) {
  return signature({
    project: text(document.fields['项目']),
    budget: cents(document.fields['预算']),
    purchase: text(document.fields['采购来源']),
    cip: text(document.fields['在建项目']),
    milestone: text(payload.milestone),
    capitalizationBasis: text(payload.capitalizationBasis),
    evidence: text(payload.evidence),
    attachment: payload.attachment
  });
}
export function projectBudgetBasisAction(state, id, payload, user) {
  const s = copy(state),
    d = s.docs[id];
  check(d?.code === 'FA', '资产项目单不存在');
  user = requireAccess(s, user, 'save', d, 'FA');
  check(user.id === d.maker && user.role === '经办员', '仅本单制单经办人可维护项目预算依据');
  check(['草稿', '已退回'].includes(d.status), '仅草稿或退回单可维护项目预算依据');
  check(text(d.fields['项目']) && cents(d.fields['预算']) > 0, '请先填写项目和有效预算');
  for (const key of ['milestone', 'capitalizationBasis', 'evidence', 'requestId'])
    check(text(payload[key]), '请完整填写项目里程碑、资本化判断依据、依据说明及操作标识');
  const attachment = evidenceAttachment(payload.attachment);
  const normalized = {...payload, attachment},
    fingerprint = projectBudgetFingerprint(d, normalized),
    prior = d.projectBudgetBasis;
  if (prior?.requestId === payload.requestId) {
    check(prior.fingerprint === fingerprint && prior.by === user.id, '同一项目依据操作标识对应不同内容');
    return state;
  }
  const before = {assets: s.assetCards.length, vouchers: s.vouchers.length};
  d.projectBudgetContractVersion = 1;
  d.projectBudgetBasis = {
    version: 1,
    milestone: text(payload.milestone),
    capitalizationBasis: text(payload.capitalizationBasis),
    evidence: text(payload.evidence),
    attachment,
    by: user.id,
    requestId: text(payload.requestId),
    fingerprint
  };
  check(
    s.assetCards.length === before.assets && s.vouchers.length === before.vouchers,
    '预算依据登记不得生成资产或凭证'
  );
  audit(
    s,
    d.id,
    user,
    '登记项目预算与资本化判断依据',
    `${d.projectBudgetBasis.milestone} · ${attachment.name} v${attachment.version}`
  );
  s.revision++;
  return s;
}
export function requireProjectBudgetBasis(document) {
  const basis = document.projectBudgetBasis;
  check(document.projectBudgetContractVersion === 1 && basis, '项目预算采购须先登记里程碑与资本化判断依据');
  check(basis.fingerprint === projectBudgetFingerprint(document, basis), '项目、预算或判断依据已变化，须重新登记');
  if (!['草稿', '已退回'].includes(document.status))
    check(
      document.snapshot?.projectBudgetContractVersion === 1 &&
        document.snapshot.projectBudgetBasis &&
        same(document.snapshot.projectBudgetBasis, basis),
      '项目预算与资本化依据已偏离送审冻结版本，须退回重审'
    );
  return basis;
}

export function cashFlowAllocationAction(state, id, payload, user) {
  const s = copy(state),
    d = s.docs[id];
  check(d?.code === 'CASH' && d.status === '已完成', '仅已完成收款核销单可登记现金流分配');
  user = requireAccess(s, user, 'approve', d, 'CASH');
  check(
    user.role === '记账员' && user.id !== d.maker && !docApprovers(d).includes(user.id),
    '现金流分配须由独立总账记账岗位办理'
  );
  const requestId = text(payload.requestId),
    source = (s.cashEvents || []).find(row => row.id === payload.sourceEvent && row.org === d.org);
  check(requestId, '现金流分配缺少操作标识');
  check(source && source.source === d.id, '请选择本核销单实际形成的资金流水');
  check(
    !Object.values(s.docs).some(
      doc =>
        doc.id !== d.id &&
        (doc.cashFlowAllocation?.source === source.id || doc.cashFlowAllocation?.pair?.events?.includes(source.id))
    ),
    '来源资金流水已被其他对象分配或配对'
  );
  const lines = (payload.lines || []).map((row, index) => ({
    id: text(row.id) || `L${index + 1}`,
    category: text(row.category),
    activity: text(row.activity),
    amount: cents(row.amount)
  }));
  check(
    lines.length && lines.every(row => row.category && row.activity && row.amount > 0),
    '现金流分类、活动及金额须完整且大于零'
  );
  check(lines.reduce((sum, row) => sum + row.amount, 0) === source.amount, '现金流分配合计须等于来源资金流水金额');
  let pair = null;
  if (payload.counterpartEvent) {
    const counterpart = (s.cashEvents || []).find(row => row.id === payload.counterpartEvent);
    check(
      counterpart &&
        counterpart.org === source.org &&
        counterpart.currency === source.currency &&
        counterpart.direction === -source.direction &&
        counterpart.amount === source.amount,
      '内部划转双方须同组织同币种、金额相等且方向相反'
    );
    check(
      !Object.values(s.docs).some(
        doc =>
          doc.id !== d.id &&
          (doc.cashFlowAllocation?.source === counterpart.id ||
            doc.cashFlowAllocation?.pair?.events?.some(event => event === source.id || event === counterpart.id))
      ),
      '内部划转资金流水已被其他对象分配或配对'
    );
    pair = {events: [source.id, counterpart.id].sort(), classification: '内部划转', operatingAmount: 0};
  }
  if (payload.fxVoucher) {
    const voucher = s.vouchers.find(row => row.id === payload.fxVoucher),
      lines =
        voucher?.lines
          ?.map((line, index) => ({
            line: index + 1,
            account: text(line.account),
            debit: Number(line.debit || 0),
            credit: Number(line.credit || 0)
          }))
          .filter(line => line.account.includes('汇兑损益')) || [];
    check(
      voucher && voucher.org === d.org && voucher.status === '已记账' && voucher.source === source.id && lines.length,
      '汇差只可引用本资金流水已记账且含汇兑损益行的既有凭证'
    );
    pair = {
      ...(pair || {}),
      fxVoucher: voucher.id,
      fxReference: {voucher: voucher.id, source: voucher.source, lines},
      fxReadOnly: true
    };
  }
  check(!payload.fxAmount, '不得填造或新计算汇差金额');
  const fingerprint = signature({source: source.id, lines, pair}),
    prior = d.cashFlowAllocationHistory?.find(row => row.requestId === requestId);
  if (prior) {
    check(prior.by === user.id && prior.fingerprint === fingerprint, '同一现金流分配标识对应不同内容');
    return state;
  }
  check(!d.cashFlowAllocation, '现金流分配已经登记；更正须走独立更正流程，不能覆盖原记录');
  const before = {vouchers: s.vouchers.length, cashEvents: s.cashEvents.length};
  const record = {
    source: source.id,
    amount: source.amount,
    currency: source.currency,
    lines,
    pair,
    by: user.id,
    requestId,
    fingerprint
  };
  d.cashFlowAllocation = record;
  d.cashFlowAllocationHistory = [...(d.cashFlowAllocationHistory || []), record];
  check(
    s.vouchers.length === before.vouchers && s.cashEvents.length === before.cashEvents,
    '现金流分配及配对不得生成凭证或资金事实'
  );
  audit(
    s,
    d.id,
    user,
    '登记现金流分类与内部配对',
    `${source.id} · ${(source.amount / 100).toFixed(2)} ${source.currency}`
  );
  s.revision++;
  return s;
}
