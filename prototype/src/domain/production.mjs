import {
  requireProductionCountSource,
  requireProductionCostApproval,
  productionPhysicalSource
} from './production-count.mjs';
import {activeWarehouseRules} from './warehouse-configuration.mjs';
import {requireProductionRoute} from './production-route.mjs';
import {requireAccess} from './authorization.mjs';
import {PROCESS_LOSS_ENTRY} from './process-loss.mjs';
import {
  copy,
  requireThat as check,
  quantity,
  allocate,
  nextId,
  periodOf,
  assertPeriod,
  pairJournal,
  journal,
  audit,
  cents,
  validDate,
  validDateTime,
  notApprover,
  docApprovers,
  clearOperationFailure
} from './core.mjs';
import {physicalQuantity, ruleAt, configurationFingerprint, configurationSnapshot} from './configuration-rules.mjs';
import {
  inventoryMove,
  inventoryStatus,
  takeBatchValue,
  stockSnapshot,
  recordStockChanges,
  assertStockValuationPeriod,
  assertStockValuationDate,
  activeRecallFor,
  placeUnderRecall
} from './inventory.mjs';
import {cleaningProductForPlan, requireCleaningReleaseForPlan} from './cleaning-standard.mjs';
import {requireRecoveryPolicyForBatch} from './recovery-policy.mjs';
import {releaseInventoryProvision} from './inventory-impairment.mjs';
import {executionBaseQuantities} from './weighing-control.mjs';
import {recordTransferredCost, finishOrderShare} from './finish-trace.mjs';
import {requireCostingMethod, requireCostObject} from './finance-policy.mjs'; // WP-FIX CST-11 (Q11)
import {productionRoutes} from './production-route-templates.mjs';
export {productionRoutes, routeForRecipeTemplate} from './production-route-templates.mjs';

const total = (rows, key) => rows.reduce((n, r) => n + Number(r[key] || 0), 0);
function productionDate(s, d, order) {
  validDate(d.date);
  check(!d.fields?.期间 || d.fields.期间 === periodOf(d.date), '生产日期与期间不一致');
  assertPeriod(s, periodOf(d.date), true);
  const parent = s.docs[order];
  check(parent && d.date >= parent.date, '生产日期不能早于工单或期初承接日期');
  check(parent.org === d.org, '生产单据与工单组织不一致');
}
function materialDate(s, d, lot) {
  const dates = [
    lot.date || s.docs[lot.source]?.date || lot.period + '-01',
    ...[...(lot.uses || []), ...(lot.returns || []), ...(lot.adjustments || [])].map(
      e => e.date || s.docs[e.source]?.date || e.period + '-01'
    )
  ];
  check(
    dates.every(date => !date || d.date >= date),
    '生产日期不能早于领料、期初承接或已有材料处理日期'
  );
}
// WP-FIX MD-02 / AUD-1-quality-production-8 (§3 product identity, PUR-12): the use of a production order comes from the
// product identity frozen on the plan — its approved material reference, else the identity its approved route snapshot
// was published for — never from the last publication of the product name. When several identities of the product are
// published and the plan froze none, the use is undetermined: a use-limited concession is then not available to the
// order and the refusal says why.
export function productionUse(s, order, org) {
  const plan = s.docs[order],
    product = plan?.fields?.['产品'],
    identity = p => p.materialIdentity || p.source;
  const rows = (s.published || []).filter(
    p => p.code === 'MD' && p.org === org && p.status !== '停用' && p.fields?.['产品'] === product
  );
  const ref = [...(plan?.snapshot?.materialReferences || []), ...(plan?.materialReferences || [])].find(
    r => r.line === 'product' && r.item === product
  );
  const routed =
    plan?.routeSnapshot?.source?.content?.products || plan?.routeSupplements?.[0]?.source?.content?.products || []; // approved route, or the confirmed route supplement of a legacy order
  let ids = [...new Set(rows.map(identity))];
  if (ref) ids = ids.filter(id => id === ref.id || rows.some(p => identity(p) === id && p.source === ref.source));
  else if (ids.length > 1) ids = ids.filter(id => routed.includes(id));
  if (ids.length !== 1)
    return {
      workOrder: order,
      product,
      purpose: '',
      identity: null,
      ...(rows.length
        ? {
            undetermined: `工单 ${order} 没有冻结产品 ${product} 的物料身份，而该产品有多个已发布物料身份（用途不同），不能确定生产用途`
          }
        : {})
    };
  const material = rows.filter(p => identity(p) === ids[0]).at(-1);
  return {workOrder: order, product, purpose: material?.fields?.['用途'] || '', identity: ids[0]};
}
const productionDepartment = (s, order) => s.docs[order]?.fields?.领用部门 || s.docs[order]?.fields?.部门 || '';
export function issueMaterials(s, d) {
  productionDate(s, d, d.fields['工单']);
  check(
    d.lines.every(l => quantity(l.returned || 0) === 0),
    '发料时不得同时登记退料；车间签收后从线边余料单独办理退库'
  );
  const before = stockSnapshot(s);
  const w = s.workOrders[d.fields['工单']];
  check(w, '生产计划尚未下达');
  check(w.recipe?.lines?.length || w.opening, '生产工单缺少生效配方快照');
  w.materialLots ||= [];
  let value = 0;
  const materialEntries = [];
  for (const l of d.lines) {
    // F-SEED-N07: a seed-stage batch serves only the work order it was prepared for, outside the recipe material list.
    const seeded = s.batches.find(b => b.id === l.batch)?.seed;
    if (seeded)
      check(
        seeded.workOrder === d.fields['工单'],
        `种子批 ${l.batch} 已绑定工单 ${seeded.workOrder}，只能供该工单领用`
      );
    // WP-FIX CST-09: a recovered batch has its own material identity and serves the recipe component it was recovered from.
    const recovered = s.batches.find(b => b.id === l.batch)?.recovery,
      component = recovered?.material || l.item;
    if (w.recipe && !seeded)
      check(
        (w.approvedMaterials || w.recipe.lines).some(r => r.item === component),
        '领料物料与工单批准用料不一致'
      );
    check(['kg', 't', 'g', '袋'].includes(l.unit), '领料须填写有效计量单位');
    const b = s.batches.find(b => b.id === l.batch),
      qty = physicalQuantity(l, s, d.date, d.org);
    // F-RECOV-N06: reuse stays on the route approved for the recovery and within its approved reuse quantity across issues;
    // the recovered batch carries its own (zero) value, so a reuse never credits the source order's cost again.
    if (b?.recovery) {
      requireRecoveryPolicyForBatch(s, b, [d.date, s.accessDate].filter(Boolean).sort().at(-1));
      check(
        w.route === b.recovery.targetRoute,
        `回收批 ${b.id} 批准再投路线为「${b.recovery.targetRoute}」，不能用于「${w.route}」工单；跨线利用待 Q04/Q07 确认`
      );
      const reused = quantity(
        Object.values(s.workOrders)
          .flatMap(o => o.materialLots || [])
          .filter(lot => s.batches.find(x => x.id === lot.batch)?.recovery?.document === b.recovery.document)
          .reduce((n, lot) => n + lot.qty - lot.returned, 0)
      );
      check(
        quantity(reused + qty) <= quantity(b.recovery.approvedReuse),
        `回收批累计再投 ${quantity(reused + qty)} kg 超过批准再投量 ${b.recovery.approvedReuse} kg`
      );
      // WP-FIX CST-09 (RE-02, Q07): under the approved basis 接收工单投料比例 the ratio caps the recovered share of this order.
      if (b.recovery.reuseBasis === '接收工单投料比例') {
        const net = lot => quantity(lot.qty - lot.returned),
          lots = w.materialLots || [];
        const mine = quantity(
            lots
              .filter(lot => s.batches.find(x => x.id === lot.batch)?.recovery?.document === b.recovery.document)
              .reduce((n, lot) => n + net(lot), 0) + qty
          ),
          all = quantity(lots.reduce((n, lot) => n + net(lot), 0) + qty);
        check(
          mine <= quantity(all * b.recovery.ratio),
          `回收批 ${b.id} 在工单 ${d.fields['工单']} 的再投 ${mine} kg 占净投料 ${all} kg，超过批准比例 ${b.recovery.ratio}（口径：接收工单投料比例）`
        );
      }
    }
    if (w.approvedMaterials && !seeded) {
      // A recovered lot counts toward its recipe component by its pure component (溶液质量 × 质量分数), not its solution mass.
      const share = (batchId, amount) => {
        const r = s.batches.find(x => x.id === batchId)?.recovery;
        return r?.material && r.solution ? quantity((amount * r.pure) / r.solution) : amount;
      };
      const componentOf = row => s.batches.find(x => x.id === row.batch)?.recovery?.material || row.item;
      const ceiling = quantity(
        w.approvedMaterials
          .filter(row => row.item === component)
          .reduce((total, row) => total + physicalQuantity(row, s, s.docs[d.fields['工单']].date, d.org), 0)
      );
      const netIssued = quantity(
        (w.materialLots || [])
          .filter(row => componentOf(row) === component)
          .reduce((total, row) => total + share(row.batch, row.qty - row.returned), 0)
      );
      check(
        quantity(netIssued + share(l.batch, qty)) <= ceiling,
        '累计净领料超过已批准计划用量；须先办理受控补料或配方修订'
      );
    }
    check(b && b.item === l.item && b.org === d.org, '领料物料、批次或组织不一致');
    check(!b.owner || b.owner === '本法人', '代管或他人货权的库存不能作为本企业生产领料');
    // WP-FIX PUR-12: the issue states its use (work order, product, product use) so a matching concession can be issued.
    const use = productionUse(s, d.fields['工单'], d.org),
      stock = inventoryStatus(s, b, {use}, d.date);
    check(
      stock.available >= qty,
      '领料超过批次可用数量' +
        (b.concession && stock.available < qty
          ? '；' + stock.reasons.join('、') + (use.undetermined ? '；' + use.undetermined : '')
          : '')
    );
    // WP-FIX CST-03: provisioned stock is issued at its carrying amount; the provision share moves out with it (Dr 1409).
    const provision = releaseInventoryProvision(s, {
      batch: b,
      qty,
      source: d.id,
      date: d.date,
      period: periodOf(d.date),
      org: d.org,
      maker: d.maker,
      account: '5001 生产成本',
      type: '生产发料',
      post: false
    });
    const gross = takeBatchValue(b, qty),
      amount = gross - provision;
    inventoryMove(s, d, b, -qty, '生产发料');
    const lot = {
      id: nextId(s, 'ML'),
      source: d.id,
      line: l.id,
      batch: b.id,
      item: b.item,
      qty,
      used: 0,
      returned: 0,
      amount,
      initialAmount: amount,
      returnedValue: 0,
      usedValue: 0,
      period: periodOf(d.date),
      date: d.date,
      uses: [],
      returns: [],
      adjustments: [],
      ...(provision ? {provisionReleased: provision} : {})
    };
    w.materialLots.push(lot);
    l.issueValue = amount;
    l.price = amount / 100 / Number(l.qty);
    value += amount;
    w.issued = quantity(w.issued + qty);
    w.material += amount;
    materialEntries.push({account: '1403 原材料', credit: gross / 100, aux: b.id});
    if (provision) materialEntries.push({account: '1409 存货跌价准备', debit: provision / 100, aux: b.id});
  }
  journal(s, {
    source: d.id,
    type: '材料归集',
    period: periodOf(d.date),
    date: d.date,
    org: d.org,
    maker: d.maker,
    lines: [
      {
        account: '5001 生产成本',
        debit: value / 100,
        aux: d.fields.工单,
        department: productionDepartment(s, d.fields.工单)
      },
      ...materialEntries
    ]
  });
  recordStockChanges(s, before, {source: d.id, period: periodOf(d.date), org: d.org});
  return value;
}
function signedMaterialLot(s, lot) {
  return lot.opening === true || s.docs[lot.source]?.issueReceipt?.status === '已签收';
}
export function returnMaterials(s, order, lines, d, reason) {
  productionDate(s, d, order);
  const before = stockSnapshot(s);
  check(reason?.trim(), '退料须填写原因');
  const w = s.workOrders[order];
  check(w, '工单不存在');
  let value = 0;
  const materialEntries = [],
    returnResults = [];
  for (const l of lines) {
    const lot = w.materialLots?.find(a => a.id === l.lot);
    check(lot, '请选择对应领料行');
    materialDate(s, d, lot);
    const qty = quantity(l.qty);
    const unused = quantity(lot.qty - lot.returned - lot.used);
    check(qty > 0 && qty <= unused, '退料超过已发未投的线边余料');
    const availableValue = lot.amount - lot.returnedValue - lot.usedValue;
    const returnedValue = allocate(availableValue, [qty, quantity(unused - qty)])[0];
    const origin = s.batches.find(b => b.id === lot.batch);
    check(origin, '原领料批次不存在');
    const quarantine = activeWarehouseRules(s, origin.org, d.date).find(rule =>
      rule?.content.locations.includes(origin.location)
    )?.content.quarantineLocations?.[0];
    check(quarantine, '原领料批次库位缺少生效的隔离库位配置');
    const returnBatch = {
      id: nextId(s, 'RMB'),
      item: origin.item,
      unit: origin.unit || 'kg',
      qty: 0,
      cost: 0,
      location: quarantine,
      org: origin.org,
      quality: '待检',
      freeze: 0,
      originBatch: origin.id,
      originIssue: lot.source,
      originLine: lot.line,
      materialLot: lot.id,
      order,
      date: d.date
    };
    // F-SEED-N07 / F-RECOV-N06: a returned seed or recovery lot keeps its work-order binding and approved reuse scope.
    for (const key of [
      'owner',
      'expires',
      'customer',
      'market',
      'purpose',
      'spec',
      'account',
      'originReceipt',
      'originLine',
      'seed',
      'recovery'
    ])
      if (origin[key] != null) returnBatch[key] = copy(origin[key]);
    s.batches.push(returnBatch);
    const movement = inventoryMove(s, d, returnBatch, qty, '线边退料待检入库');
    movement.issue = lot.source;
    movement.materialLot = lot.id;
    movement.originBatch = origin.id;
    returnBatch.cost = returnedValue;
    const record = {
      id: nextId(s, 'MRET'),
      source: d.id,
      issue: lot.source,
      issueLine: lot.line,
      materialLot: lot.id,
      order,
      originBatch: origin.id,
      batch: returnBatch.id,
      item: origin.item,
      qty,
      amount: returnedValue,
      org: d.org,
      date: d.date,
      period: periodOf(d.date),
      maker: d.maker,
      status: '待质量复核',
      reason
    };
    s.materialReturns.push(record);
    returnResults.push({lot: lot.id, qty, batch: returnBatch.id, review: record.id});
    s.genealogy.push({from: origin.id, to: returnBatch.id, qty, source: d.id, order, materialLot: lot.id});
    const recall = activeRecallFor(s, [origin.id]);
    if (recall) placeUnderRecall(s, recall, returnBatch, '召回后线边余料退库，已冻结');
    lot.returned = quantity(lot.returned + qty);
    lot.returnedValue += returnedValue;
    (lot.returns ||= []).push({
      source: d.id,
      qty,
      amount: returnedValue,
      period: periodOf(d.date),
      date: d.date,
      batch: returnBatch.id,
      review: record.id
    });
    materialEntries.push({account: '1403 原材料', debit: returnedValue / 100, aux: returnBatch.id});
    w.returned = quantity(w.returned + qty);
    w.material -= returnedValue;
    value += returnedValue;
  }
  journal(s, {
    source: d.id,
    type: '生产退料',
    period: periodOf(d.date),
    date: d.date,
    org: d.org,
    maker: d.maker,
    lines: [
      ...materialEntries,
      {account: '5001 生产成本', credit: value / 100, aux: order, department: productionDepartment(s, order)}
    ]
  });
  s.productionEvents.push({
    id: nextId(s, 'PROD'),
    source: d.id,
    order,
    type: '线边退料待检入库',
    lines: returnResults,
    amount: value,
    reason,
    period: periodOf(d.date)
  });
  recordStockChanges(s, before, {source: d.id, period: periodOf(d.date), org: d.org, date: d.date});
  return value;
}
export function materialReturnCount(s, row) {
  const batch = s.batches.find(b => b.id === row.batch);
  const countDelta = quantity(
    (row.countAdjustments || []).reduce((total, event) => total + Number(event.delta || 0), 0)
  );
  const dispositions = row.dispositions || [row.disposition].filter(Boolean);
  const disposedQty = quantity(dispositions.reduce((total, event) => total + Number(event.qty || 0), 0));
  const expected = quantity(Number(row.qty) + countDelta - disposedQty);
  const documented =
    (row.countAdjustments || []).every(
      event =>
        s.docs[event.document]?.code === 'COUNT' &&
        s.docs[event.document]?.status === '已完成' &&
        s.docs[event.document].lines.some(
          line =>
            line.id === event.line && line.batch === row.batch && quantity(line.adjustedQty) === quantity(event.delta)
        )
    ) &&
    dispositions.every(
      event =>
        s.docs[event.document]?.code === 'MRB' &&
        s.docs[event.document]?.status === '已完成' &&
        s.docs[event.document].fields.批次 === row.batch &&
        quantity(s.docs[event.document].fields.处置数量) === quantity(event.qty)
    );
  return {
    batch,
    originalQty: quantity(row.qty),
    countDelta,
    disposedQty,
    expected,
    documented,
    matched: !!batch && documented && quantity(batch.qty) === expected
  };
}
export function reviewMaterialReturn(state, payload, user) {
  const found = (state.materialReturns || []).find(row => row.id === payload.id);
  check(found, '退料复核记录不存在');
  user = requireAccess(state, user, 'approve', state.docs[found.issue], 'QC');
  requireAccess(
    state,
    user,
    'approve',
    state.batches.find(row => row.id === found.originBatch),
    'QC'
  );
  requireAccess(
    state,
    user,
    'approve',
    state.batches.find(row => row.id === found.batch),
    'QC'
  );
  check(user.role === '审核员' && user.id !== found.maker, '退料须由非退料执行人的质量审核员独立复核');
  check(!user.scope || user.scope === found.org, '不在退料所属组织范围');
  check(['放行', '不合格'].includes(payload.decision), '请选择质量复核结论');
  check(payload.reason?.trim(), '请填写质量复核依据');
  check(payload.requestId, '缺少质量复核操作标识');
  if (found.status !== '待质量复核') {
    check(
      found.review?.requestId === payload.requestId &&
        found.review.decision === payload.decision &&
        found.review.reason === payload.reason &&
        found.review.date === payload.date,
      '退料已复核，重复请求的日期、结论和依据必须与原记录完全一致'
    );
    return state;
  }
  const date = validDate(payload.date);
  const latestCountDate =
    (found.countAdjustments || [])
      .map(event => event.date)
      .sort()
      .at(-1) || found.date;
  check(date >= found.date && date >= latestCountDate, '质量复核日期不能早于退料入库及已批准盘点差异日期');
  assertPeriod(state, periodOf(date));
  const s = copy(state),
    record = s.materialReturns.find(row => row.id === payload.id),
    batch = s.batches.find(row => row.id === record.batch),
    origin = s.batches.find(row => row.id === record.originBatch);
  const count = materialReturnCount(s, record);
  check(
    batch && batch.quality === '待检' && batch.originBatch === origin?.id && count.matched && count.expected > 0,
    '待检批次与原退料及已批准盘点差异不一致'
  );
  if (payload.decision === '放行')
    check(
      !(record.countAdjustments || []).some(event => event.delta > 0),
      '盘盈部分仍按不合格品控制，当前隔离批不能直接放行'
    );
  if (payload.decision === '放行') {
    // WP-FIX AUD-1-quality-production-2: a rejudge now also marks lots split under the same report 不合格, so the recall
    // control — the reason that governs while the recall is open — is reported first.
    check(!activeRecallFor(s, [batch.id, origin.id]), '批次处于召回控制中，退料不能放行；请先完成召回追回与关闭');
    check(['已放行', '让步放行'].includes(origin.quality), '原批次当前质量状态不允许退料放行');
    check(
      !(s.holds || []).some(hold => hold.batch === origin.id && hold.active),
      '原批次仍有冻结控制，请先核对退料适用范围'
    );
  }
  batch.quality = payload.decision === '放行' ? '已放行' : '不合格';
  batch.qualityReviewedAt = date;
  record.status = payload.decision === '放行' ? '已放行' : '不合格待处置';
  record.review = {
    user: user.id,
    decision: payload.decision,
    reason: payload.reason,
    date,
    requestId: payload.requestId
  };
  audit(
    s,
    record.issue,
    user,
    payload.decision === '放行' ? '退料质量放行' : '退料质量不合格',
    record.id + ' · ' + payload.reason
  );
  s.revision++;
  return s;
}
export function consumeMaterials(s, d) {
  productionDate(s, d, d.fields['工单']);
  const plan = s.docs[d.fields['工单']],
    w = s.workOrders[d.fields['工单']];
  check(w, '工单尚未下达');
  check(w.recipe?.lines?.length || w.opening, '工单缺少配方版本快照');
  const route = requireProductionRoute(s, d) || productionRoutes.find(r => r.key === (w.route || '发酵制造'));
  check(route, '生产路线无效');
  check(d.fields['产品'] === s.docs[d.fields['工单']].fields['产品'], '报工产品与已下达工单不一致');
  check(d.fields['生产路线'] === route.key, '报工路线与已下达工单不一致');
  if (!route.needsEquipment) check(!d.fields['设备'], '当前生产路线无需设备预约，报工不得引用其他路线设备');
  if (route.needsEquipment) {
    check(
      s.reservations.some(
        r => r.order === d.fields['工单'] && r.equipment === d.fields['设备'] && r.status !== '已失效'
      ),
      '未锁定对应设备'
    );
    const equipment = s.equipment.find(e => e.id === d.fields['设备']);
    check(equipment?.clean, '设备清洗尚未验收');
    if (plan.cleaningContractVersion === 1)
      requireCleaningReleaseForPlan(s, plan, equipment, {
        start: d.fields['实际用罐开始时间'],
        end: d.fields['实际用罐结束时间']
      });
  }
  check(
    quantity(d.fields['实投数量']) > 0 &&
      quantity(d.fields['实投数量']) === quantity(d.fields['称量数量']) &&
      quantity(d.fields['实投数量']) === quantity(total(d.lines, 'qty')),
    '实投、称量复核和投料明细不一致'
  );
  // WP-FIX QA-12: report quantities are in the unit of its lines and are posted in the base unit (kg).
  const base = executionBaseQuantities(s, d),
    qty = base.qty,
    baseLine = line => base.lines.find(row => row.id === line.id);
  check(qty <= quantity(w.issued - w.used - w.returned), '实际投料超过已发未投数量');
  const output = base.output;
  check(
    output >= 0 && output <= qty && quantity(d.fields['工序产出量']) === quantity(total(d.lines, 'output')),
    '工序明细产量与报工产量不一致或超过投入'
  );
  const seedBlock = seedInoculationBlock(s, d);
  check(!seedBlock, seedBlock);
  for (const l of d.lines) {
    const materialBatch = s.batches.find(b => b.id === l.batch),
      seeded = materialBatch?.seed;
    if (seeded)
      check(seeded.workOrder === d.fields['工单'], `种子批 ${l.batch} 只能投入其绑定工单 ${seeded.workOrder}`);
    if (materialBatch?.recovery) {
      requireRecoveryPolicyForBatch(s, materialBatch, [d.date, s.accessDate].filter(Boolean).sort().at(-1));
      check(
        w.route === materialBatch.recovery.targetRoute,
        `回收批 ${materialBatch.id} 批准再投路线为「${materialBatch.recovery.targetRoute}」，不能用于「${w.route}」工单；跨线利用待 Q04/Q07 确认`
      );
    }
    if (w.recipe && !seeded)
      check(
        w.recipe.lines.some(r => r.item === (materialBatch?.recovery?.material || l.item)),
        '报工投料物料不在工单配方版本中'
      );
    check(!activeRecallFor(s, [l.batch]), '投料批次处于召回控制中，线边余料不能投料报工');
    check(!l.phase || route.steps.includes(l.phase), '工序不属于本工单生产路线');
    const signedAvailable = (w.materialLots || [])
      .filter(a => a.batch === l.batch && a.item === l.item && signedMaterialLot(s, a))
      .reduce((n, a) => n + quantity(a.qty - a.returned - a.used), 0);
    const lineQty = baseLine(l).qty;
    check(lineQty <= quantity(signedAvailable), '投料批次包含尚未由车间签收的领料，不能投料报工');
    let left = lineQty,
      consumedValue = 0;
    for (const lot of (w.materialLots || []).filter(
      a => a.batch === l.batch && a.item === l.item && signedMaterialLot(s, a)
    )) {
      const available = quantity(lot.qty - lot.returned - lot.used),
        take = Math.min(left, available);
      if (!take) continue;
      materialDate(s, d, lot);
      const amount = allocate(lot.amount - lot.returnedValue - lot.usedValue, [take, quantity(available - take)])[0];
      lot.used = quantity(lot.used + take);
      lot.usedValue += amount;
      left = quantity(left - take);
      consumedValue += amount;
      (lot.uses ||= []).push({source: d.id, qty: take, amount, period: periodOf(d.date), date: d.date});
    }
    check(left === 0, '投料批次超过对应已领未投数量');
    l.usedValue = consumedValue;
    s.genealogy.push({from: l.batch, to: d.id, qty: lineQty, source: d.id, order: d.fields['工单']});
  }
  w.used = quantity(w.used + qty);
  w.output = quantity(w.output + output);
  s.productionEvents.push({
    id: nextId(s, 'PROD'),
    source: d.id,
    order: d.fields['工单'],
    type: '实投报工',
    qty,
    output,
    period: periodOf(d.date)
  });
  if (route.needsEquipment) {
    const actualStart = d.fields['实际用罐开始时间'],
      actualEnd = d.fields['实际用罐结束时间'];
    const e = s.equipment.find(e => e.id === d.fields['设备']);
    if ((!w.opening && w.recipe?.source !== '期初已核对配方基线') || actualStart || actualEnd) {
      validDateTime(actualStart);
      validDateTime(actualEnd);
      check(actualStart < actualEnd, '实际用罐结束须晚于开始');
      const reservation = s.reservations.find(
        r => r.order === d.fields['工单'] && r.equipment === e.id && r.status !== '已失效'
      );
      check(
        reservation && actualStart >= reservation.start && actualEnd <= reservation.end,
        '实际用罐时间须在已批准设备预约窗口内；超出范围请先调整生产计划'
      );
      if (e.lastClean || e.useRevision)
        check(
          e.lastClean?.useRevision === (e.useRevision || 0) &&
            actualStart >= e.lastClean.actualEnd &&
            actualStart >= e.lastClean.reviewedAt,
          '实际用罐开始时间不得早于设备最近一次质量放行时间'
        );
    }
    const cleaningProduct = plan.cleaningContractVersion === 1 ? cleaningProductForPlan(s, plan) : undefined,
      physical = e.cleaningRelease?.context?.resource;
    e.clean = false;
    e.state = '待清洗';
    e.useRevision = (e.useRevision || 0) + 1;
    e.lastUse = {
      order: d.fields['工单'],
      document: d.id,
      date: d.date,
      ...(actualEnd ? {actualStart, actualEnd} : {}),
      ...(cleaningProduct ? {product: cleaningProduct.identity, cleaningProduct, physical} : {})
    };
    for (const task of Object.values(s.docs).filter(
      row =>
        row.code === 'EQ' &&
        row.fields['设备'] === e.id &&
        !['已完成', '已取消', '已失效'].includes(row.status) &&
        (row.sourceSnapshot?.useRevision ?? row.equipmentUseRevision ?? 0) < e.useRevision
    )) {
      task.status = '已失效';
      task.execution = '设备已再次使用';
      task.result = '设备投入生产后原清洗记录失效，须重新发起';
      task.version++;
    }
  }
  return {qty, output};
}
// F-SEED-N07: the first report of a fermentation work order names its inoculum — a seed-stage batch prepared, released and
// signed for this order. Opening orders and the go-live baseline order were inoculated before the system was used.
export function seedInoculationBlock(s, d) {
  const order = d?.fields?.['工单'],
    w = s.workOrders?.[order];
  if (!w) return null;
  const route = w.routeSnapshot?.definition || productionRoutes.find(r => r.key === (w.route || '发酵制造'));
  if (!route?.needsSeed || w.opening || w.recipe?.source === '期初已核对配方基线') return null;
  if (
    Object.values(s.docs).some(
      row => row.code === 'EXEC' && row.id !== d.id && row.status === '已完成' && row.fields?.['工单'] === order
    )
  )
    return null;
  const seeded = (d.lines || []).some(
    line => Number(line.qty) > 0 && s.batches.find(b => b.id === line.batch)?.seed?.workOrder === order
  );
  return seeded ? null : '发酵路线首张报工须登记接种来源：本工单已放行并经车间签收的种子批';
}
export function productionAction(state, action, payload, user) {
  if (action === 'reviewReturn') return reviewMaterialReturn(state, payload, user);
  user = requireAccess(state, user, 'execute', state.docs[payload.order], 'ISS');
  const s = copy(state);
  check(['经办员', '执行员'].includes(user.role), '需要生产或仓储办理权限');
  const w = s.workOrders[payload.order],
    parent = s.docs[payload.order];
  check(w && parent, '工单不存在');
  check(!user.scope || user.scope === parent.org, '不在工单组织范围');
  for (const row of payload.lines || []) {
    const lot = w.materialLots?.find(l => l.id === row.lot);
    if (lot)
      requireAccess(
        s,
        user,
        'execute',
        s.batches.find(b => b.id === lot.batch),
        'ISS'
      );
  }
  const request = payload.requestId;
  check(request, '缺少本次操作标识');
  if (s.productionRequests[request]) {
    check(s.productionRequests[request] === JSON.stringify({action, payload}), '重复标识对应不同生产操作');
    return s;
  }
  const d = {
    id: request,
    org: parent.org,
    date: payload.date || '2026-09-30',
    maker: user.id,
    fields: {期间: payload.period || periodOf(payload.date)}
  };
  if (action === 'return') returnMaterials(s, payload.order, payload.lines, d, payload.reason);
  else throw Error('不支持的生产办理动作');
  s.productionRequests[request] = JSON.stringify({action, payload});
  audit(s, parent.id, user, '线边退料', payload.reason);
  s.revision++;
  return s;
}

export function materialPosition(s, order, period) {
  const w = s.workOrders[order];
  check(w, '成本工单不存在');
  if (!w.materialLots?.length) {
    const unused = quantity(w.issued - w.returned - w.used);
    return {
      issued: w.issued,
      returned: w.returned,
      used: w.used,
      unused,
      material: w.material,
      lineValue: w.issued > w.returned ? allocate(w.material, [unused, w.used])[0] : 0
    };
  }
  const lots = w.materialLots.filter(l => l.period <= period);
  let issued = 0,
    returned = 0,
    used = 0,
    material = 0,
    usedValue = 0;
  for (const l of lots) {
    const returns = l.returns?.filter(e => e.period <= period),
      uses = l.uses?.filter(e => e.period <= period),
      adjustments = (l.adjustments || []).filter(e => e.period <= period);
    issued = quantity(issued + l.qty);
    returned = quantity(returned + (returns ? total(returns, 'qty') : l.returned));
    used = quantity(used + (uses ? total(uses, 'qty') : l.used));
    material +=
      (l.initialAmount ?? l.amount - total(l.adjustments || [], 'amount')) +
      total(adjustments, 'amount') -
      (returns ? total(returns, 'amount') : l.returnedValue);
    usedValue +=
      (uses ? total(uses, 'amount') : l.usedValue - total(l.adjustments || [], 'usedAmount')) +
      total(adjustments, 'usedAmount');
  }
  return {
    issued,
    returned,
    used,
    unused: quantity(issued - returned - used),
    material,
    lineValue: material - usedValue
  };
}
// WP-FIX QA-04 (§7.4): a completion may merge reports of several work orders under an approved merge rule. Each work
// order's completed output, retained samples and losses are the shares of the allocation rows whose source report belongs
// to it, so every tank's order carries its own part; a completion with a single (implicit) source keeps the document
// lines and header quantities exactly as before.
export function finishShares(s, order, period) {
  const outputs = [];
  let loss = 0,
    abnormal = 0,
    abnormalNow = 0;
  const pending = [];
  // WP-FIX CST-04 (§12.3 CO-06, §7.5): the process loss of a completion stays 待判定 until an authorised reviewer splits it
  // into normal and abnormal loss. Normal loss is borne by the output; abnormal loss is valued and expensed. Completions
  // executed before this rule (no processLoss record) keep their earlier treatment.
  const judge = (d, share) => {
    const p = d.processLoss;
    if (!p || !(share > 0)) return;
    if (p.status !== '已判定') {
      pending.push(d.id);
      return;
    }
    const part = p.qty > 0 ? quantity((share * p.abnormal) / p.qty) : 0;
    abnormal = quantity(abnormal + part);
    if (periodOf(d.date) === period) abnormalNow = quantity(abnormalNow + part);
  };
  const add = (batch, qty, source) => {
    const row = outputs.find(o => o.batch === batch && o.source === source);
    if (row) row.qty = quantity(row.qty + qty);
    else outputs.push({batch, qty, source});
  };
  for (const d of Object.values(s.docs).filter(
    d => d.code === 'FIN' && d.status === '已完成' && periodOf(d.date) <= period
  )) {
    const rows = (d.finishSourceAllocations || []).filter(row => !row.implicit),
      crossOrder = rows.some(row => row.workOrder && row.workOrder !== d.fields['工单']);
    if (!crossOrder) {
      if (d.fields['工单'] !== order) continue;
      for (const l of d.lines) add(l.batch, physicalQuantity(l), d.id);
      loss = quantity(loss + Number(d.fields['留样数量'] || 0) + Number(d.fields['损耗数量'] || 0));
      judge(d, Number(d.fields['损耗数量'] || 0));
      continue;
    }
    for (const l of d.lines) {
      const own = rows.filter(row => row.outputLine === l.id && (row.workOrder || d.fields['工单']) === order);
      if (own.length) add(l.batch, quantity(total(own, 'outputQty')), d.id);
    }
    const mine = rows.filter(row => (row.workOrder || d.fields['工单']) === order);
    loss = quantity(loss + mine.reduce((n, row) => n + Number(row.sampleQty || 0) + Number(row.lossQty || 0), 0));
    judge(d, quantity(total(mine, 'lossQty')));
  }
  return {outputs, loss, abnormal, abnormalNow, pending};
}
export function costInputs(s, order, period, parameters = {}) {
  const w = s.workOrders[order],
    parent = s.docs[order];
  check(w && parent, '请选择有效成本工单');
  const periodEnd = new Date(Date.UTC(Number(period.slice(0, 4)), Number(period.slice(5, 7)), 0))
    .toISOString()
    .slice(0, 10);
  const context = {
    product: parent.fields?.['产品'],
    factory: parent.org,
    resource: parent.fields?.['设备'] || parent.fields?.['资源'],
    line: parent.fields?.['产线']
  };
  const approvedRun =
    parameters.configurationReference &&
    s.costRuns.find(
      r =>
        r.order === order &&
        r.period === period &&
        r.parameters?.configurationReference === parameters.configurationReference &&
        (r.review || r.status === '已确认' || costRunInUse(s, r))
    );
  let policy = approvedRun
    ? s.configuration.find(r => r.id === approvedRun.result.policySnapshot?.id)
    : ruleAt(s, 'costing', 'default', periodEnd, parent.org, context);
  check(policy, '缺少有效成本政策');
  if (approvedRun) {
    check(
      policy.org === parent.org && configurationFingerprint(policy) === approvedRun.result.policySnapshot.fingerprint,
      '已批准成本政策依据已变化，须受控核对'
    );
    check(!policy.retiredAt || policy.retiredAt > (s.accessDate || periodEnd), '已批准成本政策已停用，须批准替代政策');
  }
  // WP-FIX CST-11 (Q11): an unconfirmed or unimplemented issue-cost method (先进先出) and the cost-object policy (object
  // type 工单, auxiliary allocation) stop the cost calculation; the run records the cost-object policy version.
  requireCostingMethod(policy, '成本计算');
  const costObject = requireCostObject(s, {type: '工单', date: periodEnd, org: parent.org});
  const policySnapshot =
    policy.contractVersion === 1
      ? approvedRun?.result.policySnapshot ||
        configurationSnapshot(s, {type: 'costing', key: 'default', org: parent.org, date: periodEnd, ...context})
      : undefined;
  const position = materialPosition(s, order, period),
    {used, unused, lineValue} = position;
  check(used >= 0 && unused >= 0, '实投与线边数量不平');
  const shares = finishShares(s, order, period),
    outputs = shares.outputs;
  const completed = quantity(total(outputs, 'qty'));
  const openingLoss = w.opening ? quantity(w.opening.used - w.opening.wip) : 0;
  const completedLoss = shares.loss;
  const physicalWip = quantity(used - openingLoss - completed - completedLoss);
  check(physicalWip >= 0, '实投减完工、留样及损耗后的在制余额为负，请核对业务来源');
  const source = parameters.wipDocument ? requireProductionCountSource(s, s.docs[parameters.wipDocument]) : null;
  if (source) check(source.order === order && source.period === period, '成本实盘来源与工单期间不一致');
  const components = source
    ? source.entries.filter(e => e.object === 'wip:' + order).flatMap(e => copy(e.components))
    : null;
  const wip = source ? sumComponents(components, 'actual') : quantity(parameters.wip ?? physicalWip);
  if (source) {
    check(wip === physicalWip, '实物与会计来源数量不一致，须核对原投料及完工日期');
    if (parameters.wip !== undefined)
      check(Number(parameters.wip) === wip, '在制数量来自已接收实盘，不能用试算参数覆盖');
  }
  if (w.opening || policy.content.wip === '按实际投料')
    check(wip === physicalWip, '期初工单在制量须与实投及完工来源余额一致，差异须先完成业务更正');
  if (components && policy.content.wip === '按实际投料')
    check(
      components.every(c => c.materialCompletion === 1),
      '当前批准政策按实际投料，实盘材料完成度须为1'
    );
  const materialEquivalent = components ? components.reduce((n, c) => n + c.actual * c.materialCompletion, 0) : null,
    processingEquivalent = components ? components.reduce((n, c) => n + c.actual * c.processingCompletion, 0) : null;
  const materialCompletion = components
    ? wip
      ? materialEquivalent / wip
      : 1
    : policy.content.wip === '按实际投料'
      ? 1
      : Number(parameters.materialCompletion ?? policy.content.materialCompletion);
  const processingCompletion = components
    ? wip
      ? processingEquivalent / wip
      : 0
    : Number(parameters.processingCompletion ?? policy.content.processingCompletion);
  if (source)
    for (const [key, value] of Object.entries({materialCompletion, processingCompletion}))
      if (parameters[key] !== undefined)
        check(Number(parameters[key]) === value, '完工程度来自已独立复核组分，不允许手填覆盖');
  check(
    [materialCompletion, processingCompletion].every(n => n >= 0 && n <= 1),
    '材料和加工完工程度须在0到1之间'
  );
  check(used > 0 && completed + wip > 0, '工单没有实际投料或有效产出及在制数量');
  check(completed + wip <= used, '完工与工序在制数量超过实际投入');
  const expenseRows = s.costs.filter(c => c.order === order && c.type === '费用分配' && c.period <= period),
    expense = expenseRows.reduce((n, c) => n + c.amount, 0);
  const elements = {};
  for (const e of expenseRows) elements[e.element || '加工费用'] = (elements[e.element || '加工费用'] || 0) + e.amount;
  const material = position.material - lineValue;
  // F-CO-N06 / F-ALLOC-N04: processing cost comes from an allocation source; a missing source is never valued at
  // zero. A period that truly has no processing cost is declared by an approved allocation with a zero pool. The source
  // belongs to the period: input consumed in this period needs an allocation of this period, so an earlier period's
  // allocation (or zero declaration) does not cover later processing.
  const priorPeriod = new Date(Date.UTC(Number(period.slice(0, 4)), Number(period.slice(5, 7)) - 2, 1))
    .toISOString()
    .slice(0, 7);
  const usedNow = w.materialLots?.length ? quantity(used - materialPosition(s, order, priorPeriod).used) : used;
  const sourceGap =
    !expenseRows.length || (usedNow > 0 && !expenseRows.some(c => c.period === period))
      ? {sourceGap: COST_SOURCE_GAP}
      : shares.pending.length
        ? {sourceGap: LOSS_JUDGEMENT_GAP + shares.pending.join('、')}
        : {};
  const abnormal = shares.abnormalNow > 0 ? {abnormalLoss: shares.abnormalNow} : {}; // WP-FIX CST-04: this period's abnormal loss quantity
  // WP-FIX CST-01 (§12.3 在制结转, F-WIP-N03): a later period carries the previous period's confirmed result forward. The
  // value already assigned to earlier completed batches is frozen; this period splits only the opening WIP plus this
  // period's input over this period's completed output and the ending WIP.
  const base = (s.costRuns || []).filter(r => r.order === order && r.status === '已确认' && r.period < period).at(-1);
  const carried = base ? carriedCost(s, base, outputs) : undefined;
  const strictSource = source
    ? {
        wipDocument: parameters.wipDocument,
        costRevision: copy(s.docs[parameters.wipDocument].costRevision),
        productionCountSource: copy(source),
        components,
        materialEquivalent,
        processingEquivalent,
        valueFingerprint: JSON.stringify({
          position,
          expenses: expenseRows,
          adjustments: (w.materialLots || []).map(l => ({
            id: l.id,
            adjustments: (l.adjustments || []).filter(e => e.period <= period)
          }))
        })
      }
    : {};
  return {
    order,
    period,
    ...strictSource,
    org: parent.org,
    rule: policy.id,
    ...(policySnapshot ? {policySnapshot} : {}),
    costObject,
    method: policy.content.wip,
    material,
    expense,
    elements,
    lineValue,
    unused,
    used,
    completed,
    wip,
    materialCompletion,
    processingCompletion,
    outputs,
    ...(carried ? {carried} : {}),
    ...abnormal,
    ...sourceGap
  };
}
function carriedCost(s, base, outputs) {
  const allocations = finishedAllocations(s, base).map(row => ({batch: row.batch, amount: row.amount}));
  check(
    allocations.every(row => outputs.some(output => output.batch === row.batch)),
    '前期已计价完工批次缺失，请先核对更正来源'
  );
  const material = base.result.materialFinished + (base.subsequentFinishedAdjustments || 0),
    processing = base.result.processingFinished;
  const abnormal =
    (base.result.abnormalMaterial || 0) + (base.result.abnormalProcessing || 0)
      ? {abnormalMaterial: base.result.abnormalMaterial || 0, abnormalProcessing: base.result.abnormalProcessing || 0}
      : {};
  return {
    run: base.id,
    period: base.period,
    material,
    processing,
    finished: material + processing,
    completed: quantity(total(base.result.outputs || [], 'qty')),
    allocations,
    ...abnormal
  };
}
export const LOSS_JUDGEMENT_GAP =
  '完工损耗待判定：须由授权复核人在' + PROCESS_LOSS_ENTRY + '划分正常与非正常损耗后才能复核、确认成本；待判定完工 ';
export const COST_SOURCE_GAP =
  '缺少加工费用来源：请先完成费用分配；本期确无加工费用的，也须由经批准的费用分配单（费用池为 0）声明，缺来源不能按零计价';
// The trial may show a result without a source; reviewing, submitting, approving or confirming it may not.
export function requireCostSource(result) {
  check(!result?.sourceGap, result?.sourceGap);
}
const sumComponents = (rows, key) => quantity((rows || []).reduce((n, c) => n + Number(c[key]), 0));
export function calculateCost(input) {
  const {material, expense, completed, wip, materialCompletion, processingCompletion, lineValue} = input;
  const split = (pool, weights) => {
    check(!pool || weights.some(w => w > 0), '成本池有金额但没有有效约当分摊对象');
    return pool ? allocate(pool, weights) : weights.map(() => 0);
  };
  // WP-FIX CST-01: with a carried previous period, only the value not yet assigned to earlier output is split, and only
  // over this period's completed quantity; the results stay cumulative (carried + this period).
  const carried = input.carried,
    current = carried ? quantity(completed - carried.completed) : completed;
  const priorAbnormalMaterial = carried?.abnormalMaterial || 0,
    priorAbnormalProcessing = carried?.abnormalProcessing || 0,
    abnormal = Number(input.abnormalLoss || 0);
  if (carried)
    check(
      current >= 0 &&
        material - carried.material - priorAbnormalMaterial >= 0 &&
        expense - carried.processing - priorAbnormalProcessing >= 0,
      '前期已结转的完工成本超过累计投入，请核对更正来源'
    );
  // WP-FIX CST-04: this period's abnormal loss shares the pool as a fully processed quantity and is expensed, not borne by output.
  const [materialNow, materialWip, materialAbnormal = 0] = split(
    material - (carried?.material || 0) - priorAbnormalMaterial,
    [current, input.materialEquivalent ?? wip * materialCompletion, ...(abnormal > 0 ? [abnormal] : [])]
  );
  const [processingNow, processingWip, processingAbnormal = 0] = split(
    expense - (carried?.processing || 0) - priorAbnormalProcessing,
    [current, input.processingEquivalent ?? wip * processingCompletion, ...(abnormal > 0 ? [abnormal] : [])]
  );
  const materialFinished = materialNow + (carried?.material || 0),
    processingFinished = processingNow + (carried?.processing || 0);
  const abnormalResult =
    abnormal > 0 || priorAbnormalMaterial || priorAbnormalProcessing
      ? {
          abnormalMaterial: priorAbnormalMaterial + materialAbnormal,
          abnormalProcessing: priorAbnormalProcessing + processingAbnormal,
          abnormalLossValue: materialAbnormal + processingAbnormal
        }
      : {};
  const parts = input.components,
    materials = parts
      ? split(
          materialWip,
          parts.map(c => c.actual * c.materialCompletion)
        )
      : [],
    processing = parts
      ? split(
          processingWip,
          parts.map(c => c.actual * c.processingCompletion)
        )
      : [];
  return {
    ...input,
    ...(parts
      ? {
          componentValues: parts.map((c, i) => ({
            ...copy(c),
            materialAmount: materials[i],
            processingAmount: processing[i]
          }))
        }
      : {}),
    materialFinished,
    materialWip,
    processingFinished,
    processingWip,
    finished: materialFinished + processingFinished,
    inProcess: materialWip + processingWip,
    ...abnormalResult,
    total: material + expense + lineValue
  };
}
export function costObjectStatus(s, period) {
  return Object.entries(s.workOrders)
    .filter(([id, w]) => materialPosition(s, id, period).issued > 0 && periodOf(s.docs[id]?.date) <= period)
    .map(([id, w]) => {
      const latest = (s.costRuns || [])
        .filter(r => r.order === id && r.period <= period && r.status === '已确认')
        .at(-1);
      let input, fingerprint, error;
      try {
        input = costInputs(s, id, period, latest?.parameters);
        fingerprint = JSON.stringify(input);
      } catch (e) {
        error = e.message;
      }
      error ||= input?.sourceGap;
      const position = materialPosition(s, id, period);
      const joint = (s.jointAllocations || []).filter(r => r.order === id && r.period <= period).at(-1);
      // WP-FIX CST-01: joint allocation concerns this period's outputs only; earlier periods' batches keep frozen values.
      const own = latest ? periodCostOutputs(s, latest) : {outputs: [], total: 0};
      const jointMissing = own.outputs.length > 1 && !joint;
      const jointStale = !!joint && (joint.run !== latest?.id || joint.total !== own.total);
      return {
        id,
        issued: position.issued,
        used: position.used,
        unused: position.unused,
        confirmed: latest?.id,
        jointMissing,
        jointStale,
        ready: !!latest && latest.fingerprint === fingerprint && !error && !jointMissing && !jointStale,
        reason:
          error ||
          (!latest
            ? '尚未确认成本'
            : latest.fingerprint !== fingerprint
              ? '投入或费用已变化，须重新试算确认'
              : jointMissing
                ? '多产出工单缺少已批准的联产分配'
                : jointStale
                  ? '联产分配待复核：成本来源已变化，请建立并批准新的联产分配版本'
                  : '成本完整')
      };
    });
}
export function trialCost(s, d, parameters = {}) {
  const period = d.fields['期间'] || periodOf(d.date);
  assertPeriod(s, period);
  requireProductionCountSource(s, d);
  check(d.status !== '已完成', '已完成成本单保留原结果；价值变化请明确创建成本修订版本');
  parameters = copy(parameters);
  delete parameters.configurationReference;
  if (d.approval === '已批准') {
    const approved = s.costRuns.find(r => r.id === d.costReview?.run);
    if (approved?.parameters.configurationReference) parameters.configurationReference = approved.id;
  }
  parameters.wipDocument = d.id;
  const input = costInputs(s, d.fields['工单'], period, parameters),
    result = calculateCost(input),
    fingerprint = JSON.stringify(input);
  const prior = s.costRuns.filter(r => r.order === input.order && r.period === period);
  const existing = prior.find(r => r.source === d.id && r.fingerprint === fingerprint && r.status !== '已撤销');
  if (existing) return existing;
  check(
    ['草稿', '已退回'].includes(d.status),
    '成本投入或费用在送审及复核后已变化；待审核请退回重审，已批准请取消并重新盘点办理'
  );
  const run = {
    id: nextId(s, 'COST'),
    source: d.id,
    order: input.order,
    period,
    org: d.org,
    version: prior.length + 1,
    status: '已试算',
    parameters: copy(parameters),
    fingerprint,
    result
  };
  if (input.policySnapshot) run.parameters.configurationReference = run.id;
  s.costRuns.push(run);
  return run;
}
function finishedDestinations(s, batchId, weight, seen = new Set(), period, date) {
  if (period) assertStockValuationPeriod(s, batchId, period);
  assertStockValuationDate(s, batchId, date);
  check(!seen.has(batchId), '成本去向存在循环');
  const path = new Set([...seen, batchId]);
  const b = s.batches.find(b => b.id === batchId);
  check(b, '完工批次不存在');
  const rows = b.qty > 0 ? [{kind: 'stock', id: batchId, weight: b.qty, account: '1405 库存商品'}] : [];
  const processedTransfers = new Set();
  for (const m of s.moves.filter(m => m.batch === batchId && m.qty < 0)) {
    const children = s.genealogy.filter(
      e => e.from === batchId && e.source === m.document && s.batches.some(b => b.id === e.to)
    );
    if (children.length) {
      // A document may move the same source lot on multiple lines. Its complete
      // genealogy belongs to that document once, not once per negative move.
      if (processedTransfers.has(m.document)) continue;
      processedTransfers.add(m.document);
      for (const child of children) rows.push(...finishedDestinations(s, child.to, child.qty, path, period, date));
    } else
      rows.push({
        kind: 'expense',
        id: m.document,
        weight: -m.qty,
        account: m.type === '销售出库' ? '6401 主营业务成本' : '6602 管理费用'
      });
  }
  const all = total(rows, 'weight');
  check(all > 0, '完工批次没有价值承接去向');
  return rows.map(r => ({...r, weight: (r.weight / all) * weight}));
}
export function distributeFinishedValue(s, outputs, delta, source, period, date) {
  if (!delta) return [];
  const before = stockSnapshot(s);
  const targets = outputs.flatMap(o =>
    finishedDestinations(s, o.batch, o.qty, new Set(), period, date).map(t => ({...t, originBatch: o.batch}))
  );
  const values = allocate(
    delta,
    targets.map(t => t.weight)
  );
  const events = targets.map((t, i) => {
    const amount = values[i];
    if (t.kind === 'stock') {
      const b = s.batches.find(b => b.id === t.id);
      check(b.cost + amount >= 0, '调整导致完工库存价值为负');
      b.cost += amount;
    }
    const e = {
      id: nextId(s, 'VAL'),
      source,
      period,
      date,
      originBatch: t.originBatch,
      destination: t.id,
      kind: t.kind,
      account: t.account,
      amount
    };
    s.valueEvents.push(e);
    return e;
  });
  recordStockChanges(s, before, {source, period, date});
  return events;
}
export function adjustOrderMaterial(s, {order, batch, materialLot, issue, amount, source, period, date}) {
  const w = s.workOrders[order];
  check(w, '价差承接工单不存在');
  const lots = (w.materialLots || []).filter(
    l =>
      l.batch === batch &&
      l.qty > l.returned &&
      (!materialLot || l.id === materialLot) &&
      (!issue || l.source === issue)
  );
  // Older stored orders retained aggregate material balances without lot rows.
  // An explicit opening-material reference always requires its exact lot.
  check(lots.length || (!materialLot && (!issue || !w.materialLots)), '价差关联领料行不存在或已经全部退回');
  check(
    lots.every(l =>
      [l, ...(l.uses || []), ...(l.returns || []), ...(l.adjustments || [])].every(e => !e.period || e.period <= period)
    ),
    '价差期间不能早于材料已有后续处理期间'
  );
  if (date) for (const lot of lots) materialDate(s, {date}, lot);
  const latest = s.costRuns.filter(r => r.order === order && r.status === '已确认').at(-1);
  check(!latest || period >= latest.period, '价差期间不能早于已确认成本期间');
  if (date && latest)
    check(!s.docs[latest.source]?.date || s.docs[latest.source].date <= date, '价差记账日期不能早于已确认成本日期');
  if (date && latest?.result.material > 0)
    for (const output of latest.result.outputs)
      finishedDestinations(s, output.batch, output.qty, new Set(), period, date);
  w.material += amount;
  let consumedAdjustment = amount;
  if (lots.length) {
    const amounts = allocate(
      amount,
      lots.map(l => l.qty - l.returned)
    );
    consumedAdjustment = 0;
    lots.forEach((l, i) => {
      const [used] = allocate(amounts[i], [l.used, quantity(l.qty - l.returned - l.used)]);
      check(
        l.amount + amounts[i] - l.returnedValue >= 0 &&
          l.usedValue + used >= 0 &&
          l.amount + amounts[i] - l.returnedValue - l.usedValue - used >= 0,
        '价差导致材料实投或线边价值为负'
      );
      l.amount += amounts[i];
      l.usedValue += used;
      consumedAdjustment += used;
      (l.adjustments ||= []).push({source, period, date, amount: amounts[i], usedAmount: used});
    });
  }
  let finished = 0,
    entries = [];
  if (latest && latest.result.material > 0) {
    finished = allocate(consumedAdjustment, [latest.result.materialFinished, latest.result.materialWip])[0];
    entries = distributeFinishedValue(s, latest.result.outputs, finished, source, period, date);
    entries.forEach(e => {
      e.order = order;
      e.subsequentCostAdjustment = true;
      e.costVersion = latest.id;
    });
    latest.subsequentFinishedAdjustments = (latest.subsequentFinishedAdjustments || 0) + finished;
  }
  if (amount !== finished) {
    const e = {
      id: nextId(s, 'VAL'),
      source,
      period,
      date,
      destination: order,
      kind: 'order',
      account: '5001 生产成本',
      department: productionDepartment(s, order),
      amount: amount - finished
    };
    s.valueEvents.push(e);
    entries.push(e);
  }
  w.pendingAdjustment = (w.pendingAdjustment || 0) + amount;
  return entries;
}
export function finishedAllocations(s, run) {
  if (!run) return [];
  const outputs = run.result.outputs || [],
    base =
      run.allocations ||
      outputs.map((o, i) => ({
        batch: o.batch,
        amount: allocate(
          run.result.finished,
          outputs.map(o => o.qty)
        )[i]
      }));
  const subsequent = outputs.length
    ? allocate(
        run.subsequentFinishedAdjustments || 0,
        outputs.map(o => o.qty)
      )
    : [];
  return base.map(o => {
    const index = outputs.findIndex(r => r.batch === o.batch),
      events = s.valueEvents.filter(
        e => e.subsequentCostAdjustment && e.costVersion === run.id && e.originBatch === o.batch
      );
    return {
      ...o,
      amount:
        o.amount +
        (events.length ? total(events, 'amount') : subsequent[index] || 0) +
        total(
          (run.jointDeltas || []).filter(e => e.batch === o.batch),
          'amount'
        )
    };
  });
}
// WP-FIX CST-01: the outputs a confirmed run values in its own period (those not frozen from an earlier period) and their
// current total value. Without a carried period this is every output and finished + subsequent adjustments, as before.
export function periodCostOutputs(s, run) {
  const frozen = new Set((run.result.carried?.allocations || []).map(row => row.batch)),
    outputs = (run.result.outputs || []).filter(o => !frozen.has(o.batch));
  if (!frozen.size) return {outputs, total: (run.result.finished || 0) + (run.subsequentFinishedAdjustments || 0)};
  const values = finishedAllocations(s, run);
  return {outputs, total: outputs.reduce((n, o) => n + (values.find(row => row.batch === o.batch)?.amount || 0), 0)};
}
export function confirmCost(s, d, runId) {
  const run = s.costRuns.find(r => r.id === runId && r.order === d.fields['工单']);
  check(run, '请先试算并选择成本版本');
  if (run.status === '已确认') {
    check(run.source === d.id && d.calculation?.version === run.id, '已确认版本不属于当前成本单据');
    return run;
  }
  requireProductionCostApproval(s, d, run);
  check(run.status === '已试算', '该试算已撤销');
  assertPeriod(s, run.period);
  check(
    run.fingerprint === JSON.stringify(costInputs(s, run.order, run.period, run.parameters)),
    '试算后投入或费用已变化，请重新试算'
  );
  requireCostSource(run.result);
  const old = s.costRuns.filter(r => r.order === run.order && r.status === '已确认').at(-1);
  const previous = (old?.result.finished || 0) + (old?.subsequentFinishedAdjustments || 0);
  check(!old || run.period >= old.period, '不能在后续期间成本确认后回填旧期间成本');
  const delta = run.result.finished - previous,
    outputs = run.result.outputs;
  // WP-FIX CST-01: batches completed in earlier periods keep their frozen value; only this period's output shares the rest.
  const frozen = new Map((run.result.carried?.allocations || []).map(row => [row.batch, row.amount])),
    current = outputs.filter(o => !frozen.has(o.batch));
  const currentShares = current.length
    ? allocate(
        run.result.finished - (run.result.carried?.finished || 0),
        current.map(o => o.qty)
      )
    : [];
  check(
    current.length || run.result.finished === (run.result.carried?.finished || 0),
    '本期没有完工产出，不能形成新的完工成本'
  );
  const shares = outputs.map(o => (frozen.has(o.batch) ? frozen.get(o.batch) : currentShares[current.indexOf(o)]));
  const oldShares = finishedAllocations(s, old);
  const prior = new Map(oldShares.map(o => [o.batch, o.amount]));
  check(
    [...prior.keys()].every(batch => outputs.some(o => o.batch === batch)),
    '已计价完工批次缺失，请先核对更正来源'
  );
  run.allocations = outputs.map((o, i) => ({batch: o.batch, amount: shares[i]}));
  recordTransferredCost(s, run); // WP-FIX AUD-1-quality-production-11 (QA-16, U12): the cost each source transfers into its package batches
  const entries = outputs.flatMap((o, i) =>
    distributeFinishedValue(s, [o], shares[i] - (prior.get(o.batch) || 0), run.id, run.period)
  );
  if (entries.some(e => e.amount)) {
    journal(s, {
      source: run.id,
      type: old ? '完工成本调整' : '完工成本',
      period: run.period,
      org: run.org,
      maker: d.maker,
      lines: [
        ...entries
          .filter(e => e.amount)
          .map(e => ({
            account: e.account,
            debit: e.amount > 0 ? e.amount / 100 : 0,
            credit: e.amount < 0 ? -e.amount / 100 : 0,
            aux: e.destination
          })),
        {
          account: '5001 生产成本',
          debit: delta < 0 ? -delta / 100 : 0,
          credit: delta > 0 ? delta / 100 : 0,
          aux: run.order,
          department: productionDepartment(s, run.order)
        }
      ]
    });
  }
  // WP-FIX CST-04: the abnormal loss valued in this run leaves production cost as a period expense (非正常损失).
  const abnormalTotal = r => (r?.result?.abnormalMaterial || 0) + (r?.result?.abnormalProcessing || 0),
    abnormalDelta = abnormalTotal(run) - abnormalTotal(old);
  if (abnormalDelta)
    journal(s, {
      source: run.id,
      type: '非正常损耗',
      period: run.period,
      org: run.org,
      maker: d.maker,
      lines: [
        {
          account: '6602 管理费用',
          debit: Math.max(abnormalDelta, 0) / 100,
          credit: Math.max(-abnormalDelta, 0) / 100,
          aux: run.order
        },
        {
          account: '5001 生产成本',
          debit: Math.max(-abnormalDelta, 0) / 100,
          credit: Math.max(abnormalDelta, 0) / 100,
          aux: run.order,
          department: productionDepartment(s, run.order)
        }
      ]
    });
  run.status = '已确认';
  run.confirmedAt = new Date().toISOString();
  run.previous = old?.id;
  s.costs.push({
    id: run.id,
    source: d.id,
    order: run.order,
    period: run.period,
    type: old ? '完工成本调整' : '完工成本',
    amount: delta,
    wip: run.result.inProcess + run.result.lineValue,
    org: d.org
  });
  d.calculation = {
    material: run.result.material,
    expense: run.result.expense,
    finished: run.result.finished,
    wip: run.result.inProcess,
    lineSide: run.result.lineValue,
    version: run.id
  };
  // 成本完整性由 costObjectStatus 实时计算并作为月结门禁，避免保存一个会在后续投入、费用或联产分配变化后失真的期间布尔值。
  return run;
}
// trialCost reuses a run with identical inputs across cost documents, so a run
// stays in use while another active document's submission or review relies on it.
export function costRunInUse(s, run, exclude) {
  // Only documents still going through approval or awaiting execution depend on the trial; a returned one is re-trialled on resubmission.
  const active = doc => doc && doc.id !== exclude && ['待审核', '已批准'].includes(doc.status);
  return (
    Object.values(s.docs).some(doc => doc.code === 'WIP' && doc.costReview?.run === run.id && active(doc)) ||
    active(s.docs[run.review?.document])
  );
}
export function costAction(state, action, payload, user) {
  const s = copy(state),
    d = s.docs[payload.document];
  user = requireAccess(s, user, action === 'review' ? 'approve' : 'execute', d, 'COSTRUN');
  check(d?.code === 'WIP', '请选择成本计算单');
  check(d.status !== '已取消', '成本计算单已取消');
  check(!user.scope || user.scope === d.org, '不在成本对象组织范围');
  check(
    action === 'review' ? user.role === '审核员' : ['经办员', '执行员'].includes(user.role),
    action === 'review' ? '需要成本复核权限' : '需要成本办理权限'
  );
  if (action === 'confirm') notApprover(docApprovers(d), user);
  if (['trial', 'review', 'confirm'].includes(action)) {
    requireProductionCountSource(s, d);
    check(d.status !== '已完成', '已完成成本单不能复用旧批准办理新金额，请创建成本修订版本');
  }
  const valueStart = s.valueEvents.length;
  if (['trial', 'confirm'].includes(action)) {
    const period = d.fields.期间 || periodOf(d.date);
    for (const output of Object.values(s.docs).filter(
      o => o.code === 'FIN' && o.status === '已完成' && periodOf(o.date) <= period
    )) {
      const share = finishOrderShare(output, d.fields.工单, physicalQuantity);
      if (!share) continue; // WP-FIX AUD-2-quality-production-1: a merged completion's rows of this order
      requireAccess(s, user, 'execute', output, 'COSTRUN');
      for (const {line, qty} of share.lines)
        for (const target of finishedDestinations(s, line.batch, qty))
          requireAccess(s, user, 'execute', {source: output.id, batch: line.batch, destination: target.id}, 'COSTRUN');
    }
  }
  if (action === 'trial') {
    const run = trialCost(s, d, payload.parameters);
    run.maker ||= user.id;
  }
  // F-WIP-N04 / F-CLOSE-N04: the cost result itself is reviewed by an
  // independent cost reviewer before the executor confirms it.
  else if (action === 'review') {
    const r = s.costRuns.find(r => r.id === payload.run);
    check(r?.status === '已试算' && r.source === d.id, '仅可复核当前单据的未确认试算');
    check(r.maker !== user.id, '成本复核人不能复核本人试算');
    check(!r.review, '该试算已复核');
    check(
      r.fingerprint === JSON.stringify(costInputs(s, r.order, r.period, r.parameters)),
      '试算后投入或费用已变化，请重新试算后送复核'
    );
    requireCostSource(r.result);
    r.review = {
      reviewer: user.id,
      fingerprint: r.fingerprint,
      reason: payload.reason || '未填写复核意见（异常单位成本口径待确认 P-FIN-11）'
    };
  } else if (action === 'confirm') {
    check(user.role === '执行员' && d.approval === '已批准', '成本确认需要已批准计算单及执行权限');
    notApprover(docApprovers(d), user);
    const r = s.costRuns.find(r => r.id === payload.run);
    check(
      r?.review && r.review.fingerprint === r.fingerprint && r.review.reviewer !== user.id,
      '成本结果须经独立成本复核后确认'
    );
    confirmCost(s, d, payload.run);
    d.status = '已完成';
    d.execution = '已执行';
    clearOperationFailure(d);
  } else if (action === 'cancel') {
    const r = s.costRuns.find(r => r.id === payload.run);
    check(r?.status === '已试算' && r.source === d.id, '仅可撤销当前单据的未确认试算');
    check(
      !costRunInUse(s, r),
      '该试算是有效成本计算单的送审或复核版本，不能单独撤销；请先处理该计算单（退回、取消或执行）'
    );
    check(payload.reason?.trim(), '请填写撤销原因');
    r.status = '已撤销';
    r.reason = payload.reason;
  } else throw Error('不支持的成本动作');
  for (const event of s.valueEvents.slice(valueStart)) requireAccess(s, user, 'execute', event, 'COSTRUN');
  audit(
    s,
    d.id,
    user,
    {trial: '成本试算', review: '复核成本结果', confirm: '确认成本', cancel: '撤销试算'}[action],
    payload.reason || payload.run || '生成计算版本'
  );
  d.version++;
  s.revision++;
  return s;
}
