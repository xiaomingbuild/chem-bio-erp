import {copy, requireThat as check, validDateTime} from './core.mjs';
import {requireAccess} from './authorization.mjs';
import {users} from './context.mjs';
import {stableConfigurationValue as fingerprint, ruleAt} from './configuration-rules.mjs';
import {
  inspectionPlanBlankResults,
  inspectionPlanConfirmationContract,
  inspectionPlanRequestContract,
  requireConfirmedInspectionPlanContract
} from './inspection-plan.mjs';
import {releaseInspection} from './quality.mjs';

export const qualityChainActions = new Set([
  'requestInspectionPlan',
  'confirmInspectionPlan',
  'rejectInspectionPlan',
  'reopenInspectionPlan',
  'handoffInspectionSample',
  'receiveInspectionSample',
  'issueCoa',
  'receiveCoa'
]);

const text = value => typeof value === 'string' && value.trim().length > 0;
const number = value => typeof value === 'number' && Number.isFinite(value) && value > 0;
const same = (a, b) => fingerprint(a) === fingerprint(b);
const currentDay = (s, d) => s.accessDate || d.date;
function actionFingerprint(type, values, user) {
  return fingerprint({type, values, user: user.id});
}
function eventInput(s, d, values, timeKey = 'at') {
  check(text(values.requestId) && values.expectedVersion === d.version, '办理缺少请求标识或单据版本已更新');
  const at = validDateTime(values[timeKey]);
  check(at.slice(0, 10) >= d.date && at.slice(0, 10) <= currentDay(s, d), '办理时间须在业务日期与当前业务日之间');
  return at;
}
function actor(id) {
  const user = users.find(row => row.id === id);
  check(user, '请选择已有具名办理人');
  return user;
}
function record(d, type, values, user, result) {
  const event = {
    type,
    requestId: values.requestId,
    user: user.id,
    fingerprint: actionFingerprint(type, values, user),
    result: copy(result)
  };
  (d.qualityChainActions ||= []).push(event);
  return event;
}
function handoffFacts(row) {
  return {
    contractVersion: row.contractVersion,
    planRound: row.planRound,
    planFingerprint: row.planFingerprint,
    source: row.source,
    sampleId: row.sampleId,
    sampledQty: row.sampledQty,
    unit: row.unit,
    handedQty: row.handedQty,
    sampledAt: row.sampledAt,
    handedAt: row.handedAt,
    handedBy: row.handedBy,
    handedByName: row.handedByName,
    receiver: row.receiver,
    receiverName: row.receiverName,
    evidence: row.evidence
  };
}
function receiptFacts(receipt) {
  return {
    requestId: receipt.requestId,
    qty: receipt.qty,
    unit: receipt.unit,
    receivedAt: receipt.receivedAt,
    receiver: receipt.receiver,
    evidence: receipt.evidence
  };
}
function coaContent(coa) {
  return {
    id: coa.id,
    contractVersion: coa.contractVersion,
    version: coa.version,
    release: coa.release,
    inspection: coa.inspection,
    scope: coa.scope,
    ...(coa.template ? {template: coa.template} : {}),
    issuedBy: coa.issuedBy,
    issuedByName: coa.issuedByName,
    issuedAt: coa.issuedAt,
    reason: coa.reason
  };
}
export function qualityChainReplay(d, type, values, user) {
  if (!qualityChainActions.has(type) || !text(values.requestId)) return false;
  const prior = (d.qualityChainActions || []).find(row => row.requestId === values.requestId);
  if (!prior) return false;
  check(
    prior.type === type && prior.user === user.id && prior.fingerprint === actionFingerprint(type, values, user),
    '同一办理请求标识对应不同操作、人员或内容'
  );
  return true;
}
function pendingPlan(d) {
  const plan = d.inspectionPlan;
  check(d.code === 'QC' && d.inspectionPlanContractVersion === 1, '该检验单不属于严格取样方案流程');
  check(plan?.stage === '待确认' && plan.request?.requester === d.maker, '当前没有可办理的待确认取样方案');
  return plan;
}
function confirmedPlan(s, d, user) {
  check(d.inspectionPlanContractVersion === 1, '该检验单不属于严格取样方案流程');
  return requireConfirmedInspectionPlanContract(s, d.id, user);
}
function planEventTime(s, d, values, key) {
  return eventInput(s, d, values, key);
}

function requestPlan(s, d, values, user) {
  const plan = inspectionPlanRequestContract(s, d.id, values, user);
  d.inspectionPlan = plan;
  record(d, 'requestInspectionPlan', values, user, {round: plan.round, stage: plan.stage});
}
function confirmPlan(s, d, values, user) {
  const plan = inspectionPlanConfirmationContract(s, d.id, values, user);
  d.inspectionPlan = plan;
  d.lines = inspectionPlanBlankResults(plan.request.preview);
  record(d, 'confirmInspectionPlan', values, user, {round: plan.round, stage: plan.stage});
}
function rejectPlan(s, d, values, user) {
  const plan = pendingPlan(d),
    request = plan.request;
  requireAccess(s, user, 'approve', d, 'QC');
  check(
    user.role === '审核员' && user.id === request.confirmer && user.id !== d.maker,
    '仅本轮具名独立确认人可退回方案'
  );
  const at = planEventTime(s, d, values, 'at');
  check(at >= request.at && text(values.reason), '退回时间不能早于请求，且须填写退回依据');
  d.inspectionPlan = {
    ...copy(plan),
    stage: '已退回',
    rejection: {requestId: values.requestId, user: user.id, at, reason: values.reason}
  };
  record(d, 'rejectInspectionPlan', values, user, {round: plan.round, stage: '已退回'});
}
function reopenPlan(s, d, values, user) {
  const preview = confirmedPlan(s, d, user),
    plan = d.inspectionPlan;
  requireAccess(s, user, 'save', d, 'QC');
  check(
    user.role === '经办员' && user.id === d.maker && ['草稿', '已退回'].includes(d.status),
    '仅本单经办人可在结果送审前重开方案'
  );
  const at = planEventTime(s, d, values, 'at');
  check(at >= plan.confirmation.at && text(values.reason), '重开时间不能早于确认时间，且须填写重开依据');
  d.inspectionPlan = {
    ...copy(plan),
    stage: '已重开',
    reopen: {requestId: values.requestId, user: user.id, at, reason: values.reason, source: preview.source.id}
  };
  record(d, 'reopenInspectionPlan', values, user, {round: plan.round, stage: '已重开'});
}

function handoffSample(s, d, values, user) {
  const preview = confirmedPlan(s, d, user);
  requireAccess(s, user, 'save', d, 'QC');
  check(
    user.role === '经办员' && user.id === d.maker && ['草稿', '已退回'].includes(d.status),
    '样品须由本单取样经办人登记交出'
  );
  const handedAt = eventInput(s, d, values, 'handedAt'),
    sampledAt = validDateTime(values.sampledAt);
  check(sampledAt.slice(0, 10) >= d.date && sampledAt <= handedAt, '取样时间须在本单业务日期之后且不能晚于交出时间');
  check(
    text(values.sampleId) &&
      ['g', 'kg'].includes(values.unit) &&
      number(values.sampledQty) &&
      number(values.handedQty) &&
      values.handedQty <= values.sampledQty,
    '请填写有效样品编号、单位、取样量和交出量，交出量不能超过取样量'
  );
  check(text(values.evidence), '请填写样品交接依据');
  const receiver = actor(values.receiver);
  requireAccess(s, receiver, 'execute', d, 'QC');
  check(receiver.role === '执行员' && receiver.id !== user.id, '接样人须为具名且不同于取样人的执行岗位');
  check(
    !Object.values(s.docs || {}).some(
      other =>
        other.id !== d.id &&
        other.code === 'QC' &&
        other.org === d.org &&
        (other.sampleHandoffs || []).some(row => row.sampleId === values.sampleId && row.status !== '已作废')
    ),
    '样品编号已由其他有效请验使用'
  );
  check(
    !(d.sampleHandoffs || []).some(row => row.planRound === d.inspectionPlan.round && row.status !== '已作废'),
    '本轮方案已有样品交接；需要变更时请重开方案'
  );
  const source =
    s.batches.find(row => row.id === preview.identity.batch.id) ||
    (s.arrivals || []).find(row => row.id === preview.identity.batch.id);
  const row = {
    id: `${d.id}-S${(d.sampleHandoffs || []).length + 1}`,
    contractVersion: 1,
    planRound: d.inspectionPlan.round,
    planFingerprint: d.inspectionPlan.requestFingerprint,
    source: {
      id: source.id,
      item: source.item,
      qty: source.qty ?? null,
      cost: source.cost ?? null,
      kind: preview.identity.batch.kind
    },
    sampleId: values.sampleId,
    sampledQty: values.sampledQty,
    unit: values.unit,
    handedQty: values.handedQty,
    receivedQty: 0,
    balance: values.handedQty,
    sampledAt,
    handedAt,
    handedBy: user.id,
    handedByName: user.name,
    receiver: receiver.id,
    receiverName: receiver.name,
    evidence: values.evidence,
    status: '待接收',
    receipts: []
  };
  row.handoffFingerprint = fingerprint(handoffFacts(row));
  (d.sampleHandoffs ||= []).push(row);
  record(d, 'handoffInspectionSample', values, user, {
    handoff: row.id,
    sampleId: row.sampleId,
    handoffFingerprint: row.handoffFingerprint
  });
}
function receiveSample(s, d, values, user) {
  check(d.code === 'QC' && d.inspectionPlanContractVersion === 1, '该检验单不属于严格样品交接流程');
  requireAccess(s, user, 'execute', d, 'QC');
  const row = (d.sampleHandoffs || []).find(entry => entry.id === values.handoffId);
  check(row && row.status !== '已作废', '样品交接记录不存在或已作废');
  check(
    user.role === '执行员' && user.id === row.receiver && user.id !== row.handedBy,
    '仅具名且独立的接样人可登记实际接收'
  );
  const receivedAt = eventInput(s, d, values, 'receivedAt');
  check(receivedAt >= row.handedAt && text(values.evidence), '接收时间不能早于交出时间，且须填写接样依据');
  check(
    values.unit === row.unit && number(values.qty) && values.qty <= row.balance,
    '接收数量须大于零、不超过交接余额且单位一致'
  );
  const receipt = {
    requestId: values.requestId,
    qty: values.qty,
    unit: values.unit,
    receivedAt,
    receiver: user.id,
    evidence: values.evidence
  };
  receipt.receiptFingerprint = fingerprint(receiptFacts(receipt));
  row.receipts.push(receipt);
  row.receivedQty = Number((row.receivedQty + values.qty).toFixed(6));
  row.balance = Number((row.handedQty - row.receivedQty).toFixed(6));
  row.status = row.balance === 0 ? '已接收' : '部分接收';
  record(d, 'receiveInspectionSample', values, user, {
    handoff: row.id,
    receiptFingerprint: receipt.receiptFingerprint,
    receivedQty: row.receivedQty,
    balance: row.balance
  });
}

export function requireInspectionSampleHandoff(s, d, user) {
  const preview = confirmedPlan(s, d, user),
    row = (d.sampleHandoffs || []).find(
      entry =>
        entry.planRound === d.inspectionPlan.round &&
        entry.planFingerprint === d.inspectionPlan.requestFingerprint &&
        entry.status !== '已作废'
    );
  check(
    row && row.receivedQty > 0 && row.balance === 0 && row.status === '已接收',
    '请先完成本轮方案的样品实物接收，未清交接余额不能提交结果'
  );
  const handoffEvent = (d.qualityChainActions || []).find(
    event => event.type === 'handoffInspectionSample' && event.result?.handoff === row.id
  );
  check(
    row.handoffFingerprint === fingerprint(handoffFacts(row)) &&
      handoffEvent?.result?.handoffFingerprint === row.handoffFingerprint,
    '样品交出数量、单位、人员或依据已偏离原登记事实'
  );
  check(
    row.source.id === preview.identity.batch.id && row.source.item === preview.identity.batch.item,
    '样品交接与本轮请验对象不一致'
  );
  for (const receipt of row.receipts || []) {
    const event = (d.qualityChainActions || []).find(
      item => item.type === 'receiveInspectionSample' && item.requestId === receipt.requestId
    );
    check(
      receipt.receiptFingerprint === fingerprint(receiptFacts(receipt)) &&
        event?.result?.receiptFingerprint === receipt.receiptFingerprint,
      '样品实际接收数量、时间或依据已偏离原登记事实'
    );
  }
  check(
    (row.receipts || []).reduce((total, event) => Number((total + event.qty).toFixed(6)), 0) === row.receivedQty,
    '样品接收累计与事件明细不一致'
  );
  check(
    d.fields['样品编号'] === row.sampleId &&
      [row.handedBy, row.handedByName].includes(d.fields['取样人']) &&
      d.fields['取样时间'] === row.sampledAt,
    '检验结果中的样品编号、取样人或取样时间与实物交接不一致'
  );
  return copy(row);
}

// WP-FIX QA-09 (§8.1, §14.4 U30): a COA follows the published COA template of its product family; a template marked
// 待企业确认 stops the issue. Without a template the COA is issued as before and says that no template applies.
function coaTemplateReference(s, d, batch) {
  const pending = (s.configuration || []).find(
    r => r.type === 'coaTemplate' && r.key === batch.item && r.org === d.org && r.status === '待企业确认'
  );
  check(!pending, '该产品 COA 模板待企业确认（Q05/Q06），不能签发 COA');
  const rule = ruleAt(s, 'coaTemplate', batch.item, d.date, d.org);
  return rule
    ? {
        template: {
          id: rule.id,
          version: rule.version,
          title: rule.content.title || '',
          items: copy(rule.content.items || [])
        }
      }
    : {template: {note: '未配置 COA 模板'}};
}
function issueCoa(s, d, values, user) {
  check(d.code === 'REL' && d.status === '已完成' && d.quality === '已放行', '只有已完成且有效的批次放行单可签发 COA');
  requireAccess(s, user, 'approve', d, 'REL');
  check(
    user.role === '审核员' && (d.approvalPlan?.approvals || []).some(row => row.user === user.id),
    'COA 须由参与本次放行独立审核的质量审核员签发'
  );
  const issuedAt = eventInput(s, d, values, 'issuedAt');
  check(text(values.reason), '请填写 COA 签发依据');
  const batch = s.batches.find(row => row.id === d.fields['批次']),
    inspection = releaseInspection(s, d, batch);
  check(
    inspection.inspectionResult && Number.isSafeInteger(inspection.inspectionResult.reportVersion),
    '放行来源缺少受控检验报告版本'
  );
  const scope = d.releaseScope;
  check(
    scope?.batch === batch.id && scope.inspection === inspection.id && text(scope.purpose),
    '放行用途与检验来源快照缺失'
  );
  const version = Math.max(0, ...(d.coas || []).map(row => Number(row.version) || 0)) + 1,
    coa = {
      id: `${d.id}-COA-V${version}`,
      contractVersion: 1,
      version,
      status: '已签发',
      release: {id: d.id, documentVersion: d.version, batch: batch.id, releasedOn: scope.releasedOn || d.date},
      inspection: {
        id: inspection.id,
        documentVersion: inspection.version,
        externalId: inspection.inspectionResult.externalId,
        reportVersion: inspection.inspectionResult.reportVersion
      },
      scope: {purpose: scope.purpose, customer: scope.customer || ''},
      ...coaTemplateReference(s, d, batch),
      issuedBy: user.id,
      issuedByName: user.name,
      issuedAt,
      reason: values.reason,
      receipt: null
    };
  coa.contentFingerprint = fingerprint(coaContent(coa));
  (d.coas ||= []).push(coa);
  record(d, 'issueCoa', values, user, {coa: coa.id, version, contentFingerprint: coa.contentFingerprint});
}
function receiveCoa(s, d, values, user) {
  check(d.code === 'REL' && d.status === '已完成', '销售只能接收已完成放行单的 COA');
  requireAccess(s, user, 'save', d, 'REL');
  check(user.role === '经办员', 'COA 销售接收须由经办岗位登记');
  const coa = (d.coas || []).find(row => row.id === values.coaId);
  check(coa?.status === '已签发' && !coa.receipt, '请选择尚未接收的已签发 COA 版本');
  check(coa.issuedBy !== user.id, 'COA 签发人与销售接收人须分离');
  const issueEvent = (d.qualityChainActions || []).find(
    event => event.type === 'issueCoa' && event.result?.coa === coa.id
  );
  check(
    coa.contentFingerprint === fingerprint(coaContent(coa)) &&
      issueEvent?.result?.contentFingerprint === coa.contentFingerprint,
    'COA签发内容已偏离受控版本，须重新核对原签发记录'
  );
  const receivedAt = eventInput(s, d, values, 'receivedAt');
  check(receivedAt >= coa.issuedAt && text(values.reason), '销售接收时间不能早于签发时间，且须填写接收依据');
  coa.receipt = {requestId: values.requestId, user: user.id, userName: user.name, receivedAt, reason: values.reason};
  coa.status = '已接收';
  record(d, 'receiveCoa', values, user, {coa: coa.id, status: coa.status});
}

export function handleQualityChainCommand(context) {
  const {s, d, type, user, values} = context;
  ({
    requestInspectionPlan: requestPlan,
    confirmInspectionPlan: confirmPlan,
    rejectInspectionPlan: rejectPlan,
    reopenInspectionPlan: reopenPlan,
    handoffInspectionSample: handoffSample,
    receiveInspectionSample: receiveSample,
    issueCoa,
    receiveCoa
  })[type](s, d, values, user);
}

export function assertInspectionChainEdit(_s, d, patch) {
  if (d.code !== 'QC' || d.inspectionPlanContractVersion !== 1 || !d.inspectionPlan?.request) return;
  for (const key of ['inspectionPlan', 'sampleHandoffs', 'qualityChainActions'])
    check(!Object.hasOwn(patch, key), '取样方案与实物交接只能通过专用操作办理');
  const preview = d.inspectionPlan.request.preview,
    fields = {...d.fields, ...patch.fields},
    identity = preview.identity;
  check(
    (patch.fields?.['业务日期'] ?? d.date) === identity.date &&
      fields['批次'] === identity.batch.id &&
      fields['标准版本'] === identity.standard &&
      fields['方法版本'] === identity.method,
    '已请求方案的对象、日期、标准或方法不能通过普通保存改写；请重开方案'
  );
  if (patch.lines) {
    const shape = rows =>
      rows.map(({item, method, unit, low, high, resultType, expected}) =>
        resultType === '定性' ? {item, method, unit: unit || '', resultType, expected} : {item, method, unit, low, high}
      ); // WP-FIX QA-09
    check(same(shape(patch.lines), preview.projects), '已确认方案的检验项目、方法、单位与上下限不能通过普通保存改写');
  }
}

export function qualityChainSnapshot(d) {
  return {inspectionPlan: copy(d.inspectionPlan), sampleHandoffs: copy(d.sampleHandoffs || [])};
}
export function requireQualityChainSnapshot(d) {
  if (d.inspectionPlanContractVersion !== 1) return true;
  check(
    d.snapshot?.qualityChain && same(d.snapshot.qualityChain, qualityChainSnapshot(d)),
    '取样方案或样品交接已偏离送审版本，须退回重审'
  );
  return true;
}
