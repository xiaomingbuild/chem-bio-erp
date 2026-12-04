import {hasProductionRouteContract, requireProductionRoute} from './production-route.mjs';
import {copy, requireThat as check, notApprover} from './core.mjs';
import {requireAccess} from './authorization.mjs';
import {ruleAt, physicalQuantity} from './configuration.mjs';
import {routeForRecipeTemplate} from './production.mjs';
import {registerTrialBatches, convertTrialBatch} from './trial-batch.mjs'; // WP-FIX CLOSE-qa11-config-2 (U16, Q05/Q06)

const trialPlanId = (document, version) => `RPLAN-${document}-V${version}`;
const initialAgreement = 'RAGR-2026-0001';
const stageRule = (s, d) => ruleAt(s, 'researchStage', 'default', d.date, d.org);
const planStatus = status =>
  status === '已完成' || status === '已批准'
    ? '已批准'
    : status === '待审核'
      ? '待审核'
      : status === '已退回'
        ? '已退回'
        : '草稿';

const editing = d => ['草稿', '已退回'].includes(d.status);
const researchAgreementSeed = s => ({
  id: initialAgreement,
  number: 'TECH-2026-01',
  name: '技术合作协议2026-01',
  version: 1,
  org: s.organization,
  project: '生物多糖A工艺优化',
  product: '生物多糖A',
  party: '江南生物材料有限公司',
  status: '有效',
  effective: '2026-01-01',
  expires: '2027-12-31',
  evidence: '原型演练协议档案；正式权属及期限须核对原件',
  maker: 'u5',
  reviewer: 'u2',
  history: []
});

// Demo data only: the demo research agreement is registered when the demo state is generated. A stored state
// never receives it on load or through a command (WP-FIX STATE-01).
export function seedResearch(s) {
  if (!s.researchAgreements.some(r => r.id === initialAgreement)) s.researchAgreements.push(researchAgreementSeed(s));
  return initializeResearch(s);
}

// Links research drafts and returned projects to their versioned agreement, stage and plan records.
// Submitted, approved and completed projects keep their stored fields; no business value is filled in
// (WP-FIX STATE-01). Records missing from older saves are added by migrateResearchRecords on load.
export function initializeResearch(s) {
  for (const d of Object.values(s.docs || {}).filter(r => r.code === 'RD' && editing(r) && r.fields)) {
    const matches = s.researchAgreements.filter(
      r =>
        r.name === d.fields['权属协议'] &&
        r.org === d.org &&
        r.project === d.fields['项目'] &&
        r.product === d.fields['产品']
    );
    if (matches.length === 1) d.fields['权属协议'] = matches[0].id;
    const rule = stageRule(s, d),
      stages = rule?.content.stages || [];
    const byName = stages.find(x => x.name === d.fields['阶段']);
    if (!d.researchStage && byName) d.researchStage = {code: byName.code, rule: rule.id, history: []};
    if (!d.researchStage && d.status === '草稿' && !d.fields['阶段'] && stages[0])
      d.researchStage = {code: stages[0].code, rule: rule.id, history: []};
    if (d.researchStage && !d.fields['阶段'])
      d.fields['阶段'] = stages.find(x => x.code === d.researchStage.code)?.name || '';
    let plans = s.researchPlans.filter(r => r.project === d.id);
    if (!plans.length) {
      s.researchPlans.push({
        id: trialPlanId(d.id, 1),
        project: d.id,
        org: d.org,
        number: 'V1',
        version: 1,
        status: planStatus(d.status),
        previous: null,
        reason: '项目初始试验方案',
        snapshot: {fields: copy(d.fields), lines: copy(d.lines)},
        maker: d.maker,
        reviewer: d.reviewer || null,
        history: []
      });
      plans = s.researchPlans.filter(r => r.project === d.id);
    }
    if (d.fields['试验版本'] === 'V1' || !d.fields['试验版本'])
      d.fields['试验版本'] = plans.find(r => r.version === 1)?.id || d.fields['试验版本'];
  }
  return s;
}

// Load migration for saves made before research records were versioned: adds the linked plan, trial and
// transfer records that a submitted or completed project lacks, from its approved snapshot, without changing
// the project itself. Drafts are left to initializeResearch. Returns the projects and transfers it linked, for the audit entry.
export function migrateResearchRecords(s) {
  const linked = [];
  for (const transfer of s.researchTransfers || []) {
    if (transfer.trial && s.researchTrials.some(run => run.id === transfer.trial)) continue;
    if (!transfer.trial)
      transfer.trial = `RRUN-${transfer.project}-${s.researchPlans.find(p => p.id === transfer.plan)?.number || 'V1'}`;
    if (!s.researchTrials.some(run => run.id === transfer.trial))
      s.researchTrials.push({
        id: transfer.trial,
        project: transfer.project,
        org: transfer.org,
        plan: transfer.plan,
        date: transfer.trialSnapshot?.date || transfer.created,
        status: '已完成',
        maker: transfer.maker || s.docs[transfer.project]?.maker,
        executor: s.docs[transfer.project]?.executor || '',
        planSnapshot: copy(transfer.planSnapshot),
        actualLines: copy(transfer.trialSnapshot?.lines || []),
        packet: transfer.packet,
        agreement: copy(transfer.agreement),
        stage: copy(transfer.stage),
        transfer: transfer.id,
        revision: 1,
        history: [{action: '历史试验承接', source: transfer.project}]
      });
    linked.push(transfer.id);
  }
  for (const d of Object.values(s.docs || {}).filter(r => r.code === 'RD' && r.fields)) {
    if (editing(d)) continue; // drafts are linked by initializeResearch when a command next acts on them
    const approved = d.snapshot || {fields: d.fields, lines: d.lines};
    if (!s.researchPlans.some(r => r.project === d.id)) {
      s.researchPlans.push({
        id: trialPlanId(d.id, 1),
        project: d.id,
        org: d.org,
        number: 'V1',
        version: 1,
        status: planStatus(d.status),
        previous: null,
        reason: '旧存档项目方案承接',
        snapshot: {fields: copy(approved.fields), lines: copy(approved.lines)},
        maker: d.maker,
        reviewer: d.reviewer || null,
        history: [{action: '旧存档承接', document: d.id, version: d.version}]
      });
      linked.push(d.id);
    }
    const approvedPlan = s.researchPlans.find(
      r =>
        r.project === d.id &&
        r.status === '已批准' &&
        (r.id === d.fields['试验版本'] || r.number === d.fields['试验版本'])
    );
    if (d.status === '已批准' && approvedPlan && !s.researchTrials.some(r => r.plan === approvedPlan.id)) {
      s.researchTrials.push({
        id: `RRUN-${d.id}-${approvedPlan.number}`,
        project: d.id,
        org: d.org,
        plan: approvedPlan.id,
        date: d.date,
        status: '待执行',
        maker: d.maker,
        executor: '',
        planSnapshot: copy(approvedPlan.snapshot),
        actualLines: copy(approved.lines),
        packet: '',
        agreement: copy(d.researchSnapshot?.agreement || null),
        stage: copy(d.researchSnapshot?.stage || null),
        transfer: null,
        revision: 0,
        history: [{action: '试验方案已批准', source: d.id}]
      });
      if (!linked.includes(d.id)) linked.push(d.id);
    }
  }
  return linked;
}
export function researchAgreementChoices(s, d) {
  return (s.researchAgreements || []).filter(
    r =>
      r.org === d.org &&
      (r.status === '有效' || (r.status === '已停用' && r.ended > d.date)) &&
      r.effective <= d.date &&
      (!r.expires || r.expires >= d.date) &&
      (!r.project || r.project === d.fields['项目']) &&
      (!r.product || r.product === d.fields['产品'])
  );
}
export function researchPlanChoices(s, d) {
  return (s.researchPlans || []).filter(
    r => r.project === d.id && r.org === d.org && ['草稿', '已退回', '已批准'].includes(r.status)
  );
}
export function validateRecipeTransfer(s, d) {
  check(d.code === 'REC' && d.sourceTransfer, '配方必须承接已批准技术转移记录');
  const transfer = s.researchTransfers?.find(r => r.id === d.sourceTransfer),
    project = s.docs[transfer?.project];
  check(
    transfer?.status === '已批准' && project?.code === 'RD' && transfer.recipe === d.id,
    '来源技术转移未批准或配方承接关系无效'
  );
  check(
    d.org === transfer.org && d.source === project.id && d.fields['产品'] === project.fields['产品'],
    '配方组织、项目及产品必须与技术转移一致'
  );
  check(d.recipeVersion === d.fields['配方版本'], '配方版本号由来源建版确定，不得直接改写');
  check(
    d.sourcePlan === transfer.plan &&
      d.sourceTrial === transfer.trial &&
      d.sourceSnapshot?.plan === transfer.plan &&
      d.sourceSnapshot?.trial === transfer.trial,
    '配方方案、试验与技术转移快照不一致'
  );
  check(routeForRecipeTemplate(d.fields['路线模板']), '配方路线模板须选择有效生产路线');
  check(Number(d.fields['基准产量']) > 0 && Number.isFinite(Number(d.fields['基准产量'])), '配方基准产量须大于零');
  check(Number(d.fields['容差']) >= 0 && Number.isFinite(Number(d.fields['容差'])), '配方容差不得为负');
  check(Number(d.fields['回用比例']) >= 0 && Number(d.fields['回用比例']) <= 1, '配方回用比例须在 0 至 1 之间');
  check(
    d.lines.length > 0 &&
      d.lines.every(
        line =>
          Number(line.qty) > 0 && Number.isFinite(Number(line.qty)) && Number(line.loss) >= 0 && Number(line.loss) < 100
      ),
    '配方组成用量须大于零，损耗率须在 0 至 100% 之间'
  );
  check(
    d.lines.every(line => ['kg', 't', 'g', '袋'].includes(line.unit)),
    '配方组成须填写有效计量单位'
  );
  for (const line of d.lines) physicalQuantity(line, s, d.date, d.org);
  return transfer;
}
export function capturePlanRecipe(s, d) {
  check(d.code === 'PLAN', '仅生产计划引用商业配方');
  const plannedRoute = hasProductionRouteContract(s, d)
    ? requireProductionRoute(s, d)
    : routeForRecipeTemplate(d.fields['生产路线']);
  check(plannedRoute, '请选择有效生产路线');
  if (!plannedRoute.needsEquipment)
    check(
      !d.fields['设备'] && !d.fields['开始时间'] && !d.fields['结束时间'],
      '当前生产路线无需设备预约，请清除原设备及占用时间'
    );
  if (d.legacyRecipeBaseline && !hasProductionRouteContract(s, d)) {
    check(
      d.id === d.legacyRecipeBaseline.plan && d.recipeSnapshot?.source === '期初已核对配方基线',
      '期初配方基线仅适用于原始演示工单'
    );
    check(
      routeForRecipeTemplate(d.recipeSnapshot.fields['路线模板'])?.key === d.fields['生产路线'],
      '期初配方路线与生产路线不一致'
    );
    return d.recipeSnapshot;
  }
  const id = d.fields['配方版本'],
    recipe = s.docs[id],
    published = s.published?.find(r => r.code === 'REC' && r.source === id && r.status === '有效');
  check(
    recipe?.status === '已完成' &&
      published &&
      recipe.org === d.org &&
      recipe.date <= d.date &&
      published.fields['产品'] === d.fields['产品'],
    '生产计划须选择当前组织、产品和日期适用的已发布配方'
  );
  const recipeRoute = published.routeSnapshot?.definition || routeForRecipeTemplate(published.fields['路线模板']);
  check(
    recipeRoute && recipeRoute.key === d.fields['生产路线'],
    '生产路线与已发布配方路线不一致；须选择适用配方或受控修订路线'
  );
  check(d.fields['路线模板'] === published.fields['路线模板'], '计划路线模板须承接已发布配方版本');
  const baseline = Number(published.fields['基准产量']),
    planned = Number(d.fields['计划数量']);
  check(
    Number.isFinite(baseline) && baseline > 0 && Number.isFinite(planned) && planned > 0,
    '配方基准产量和计划数量均须大于零'
  );
  check(
    published.lines.every(line => ['kg', 't', 'g', '袋'].includes(line.unit)) &&
      d.lines.every(line => ['kg', 't', 'g', '袋'].includes(line.unit)),
    '配方和计划领料须填写有效计量单位'
  );
  const recipeTotals = new Map();
  for (const line of published.lines)
    recipeTotals.set(
      line.item,
      (recipeTotals.get(line.item) || 0) + physicalQuantity(line, s, recipe.date, recipe.org)
    );
  const planTotals = new Map();
  for (const line of d.lines)
    planTotals.set(line.item, (planTotals.get(line.item) || 0) + physicalQuantity(line, s, d.date, d.org));
  check(
    recipeTotals.size > 0 &&
      planTotals.size === recipeTotals.size &&
      [...planTotals].every(
        ([item, qty]) =>
          recipeTotals.has(item) &&
          Number.isFinite(qty) &&
          qty > 0 &&
          Math.abs(qty - (recipeTotals.get(item) * planned) / baseline) < 0.000001
      ),
    '计划领料数量须按已发布配方基准产量等比例计算；偏差须先走配方修订与批准'
  );
  d.recipeSnapshot = {
    source: id,
    version: recipe.recipeVersion || recipe.fields['配方版本'],
    transfer: recipe.sourceTransfer,
    plan: recipe.sourcePlan,
    trial: recipe.sourceTrial,
    fields: copy(published.fields),
    lines: copy(published.lines),
    ...(published.routeSnapshot ? {routeSnapshot: copy(published.routeSnapshot)} : {})
  };
  return d.recipeSnapshot;
}
const validDate = value =>
  /^\d{4}-\d{2}-\d{2}$/.test(String(value || '')) &&
  !Number.isNaN(Date.parse(value)) &&
  new Date(value).toISOString().slice(0, 10) === value;
export function validateResearchReferences(s, d) {
  if (d.code !== 'RD') return null;
  const mode = d.fields['研发方式'];
  check(['合作研发', '自主研发'].includes(mode), '请选择研发方式');
  const agreementId = d.fields['权属协议'];
  check(mode !== '合作研发' || agreementId, '合作研发须关联有效权属协议');
  const agreement = agreementId ? s.researchAgreements.find(r => r.id === agreementId) : null;
  if (agreementId)
    check(
      agreement && researchAgreementChoices(s, d).some(r => r.id === agreementId),
      '权属协议不在当前项目、产品、日期及组织的有效范围内，请重新选择'
    );
  const rule = stageRule(s, d),
    stage = rule?.content.stages.find(x => x.code === d.researchStage?.code);
  check(rule && stage && d.fields['阶段'] === stage.name, '研发阶段须由生效推进规则确定，不能自由填写或跳选');
  const plan = s.researchPlans.find(r => r.id === d.fields['试验版本']);
  check(plan && plan.project === d.id && plan.org === d.org, '试验方案版本须引用当前项目的真实版本记录');
  return {agreement, plan, rule, stage};
}
export function captureResearchSubmission(s, d) {
  const refs = validateResearchReferences(s, d);
  check(['草稿', '已退回'].includes(refs.plan.status), '当前试验方案版本不可再次提交；请创建修订版本');
  refs.plan.snapshot = {fields: copy(d.fields), lines: copy(d.lines)};
  refs.plan.status = '待审核';
  refs.plan.history.push({action: '提交', document: d.id, version: d.version});
  d.researchSnapshot = {
    mode: d.fields['研发方式'],
    stage: {code: refs.stage.code, name: refs.stage.name, rule: refs.rule.id, ruleVersion: refs.rule.version},
    agreement: refs.agreement
      ? {
          id: refs.agreement.id,
          number: refs.agreement.number,
          name: refs.agreement.name,
          version: refs.agreement.version,
          evidence: refs.agreement.evidence
        }
      : null,
    plan: {id: refs.plan.id, number: refs.plan.number, version: refs.plan.version}
  };
}
export function recordResearchReview(s, d, approved, user) {
  if (d.code !== 'RD') return;
  const plan = s.researchPlans.find(r => r.id === d.researchSnapshot?.plan.id);
  check(plan, '试验方案版本记录不存在');
  plan.status = approved ? '已批准' : '已退回';
  plan.reviewer = user.id;
  plan.history.push({action: approved ? '批准' : '驳回', document: d.id, version: d.version, user: user.id});
  if (approved && !s.researchTrials.some(r => r.plan === plan.id))
    s.researchTrials.push({
      id: `RRUN-${d.id}-${plan.number}`,
      project: d.id,
      org: d.org,
      plan: plan.id,
      date: d.date,
      status: '待执行',
      maker: d.maker,
      executor: '',
      planSnapshot: copy(plan.snapshot),
      actualLines: copy(d.lines),
      packet: '',
      agreement: copy(d.researchSnapshot?.agreement || null),
      stage: copy(d.researchSnapshot?.stage || null),
      transfer: null,
      revision: 0,
      history: [{action: '试验方案已批准', user: user.id}]
    });
}
export function startResearchTransfer(s, d) {
  const refs = validateResearchReferences(s, d),
    snapshot = d.researchSnapshot;
  check(
    snapshot && refs.plan.id === snapshot.plan.id && refs.plan.status === '已批准',
    '试验方案未经批准，不得启动技术转移'
  );
  check(
    JSON.stringify(refs.plan.snapshot?.lines) === JSON.stringify(d.snapshot?.lines),
    '试验记录与批准的方案快照不一致'
  );
  check(
    d.lines.every(
      line => String(line.result || '').trim() && !['待分析', '待确认'].includes(String(line.result).trim())
    ),
    '试验结论尚未确认，不能进入技术转移评审'
  );
  check(d.fields['转移包']?.trim(), '请登记技术转移资料包');
  check(
    !s.researchTransfers.some(r => r.project === d.id && r.plan === refs.plan.id),
    '该项目与试验方案已有技术转移评审记录'
  );
  const trialId = `RRUN-${d.id}-${refs.plan.number}`;
  const transfer = {
    id: `RTR-${d.id}-${refs.plan.number}`,
    org: d.org,
    project: d.id,
    plan: refs.plan.id,
    trial: trialId,
    agreement: snapshot.agreement,
    stage: snapshot.stage,
    packet: d.fields['转移包'],
    planSnapshot: copy(refs.plan.snapshot),
    trialSnapshot: {fields: copy(d.fields), lines: copy(d.lines), date: d.date, version: d.version},
    maker: d.maker,
    status: '待质量评审',
    reviews: [],
    created: d.date
  };
  const existing = s.researchTrials.find(r => r.id === trialId);
  if (existing) {
    check(existing.status === '待执行', '初次试验执行状态无效');
    Object.assign(existing, {
      status: '已完成',
      executor: d.executor || '',
      actualLines: copy(d.lines),
      packet: d.fields['转移包'],
      transfer: transfer.id,
      revision: existing.revision + 1
    });
    existing.history.push({action: '完成初次试验', source: d.id});
  } else
    s.researchTrials.push({
      id: trialId,
      project: d.id,
      org: d.org,
      plan: refs.plan.id,
      date: d.date,
      status: '已完成',
      maker: d.maker,
      executor: d.executor || '',
      planSnapshot: copy(refs.plan.snapshot),
      actualLines: copy(d.lines),
      packet: d.fields['转移包'],
      agreement: copy(snapshot.agreement),
      stage: copy(snapshot.stage),
      transfer: transfer.id,
      revision: 1,
      history: [{action: '完成初次试验', source: d.id}]
    });
  s.researchTransfers.push(transfer);
  registerTrialBatches(
    s,
    s.researchTrials.find(r => r.id === trialId)
  ); // WP-FIX CLOSE-qa11-config-2: the trial output becomes trial batches
  return transfer;
}
export function researchAction(state, action, payload, user) {
  const s = copy(state);
  initializeResearch(s);
  if (action === 'startTrialRun') {
    const project = s.docs[payload.project],
      plan = s.researchPlans.find(r => r.id === payload.plan);
    check(
      project?.code === 'RD' &&
        project.status === '已完成' &&
        plan?.project === project.id &&
        plan.org === project.org &&
        plan.status === '已批准',
      '须引用同项目已批准方案和已完成的项目试验'
    );
    user = requireAccess(s, user, 'create', project, 'RD');
    check(user.role === '经办员', '需要研发方案编制权限');
    check(!s.researchTrials.some(r => r.plan === plan.id), '此方案已有试验执行记录');
    const date = payload.date || s.accessDate || project.date;
    check(validDate(date) && date >= project.date, '试验日期须有效且不早于项目业务日期');
    const agreement = payload.agreement ? s.researchAgreements.find(r => r.id === payload.agreement) : null;
    if (project.fields['研发方式'] === '合作研发')
      check(
        agreement && researchAgreementChoices(s, {...project, date}).some(r => r.id === agreement.id),
        '本次试验须选择当前有效的适用权属协议'
      );
    else
      check(
        !payload.agreement ||
          (agreement && researchAgreementChoices(s, {...project, date}).some(r => r.id === agreement.id)),
        '本次试验协议不适用'
      );
    const id = `RRUN-${project.id}-${plan.number}`;
    const stageRuleRecord = stageRule(s, {...project, date}),
      stage = stageRuleRecord?.content.stages.find(x => x.code === project.researchStage?.code);
    check(stageRuleRecord && stage, '当前日期没有适用研发阶段规则');
    const run = {
      id,
      project: project.id,
      org: project.org,
      plan: plan.id,
      date,
      status: '待执行',
      maker: user.id,
      executor: '',
      planSnapshot: copy(plan.snapshot),
      actualLines: plan.snapshot.lines.map(l => ({...l, result: '待分析', deviation: ''})),
      packet: '',
      agreement: agreement
        ? {
            id: agreement.id,
            number: agreement.number,
            name: agreement.name,
            version: agreement.version,
            evidence: agreement.evidence
          }
        : null,
      stage: {code: stage.code, name: stage.name, rule: stageRuleRecord.id, ruleVersion: stageRuleRecord.version},
      transfer: null,
      revision: 0,
      history: [{action: '建立试验', user: user.id, plan: plan.id, date}]
    };
    s.researchTrials.push(run);
    s.revision++;
    return {s, id};
  }
  if (['saveTrialRun', 'executeTrialRun'].includes(action)) {
    const run = s.researchTrials.find(r => r.id === payload.id);
    check(run, '试验执行记录不存在');
    if (action === 'executeTrialRun' && run.status === '已完成') return {s, id: run.transfer};
    check(run.status === '待执行', '只有待执行试验可修改');
    const project = s.docs[run.project],
      plan = s.researchPlans.find(r => r.id === run.plan);
    check(project?.code === 'RD' && plan?.status === '已批准' && plan.project === project.id, '试验来源方案已失效');
    user = requireAccess(s, user, 'execute', project, 'RD');
    check(user.role === '执行员', '需要研发试验执行岗位');
    notApprover(plan.reviewer, user);
    if (action === 'saveTrialRun') {
      check(payload.revision === run.revision, '试验记录已在其他窗口变化');
      const rows = payload.lines;
      check(Array.isArray(rows) && rows.length === run.planSnapshot.lines.length, '实际试验行必须与批准方案逐行对应');
      for (const planned of run.planSnapshot.lines) {
        const actual = rows.find(r => r.id === planned.id);
        check(
          actual &&
            Number.isFinite(Number(actual.input)) &&
            Number(actual.input) >= 0 &&
            Number.isFinite(Number(actual.output)) &&
            Number(actual.output) >= 0,
          '实际投入产出须与方案行对应且非负'
        );
      }
      run.actualLines = run.planSnapshot.lines.map(planned => {
        const actual = rows.find(r => r.id === planned.id);
        return {
          ...planned,
          input: Number(actual.input),
          output: Number(actual.output),
          result: actual.result || '',
          deviation: actual.deviation || ''
        };
      });
      run.packet = payload.packet || '';
      run.executor = user.id;
      run.revision++;
      run.history.push({action: '保存实际试验', user: user.id, revision: run.revision});
      s.revision++;
      return {s, id: run.id};
    }
    check(run.packet.trim(), '请登记技术转移资料包');
    for (const planned of run.planSnapshot.lines) {
      const actual = run.actualLines.find(r => r.id === planned.id);
      check(
        actual && String(actual.result || '').trim() && !['待分析', '待确认'].includes(String(actual.result).trim()),
        '试验结论尚未确认'
      );
      if (Number(actual.input) !== Number(planned.input) || Number(actual.output) !== Number(planned.output))
        check(actual.deviation?.trim(), '试验投入或产出偏离批准方案，请登记偏差与处理依据');
    }
    check(
      !s.researchTransfers.some(r => r.project === run.project && r.plan === run.plan),
      '该试验方案已有技术转移评审记录'
    );
    const transfer = {
      id: `RTR-${run.project}-${plan.number}`,
      org: run.org,
      project: run.project,
      plan: run.plan,
      trial: run.id,
      agreement: copy(run.agreement),
      stage: copy(run.stage),
      packet: run.packet,
      planSnapshot: copy(run.planSnapshot),
      trialSnapshot: {
        fields: copy(project.fields),
        lines: copy(run.actualLines),
        date: run.date,
        version: run.revision
      },
      maker: run.maker,
      status: '待质量评审',
      reviews: [],
      created: run.date
    };
    s.researchTransfers.push(transfer);
    run.transfer = transfer.id;
    run.status = '已完成';
    run.executor = user.id;
    run.history.push({action: '完成试验并发起技术转移', user: user.id, transfer: transfer.id});
    registerTrialBatches(s, run);
    s.revision++;
    return {s, id: transfer.id}; // WP-FIX CLOSE-qa11-config-2
  }
  if (action === 'planRevise') {
    const project = s.docs[payload.project],
      prior = s.researchPlans.find(r => r.id === payload.previous);
    check(
      project?.code === 'RD' && prior?.project === project.id && prior.status === '已批准',
      '只能从同项目已批准方案创建修订版本'
    );
    check(
      !s.researchPlans.some(r => r.project === project.id && r.version > prior.version),
      '请从项目最新方案版本继续修订，不得并行创建分叉版本'
    );
    user = requireAccess(s, user, 'create', project, 'RD');
    check(user.role === '经办员', '需要研发方案编制权限');
    check(payload.reason?.trim(), '请说明方案修订原因');
    const version = Math.max(...s.researchPlans.filter(r => r.project === project.id).map(r => r.version)) + 1,
      id = trialPlanId(project.id, version);
    const snapshot = copy(prior.snapshot);
    snapshot.lines = snapshot.lines.map(line => ({...line, result: '待分析', deviation: ''}));
    s.researchPlans.push({
      id,
      project: project.id,
      org: project.org,
      number: 'V' + version,
      version,
      status: '草稿',
      previous: prior.id,
      reason: payload.reason,
      snapshot,
      maker: user.id,
      reviewer: null,
      history: [{action: '创建修订', user: user.id, from: prior.id, reason: payload.reason}]
    });
    s.revision++;
    return {s, id};
  }
  if (['planSave', 'planSubmit', 'planApprove', 'planReject'].includes(action)) {
    const plan = s.researchPlans.find(r => r.id === payload.id);
    check(plan, '试验方案版本不存在');
    const project = s.docs[plan.project];
    check(project?.code === 'RD', '方案所属项目不存在');
    const permission =
      action === 'planApprove' || action === 'planReject' ? 'approve' : action === 'planSubmit' ? 'submit' : 'save';
    user = requireAccess(s, user, permission, project, 'RD');
    if (action === 'planSave') {
      check(plan.maker === user.id && ['草稿', '已退回'].includes(plan.status), '只有起草人可编辑修订草稿');
      check(
        payload.editRevision === undefined || payload.editRevision === (plan.editRevision || 0),
        '方案版本已在其他窗口变化'
      );
      const lines = payload.lines || plan.snapshot.lines;
      check(
        Array.isArray(lines) &&
          lines.length > 0 &&
          lines.every(
            l =>
              l.name?.trim() &&
              Number.isFinite(Number(l.input)) &&
              Number(l.input) >= 0 &&
              Number.isFinite(Number(l.output)) &&
              Number(l.output) >= 0
          ),
        '方案须有完整试验项目与非负计划数量'
      );
      plan.snapshot = {
        ...plan.snapshot,
        lines: lines.map((line, index) => ({
          ...(plan.snapshot.lines.find(old => old.id === line.id) || {
            id: line.id || `trial-${index + 1}`,
            result: '待分析',
            deviation: ''
          }),
          name: line.name,
          input: Number(line.input),
          output: Number(line.output)
        }))
      };
      plan.reason = payload.reason || plan.reason;
      plan.editRevision = (plan.editRevision || 0) + 1;
    } else if (action === 'planSubmit') {
      check(plan.maker === user.id && ['草稿', '已退回'].includes(plan.status), '只有起草人可提交修订方案');
      check(plan.reason?.trim() && plan.snapshot.lines.length > 0, '请先完善修订内容与依据');
      plan.status = '待审核';
    } else {
      check(
        user.role === '审核员' && user.id !== plan.maker && plan.status === '待审核',
        '修订方案须由独立审核岗位处理'
      );
      if (action === 'planReject') check(payload.reason?.trim(), '请填写驳回原因');
      plan.status = action === 'planApprove' ? '已批准' : '已退回';
      plan.reviewer = user.id;
    }
    plan.history.push({action, user: user.id, reason: payload.reason || ''});
    s.revision++;
    return {s, id: plan.id};
  }
  if (action === 'advanceStage') {
    const d = s.docs[payload.project];
    check(d?.code === 'RD' && d.status === '已完成', '研发项目须完成当前试验后推进阶段');
    user = requireAccess(s, user, 'execute', d, 'RD');
    check(user.role === '执行员', '需要研发阶段办理权限');
    const rule = stageRule(s, d),
      current = rule?.content.stages.find(x => x.code === d.researchStage?.code),
      next = rule?.content.stages.find(x => x.code === current?.next);
    check(current && next && payload.target === next.code, '只能按当前生效规则推进到相邻阶段');
    check(payload.evidence?.trim(), '阶段推进须登记准入依据');
    if (next.code === 'transfer') {
      const latest = s.researchPlans
        .filter(r => r.project === d.id && r.status === '已批准')
        .sort((a, b) => b.version - a.version)[0];
      check(
        latest && s.researchTransfers.some(r => r.project === d.id && r.plan === latest.id && r.status === '已批准'),
        '最新方案的技术转移评审未全部通过，不能进入技术转移阶段'
      );
    }
    d.researchStage.history.push({
      from: current.code,
      to: next.code,
      rule: rule.id,
      evidence: payload.evidence,
      user: user.id,
      date: payload.date || s.accessDate || d.date
    });
    d.researchStage.code = next.code;
    d.researchStage.rule = rule.id;
    d.fields['阶段'] = next.name;
    d.version++;
    s.revision++;
    return {s, id: d.id};
  }
  if (action === 'convertTrialBatch') {
    // WP-FIX CLOSE-qa11-config-2 (U16): trial batch → commercial use, by the published rule
    const run = s.researchTrials.find(r => (r.trialBatches || []).some(b => b.id === payload.id));
    check(run, '试验批不存在');
    user = requireAccess(s, user, 'approve', s.docs[run.project] || run, 'RD');
    const batch = convertTrialBatch(s, payload, user, payload.date || s.accessDate || '2026-09-30');
    s.revision++;
    return {s, id: batch.id};
  }
  if (action === 'reviewTransfer') {
    const transfer = s.researchTransfers.find(r => r.id === payload.id);
    check(transfer, '技术转移评审不存在');
    const steps = [
      ['待质量评审', '审核员', 'approve', '质量评审', '待生产评审'],
      ['待生产评审', '执行员', 'execute', '生产与设备评审', '待财务评审'],
      ['待财务评审', '记账员', 'post', '研发费用与转化依据评审', '已批准']
    ];
    const step = steps.find(row => row[0] === transfer.status);
    check(step, '该技术转移包已结束当前评审');
    user = requireAccess(s, user, step[2], transfer, 'RD');
    check(user.role === step[1], '当前岗位不负责' + step[3]);
    check(payload.evidence?.trim(), '请登记' + step[3] + '依据');
    check(['通过', '退回'].includes(payload.decision), '请选择通过或退回');
    transfer.reviews.push({
      step: step[3],
      decision: payload.decision,
      evidence: payload.evidence,
      user: user.id,
      at: payload.date || s.accessDate || '2026-09-30'
    });
    transfer.status = payload.decision === '通过' ? step[4] : '已退回';
    s.revision++;
    return {s, id: transfer.id};
  }
  if (action === 'resubmitTransfer') {
    const transfer = s.researchTransfers.find(r => r.id === payload.id);
    check(transfer && transfer.status === '已退回', '只能补正被退回的技术转移包');
    user = requireAccess(s, user, 'submit', transfer, 'RD');
    check(user.id === (transfer.maker || s.docs[transfer.project]?.maker), '仅项目编制人可补正并重提技术转移包');
    check(payload.packet?.trim() && payload.reason?.trim(), '请完善转移包及补正依据');
    transfer.packet = payload.packet;
    transfer.status = '待质量评审';
    transfer.reviews.push({
      step: '补正重提',
      decision: '重提',
      evidence: payload.reason,
      user: user.id,
      at: payload.date || s.accessDate || '2026-09-30'
    });
    s.revision++;
    return {s, id: transfer.id};
  }
  if (action === 'agreementDraft') {
    user = requireAccess(s, user, 'create', {org: s.organization}, 'RD');
    check(['经办员', '系统管理员'].includes(user.role), '当前岗位不能登记协议');
    const prior = s.researchAgreements.find(r => r.id === payload.previous),
      number = payload.number || prior?.number;
    check(
      number?.trim() && payload.name?.trim() && payload.party?.trim() && payload.evidence?.trim(),
      '协议编号、名称、主体和原件依据必填'
    );
    if (prior)
      check(
        prior.org === s.organization && prior.number === number && prior.status === '有效',
        '协议修订必须引用本组织同编号的有效上一版本'
      );
    check(
      validDate(payload.effective || s.accessDate || '2026-09-30') && (!payload.expires || validDate(payload.expires)),
      '协议日期须为有效的 YYYY-MM-DD 日期'
    );
    check(!payload.expires || payload.expires >= payload.effective, '协议到期日期不得早于生效日期');
    const existing = s.researchAgreements.filter(r => r.number === number && r.org === s.organization);
    const version = Math.max(0, ...existing.map(r => r.version)) + 1,
      id = `RAGR-${number}-V${version}`;
    if (existing.length)
      check(
        prior &&
          prior.org === s.organization &&
          prior.number === number &&
          prior.status === '有效' &&
          prior.version === version - 1,
        '同编号协议新版本须从当前有效版本创建修订'
      );
    check(!s.researchAgreements.some(r => r.id === id), '协议版本已存在');
    s.researchAgreements.push({
      id,
      number,
      name: payload.name,
      party: payload.party,
      project: payload.project || '',
      product: payload.product || '',
      org: s.organization,
      version,
      previous: prior?.id || null,
      status: '草稿',
      effective: payload.effective || s.accessDate || '2026-09-30',
      expires: payload.expires || '',
      evidence: payload.evidence,
      maker: user.id,
      history: [{action: '登记', user: user.id}]
    });
    s.revision++;
    return {s, id};
  }
  const agreement = s.researchAgreements.find(r => r.id === payload.id);
  check(agreement, '协议版本不存在');
  if (action === 'agreementSave') {
    user = requireAccess(s, user, 'save', agreement, 'RD');
    check(agreement.maker === user.id && ['草稿', '已退回'].includes(agreement.status), '仅登记人可修改协议草稿');
    check(payload.name?.trim() && payload.party?.trim() && payload.evidence?.trim(), '协议名称、主体和原件依据必填');
    check(
      validDate(payload.effective) &&
        (!payload.expires || validDate(payload.expires)) &&
        (!payload.expires || payload.expires >= payload.effective),
      '协议生效和到期日期无效'
    );
    for (const key of ['name', 'party', 'project', 'product', 'effective', 'expires', 'evidence'])
      agreement[key] = payload[key] || '';
  } else if (action === 'agreementSubmit') {
    user = requireAccess(s, user, 'submit', agreement, 'RD');
    check(agreement.maker === user.id && ['草稿', '已退回'].includes(agreement.status), '仅登记人可提交协议');
    check(!agreement.expires || agreement.expires >= agreement.effective, '协议失效日不得早于生效日');
    agreement.status = '待审核';
  } else if (action === 'agreementApprove') {
    user = requireAccess(s, user, 'approve', agreement, 'RD');
    check(
      user.role === '审核员' && user.id !== agreement.maker && agreement.status === '待审核',
      '协议须由独立审核岗位批准'
    );
    agreement.status = '有效';
    agreement.reviewer = user.id;
  } else if (action === 'agreementReject') {
    user = requireAccess(s, user, 'approve', agreement, 'RD');
    check(
      user.role === '审核员' && user.id !== agreement.maker && agreement.status === '待审核' && payload.reason?.trim(),
      '协议驳回须独立审核岗位填写依据'
    );
    agreement.status = '已退回';
    agreement.reviewer = user.id;
  } else if (action === 'agreementRetire') {
    user = requireAccess(s, user, 'config', agreement, 'RD');
    check(
      user.role === '系统管理员' && agreement.status === '有效' && payload.reason?.trim(),
      '停用协议须管理员填写依据'
    );
    const ended = payload.date || s.accessDate || '2026-09-30';
    check(validDate(ended) && ended >= agreement.effective, '协议停用日期无效');
    agreement.status = '已停用';
    agreement.ended = ended;
  } else throw Error('不支持的研发协议操作');
  agreement.history.push({action, user: user.id, reason: payload.reason || ''});
  s.revision++;
  return {s, id: agreement.id};
}
