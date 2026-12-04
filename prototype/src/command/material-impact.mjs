import {requireAccess} from '../domain/authorization.mjs';
import {receiveMaterialImpactContract, refreshMaterialImpactContract} from '../domain/material-impact.mjs';

export function handleReceiveMaterialImpact(context, services) {
  const {state, s, d, user, values} = context,
    {ensure} = services;
  ensure(d.code === 'MD' && d.status === '已完成', '物料影响接收只适用于已完成发布版本');
  requireAccess(s, user, 'read', d, 'MD');
  const assessment = d.materialImpactAssessment;
  ensure(assessment?.source === d.id, '该物料发布版本没有影响清单');
  const plan = s.docs[values.object];
  const actor = requireAccess(s, user, 'execute', plan, 'PLAN');
  ensure(['经办员', '执行员'].includes(actor.role), '物料影响须由计划经办或执行岗位接收');
  const input = {
    ...values,
    publication: assessment.publication.fingerprint,
    expectedRevision: values.expectedRevision ?? assessment.revision,
    expectedDocumentVersion: values.expectedDocumentVersion ?? d.version,
    objectFingerprint:
      values.objectFingerprint ?? assessment.rows.find(row => row.object === values.object)?.fingerprint
  };
  const prior = assessment.requests.find(row => row.id === input.requestId);
  const next = receiveMaterialImpactContract(s, assessment, input, {...actor, org: d.org, objects: [plan.id]});
  if (prior) return state;
  d.materialImpactAssessment = next;
  d.result = `物料新版影响已由 ${actor.name || actor.id} 接收：${plan.id} · ${input.decision}`;
}

export function handleRefreshMaterialImpact(context, services) {
  const {s, d, user, values} = context,
    {ensure} = services;
  ensure(d.code === 'MD' && d.status === '已完成', '物料影响刷新只适用于已完成发布版本');
  const actor = requireAccess(s, user, 'read', d, 'MD');
  const assessment = d.materialImpactAssessment;
  ensure(assessment?.source === d.id, '该物料发布版本没有影响清单');
  ensure(['经办员', '执行员'].includes(actor.role), '物料影响须由计划经办或执行岗位刷新');
  for (const row of assessment.rows) requireAccess(s, actor, 'read', s.docs[row.object], 'PLAN');
  const next = refreshMaterialImpactContract(s, assessment, {
    expectedRevision: values.expectedRevision ?? assessment.revision,
    on: values.on || s.accessDate || assessment.on
  });
  d.materialImpactAssessment = next;
  d.result = '已按当前计划、工单与实物来源刷新物料新版影响';
}
