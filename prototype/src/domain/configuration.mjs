import {validateCompliancePolicy, simulateCompliancePolicy} from './compliance-configuration.mjs';
import {effectiveMaterialChoices} from './material-coding.mjs';
import {
  warehouseConfigurationImpact,
  validateWarehouseConfiguration,
  requireWarehouseChangeSafe
} from './warehouse-configuration.mjs';
import {validateProductionRoute, simulateProductionRoute} from './production-route.mjs';
import {auxiliaryRequirements} from './voucher-auxiliary.mjs';
import {validateResourceFitRule, simulateResourceFit} from './resource-adaptation.mjs';
import {validateMaterialCodingRule} from './material-coding.mjs';
import {
  configurationFingerprint,
  stableConfigurationValue,
  configurationScopeDimensions,
  resolveConfiguration,
  configurationSnapshot,
  validateConfigurationOverlap
} from './configuration-rules.mjs';
import {packageRules} from './configuration-rules.mjs';
import {physicalQuantity} from './configuration-rules.mjs';
import {quantityFactor} from './configuration-rules.mjs';
import {ruleAt} from './configuration-rules.mjs';
import {
  requireAccess,
  permissionOperations,
  resolveUser,
  recordAllowed,
  moduleAllowed,
  operationAllowed,
  systemAdministrators
} from './authorization.mjs';
import {copy, requireThat as check, nextId, audit, quantity, scaled, pairJournal, validDate} from './core.mjs';
import {validateHazardZone, hazardZoneSimulation, requireHazardZoneTrial, hazardZoneImpact} from './hazard.mjs'; // F-HAZ-N01..N04
import {firstUseProduct, simulateCleaningStandard, validateCleaningStandardRule} from './cleaning-standard.mjs';
import {
  simulateOutsourcingTerms,
  simulatePricePolicy,
  validateOutsourcingTerms,
  validatePricePolicy
} from './commercial-configuration.mjs';
import {
  inspectionConfigurationImpact,
  upgradeBootstrapInspectionConfiguration,
  validateInspectionConfiguration
} from './inspection-configuration.mjs';
import {simulateRecoveryPolicy, validateRecoveryPolicyConfiguration} from './recovery-policy.mjs';
import {validateQualificationMatrix} from './qualification-matrix.mjs';
import {validateWeighingScale, validateWeighingTolerance} from './weighing-control.mjs';
import {simulateOutputClassification, validateOutputClassificationConfiguration} from './output-classification.mjs';
import {initializeOrganizationModel} from './organization.mjs';
import {
  initializeF8aConfigurations,
  validateUnitSystem,
  validateProductFamily,
  validateUnitRuleBase,
  validateClassBaseUnit,
  validateClassRequiredFields
} from './master-data-configuration.mjs'; // WP-FIX F8a (Q01–Q03, Q08)
import {
  initializeF8bConfigurations,
  simApprovalRoutes,
  validateApprovalRoute,
  validatePost,
  validateDutySeparation,
  approvalRouteText
} from './post-authorization.mjs'; // WP-FIX F8b (Q13)
import {
  validateCurrencyPolicy,
  validateCostObjectPolicy,
  validatePeriodReopenPolicy,
  costingInventoryMethods,
  recoveryValueModes,
  f8cSimConfigurations
} from './finance-policy.mjs'; // WP-FIX F8c (Q07/Q10/Q11)
import {f8dConfigurationTypes, validateF8dConfiguration, f8dSimConfigurations} from './f8d-configuration.mjs'; // WP-FIX F8d (Q11/Q12/Q13)
import modulesJson from '../modules.json' with {type: 'json'};
export {snapshotUnits} from './snapshot-units.mjs';
// F-AUTH-N01/N04: technical administrators never hold a business duty role (审核员, 执行员, 记账员) or approval,
// payment or posting operations, whatever a grant names; their own 执行 covers technical operations only.

export const configurationTypes = [
  {key: 'organization', name: '组织与账簿', owner: '系统管理员'},
  {key: 'person', name: '人员与账号关系', owner: '系统管理员'},
  {key: 'department', name: '部门与成本中心', owner: '系统管理员'},
  {key: 'warehouse', name: '仓库与库位', owner: '系统管理员'},
  {key: 'unit', name: '计量与包装', owner: '系统管理员'},
  {key: 'account', name: '会计科目', owner: '经办员'},
  {key: 'posting', name: '凭证规则', owner: '经办员'},
  {key: 'cashflow', name: '现金流项目映射', owner: '经办员'},
  {key: 'approval', name: '审批路由', owner: '系统管理员'},
  {key: 'permission', name: '岗位与数据权限', owner: '系统管理员'},
  {key: 'costing', name: '计价与成本方法', owner: '经办员'},
  {key: 'quality', name: '质量与用途规则', owner: '系统管理员'},
  {key: 'periodTransfer', name: '自定义期末转账', owner: '经办员'},
  {key: 'invoiceTolerance', name: '采购发票价税容差', owner: '经办员'},
  {key: 'exportMarket', name: '出口市场准入与单证清单', owner: '系统管理员'},
  {key: 'inspection', name: '检验标准与方法', owner: '系统管理员'},
  {key: 'resourceFit', name: '资源容量与适配', owner: '经办员'},
  {key: 'cleaningMatrix', name: '清洗标准与有效期', owner: '经办员'},
  {key: 'productionRoute', name: '产品工艺路线', owner: '经办员'},
  {key: 'recoveryPolicy', name: '回收物再投策略', owner: '经办员'},
  {key: 'outputClassification', name: '联副产品分类策略', owner: '经办员'},
  {key: 'compliancePolicy', name: '监管分类与证照要求', owner: '经办员'},
  {key: 'pricePolicy', name: '价格与毛利例外政策', owner: '经办员'},
  {key: 'outsourcingTerms', name: '委外条款模板', owner: '经办员'},
  {key: 'materialCoding', name: '物料编码规则', owner: '系统管理员'},
  {key: 'materialClass', name: '存货分类', owner: '系统管理员'},
  {key: 'transport', name: '运输方式', owner: '系统管理员'},
  {key: 'template', name: '表单与打印模板', owner: '系统管理员'},
  {key: 'interface', name: '接口与映射', owner: '系统管理员'},
  {key: 'dictionary', name: '收发类别与业务字典', owner: '系统管理员'},
  {key: 'seed', name: '菌种代次规则', owner: '系统管理员'},
  {key: 'researchStage', name: '研发阶段与推进规则', owner: '系统管理员'},
  {key: 'hazardZone', name: '库区危险物料限制', owner: '经办员'}, // F-HAZ-N01: drafted by the safety officer (经办员), approved by a separate reviewer
  {key: 'qualificationEventMatrix', name: '证照—事件矩阵', owner: '经办员'}, // WP-FIX PUR-10/PUR-10b (Q09)
  {key: 'weighingTolerance', name: '投料称量容差', owner: '经办员'},
  {key: 'weighingScale', name: '秤量程与分度', owner: '经办员'}, // WP-FIX QA-03 (Q08)
  {key: 'budgetBasis', name: '项目预算口径', owner: '经办员'}, // WP-FIX PUR-02 (Q11)
  {key: 'paymentTerm', name: '付款条件账期', owner: '经办员'},
  {key: 'overdueShipmentStop', name: '逾期停发宽限天数', owner: '经办员'}, // WP-FIX SAL-05 (Q10)
  {key: 'overShipmentTolerance', name: '收发数量容差', owner: '经办员'}, // WP-FIX SAL-10 (Q10) / PUR-07 (Q08)
  {key: 'receiptMeasurementBasis', name: '收货计量与结算量口径', owner: '经办员'},
  {key: 'qualityPriceTerms', name: '采购质价扣款规则', owner: '经办员'}, // WP-FIX PUR-06 / PUR-16 (Q08)
  {key: 'batchMergeRule', name: '多罐合批规则', owner: '经办员'}, // WP-FIX QA-04
  {key: 'coaTemplate', name: 'COA 模板', owner: '经办员'},
  {key: 'labelTemplate', name: '标签版本', owner: '经办员'},
  {key: 'shipmentShelfLife', name: '发货剩余效期要求', owner: '经办员'}, // WP-FIX QA-09 / SAL-14 (Q05/Q06)
  {key: 'qualityReleaseDuty', name: '质量放行职责分离', owner: '系统管理员'}, // WP-FIX QA-02 (Q13)
  {key: 'containmentScope', name: '偏差遏制冻结范围', owner: '经办员'}, // WP-FIX UI-17 (Q06)
  {key: 'unitSystem', name: '计量单位体系', owner: '系统管理员'},
  {key: 'productFamily', name: '产品族', owner: '系统管理员'}, // WP-FIX MD-01 (Q08) / MD-04 (Q01/Q03)
  {key: 'post', name: '具名岗位', owner: '系统管理员'},
  {key: 'dutySeparation', name: '职责互斥规则', owner: '系统管理员'}, // WP-FIX ORG-01 (Q13)
  {key: 'currencyPolicy', name: '外币与汇率政策', owner: '经办员'},
  {key: 'costObject', name: '成本对象与辅助生产分配', owner: '经办员'},
  {key: 'periodReopen', name: '撤回截止与反关账政策', owner: '经办员'}, // WP-FIX SAL-17 (Q10/Q11) / CST-11 (Q11)
  ...f8dConfigurationTypes // WP-FIX INT-01 (Q12/Q13) / DSH-01 (Q11/Q13) / MIG-01 (Q12): interfaceRoute, dashboardKpi, migrationTemplate
];
export const impactTrackedConfigurationTypes = new Set([
  'cashflow',
  'posting',
  'unit',
  'costing',
  'account',
  'person',
  'permission',
  'approval',
  'template',
  'transport',
  'quality'
]);
impactTrackedConfigurationTypes.add('warehouse');
impactTrackedConfigurationTypes.add('compliancePolicy');
impactTrackedConfigurationTypes.add('pricePolicy');
impactTrackedConfigurationTypes.add('outsourcingTerms');
impactTrackedConfigurationTypes.add('resourceFit');
impactTrackedConfigurationTypes.add('cleaningMatrix');
impactTrackedConfigurationTypes.add('productionRoute');
impactTrackedConfigurationTypes.add('materialCoding');
impactTrackedConfigurationTypes.add('materialClass');
impactTrackedConfigurationTypes.add('invoiceTolerance');
impactTrackedConfigurationTypes.add('exportMarket');
impactTrackedConfigurationTypes.add('hazardZone'); // F-HAZ-N04: zone stock and inbound documents are listed before publication
impactTrackedConfigurationTypes.add('inspection');
impactTrackedConfigurationTypes.add('recoveryPolicy');
impactTrackedConfigurationTypes.add('outputClassification');
for (const type of ['qualificationEventMatrix', 'weighingTolerance', 'weighingScale'])
  impactTrackedConfigurationTypes.add(type); // WP-FIX F2
impactTrackedConfigurationTypes.add('budgetBasis'); // WP-FIX PUR-02: new budget versions take the new basis; frozen versions keep theirs
for (const type of [
  'paymentTerm',
  'overdueShipmentStop',
  'overShipmentTolerance',
  'receiptMeasurementBasis',
  'qualityPriceTerms'
])
  impactTrackedConfigurationTypes.add(type); // WP-FIX F7a
for (const type of ['batchMergeRule', 'coaTemplate', 'labelTemplate', 'shipmentShelfLife', 'qualityReleaseDuty'])
  impactTrackedConfigurationTypes.add(type); // WP-FIX F7b
impactTrackedConfigurationTypes.add('containmentScope');
for (const type of ['interfaceRoute', 'dashboardKpi', 'migrationTemplate']) impactTrackedConfigurationTypes.add(type); // WP-FIX F8d: later events, views and import jobs use the new version
for (const type of ['currencyPolicy', 'costObject', 'periodReopen']) impactTrackedConfigurationTypes.add(type); // WP-FIX F8c: later facts use the new version; recorded facts keep the version they cite
impactTrackedConfigurationTypes.add('recallValuation'); // WP-FIX AUD-1-quality-production-12 (QA-17): later recalls take the new basis; generated value records keep the version they cite
for (const type of ['changeoverWait', 'trialBatchConversion', 'limsInbound']) impactTrackedConfigurationTypes.add(type); // WP-FIX CLOSE-qa11-config: later plans, conversions and inbound results use the new version; recorded ones keep the version they cite
for (const type of ['voucherAccounts', 'batchNumbering', 'demoEvidence']) impactTrackedConfigurationTypes.add(type); // WP-FIX CLOSE-ui-p2: later vouchers, batch numbers and demo states use the new version; recorded ones keep the version they cite
for (const type of ['post', 'dutySeparation']) impactTrackedConfigurationTypes.add(type); // WP-FIX F8b (Q13): later approvals and checks use the new version; records already approved keep theirs // WP-FIX UI-17: new containments take the new scope; registered ones keep theirs
export const defaultAccounts = [
  ['1002', '银行存款', '资产', '借'],
  ['1122', '应收账款', '资产', '借'],
  ['1123', '预付账款', '资产', '借'],
  ['1131', '合同资产', '资产', '借'],
  ['122101', '待核对客户退款', '资产', '借'],
  ['122102', '损失待收回款', '资产', '借'],
  ['1403', '原材料', '资产', '借'],
  ['1405', '库存商品', '资产', '借'],
  ['1406', '发出商品', '资产', '借'],
  ['1901', '待处理财产损溢', '资产', '借'],
  ['1409', '存货跌价准备', '资产', '贷'],
  ['1601', '固定资产', '资产', '借'],
  ['1602', '累计折旧', '资产', '贷'],
  ['1603', '固定资产减值准备', '资产', '贷'],
  ['1604', '在建工程', '资产', '借'],
  ['1606', '固定资产清理', '资产', '借'],
  ['220201', '应付暂估', '负债', '贷'],
  ['220202', '应付货款', '负债', '贷'],
  ['2202', '应付账款', '负债', '贷'],
  ['2203', '合同负债', '负债', '贷'],
  ['222101', '进项税额', '资产', '借'],
  ['222102', '销项税额', '负债', '贷'],
  ['4001', '实收资本', '权益', '贷'],
  ['4103', '本年利润', '权益', '贷'],
  ['5001', '生产成本', '成本', '借'],
  ['5101', '制造费用', '成本', '借'],
  ['6001', '主营业务收入', '损益', '贷'],
  ['6401', '主营业务成本', '损益', '借'],
  ['6602', '管理费用', '损益', '借'],
  ['6701', '资产减值损失', '损益', '借']
];
export function initializeDomain(s) {
  if (s.domainVersion === 3) {
    initializeOrganizationModel(s);
    initializeMrbApprovalRoute(s);
    initializeDefaultAccounts(s);
    initializeInspectionStandards(s);
    initializeCatalogs(s);
    initializeResearchStageRule(s);
    initializeCommercialConfigurations(s);
    return s;
  }
  s.domainVersion = 3;
  s.organization = s.batches[0]?.org || '示例化工生物 · 一工厂';

  s.openingStocks = copy(s.batches);
  s.openingPeriod = '2026-09';
  s.openingLedger = s.batches.map(b => ({
    account: b.account || '1403 原材料',
    debit: b.cost,
    credit: 0,
    aux: b.id,
    org: b.org
  }));
  s.openingLedger.push({
    account: '4001 实收资本',
    debit: 0,
    credit: s.batches.reduce((n, b) => n + b.cost, 0),
    aux: '期初',
    org: s.organization
  });
  const add = (type, key, name, content) =>
    s.configuration.push({
      id: nextId(s, 'CFG'),
      type,
      key,
      name,
      content,
      version: 1,
      status: '有效',
      effective: '2026-01-01',
      org: s.organization,
      maker: 'u5',
      reviewer: 'u2',
      publisher: 'u5',
      evidence: '原型演练配置；正式启用前须企业确认',
      history: []
    });
  add('organization', 'default', '示例化工生物主账簿', {
    organization: s.organization,
    book: '主账簿',
    currency: 'CNY',
    period: '2026-09'
  });
  // WP-FIX CST-06 (Q07/Q11): the depreciation expense account of a department is a SIM value for a new demo state only.
  add('department', 'FERMENT', '发酵车间', {
    code: 'FERMENT',
    name: '发酵车间',
    costCenter: '制造中心',
    parent: '一工厂',
    depreciationAccount: '5101 制造费用',
    depreciationBasis: 'SIM 演练：生产车间设备折旧进制造费用；正式去向待企业确认（Q07/Q11）'
  });
  add('warehouse', 'RM', '原料库', {
    code: 'RM',
    name: '原料库',
    locations: ['原料库 A-01', '待检区 A-02'],
    quarantineLocations: ['待检区 A-02'],
    owner: '本法人'
  });
  add('warehouse', 'FG', '成品库', {
    code: 'FG',
    name: '成品库',
    locations: ['成品库 C-02', '退货待检区'],
    quarantineLocations: ['退货待检区'],
    owner: '本法人'
  });
  for (const [key, factor] of [
    ['kg', 1],
    ['t', 1000],
    ['g', 0.001]
  ])
    add('unit', `*:${key}`, key + ' → kg', {item: '*', unit: key, base: 'kg', factor, precision: 6});
  for (const [item, factor] of [
    ['葡萄糖', 25],
    ['玉米淀粉', 25],
    ['生物多糖A', 25],
    ['生物多糖B', 20]
  ])
    add('unit', `${item}:袋`, `${item} ${factor}kg/袋`, {
      item,
      unit: '袋',
      packageSpec: `${factor}kg/袋`,
      base: 'kg',
      factor,
      precision: 6
    });
  for (const [code, name, category, direction] of defaultAccounts)
    add('account', code, `${code} ${name}`, {
      code,
      name,
      category,
      direction,
      auxiliary: ['1122', '220202', '2202'].includes(code) ? '客商' : '可选'
    });
  add('posting', 'RCV:采购暂估', '采购实收暂估', {debit: '1403 原材料', credit: '220201 应付暂估', autoReview: false});
  add('periodTransfer', 'EXPENSE-RECLASS', '费用重分类转账（演练）', {
    sources: ['6602'],
    target: '6401',
    basis: '期末余额',
    ratio: 10
  });
  add('costing', 'default', '演练成本政策', {
    inventory: '批次实际成本',
    wip: '分项约当',
    materialCompletion: 1,
    processingCompletion: 0.5,
    joint: '相对售价'
  });
  // WP-FIX ORG-02 (Q13): SIM approval routes name posts, not accounts; the SIM posts come from initializeF8bConfigurations.
  for (const [key, name, content] of simApprovalRoutes) add('approval', key, name, content);
  add('quality', 'default', '按批次与用途控制', {
    releasedOnly: true,
    expiryRequired: false,
    market: '国内',
    sampling: '按受控标准',
    ruleSource: '原型演练'
  });
  add('template', 'default', '标准单据模板', {
    title: '示例化工生物业务单据',
    columns: ['物料', '数量', '单位', '单价'],
    footer: '经办 / 复核 / 日期',
    customFields: []
  });
  add('template', 'LEDGER', '财务报表模板', {
    title: '示例化工生物财务报表',
    columns: ['项目', '金额'],
    footer: '编制 / 复核 / 日期',
    customFields: []
  });
  add('interface', 'U8', 'U8模拟映射', {
    source: 'ERP',
    target: 'U8',
    writer: 'ERP',
    mode: '模拟',
    key: '事件ID',
    version: '对象版本'
  });
  add('materialClass', 'FOOD', '食品配料', {
    parent: '',
    usage: '食品配料',
    market: '国内',
    quality: '食品级质量标准 V1',
    base: 'kg'
  });
  add('transport', 'ROAD', '公路运输', {name: '公路运输', documents: ['RCV', 'SHIP'], evidenceRequired: false});
  add('dictionary', 'inventory', '库存业务类别', {
    values: ['采购入库', '生产领料', '生产退料', '完工入库', '销售出库', '销售退回', '调拨', '盘点调整', '其他收发']
  });
  add('dictionary', 'other-stock', '其他收发用途（演练）', {values: ['研发样品领用', '设备维护领用', '未用余料退库']});
  add('seed', 'default', '菌种代次演练规则', {maxGeneration: 5, evidenceRequired: true});
  initializeOrganizationModel(s);
  initializeInspectionStandards(s);
  initializeCatalogs(s);
  initializeResearchStageRule(s);
  initializeCommercialConfigurations(s);
  initializeC4Configurations(s);
  initializeWeighingConfigurations(s);
  initializeBudgetConfigurations(s);
  initializeTradeParameterConfigurations(s);
  initializeF7bConfigurations(s);
  initializeF7cConfigurations(s);
  initializeF8aConfigurations(s);
  initializeF8bConfigurations(s); // WP-FIX F8b: SIM posts and the duty-separation matrix (Q13)
  for (const [type, key, name, content, status, evidence] of f8dSimConfigurations())
    s.configuration.push({
      id: nextId(s, 'CFG'),
      type,
      key,
      name,
      content: copy(content),
      version: 1,
      status,
      effective: '2026-01-01',
      org: s.organization,
      maker: 'u1',
      reviewer: 'u2',
      publisher: 'u5',
      evidence,
      history: [],
      sourceKind: '演示资料',
      sourceConfirmed: false
    }); // WP-FIX F8d (Q11/Q12/Q13): SIM U8 route and indicator records, everything else 待企业确认
  for (const [type, key, name, content, status, evidence] of f8cSimConfigurations())
    s.configuration.push({
      id: nextId(s, 'CFG'),
      type,
      key,
      name,
      content: copy(content),
      version: 1,
      status,
      effective: '2026-01-01',
      org: s.organization,
      maker: 'u1',
      reviewer: 'u2',
      publisher: 'u5',
      evidence,
      history: [],
      sourceKind: '演示资料',
      sourceConfirmed: false
    }); // WP-FIX F8c (Q10/Q11): SIM currency and cost-object policies, reopen policy 待企业确认
  return s;
}
function initializeC4Configurations(s) {
  const addStrict = (type, key, name, content) => {
    if (s.configuration.some(row => row.type === type && row.key === key && row.org === s.organization)) return;
    const row = {
      id: nextId(s, 'CFG'),
      type,
      key,
      name,
      content: copy(content),
      version: 1,
      status: '有效',
      effective: '2026-01-01',
      org: s.organization,
      maker: 'u1',
      reviewer: 'u2',
      publisher: 'u5',
      evidence: 'SIM 演练策略；正式启用前须由工艺与财务共同确认并替换',
      history: [],
      contractVersion: 1,
      scope: {},
      attachments: [],
      sourceKind: '演示资料',
      sourceConfirmed: false
    };
    s.configuration.push(row);
    row.approvedFingerprint = configurationFingerprint(row);
    row.publishedFingerprint = row.approvedFingerprint;
  };
  addStrict('costing', 'joint-default', '联副产品成本政策（演练）', {
    inventory: '批次实际成本',
    wip: '分项约当',
    materialCompletion: 1,
    processingCompletion: 0.5,
    joint: '相对售价'
  });
  addStrict('recoveryPolicy', '葡萄糖:发酵制造:发酵制造', '葡萄糖同线回收再投策略（演练）', {
    item: '葡萄糖',
    sourceRoute: '发酵制造',
    targetRoute: '发酵制造',
    concentrationType: '质量分数',
    denominator: '溶液质量',
    unit: 'kg',
    maxRatio: 0.5,
    valueMode: '数量控制（不计价）',
    supported: true,
    recoveredItem: '回收母液',
    reuseBasis: '接收工单投料比例',
    basis:
      'SIM 同线数量控制；回收料身份「回收母液」与再投比例口径（接收工单投料比例）为演示参数；跨线和计价模式待企业确认（Q07/Q11）'
  });
  addStrict('outputClassification', '生物多糖A:发酵制造', '生物多糖A发酵产出分类（演练）', {
    product: '生物多糖A',
    route: '发酵制造',
    outputs: [
      {item: '生物多糖A', classification: '联产品', basis: 'SIM 主产品分类'},
      {item: '生物多糖B', classification: '副产品', basis: 'SIM 副产品分类'}
    ],
    requiredConfirmations: ['工艺', '财务'],
    costPolicyKey: 'joint-default',
    allocationMethod: '相对售价',
    allocationBase: '批准完工产量与相对售价',
    allocationSource: '已确认完工成本及批准价格依据',
    basis: 'SIM 联副产品分类与分配方法；正式启用前须工艺与财务共同确认'
  });
}
// WP-FIX PUR-02 (Q11): a SIM project-budget basis record for a new demo state only; saved states are not upgraded and stop
// budget work with a 待企业确认 message until the enterprise publishes its basis.
function initializeBudgetConfigurations(s) {
  s.configuration.push({
    id: nextId(s, 'CFG'),
    type: 'budgetBasis',
    key: 'default',
    name: '项目预算口径（SIM 演练）',
    content: {
      taxBasis: '不含税',
      basis: 'SIM 演练：项目预算按不含税人民币计量，外币按单据汇率折算；正式口径待企业确认（Q11）后替换'
    },
    version: 1,
    status: '有效',
    effective: '2026-01-01',
    org: s.organization,
    maker: 'u1',
    reviewer: 'u2',
    publisher: 'u5',
    evidence: 'SIM 演练预算口径；含税或不含税待企业确认（Q11）',
    history: [],
    sourceKind: '演示资料',
    sourceConfirmed: false
  });
}
// WP-FIX F7a (§7.1): SIM records of the sales and receiving parameters for a new demo state only. Saved states are not
// upgraded: without a published payment term a receivable has no due date, and an overdue item, a quantity above the
// order or a receipt difference stops with a 待企业确认 message until the enterprise publishes its values.
function initializeTradeParameterConfigurations(s) {
  const add = (type, key, name, content, status = '有效', evidence) =>
    s.configuration.push({
      id: nextId(s, 'CFG'),
      type,
      key,
      name,
      content: copy(content),
      version: 1,
      status,
      effective: '2026-01-01',
      org: s.organization,
      maker: 'u1',
      reviewer: 'u2',
      publisher: 'u5',
      evidence,
      history: [],
      sourceKind: '演示资料',
      sourceConfirmed: false
    });
  add(
    'paymentTerm',
    '月结30日',
    '付款条件「月结30日」账期（SIM 演练）',
    {days: 30, basis: 'SIM 演练：收入确认日起30日到期；正式账期待企业确认（Q10）'},
    '有效',
    'SIM 演练账期；付款条件与账期待企业确认（Q10）'
  );
  add(
    'overdueShipmentStop',
    '销售',
    '逾期停发宽限天数（SIM 演练）',
    {graceDays: 0, basis: 'SIM 演练：到期次日即逾期停发；宽限天数待企业确认（Q10）'},
    '有效',
    'SIM 演练宽限天数；正式口径待企业确认（Q10）'
  );
  add(
    'overShipmentTolerance',
    '销售',
    '销售超发容差（待企业确认）',
    {percent: '待企业确认', basis: '超发容差及其信用占用口径待企业确认（Q10）'},
    '待企业确认',
    '未经企业确认：超过订单数量的发货被拦截'
  );
  add(
    'overShipmentTolerance',
    '采购',
    '采购收货容差（待企业确认）',
    {percent: '待企业确认', basis: '收货容差待企业确认（Q08）'},
    '待企业确认',
    '未经企业确认：超过订单数量的收货被拦截'
  );
  add(
    'receiptMeasurementBasis',
    '*',
    '收货计量与结算量口径（SIM 演练）',
    {
      settlementQuantity: '实收量',
      tolerancePercent: 0,
      basis: 'SIM 演练：以实收量结算，发货量、毛皮净、罐增量与实收的任何差异进入计量复核；正式口径待企业确认（Q08）'
    },
    '有效',
    'SIM 演练计量口径；收货模式、计量设备与容差待企业确认（Q08）'
  );
}
// WP-FIX F7b (§7.1): SIM records for a new demo state only; saved states are not upgraded. Without a merge rule a
// completion merges reports of one work order only; without a COA template, label version or shelf-life requirement the
// shipment records that the control is not configured; the quality-release duty separation is marked 待企业确认 (Q13).
function initializeF7bConfigurations(s) {
  const add = (type, key, name, content, status = '有效', evidence) =>
    s.configuration.push({
      id: nextId(s, 'CFG'),
      type,
      key,
      name,
      content: copy(content),
      version: 1,
      status,
      effective: '2026-01-01',
      org: s.organization,
      maker: 'u1',
      reviewer: 'u2',
      publisher: 'u5',
      evidence,
      history: [],
      sourceKind: '演示资料',
      sourceConfirmed: false
    });
  add(
    'batchMergeRule',
    '生物多糖A',
    '生物多糖A多罐合批规则（SIM 演练）',
    {
      crossOrder: true,
      sameRoute: true,
      basis: 'SIM 演练：同产品、同路线、已完成报工且无生产偏差的发酵罐批可合并进入后处理；正式规则须工艺质量批准'
    },
    '有效',
    'SIM 演练合批规则；须由工艺与质量批准后替换'
  );
  add(
    'coaTemplate',
    '生物多糖A',
    '生物多糖A COA 模板（SIM 演练）',
    {
      item: '生物多糖A',
      family: '水溶胶',
      title: '生物多糖A检验报告（COA）',
      items: ['含量'],
      basis: 'SIM 演练：按产品族列示检验项目；正式模板待企业确认（Q05/Q06）'
    },
    '有效',
    'SIM 演练 COA 模板；正式模板与适用标准待企业确认（Q05/Q06）'
  );
  add(
    'coaTemplate',
    '生物多糖B',
    '生物多糖B COA 模板（SIM 演练）',
    {
      item: '生物多糖B',
      family: '水溶胶',
      title: '生物多糖B检验报告（COA）',
      items: ['含量', '凝胶强度', '致病菌'],
      basis: 'SIM 演练：生物多糖B独立 COA，不沿用生物多糖A模板；正式模板待企业确认（Q05/Q06）'
    },
    '有效',
    'SIM 演练 COA 模板；正式模板与适用标准待企业确认（Q05/Q06）'
  );
  add(
    'shipmentShelfLife',
    '*',
    '发货剩余效期要求（SIM 演练）',
    {minRemainingDays: 30, basis: 'SIM 演练：有效期批次发货时剩余效期不少于 30 天；客户或市场的正式要求待企业确认'},
    '有效',
    'SIM 演练剩余效期；正式要求待企业确认'
  );
  add(
    'qualityReleaseDuty',
    'default',
    '质量放行与生产复核职责分离（待企业确认）',
    {
      conflictingDuties: ['称量复核', '过程复核'],
      enforcement: '待企业确认',
      basis: '具名质量放行岗位与授权矩阵待企业确认（Q13）；确认前放行记录列示职责冲突'
    },
    '待企业确认',
    '未经企业确认：质量放行岗位与授权矩阵（Q13）'
  );
}
// WP-FIX UI-17 (Q06, §7.1): the scope a manual deviation containment freezes is a configuration record. The new demo state
// carries a SIM record (处置数量, as §14.4 U06 expects); 整批 keeps the whole lot frozen until the disposition is closed.
// Saved states are not upgraded.
// Without a record a containment freezes the disposition quantity as before; a 待企业确认 record stops a partial one.
function initializeF7cConfigurations(s) {
  s.configuration.push({
    id: nextId(s, 'CFG'),
    type: 'containmentScope',
    key: 'MRB',
    name: '人工偏差遏制冻结范围（SIM 演练）',
    content: {
      scope: '处置数量',
      basis:
        'SIM 演练：人工偏差按处置数量登记遏制冻结（§14.4 U06：同批其余部分按原条件判定）；整批冻结或指定范围待企业确认（Q06）'
    },
    version: 1,
    status: '有效',
    effective: '2026-01-01',
    org: s.organization,
    maker: 'u1',
    reviewer: 'u2',
    publisher: 'u5',
    evidence: 'SIM 演练遏制范围（处置数量）；整批或指定范围待企业确认（Q06）',
    history: [],
    sourceKind: '演示资料',
    sourceConfirmed: false
  });
}
// WP-FIX QA-03 (Q08): SIM weighing tolerance and scale records for a new demo state only. Saved states are not upgraded:
// without published records their weighing stops with a 待企业确认 message.
function initializeWeighingConfigurations(s) {
  const add = (type, key, name, content) => {
    const row = {
      id: nextId(s, 'CFG'),
      type,
      key,
      name,
      content: copy(content),
      version: 1,
      status: '有效',
      effective: '2026-01-01',
      org: s.organization,
      maker: 'u1',
      reviewer: 'u2',
      publisher: 'u5',
      evidence: 'SIM 演练称量参数；容差、分度比例与秤量程分度待企业确认（Q08）后替换',
      history: [],
      sourceKind: '演示资料',
      sourceConfirmed: false
    };
    s.configuration.push(row);
  };
  add('weighingTolerance', '*', '投料称量容差（SIM 演练）', {
    tolerancePercent: 2,
    divisionToleranceRatio: 2,
    basis: 'SIM 演练：计划量 ±2%，秤分度×2 不大于容差；正式容差待企业确认（Q08）'
  });
  add('weighingScale', 'SC-01', '车间台秤 SC-01（SIM 演练）', {
    minimumKg: 0.2,
    maximumKg: 300,
    divisionKg: 0.01,
    basis: 'SIM 演练量程与分度；以实际检定证书为准（Q08）'
  });
  add('weighingScale', 'SC-MICRO-01', '微量天平 SC-MICRO-01（SIM 演练）', {
    minimumKg: 0.001,
    maximumKg: 1,
    divisionKg: 0.0001,
    basis: 'SIM 演练量程与分度；以实际检定证书为准（Q08）'
  });
}
function initializeCommercialConfigurations(s) {
  const addStrict = (type, key, name, content) => {
    if (s.configuration.some(row => row.type === type && row.key === key && row.org === s.organization)) return;
    const row = {
      id: nextId(s, 'CFG'),
      type,
      key,
      name,
      content: copy(content),
      version: 1,
      status: '有效',
      effective: '2026-01-01',
      org: s.organization,
      maker: 'u5',
      reviewer: 'u2',
      publisher: 'u5',
      evidence: 'SIM 演练配置；正式启用前须由企业确认并替换',
      history: [],
      contractVersion: 1,
      scope: {},
      attachments: [],
      sourceKind: '演示资料',
      sourceConfirmed: false
    };
    s.configuration.push(row);
    row.approvedFingerprint = configurationFingerprint(row);
    row.publishedFingerprint = row.approvedFingerprint;
  };
  addStrict('approval', 'PRICE-EXCEPTION', '价格与毛利例外独立审批（演练）', {
    category: 'C',
    stepPosts: ['SIM-REVIEW', 'SIM-FIN'],
    threshold: 0,
    makerCannotReview: true
  }); // WP-FIX ORG-02: by post
  addStrict('pricePolicy', '采购', '采购价格例外政策（演练）', {
    scenario: '采购',
    comparisonSources: ['报价', '合同', '价目'],
    sameCurrency: true,
    sameTaxBasis: true,
    costSource: '批准采购基准价',
    costVersion: 'SIM-PURCHASE-V1',
    referencePrice: 20,
    priceUnit: 'kg',
    referenceCost: 0,
    maxDeviationPercent: 10,
    minimumMarginPercent: 0,
    exceptionReasonRequired: true,
    approvalRoute: 'PRICE-EXCEPTION',
    basis: 'SIM 采购价格偏离控制，基准价按 kg 计价；正式阈值与计价单位待企业确认'
  });
  addStrict('pricePolicy', '销售', '销售价格与毛利政策（演练）', {
    scenario: '销售',
    comparisonSources: ['报价', '合同', '价目'],
    sameCurrency: true,
    sameTaxBasis: true,
    costSource: '批准标准成本',
    costVersion: 'SIM-COST-V1',
    referencePrice: 20,
    priceUnit: 'kg',
    referenceCost: 12,
    maxDeviationPercent: 10,
    minimumMarginPercent: 20,
    exceptionReasonRequired: true,
    approvalRoute: 'PRICE-EXCEPTION',
    basis: 'SIM 销售价格及毛利控制，基准价与成本基准按 kg 计价；正式阈值与计价单位待企业确认'
  });
  addStrict('outsourcingTerms', '干燥', '干燥委外条款模板（演练）', {
    process: '干燥',
    trustees: ['江南生物材料有限公司'],
    materialOwnership: '本企业',
    byproductOwnership: '本企业',
    residualHandling: '余料随收回批次退回并按数量对账',
    feeBasis: '按收回数量',
    feeUnit: 'kg',
    currency: 'CNY',
    taxBasis: '不含税',
    qualityBasis: '按具体合同约定的批准质量标准验收',
    basis: 'SIM 委外条款演练；正式条款及受托资格待企业确认'
  });
}
// States saved before an account joined the simulation chart receive it once,
// without changing versions of accounts that already exist.
function initializeDefaultAccounts(s) {
  const org = s.organization;
  for (const [code, name, category, direction] of defaultAccounts) {
    if (s.configuration?.some(row => row.type === 'account' && row.key === code && row.org === org)) continue;
    s.configuration.push({
      id: nextId(s, 'CFG'),
      type: 'account',
      key: code,
      name: `${code} ${name}`,
      content: {
        code,
        name,
        category,
        direction,
        auxiliary: ['1122', '220202', '2202'].includes(code) ? '客商' : '可选'
      },
      version: 1,
      status: '有效',
      effective: '2026-01-01',
      org,
      maker: 'u5',
      reviewer: 'u2',
      publisher: 'u5',
      evidence: '原型演练配置；正式启用前须企业确认',
      history: []
    });
  }
}
function initializeMrbApprovalRoute(s) {
  if (s.configuration?.some(row => row.type === 'approval' && row.key === 'MRB')) return;
  s.configuration.push({
    id: nextId(s, 'CFG'),
    type: 'approval',
    key: 'MRB',
    name: '质量处置与价值影响复核',
    content: {reviewer: 'u2', threshold: 0, makerCannotReview: true, steps: ['u2', 'u4']},
    version: 1,
    status: '有效',
    effective: '2026-01-01',
    org: s.organization,
    maker: 'u5',
    reviewer: 'u2',
    publisher: 'u5',
    evidence: '原型演练配置；正式启用前须企业确认',
    history: []
  });
}
function initializeResearchStageRule(s) {
  if (s.configuration.some(r => r.type === 'researchStage' && r.key === 'default')) return;
  s.configuration.push({
    id: nextId(s, 'CFG'),
    type: 'researchStage',
    key: 'default',
    name: '研发阶段演练规则（正式启用前确认）',
    org: s.organization,
    version: 1,
    status: '有效',
    effective: '2026-01-01',
    maker: 'u5',
    reviewer: 'u2',
    publisher: 'u5',
    evidence: '演练顺序与准入条件待企业研发负责人确认',
    history: [],
    content: {
      stages: [
        {code: 'trial', name: '试验', next: 'verification', evidence: '试验记录与结论'},
        {code: 'verification', name: '放大验证', next: 'transfer', evidence: '验证结果与资源适配依据'},
        {code: 'transfer', name: '技术转移评审', next: '', evidence: '质量、生产和财务评审依据'}
      ]
    }
  });
}
function initializeCatalogs(s) {
  const flows = [
    ['receipt', '客户到账', '销售商品收到的现金', '经营活动'],
    ['goodsPayment', '货款与预付', '购买商品支付的现金', '经营活动'],
    ['capitalPayment', '资产及在建付款', '购建固定资产支付的现金', '投资活动'],
    ['refund', '客户退款', '销售退款支付的现金', '经营活动']
  ].map(([key, name, project, activity]) => ['cashflow', key, name + '映射（演练）', {project, activity}]);
  const people = [
    ['u1', '陈敏'],
    ['u2', '王宁'],
    ['u3', '李涛'],
    ['u4', '周洁'],
    ['u5', '赵颖']
  ].map(([account, name], i) => [
    'person',
    'EMP' + (i + 1),
    name + '人员档案',
    {employee: 'EMP' + (i + 1), name, account, department: 'FERMENT', active: true}
  ]);
  const entries = [
    ...flows,
    ...people,
    [
      'materialClass',
      'FOOD',
      '食品配料',
      {parent: '', usage: '食品配料', market: '国内', quality: '食品级质量标准 V1', base: 'kg'}
    ],
    ['transport', 'ROAD', '公路运输', {name: '公路运输', documents: ['RCV', 'SHIP'], evidenceRequired: false}]
  ];
  for (const [type, key, name, content] of entries)
    if (!s.configuration.some(r => r.type === type && r.key === key))
      s.configuration.push({
        id: nextId(s, 'CFG'),
        type,
        key,
        name,
        content,
        version: 1,
        status: '有效',
        effective: '2026-01-01',
        org: s.organization,
        maker: 'u5',
        reviewer: 'u2',
        publisher: 'u5',
        evidence: '原型演练配置；正式启用前须企业确认',
        history: []
      });
}
function initializeInspectionStandards(s) {
  for (const item of ['葡萄糖', '玉米淀粉', '生物多糖A', '生物多糖B', '葡萄糖溶液', '回收母液']) {
    const key = item + ':V1:V1',
      existing = s.configuration.find(r => r.type === 'inspection' && r.key === key && r.org === s.organization);
    if (existing) {
      upgradeBootstrapInspectionConfiguration(existing);
      continue;
    }
    // WP-FIX QA-09 (§8.1, §14.4 U30): product families keep their own SIM test sets; 生物多糖B is not inspected with the 生物多糖A set.
    const tests =
      item === '生物多糖B'
        ? [
            {item: '含量', method: '滴定法', low: 95, high: 100, unit: '%'},
            {item: '凝胶强度', method: '质构仪法（SIM）', low: 50, high: 1500, unit: 'g/cm²'},
            {item: '致病菌', method: '培养法（SIM）', unit: '', resultType: '定性', expected: '未检出'}
          ]
        : [{item: '含量', method: '滴定法', low: 95, high: 100, unit: '%'}];
    const row = {
      id: nextId(s, 'CFG'),
      type: 'inspection',
      key,
      name: item + (item === '生物多糖B' ? '产品族检验（演练）' : '含量检验（演练）'),
      org: s.organization,
      version: 1,
      status: '有效',
      effective: '2026-01-01',
      maker: 'u5',
      reviewer: 'u2',
      publisher: 'u5',
      evidence: '仅用于原型演练，须由企业正式质量标准替换（Q05/Q06）',
      history: [],
      content: {item, standard: 'V1', methodVersion: 'V1', tests}
    };
    s.configuration.push(upgradeBootstrapInspectionConfiguration(row));
  }
  s.inspectionStandardsInitialized = true;
}

export function documentTemplate(s, d) {
  if (d?.templateSnapshot) return d.templateSnapshot;
  const rule = ruleAt(s, 'template', d?.code, d?.date, d?.org) || ruleAt(s, 'template', 'default', d?.date, d?.org);
  return rule
    ? {id: rule.id, version: rule.version, ...copy(rule.content)}
    : {title: '业务单据', columns: [], customFields: [], footer: '经办 / 复核 / 日期'};
}
export function captureDocumentTemplate(s, d) {
  if (!d.templateSnapshot) d.templateSnapshot = documentTemplate(s, d);
  return d.templateSnapshot;
}
export function validateDocumentExtensions(s, d) {
  for (const field of documentTemplate(s, d).customFields || []) {
    const value = d.fields['扩展：' + field.name];
    if (value == null || value === '') {
      check(!field.required, '请填写扩展：' + field.name);
      continue;
    }
    if (field.type === '数字') check(Number.isFinite(Number(value)), '扩展字段“' + field.name + '”必须为数字');
    if (field.type === '日期') check(/^\d{4}-\d{2}-\d{2}$/.test(value), '扩展字段“' + field.name + '”必须为有效日期');
  }
}

export function configurationImpact(s, rule) {
  if (rule.type === 'inspection') return inspectionConfigurationImpact(s, rule);
  const basis = s.configuration.find(r => r.id === rule.previous) || rule;
  const sameOrg = r => r.org === rule.org;
  const docs = Object.values(s.docs).filter(d => sameOrg(d) && d.status !== '已取消');
  const empty = () => ({open: [], historical: [], stocks: []});
  if (rule.type === 'recoveryPolicy') {
    const related = docs.filter(d => ['RECOV', 'ISS', 'EXEC'].includes(d.code));
    const batches = (s.batches || []).filter(b => sameOrg(b) && b.recovery);
    return {
      open: related.filter(d => !['已完成', '已取消'].includes(d.status)).map(d => d.id),
      historical: related.filter(d => d.status === '已完成').map(d => d.id),
      stocks: batches.map(b => b.id)
    };
  }
  if (rule.type === 'outputClassification') {
    const related = docs.filter(d => ['FIN', 'JOINT'].includes(d.code)),
      runs = (s.costRuns || []).filter(run => sameOrg(run));
    return {
      open: [
        ...related.filter(d => !['已完成', '已取消'].includes(d.status)).map(d => d.id),
        ...runs.filter(run => run.status !== '已确认').map(run => run.id)
      ],
      historical: [
        ...related.filter(d => d.status === '已完成').map(d => d.id),
        ...runs.filter(run => run.status === '已确认').map(run => run.id)
      ],
      stocks: []
    };
  }
  if (rule.type === 'productionRoute') {
    const related = docs.filter(d => ['REC', 'PLAN', 'SEED', 'EXEC', 'FIN', 'OUT'].includes(d.code));
    return {
      open: related.filter(d => !['已完成', '已取消'].includes(d.status)).map(d => d.id),
      historical: related.filter(d => d.status === '已完成').map(d => d.id),
      stocks: []
    };
  }
  if (rule.type === 'resourceFit') {
    const related = docs.filter(d => ['PLAN', 'EQ', 'RCV', 'SHIP', 'TANK'].includes(d.code));
    const historical = related.filter(d => ['已完成', '已结账', '已关闭'].includes(d.status));
    return {
      open: related.filter(d => !historical.includes(d)).map(d => d.id),
      historical: historical.map(d => d.id),
      stocks: (s.batches || []).filter(b => sameOrg(b) && Number(b.qty) > 0).map(b => b.id)
    };
  }
  if (rule.type === 'cleaningMatrix') {
    const related = docs.filter(d => ['PLAN', 'EQ', 'EXEC'].includes(d.code));
    return {
      open: related.filter(d => !['已完成', '已取消', '已失效'].includes(d.status)).map(d => d.id),
      historical: related.filter(d => ['已完成', '已失效'].includes(d.status)).map(d => d.id),
      stocks: []
    };
  }
  if (['materialCoding', 'materialClass'].includes(rule.type)) {
    const names = new Set(
      (s.published || [])
        .filter(
          p =>
            p.org === rule.org &&
            p.code === 'MD' &&
            (rule.type === 'materialClass'
              ? p.fields['存货分类'] === rule.key
              : [rule.id, basis.id].includes(p.codingSnapshot?.id))
        )
        .map(p => p.fields['产品'])
    );
    const related = docs.filter(
      d =>
        (d.code === 'MD' &&
          (rule.type === 'materialClass'
            ? d.fields['存货分类'] === rule.key
            : [rule.id, basis.id].includes(d.fields['编码规则']) ||
              [rule.id, basis.id].includes(d.codingSnapshot?.id))) ||
        (d.materialReferences || []).some(ref =>
          [rule.id, basis.id].includes(ref[rule.type === 'materialClass' ? 'classSnapshot' : 'codingSnapshot']?.id)
        ) ||
        (['PR', 'PO', 'SO', 'PLAN'].includes(d.code) &&
          ((d.lines || []).some(l => names.has(l.item)) || names.has(d.fields['产品'])))
    );
    return {
      open: related.filter(d => d.status !== '已完成').map(d => d.id),
      historical: related.filter(d => d.status === '已完成').map(d => d.id),
      stocks: s.batches.filter(b => sameOrg(b) && names.has(b.item)).map(b => b.id)
    };
  }
  if (rule.type === 'compliancePolicy') {
    const related = docs.filter(d => ['MD', 'CMP', 'PR', 'PO', 'SO', 'SHIP', 'EXPORT'].includes(d.code));
    return {
      open: related.filter(d => !['已完成', '已取消'].includes(d.status)).map(d => d.id),
      historical: related.filter(d => d.status === '已完成').map(d => d.id),
      stocks: (s.batches || []).filter(b => sameOrg(b) && Number(b.qty) > 0).map(b => b.id)
    };
  }
  if (rule.type === 'pricePolicy') {
    const related = docs.filter(d => ['PRC', 'SRC', 'PO', 'SO'].includes(d.code));
    return {
      open: related.filter(d => !['已完成', '已取消'].includes(d.status)).map(d => d.id),
      historical: related.filter(d => d.status === '已完成').map(d => d.id),
      stocks: []
    };
  }
  if (rule.type === 'outsourcingTerms') {
    const related = docs.filter(d => ['CTR', 'OUT'].includes(d.code));
    return {
      open: related.filter(d => !['已完成', '已取消'].includes(d.status)).map(d => d.id),
      historical: related.filter(d => d.status === '已完成').map(d => d.id),
      stocks: (s.batches || [])
        .filter(b => sameOrg(b) && Number(b.qty) > 0 && /委外/.test(String(b.location || '')))
        .map(b => b.id)
    };
  }
  if (rule.type === 'warehouse') return warehouseConfigurationImpact(s, rule);
  if (rule.type === 'hazardZone') return hazardZoneImpact(s, rule); // F-HAZ-N04
  if (['qualificationEventMatrix', 'weighingTolerance', 'weighingScale'].includes(rule.type)) {
    const related = docs.filter(d => d.code === (rule.type === 'qualificationEventMatrix' ? 'RCV' : 'EXEC'));
    return {
      open: related.filter(d => !['已完成', '已取消'].includes(d.status)).map(d => d.id),
      historical: related.filter(d => d.status === '已完成').map(d => d.id),
      stocks: []
    };
  } // WP-FIX F2
  if (rule.type === 'cashflow') {
    const instructions = (s.paymentInstructions || [])
      .filter(
        i =>
          sameOrg(i) &&
          !['成功', '失败', '已取消', '已驳回'].includes(i.status) &&
          [i.cashFlowMapping, ...(i.allocations || []).map(l => l.cashFlowMapping)].some(
            m => m?.cashFlowRule === basis.id
          )
      )
      .map(i => i.id);
    const vouchers = s.vouchers.filter(
      v => sameOrg(v) && v.lines.some(l => l.cashFlowRule === basis.id) && v.status !== '已作废'
    );
    return {open: instructions, historical: vouchers.map(v => v.id), stocks: []};
  }
  if (rule.type === 'person') {
    const account = basis.content.account;
    if (!account) return empty();
    const owned = docs.filter(d => d.maker === account),
      vouchers = s.vouchers.filter(v => sameOrg(v) && v.maker === account && v.status !== '已作废');
    return {
      open: owned.filter(d => !['已完成', '已取消'].includes(d.status)).map(d => d.id),
      historical: [...owned.filter(d => d.status === '已完成').map(d => d.id), ...vouchers.map(v => v.id)],
      stocks: []
    };
  }
  if (rule.type === 'permission') {
    const openDocs = docs.filter(d => !['已完成', '已取消'].includes(d.status)).map(d => d.id),
      historicalDocs = docs.filter(d => d.status === '已完成').map(d => d.id);
    const openVouchers = s.vouchers.filter(v => sameOrg(v) && !['已记账', '已作废'].includes(v.status)).map(v => v.id),
      posted = s.vouchers.filter(v => sameOrg(v) && v.status === '已记账').map(v => v.id);
    const openFunds = (s.paymentInstructions || [])
      .filter(i => sameOrg(i) && !['成功', '失败', '已取消', '已驳回'].includes(i.status))
      .map(i => i.id);
    return {
      open: [...new Set([...openDocs, ...openVouchers, ...openFunds])],
      historical: [...new Set([...historicalDocs, ...posted])],
      stocks: s.batches.filter(sameOrg).map(b => b.id)
    };
  }
  if (rule.type === 'approval') {
    const applies = d =>
      rule.key === 'default'
        ? !ruleAt(s, 'approval', d.code, d.date, d.org) || ruleAt(s, 'approval', d.code, d.date, d.org)?.id === basis.id
        : d.code === rule.key;
    const open = docs
      .filter(
        d =>
          !['已完成', '已取消'].includes(d.status) &&
          (d.approvalPlan?.rule === basis.id || (d.date >= rule.effective && applies(d)))
      )
      .map(d => d.id);
    const historical = docs.filter(d => d.status === '已完成' && d.approvalPlan?.rule === basis.id).map(d => d.id);
    return {open, historical, stocks: []};
  }
  if (rule.type === 'template') {
    if (rule.key === 'LEDGER')
      return {
        open: [],
        historical: (s.reportSnapshots || [])
          .filter(r => r.org === rule.org && r.template?.id === basis.id)
          .map(r => r.id),
        stocks: []
      };
    const relevant = docs.filter(d => d.code === rule.key && documentTemplate(s, d)?.id === basis.id);
    return {
      open: relevant.filter(d => !['已完成', '已取消'].includes(d.status)).map(d => d.id),
      historical: relevant.filter(d => d.status === '已完成').map(d => d.id),
      stocks: []
    };
  }
  if (rule.type === 'transport') {
    const codes = new Set(basis.content.documents || []),
      relevant = docs.filter(d => codes.has(d.code));
    return {
      open: relevant.filter(d => !['已完成', '已取消'].includes(d.status)).map(d => d.id),
      historical: relevant.filter(d => d.transportSnapshot?.id === basis.id || d.status === '已完成').map(d => d.id),
      stocks: []
    };
  }
  if (rule.type === 'quality') {
    const batches = s.batches.filter(b => sameOrg(b) && (rule.key === 'default' || b.item === basis.key)),
      ids = new Set(batches.map(b => b.id));
    const relevant = docs.filter(d => d.lines?.some(l => ids.has(l.batch)));
    return {
      open: relevant.filter(d => !['已完成', '已取消'].includes(d.status)).map(d => d.id),
      historical: relevant.filter(d => d.status === '已完成').map(d => d.id),
      stocks: batches.map(b => b.id)
    };
  }
  if (rule.type === 'posting') {
    const [code] = rule.key.split(':');
    const vouchers = s.vouchers.filter(v => sameOrg(v) && v.ruleVersion === basis.id && v.status !== '已作废');
    return {
      open: docs
        .filter(
          d =>
            d.code === code &&
            d.status !== '已完成' &&
            d.date >= rule.effective &&
            (rule.status !== '有效' || ruleAt(s, 'posting', rule.key, d.date, d.org)?.id === rule.id)
        )
        .map(d => d.id),
      historical: vouchers.map(v => v.id),
      stocks: []
    };
  }
  if (rule.type === 'unit') {
    const packageSpec = rule.content.packageSpec || `${rule.content.factor}kg/袋`;
    const priorSpec = basis.content.packageSpec || `${basis.content.factor}kg/袋`;
    const applies = l =>
      l.item &&
      Number(l.qty) > 0 &&
      (rule.content.item === '*' || l.item === rule.content.item) &&
      ((l.unit === rule.content.unit &&
        (l.unit !== '袋' || !l.packageSpec || l.packageSpec === packageSpec || l.packageSpec === priorSpec)) ||
        (rule.content.unit === '袋' &&
          !!l.packageSpec &&
          (l.packageSpec === packageSpec || l.packageSpec === priorSpec)));
    const currentFor = (l, d) => {
      if (rule.content.unit === '袋' && l.packageRule) return s.configuration.find(entry => entry.id === l.packageRule);
      if (l.unitRule) return s.configuration.find(entry => entry.id === l.unitRule);
      try {
        return s.configuration.find(
          entry => entry.id === quantityFactor(s, l.item, l.unit, d.date, d.org, l.packageSpec).rule
        );
      } catch {
        return null;
      }
    };
    return {
      open: docs
        .filter(
          d =>
            d.status !== '已完成' &&
            d.lines.some(
              l =>
                applies(l) &&
                (rule.status !== '有效' ||
                  [rule.id, basis.id].includes(currentFor(l, d)?.id) ||
                  (rule.content.unit === '袋' && l.unit === '袋' && !l.packageSpec))
            )
        )
        .map(d => d.id),
      historical: docs
        .filter(d => d.status === '已完成' && d.lines.some(l => l.unitRule === basis.id || l.packageRule === basis.id))
        .map(d => d.id),
      stocks: s.batches
        .filter(b => sameOrg(b) && (b.unitRule === basis.id || b.packageRule === basis.id))
        .map(b => b.id)
    };
  }
  if (rule.type === 'costing') {
    const policyDate = d =>
      d.code === 'WIP' && /^\d{4}-(0[1-9]|1[0-2])$/.test(d.fields?.['期间'] || '')
        ? new Date(Date.UTC(Number(d.fields['期间'].slice(0, 4)), Number(d.fields['期间'].slice(5, 7)), 0))
            .toISOString()
            .slice(0, 10)
        : d.date;
    return {
      open: [
        ...docs
          .filter(
            d =>
              ['WIP', 'JOINT'].includes(d.code) &&
              d.status !== '已完成' &&
              policyDate(d) >= rule.effective &&
              (rule.status !== '有效' ||
                ruleAt(s, 'costing', rule.key, policyDate(d), d.org, {
                  product: s.docs[d.fields?.['工单']]?.fields?.['产品'] || d.fields?.['产品'],
                  factory: d.org,
                  resource: s.docs[d.fields?.['工单']]?.fields?.['设备'],
                  line: s.docs[d.fields?.['工单']]?.fields?.['产线']
                })?.id === rule.id)
          )
          .map(d => d.id),
        ...(s.costRuns || [])
          .filter(r => sameOrg(r) && r.status === '已试算' && r.result?.rule === basis.id)
          .map(r => r.id),
        ...(s.monthlyValuations || [])
          .filter(r => sameOrg(r) && r.rule === basis.id && r.status !== '已确认')
          .map(r => r.id)
      ],
      historical: [
        ...new Set([
          ...(s.costRuns || [])
            .filter(r => sameOrg(r) && r.status === '已确认' && r.result?.rule === basis.id)
            .map(r => r.source),
          ...(s.jointAllocations || []).filter(r => sameOrg(r) && r.rule === basis.id).map(r => r.id),
          ...(s.monthlyValuations || [])
            .filter(r => sameOrg(r) && r.rule === basis.id && r.status === '已确认')
            .map(r => r.id)
        ])
      ].filter(id => s.docs[id] || (s.monthlyValuations || []).some(r => r.id === id)),
      stocks: []
    };
  }
  if (rule.type === 'account')
    return {
      open: s.vouchers
        .filter(
          v =>
            sameOrg(v) &&
            !['已记账', '已作废'].includes(v.status) &&
            v.lines.some(l => String(l.account).startsWith(rule.key + ' '))
        )
        .map(v => v.id),
      historical: s.vouchers
        .filter(
          v => sameOrg(v) && v.status === '已记账' && v.lines.some(l => String(l.account).startsWith(rule.key + ' '))
        )
        .map(v => v.id),
      stocks: []
    };
  return empty();
}
export function configurationStatusAt(rule, date) {
  if (rule.status !== '有效') return rule.status;
  if (rule.retiredAt && rule.retiredAt <= date) return '已停用';
  if (rule.effective > date) return '待生效';
  if (rule.ended && date >= rule.ended) return '已失效';
  return '生效中';
}
export function configurationImpactStages(s, rule) {
  const impact = configurationImpact(s, rule),
    result = {draft: [], approved: [], partial: [], historical: [...impact.historical], balances: [...impact.stocks]};
  for (const id of impact.open) {
    const d =
      s.docs[id] ||
      s.vouchers.find(r => r.id === id) ||
      (s.paymentInstructions || []).find(r => r.id === id) ||
      (s.costRuns || []).find(r => r.id === id) ||
      (s.monthlyValuations || []).find(r => r.id === id) ||
      (s.stockTransformations || []).find(r => r.id === id) ||
      s.configuration.find(r => r.id === id);
    const status = d?.status || '';
    const key = /部分|执行中|处理中/.test(status + ' ' + (d?.execution || ''))
      ? 'partial'
      : /草稿|退回|试算|待审核/.test(status)
        ? 'draft'
        : 'approved';
    result[key].push(id);
  }
  return result;
}
export function configurationVisibleImpact(s, rule, actor) {
  const user = resolveUser(s, actor),
    impact = configurationImpact(s, rule);
  let hidden = false;
  const visible = Object.fromEntries(
    Object.entries(impact).map(([kind, ids]) => [
      kind,
      ids.filter(id => {
        const doc = s.docs[id],
          voucher = s.vouchers.find(r => r.id === id),
          payment = (s.paymentInstructions || []).find(r => r.id === id),
          cost = (s.costRuns || []).find(r => r.id === id),
          monthly = (s.monthlyValuations || []).find(r => r.id === id),
          batch = s.batches.find(r => r.id === id),
          snapshot = (s.reportSnapshots || []).find(r => r.id === id);
        const transformation = (s.stockTransformations || []).find(row => row.id === id),
          configuration = s.configuration.find(row => row.id === id);
        const source =
          doc || voucher || payment || cost || monthly || batch || snapshot || transformation || configuration;
        const code =
          doc?.code ||
          (voucher
            ? 'VOUCH'
            : payment
              ? 'FUNDS'
              : cost || monthly
                ? 'COSTRUN'
                : snapshot
                  ? 'LEDGER'
                  : configuration
                    ? 'CFG'
                    : transformation
                      ? 'STK'
                      : 'STOCKOPS');
        const allowed =
          !!source && operationAllowed(user, 'read') && moduleAllowed(user, code) && recordAllowed(s, user, source);
        if (!allowed) hidden = true;
        return allowed;
      })
    ])
  );
  const allowed = new Set(Object.values(visible).flat());
  const stages = Object.fromEntries(
    Object.entries(configurationImpactStages(s, rule)).map(([key, ids]) => [key, ids.filter(id => allowed.has(id))])
  );
  return {visible, hidden, stages};
}
// WP-FIX F7a: every parameter value is either confirmed (a valid number or choice) or explicitly 待企业确认.
const pendingValue = value => value === '待企业确认';
function validateTradeParameter(r, c) {
  check(String(c.basis || '').trim(), '请填写企业批准依据或待确认说明');
  const count = (value, label, max = Infinity) =>
    check(
      pendingValue(value) ||
        (Number.isFinite(Number(value)) && String(value).trim() !== '' && Number(value) >= 0 && Number(value) <= max),
      `${label}须为非负数字或“待企业确认”`
    );
  if (r.type === 'paymentTerm') {
    count(c.days, '付款条件账期天数');
    check(pendingValue(c.days) || Number.isInteger(Number(c.days)), '付款条件账期天数须为整数');
  }
  if (r.type === 'overdueShipmentStop') {
    check(r.key === '销售', '逾期停发规则编码须为 销售');
    count(c.graceDays, '逾期停发宽限天数');
    check(pendingValue(c.graceDays) || Number.isInteger(Number(c.graceDays)), '宽限天数须为整数');
  }
  if (r.type === 'overShipmentTolerance') {
    check(['销售', '采购'].includes(r.key), '收发数量容差规则编码须为 销售 或 采购');
    count(c.percent, '容差百分比', 100);
  }
  if (r.type === 'receiptMeasurementBasis') {
    check(
      pendingValue(c.settlementQuantity) || ['实收量', '净重', '入罐量', '发货量'].includes(c.settlementQuantity),
      '结算量须为实收量、净重、入罐量、发货量之一或待企业确认'
    );
    count(c.tolerancePercent, '计量差异容差百分比', 100);
  }
  if (r.type === 'qualityPriceTerms') {
    check(
      String(c.item || '').trim() && String(c.indicator || '').trim() && r.key === `${c.item}:${c.indicator}`,
      '质价扣款规则须注明物料和指标，规则编码为 物料:指标'
    );
    check(Array.isArray(c.tiers) && c.tiers.length > 0, '质价扣款规则须至少有一个区间');
    for (const [index, tier] of c.tiers.entries()) {
      check(Number(tier.low) < Number(tier.high), `第${index + 1}个区间下限须小于上限`);
      check(['含下限不含上限', '含上限不含下限'].includes(tier.boundary), `第${index + 1}个区间须选择区间归属`);
      count(tier.deduction, `第${index + 1}个区间扣款单价`);
    }
  }
}
export function validateConfiguration(s, r) {
  check(
    configurationTypes.some(t => t.key === r.type),
    '配置类型不存在'
  );
  check(r.name?.trim() && r.key?.trim(), '请填写名称和业务编码');
  check(r.org?.trim(), '请明确配置所属组织');
  check(r.content && typeof r.content === 'object' && !Array.isArray(r.content), '配置内容无效');
  check(
    Object.keys(r.scope || {}).every(k => configurationScopeDimensions.includes(k)),
    '配置作用域维度不受支持'
  );
  check(
    Object.values(r.scope || {}).every(v => typeof v === 'string' && v.trim()),
    '配置作用域须引用明确对象，不能使用空值表示全部'
  );
  if (r.contractVersion === 1) {
    const docs = Object.values(s.docs || {}).filter(d => d.org === r.org),
      rules = s.configuration.filter(x => x.org === r.org);
    const products = new Set([
      ...rules.filter(x => x.type === 'unit' && x.status === '有效').map(x => x.content.item),
      ...(s.published || [])
        .filter(d => d.org === r.org && d.code === 'MD' && d.status !== '停用')
        .flatMap(d => [d.materialIdentity || d.source, d.source, d.fields?.['产品']])
    ]);
    if (r.type === 'compliancePolicy') {
      products.clear();
      effectiveMaterialChoices(s, {org: r.org, date: r.effective}).forEach(x => products.add(x.id));
    }
    if (r.type === 'cleaningMatrix') products.add(firstUseProduct);
    const categories = new Set(rules.filter(x => x.type === 'materialClass').flatMap(x => [x.id, x.key]));
    if (r.type === 'cleaningMatrix') categories.add(firstUseProduct);
    const physicalResources = new Set(
      (s.published || [])
        .filter(row => row.code === 'RM' && row.org === r.org && row.status === '有效')
        .flatMap(row => (row.lines || []).map(line => `${row.resourceIdentity || row.source}::${line.id}`))
    );
    const references = {
      product: products,
      previousProduct: products,
      nextProduct: products,
      resource:
        r.type === 'cleaningMatrix'
          ? physicalResources
          : new Set(
              docs
                .filter(d => ['RM', 'EQ'].includes(d.code))
                .flatMap(d => [d.id, d.fields?.['资源名称'], d.fields?.['设备名称']])
            ),
      factory: new Set([
        r.org,
        ...rules.filter(x => x.type === 'organization').flatMap(x => [x.id, x.key, x.content.organization])
      ]),
      line: new Set(docs.filter(d => ['RM', 'REC', 'PLAN'].includes(d.code)).map(d => d.fields?.['产线'])),
      category: categories,
      previousCategory: categories,
      nextCategory: categories,
      use: new Set(
        rules.flatMap(x => [
          x.content.use,
          x.content.usage,
          ...(r.type === 'compliancePolicy' ? x.content.usages || [x.content.usage] : [])
        ])
      ),
      market: new Set(
        rules.flatMap(x => [
          x.content.market,
          ...(r.type === 'compliancePolicy' ? x.content.markets || [x.content.market] : [])
        ])
      ),
      contract: new Set([
        ...(s.contracts || []).filter(x => x.org === r.org).map(x => x.id),
        ...(r.type === 'productionRoute' ? docs.filter(x => x.code === 'PLAN').map(x => x.id) : [])
      ])
    };
    for (const [dimension, value] of Object.entries(r.scope || {}))
      check(references[dimension]?.has(value), '适用范围须引用本组织已有对象：' + dimension);
  }
  if (r.contractVersion === 1) {
    check(r.evidence?.trim(), '请填写配置依据');
    check(['演示资料', '企业提供'].includes(r.sourceKind), '请选择资料来源');
    check(Array.isArray(r.attachments) && r.attachments.every(a => a.id && a.version), '附件须保留标识和版本');
    validateConfigurationOverlap(s, r);
  }
  validDate(r.effective);
  if (r.ended) validDate(r.ended);
  check(!r.ended || r.ended > r.effective, '配置失效日期须晚于生效日期');
  const c = r.content;
  if (r.type === 'warehouse') validateWarehouseConfiguration(s, r);
  if (r.type === 'warehouse' && String(c.custodian || '').trim())
    check(String(c.custodian).trim() !== String(c.owner || '本法人').trim(), '外部代储仓的保管方须独立于货主'); // F-3PL-N01: 货主与保管方独立
  if (r.type === 'unit') {
    check(c.item && c.unit && c.base, '计量配置缺少物料、单位或基本单位');
    validateUnitRuleBase(s, r); // WP-FIX MD-01 (Q08): base unit per the published unit system
    check(Number.isFinite(Number(c.factor)) && Number(c.factor) > 0, '换算系数须为有效正数');
    check(
      Number.isInteger(Number(c.precision ?? 6)) && Number(c.precision ?? 6) >= 0 && Number(c.precision ?? 6) <= 6,
      '数量精度须为0至6位整数'
    );
    if (c.unit === '袋') {
      const spec = String(c.packageSpec || '');
      check(spec, '袋装换算必须标明包装规格');
      check(
        /^(?:0|[1-9]\d*)(?:\.\d*[1-9])?kg\/袋$/.test(spec),
        '袋装规格须使用标准写法，例如 25kg/袋，不得添加前导零、空格或无效小数位'
      );
      const namedSpecs = [...r.name.matchAll(/\d+(?:\.\d+)?kg\/袋/g)].map(match => match[0]);
      check(
        namedSpecs.every(namedSpec => namedSpec === spec),
        '配置名称标注的包装规格须与规则内容一致'
      );
      check(r.key === `${c.item}:袋` || r.key === `${c.item}:袋:${spec}`, '袋装规则编码须对应物料和包装规格');
      const nominal = spec.match(/^(\d+(?:\.\d+)?)kg\/袋$/);
      check(quantity(Number(nominal[1])) === quantity(Number(c.factor)), '包装规格标称重量与换算系数不一致');
      const overlapping = s.configuration.some(
        other =>
          other.id !== r.id &&
          other.type === 'unit' &&
          other.org === r.org &&
          other.key !== r.key &&
          other.status === '有效' &&
          other.content.item === c.item &&
          other.content.unit === '袋' &&
          String(other.content.packageSpec || `${other.content.factor}kg/袋`).trim() === spec &&
          [other.effective, r.effective].sort().at(-1) <
            [other.ended || '9999-12-31', r.ended || '9999-12-31'].sort()[0]
      );
      check(!overlapping, '同物料袋装规格在生效期内已有有效换算规则，请按原规则建版');
    }
  }
  if (r.type === 'account') {
    check(/^\d{4,12}$/.test(c.code) && c.name, '科目编码或名称无效');
    check(['借', '贷'].includes(c.direction), '请选择余额方向');
    auxiliaryRequirements(c.auxiliary);
  }
  if (r.type === 'posting')
    for (const key of ['debit', 'credit'])
      check(
        (s.configuration || []).some(a => a.type === 'account' && a.status === '有效' && a.name === c[key]),
        '凭证规则引用了不存在或停用的科目'
      );
  if (r.type === 'cashflow')
    check(
      ['receipt', 'goodsPayment', 'capitalPayment', 'refund'].includes(r.key) &&
        c.project?.trim() &&
        ['经营活动', '投资活动', '筹资活动'].includes(c.activity),
      '请选择受支持的业务编码，填写现金流项目及活动分类'
    );
  if (r.type === 'approval') validateApprovalRoute(s, r); // WP-FIX ORG-02: steps are posts (or historical accounts) with an approval duty
  if (r.type === 'post') validatePost(s, r);
  if (r.type === 'dutySeparation') validateDutySeparation(s, r); // WP-FIX ORG-01 (Q13)
  if (r.type === 'permission') {
    check(c.user && c.scope && Array.isArray(c.operations), '授权信息不完整');
    check(
      !(
        (c.role === '系统管理员' || systemAdministrators.includes(c.user)) &&
        (['审核员', '执行员', '记账员'].includes(c.role) ||
          c.operations.some(x => /付款|记账|审核|批准|^approve$|^post$|^全部$/.test(x)))
      ),
      '管理员不能自授付款、审批或记账权限'
    );
    if (c.until) check(c.until >= r.effective, '代理期限早于生效日期');
    check(['u1', 'u2', 'u3', 'u4', 'u5'].includes(c.user), '授权用户不存在');
    check(
      c.operations.every(x => permissionOperations.flat().includes(x) || x === '全部'),
      '授权操作名称无效'
    );
  }
  if (r.type === 'costing') {
    check(costingInventoryMethods.includes(c.inventory) || c.inventory === '待企业确认', '不支持该计价方法');
    /* WP-FIX CST-11: 先进先出 is configurable; the cost paths stop until it is implemented (Q11) */ check(
      ['分项约当', '按实际投料'].includes(c.wip),
      '不支持该在制方法'
    );
    for (const k of ['materialCompletion', 'processingCompletion'])
      check(Number(c[k]) >= 0 && Number(c[k]) <= 1, '完工程度须在0到1之间');
  }
  if (r.type === 'recoveryPolicy') {
    validateRecoveryPolicyConfiguration(r);
    check(
      [...recoveryValueModes, '待企业确认'].includes(c.valueMode),
      '回收价值处理方式须为数量控制（不计价）、来源成本冲减、独立计价或待企业确认（Q07/Q11）'
    );
  } // WP-FIX CST-09
  validateF8dConfiguration(r, s); // WP-FIX INT-01 / DSH-01 / MIG-01
  if (r.type === 'currencyPolicy') validateCurrencyPolicy(r, s);
  if (r.type === 'costObject') validateCostObjectPolicy(r);
  if (r.type === 'periodReopen') validatePeriodReopenPolicy(r); // WP-FIX SAL-17 / CST-11
  if (r.type === 'outputClassification') validateOutputClassificationConfiguration(r);
  if (r.type === 'periodTransfer') {
    const active = key =>
      s.configuration.some(a => a.type === 'account' && a.key === key && a.org === r.org && a.status === '有效');
    check(
      Array.isArray(c.sources) &&
        c.sources.length > 0 &&
        new Set(c.sources).size === c.sources.length &&
        c.sources.every(active),
      '转账来源须为不重复的有效科目'
    );
    check(active(c.target) && !c.sources.includes(c.target), '目标科目须有效且不能作为同一定义的来源');
    check(
      ['期末余额', '本期借方发生额', '本期贷方发生额'].includes(c.basis) &&
        Number(c.ratio) > 0 &&
        Number(c.ratio) <= 100,
      '请选择取数口径和大于零、不超过100%的转账比例'
    );
  }
  if (r.type === 'template') {
    check(c.title?.trim() && Array.isArray(c.columns) && c.columns.length > 0, '请填写打印标题并选择模板列');
    if (r.key === 'LEDGER')
      check(
        c.columns.includes('项目') &&
          c.columns.includes('金额') &&
          new Set(c.columns).size === c.columns.length &&
          c.columns.every(k => ['项目编码', '项目', '金额'].includes(k)),
        '财务报表须保留项目与金额；可增加项目编码或调整列顺序'
      );
    const fields = c.customFields || [];
    check(
      Array.isArray(fields) && fields.every(f => f.name?.trim() && ['文本', '数字', '日期'].includes(f.type)),
      '扩展字段需名称及有效类型'
    );
    check(new Set(fields.map(f => f.name.trim())).size === fields.length, '扩展字段名称不能重复');
    check(
      fields.every(f => !['数量', '金额', '科目', '状态', '批次'].includes(f.name.trim())),
      '自定义项不能覆盖核心业务字段'
    );
  }
  if (r.type === 'inspection') {
    if (r.contractVersion === 1) validateInspectionConfiguration(s, r);
    else {
      check(
        c.item && c.standard && c.methodVersion && r.key === c.item + ':' + c.standard + ':' + c.methodVersion,
        '检验规则编码须为物料:标准版本:方法版本'
      );
      check(
        Array.isArray(c.tests) &&
          c.tests.length > 0 &&
          c.tests.every(t =>
            t.resultType === '定性'
              ? t.item?.trim() && t.method?.trim() && String(t.expected || '').trim()
              : t.item?.trim() &&
                t.method?.trim() &&
                t.unit?.trim() &&
                Number.isFinite(Number(t.low)) &&
                Number.isFinite(Number(t.high)) &&
                Number(t.high) >= Number(t.low)
          ),
        '请提供完整检验项目、方法、单位及有效上下限（定性项目须有判定要求）'
      );
      check(new Set(c.tests.map(t => t.item)).size === c.tests.length, '检验项目不能重复');
    }
  }
  if (r.type === 'quality')
    check(c.releasedOnly !== false, '当前演练质量底线要求放行后发出；不能通过配置取消质量放行控制');
  if (r.type === 'invoiceTolerance') {
    check(r.key === 'default', '采购发票价税容差当前须使用 default 规则编码');
    check(
      Number.isInteger(Number(c.netCents)) &&
        Number(c.netCents) >= 0 &&
        Number.isInteger(Number(c.taxCents)) &&
        Number(c.taxCents) >= 0,
      '价款与税额容差须为非负整数分'
    );
    check(c.basis?.trim(), '采购发票价税容差须填写企业批准依据');
  }
  if (r.type === 'exportMarket') {
    check(c.market?.trim() && c.item?.trim() && c.use?.trim(), '出口准入须明确目的市场、产品和用途');
    check(r.key === `${c.market}:${c.item}:${c.use}`, '出口准入规则编码须为 目的市场:产品:用途');
    check(
      Array.isArray(c.documents) && c.documents.length > 0 && c.documents.every(name => String(name).trim()),
      '出口准入须维护非空单证清单'
    );
    check(new Set(c.documents.map(name => String(name).trim())).size === c.documents.length, '出口单证清单不能重复');
    check(c.basis?.trim(), '出口准入须填写企业批准依据');
  }
  if (r.type === 'person') {
    check(c.employee && c.name && r.key === c.employee, '人员编码、姓名必填且与业务编码一致');
    check(!c.account || ['u1', 'u2', 'u3', 'u4', 'u5'].includes(c.account), '请选择已有演示账号，人员可暂不绑定账号');
    check(ruleAt(s, 'department', c.department, r.effective, r.org), '人员所属部门无有效版本');
    check(c.account !== 'u5' || c.active !== false, '演示管理员账号须保持可用');
    check(
      !s.configuration.some(
        x =>
          x.type === 'person' &&
          x.key !== r.key &&
          x.content.account &&
          x.content.account === c.account &&
          ruleAt(s, 'person', x.key, r.effective, r.org)?.id === x.id
      ),
      '该账号已绑定其他人员；请先按生效日期解除原关系'
    );
  }
  if (r.type === 'compliancePolicy') validateCompliancePolicy(s, r);
  if (r.type === 'pricePolicy') validatePricePolicy(s, r);
  if (r.type === 'outsourcingTerms') validateOutsourcingTerms(s, r);
  if (r.type === 'productionRoute') validateProductionRoute(s, r);
  if (r.type === 'resourceFit') validateResourceFitRule(s, r);
  if (r.type === 'cleaningMatrix') validateCleaningStandardRule(r);
  if (r.type === 'materialCoding') validateMaterialCodingRule(r);
  if (r.type === 'materialClass') {
    if (r.contractVersion === 1) {
      for (const [list, def] of [
        ['usages', 'usage'],
        ['markets', 'market']
      ])
        check(
          Array.isArray(c[list]) &&
            c[list].length > 0 &&
            c[list].every(v => typeof v === 'string' && v.trim()) &&
            new Set(c[list]).size === c[list].length &&
            c[list].includes(c[def]),
          '分类用途和市场候选须非空、不重复且包含默认值'
        );
    }
    check(
      validateClassBaseUnit(s, r) && c.usage && c.market && c.quality,
      '分类默认用途、市场、质量模板和基本单位须完整'
    );
    validateClassRequiredFields(r, modulesJson.find(m => m.code === 'MD')?.fields || []);
    /* WP-FIX MD-01/MD-04 */ check(
      !c.parent || (c.parent !== r.key && !!ruleAt(s, 'materialClass', c.parent, r.effective, r.org)),
      '上级分类无效或循环'
    );
    let parent = c.parent,
      seen = new Set([r.key]);
    while (parent) {
      check(!seen.has(parent), '存货分类存在循环');
      seen.add(parent);
      parent = ruleAt(s, 'materialClass', parent, r.effective, r.org)?.content.parent;
    }
  }
  if (r.type === 'transport')
    check(
      c.name && Array.isArray(c.documents) && c.documents.length && c.documents.every(x => ['RCV', 'SHIP'].includes(x)),
      '运输方式须有名称及有效适用单据'
    );
  if (r.type === 'seed')
    check(Number.isInteger(Number(c.maxGeneration)) && Number(c.maxGeneration) > 0, '最大代次须为正整数');
  if (r.type === 'hazardZone') validateHazardZone(s, r); // F-HAZ-N01/N02
  if (r.type === 'qualificationEventMatrix') validateQualificationMatrix(r); // WP-FIX PUR-10/PUR-10b
  if (r.type === 'department' && String(c.depreciationAccount || '').trim() && c.depreciationAccount !== '待企业确认') {
    // WP-FIX CST-06
    const code = String(c.depreciationAccount || '')
      .trim()
      .split(' ')[0];
    check(
      code &&
        s.configuration.some(x => x.type === 'account' && x.key === code && x.status === '有效' && x.org === r.org) &&
        ['成本', '损益'].includes(
          s.configuration.find(x => x.type === 'account' && x.key === code && x.org === r.org)?.content?.category
        ),
      '部门折旧费用科目须为本组织有效的成本或损益类科目，或填写“待企业确认”'
    );
  }
  if (r.type === 'weighingTolerance') validateWeighingTolerance(r);
  if (r.type === 'weighingScale') validateWeighingScale(r); // WP-FIX QA-03
  if (
    [
      'paymentTerm',
      'overdueShipmentStop',
      'overShipmentTolerance',
      'receiptMeasurementBasis',
      'qualityPriceTerms'
    ].includes(r.type)
  )
    validateTradeParameter(r, c); // WP-FIX F7a
  if (r.type === 'batchMergeRule') {
    check(String(c.basis || '').trim(), '请填写合批规则的工艺质量批准依据');
    check(typeof c.crossOrder === 'boolean', '请明确是否允许跨工单合并');
  }
  if (r.type === 'coaTemplate') {
    check(c.item && r.key === c.item, 'COA 模板编码须为适用物料');
    check(
      Array.isArray(c.items) && c.items.length && c.items.every(x => String(x || '').trim()),
      'COA 模板须列示检验项目'
    );
    check(String(c.basis || '').trim(), '请填写 COA 模板依据');
  }
  if (r.type === 'unitSystem') validateUnitSystem(r); // WP-FIX MD-01 (Q08)
  if (r.type === 'productFamily') validateProductFamily(r); // WP-FIX MD-04 (Q01/Q03)
  if (r.type === 'labelTemplate') {
    check(String(c.version || '').trim(), '请填写标签版本号');
    check(String(c.basis || '').trim(), '请填写标签批准依据');
  }
  if (r.type === 'shipmentShelfLife') {
    check(
      c.minRemainingDays === '待企业确认' ||
        (Number.isInteger(Number(c.minRemainingDays)) && Number(c.minRemainingDays) >= 0),
      '剩余效期天数须为非负整数或“待企业确认”'
    );
    check(String(c.basis || '').trim(), '请填写剩余效期要求依据');
  }
  if (r.type === 'containmentScope') {
    check(r.key === 'MRB', '偏差遏制范围规则编码须为 MRB');
    check(['整批', '处置数量', '待企业确认'].includes(c.scope), '遏制范围须选择整批、处置数量或待企业确认（Q06）');
    check(String(c.basis || '').trim(), '请填写遏制范围依据');
  } // WP-FIX UI-17
  if (r.type === 'qualityReleaseDuty') {
    check(
      Array.isArray(c.conflictingDuties) && c.conflictingDuties.every(x => ['称量复核', '过程复核'].includes(x)),
      '职责冲突只能选择称量复核、过程复核'
    );
    check(String(c.basis || '').trim(), '请填写授权矩阵依据');
  }
  if (r.type === 'budgetBasis') {
    check(r.key === 'default', '项目预算口径当前须使用 default 规则编码');
    check(['含税', '不含税', '待企业确认'].includes(c.taxBasis), '项目预算口径须选择含税、不含税或待企业确认（Q11）');
    check(String(c.basis || '').trim(), '项目预算口径须填写企业批准依据');
  } // WP-FIX PUR-02 (Q11)
  if (r.type === 'researchStage') {
    const stages = c.stages || [],
      codes = stages.map(x => x.code);
    check(
      Array.isArray(stages) &&
        stages.length > 0 &&
        stages.every(x => /^[a-z][a-z0-9_-]*$/.test(x.code || '') && x.name?.trim() && x.evidence?.trim()),
      '研发阶段须有稳定编码、名称与准入依据'
    );
    check(
      new Set(codes).size === codes.length && new Set(stages.map(x => x.name)).size === stages.length,
      '研发阶段编码与名称不得重复'
    );
    check(
      stages.every(x => !x.next || (codes.includes(x.next) && x.next !== x.code)),
      '研发阶段目标无效或指向自身'
    );
    for (const stage of stages) {
      let cursor = stage,
        seen = new Set();
      while (cursor?.next) {
        check(!seen.has(cursor.code), '研发阶段推进存在循环');
        seen.add(cursor.code);
        cursor = stages.find(x => x.code === cursor.next);
      }
    }
  }
  return true;
}
export function simulateConfiguration(s, r, sample = {}) {
  validateConfiguration(s, r);
  const result = {impact: configurationImpact(s, r)};
  if (r.type === 'compliancePolicy') {
    result.compliance = simulateCompliancePolicy(s, r, sample);
    result.result = result.compliance.message;
    return result;
  }
  if (r.type === 'pricePolicy') {
    result.pricePolicy = simulatePricePolicy(s, r, sample);
    result.result = result.pricePolicy.description;
    return result;
  }
  if (r.type === 'outsourcingTerms') {
    result.outsourcingTerms = simulateOutsourcingTerms(s, r, sample);
    result.result = result.outsourcingTerms.description;
    return result;
  }
  if (r.type === 'productionRoute') {
    result.productionRoute = simulateProductionRoute(s, r, sample);
    result.result = result.productionRoute.description;
    return result;
  }
  if (r.type === 'resourceFit') {
    result.resourceFit = simulateResourceFit(s, r, sample);
    result.result = result.resourceFit.description;
    return result;
  }
  if (r.type === 'cleaningMatrix') {
    result.cleaningMatrix = simulateCleaningStandard(r, sample);
    result.result = result.cleaningMatrix.description;
    return result;
  }
  if (r.type === 'recoveryPolicy') {
    result.recoveryPolicy = simulateRecoveryPolicy(r, sample);
    result.result = result.recoveryPolicy.description;
    return result;
  }
  if (r.type === 'outputClassification') {
    result.outputClassification = simulateOutputClassification(r);
    result.result = result.outputClassification.description;
    return result;
  }
  if (r.type === 'materialCoding')
    result.result = `组成顺序：${r.content.segments.map(x => (x.type === '固定字符' ? x.value : x.type)).join(r.content.separator)}；流水 ${r.content.sequenceDigits} 位，${r.content.reset}，${r.content.uniqueScope}；正式编号在物料提交审核时分配，历史编号保留`;
  else if (r.type === 'unit')
    result.result = `${Number(sample.qty ?? 10)} ${r.content.unit} = ${quantity(Number(sample.qty ?? 10) * Number(r.content.factor))} ${r.content.base}`;
  else if (r.type === 'posting')
    result.result = `借 ${r.content.debit} ${Number(sample.amount ?? 100).toFixed(2)}；贷 ${r.content.credit} ${Number(sample.amount ?? 100).toFixed(2)}`;
  else if (r.type === 'cashflow')
    result.result = `${r.key} → ${r.content.activity} / ${r.content.project}；新业务按适用日期保存本版本，历史凭证与已建付款指令保持原映射`;
  else if (r.type === 'approval') result.result = approvalRouteText(s, r);
  else if (r.type === 'costing')
    result.result = `${r.content.inventory}；${r.content.wip}；材料完工程度 ${r.content.materialCompletion}，加工完工程度 ${r.content.processingCompletion}`;
  else if (r.type === 'hazardZone')
    result.result = hazardZoneSimulation(s, r); // F-HAZ-N03
  else if (r.type === 'template')
    result.result = `打印标题：${r.content.title}；明细：${r.content.columns.join('、')}；扩展字段：${(r.content.customFields || []).map(f => f.name + '（' + f.type + (f.required ? '，必填' : '') + '）').join('、') || '无'}；${r.content.footer || ''}`;
  else result.result = '结构校验通过；适用范围及历史引用见影响清单';
  return result;
}
export function configurationCommand(state, action, payload, user) {
  check(payload?.requestId?.trim(), '请提供配置请求标识');
  if (action === 'draft') {
    check(payload.org && payload.effective, '新配置须明确组织与生效日期');
    return configAction(state, action, {...payload, contractVersion: 1}, user);
  }
  return configAction(state, action, {...payload, strictCommand: true}, user);
}
export function configAction(state, action, payload, user) {
  const s = copy(state);
  initializeDomain(s);
  let r = s.configuration.find(r => r.id === payload.id);
  if (['approve', 'reject'].includes(action) && user?.role === '系统管理员')
    check(false, '配置须由独立审核岗位批准或退回');
  user = requireAccess(
    s,
    user,
    ['approve', 'reject'].includes(action) ? 'approve' : 'config',
    r || {org: payload.org || s.organization},
    'CFG'
  );
  const strict = payload.strictCommand || payload.contractVersion === 1 || r?.contractVersion === 1;
  const requestFingerprint = stableConfigurationValue({action, payload, user: user.id});
  if (strict) check(payload.requestId?.trim(), '请提供配置请求标识');
  if (payload.requestId) {
    const prior = s.configRuns.find(run => run.requestId === payload.requestId);
    if (prior) {
      check(prior.requestFingerprint === requestFingerprint, '相同请求标识不能提交不同配置内容');
      return {s: copy(state), id: prior.config, replayed: true};
    }
  }
  if (strict && action !== 'draft') check(Number.isInteger(payload.editRevision), '请携带当前配置编辑修订号');
  if (payload.expectedFingerprint && r)
    check(payload.expectedFingerprint === configurationFingerprint(r), '配置内容、范围或依据已变化，请重新核对');
  if (action === 'draft') {
    if (payload.org) requireAccess(s, user, 'config', {org: payload.org}, 'CFG');
    const type = r?.type || payload.type,
      owner = configurationTypes.find(t => t.key === type)?.owner;
    check(user.role === owner || user.role === '系统管理员', '当前岗位不能起草该配置');
    const old = r,
      previous = old?.id,
      ended = payload.ended ?? old?.ended,
      override = payload.override ?? old?.override;
    r = {
      id: nextId(s, 'CFG'),
      type,
      key: payload.key || old?.key || '',
      name: payload.name || old?.name || '',
      org: payload.org || old?.org || s.organization,
      content: copy(payload.content || old?.content || {}),
      effective: payload.effective || '2026-10-01',
      version:
        Math.max(
          0,
          ...s.configuration
            .filter(
              x =>
                x.type === type &&
                x.key === (payload.key || old?.key) &&
                x.org === (payload.org || old?.org || s.organization)
            )
            .map(x => x.version)
        ) + 1,
      status: '草稿',
      maker: user.id,
      history: [],
      ...(previous ? {previous} : {}),
      evidence: payload.evidence || old?.evidence || '原型演练配置',
      contractVersion: strict ? 1 : 0,
      ...(strict ? {} : {compatibility: 'legacy-adapter'}),
      scope: copy(payload.scope ?? old?.scope ?? {}),
      ...(ended !== undefined ? {ended} : {}),
      attachments: copy(payload.attachments ?? old?.attachments ?? []),
      sourceKind: payload.sourceKind || old?.sourceKind || '演示资料',
      sourceConfirmed: payload.sourceConfirmed ?? false,
      ...(override !== undefined ? {override: copy(override)} : {})
    };
    s.configuration.push(r);
  } else {
    check(r, '配置不存在');
    check(payload.version === undefined || payload.version === r.version, '配置版本已变化');
    check(
      payload.editRevision === undefined || payload.editRevision === (r.editRevision || 0),
      '配置已在其他窗口更新；当前输入已保留，请重新核对最新版本'
    );
    if (action === 'save') {
      check(['草稿', '已退回'].includes(r.status) && r.maker === user.id, '只有起草人可编辑草稿');
      const content = copy(payload.content ?? r.content),
        oldSpec = r.content.packageSpec || `${r.content.factor}kg/袋`,
        newSpec = content.packageSpec || `${content.factor}kg/袋`;
      let name = payload.name ?? r.name;
      if (
        r.type === 'unit' &&
        r.content.unit === '袋' &&
        content.unit === '袋' &&
        r.name === `${r.content.item} ${oldSpec}` &&
        name === r.name &&
        (r.content.item !== content.item || oldSpec !== newSpec)
      )
        name = `${content.item} ${newSpec}`;
      Object.assign(r, {
        name,
        key: payload.key ?? r.key,
        effective: payload.effective ?? r.effective,
        content,
        evidence: payload.evidence ?? r.evidence
      });
      for (const key of ['scope', 'ended', 'attachments', 'sourceKind', 'sourceConfirmed', 'override'])
        if (Object.hasOwn(payload, key)) r[key] = copy(payload[key]);
      r.simulation = null;
      delete r.simulatedFingerprint;
      delete r.submittedFingerprint;
      delete r.approvedFingerprint;
    } else if (action === 'simulate') {
      check(['草稿', '已退回'].includes(r.status), '当前版本不可修改模拟结果');
      r.simulation = simulateConfiguration(
        r.type === 'resourceFit'
          ? {...s, docs: Object.fromEntries(Object.entries(s.docs || {}).filter(([, d]) => recordAllowed(s, user, d)))}
          : s,
        r,
        payload.sample
      );
      r.simulatedContent = JSON.stringify(r.content);
      r.simulatedFingerprint = configurationFingerprint(r);
    } else if (action === 'submit') {
      check(r.maker === user.id && ['草稿', '已退回'].includes(r.status), '只有起草人可提交');
      validateConfiguration(s, r);
      check(
        r.simulation &&
          r.simulatedContent === JSON.stringify(r.content) &&
          r.simulatedFingerprint === configurationFingerprint(r),
        '请先对当前配置运行模拟'
      );
      r.status = '待审核';
      r.snapshot = copy(r.content);
      r.submittedFingerprint = configurationFingerprint(r);
      r.approvalSnapshot = copy({
        type: r.type,
        key: r.key,
        org: r.org,
        scope: r.scope,
        effective: r.effective,
        ...(r.ended !== undefined ? {ended: r.ended} : {}),
        content: r.content,
        evidence: r.evidence,
        attachments: r.attachments,
        ...(r.override !== undefined ? {override: r.override} : {})
      });
    } else if (action === 'approve' || action === 'reject') {
      check(user.role === '审核员' && user.id !== r.maker, '需要独立审核岗位');
      check(r.status === '待审核', '配置不在待审核状态');
      if (action === 'approve')
        check(r.submittedFingerprint === configurationFingerprint(r), '提交后的内容、范围或依据已变化，须重新提交');
      if (action === 'reject') check(payload.reason?.trim(), '请填写驳回原因');
      r.status = action === 'approve' ? '已批准' : '已退回';
      r.reviewer = user.id;
      if (action === 'approve') r.approvedFingerprint = configurationFingerprint(r);
    } else if (action === 'publish') {
      check(user.role === '系统管理员', '需要配置发布权限');
      check(r.status === '已批准', '配置须先独立批准');
      check(
        JSON.stringify(r.content) === JSON.stringify(r.snapshot) &&
          r.approvedFingerprint === configurationFingerprint(r),
        '发布内容、范围或依据与批准快照不一致'
      );
      validateConfiguration(s, r);
      if (r.type === 'warehouse') requireWarehouseChangeSafe(s, r);
      check(
        impactTrackedConfigurationTypes.has(r.type),
        '该配置类型尚无自动影响追踪，当前禁止发布；须先建立业务对象与历史引用清单'
      );
      check(
        !configurationVisibleImpact(s, r, user).hidden,
        '存在当前岗位无权核对的关联业务；请由有来源查询权限的发布岗位办理'
      );
      check(
        r.contractVersion === 1 ||
          !s.configuration.some(
            x =>
              x.id !== r.id &&
              x.type === r.type &&
              x.key === r.key &&
              x.org === r.org &&
              x.status === '有效' &&
              x.effective === r.effective
          ),
        '同一生效日已有有效规则'
      );
      check(!payload.simulateFailure, '模拟发布失败：当前有效配置保持不变');
      r.status = '有效';
      r.publisher = user.id;
      r.publishedFingerprint = configurationFingerprint(r);
      r.publishedImpact = configurationImpactStages(s, r);
    } else if (action === 'retire') {
      check(user.role === '系统管理员' && r.status === '有效', '需要有效配置及停用权限');
      check(payload.reason?.trim(), '请填写停用依据');
      if (r.type === 'warehouse') requireWarehouseChangeSafe(s, r, {retire: true});
      if (r.type === 'account')
        check(
          !s.vouchers.some(v => v.lines.some(l => String(l.account).startsWith(r.key))),
          '该科目已有业务引用，请先发布替代映射'
        );
      if (r.type === 'unit')
        check(!s.batches.some(b => b.item === r.content.item && b.qty > 0), '该计量规则仍有库存引用，须使用替代版本');
      if (strict) check(payload.date, '请明确停用日期');
      const date = payload.date || '2026-09-30';
      validDate(date);
      check(date >= r.effective, '停用日期不能早于生效日期');
      if (!strict) r.ended = date;
      r.retiredAt = date;
      r.retirement = {date, reason: payload.reason, user: user.id};
    } else throw Error('不支持的配置操作');
  }
  if (r.type === 'hazardZone' && ['submit', 'approve', 'publish'].includes(action)) requireHazardZoneTrial(s, r); // F-HAZ-N03: no rule is submitted, approved or published while stock in the zone breaks it
  r.editRevision = (r.editRevision || 0) + 1;
  r.history.push({action, user: user.id, time: new Date().toISOString(), reason: payload.reason || ''});
  s.configRuns.push({
    id: nextId(s, 'CRUN'),
    config: r.id,
    action,
    result: r.simulation?.result || r.status,
    user: user.name,
    ...(payload.requestId ? {requestId: payload.requestId, requestFingerprint} : {})
  });
  audit(s, r.id, user, '配置' + action, r.name);
  s.revision++;
  return {s, id: r.id};
}
export function configuredJournal(s, d, n, type, debit, credit) {
  const rule = ruleAt(s, 'posting', `${d.code}:${type}`, d.date, d.org);
  const configured = s.configuration.some(
    r => r.type === 'posting' && r.key === `${d.code}:${type}` && r.org === d.org
  );
  check(!configured || rule, '凭证生成失败：' + d.id + ' / ' + type + ' 缺少当前有效凭证规则；发布有效替代版本后重试');
  const v = pairJournal(s, d, n, type, rule?.content.debit || debit, rule?.content.credit || credit, {
    ruleVersion: rule?.id || 'SIM-DEFAULT:' + d.code + ':' + type,
    aux: d.fields?.['供应商'] || d.fields?.['客户'] || d.fields?.['受托方'] || d.fields?.['接收方'] || '',
    auxiliaryId: d.partnerId,
    auxiliaryRole: d.partnerRole
  });
  if (v && rule?.content.signatureRequired) v.signatureRequired = true;
  return v;
}

export {
  ruleAt,
  physicalQuantity,
  quantityFactor,
  packageRules,
  resolveConfiguration,
  configurationSnapshot,
  configurationFingerprint
};
