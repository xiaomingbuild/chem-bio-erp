import {markComplianceContract} from '../domain/compliance-configuration.mjs';
import {decidePreUnload} from '../domain/pre-unload.mjs';
import {reviewSourcing} from '../domain/sourcing.mjs';
import {contractOrderPatch, validateOrderContract} from '../domain/contracts.mjs';
import {orderChildren, orderEffectiveDate} from '../domain/order-balance.mjs';
import {validDate} from '../domain/core.mjs';
import {requirePartnerTradeScope} from '../domain/partner-trade-scope.mjs';
import {copyPartnerReference} from '../domain/partner-identity.mjs';
// Existing command branches, moved without business-rule changes. Early state returns preserve replay semantics.
export function handlePermitUnload(context, services) {
  const {d, s, type, user, values} = context;
  const {ensure, refreshPurchaseSource, remaining} = services;

  ensure(d.code === 'QC' && user.role === '审核员', '卸货许可须由检验复核岗位办理');
  const {receipt} = decidePreUnload(s, d, user, {
    allow: type === 'permitUnload',
    qty: values.qty,
    reason: values.reason,
    requestId: values.requestId
  });
  if (type === 'rejectUnload') {
    const po = s.docs[receipt.source];
    if (
      po?.code === 'PO' &&
      ['已批准', '已完成'].includes(po.status) &&
      remaining(s, po).some(line => line.remaining > 0)
    ) {
      po.status = '已批准';
      po.execution = '部分转单';
      po.version++;
    }
    if (po?.code === 'PO') refreshPurchaseSource(s, po);
  }
  d.result = type === 'permitUnload' ? '已签发卸货许可，等待现场实收' : '已拒收；未产生实收、库存或暂估';
}

export function handleReviewSourcing(context, services) {
  const {d, user, values} = context;

  reviewSourcing(d, values, user);
}

export function handleSendPO(context, services) {
  const {d, m, s, type, user, values} = context;
  const {
    clone,
    ensure,
    ensureNotApprover,
    headers,
    log,
    makeDoc,
    orderSnapshotMatches,
    releaseCancelledSources,
    users
  } = services;

  ensure(d.code === 'PO' && user.role === '执行员', '采购订单供方交接需要采购执行岗位');
  ensureNotApprover(d, user);
  ensure(d.status === '已批准', '只有已批准的采购订单可以发送或登记供方确认');
  validateOrderContract(s, d);
  requirePartnerTradeScope(s, d, values.handoffDate);
  ensure(orderSnapshotMatches(d), '订单内容已偏离批准版本，不能发送或登记供方确认');
  const earliest = [
    orderEffectiveDate(s, d),
    type === 'confirmPO' ? d.orderDispatch?.sentOn || d.date : d.date,
    d.orderDispatch?.confirmation?.confirmedOn || d.date
  ]
    .sort()
    .at(-1);
  const handoffDate = validDate(values.handoffDate || [s.accessDate || d.date, earliest].sort().at(-1));
  ensure(handoffDate >= earliest, '交接日期不能早于订单变更、发送或前次回复日期');
  if (type === 'sendPO') {
    ensure(!d.orderDispatch, '已发送的采购订单不能重复发送');
    d.orderDispatch = {
      status: '待供方确认',
      sentVersion: d.version,
      sentBy: user.id,
      sentOn: handoffDate,
      channel: '原型模拟渠道（未连接外部系统）'
    };
    d.result = '批准版本已模拟发送，等待登记供方确认';
  } else {
    ensure(['待供方确认', '供方差异待处理'].includes(d.orderDispatch?.status), '请先发送批准版本，再登记供方确认');
    const confirmedDate = validDate(values.confirmedDate || '');
    const approvedLines = d.snapshot?.lines || d.lines,
      confirmedQuantities = {};
    for (const line of approvedLines) {
      const qty = Number(values.quantities?.[line.id]);
      ensure(Number.isFinite(qty) && qty >= 0, `请填写供方确认数量：${line.item}`);
      confirmedQuantities[line.id] = qty;
    }
    const declined = Object.values(confirmedQuantities).every(qty => qty === 0);
    const sameQuantities = approvedLines.every(line => confirmedQuantities[line.id] === Number(line.qty));
    const sameDate = confirmedDate === String(d.snapshot?.fields?.['承诺交期'] || '');
    if ((declined || !sameQuantities || !sameDate) && !String(values.reason || '').trim())
      ensure(false, '供方拒绝或确认信息与批准版本不一致，请填写回复依据');
    if (d.orderDispatch.confirmation) {
      ensure(String(values.reason || '').trim(), '补充供方回复须说明更正依据');
      (d.orderDispatch.previousReplies ||= []).push(clone(d.orderDispatch.confirmation));
    }
    d.orderDispatch.confirmation = {
      confirmedBy: user.id,
      confirmedOn: handoffDate,
      confirmedDate,
      quantities: clone(confirmedQuantities),
      reason: String(values.reason || '').trim(),
      result: declined ? '拒绝供货' : sameQuantities && sameDate ? '一致' : '存在差异'
    };
    if ((declined || !sameQuantities || !sameDate) && orderChildren(s, d).length) {
      d.orderDispatch.status = '供方差异待处理';
      d.result =
        '已有收货任务，保留原订单及履约占用。请经办人申请数量与交期变更或终止未转数量；供方更正回复时可登记补充依据。';
    } else if (declined) {
      d.status = '已取消';
      d.cancelReason = '供方拒绝本订单；保留原批准版本与回复证据';
      releaseCancelledSources(s, d);
      d.orderDispatch.status = '供方拒绝';
      d.result = '供方拒绝供货；原订单已关闭，请按采购询价重新发起。';
    } else if (sameQuantities && sameDate) {
      d.orderDispatch.status = '供方已确认';
      d.result = '供方已确认批准数量与交期，可承接到货计划';
    } else {
      d.status = '已取消';
      d.cancelReason = '供方确认与批准版本不一致；保留本版本并发起新版本';
      d.orderDispatch.status = '需修订';
      releaseCancelledSources(s, d);
      let revisionError = '';
      try {
        const patch = contractOrderPatch(s, d.fields['合同版本'], 'PO', d.date, confirmedQuantities),
          maker = users.find(person => person.id === d.maker) || users[0],
          revision = makeDoc(s, m, maker, true, d.date);
        revision.org = d.org;
        revision.date = d.date;
        revision.source = d.fields['合同版本'];
        revision.revisionOf = d.id;
        revision.sourceSnapshot = {
          previousOrder: d.id,
          previousVersion: clone(d.snapshot),
          supplierConfirmation: clone(d.orderDispatch.confirmation)
        };
        revision.fields = {...headers(m), ...clone(d.fields), ...patch.fields, '承诺交期': confirmedDate};
        revision.lines = patch.lines;
        revision.contractTerms = patch.contractTerms;
        if (d.sourcingOrigin) {
          revision.source = d.sourcingOrigin.request;
          revision.fields['请购来源'] = d.sourcingOrigin.request;
          revision.sourceLines = patch.lines.map(line => ({
            source: d.sourcingOrigin.request,
            line: line.sourceLine,
            qty: line.qty
          }));
          revision.sourcingOrigin = {...clone(d.sourcingOrigin), allocation: clone(patch.lines)};
        }
        copyPartnerReference(d, revision);
        s.docs[revision.id] = revision;
        markComplianceContract(s, revision, user);
        d.orderDispatch.revisionId = revision.id;
        d.orderDispatch.status = '已建立修订草稿';
        log(s, revision, user, '承接供方差异修订订单', d.id + ' → ' + revision.id);
      } catch (error) {
        revisionError = error.message;
        d.orderDispatch.status = '待补充合同版本';
        d.orderDispatch.revisionError = revisionError;
      }
      d.result = d.orderDispatch.revisionId
        ? `供方差异已登记，修订订单草稿 ${d.orderDispatch.revisionId} 已建立`
        : s.docs[d.source]?.code === 'PR'
          ? `供方差异已登记；原订单已关闭，请购余额已恢复，请按供方确认重新生成订单（${revisionError}）`
          : `供方差异已登记，但当前合同不能承接该数量或交期：${revisionError}`;
    }
  }
}
