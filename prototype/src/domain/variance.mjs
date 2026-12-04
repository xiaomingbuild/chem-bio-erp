// F-VAR-N01/N03/N05: standard-cost variance analysis of confirmed cost versions.
// N01 freezes the analysis scope (confirmed cost runs, their material lots, provisional/estimated sources) and the
// standard snapshot (each work order's recipe snapshot plus standard prices entered by the cost accountant — there is no
// default price: a missing price stays 「标准待确认」, never 0). N03 decomposes the variance into price, mix and yield
// differences; usage is only the subtotal of mix + yield so overlapping differences are never added twice. The result is
// frozen at submission and rechecked at approval and execution. N05: the reviewer marks significant lines and names the
// responsible department; that department registers reason, measure, deadline and either a correction reference or an
// approved no-adjustment basis before the analysis is published. The analysis never touches stock, payables or vouchers;
// value corrections stay with COSTRUN / INVMATCH and are only linked here for traceability.
import {
  requireThat as check,
  copy,
  quantity,
  lineAmount,
  periodOf,
  validDate,
  assertPeriod,
  audit,
  notApprover,
  docApprovers
} from './core.mjs';
import {requireAccess} from './authorization.mjs';
import {costObjectStatus} from './production.mjs';
import {physicalQuantity} from './configuration.mjs';
import {digest} from './fingerprint.mjs';

export const VARIANCE_PENDING = '标准待确认';
export const VARIANCE_POLICY_NOTE =
  '产品族口径、标准单价来源与版本、重大差异判定口径、原因分类与整改期限均待企业确认：本页标准单价由成本会计逐项录入（未录入即「标准待确认」，不以 0 代替），重大差异由复核人逐行判定，系统不设默认阈值。分析只解释差异，不调整库存、应付或凭证。';
export const VARIANCE_RULE =
  '合计差异 = 价格差 + 配比差 + 收率差 + 加工费用差；用量差 = 配比差 + 收率差，仅作小计，不再另加。标准用量 = 配方用量 ÷ 配方基准产量 × 材料约当产量（与生产计划按配方等比例领料同一口径，配方损耗率仅展示）。';
export const VARIANCE_RESOLUTIONS = ['已转更正', '无需调账'];
export const varianceCommands = new Set([
  'buildVarianceScope',
  'markVarianceLines',
  'registerVarianceImprovement',
  'reassignVarianceImprovement'
]);

const total = (rows, key) => rows.reduce((n, r) => n + Number(r[key] || 0), 0);
const entered = value => value !== undefined && value !== null && String(value).trim() !== '';
// Cumulative use of one material lot up to the period, on the same basis as materialPosition (production.mjs).
function lotUse(lot, period) {
  const uses = lot.uses?.filter(e => e.period <= period),
    adjustments = (lot.adjustments || []).filter(e => e.period <= period);
  const qty = quantity(uses ? total(uses, 'qty') : lot.used);
  const value =
    (uses ? total(uses, 'amount') : lot.usedValue - total(lot.adjustments || [], 'usedAmount')) +
    total(adjustments, 'usedAmount');
  return {qty, value};
}
// Material whose receipt still carries an open purchase estimate is valued provisionally (「含暂估」).
function provisionalSource(s, lot) {
  const batch = s.batches.find(b => b.id === lot.batch);
  const estimate =
    batch?.originReceipt && (s.estimates || []).find(e => e.source === batch.originReceipt && Number(e.open) > 0);
  return estimate ? {receipt: batch.originReceipt, estimate: estimate.id} : null;
}
export function varianceProducts(s, org) {
  return [
    ...new Set(
      Object.keys(s.workOrders || {})
        .map(id => s.docs[id])
        .filter(d => d && d.org === org)
        .map(d => d.fields?.['产品'])
        .filter(Boolean)
    )
  ].sort();
}
// N01 scope: work orders of the chosen products whose latest confirmed cost version belongs to the period and still
// matches its inputs. Orders with activity but no current confirmed version are listed as incomplete, not counted.
export function varianceScope(s, {period, family, products, org}) {
  check(/^\d{4}-(0[1-9]|1[0-2])$/.test(String(period || '')), '请选择有效分析期间');
  check(String(family || '').trim(), '请填写产品族');
  const chosen = [...new Set((products || []).map(p => String(p || '').trim()).filter(Boolean))].sort();
  check(chosen.length, '请选择纳入本次分析的产品（产品族与产品的对应口径待企业确认）');
  const objects = new Map(costObjectStatus(s, period).map(r => [r.id, r]));
  const rows = [],
    incomplete = [];
  for (const [order, w] of Object.entries(s.workOrders || {}).sort(([a], [b]) => a.localeCompare(b))) {
    const plan = s.docs[order],
      product = plan?.fields?.['产品'];
    if (!plan || plan.org !== org || !chosen.includes(product)) continue;
    const object = objects.get(order);
    if (!object) continue;
    const latest = (s.costRuns || [])
      .filter(r => r.order === order && r.period <= period && r.status === '已确认')
      .at(-1);
    const active =
      (w.materialLots || []).some(l => l.period === period || (l.uses || []).some(e => e.period === period)) ||
      Object.values(s.docs).some(
        x => x.code === 'FIN' && x.status === '已完成' && x.fields?.['工单'] === order && periodOf(x.date) === period
      );
    if (!latest || !object.ready) {
      incomplete.push({order, product, reason: object.reason || '尚未确认成本'});
      continue;
    }
    if (latest.period !== period) {
      if (active) incomplete.push({order, product, reason: '本期有投入或完工，但本期成本尚未确认'});
      continue;
    }
    const items = new Map();
    for (const lot of (w.materialLots || []).filter(l => l.period <= period)) {
      const use = lotUse(lot, period);
      if (!use.qty && !use.value) continue;
      const row = items.get(lot.item) || {item: lot.item, qty: 0, value: 0, provisional: []};
      row.qty = quantity(row.qty + use.qty);
      row.value += use.value;
      const source = provisionalSource(s, lot);
      if (source) row.provisional.push({lot: lot.id, batch: lot.batch, ...source});
      items.set(lot.item, row);
    }
    const result = latest.result,
      materials = [...items.values()]
        .sort((a, b) => a.item.localeCompare(b.item))
        .map(r => ({...r, basis: r.provisional.length ? '含暂估' : '实际'}));
    if (total(materials, 'value') !== result.material) {
      incomplete.push({order, product, reason: '材料批次明细与已确认成本不一致或缺少领料批次，须重新试算确认'});
      continue;
    }
    // WP-FIX CST-05 (§7.5, F-VAR): the standard quantity follows the main product only. Co-products and by-products in the
    // completed output are listed separately and never enlarge the standard usage that hides a real yield loss.
    const classOf = output => {
      const doc = s.docs[output.source],
        line = (doc?.lines || []).find(l => l.batch === output.batch);
      return line?.outputClass || '主产品';
    };
    const mainCompleted = quantity(
        total(
          (result.outputs || []).filter(o => classOf(o) === '主产品'),
          'qty'
        )
      ),
      otherOutput = quantity(result.completed - mainCompleted);
    rows.push({
      order,
      product,
      run: latest.id,
      runVersion: latest.version,
      runFingerprint: digest(latest.fingerprint),
      completed: result.completed,
      mainCompleted,
      otherOutput,
      wip: result.wip,
      materialCompletion: result.materialCompletion,
      processingCompletion: result.processingCompletion,
      materialOutput: quantity(mainCompleted + result.wip * result.materialCompletion),
      processingOutput: quantity(result.completed + result.wip * result.processingCompletion),
      material: result.material,
      expense: result.expense,
      actual: result.material + result.expense,
      basis: materials.some(m => m.basis === '含暂估') ? '含暂估' : '实际',
      materials
    });
  }
  check(
    rows.length,
    '所选期间与产品没有可分析的已确认成本版本，请先完成成本确认' +
      (incomplete.length ? '；未完成：' + incomplete.map(r => r.order + ' ' + r.reason).join('；') : '')
  );
  const scope = {
    period,
    family: String(family).trim(),
    products: chosen,
    org,
    basis: '按工单累计口径（期初至本期末），只取本期已确认且投入未变化的成本版本',
    familyRule: '产品族与产品的对应由成本会计选择（口径待企业确认），各产品分别计算、不跨产品平均',
    rows,
    incomplete,
    completeness: {included: rows.length, total: rows.length + incomplete.length}
  };
  scope.fingerprint = digest({period: scope.period, family: scope.family, products: chosen, org, rows, incomplete});
  return scope;
}
// N01 standard snapshot: recipe of each order (as frozen at plan approval) and the entered standard prices.
export function standardSnapshot(s, scope, {prices = {}, processingRate} = {}) {
  const recipes = scope.rows.map(row => {
    const w = s.workOrders[row.order],
      plan = s.docs[row.order],
      recipe = w?.recipe || {},
      baseline = Number(recipe.fields?.['基准产量']);
    let lines = [],
      error = '';
    try {
      lines = (recipe.lines || [])
        .filter(l => l.item)
        .map(l => ({item: l.item, qty: physicalQuantity(l, s, plan.date, plan.org), loss: Number(l.loss || 0)}));
    } catch (e) {
      error = e.message;
    }
    if (!(baseline > 0)) error ||= '配方快照缺少基准产量，标准用量待确认';
    if (!lines.length) error ||= '配方快照没有组成物料，标准用量待确认';
    return {
      order: row.order,
      source: recipe.source || '',
      version: recipe.version || '',
      baseline: baseline > 0 ? baseline : null,
      lines,
      error
    };
  });
  const items = [
    ...new Set([
      ...scope.rows.flatMap(r => r.materials.map(m => m.item)),
      ...recipes.flatMap(r => r.lines.map(l => l.item))
    ])
  ].sort();
  const priceRows = items.map(item => {
    if (!entered(prices[item])) return {item, price: null};
    const n = Number(prices[item]);
    check(Number.isFinite(n) && n > 0, `${item} 标准单价须大于零；尚未确认的请留空（标准待确认）`);
    return {item, price: n};
  });
  let rate = null;
  if (entered(processingRate)) {
    rate = Number(processingRate);
    check(Number.isFinite(rate) && rate >= 0, '加工费用标准须为非负数字；尚未确认的请留空（标准待确认）');
  }
  const standard = {
    recipes,
    prices: priceRows,
    processingRate: rate,
    priceSource: '成本会计录入（标准成本规则与标准单价来源待企业确认）',
    rule: VARIANCE_RULE
  };
  standard.fingerprint = digest({recipes, prices: priceRows, processingRate: rate});
  return standard;
}
// N03: deterministic decomposition. Amounts are integer cents; each standard value is rounded once so that
// price + mix + yield telescopes exactly to actual − standard.
export function computeVariance(scope, standard) {
  const priceOf = item => standard.prices.find(p => p.item === item)?.price ?? null;
  const lines = [],
    orders = [];
  for (const row of scope.rows) {
    const recipe = standard.recipes.find(r => r.order === row.order),
      totals = new Map();
    for (const l of recipe?.lines || []) totals.set(l.item, quantity((totals.get(l.item) || 0) + l.qty));
    const items = [...new Set([...row.materials.map(m => m.item), ...totals.keys()])].sort();
    const usable = recipe && !recipe.error;
    const sq = item => (usable ? quantity(((totals.get(item) || 0) / recipe.baseline) * row.materialOutput) : null);
    const taq = quantity(total(row.materials, 'qty')),
      tsq = usable ? quantity(items.reduce((n, item) => n + sq(item), 0)) : null;
    const orderLines = items.map(item => {
      const actual = row.materials.find(m => m.item === item) || {qty: 0, value: 0, basis: '实际', provisional: []};
      const AQ = actual.qty,
        AV = actual.value,
        SQ = sq(item),
        SP = priceOf(item),
        mixQty = tsq ? quantity((taq * SQ) / tsq) : null;
      const line = {
        key: row.order + '|' + item,
        order: row.order,
        product: row.product,
        kind: '材料',
        item,
        AQ,
        AV,
        AP: AQ ? AV / 100 / AQ : null,
        SQ,
        SP,
        usageQty: SQ === null ? null : quantity(AQ - SQ),
        mixQty: mixQty === null ? null : quantity(AQ - mixQty),
        yieldQty: mixQty === null ? null : quantity(mixQty - SQ),
        price: null,
        mix: null,
        yield: null,
        usage: null,
        standard: null,
        basis: actual.basis,
        notes: []
      };
      if (SQ === null) line.notes.push(recipe?.error || '标准用量待确认');
      if (SP === null) line.notes.push(VARIANCE_PENDING);
      else {
        const atActual = lineAmount(AQ, SP);
        line.price = AV - atActual;
        if (SQ !== null && tsq > 0) {
          const atMix = lineAmount(mixQty, SP),
            atStandard = lineAmount(SQ, SP);
          line.mix = atActual - atMix;
          line.yield = atMix - atStandard;
          line.usage = line.mix + line.yield;
          line.standard = atStandard;
        }
      }
      return line;
    });
    const rate = standard.processingRate,
      processingStandard = rate === null ? null : lineAmount(row.processingOutput, rate);
    orderLines.push({
      key: row.order + '|加工费用',
      order: row.order,
      product: row.product,
      kind: '加工费用',
      item: '加工费用',
      AV: row.expense,
      standard: processingStandard,
      processing: processingStandard === null ? null : row.expense - processingStandard,
      basis: '实际',
      notes: processingStandard === null ? [VARIANCE_PENDING] : []
    });
    const priced = orderLines.every(l => l.standard !== null);
    const standardTotal = priced ? total(orderLines, 'standard') : null,
      variance = priced ? row.actual - standardTotal : null;
    if (priced)
      check(
        total(orderLines, 'price') +
          total(orderLines, 'mix') +
          total(orderLines, 'yield') +
          total(orderLines, 'processing') ===
          variance,
        '差异分解与实际减标准不守恒'
      );
    orders.push({
      order: row.order,
      product: row.product,
      completed: row.completed,
      actual: row.actual,
      standard: standardTotal,
      variance,
      basis: row.basis
    });
    lines.push(...orderLines);
  }
  const material = lines.filter(l => l.kind === '材料'),
    sumKnown = (rows, key) => (rows.every(l => l[key] !== null) ? total(rows, key) : null);
  const totals = {
    actual: total(scope.rows, 'actual'),
    standard: sumKnown(orders, 'standard'),
    variance: sumKnown(orders, 'variance'),
    price: sumKnown(material, 'price'),
    mix: sumKnown(material, 'mix'),
    yield: sumKnown(material, 'yield'),
    usage: sumKnown(material, 'usage'),
    processing: sumKnown(
      lines.filter(l => l.kind === '加工费用'),
      'processing'
    )
  };
  const status = lines.every(l => l.standard != null)
    ? '已计算'
    : lines.some(l => l.standard != null || l.price != null)
      ? '部分标准待确认'
      : '仅数量口径';
  const result = {
    status,
    lines,
    orders,
    totals,
    rule: VARIANCE_RULE,
    scopeFingerprint: scope.fingerprint,
    standardFingerprint: standard.fingerprint
  };
  result.fingerprint = digest({scope: scope.fingerprint, standard: standard.fingerprint, lines, totals});
  return result;
}
// Derived header values and one line per work order; the C view shows them read-only.
function writeDerived(d, result) {
  d.fields['实际成本'] = result.totals.actual / 100;
  d.fields['标准成本'] = result.totals.standard === null ? '' : result.totals.standard / 100;
  d.lines = result.orders.map((o, i) => ({
    id: 'L' + (i + 1),
    object: o.order + ' · ' + o.product,
    qty: o.completed,
    amount: o.variance === null ? VARIANCE_PENDING : o.variance / 100
  }));
}
// Rebuild the scope from the current books and compare it with the one frozen on the document (N02/N04/N06 recheck).
export function currentVariance(s, d) {
  check(d.analysisScope && d.standardSnapshot, '请先建立分析范围及标准快照');
  const scope = varianceScope(s, {
    period: d.analysisScope.period,
    family: d.analysisScope.family,
    products: d.analysisScope.products,
    org: d.org
  });
  check(
    scope.fingerprint === d.analysisScope.fingerprint,
    '分析范围已变化（成本版本重算、新增确认或完工变化），请刷新分析范围后重新提交'
  );
  const standard = standardSnapshot(s, scope, {
    prices: Object.fromEntries(d.standardSnapshot.prices.filter(p => p.price !== null).map(p => [p.item, p.price])),
    processingRate: d.standardSnapshot.processingRate
  });
  check(standard.fingerprint === d.standardSnapshot.fingerprint, '配方快照或标准单价已变化，请刷新分析范围后重新提交');
  return computeVariance(scope, standard);
}
// Submission (N02 → N03): the result is computed from the frozen scope and stored with the submission.
export function submitVariance(s, d) {
  check(d.analysisScope && d.standardSnapshot, '请先建立分析范围及标准快照');
  check(
    d.analysisScope.period === d.fields['期间'] && d.analysisScope?.family === String(d.fields['产品族'] || '').trim(),
    '期间或产品族已修改，请刷新分析范围后提交'
  );
  const result = currentVariance(s, d);
  d.varianceResult = {...result, submittedVersion: d.version};
  writeDerived(d, result);
  d.varianceReview = null;
}
// Approval (N04): the frozen result must still hold; the final approval turns the reviewer's marks into improvement
// tasks (N05). A rejection keeps the marks in the approval history and clears them for the next round.
export function approveVariance(s, d, type) {
  const history = d.approvalHistory?.at(-1);
  if (type === 'reject') {
    if (history) history.varianceMarks = copy(d.varianceReview?.marks || []);
    d.varianceReview = null;
    return;
  }
  const result = currentVariance(s, d);
  check(result.fingerprint === d.varianceResult?.fingerprint, '送审后差异结果已变化，请退回后重建分析范围');
  if (d.status !== '已批准') return;
  const marks = d.varianceReview?.marks || [];
  if (history) history.varianceMarks = copy(marks);
  d.improvements = marks.map((m, i) => ({
    id: d.id + '-IMP' + (i + 1),
    line: m.line,
    label: m.label,
    department: m.department,
    departmentName: m.departmentName,
    status: '待登记',
    markedBy: m.markedBy,
    history: []
  }));
}
// Execution (N06): recheck, require every significant line registered, and publish the analysis with its cutoff,
// completeness and the simulated-standard label.
export function publishVariance(s, d) {
  const result = currentVariance(s, d);
  check(result.fingerprint === d.varianceResult?.fingerprint, '批准后差异结果已变化，请退回后重建分析范围');
  const open = (d.improvements || []).filter(i => i.status !== '已登记');
  check(
    !open.length,
    '重大差异尚有 ' + open.length + ' 项未登记原因、改进措施与处理结论：' + open.map(i => i.label || i.line).join('、')
  );
  const t = result.totals;
  return {
    actual: t.actual,
    standard: t.standard,
    variance: t.variance,
    price: t.price,
    mix: t.mix,
    yield: t.yield,
    usage: t.usage,
    processing: t.processing,
    status: result.status,
    cutoff: d.analysisScope.period,
    completeness: copy(d.analysisScope.completeness),
    simulatedStandard:
      d.standardSnapshot.prices.some(p => p.price !== null) || d.standardSnapshot.processingRate !== null,
    fingerprint: result.fingerprint,
    improvements: (d.improvements || []).length,
    resolutionTrace: (d.improvements || []).map(item => ({
      line: item.line,
      resolution: item.registration.resolution,
      evidence: item.registration.resolutionEvidence,
      registrationVersion: item.registration.version
    }))
  };
}
function departments(s) {
  return (s.configuration || [])
    .filter(r => r.type === 'department' && r.status === '有效')
    .map(r => ({code: r.key, name: r.content?.name || r.key}));
}
// Repeated clicks or a retried request return the recorded result; the same id with other content is refused.
function replayed(d, requestId, fingerprint) {
  check(String(requestId || '').trim(), '缺少本次操作标识');
  const prior = d.varianceRequests?.[requestId];
  if (prior) check(prior === fingerprint, '同一操作标识对应不同内容');
  return !!prior;
}
// Post tasks worked on the VAR document outside submit/approve/execute. s is already the command's working copy.
export function varianceCommand(s, d, type, user, values = {}, expectedVersion) {
  check(d.code === 'VAR', '仅成本差异分析单可办理');
  check(expectedVersion === undefined || d.version === expectedVersion, '单据版本已更新，请刷新后重试');
  check(!user.scope || user.scope === d.org, '当前用户不在该单据的数据授权范围');
  const fingerprint = JSON.stringify({type, values: {...values, requestId: undefined}});
  if (type !== 'buildVarianceScope' && replayed(d, values.requestId, fingerprint)) return s;
  let action;
  if (type === 'buildVarianceScope') {
    user = requireAccess(s, user, 'save', d, 'VAR');
    check(['草稿', '已退回'].includes(d.status) && d.maker === user.id, '只有经办人可以在草稿或退回状态建立分析范围');
    assertPeriod(s, d.fields['期间']);
    const scope = varianceScope(s, {
      period: d.fields['期间'],
      family: d.fields['产品族'],
      products: values.products,
      org: d.org
    });
    const standard = standardSnapshot(s, scope, {prices: values.prices || {}, processingRate: values.processingRate});
    if (d.analysisScope?.fingerprint === scope.fingerprint && d.standardSnapshot?.fingerprint === standard.fingerprint)
      return s;
    if (d.analysisScope)
      (d.varianceScopeHistory ||= []).push({
        scope: d.analysisScope,
        standard: d.standardSnapshot,
        replacedBy: user.id,
        replacedAt: s.accessDate || d.date
      });
    d.analysisScope = {...scope, builtBy: user.id, builtAt: s.accessDate || d.date};
    d.standardSnapshot = standard;
    const result = computeVariance(scope, standard);
    d.varianceResult = {...result, draft: true};
    writeDerived(d, result);
    action = '建立分析范围及标准快照';
  } else if (type === 'markVarianceLines') {
    user = requireAccess(s, user, 'approve', d, 'VAR');
    const step = d.approvalPlan?.steps?.[d.approvalPlan.index];
    check(
      d.status === '待审核' && step === user.id && ['审核员', '记账员'].includes(user.role) && user.id !== d.maker,
      '需要当前审批路由指定的成本复核人标记重大差异'
    );
    const known = new Map((d.varianceResult?.lines || []).map(l => [l.key, l])),
      valid = departments(s);
    const marks = (values.marks || []).map(m => {
      const line = known.get(m.line);
      check(line, '差异行不存在：' + m.line);
      const department = valid.find(x => x.code === m.department);
      check(department, '请为重大差异指定有效的责任部门：' + line.order + ' ' + line.item);
      return {
        line: m.line,
        label: line.order + ' · ' + line.item,
        department: department.code,
        departmentName: department.name,
        markedBy: user.id
      };
    });
    check(new Set(marks.map(m => m.line)).size === marks.length, '同一差异行不能重复标记');
    d.varianceReview = {
      round: (d.approvalHistory?.length || 0) + 1,
      marks,
      markedBy: user.id,
      markedAt: s.accessDate || d.date
    };
    action = '标记重大差异与责任部门';
  } else if (type === 'registerVarianceImprovement') {
    user = requireAccess(s, user, 'save', d, 'VAR');
    check(d.status === '已批准', '分析已确认且尚未发布时才能登记差异原因与改进措施');
    check(['经办员', '执行员'].includes(user.role), '须由责任部门经办岗位登记');
    notApprover(docApprovers(d), user);
    const item = (d.improvements || []).find(i => i.id === values.improvement);
    check(item, '改进事项不存在');
    check(
      !user.department || user.department === item.department,
      '须由责任部门（' + item.departmentName + '）人员登记'
    );
    const reason = String(values.reasonCategory || '').trim(),
      owner = String(values.owner || '').trim(),
      measure = String(values.measure || '').trim();
    check(reason && owner && measure, '请填写原因分类、责任人和改进措施');
    const resolution = String(values.resolution || '').trim(),
      resolutionEvidence = String(values.resolutionEvidence || '').trim();
    check(VARIANCE_RESOLUTIONS.includes(resolution), '请选择差异处理结论：已转更正或无需调账');
    check(resolutionEvidence, resolution === '已转更正' ? '请填写更正单据或处理事件编号' : '请填写无需调账的判断依据');
    const due = validDate(values.dueDate);
    check(due >= d.date, '完成期限不能早于分析业务日期');
    if (item.registration) item.history.push({...item.registration, superseded: true});
    item.registration = {
      version: (item.history.filter(h => h.version).length || 0) + 1,
      reasonCategory: reason,
      owner,
      measure,
      dueDate: due,
      resolution,
      resolutionEvidence,
      by: user.id,
      at: s.accessDate || d.date
    };
    item.status = '已登记';
    action = '登记差异原因、改进措施与处理结论';
  } else if (type === 'reassignVarianceImprovement') {
    user = requireAccess(s, user, 'approve', d, 'VAR');
    check(
      d.status === '已批准' && user.role === '审核员' && user.id !== d.maker,
      '改派须由非经办人的成本复核人在分析发布前办理'
    );
    const item = (d.improvements || []).find(i => i.id === values.improvement);
    check(item, '改进事项不存在');
    const department = departments(s).find(x => x.code === values.department);
    check(department, '请选择有效的责任部门');
    check(department.code !== item.department, '改派部门与原责任部门相同');
    check(String(values.reason || '').trim(), '请填写改派原因');
    item.history.push({
      type: '改派',
      from: item.department,
      to: department.code,
      reason: String(values.reason).trim(),
      by: user.id,
      at: s.accessDate || d.date,
      ...(item.registration ? {registration: item.registration} : {})
    });
    Object.assign(item, {department: department.code, departmentName: department.name, status: '待登记'});
    delete item.registration;
    action = '改派重大差异责任部门';
  } else check(false, '不支持该操作');
  if (type !== 'buildVarianceScope') (d.varianceRequests ||= {})[values.requestId] = fingerprint;
  d.version++;
  audit(s, d.id, user, action, values.reason || '');
  s.revision++;
  return s;
}
