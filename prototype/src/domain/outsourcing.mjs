import {routeForPlan, productionRouteForValidation, hasProductionRouteContract} from './production-route.mjs';
// F-OUT-N01/N03: an outsourcing task names the process it sends out and its process basis, and its trustee holds a valid
// outsourcing qualification. Whether the enterprise outsources at all, and which licence types qualify, are pending
// (F-OUT 头注「实际委外业务待企业确认」): the prototype has no default trustee; a qualification counts only when the
// supplier admission (F-SUP) records it with the scope 「委外：工序」 and a validity date.
import {requireThat as check} from './core.mjs';
import {inactiveMaster} from './master-references.mjs';
import {productionRoutes} from './production-route-templates.mjs';
import {samePartnerReference} from './partner-identity.mjs';

export const outsourcingScope = process => '委外：' + process;
export const outsourcingProcesses = () => [...new Set(productionRoutes.flatMap(route => route.steps))];
export function validateOutsourcingTask(s, d, on = d.date) {
  const x = d.fields || {},
    trustee = String(x['受托方'] || '').trim(),
    process = String(x['委外工序'] || '').trim();
  check(process, '请选择委外工序');
  check(String(x['工艺依据'] || '').trim(), '请填写工艺依据（工单配方版本或已发布工艺文件）');
  const order = String(x['工单'] || '').trim();
  let route = null;
  if (order) {
    const plan = s.docs[order];
    check(
      plan?.code === 'PLAN' && ['已批准', '已完成'].includes(plan.status) && plan.org === d.org,
      '关联工单须为本组织已批准或已下达的生产计划'
    );
    route = hasProductionRouteContract(s, d) ? productionRouteForValidation(s, d) : routeForPlan(plan);
    check(
      route?.steps.includes(process),
      `委外工序「${process}」不属于工单 ${order} 的生产路线「${plan.fields['生产路线'] || '未定'}」`
    );
  } else check(outsourcingProcesses().includes(process), `委外工序「${process}」不是已建模的生产工序`);
  check(trustee, '请选择受托方（原型不预设受托方）');
  const partner = inactiveMaster(s, 'BP', '主体名称', trustee, d.org, '供应商', d.partnerId);
  check(!partner, `受托方 ${trustee} 的客商档案已于 ${partner?.deactivatedOn} 停用，不能委托加工`);
  const stopped = inactiveMaster(s, 'SUP', '供应商', trustee, d.org, undefined, d.partnerId);
  check(!stopped, `受托方 ${trustee} 的供应商准入已于 ${stopped?.deactivatedOn} 停用，不能委托加工`);
  const frozen = d.trusteeSnapshot;
  const admissions = (s.published || []).filter(
    p =>
      p.code === 'SUP' &&
      (!p.org || p.org === d.org) &&
      samePartnerReference(p, d, {leftName: p.fields?.['供应商'], rightName: trustee}) &&
      p.status !== '停用'
  );
  const admission = frozen ? admissions.find(row => row.source === frozen.admission) : admissions.at(-1);
  check(
    admission,
    frozen
      ? `受托方 ${trustee} 的送审资格来源 ${frozen.admission} 已被替换或撤销，须退回重新送审`
      : `受托方 ${trustee} 没有有效的供应商准入记录，不能委托加工`
  );
  const scope = outsourcingScope(process);
  const rows = (admission.lines || []).filter(
    line => String(line.scope || '').trim() === scope && String(line.number || '').trim()
  );
  check(
    rows.length,
    `受托方 ${trustee} 的准入资质未覆盖「${scope}」；委外资格类型待企业确认，须先在供应商准入中登记该适用范围的资质编号与有效期`
  );
  const eligible = frozen ? rows.filter(line => line.number === frozen.qualification) : rows;
  check(
    eligible.length,
    !frozen
      ? `受托方 ${trustee} 的准入资质未覆盖「${scope}」`
      : `受托方 ${trustee} 的送审资格 ${frozen.qualification} 已被替换或撤销，须退回重新送审`
  );
  const valid = eligible
    .filter(line => String(line.valid || '') >= on)
    .sort((a, b) => String(a.valid).localeCompare(String(b.valid)));
  check(
    valid.length,
    frozen
      ? `受托方 ${trustee} 的送审资格 ${frozen.qualification} 已于 ${rows
          .map(line => line.valid)
          .sort()
          .at(-1)} 到期，须退回重新送审`
      : `受托方 ${trustee} 的「${scope}」资质已于 ${rows
          .map(line => line.valid)
          .sort()
          .at(-1)} 到期，补齐资格后按原单重试`
  );
  const qualification = valid.at(-1);
  const result = {
    trustee,
    partnerId: d.partnerId || admission.partnerId || null,
    admission: admission.source,
    qualification: qualification.number,
    name: qualification.name || '',
    valid: qualification.valid,
    scope,
    process,
    order,
    route: route?.key || '',
    checkedOn: on
  };
  if (frozen) {
    const identity = value =>
      Object.fromEntries(
        [
          'trustee',
          'partnerId',
          'admission',
          'qualification',
          'name',
          'valid',
          'scope',
          'process',
          'order',
          'route'
        ].map(key => [key, value[key]])
      );
    check(
      JSON.stringify(identity(result)) === JSON.stringify(identity(frozen)),
      '受托方资格来源、编号或有效期已偏离送审版本，须退回重新送审'
    );
  }
  return result;
}
