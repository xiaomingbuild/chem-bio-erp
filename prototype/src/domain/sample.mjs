// F-SAMPLE 留样、复检与仲裁：留样台账（余额与预留）、调取/销毁申请（N02）、余额与版本校验（N03）、
// 质量负责人批准与执行员办理（N04）、复检改判影响确认（N06）。复检次数、仲裁程序、销毁审批层级与留样参数依合同或
// 企业 Q 清单：本处只记录申请轮次与合同引用，不设上限或默认值；法定留存义务按留样登记时录入的截止日期与依据控制。
import {copy, requireThat as check, quantity, nextId, validDate, audit, notApprover} from './core.mjs';
import {requireAccess} from './authorization.mjs';
import {activeRecallFor} from './inventory.mjs';
import {derived} from './document-create.mjs';

const text = value => String(value ?? '').trim();
export const sampleRequestTypes = ['复检调取', '仲裁调取', '到期销毁'];
const retest = type => type !== '到期销毁';
const openRetestStatus = new Set(['待审核', '已批准', '复检中', '改判影响待确认']);
const reservedStatus = new Set(['已批准']);

// F-SAMPLE-N01 → ledger: executing 「登记留样」 opens the retained-sample record the later requests draw on.
export function registerRetainedSample(s, d) {
  const x = d.fields || {},
    b = (s.batches || []).find(row => row.id === x['批次']);
  check(b && b.org === d.org, '留样批次不存在或组织不一致');
  const id = text(x['留样编号']) || d.id,
    qty = quantity(x['留样数量']);
  check(!s.retainedSamples.some(r => r.org === d.org && r.id === id), '留样编号已登记：' + id);
  const until = text(x['法定留存截止日期']),
    basis = text(x['法定留存依据']);
  check(!until === !basis, '法定留存义务须同时填写截止日期和依据；无法定留存义务时两项均留空');
  if (until) validDate(until);
  const sample = {
    id,
    document: d.id,
    org: d.org,
    batch: b.id,
    item: b.item,
    qty,
    balance: qty,
    reserved: 0,
    location: text(x['位置']),
    expiry: validDate(x['到期日']),
    legalRetention: until ? {until, basis} : null,
    inspection: b.inspection || '',
    reportVersion: Number(b.reportVersion) || null,
    status: '在库',
    version: 1,
    registeredOn: d.date,
    events: [{type: '登记留样', qty, date: d.date, document: d.id}]
  };
  s.retainedSamples.push(sample);
  return sample;
}
export const retainedSampleFor = (s, documentId) => (s.retainedSamples || []).find(r => r.document === documentId);
const findSample = (s, id, org) => (s.retainedSamples || []).find(r => r.id === id && (!org || r.org === org));

// F-SAMPLE-N03: balance, reservations, the original report's currency, legal retention and open work, checked at
// request, approval and execution alike. Pure: throws, never writes.
export function validateSampleRequest(s, r, stage, on = r.date) {
  const sample = findSample(s, r.sample, r.org),
    b = (s.batches || []).find(row => row.id === r.batch);
  check(sample && b && sample.batch === b.id && b.org === r.org, '留样记录与申请的组织或批次不一致');
  check(sample.status === '在库', '留样已销毁或不在库');
  validDate(on);
  check(r.qty > 0, '申请数量须大于零');
  const others = quantity(
    (s.sampleRequests || [])
      .filter(x => x.sample === sample.id && x.org === sample.org && x.id !== r.id && reservedStatus.has(x.status))
      .reduce((n, x) => n + x.qty, 0)
  );
  check(
    quantity(sample.balance - others) >= r.qty,
    `留样余额不足：余额 ${sample.balance} kg，其他已批准未执行 ${others} kg，本次 ${r.qty} kg`
  );
  if (retest(r.type)) {
    check(r.objection, '请填写异议来源与理由；异议须关联原检验报告');
    if (r.type === '仲裁调取')
      check(r.contractRef, '仲裁调取须引用合同或仲裁约定（复检次数与仲裁程序依合同，系统不设上限）');
    check(
      r.originalInspection &&
        r.originalInspection === b.inspection &&
        r.snapshot.batchInspection === b.inspection &&
        r.snapshot.batchReportVersion === Number(b.reportVersion),
      `原检验报告已不是批次当前有效版本（当前 ${b.inspection || '无'} V${b.reportVersion ?? '—'}），请对当前版本重新申请`
    );
  } else {
    check(on >= sample.expiry, `留样未到期（到期日 ${sample.expiry}），不能销毁`);
    check(
      !sample.legalRetention || on >= sample.legalRetention.until,
      `有法定留存义务不得销毁（留存至 ${sample.legalRetention?.until}，依据：${sample.legalRetention?.basis}）`
    );
    check(
      !(s.sampleRequests || []).some(
        x =>
          x.sample === sample.id &&
          x.org === sample.org &&
          x.id !== r.id &&
          retest(x.type) &&
          openRetestStatus.has(x.status)
      ),
      '该留样存在未关闭的复检或仲裁，不能销毁'
    );
    check(!activeRecallFor(s, [b.id]), '批次处于有效召回中，不能销毁留样');
    check(r.qty === sample.balance && others === 0, `到期销毁须一次销毁全部余额 ${sample.balance} kg`);
    check(r.reason, '请填写销毁依据');
  }
  return sample;
}

// Downstream use of a batch: anything recorded as made from it, consumed or shipped (genealogy edges).
export function batchExposure(s, root) {
  const seen = new Set([root]);
  let changed = true;
  while (changed) {
    changed = false;
    for (const e of s.genealogy || [])
      if (seen.has(e.from) && !seen.has(e.to)) {
        seen.add(e.to);
        changed = true;
      }
  }
  const downstream = (s.batches || [])
    .filter(b => b.id !== root && seen.has(b.id))
    .map(b => ({batch: b.id, item: b.item, location: b.location, qty: quantity(b.qty)}));
  const sold = (s.moves || [])
    .filter(m => m.type === '销售出库' && seen.has(m.batch))
    .map(m => ({
      document: m.document,
      batch: m.batch,
      qty: quantity(-m.qty),
      customer: s.docs?.[m.document]?.fields?.['客户'] || ''
    }));
  return {
    used: (s.genealogy || []).some(e => e.from === root),
    downstream,
    sold,
    soldQty: quantity(sold.reduce((n, row) => n + row.qty, 0)),
    inStock: quantity(downstream.reduce((n, row) => n + row.qty, 0))
  };
}

// F-SAMPLE-N05 (QC, merged): a re-test QC derived from a retained-sample retrieval hands its new conclusion back.
export function recordRetestResult(s, qc, user) {
  const r = (s.sampleRequests || []).find(x => x.id === qc.sampleRequest);
  if (!r || r.status !== '复检中') return;
  const b = (s.batches || []).find(row => row.id === r.batch);
  r.result = {
    qc: qc.id,
    quality: qc.quality,
    reportVersion: Number(qc.inspectionResult?.reportVersion || b?.reportVersion),
    externalId: qc.inspectionResult?.externalId || '',
    previousQuality: r.snapshot.batchQuality,
    previousVersion: r.snapshot.batchReportVersion,
    previousInspection: r.snapshot.batchInspection,
    executedBy: user.id,
    date: qc.date
  };
  r.status = '改判影响待确认';
  r.version++;
}

export function sampleAction(state, action, payload, user, modules) {
  const s = copy(state);
  const on = payload.date || s.accessDate || '2026-09-30';
  let r, detail;
  if (action === 'request') {
    const sample = findSample(s, payload.sample, payload.org);
    check(sample, '留样记录不存在');
    user = requireAccess(s, user, 'create', {org: sample.org, batch: sample.batch}, 'SAMPLE');
    check(user.role === '经办员', '留样调取或销毁申请由取样员（经办员）提交');
    check(text(payload.requestId), '缺少本次申请标识');
    check(sampleRequestTypes.includes(payload.type), '请选择申请类型');
    const content = {
      sample: sample.id,
      type: payload.type,
      qty: quantity(payload.qty || 0),
      originalInspection: text(payload.originalInspection),
      objection: text(payload.objection),
      contractRef: text(payload.contractRef),
      reason: text(payload.reason),
      date: on
    };
    const fingerprint = JSON.stringify(content),
      prior = s.sampleRequests.find(x => x.requestId === payload.requestId);
    if (prior) {
      check(prior.fingerprint === fingerprint && prior.maker === user.id, '同一留样申请标识对应不同内容');
      return state;
    }
    check(
      payload.version === undefined || payload.version === sample.version,
      '留样台账已被其他窗口更新，请刷新后重新核对余额'
    );
    const b = s.batches.find(row => row.id === sample.batch);
    const round = retest(content.type)
      ? s.sampleRequests.filter(x => x.sample === sample.id && x.org === sample.org && retest(x.type) && x.execution)
          .length + 1
      : null;
    r = {
      id: nextId(s, 'SAMPLEREQ'),
      requestId: payload.requestId,
      fingerprint,
      ...content,
      org: sample.org,
      batch: sample.batch,
      item: sample.item,
      round,
      status: '待审核',
      maker: user.id,
      version: 1,
      snapshot: {
        sampleVersion: sample.version,
        balance: sample.balance,
        reserved: sample.reserved,
        batchQuality: b?.quality || '',
        batchInspection: b?.inspection || '',
        batchReportVersion: Number(b?.reportVersion) || null
      },
      history: []
    };
    validateSampleRequest(s, r, 'request', on);
    s.sampleRequests.push(r);
    detail = r.id + ' · ' + r.type + ' ' + r.qty + ' kg';
  } else {
    r = s.sampleRequests.find(x => x.id === payload.id);
    check(r, '留样申请不存在');
    const sample = findSample(s, r.sample, r.org);
    if (['approve', 'reject'].includes(action)) {
      user = requireAccess(s, user, 'approve', {org: r.org, batch: r.batch}, 'SAMPLE');
      check(user.role === '审核员' && user.id !== r.maker, '留样申请须由不同于申请人的质量负责人（审核员）审批');
      if (r.approval && r.approval.requestId === payload.requestId) {
        check(
          r.approval.by === user.id &&
            r.approval.decision === (action === 'approve' ? '批准' : '驳回') &&
            r.approval.reason === text(payload.reason),
          '同一审批标识对应不同内容'
        );
        return state;
      }
      check(text(payload.requestId), '缺少本次审批标识');
      check(r.status === '待审核', '申请不在待审核状态');
      check(payload.version === undefined || payload.version === r.version, '申请已被其他窗口更新，请刷新后重试');
      if (action === 'reject') {
        check(text(payload.reason), '请填写驳回原因');
        r.status = '已退回';
      } else {
        validateSampleRequest(s, r, 'approve', on);
        sample.reserved = quantity(sample.reserved + r.qty);
        sample.version++;
        r.status = '已批准';
      }
      r.approval = {
        requestId: payload.requestId,
        decision: action === 'approve' ? '批准' : '驳回',
        by: user.id,
        date: on,
        reason: text(payload.reason)
      };
    } else if (action === 'execute') {
      user = requireAccess(s, user, 'execute', {org: r.org, batch: r.batch}, 'SAMPLE');
      check(user.role === '执行员', '留样调取或销毁由执行员办理');
      if (r.execution && r.execution.requestId === payload.requestId) {
        check(
          r.execution.by === user.id && r.execution.evidence === text(payload.evidence),
          '同一执行标识对应不同内容'
        );
        return state;
      }
      check(text(payload.requestId), '缺少本次执行标识');
      check(r.status === '已批准', '申请尚未批准或已办理');
      notApprover(r.approval?.by, user);
      validateSampleRequest(s, r, 'execute', on);
      check(text(payload.evidence), retest(r.type) ? '请填写调取交接证据' : '请填写销毁证据');
      sample.reserved = quantity(sample.reserved - r.qty);
      sample.balance = quantity(sample.balance - r.qty);
      sample.version++;
      r.execution = {requestId: payload.requestId, by: user.id, date: on, evidence: text(payload.evidence)};
      if (retest(r.type)) {
        const parent = s.docs[sample.document];
        check(parent, '留样登记单不存在');
        const qc = derived(s, modules, parent, 'QC', {
          批次: r.batch,
          检验类型: r.type === '仲裁调取' ? '仲裁' : '复检',
          样品编号: sample.id,
          留样编号: sample.id
        });
        qc.sampleRequest = r.id;
        qc.originalInspection = r.originalInspection;
        r.qc = qc.id;
        r.status = '复检中';
        sample.events.push({type: r.type, qty: r.qty, date: on, request: r.id, qc: qc.id});
      } else {
        sample.status = '已销毁';
        r.status = '已销毁';
        sample.events.push({type: '到期销毁', qty: r.qty, date: on, request: r.id});
      }
    } else if (action === 'withdraw' || action === 'cancel') {
      user = requireAccess(s, user, 'save', {org: r.org, batch: r.batch}, 'SAMPLE');
      check(user.id === r.maker, '仅申请人可撤回或撤销未执行的留样申请');
      check(text(payload.reason), '请填写撤回或撤销原因');
      if (action === 'withdraw') {
        check(r.status === '待审核', '只有待审核的申请可以撤回');
        r.status = '已撤回';
      } else {
        check(r.status === '已批准' && !r.execution, '只有已批准未执行的申请可以撤销');
        sample.reserved = quantity(sample.reserved - r.qty);
        sample.version++;
        r.status = '已撤销';
      }
      r.cancelReason = text(payload.reason);
    } else if (action === 'confirmImpact') {
      user = requireAccess(s, user, 'approve', {org: r.org, batch: r.batch}, 'SAMPLE');
      check(user.role === '审核员', '改判影响由质量负责人（审核员）确认');
      const content = {
        decision: text(payload.decision),
        reason: text(payload.reason),
        valueNote: text(payload.valueNote),
        valueRefs: (payload.valueRefs || []).map(text).filter(Boolean)
      };
      const fingerprint = JSON.stringify(content);
      if (r.impact && r.impact.requestId === payload.requestId) {
        check(r.impact.fingerprint === fingerprint && r.impact.by === user.id, '同一改判影响确认标识对应不同内容');
        return state;
      }
      check(text(payload.requestId), '缺少本次确认标识');
      check(r.status === '改判影响待确认' && r.result, '复检结论尚未形成或已确认');
      check(user.id !== r.result.executedBy, '复检检验单的执行人不能确认本次改判影响');
      const b = s.batches.find(row => row.id === r.batch);
      check(
        b && b.inspection === r.result.qc && Number(b.reportVersion) === r.result.reportVersion,
        '批次报告已被更高版本覆盖，请按当前版本重新评估改判影响'
      );
      check(['交追溯召回', '归档'].includes(content.decision), '请选择交追溯召回或归档');
      check(content.reason, '请填写改判影响评估依据');
      check(content.valueNote, '请填写价值净差处理说明（引用已有处置或损失单据，或说明无价值净差）');
      for (const ref of content.valueRefs) {
        const doc = s.docs[ref];
        check(
          doc && ['MRB', 'LOSS'].includes(doc.code) && doc.fields?.['批次'] === r.batch && doc.status !== '已取消',
          '价值引用须为本批次已有的质量处置或损失单据：' + ref
        );
      }
      const exposure = batchExposure(s, r.batch),
        failed = r.result.quality === '不合格',
        expected = failed && exposure.used ? '交追溯召回' : '归档';
      check(
        content.decision === expected,
        failed && exposure.used
          ? '复检结论不合格且下游已使用，须交追溯召回'
          : failed
            ? '复检不合格但下游未使用，已由检验派生不合格处置；请归档'
            : '复检结论合格，无需交追溯召回；请归档'
      );
      if (expected === '交追溯召回') {
        const parent = s.docs[sample.document];
        const trace = derived(
          s,
          modules,
          parent,
          'TRACE',
          {批次: r.batch, 新报告版本: r.result.reportVersion, 改判原因: content.reason},
          []
        );
        trace.retestSource = r.result.qc;
        trace.sampleRequest = r.id;
        r.trace = trace.id;
      }
      r.impact = {
        requestId: payload.requestId,
        fingerprint,
        ...content,
        exposure: copy(exposure),
        by: user.id,
        date: on
      };
      const handedOver = expected === '交追溯召回';
      r.status = handedOver ? '已交追溯' : '已归档';
    } else throw Error('不支持的留样操作');
    r.version++;
    detail = r.id + ' · ' + r.status;
  }
  r.history.push({action, user: user.id, status: r.status, date: on});
  audit(
    s,
    s.retainedSamples.find(x => x.id === r.sample && x.org === r.org)?.document,
    user,
    {
      request: '提交留样申请',
      approve: '批准留样申请',
      reject: '驳回留样申请',
      execute: '执行留样调取或销毁',
      withdraw: '撤回留样申请',
      cancel: '撤销已批准留样申请',
      confirmImpact: '确认改判影响'
    }[action],
    detail
  );
  s.revision++;
  return s;
}
