export const extraPages = {
  CLOSE: {name: '期末结账', group: '财务管理'},
  RETQC: {name: '线边退料复核', group: '质量管理'},
  MIG: {name: '期初数据导入', group: '管理配置'},
  OPS: {name: '系统管理', group: '管理配置'},
  STOCKOPS: {name: '库存管理', group: '仓储管理'},
  DELIVERY: {name: '销售交付', group: '销售管理'},
  SALESFLOW: {name: '应收管理', group: '财务管理'},
  INVMATCH: {name: '应付管理', group: '财务管理'},
  FUNDS: {name: '收付款管理', group: '财务管理'},
  LEDGER: {name: '账簿报表', group: '财务管理'},
  COSTRUN: {name: '成本核算', group: '财务管理'},
  ASSETS: {name: '固定资产', group: '财务管理'},
  CFG: {name: '基础配置', group: '管理配置'}
};
// Order follows task dependencies within each role's business area.
export const navigationGroups = [
  {name: '采购管理', codes: ['SUP', 'PR', 'CMP', 'SRC', 'CTR', 'PO']},
  {name: '生产管理', codes: ['RD', 'REC', 'SEED', 'EQ', 'PLAN', 'EXEC', 'CONT', 'OUT', 'RECOV', 'ENV']},
  {name: '质量管理', codes: ['QC', 'REL', 'RETQC', 'SAMPLE', 'MRB', 'TRACE']},
  {
    name: '仓储管理',
    codes: ['STOCKOPS', 'STK', 'RCV', 'ISS', 'FIN', 'SHIP', 'RET', 'MOV', 'COUNT', 'TANK', 'PKG', '3PL', 'HAZ', 'WARN']
  },
  {name: '销售管理', codes: ['CUS', 'SO', 'DELIVERY', 'CREDIT', 'EXPORT']},
  {
    name: '财务管理',
    codes: [
      'INVMATCH',
      'AP',
      'SET',
      'SALESFLOW',
      'AR',
      'FUNDS',
      'PAY',
      'CASH',
      'ASSETS',
      'FA',
      'COSTRUN',
      'CO',
      'ALLOC',
      'WIP',
      'JOINT',
      'LOSS',
      'VAR',
      'VOUCH',
      'LEDGER',
      'CLOSE'
    ]
  },
  {name: '管理配置', codes: ['CFG', 'RM', 'MD', 'BP', 'PRC', 'AUTH', 'MIG', 'OPS', 'EVENT']}
];
export const documentOwners = {
  AP: 'INVMATCH',
  SET: 'INVMATCH',
  AR: 'SALESFLOW',
  PAY: 'FUNDS',
  CASH: 'FUNDS',
  CO: 'COSTRUN',
  ALLOC: 'COSTRUN',
  WIP: 'COSTRUN',
  JOINT: 'COSTRUN',
  LOSS: 'COSTRUN',
  VAR: 'COSTRUN',
  FA: 'ASSETS',
  STK: 'STOCKOPS',
  RM: 'CFG',
  AUTH: 'CFG'
};
export const documentNames = {
  CREDIT: '订单预收分配',
  AP: '采购发票',
  SET: '采购质价结算',
  AR: '收入确认单',
  CASH: '收款核销单',
  FA: '资产验收转固',
  STK: '库存冻结与解冻',
  VAR: '成本差异分析',
  AUTH: '权限申请单',
  EXEC: '投料与报工',
  SHIP: '销售出库',
  CMP: '采购合规审查',
  PRC: '销售价格',
  CONT: '连续生产计量',
  HAZ: '受控物料入库'
};
export const moduleDisplayName = (code, modules = []) =>
  documentNames[code] || modules.find(module => module.code === code)?.name || code;
export const configSections = {
  organization: {
    name: '组织与人员',
    types: ['organization', 'department', 'person'],
    keywords: '法人 账簿 部门 成本中心 人员 账号'
  },
  inventory: {
    name: '库存基础设置',
    types: [
      'warehouse',
      'unit',
      'unitSystem',
      'resourceFit',
      'materialCoding',
      'materialClass',
      'productFamily',
      'dictionary',
      'transport',
      'hazardZone'
    ],
    keywords: '仓库 库位 计量 包装 计量单位体系 干湿基 浓度 存货分类 产品族 收发类别 运输方式 危险物料 库区限制'
  }, // F-HAZ-N01: hazardZone; WP-FIX MD-01/MD-04: unitSystem, productFamily
  rules: {
    name: '业务规则',
    types: [
      'account',
      'posting',
      'cashflow',
      'costing',
      'recoveryPolicy',
      'outputClassification',
      'periodTransfer',
      'invoiceTolerance',
      'inspection',
      'quality',
      'seed',
      'productionRoute',
      'cleaningMatrix',
      'compliancePolicy',
      'qualificationEventMatrix',
      'weighingTolerance',
      'weighingScale',
      'budgetBasis',
      'paymentTerm',
      'overdueShipmentStop',
      'overShipmentTolerance',
      'receiptMeasurementBasis',
      'qualityPriceTerms',
      'batchMergeRule',
      'coaTemplate',
      'labelTemplate',
      'shipmentShelfLife',
      'containmentScope',
      'currencyPolicy',
      'costObject',
      'periodReopen',
      'researchStage',
      'template',
      'interface',
      'interfaceRoute',
      'dashboardKpi',
      'migrationTemplate',
      'recallValuation',
      'changeoverWait',
      'trialBatchConversion',
      'limsInbound',
      'voucherAccounts',
      'batchNumbering',
      'demoEvidence'
    ],
    keywords:
      '会计科目 凭证 现金流 成本 计价 回收再投 联产品 副产品 期末转账 采购发票 价税容差 检验标准 质量 菌种 清洗矩阵 证照事件矩阵 在途资格 称量容差 秤 量程 分度 付款条件 账期 逾期停发 超发容差 收货容差 计量口径 结算量 质价扣款 研发阶段 模板 接口 外币 汇率 汇兑损益 成本对象 辅助生产分配 先进先出 撤回截止 反关账 接口责任 主写入方 凭证状态 经营指标 看板口径 数据截止 迁移模板 回退计划 召回价值差额 召回计价口径 换线清洗等待 检测等待 排程等待 试验批 转商业 LIMS 入站 乱序 凭证科目配置 科目角色 批次编号规则 批次号 演示单据依据'
  },
  access: {
    name: '审批与权限',
    types: ['post', 'dutySeparation', 'approval', 'permission', 'qualityReleaseDuty'],
    keywords: '具名岗位 职责互斥 授权矩阵 审批路由 岗位 权限 数据范围 代理授权'
  }
};
export const configSectionFor = type =>
  Object.keys(configSections).find(key => configSections[key].types.includes(type));
export const ownerSection = {RM: 'inventory', AUTH: 'access'};
export const workspaceDescriptions = {
  INVMATCH: '登记采购发票，核对实收与暂估，处理质价结算、应付余额和采购红冲。',
  DELIVERY: '承接已完成销售出库，登记客户实际签收数量与回执依据；收入确认和开票由财务工作台继续办理。',
  SALESFLOW: '按交付确认收入与应收，办理销售开票、合同资产转应收和退货结算。',
  FUNDS: '登记银行到账，申请与查证付款，办理预收分配、往来核销和客户退款。',
  COSTRUN: '归集材料与加工费用，核算在制和完工成本，办理联副产品分配、损耗及成本调整。',
  ASSETS: '办理在建采购与验收转固，管理资产卡片、变动、折旧和资产子账。',
  STOCKOPS: '查询批次库存，办理冻结解冻、合批拆包装、其他收发及库存统计。',
  RETQC: '复核生产线边退料的原领料行、待检批次与质量证据，决定放行或不合格处置。',
  CFG: '维护基础资料和适用业务规则，变更经过模拟、审核和发布后生效。'
};
export const groupFor = code => navigationGroups.find(g => g.codes.includes(code))?.name;
const configEntry = section => ({
  key: 'CFG:' + section,
  code: 'CFG',
  label: configSections[section].name,
  view: 'L?section=' + section,
  keywords: configSections[section].keywords
});
export function sidebarEntries(group, allowed, query = '', names = {}) {
  const search = query.trim().toLowerCase(),
    leaf = code => ({key: code, code, label: names[code] || code});
  const main =
    group.name === '管理配置'
      ? [
          configEntry('organization'),
          configEntry('inventory'),
          ...['MD', 'BP', 'PRC'].map(leaf),
          configEntry('rules'),
          configEntry('access'),
          ...['MIG', 'OPS', 'EVENT'].map(leaf)
        ]
      : group.codes.filter(code => !documentOwners[code]).map(leaf);
  const documents = group.codes
    .filter(code => documentOwners[code] && (search || !allowed(documentOwners[code])))
    .map(leaf);
  const entries = [...main, ...documents];
  return entries.filter(
    e =>
      allowed(e.code) &&
      (!search ||
        [e.label, e.key, e.key === e.code ? names[e.code] : '', e.keywords]
          .filter(Boolean)
          .join(' ')
          .toLowerCase()
          .includes(search))
  );
}
// The page a flow node's address opens (#/CODE/N0x[/document]): an approval node the review page, a system node the
// detail page. An operation node opens where its document is worked on now: the draft editor while the document is a
// draft or returned, the execution page otherwise. Without a document, an operation node that comes before the module's
// first approval node (registering, submitting) opens the module list, where drafts are created; a later one opens the
// execution queue.
export function nodeView(module, step, {document, draft} = {}) {
  if (module.code === 'AUTH' && step === 'N06') return 'Q';
  const node = module.nodes.find(n => n.id.endsWith('-' + step));
  if (node?.kind === 'approval') return 'A';
  if (node?.kind === 'system') return 'D';
  if (document) return draft ? 'C' : 'E';
  const approval = module.nodes.findIndex(n => n.kind === 'approval');
  return approval < 0 || module.nodes.indexOf(node) < approval ? 'L' : 'E';
}
