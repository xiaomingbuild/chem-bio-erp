// G-GAP-60 field consumption (F-CLOSE-N07, F-WIP-N01/N02, F-CREDIT-N02): values that the flow fixes upstream or that
// the system computes are written by the system at submission instead of being typed on the form, so the reviewer sees
// the values the rules actually use.
import {requireThat as check} from './core.mjs';
import {closingChecks, closeCostVersions} from './ledger.mjs';
import {samePartnerReference} from './partner-identity.mjs';

export const CLOSE_SNAPSHOT_NOTE =
  '「成本版本」与检查明细由系统在提交时按本期成本对象和结账检查生成，只读；执行关账时仍实时重算检查，并核对成本版本未在送审后变化。';
export const WIP_TRIAL_NOTE =
  '在制数量、组分与分别完工程度来自已接收的独立生产实盘，只读；提交时冻结材料和加工成本分摊，金额变化须重新审核，已完成结果保留在原版本。';
export const CREDIT_GUARANTEE_NOTE =
  '「保障方式」取自所选销售订单的结算方式，只读；严格款到与信用保障由销售订单发货前自动检查。到账金额、分配金额在批准后能否由执行岗位调整待企业确认（P-FIN-08），当前按执行登记值办理，送审值保留在审批记录中。';

// F-CLOSE-N07: 成本版本 and the check lines are the system snapshot taken when the closing document is submitted.
export function prepareCloseSubmission(s, d) {
  const period = d.fields['期间'],
    versions = closeCostVersions(s, {period, org: d.org});
  d.closeCostVersions = versions;
  d.fields['成本版本'] = versions.length
    ? versions.map(v => v.order + '：' + (v.run ? v.run + ' 第' + v.version + '版' : '尚未确认')).join('；')
    : '本期无成本对象';
  d.lines = closingChecks(s, {period, org: d.org}).map((r, i) => ({
    id: 'L' + (i + 1),
    name: r.name,
    result: r.status + '：' + r.detail
  }));
}
// F-CREDIT-N02/N03: the allocation target is a valid order of the same customer before review, not first at execution.
export function validateCreditTarget(s, d) {
  const so = s.docs[d.fields['订单']];
  check(so?.code === 'SO', '请选择预收分配的销售订单');
  check(
    so.org === d.org && samePartnerReference(so, d, {leftName: so.fields['客户'], rightName: d.fields['客户']}),
    '预收分配订单须为同一组织、同一客户的销售订单'
  );
  check(!['已取消', '已作废'].includes(so.status), '预收分配订单已取消或作废，请改选有效订单');
  check(d.fields['币种'], '请填写到账币种');
  check(d.fields['币种'] === (so.fields['币种'] || 'CNY'), '到账币种与销售订单币种不一致，不能自动换汇分配');
  check(d.fields['币种'] === 'CNY', '非本位币到账缺少批准的本位币折算依据，不能登记或自动换汇');
  return so;
}
// F-CREDIT-N06: 保障方式 shows the order's settlement terms, which reserve()/refreshOrderGuarantee enforce.
export function prepareCreditSubmission(s, d) {
  const so = validateCreditTarget(s, d);
  d.fields['保障方式'] = so.fields['结算方式'] || '未约定结算方式';
}
// F-WIP-N01/N02: the cost lines, 本期投入 and 完工数量 are the submitted trial result (d.costReview), not typed figures.
export function recordWipTrial(s, d) {
  const run = (s.costRuns || []).find(r => r.id === d.costReview?.run);
  if (!run) return;
  const r = run.result,
    input = (r.material + r.expense + r.lineValue) / 100,
    order = s.docs[r.order];
  d.fields['本期投入'] = input;
  d.fields['完工数量'] = r.completed;
  delete d.fields['期初成本'];
  d.fields['在制数量'] = r.wip;
  d.fields['材料完工程度'] = r.materialCompletion;
  d.fields['加工完工程度'] = r.processingCompletion;
  d.lines = r.components
    ? r.componentValues.map((c, i) => ({
        id: 'L' + (i + 1),
        object: order?.legacyKey || r.order,
        component: c.id,
        process: c.process,
        materialLot: c.materialLot,
        input: (c.materialAmount + c.processingAmount) / 100,
        completed: 0,
        equivalent: c.processingCompletion,
        wip: c.actual,
        materialCompletion: c.materialCompletion,
        processingCompletion: c.processingCompletion,
        materialAmount: c.materialAmount / 100,
        processingAmount: c.processingAmount / 100,
        materialBasis: c.materialBasis,
        processingBasis: c.processingBasis
      }))
    : [
        {
          id: 'L1',
          object: order?.legacyKey || r.order,
          input,
          completed: r.completed,
          wip: r.wip,
          equivalent: r.processingCompletion
        }
      ];
}
