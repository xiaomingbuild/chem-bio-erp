import {requireAccess} from './authorization.mjs';
import {copy, requireThat as check, validDate, audit} from './core.mjs';
import {
  configurationFingerprint,
  resolveConfiguration,
  stableConfigurationValue as stable
} from './configuration-rules.mjs';
import {effectiveMaterialChoices} from './material-coding.mjs';
import {productionRoutes, routeForRecipeTemplate} from './production-route-templates.mjs';
import {physicalResourceKey, resourceFitObjects} from './resource-adaptation.mjs';
const codes = ['REC', 'PLAN', 'SEED', 'EXEC', 'FIN', 'OUT'];
const today = (s, d) => [s.accessDate, d.date].filter(Boolean).sort().at(-1);
export function hasProductionRouteContract(s, d) {
  return (
    d?.routeContractVersion === 1 || (s.events || []).some(e => e.document === d?.id && e.productionRouteContract === 1)
  );
}
export function markProductionRouteContract(s, d, user) {
  if (!codes.includes(d.code)) return;
  d.routeContractVersion = 1;
  const event = audit(s, d.id, user, '启用路线引用契约', '新业务须保存明确生产路线来源；旧单据不自动升级');
  event.code = d.code;
  event.org = d.org;
  event.productionRouteContract = 1;
}
export function productionRouteStrains(s, org) {
  return [...new Set((s.seedBank || []).filter(r => r.org === org).map(r => r.strain))];
}
export function validateProductionRoute(s, r) {
  check(r.contractVersion === 1, '生产路线须使用严格配置审核发布契约');
  const c = r.content || {},
    cap = productionRoutes.find(x => x.key === c.template);
  check(cap, '路线模板不属于已支持的执行能力');
  check(
    Array.isArray(c.steps) &&
      c.steps.length > 0 &&
      new Set(c.steps).size === c.steps.length &&
      c.steps.every(x => cap.steps.includes(x)),
    '工序须为所选模板已支持的非重复工序，不能为空'
  );
  const indexes = c.steps.map(x => cap.steps.indexOf(x));
  check(
    indexes.every((x, i) => !i || x > indexes[i - 1]),
    '工序顺序必须符合所选模板支持的先后顺序'
  );
  check(typeof c.needsSeed === 'boolean' && typeof c.needsEquipment === 'boolean', '请明确菌种和设备要求');
  check(!cap.needsSeed || c.needsSeed, '不得取消发酵模板必需的菌种要求');
  check(!cap.needsEquipment || c.needsEquipment, '不得取消模板必需的设备要求');
  check(c.needsSeed === cap.needsSeed, '未支持菌种能力的模板不能仅靠配置启用接种');
  check(c.needsEquipment === cap.needsEquipment, '模板设备能力不能仅靠配置改变');
  const products = effectiveMaterialChoices(s, {org: r.org, date: r.effective});
  check(
    Array.isArray(c.products) &&
      c.products.length > 0 &&
      new Set(c.products).size === c.products.length &&
      c.products.every(id => products.some(x => x.id === id)),
    '路线适用产品须引用本组织已发布物料身份'
  );
  check(
    Array.isArray(c.strains) &&
      new Set(c.strains).size === c.strains.length &&
      c.strains.every(x => productionRouteStrains(s, r.org).includes(x)),
    '菌株须引用本组织已有保藏资料'
  );
  check(
    c.needsSeed ? c.strains.length > 0 : c.strains.length === 0,
    '需菌种路线须明确允许菌株，非菌种路线不应设置菌株'
  );
  check(
    Array.isArray(c.resources) && c.resources.every(id => resourceFitObjects(s, r.org).some(x => x.value === id)),
    '路线设备范围须引用本组织已发布物理资源'
  );
  check(c.needsEquipment || c.resources.length === 0, '无需设备路线不能声明设备资源组');
  check(String(c.basis || '').trim(), '请填写路线工序及菌种设备要求依据');
  check(
    Object.keys(r.scope || {}).every(k => ['factory', 'product', 'contract'].includes(k)),
    '路线范围只接受明确工厂、产品或历史工单补证'
  );
  if (r.scope?.contract) {
    const old = s.docs[r.scope.contract];
    check(
      old?.code === 'PLAN' && !hasProductionRouteContract(s, old) && ['已批准', '已完成'].includes(old.status),
      '补证范围仅限真实历史已批准工单'
    );
    check(c.template === routeForRecipeTemplate(old.fields.生产路线)?.key, '补证不能改变原工单执行能力');
  }
  return true;
}
function product(s, d) {
  let choices = effectiveMaterialChoices(s, {org: d.org, date: d.date}).filter(x => x.name === d.fields?.产品);
  const ref = (d.materialReferences || []).find(r => r.line === 'product' && r.item === d.fields?.产品);
  const chosen = ref?.id || String(d.fields?.物料身份 ?? '').trim();
  if (choices.length > 1 && chosen) choices = choices.filter(x => x.id === chosen);
  /* WP-FIX MD-02 / AUD-1-master-org-integration-3: several identities per product; a plan names its own */ check(
    choices.length === 1,
    '路线产品缺少唯一的本组织已发布物料身份'
  );
  return choices[0];
}
function definition(source) {
  const c = source.content;
  return {
    key: c.template,
    steps: copy(c.steps),
    needsSeed: c.needsSeed,
    needsEquipment: c.needsEquipment,
    strains: copy(c.strains),
    resources: copy(c.resources)
  };
}
export function productionRouteChoices(s, d) {
  const keys = [
    ...new Set(
      (s.configuration || [])
        .filter(r => r.type === 'productionRoute' && r.org === d.org && r.status === '有效')
        .map(r => r.key)
    )
  ];
  let item;
  try {
    item = product(s, d);
  } catch {
    return [];
  }
  return keys.flatMap(key => {
    const result = resolveConfiguration(s, {
      type: 'productionRoute',
      key,
      org: d.org,
      date: d.date,
      factory: d.org,
      product: d.fields.产品
    });
    return result.ok && result.rule.content.products.includes(item.id) ? [{...result.rule, source: result.source}] : [];
  });
}
function verifySource(s, d, source) {
  const r = (s.configuration || []).find(x => x.id === source?.id && x.type === 'productionRoute' && x.org === d.org);
  check(r && r.status === '有效' && (!r.retiredAt || r.retiredAt > today(s, d)), '采用的生产路线已停用或失效');
  check(
    r.contractVersion === 1 &&
      r.approvedFingerprint === configurationFingerprint(r) &&
      r.publishedFingerprint === configurationFingerprint(r),
    '生产路线批准或发布指纹已失效'
  );
  check(
    source.version === r.version &&
      source.provenance === '批准发布版本' &&
      source.context?.type === 'productionRoute' &&
      source.context.key === r.key &&
      source.context.org === r.org,
    '生产路线来源版本或上下文元数据被改写'
  );
  check(
    Object.entries(r.scope || {}).every(([key, value]) => source.context[key] === value),
    '生产路线来源作用域上下文被改写'
  );
  validDate(source.context.date);
  check(source.context.date >= r.effective && (!r.ended || source.context.date < r.ended), '生产路线原引用日期不适用');
  check(
    configurationFingerprint(r) === source.fingerprint &&
      stable(source.content) === stable(r.content) &&
      stable(source.scope) === stable(r.scope || {}) &&
      stable(source.attachments) === stable(r.attachments || []) &&
      source.evidence === r.evidence,
    '生产路线内容、范围或批准依据已变化，须重新审核'
  );
  check(
    !(s.configuration || []).some(
      x =>
        x.type === 'productionRoute' && x.org === d.org && x.key === r.key && x.retiredAt && x.retiredAt <= today(s, d)
    ),
    '生产路线已强制停用，回填日期不能继续执行'
  );
  return source;
}
export function previewRecipeRoute(s, d) {
  check(d.code === 'REC', '配方才可选择生产路线');
  validDate(d.date);
  const selected = s.configuration.find(
    r => r.id === d.fields?.['路线版本'] && r.org === d.org && r.type === 'productionRoute'
  );
  check(selected, '请选择已发布生产路线版本');
  const result = resolveConfiguration(s, {
    type: 'productionRoute',
    key: selected.key,
    org: d.org,
    date: d.date,
    factory: d.org,
    product: d.fields.产品
  });
  check(result.ok, result.message);
  check(result.rule.id === selected.id, '所选路线版本已变化，请明确选择当前适用版本并重新预览');
  verifySource(s, d, result.source);
  const item = product(s, d);
  check(result.rule.content.products.includes(item.id), '生产路线不适用于本配方产品');
  check(
    routeForRecipeTemplate(d.fields['路线模板'])?.key === result.rule.content.template,
    '配方路线模板与已发布路线版本不一致'
  );
  return {
    org: d.org,
    date: d.date,
    product: item.id,
    source: copy(result.source),
    definition: definition(result.source)
  };
}
// WP-FIX AUD-1-quality-production-4 (QA-04, §7.4, §14.4 U12): a report of another work order (another tank) joins a merged
// completion when it ran the same route — same template, steps and requirements for the same product — although each
// order holds its own approved route record; the published merge rule is checked at execution.
const sameRouteIdentity = (a, b) =>
  !!a?.source &&
  !!b?.source &&
  a.source.content?.template === b.source.content?.template &&
  a.source.context?.product === b.source.context?.product &&
  stable(a.definition) === stable(b.definition);
export function previewProductionRoute(s, d) {
  if (d.code === 'REC') return previewRecipeRoute(s, d);
  if (d.code === 'PLAN') {
    check(!d.legacyRecipeBaseline, '新生产计划不得借用历史配方基线绕过路线发布');
    const rec = s.published.find(
      r => r.code === 'REC' && r.source === d.fields['配方版本'] && r.org === d.org && r.status === '有效'
    );
    check(rec?.routeSnapshot, '请选择包含生产路线依据的已发布配方；缺少来源须先修订配方补证');
    const origin = s.docs[rec.source];
    check(
      origin?.status === '已完成' &&
        origin.org === d.org &&
        stable(origin.snapshot?.routeSnapshot) === stable(rec.routeSnapshot) &&
        stable(origin.routeSnapshot) === stable(rec.routeSnapshot),
      '配方发布路线与原批准来源不一致'
    );
    const snapshot = copy(rec.routeSnapshot);
    verifySource(s, d, snapshot.source);
    check(
      rec.fields.产品 === d.fields.产品 && snapshot.definition.key === d.fields['生产路线'],
      '生产路线与已发布配方路线不一致，或计划产品不一致'
    );
    return {...snapshot, recipe: rec.source, context: {org: d.org, date: d.date, product: d.fields.产品}};
  }
  const order = d.fields?.['工单'],
    parent = s.docs[order];
  if (d.code === 'OUT' && !order) return null;
  check(
    parent?.code === 'PLAN' && parent.org === d.org && ['已批准', '已完成'].includes(parent.status),
    '路线引用须有本组织已批准工单'
  );
  const shared = commonPlanRoute(s, parent);
  verifySource(s, d, shared.source);
  const work = s.workOrders[order];
  if (work && hasProductionRouteContract(s, parent))
    check(stable(work.routeSnapshot) === stable(shared), '工单路线快照与批准计划不一致');
  if (d.code === 'FIN') {
    const sources = [
      ...new Set([d.fields['来源批'], ...d.lines.flatMap(l => (l.sources || []).map(x => x.source))].filter(Boolean))
    ];
    check(sources.length, '完工须明确来源');
    if (sources.length === 1 && sources[0] === order) {
      check(
        d.openingContinuation && work?.opening && parent.importJob && !hasProductionRouteContract(s, parent),
        '期初完工须明确已核对期初在制来源与本次补证'
      );
      return {
        ...copy(shared),
        order,
        openingContinuation: {
          source: work.opening.source,
          date: work.opening.date,
          provenance: '已核对期初在制，本次补证非原路线历史'
        },
        context: {org: d.org, date: d.date, product: parent.fields.产品}
      };
    }
    for (const id of sources) {
      const exec = s.docs[id];
      check(
        exec?.code === 'EXEC' &&
          exec.org === d.org &&
          (exec.fields['工单'] === order ||
            (s.docs[exec.fields['工单']]?.code === 'PLAN' && s.docs[exec.fields['工单']].org === d.org)) &&
          (exec.fields['工单'] === order
            ? stable(exec.routeSnapshot?.source) === stable(shared.source)
            : sameRouteIdentity(exec.routeSnapshot, shared)),
        '完工来源报工/工单/路线不一致'
      );
      /* WP-FIX QA-04: another order's report on the same route source may join under the merge rule checked at execution; its own route was verified when it was executed */ if (
        exec.fields['工单'] === order
      )
        requireProductionRoute(s, exec);
    }
  }
  return {...copy(shared), order, context: {org: d.org, date: d.date, product: parent.fields.产品}};
}
export function saveProductionRoutePreview(s, d, provided) {
  if (!hasProductionRouteContract(s, d) || !['REC', 'PLAN'].includes(d.code)) return;
  if (provided) {
    const current = previewProductionRoute(s, d);
    check(stable(provided) === stable(current), '路线与预览不一致，请重新预览');
    d.routePreview = copy(provided);
  } else if (!d.routePreview) {
    try {
      d.routePreview = previewProductionRoute(s, d);
    } catch {}
  }
}
export function captureProductionRoute(s, d) {
  if (!hasProductionRouteContract(s, d)) return d.routeSnapshot;
  const current = previewProductionRoute(s, d);
  if (!current) {
    check(d.code === 'OUT' && !d.routeSnapshot, '无工单委外不得伪造工单路线版本');
    return null;
  }
  if (['REC', 'PLAN'].includes(d.code)) {
    check(d.routePreview, '请先确认生产路线来源预览');
    check(stable(current) === stable(d.routePreview), '生产路线与最后预览已变化，请明确重新预览后提交');
  }
  d.routeSnapshot = copy(current);
  validateRouteConsumer(s, d, current.definition);
  return d.routeSnapshot;
}
function validateRouteConsumer(s, d, route) {
  if (d.code === 'REC') {
    check(
      d.lines.every(l => route.steps.includes(l.phase)),
      '配方组成工序不属于批准路线'
    );
    return;
  }
  if (d.code === 'PLAN') {
    check(d.fields['生产路线'] === route.key, '计划生产路线与批准配方路线不一致');
    if (route.needsEquipment) {
      check(d.fields.设备, '本路线需要设备');
      if (route.resources.length) {
        const refs = d.resourceReferences || d.resourcePreview?.references || [];
        check(
          refs.some(r => route.resources.includes(physicalResourceKey(r))),
          '所选物理设备不属于路线批准资源组'
        );
      }
    } else
      check(!d.fields.设备 && !d.fields.开始时间 && !d.fields.结束时间, '当前路线无需设备预约，请清除设备与预约时间');
  }
  if (d.code === 'SEED')
    check(route.needsSeed && route.strains.includes(d.fields.菌株), '菌株不在工单批准路线允许集合，或该路线不启用菌种');
  if (d.code === 'EXEC') {
    const parent = s.docs[d.fields['工单']];
    check(d.fields['产品'] === parent?.fields.产品, '报工产品与批准工单不一致');
    check(d.fields['生产路线'] === route.key, '报工路线与批准工单不一致');
    check(
      route.needsEquipment ? d.fields.设备 === parent?.fields.设备 : !d.fields.设备,
      '报工设备与批准工单路线要求不一致'
    );
    check(
      d.lines.every(l => route.steps.includes(l.phase)),
      '报工工序不属于工单批准路线'
    );
    for (const l of d.lines) {
      const b = s.batches.find(b => b.id === l.batch);
      if (b?.seed) check(route.strains.includes(b.seed.strain), '接种菌株不在工单批准路线允许集合');
    }
  }
  if (d.code === 'OUT') check(route.steps.includes(d.fields['委外工序']), '委外工序不属于工单批准路线');
}
export function requireProductionRoute(s, d) {
  if (!hasProductionRouteContract(s, d))
    return d.routeSnapshot?.definition || routeForRecipeTemplate(d.fields?.['生产路线'] || d.fields?.['路线模板']);
  if (d.code === 'OUT' && !d.fields['工单']) {
    check(!d.routeSnapshot, '无工单工艺文件分支不得伪造工单路线');
    return null;
  }
  check(d.routeSnapshot, '业务缺少已批准生产路线来源');
  verifySource(s, d, d.routeSnapshot.source);
  check(
    stable(d.routeSnapshot.definition) === stable(definition(d.routeSnapshot.source)),
    '路线工序或要求偏离批准来源'
  );
  if (d.snapshot?.routeSnapshot)
    check(stable(d.routeSnapshot) === stable(d.snapshot.routeSnapshot), '路线来源已偏离送审快照');
  if (d.code === 'REC')
    check(
      d.fields['路线版本'] === d.routeSnapshot.source.id &&
        routeForRecipeTemplate(d.fields['路线模板'])?.key === d.routeSnapshot.definition.key,
      '配方路线来源已改变'
    );
  else if (d.code === 'PLAN') {
    check(d.routeSnapshot.recipe === d.fields['配方版本'], '计划配方与路线来源不一致');
    const rec = s.published.find(r => r.source === d.routeSnapshot.recipe && r.code === 'REC' && r.org === d.org);
    check(rec && stable(rec.routeSnapshot.source) === stable(d.routeSnapshot.source), '计划路线与发布配方来源不一致');
  } else {
    const current = previewProductionRoute(s, d);
    check(stable(current) === stable(d.routeSnapshot), '业务路线与来源工单不一致');
  }
  validateRouteConsumer(s, d, d.routeSnapshot.definition);
  return d.routeSnapshot.definition;
}
export function routeForPlan(plan) {
  return plan?.routeSnapshot?.definition || routeForRecipeTemplate(plan?.fields?.['生产路线']);
}
// Production counts consume an approved common source, never the legacy display fallback.
export function requireCommonPlanRouteSource(s, {order, org, date}) {
  const plan = s.docs[order],
    work = s.workOrders[order];
  validDate(date);
  check(
    plan?.code === 'PLAN' &&
      work &&
      plan.org === org &&
      ['已批准', '已完成'].includes(plan.status) &&
      date >= plan.date,
    '生产实盘须引用本组织有效已批准工单'
  );
  let shared;
  if (hasProductionRouteContract(s, plan)) {
    check(plan.routeContractVersion === 1 && plan.snapshot?.routeSnapshot, '严格工单缺少原路线契约或批准来源');
    requireProductionRoute(s, plan);
    shared = plan.routeSnapshot;
    check(stable(work.routeSnapshot) === stable(shared), '工单路线与原批准计划不一致');
  } else {
    check(!plan.routeSnapshot, '历史工单不能用未审计路线快照代替共同补证');
    shared = commonPlanRoute(s, plan);
  }
  verifySource(s, {...plan, date}, shared.source);
  return copy(shared);
}
export function simulateProductionRoute(s, r, sample = {}) {
  validateProductionRoute(s, r);
  const date = sample.date || r.effective,
    productId = sample.product || r.content.products[0],
    steps = sample.steps || r.content.steps,
    strain = sample.strain ?? (r.content.strains[0] || ''),
    resource = sample.resource || r.content.resources[0] || '';
  const inputs = {date, product: productId, steps: copy(steps), strain, resource};
  let blocked = '';
  try {
    validDate(date);
    check(date >= r.effective && (!r.ended || date < r.ended), '试算日期不在路线生效范围');
    check(
      effectiveMaterialChoices(s, {org: r.org, date}).some(x => x.id === productId) &&
        r.content.products.includes(productId),
      '试算产品不在本组织路线允许集合'
    );
    const route = definition({content: r.content});
    validateRouteConsumer(s, {code: 'REC', lines: steps.map(phase => ({phase}))}, route);
    if (route.needsSeed) validateRouteConsumer(s, {code: 'SEED', fields: {菌株: strain}}, route);
    else check(!strain, '该路线不启用菌种');
    if (route.resources.length) check(route.resources.includes(resource), '试算物理资源不属于批准资源组');
    if (resource)
      check(
        resourceFitObjects(s, r.org).some(x => x.value === resource),
        '试算资源须为本组织已发布物理对象'
      );
  } catch (e) {
    blocked = e.message;
  }
  return {
    ok: !blocked,
    inputs,
    source: {
      id: r.id,
      version: r.version,
      fingerprint: configurationFingerprint(r),
      provenance: '当前草稿试算，未发布且不写入业务事实'
    },
    definition: definition({content: r.content}),
    description: `${r.id} V${r.version} 当前草稿；${date}；产品 ${productId}；工序 ${steps.join(' → ')}；菌株 ${strain || '不需要'}；资源 ${resource || '按实际业务校验'}；${blocked ? '阻断：' + blocked : '路线条件通过；设备证书、容量与清场仍在实际业务执行时校验'}`
  };
}
export function legacyRouteSupplementChoices(s, plan, on = s.accessDate || plan.date) {
  if (plan?.code !== 'PLAN' || hasProductionRouteContract(s, plan)) return [];
  return (s.configuration || [])
    .filter(
      r => r.type === 'productionRoute' && r.org === plan.org && r.status === '有效' && r.scope?.contract === plan.id
    )
    .flatMap(r => {
      const result = resolveConfiguration(s, {
        type: 'productionRoute',
        key: r.key,
        org: plan.org,
        date: on,
        factory: plan.org,
        product: plan.fields.产品,
        contract: plan.id
      });
      return result.ok && result.rule.id === r.id ? [result] : [];
    });
}
export function productionRouteAction(state, action, payload, user) {
  check(action === 'confirmLegacySupplement', '未知生产路线补证动作');
  const plan = state.docs[payload.order];
  check(
    plan?.code === 'PLAN' && !hasProductionRouteContract(state, plan) && ['已批准', '已完成'].includes(plan.status),
    '只有真实历史已批准工单可办理路线补证，新计划不得降级'
  );
  user = requireAccess(state, user, 'approve', plan, 'PLAN');
  check(user.role === '审核员' && user.id !== plan.maker, '须由独立审核岗位确认历史工单路线补证');
  check(payload.requestId && String(payload.reason || '').trim(), '请填写补证依据与请求标识');
  const request = stable({action, payload, user: user.id}),
    prior = plan.routeSupplements?.find(x => x.requestId === payload.requestId);
  if (prior) {
    check(prior.requestFingerprint === request, '相同补证请求不能提交不同内容');
    commonPlanRoute(state, plan);
    return copy(state);
  }
  check(!plan.routeSupplements?.length, '工单已有共同确认路线，不允许子单或后续配置改选版本');
  validDate(payload.date);
  check(payload.date >= today(state, plan), '补证确认日期不得回填绕过当前门禁');
  const match = legacyRouteSupplementChoices(state, plan, payload.date).find(x => x.rule.id === payload.config);
  check(match, '请选择明确适用于本历史工单的已发布补证路线');
  check(match.rule.maker !== user.id, '路线起草人不得确认自身补证');
  verifySource(state, {...plan, date: payload.date}, match.source);
  check(
    match.rule.content.template === routeForRecipeTemplate(plan.fields.生产路线)?.key,
    '补证不能改变原工单的执行能力类型'
  );
  check(
    match.rule.content.products.includes(product(state, {...plan, date: payload.date}).id),
    '补证路线不适用原工单产品'
  );
  const s = copy(state),
    d = s.docs[plan.id],
    entry = {
      requestId: payload.requestId,
      requestFingerprint: request,
      order: d.id,
      date: payload.date,
      reason: payload.reason,
      confirmedBy: user.id,
      source: copy(match.source),
      definition: definition(match.source),
      provenance: '历史工单本次补证，非原审批历史'
    };
  d.routeSupplements = [entry];
  const event = audit(
    s,
    d.id,
    user,
    '确认路线补证',
    `新补证 ${match.rule.id} V${match.rule.version}；原工单字段及批准快照保留`
  );
  event.routeSupplementFingerprint = stable(entry);
  s.revision++;
  return s;
}
function commonPlanRoute(s, plan) {
  if (plan.routeSnapshot) return plan.routeSnapshot;
  check(!hasProductionRouteContract(s, plan), '新计划缺少路线快照，不可使用历史补证降级');
  const rows = plan.routeSupplements || [];
  check(rows.length === 1, '旧工单缺少唯一的已确认共同路线补证');
  const r = rows[0];
  check(
    r.order === plan.id && r.provenance === '历史工单本次补证，非原审批历史' && r.source.context.contract === plan.id,
    '历史工单补证来源被改写'
  );
  const event = (s.events || []).find(
    e => e.document === plan.id && e.action === '确认路线补证' && e.actor === r.confirmedBy
  );
  check(event && event.routeSupplementFingerprint === stable(r), '历史工单补证缺少真实确认记录或确认内容被改写');
  verifySource(s, {...plan, date: r.date}, r.source);
  check(
    stable(r.definition) === stable(definition(r.source)) &&
      r.definition.key === routeForRecipeTemplate(plan.fields.生产路线)?.key,
    '历史工单补证工序或要求被改写'
  );
  return {
    source: copy(r.source),
    definition: copy(r.definition),
    legacySupplement: {order: plan.id, requestId: r.requestId, date: r.date, provenance: r.provenance}
  };
}

export function productionRouteForValidation(s, d) {
  if (hasProductionRouteContract(s, d) && ['草稿', '已退回'].includes(d.status)) {
    const preview = previewProductionRoute(s, d);
    if (preview) validateRouteConsumer(s, d, preview.definition);
    return preview?.definition || null;
  }
  return requireProductionRoute(s, d);
}
