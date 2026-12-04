import {publishDemoCompliance, prepareDemoComplianceConsumer} from './demo-compliance.mjs';
import {publishDemoPlanRoute} from './demo-production-route.mjs';
import {receiveDemoProductionCount} from './demo-production-count.mjs';
import {otherStockAction} from './domain/other-stock.mjs';
import {assetAction, assetAcceptanceAction} from './domain/assets.mjs';
import {processLossAction} from './domain/process-loss.mjs';
import {transferAction} from './domain/transfers.mjs';
import {contractAction, contractOrderPatch} from './domain/contracts.mjs';
import {importAction} from './domain/imports.mjs';
import {openingSample} from './import-samples.mjs';
import {integrationAction} from './domain/integration.mjs';
import {salesAction} from './domain/sales.mjs';
import {productionAction} from './domain/production.mjs';
import {createInitialState, users, command, save, create, effectiveUser} from './erp-store.mjs';
import {inspectorNames} from './domain/post-authorization.mjs'; // WP-FIX F8b
import {treasuryAction} from './domain/treasury.mjs';
import {configAction, ruleAt} from './domain/configuration.mjs';
import {requireAccess} from './domain/authorization.mjs';
import {requireThat as check, audit, copy, validDate} from './domain/core.mjs';
import {previewPartnerTradeScope} from './domain/partner-trade-scope.mjs';
import {hasCommercialConfigurationContract, previewPricePolicy} from './domain/commercial-configuration.mjs';
import {scanSupplierRenewals} from './domain/supplier-renewal.mjs';
import {projectBudgetBasisAction} from './domain/cost-accounting-acceptance.mjs';
import {budgetAction} from './domain/budget.mjs';
export function setBusinessDate(state, {date, reason, requestId}, user) {
  const s = copy(state);
  user = requireAccess(s, user, 'execute', null, 'OPS');
  check(
    user.role === '系统管理员' && !user.scope && !user.warehouses?.length,
    '设置业务日需要未限制组织和仓库范围的系统管理员'
  );
  const next = validDate(date);
  check(reason?.trim(), '请填写业务日调整依据');

  if (requestId) {
    const prior = s.businessDateChanges.find(row => row.requestId === requestId);
    if (prior) {
      check(prior.date === next && prior.reason === reason.trim(), '同一业务日调整标识对应不同内容');
      return s;
    }
  }
  const previous = s.accessDate || '2026-09-30';
  s.accessDate = next;
  scanSupplierRenewals(s, next, user);
  s.businessDateChanges.push({
    id: requestId || `BUSINESS-DATE-${s.businessDateChanges.length + 1}`,
    requestId,
    previous,
    date: next,
    reason: reason.trim(),
    user: user.id,
    time: new Date().toISOString()
  });
  audit(s, 'BUSINESS-DATE', user, '设置演示业务日', previous + ' → ' + next + '；' + reason.trim());
  s.revision++;
  return s;
}
export function resetDemo(state, modules, user) {
  user = requireAccess(state, user, 'execute', null, 'OPS');
  check(
    user.role === '系统管理员' && !user.scope && !user.warehouses?.length,
    '重置全部演示数据需要未限制组织和仓库范围的管理员'
  );
  const next = demoSeed(modules);
  next.revision = state.revision + 1;
  // WP-FIX STATE-04: a new data generation; form drafts kept in any tab for the replaced data are no longer loaded.
  next.dataEpoch = 'RESET-' + next.revision + '@' + new Date().toISOString();
  audit(next, 'RESET', user, '重置演示数据', '原数据版本 ' + state.revision + '；已确认恢复初始演练数据');
  return next;
}
export function demoSeed(modules) {
  let s = publishDemoCompliance(createInitialState(modules), modules);
  const [maker, reviewer, executor, , admin] = users;
  const id = code => code + '-202609-0001';
  const edit = (key, fields, lines) => {
    s = save(s, modules, key, {fields, ...(lines ? {lines} : {})}, maker);
  };
  const act = (key, action, user = executor, values = {}) => {
    s = command(s, modules, key, action, user, values);
  };
  const approve = key => {
    s = prepareDemoComplianceConsumer(s, modules, key);
    if (['SRC', 'CTR', 'PO', 'SO'].includes(s.docs[key]?.code) && s.docs[key].partnerTradeContractVersion === 1)
      s = save(s, modules, key, {partnerTradePreview: previewPartnerTradeScope(s, s.docs[key])}, maker);
    if (hasCommercialConfigurationContract(s.docs[key]) && ['PRC', 'SRC', 'PO', 'SO'].includes(s.docs[key].code)) {
      const preview = previewPricePolicy(s, s.docs[key]);
      s = save(
        s,
        modules,
        key,
        {
          pricePolicyPreview: preview,
          ...(preview.evaluation.exceptionRequired ? {commercialExceptionReason: 'SIM 演练价格例外依据'} : {})
        },
        maker
      );
    }
    if (s.docs[key]?.code === 'PLAN') act(key, 'calculateMRP', maker);
    act(key, 'submit', maker);
    act(key, 'approve', reviewer);
  };
  // F-SHIP-N02: each demo shipment records its own simulated vehicle instead of a prefilled plate.
  const run = key => {
    if (
      s.docs[key]?.code === 'FA' &&
      (String(s.docs[key].fields['项目'] || '').trim() || Number(s.docs[key].fields['预算'] || 0) > 0)
    )
      s = projectBudgetBasisAction(
        s,
        key,
        {
          milestone: 'SIM-项目预算批准与设备到货验收',
          capitalizationBasis: '达到预定可使用状态前归集，验收后按现有分批转固流程处理',
          evidence: 'SIM-项目预算批复及资本化判断说明',
          attachment: {
            id: 'SIM-FA-EVIDENCE-' + key,
            version: 1,
            name: 'SIM-项目预算批复.txt',
            size: 3,
            data: 'data:text/plain;base64,U0lN'
          },
          requestId: 'SIM-PROJECT-BASIS-' + key
        },
        maker
      );
    if (
      s.docs[key]?.code === 'SHIP' &&
      s.docs[key].status === '草稿' &&
      !String(s.docs[key].fields['车次'] || '').trim()
    )
      edit(key, {车次: 'SIM-车次-' + key});
    if (s.docs[key]?.code === 'REL') {
      edit(
        key,
        {批记录: 'SIM-批次复核-' + key, 偏差结案: 'SIM-已核对无未结偏差'},
        s.docs[key].lines.map(line => ({...line, evidence: 'SIM-复核检查记录', pass: true}))
      );
    }
    if (s.docs[key]?.code === 'CMP')
      edit(
        key,
        {},
        s.docs[key].lines.map(line => ({...line, pass: true}))
      );
    if (s.docs[key]?.code === 'QC') {
      delete s.docs[key].inspectionPlanContractVersion;
      s.docs[key].legacyQualityFlow = '演示历史兼容：取样方案及样品交接契约启用前完成';
      edit(
        key,
        {
          样品编号: 'SIM-SAMPLE-' + key,
          检验结果来源: 'LIMS结果引用（原型记录）',
          LIMS检验单号: 'SIM-LIMS-' + key,
          取样人: 'SIM-取样员',
          取样时间: '2026-09-25T10:00',
          检验人: inspectorNames(
            s,
            s.docs[key].org,
            users.map(u => effectiveUser(s, u))
          )[0] /* WP-FIX ORG-01: the SIM inspection post holder */,
          检验完成时间: '2026-09-25T14:00',
          报告附件: 'SIM-' + key + '-report.pdf',
          报告版本: 1,
          定级结果: s.docs[key].fields['检验类型'] === '成品' ? 'SIM-食品级' : '',
          留样编号: 'SIM-RET-' + key,
          原始证据: 'SIM-检验原始记录-' + key
        },
        s.docs[key].lines.map(line => ({...line, result: 98}))
      );
    }
    approve(key);
    if (s.docs[key]?.code === 'FA' && !s.docs[key].fields['在建项目'] && !s.docs[key].assetAcceptance)
      s = assetAcceptanceAction(
        s,
        {
          document: key,
          date: s.docs[key].date,
          evidence: 'SIM-设备到货开箱及安装验收单-' + key,
          readyDate: s.docs[key].fields['可使用日期'] || s.docs[key].date,
          readyEvidence: 'SIM-调试运行达到预定可使用状态记录-' + key,
          requestId: 'SIM-FA-ACCEPT-' + key
        },
        executor
      );
    /* WP-FIX CST-10 */ if (s.docs[key]?.code === 'PO' && !s.docs[key].orderDispatch) {
      act(key, 'sendPO', executor);
      act(key, 'confirmPO', executor, {
        confirmedDate: s.docs[key].fields['承诺交期'],
        quantities: Object.fromEntries(s.docs[key].lines.map(line => [line.id, Number(line.qty)]))
      });
    }
    if (s.docs[key]?.code === 'EXEC') {
      const reviewedAt = new Date(new Date(`${s.docs[key].fields['称量时间']}:00Z`).getTime() + 5 * 60000)
          .toISOString()
          .slice(0, 16),
        processReviewedAt = new Date(new Date(`${s.docs[key].fields['实际用罐结束时间']}:00Z`).getTime() + 5 * 60000)
          .toISOString()
          .slice(0, 16);
      act(key, 'submitWeighing', executor, {
        requestId: 'SIM-WEIGH-' + key,
        reason: 'SIM-称量数量、秤号、投料批次与批记录已核对'
      });
      act(key, 'reviewWeighing', reviewer, {
        requestId: 'SIM-WEIGH-REVIEW-' + key,
        reason: 'SIM-独立复核称量与批记录一致',
        reviewedAt
      });
      act(key, 'submitProcess', executor, {
        requestId: 'SIM-PROCESS-' + key,
        reason: 'SIM-过程投入产出、操作人和批记录已核对'
      });
      act(key, 'reviewProcess', reviewer, {
        requestId: 'SIM-PROCESS-REVIEW-' + key,
        reason: 'SIM-过程记录完整，同意转序',
        reviewedAt: processReviewedAt
      });
    }
    if (s.docs[key]?.code === 'SHIP') {
      const shipDate = s.docs[key].date,
        tare = Number(s.docs[key].fields['皮重'] || 25),
        lines = s.docs[key].lines.map(line => ({...line, weight: Number(line.qty) * Number(line.unitFactor || 1)})),
        net = lines.reduce((total, line) => total + Number(line.weight), 0);
      s = save(
        s,
        modules,
        key,
        {
          fields: {
            磅单号: 'SIM-WB-' + key,
            地磅编号: 'SIM-SCALE-OUT-01',
            毛重时间: shipDate + 'T10:00',
            毛重: tare + net,
            皮重时间: shipDate + 'T10:30',
            皮重: tare,
            出厂复核依据: 'SIM-门岗车辆、铅封与批准出库指令已核对'
          },
          lines
        },
        executor
      );
      act(key, 'submitShipmentWeighing', executor, {
        requestId: 'SIM-SHIP-WEIGH-' + key,
        reason: 'SIM-磅单、车辆、批次与逐行实重已核对'
      });
      act(key, 'reviewShipmentWeighing', reviewer, {
        requestId: 'SIM-SHIP-WEIGH-REVIEW-' + key,
        reason: 'SIM-毛皮净重、逐行实重和出厂依据复核一致',
        reviewedAt: shipDate + 'T10:35'
      });
    }
    act(key, 'execute');
    if (s.docs[key]?.code === 'SHIP' && s.docs[key].status === '待门岗复核')
      act(key, 'reviewShipmentGate', reviewer, {
        requestId: 'SIM-GATE-' + key,
        reason: 'SIM-门岗已核对有效出库指令、车辆与铅封',
        sealNumber: 'SIM-SEAL-' + key,
        releaseNumber: 'SIM-RELEASE-' + key,
        reviewedAt: s.docs[key].date + 'T10:40'
      });
    if (s.docs[key]?.code === 'ISS' && s.docs[key].status === '待领料签收')
      act(key, 'confirmIssueReceipt', maker, {
        requestId: 'SIM-ISS-RECEIPT-' + key,
        reason: 'SIM-仓库实发批次、数量及车间交接记录已核对'
      });
  };
  const child = (parent, code) =>
    Object.values(s.docs)
      .filter(d => d.source === parent && d.code === code)
      .at(-1).id;
  // Signed purchase and sales versions supply the same orders used throughout the demo.
  const purchaseContract = id('CTR');
  edit(
    purchaseContract,
    {
      合同名称: '葡萄糖年度采购协议（演练）',
      本方签署日期: '2026-09-25',
      对方签署日期: '2026-09-25',
      签署证据: 'SIM-双方采购协议签署原件'
    },
    [{...s.docs[purchaseContract].lines[0], qty: 1000, price: 20, limit: 20000, tax: 0}]
  );
  run(purchaseContract);
  const salesDraft = create(s, modules, 'CTR', maker);
  s = salesDraft.s;
  const salesContract = salesDraft.id;
  edit(
    salesContract,
    {
      ...s.docs[purchaseContract].fields,
      合同编号: salesContract,
      合同名称: '生物多糖A销售框架协议（演练）',
      合同方向: '销售',
      客商: '华北食品配料有限公司',
      签署证据: 'SIM-双方销售协议签署原件'
    },
    [{...s.docs[purchaseContract].lines[0], item: '生物多糖A', qty: 200, limit: 4000}]
  );
  run(salesContract);
  // Two receipts from one order, with only part of the first receipt invoiced.
  const po = id('PO'),
    purchasePatch = contractOrderPatch(s, purchaseContract, 'PO', '2026-09-25', {L1: 1000});
  edit(po, purchasePatch.fields, purchasePatch.lines);
  approve(po);
  act(po, 'sendPO', executor);
  act(po, 'confirmPO', executor, {
    confirmedDate: s.docs[po].fields['承诺交期'],
    quantities: Object.fromEntries(s.docs[po].lines.map(line => [line.id, Number(line.qty)]))
  });
  act(po, 'execute', executor, {quantities: {L1: 420}});
  const r1 = child(po, 'RCV');
  edit(r1, {
    车次: 'SIM-TRIP-01',
    供方批号: 'SIM-SUP-01',
    磅单号: 'SIM-WB-001',
    地磅编号: 'SIM-SCALE-01',
    毛重时间: '2026-09-25T08:00',
    毛重: 445,
    皮重时间: '2026-09-25T09:00',
    皮重: 25
  });
  run(r1);
  act(po, 'execute', executor, {quantities: {L1: 180}});
  const r2 = child(po, 'RCV');
  edit(r2, {
    车次: 'SIM-TRIP-02',
    供方批号: 'SIM-SUP-02',
    磅单号: 'SIM-WB-002',
    地磅编号: 'SIM-SCALE-01',
    毛重时间: '2026-09-25T10:00',
    毛重: 205,
    皮重时间: '2026-09-25T11:00',
    皮重: 25
  });
  run(r2);
  const qc = child(r1, 'QC');
  run(qc);
  run(child(qc, 'REL'));
  // F-AP-N04: the normal demo invoice uses the receipt basis exactly. Variance examples are
  // exercised separately and stay pending unless an enterprise-approved tolerance exists.
  // WP-FIX PUR-05: the order carries quality-price terms, so its invoice is matched against a settlement version (四单匹配):
  // a separate settlement settles 400 kg of the released receipt normally (the receipt's own settlement draft keeps the
  // remaining 20 kg), and the demo invoice cites it. The settlement's generated invoice draft is withdrawn because the demo
  // invoice document takes its place.
  const settlementDraft = create(s, modules, 'SET', maker);
  s = settlementDraft.s;
  const settlement = settlementDraft.id,
    financeReviewer = users.find(user => user.role === '记账员');
  edit(
    settlement,
    {
      收货单: r1,
      处置方式: '正常结算',
      限定客户: '',
      让步扣减依据: '',
      币种: s.docs[r1].fields['币种'] || 'CNY',
      汇率: s.docs[r1].fields['汇率'] || 1,
      合同扣减: 0,
      让步扣减: 0
    },
    s.docs[r1].lines.map(line => ({
      id: line.id,
      receiptLine: line.id,
      item: line.item,
      unit: line.unit,
      batch: line.batch,
      qty: 400,
      price: line.price,
      tax: line.tax || 0,
      qualityDisposition: '',
      adjust: 0,
      deductionIndicator: '',
      deductionStart: 0,
      deductionQty: 0,
      termsVersion: '',
      deductionReason: ''
    }))
  );
  act(settlement, 'submit', maker);
  act(settlement, 'approve', financeReviewer);
  act(settlement, 'execute');
  act(child(settlement, 'AP'), 'cancel', maker, {reason: 'SIM 演示发票由 AP-202609-0001 引用本结算版本登记'});
  const ap = id('AP');
  edit(
    ap,
    {供应商: s.docs[po].fields['供应商'], 发票号: 'SIM-PI-260901', 发票金额: 8000, 实收单: r1, 结算版本: settlement},
    [{id: 'L1', item: '葡萄糖', unit: 'kg', qty: 400, price: 20, tax: 0, discount: 0, source: r1, receiptLine: 'L1'}]
  );
  run(ap);
  const pending = create(s, modules, 'AP', maker);
  s = pending.s;
  edit(pending.id, {...s.docs[ap].fields, 发票号: 'SIM-PI-PENDING-002', 发票金额: 2437.5, 实收单: '', 结算版本: ''}, [
    {id: 'L1', item: '葡萄糖', unit: 'kg', qty: 125, price: 19.5, tax: 0, discount: 0, source: '', receiptLine: ''}
  ]);
  run(pending.id);
  // The approved 112.5 kg plan is issued in two parts: 100 kg posted and 12.5 kg awaiting warehouse review.
  const plan = id('PLAN');
  s.docs[plan].recipeSnapshot.lines[0].qty = 112.5;
  edit(plan, {开始时间: '2026-09-25T08:00', 结束时间: '2026-09-25T20:00'}, [{...s.docs[plan].lines[0], qty: 112.5}]);
  approve(plan);
  s = publishDemoPlanRoute(s, plan);
  act(plan, 'execute');
  const firstIssue = child(plan, 'ISS');
  edit(firstIssue, {}, [{...s.docs[firstIssue].lines[0], qty: 100}]);
  run(firstIssue);
  const ex = child(plan, 'EXEC');
  edit(
    ex,
    {实际用罐开始时间: '2026-09-25T08:00', 实际用罐结束时间: '2026-09-25T20:00', 工序产出量: 60},
    s.docs[ex].lines.map(line => ({...line, planned: 80, output: 60}))
  );
  run(ex); // WP-FIX QA-03: this report is a planned 80 kg charge of the 112.5 kg order; WP-FIX UI-04: the SIM output (60 kg) is entered, not preset
  const firstLot = s.workOrders[plan].materialLots[0].id;
  s = productionAction(
    s,
    'return',
    {
      order: plan,
      requestId: 'SIM-LINE-RETURN-001',
      date: '2026-09-30',
      lines: [{lot: firstLot, qty: 5}],
      reason: '线边余料单独成批隔离，等待独立质量复核'
    },
    executor
  );
  const pendingLineReturn = s.materialReturns.at(-1).id;
  const fin = child(ex, 'FIN');
  run(fin);
  const fq = child(fin, 'QC');
  run(fq);
  run(child(fq, 'REL'));
  const allocation = id('ALLOC');
  edit(allocation, {费用来源类型: '批准预估', 来源事件: 'SIM-九月制造费用批准预估表', 费用池: 700}, [
    {id: 'L1', object: plan, driver: 1, amount: 700}
  ]);
  run(allocation);
  // WP-FIX CST-04: the completion's process loss is judged by the independent reviewer before the period cost (SIM 正常工艺损耗).
  if (s.docs[fin].processLoss?.status === '待判定')
    s = processLossAction(
      s,
      {
        finish: fin,
        normal: s.docs[fin].processLoss.qty,
        abnormal: 0,
        reason: 'SIM-工艺复核：本批工序损耗属正常发酵工艺损耗',
        requestId: 'SIM-LOSS-' + fin
      },
      reviewer
    );
  const cost = child(fin, 'WIP');
  s = receiveDemoProductionCount(s, modules, {
    order: plan,
    targetWip: cost,
    date: '2026-09-30',
    line: [{lot: firstLot, actual: 15}],
    wip: 0
  }).s;
  run(cost);
  edit(
    id('JOINT'),
    {工单: plan, 联合批: plan, 联合成本: s.costRuns.at(-1).result.finished / 100, 回收价值: 0},
    s.docs[fin].lines.map((l, i) => ({
      id: 'L' + (i + 1),
      item: l.item,
      batch: l.batch,
      qty: l.qty,
      price: 20,
      classification: '联产品',
      recovery: 0,
      allocated: 0
    }))
  );

  // One sale: 40 kg, 800 yuan receivable, 1000 yuan received, 300 cleared.
  const so = id('SO'),
    salesPatch = contractOrderPatch(s, salesContract, 'SO', '2026-09-25', {L1: 40});
  edit(so, salesPatch.fields, salesPatch.lines);
  run(so);
  const shipment = child(so, 'SHIP');
  run(shipment);
  s = salesAction(
    s,
    'delivery',
    {
      shipment,
      requestId: 'SIM-DELIVERY-001',
      date: '2026-09-25',
      evidence: 'SIM-客户签收回单-001',
      lines: s.docs[shipment].lines.map(l => ({sourceLine: l.id, qty: l.qty}))
    },
    executor
  );
  const ar = child(shipment, 'AR');
  run(ar);
  const credit = id('CREDIT');
  edit(credit, {订单: so, 银行流水: 'SIM-BANK-IN-001', 到账金额: 1000, 分配金额: 500});
  run(credit);
  const cash = child(ar, 'CASH');
  edit(cash, {核销金额: 300, 到账金额: 1000, 银行流水: 'SIM-BANK-IN-001'}, [{id: 'L1', source: ar, amount: 300}]);
  run(cash);
  // A second shipment is partially signed, leaving both a warehouse and finance handoff.
  const extraSale = create(s, modules, 'SO', maker);
  s = extraSale.s;
  edit(extraSale.id, {...s.docs[so].fields}, [{...s.docs[so].lines[0], qty: 10}]);
  run(extraSale.id);
  const partialShipment = child(extraSale.id, 'SHIP');
  run(partialShipment);
  s = salesAction(
    s,
    'delivery',
    {
      shipment: partialShipment,
      requestId: 'SIM-DELIVERY-PARTIAL-002',
      date: '2026-09-25',
      evidence: 'SIM-分批签收回单-002',
      lines: [{sourceLine: s.docs[partialShipment].lines[0].id, qty: 4}]
    },
    executor
  );
  // A separate October delivery supplies the dashboard's second real period while the September partial shipment remains open.
  const octoberSale = create(s, modules, 'SO', maker);
  s = octoberSale.s;
  const octoberPatch = contractOrderPatch(s, salesContract, 'SO', '2026-10-01', {L1: 6});
  edit(
    octoberSale.id,
    {...s.docs[so].fields, ...octoberPatch.fields, 业务日期: '2026-10-01', 期间: '2026-10'},
    octoberPatch.lines
  );
  run(octoberSale.id);
  const octoberShipment = child(octoberSale.id, 'SHIP');
  edit(octoberShipment, {期间: '2026-10'});
  run(octoberShipment);
  s = salesAction(
    s,
    'delivery',
    {
      shipment: octoberShipment,
      requestId: 'SIM-DELIVERY-OCT-001',
      date: '2026-10-01',
      evidence: 'SIM-十月客户签收回单-001',
      lines: s.docs[octoberShipment].lines.map(l => ({sourceLine: l.id, qty: l.qty}))
    },
    executor
  );
  const octoberReceivable = child(octoberShipment, 'AR');
  edit(octoberReceivable, {期间: '2026-10'});
  run(octoberReceivable);
  // Registered asset with actual card balance and September depreciation.
  // WP-FIX PUR-20: the demo asset names its project, so it is bound to a SIM project budget version before submission.
  s = budgetAction(
    s,
    'createVersion',
    {
      project: s.docs[id('FA')].fields['项目'],
      name: 'SIM 项目预算（演练）',
      effective: '2026-09-01',
      lines: [{id: 'EQ', category: 'SIM 设备购置', amount: Number(s.docs[id('FA')].fields['预算'])}],
      requestId: 'SIM-BUDGET-FA'
    },
    maker
  );
  const projectBudget = s.budgetVersions.at(-1).id;
  s = budgetAction(s, 'approveVersion', {id: projectBudget, expectedSequence: 1}, reviewer);
  s = budgetAction(
    s,
    'bindDocument',
    {
      document: id('FA'),
      budgetVersion: projectBudget,
      line: 'EQ',
      project: s.docs[id('FA')].fields['项目'],
      requestId: 'SIM-BUDGET-BIND-FA'
    },
    maker
  );
  run(id('FA'));
  act(id('FA'), 'depreciate');
  s = assetAction(
    s,
    'capital',
    {
      name: '下游提取离心设备（演练）',
      supplier: '江南生物材料有限公司',
      department: '发酵车间',
      amount: 28800,
      date: '2026-09-25',
      evidence: 'SIM-设备到货签收单'
    },
    maker
  );
  const capital = s.capitalProjects.at(-1).id;
  s = assetAction(s, 'approveCapital', {project: capital}, reviewer);
  s = assetAction(
    s,
    'executeCapital',
    {
      project: capital,
      amount: 28800,
      date: '2026-09-26',
      evidence: 'SIM-设备安装调试及验收报告',
      requestId: 'SIM-CIP-ACCEPT-' + capital
    },
    executor
  );
  // A pending bank result has an instruction and holds its payable allocation.
  const payable = s.payables.find(p => p.source === ap);
  s = treasuryAction(
    s,
    'createPayment',
    {
      number: 'SIM-PAY-UNKNOWN-001',
      party: payable.supplier,
      amount: 100000,
      allocations: [{payable: payable.id, amount: 100000}],
      date: '2026-09-28'
    },
    maker
  );
  const instruction = s.paymentInstructions.at(-1);
  s = treasuryAction(s, 'approve', {instruction: instruction.id}, reviewer);
  s = treasuryAction(
    s,
    'result',
    {
      instruction: instruction.id,
      result: '结果未知',
      sequence: 1,
      eventId: 'SIM-BANK-TIMEOUT-001',
      evidence: '演练银行请求超时，须查询原指令'
    },
    executor
  );
  // A future configuration draft can be simulated, approved and published.
  const old = ruleAt(s, 'unit', '生物多糖B:袋');
  s = configAction(
    s,
    'draft',
    {id: old.id, effective: '2026-10-01', content: {...old.content, packageSpec: '22kg/袋', factor: 22}},
    admin
  ).s;
  // Rejected work is retained with original review evidence.
  act(id('PR'), 'submit', maker);
  act(id('PR'), 'reject', reviewer, {reason: '请补充采购用途和需求日期核对依据'});
  // The interface workbench starts with real simulated operations in three states.
  for (const [document, eventId, outcome] of [
    [po, 'SIM-U8-ORDER', '成功'],
    [r1, 'SIM-U8-RECEIPT', '失败'],
    [ap, 'SIM-U8-INVOICE', '未知已接收']
  ]) {
    s = integrationAction(s, 'enqueue', {document, eventId}, admin);
    s = integrationAction(s, 'send', {id: eventId, outcome}, admin);
  }
  act(id('MIG'), 'submit', maker);
  act(id('MIG'), 'approve', reviewer);
  const importRows = openingSample();
  importRows[0].qty = '38.5';
  s = importAction(
    s,
    'create',
    {
      number: 'SIM-OPENING-DIFFERENCE',
      period: '2026-09',
      cutoff: '2026-08-31',
      legacyDocument: id('MIG'),
      lines: importRows,
      reference: openingSample()
    },
    admin
  );
  s = importAction(s, 'validate', {id: s.importJobs.at(-1).id}, admin);
  // A real partial warehouse transfer retains 7.5 kg in transit; its 2.5 kg
  // return request is pending independent review, leaving 5 kg receivable.
  const mov = id('MOV');
  edit(mov, {调入位置: '待检区 A-02'}, [{id: 'L1', batch: 'RM20260901', qty: 20, location: '待检区 A-02'}]);
  run(mov);
  s = transferAction(
    s,
    'receive',
    {
      document: mov,
      line: 'L1',
      qty: 12.5,
      date: '2026-09-26',
      requestId: 'SIM-MOV-RECEIPT',
      reason: '演练分车到货签收'
    },
    executor
  );
  s = transferAction(
    s,
    'difference',
    {
      document: mov,
      line: 'L1',
      qty: 2.5,
      date: '2026-09-30',
      decision: '退回调出库',
      requestId: 'SIM-MOV-DIFFERENCE',
      reason: '演练包装破损，申请带控制退回原库'
    },
    maker
  );
  const amendment = contractAction(
    s,
    'amend',
    {
      contract: purchaseContract,
      date: '2026-09-30',
      effective: '2026-10-01',
      reason: '新增采购额度，下月新订单采用21元/kg'
    },
    maker
  );
  s = amendment.s;
  edit(amendment.id, {本方签署日期: '2026-09-30', 对方签署日期: '2026-09-30', 签署证据: 'SIM-采购补充协议签署原件'}, [
    {...s.docs[amendment.id].lines[0], qty: 1200, price: 21, limit: 25200}
  ]);
  run(amendment.id);
  // Pending warehouse work carries real approved business sources.
  act(po, 'execute', executor, {quantities: {L1: 37.5}, requestId: 'SIM-PENDING-RECEIPT'});
  const pendingReceipt = child(po, 'RCV');
  edit(
    pendingReceipt,
    {
      车次: 'SIM-TRIP-PENDING',
      供方批号: 'SIM-SUP-PENDING',
      磅单号: 'SIM-WB-PENDING',
      地磅编号: 'SIM-SCALE-01',
      毛重时间: '2026-09-25T12:00',
      毛重: 62.5,
      皮重时间: '2026-09-25T13:00',
      皮重: 25
    },
    [{...s.docs[pendingReceipt].lines[0], batch: 'RM20260930-PENDING'}]
  );
  act(pendingReceipt, 'submit', maker);
  const pendingIssue = id('ISS');
  edit(pendingIssue, {工单: plan, 库位: s.docs[child(plan, 'ISS')].fields['库位']}, [
    {...s.docs[child(plan, 'ISS')].lines[0], qty: 12.5, returned: 0}
  ]);
  /* WP-FIX UI-15: header location follows the lot */ act(pendingIssue, 'submit', maker);
  run(id('RD'));
  const sampleTrial = s.researchTrials.find(r => r.project === id('RD'));
  s = otherStockAction(
    s,
    'request',
    {
      purpose: '研发样品领用',
      source: id('RD'),
      trial: sampleTrial.id,
      trialLine: sampleTrial.planSnapshot.lines[0].id,
      batch: 'RM20260901',
      qty: 3.75,
      date: '2026-09-30',
      reason: '演练小试取样申请，经批准领用'
    },
    maker,
    modules
  );
  const other = s.otherStock.at(-1).id;
  s = otherStockAction(s, 'approve', {id: other}, reviewer, modules);
  s = otherStockAction(s, 'execute', {id: other}, executor, modules);
  for (const code of ['FIN', 'EXEC', 'WIP', 'AR', 'CASH', 'PAY', 'QC', 'REL', 'SET', 'SHIP', 'RCV']) {
    const original = s.docs[id(code)];
    if (original?.status === '草稿' && !original.source)
      act(original.id, 'cancel', maker, {reason: '改由已批准业务来源生成作业，保留原准备记录'});
  }
  s.demoVersion = 'v1.3-20260930-complete-flows';
  s.demoScenarios = {
    contracts: {purchase: purchaseContract, sales: salesContract, amendment: amendment.id},
    purchase: {order: po, receipts: [r1, r2], invoice: ap},
    manufacturing: {order: plan, output: fin, cost, pendingLineReturn},
    sales: {order: so, shipment, partialShipment, receivable: ar, cash},
    asset: id('FA'),
    capital,
    other,
    pendingReceipt,
    pendingIssue,
    payment: instruction.id,
    transfer: mov
  };
  return s;
}
