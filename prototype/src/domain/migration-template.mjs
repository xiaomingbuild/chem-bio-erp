// WP-FIX MIG-01 (§14.2 数据迁移与上线准备; enterprise item Q12, decision §7.1 of 2026-10-17).
// The opening import accepts four more kinds of rows — master data and configuration, strains and seeds, in-flight
// purchase orders and in-flight sales orders — with the structure §14.2 lists. How the enterprise exports, maps and signs
// them is its migration template, a configuration record per kind (migrationTemplate). Until the template is confirmed,
// a job carrying such rows cannot be submitted, approved or committed; a confirmed template still stops at commit because
// the import execution for these kinds is not implemented (Q12). Such a job also needs a rollback plan that states which
// events were already executed outside (shipment, payment, …) and how each is handled, because restoring a database
// does not undo them.
import {copy, requireThat as check, quantity, validDate, audit} from './core.mjs';
import {requireAccess} from './authorization.mjs';
import {enterpriseParameter} from './enterprise-parameters.mjs';
import {resolvePartnerReference} from './partner-identity.mjs';
import {configurationTypes} from './configuration.mjs';
import {migrationKinds, migrationStructure, text, titles} from './migration-structure.mjs';
export {
  migrationKinds,
  migrationColumns,
  migrationStructure,
  validateMigrationTemplate,
  simMigrationTemplates
} from './migration-structure.mjs';

export const rollbackExternalEvents = ['发货', '付款', '收款', '开票', '银行指令', '对外申报', '委外发料'];

export function normalizeMigrationRow(s, job, raw) {
  const r = {kind: text(raw.kind), key: text(raw.key), org: job.org},
    errors = [],
    fail = (field, message) => errors.push({field, message});
  const need = key => {
    const v = text(raw[key]);
    if (!v) fail(key, '请填写' + titles[key]);
    r[key] = v;
    return v;
  };
  const amount = (key, integer = false) => {
    const v = Number(raw[key]);
    if (
      !text(raw[key]) ||
      !Number.isFinite(v) ||
      v < 0 ||
      (integer ? !/^\d+$/.test(text(raw[key])) : !/^\d+(?:\.\d{1,6})?$/.test(text(raw[key])))
    ) {
      fail(key, titles[key] + (integer ? '须为正整数' : '须为非负数，最多6位小数'));
      r[key] = 0;
      return 0;
    }
    r[key] = integer ? v : quantity(v);
    return r[key];
  };
  const date = key => {
    try {
      r[key] = validDate(raw[key]);
    } catch (e) {
      fail(key, e.message);
    }
  };
  if (!r.key) fail('key', '请填写原系统明细号');
  const structure = migrationStructure[r.kind];
  for (const key of structure.optional) if (text(raw[key])) r[key] = text(raw[key]);
  if (r.kind === '主数据与配置') {
    need('signOff');
    need('configKey');
    if (!configurationTypes.some(t => t.key === need('configType'))) fail('configType', '配置类型不存在');
    if (amount('configVersion', true) < 1) fail('configVersion', '配置版本须为正整数');
    date('effective');
    if (r.effective && r.effective > job.cutoff) fail('effective', '迁入配置的生效日期不能晚于期初截止日');
    try {
      const content = JSON.parse(need('content'));
      check(content && typeof content === 'object' && !Array.isArray(content), '');
      r.content = content;
    } catch {
      fail('content', '配置内容须为 JSON 对象');
    }
  }
  if (r.kind === '菌种与种子') {
    need('item');
    need('tube');
    need('unit');
    need('strainStatus');
    need('reason');
    date('expires');
    amount('qty');
    if (amount('generation', true) < 1) fail('generation', '代次须为正整数');
    if (r.parentTube && r.parentTube === r.tube) fail('parentTube', '父管号不能是本管号');
  }
  if (['在途采购', '在途销售'].includes(r.kind)) {
    const party = r.kind === '在途采购' ? 'supplier' : 'customer',
      role = r.kind === '在途采购' ? '供应商' : '客户';
    need('document');
    need('item');
    need('unit');
    need('contractVersion');
    date('date');
    if (r.date && r.date > job.cutoff) fail('date', '原单日期不能晚于期初截止日');
    const ordered = amount('orderedQty'),
      executed = amount('executedQty'),
      remaining = amount('remainingQty');
    if (executed > ordered) fail('executedQty', '已执行数量不能超过订单数量');
    if (quantity(ordered - executed) !== remaining) fail('remainingQty', '剩余数量须等于订单数量减已执行数量');
    if (!(remaining > 0)) fail('remainingQty', '进行中业务须有剩余数量；已执行完毕的订单不作为在途迁移');
    if (need(party))
      try {
        const reference = resolvePartnerReference(s, {org: job.org, name: r[party], role});
        Object.assign(r, {
          partnerId: reference.partnerId,
          partnerRole: reference.role,
          partnerRoleVersion: reference.roleVersion,
          partnerNameSnapshot: reference.nameSnapshot,
          creditCodeSnapshot: reference.creditCodeSnapshot
        });
      } catch (e) {
        fail(party, e.message);
      }
  }
  return {row: r, errors};
}

const jobKinds = job => [
  ...new Set((job.lines || []).map(row => text(row.kind)).filter(kind => migrationKinds.includes(kind)))
];
// Checks shown with the import validation: one per migration kind in the job, plus the rollback plan.
export function migrationChecks(s, job) {
  const kinds = jobKinds(job),
    results = [];
  for (const kind of kinds) {
    const found = enterpriseParameter(s, 'migrationTemplate', kind, job.cutoff, job.org),
      rule = found?.rule || found?.record;
    const message = !found
      ? `期初迁移类型「${kind}」没有企业迁移模板（配置类型 migrationTemplate，编码 ${kind}；Q12），不能提交、批准或导入`
      : found.pending
        ? `期初迁移类型「${kind}」的企业迁移模板待企业确认（Q12，配置 ${rule.id}），不能提交、批准或导入`
        : `期初迁移类型「${kind}」已按模板 ${rule.id} V${rule.version} 确认，导入执行尚未实现（Q12），不能提交、批准或导入`;
    results.push({key: '模板 ' + kind, ok: false, message});
  }
  if (kinds.length)
    results.push({
      key: '回退计划',
      ok: !!job.rollbackPlan,
      message: job.rollbackPlan
        ? '已登记回退计划 V' + job.rollbackPlan.version
        : '含主数据与配置、菌种或在途业务的迁移须先登记回退计划（§14.2：列明已对外执行的事件及处理方式，不能靠恢复数据库当作未发生）'
    });
  return results;
}
export function requireMigrationReadiness(s, job) {
  for (const c of migrationChecks(s, job)) check(c.ok, c.message);
}

export function validateRollbackPlan(plan) {
  check(plan && typeof plan === 'object', '请填写回退计划');
  check(
    Array.isArray(plan.externallyExecuted) && plan.externallyExecuted.length > 0,
    '回退计划须列明已对外执行的事件及其处理方式（§14.2：发货、付款等不能靠恢复数据库撤销）'
  );
  for (const row of plan.externallyExecuted) {
    check(
      rollbackExternalEvents.includes(row?.event),
      '已对外执行事件须从' + rollbackExternalEvents.join('、') + '中选择'
    );
    check(text(row.handling), `请填写「${row.event}」的处理方式`);
  }
  check(
    new Set(plan.externallyExecuted.map(row => row.event)).size === plan.externallyExecuted.length,
    '同一已对外执行事件只登记一次'
  );
  check(text(plan.restorePoint), '请填写恢复基点（切换截止时点与备份）');
  check(text(plan.owner), '请填写回退负责人或岗位');
  check(text(plan.evidence), '请填写回退计划依据');
  return {
    externallyExecuted: plan.externallyExecuted.map(row => ({event: row.event, handling: text(row.handling)})),
    restorePoint: text(plan.restorePoint),
    owner: text(plan.owner),
    evidence: text(plan.evidence)
  };
}
export function recordRollbackPlan(state, payload, user) {
  const s = copy(state),
    job = (s.importJobs || []).find(j => j.id === payload.id);
  check(job, '导入作业不存在');
  user = requireAccess(s, user, 'save', job, 'MIG');
  check(['系统管理员', '经办员'].includes(user.role), '需要导入经办权限');
  check(['草稿', '校验中', '校验失败', '已校验', '已驳回'].includes(job.status), '当前作业不能修改回退计划，须先退回');
  check(payload.version === undefined || payload.version === job.version, '导入作业已改变，请刷新后核对');
  const plan = validateRollbackPlan(payload.plan);
  job.rollbackPlan = {
    ...plan,
    version: (job.rollbackPlan?.version || 0) + 1,
    maker: user.id,
    recordedAt: new Date().toISOString()
  };
  job.status = '草稿';
  job.cursor = 0;
  job.rowResults = [];
  delete job.validation;
  job.version++;
  job.history.push({action: '登记回退计划', user: user.id, time: job.rollbackPlan.recordedAt, reason: plan.evidence});
  audit(s, job.id, user, '登记回退计划', job.number + ' · V' + job.rollbackPlan.version);
  s.revision++;
  return s;
}
