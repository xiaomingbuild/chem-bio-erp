// WP-04 R3: moved verbatim from DomainPanels.jsx (declarations in their original order).
import {
  compliancePolicyKey,
  complianceActivities,
  complianceFilingPending
} from '../domain/compliance-configuration.mjs';
import {productionRoutes} from '../domain/production.mjs';
import {productionRouteStrains, hasProductionRouteContract} from '../domain/production-route.mjs';
import {
  resourceFitObjects,
  resourceFitPurposes,
  resourceFitCategoryChoices,
  resourceFitSimulationDocuments
} from '../domain/resource-adaptation.mjs';
import {effectiveMaterialChoices} from '../domain/material-coding.mjs';
import {canAccess, moduleAllowed, permissionOperations, recordAllowed, resolveUser, sameActor} from '../ui/access.mjs';
import {useViewState} from '../view-state.jsx';
import React, {useState} from 'react';
import {
  Typography,
  Space,
  Button,
  Input,
  InputNumber,
  Select,
  Form,
  Modal,
  Drawer,
  Descriptions,
  Alert,
  Checkbox,
  Row,
  Col,
  Divider,
  Popconfirm
} from 'antd';
import {PlusOutlined} from '@ant-design/icons';
import {Status, tokens} from '../../../design-system/theme.jsx';
import {
  configurationCommand,
  configurationFingerprint,
  configurationStatusAt,
  configurationTypes,
  configurationVisibleImpact,
  impactTrackedConfigurationTypes
} from '../domain/configuration.mjs';
import {qualificationActions, qualificationPending} from '../domain/receipt-qualification.mjs';
import {
  comparisonSources,
  outsourcingContractPatch,
  outsourcingFeeBases,
  outsourcingOwnership,
  pricePolicyScenarios,
  pricePolicyUnitPending
} from '../domain/commercial-configuration.mjs';
import {incomingCurrencyOptions} from '../domain/treasury.mjs';
import {
  currencyRateSources,
  currencyDifferenceModes,
  costingInventoryMethods,
  costObjectTypes,
  auxiliaryAllocationModes,
  periodReopenModes,
  recoveryValueModes
} from '../domain/finance-policy.mjs'; // WP-FIX F8c
import {interfaceScopes, interfaceVoucherModes} from '../domain/interface-routing.mjs';
import {migrationKinds} from '../domain/migration-template.mjs';
import {externalInterfaceCatalog} from '../domain/external-interface-contract.mjs'; // WP-FIX F8d
import {
  approvalCategories,
  postAreas,
  postDuties,
  separationEnforcements,
  separationScopes
} from '../domain/post-authorization.mjs'; // WP-FIX F8b
import {shelfLifeKeyLabel} from '../domain/stock-release-controls.mjs'; // WP-FIX AUD-1-quality-production-10
import {recallValuationModes} from '../domain/recall-valuation.mjs'; // WP-FIX AUD-1-quality-production-12
import {limsInboundModes} from '../domain/lims-inbound.mjs'; // WP-FIX CLOSE-qa11-config-3
import {batchNumberingRules} from '../domain/batch-numbering.mjs'; // WP-FIX CLOSE-ui-p2-6
import {create, save, users} from '../erp-store.mjs';
import {organizationAction} from '../domain/organization.mjs';
import modules from '../modules.json';
import {configSections, configSectionFor} from '../navigation.mjs';
import {Title, Text, requestId, DateValue, Grid, reasonField, dateField} from './shared.jsx';

export function ConfigurationPanel({state, user, transact, setTask, onSource, navigate, hasHiddenConfigurationImpact}) {
  const params = new URLSearchParams(location.hash.split('?')[1] || ''),
    sectionKey =
      params.get('section') || configSectionFor(state.configuration.find(r => r.id === params.get('source'))?.type),
    section = configSections[sectionKey],
    choices = configurationTypes
      .filter(t => !section || section.types.includes(t.key))
      .sort((a, b) => (section ? section.types.indexOf(a.key) - section.types.indexOf(b.key) : 0));
  const [storedType, setType] = useViewState('CFG:type', 'organization'),
    [selected, setSelected] = useState(() => new URLSearchParams(location.hash.split('?')[1] || '').get('source')),
    [editing, setEditing] = useState(null),
    [editError, setEditError] = useState(''),
    [form] = Form.useForm();
  const [fitSample, setFitSample] = useState({});
  const editingDate = Form.useWatch('effective', form);
  const routeTemplate = Form.useWatch(['content', 'template'], form);
  const [filter, setFilter] = useState({
    name: '',
    status: '',
    maker: '',
    scope: '',
    date: state.accessDate || '2026-09-30'
  });
  const filterDate = filter.date || state.accessDate || '2026-09-30';
  const type = choices.some(t => t.key === storedType) ? storedType : choices[0].key;
  const currentUser = resolveUser(state, user);
  const configPermission = canAccess(currentUser, [
    ['modules', () => 'CFG'],
    ['operations', () => 'config']
  ]);
  const typeOwner = configurationTypes.find(t => t.key === type)?.owner;
  const canDraftType = configPermission && (currentUser.role === typeOwner || currentUser.role === '系统管理员');
  const scopeLabel = {
    factory: '工厂',
    line: '产线',
    resource: '资源',
    product: '物料',
    category: '分类',
    use: '用途',
    market: '市场',
    previousProduct: '前物料',
    nextProduct: '后物料',
    previousCategory: '前分类',
    nextCategory: '后分类',
    contract: '合同'
  };
  const scopeOptions = [
    {value: 'default', label: '所属组织默认'},
    ...new Map(
      state.configuration
        .filter(r => r.type === type && recordAllowed(state, currentUser, r))
        .flatMap(r =>
          Object.entries(r.scope || {}).map(([key, value]) => [
            key + ':' + value,
            {value: key + ':' + value, label: scopeLabel[key] + '：' + value}
          ])
        )
    ).values()
  ];
  const matchesScope = r =>
    !filter.scope ||
    (filter.scope === 'default'
      ? Object.keys(r.scope || {}).length === 0
      : Object.entries(r.scope || {}).some(([key, value]) => key + ':' + value === filter.scope));
  const rows = state.configuration
    .filter(
      r =>
        r.type === type &&
        recordAllowed(state, currentUser, r) &&
        matchesScope(r) &&
        (!filter.name || (r.name + ' ' + r.key).includes(filter.name)) &&
        (!filter.status || configurationStatusAt(r, filterDate) === filter.status) &&
        (!filter.maker || r.maker === filter.maker)
    )
    .map(r => ({...r, status: configurationStatusAt(r, filterDate)}));
  const record = state.configuration.find(r => r.id === selected && recordAllowed(state, currentUser, r));
  const recordView = record ? {status: configurationStatusAt(record, filterDate)} : null;
  const {
    visible: impact,
    hidden: filteredImpact,
    stages: impactStages
  } = record ? configurationVisibleImpact(state, record, currentUser) : {visible: null, hidden: false};
  const hiddenImpact = filteredImpact || !!(record && hasHiddenConfigurationImpact?.(record));
  const impactRows = impactStages
    ? Object.entries(impactStages).flatMap(([kind, ids]) =>
        ids.flatMap(id => {
          const source =
            state.docs[id] ||
            state.vouchers.find(r => r.id === id) ||
            (state.paymentInstructions || []).find(r => r.id === id) ||
            (state.costRuns || []).find(r => r.id === id) ||
            (state.monthlyValuations || []).find(r => r.id === id) ||
            state.batches.find(r => r.id === id) ||
            (state.stockTransformations || []).find(r => r.id === id) ||
            state.configuration.find(r => r.id === id);
          return [
            {
              id: kind + id,
              source: id,
              kind:
                {
                  draft: '待提交／审核中',
                  approved: '已批准待执行',
                  partial: '部分执行',
                  historical: '历史完成',
                  balances: '库存与未清余额'
                }[kind] || kind,
              status: source?.status || source?.quality || '保留来源',
              execution: source?.execution || ''
            }
          ];
        })
      )
    : [];
  const impactTracked = impactTrackedConfigurationTypes.has(record?.type);
  const recordOwner = configurationTypes.find(t => t.key === record?.type)?.owner;
  const canCopyRecord =
    !!record && configPermission && (currentUser.role === recordOwner || currentUser.role === '系统管理员');
  const canEditRecord =
    !!record &&
    configPermission &&
    sameActor(record.maker, currentUser.id) &&
    ['草稿', '已退回'].includes(record.status);
  const canApproveRecord =
    !!record &&
    canAccess(currentUser, [
      ['modules', () => 'CFG'],
      ['operations', () => 'approve'],
      ['roles', () => ['审核员']],
      ['differentFrom', () => record.maker]
    ]) &&
    record.status === '待审核';
  const canPublishRecord =
    !!record &&
    configPermission &&
    currentUser.role === '系统管理员' &&
    record.status === '已批准' &&
    impactTracked &&
    !hiddenImpact;
  const canRetireRecord = !!record && configPermission && currentUser.role === '系统管理员' && record.status === '有效';
  const openRecord = id => {
    setSelected(id);
    navigate?.(
      'CFG',
      `L?section=${encodeURIComponent(sectionKey || configSectionFor(state.configuration.find(r => r.id === id)?.type) || '')}\u0026source=${encodeURIComponent(id)}`
    );
  };
  const closeRecord = () => {
    setSelected(null);
    navigate?.('CFG', `L?section=${encodeURIComponent(sectionKey || '')}`);
  };
  const accounts = users.map(u => {
    const person = state.configuration
      .filter(
        r =>
          r.type === 'person' &&
          r.content.account === u.id &&
          r.status === '有效' &&
          r.effective <= (editing?.effective || '2026-09-30')
      )
      .sort((a, b) => b.effective.localeCompare(a.effective))[0];
    return {
      value: u.id,
      label: `${person?.content.name || u.name} · ${u.role} · ${person?.content.active === false ? '离岗' : '在岗'}（${u.id}）`
    };
  });
  const postOptions = [
    ...new Map(
      state.configuration
        .filter(r => r.type === 'post' && ['有效', '待企业确认'].includes(r.status))
        .map(r => [
          r.key,
          {value: r.key, label: r.name + ' · ' + r.key + (r.status === '有效' ? '' : ' · ' + r.status)}
        ])
    ).values()
  ]; // WP-FIX ORG-02
  const departments = state.configuration
    .filter(r => r.type === 'department' && r.status === '有效')
    .map(r => ({value: r.key, label: r.content.name + ' · ' + r.key + ' · ' + r.status}));
  const fields = {
    compliancePolicy: [
      ['classificationCode', '监管分类编码'],
      ['classificationName', '监管分类名称'],
      ['activity', '业务活动', 'select', complianceActivities],
      ['requiredTypes', '所需证照类别（明确免证时留空）', 'tags'],
      ['basis', '证照要求或免证依据', 'text'],
      ['filings', '事后备案要求（本分类与业务方向；无需备案时留空列表）', 'complianceFilings']
    ],
    person: [
      ['employee', '人员编码'],
      ['name', '人员姓名'],
      ['account', '绑定账号（可空）', 'select', accounts],
      ['department', '所属部门', 'select', departments],
      ['active', '人员在岗', 'check']
    ],
    organization: [
      ['organization', '法人组织'],
      ['book', '账簿'],
      ['currency', '本位币'],
      ['period', '启用期间']
    ],
    department: [
      ['code', '部门编码'],
      ['name', '部门名称'],
      ['costCenter', '成本中心'],
      ['parent', '上级部门'],
      ['depreciationAccount', '折旧费用科目（WP-FIX CST-06；未确认填“待企业确认”）'],
      ['depreciationBasis', '折旧去向依据', 'text']
    ],
    warehouse: [
      ['code', '仓库编码'],
      ['name', '仓库名称'],
      ['locations', '库位', 'tags'],
      ['quarantineLocations', '隔离库位', 'tags'],
      ['owner', '货主'],
      ['custodian', '外部保管方（代储仓填写，自有仓留空）']
    ],
    unit: [
      ['item', '物料'],
      ['unit', '业务单位'],
      ['packageSpec', '包装规格（袋装必填）'],
      ['base', '基本单位'],
      ['factor', '换算系数', 'number'],
      ['precision', '数量小数位', 'number'],
      ['conversionBasis', '跨质量与体积的换算依据（如密度，WP-FIX MD-01）', 'text']
    ], // F-3PL-N01: an external warehouse names its custodian
    account: [
      ['code', '科目编码'],
      ['name', '科目名称'],
      ['category', '科目类别'],
      ['direction', '余额方向', 'select', ['借', '贷']],
      [
        'auxiliary',
        '辅助核算',
        'select',
        [
          '可选',
          '无',
          '客商',
          '客户',
          '供应商',
          '部门',
          '项目',
          '客商、部门',
          '客商、项目',
          '客户、部门',
          '客户、项目',
          '供应商、部门',
          '供应商、项目',
          '部门、项目',
          '客商、部门、项目'
        ]
      ]
    ],
    cashflow: [
      ['project', '现金流项目名称'],
      ['activity', '活动分类', 'select', ['经营活动', '投资活动', '筹资活动']]
    ],
    posting: [
      ['signatureRequired', '资金凭证签字后记账', 'check'],
      [
        'debit',
        '借方科目',
        'select',
        state.configuration.filter(r => r.type === 'account' && r.status === '有效').map(r => r.name)
      ],
      [
        'credit',
        '贷方科目',
        'select',
        state.configuration.filter(r => r.type === 'account' && r.status === '有效').map(r => r.name)
      ]
    ],
    // WP-FIX ORG-02 (§2.5, Q13): routes name posts and a B/C category per amount threshold; historical account routes keep their account steps.
    approval:
      editing?.content?.steps && !editing?.content?.stepPosts
        ? [
            [
              'steps',
              '审批人顺序（历史账号路由）',
              'selectMultiple',
              accounts.filter(r => ['审核员', '记账员'].includes(users.find(u => u.id === r.value)?.role))
            ],
            ['threshold', '适用金额阈值', 'number'],
            ['makerCannotReview', '经办审核分离', 'check']
          ]
        : [
            ['category', '审批类别（§2.5）', 'select', approvalCategories],
            ['stepPosts', '审批岗位顺序', 'selectMultiple', postOptions],
            ['threshold', '适用金额阈值', 'number'],
            ['belowThresholdCategory', '低于阈值的审批类别', 'select', approvalCategories],
            ['belowThresholdPosts', '低于阈值的审批岗位', 'selectMultiple', postOptions],
            ['makerCannotReview', '经办审核分离', 'check']
          ],
    post: [
      ['areas', '职责范围（§13.1）', 'selectMultiple', postAreas],
      ['accounts', '在岗账号', 'selectMultiple', accounts],
      ['duties', '系统职责', 'selectMultiple', postDuties],
      ['nodeRoles', '对应流程岗位', 'tags'],
      ['basis', '岗位设置依据（Q13）', 'text']
    ], // WP-FIX ORG-01
    dutySeparation: [
      ['duties', '互斥职责（两项）', 'selectMultiple', postDuties],
      ['scope', '互斥范围', 'select', separationScopes],
      ['enforcement', '执行状态（未确认选“待企业确认”）', 'select', separationEnforcements],
      ['basis', '授权矩阵依据（Q13）', 'text']
    ], // WP-FIX ORG-01 / PUR-19 / QA-02
    permission: [
      ['user', '用户', 'select', accounts],
      ['role', '职责', 'select', ['经办员', '审核员', '执行员', '记账员', '系统管理员']],
      ['scope', '组织范围'],
      ['operations', '允许操作', 'selectMultiple', permissionOperations.map(([key, label]) => label)],
      ['modules', '允许功能代码（空为全部）', 'tags'],
      ['warehouses', '允许仓库（空为全部）', 'tags'],
      ['until', '代理到期日', 'date']
    ],
    costing: [
      [
        'inventory',
        '存货计价（先进先出待 Q11 实现，选用时成本路径拦截）',
        'select',
        [...costingInventoryMethods, '待企业确认']
      ],
      ['wip', '在制计价', 'select', ['分项约当', '按实际投料']],
      ['materialCompletion', '材料完工程度', 'number'],
      ['processingCompletion', '加工完工程度', 'number'],
      ['joint', '联产分配方法', 'select', ['相对售价', '按数量']]
    ],
    recoveryPolicy: [
      ['item', '回收物料'],
      ['sourceRoute', '来源路线', 'select', productionRoutes.map(r => r.key)],
      ['targetRoute', '目标路线', 'select', productionRoutes.map(r => r.key)],
      ['concentrationType', '浓度类型', 'select', ['质量分数', '体积分数']],
      ['denominator', '折算分母', 'select', ['溶液质量']],
      ['unit', '数量单位', 'select', ['kg']],
      ['maxRatio', '最大允许比例', 'number'],
      ['valueMode', '价值处理方式', 'select', [...recoveryValueModes, '待企业确认']],
      ['recoveredItem', '回收料物料身份'],
      ['reuseBasis', '再投比例口径', 'select', ['接收工单投料比例', '回收批溶液质量比例', '待企业确认']],
      ['supported', '当前支持', 'check'],
      ['basis', '策略与价值处理依据', 'text']
    ],
    outputClassification: [
      ['product', '来源产品'],
      ['route', '生产路线', 'select', productionRoutes.map(r => r.key)],
      ['outputs', '产出分类', 'outputClassifications'],
      ['requiredConfirmations', '必需确认岗位', 'selectMultiple', ['工艺', '财务']],
      ['costPolicyKey', '成本政策编码'],
      ['allocationMethod', '分配方法', 'select', ['相对售价', '按数量']],
      ['allocationBase', '分配基础'],
      ['allocationSource', '分配来源'],
      ['basis', '分类与分配依据', 'text']
    ],
    periodTransfer: [
      ['sources', '转出科目编码', 'tags'],
      ['target', '转入科目编码'],
      ['basis', '取数口径', 'select', ['期末余额', '本期借方发生额', '本期贷方发生额']],
      ['ratio', '转账比例 %', 'number']
    ],
    // WP-FIX PUR-10/PUR-10b (Q09) and QA-03 (Q08): enterprise parameters, entered by the owner and published after review.
    qualificationEventMatrix: [
      ['supplierQualification', '收货时供应商资格失效', 'select', [...qualificationActions, qualificationPending]],
      ['materialLicense', '收货时物料合规证照失效', 'select', [...qualificationActions, qualificationPending]],
      ['basis', '批准依据', 'text']
    ],
    weighingTolerance: [
      ['tolerancePercent', '称量容差 %（相对计划投料量）', 'number'],
      ['divisionToleranceRatio', '容差与分度比例（分度×比例 ≤ 容差）', 'number'],
      ['basis', '批准依据', 'text']
    ],
    weighingScale: [
      ['minimumKg', '最小称量 kg', 'number'],
      ['maximumKg', '最大称量 kg', 'number'],
      ['divisionKg', '分度值 kg', 'number'],
      ['basis', '检定或批准依据', 'text']
    ],
    budgetBasis: [
      ['taxBasis', '项目预算计量口径（人民币）', 'select', ['含税', '不含税', '待企业确认']],
      ['basis', '批准依据', 'text']
    ], // WP-FIX PUR-02 (Q11)
    // WP-FIX F7b: merge rule (QA-04), COA template and label version (QA-09/SAL-14), shipment shelf life (SAL-14), quality-release duty separation (QA-02, Q13).
    batchMergeRule: [
      ['crossOrder', '允许跨工单合并', 'check'],
      ['sameRoute', '须同一生产路线', 'check'],
      ['basis', '工艺质量批准依据', 'text']
    ],
    coaTemplate: [
      ['item', '适用物料'],
      ['family', '产品族'],
      ['title', 'COA 标题'],
      ['items', 'COA 列示检验项目', 'tags'],
      ['basis', '批准依据', 'text']
    ],
    labelTemplate: [
      ['version', '标签版本号'],
      ['basis', '批准依据', 'text']
    ],
    shipmentShelfLife: [
      ['minRemainingDays', '最低剩余效期（天，未确认填“待企业确认”）'],
      ['basis', '要求依据', 'text']
    ],
    containmentScope: [
      ['scope', '遏制冻结范围', 'select', ['整批', '处置数量', '待企业确认']],
      ['basis', '范围依据（Q06）', 'text']
    ], // WP-FIX UI-17
    // WP-FIX F8c (SAL-17 Q10/Q11, CST-11 Q11): policy records; unimplemented modes and 待企业确认 values stop the business path.
    currencyPolicy: [
      ['currency', '外币币种', 'select', incomingCurrencyOptions.filter(x => x !== 'CNY')],
      ['baseCurrency', '本位币', 'select', ['CNY']],
      ['rateSource', '入账汇率来源', 'select', [...currencyRateSources, '待企业确认']],
      ['fxDifference', '汇兑差额处理', 'select', [...currencyDifferenceModes, '待企业确认']],
      ['basis', '批准依据（Q10/Q11）', 'text']
    ],
    costObject: [
      ['objectTypes', '成本对象类型', 'selectMultiple', costObjectTypes],
      ['auxiliaryAllocation', '辅助生产分配方式', 'select', [...auxiliaryAllocationModes, '待企业确认']],
      ['basis', '批准依据（Q11）', 'text']
    ],
    periodReopen: [
      ['cutoffWithdrawal', '撤回数量截止', 'select', [...periodReopenModes, '待企业确认']],
      ['reverseClose', '反关账', 'select', [...periodReopenModes, '待企业确认']],
      ['basis', '授权口径依据（Q11）', 'text']
    ],
    // WP-FIX F8d (INT-01 Q12/Q13, DSH-01 Q11/Q13, MIG-01 Q12): interface routes, §13.4 indicator definitions and migration templates.
    interfaceRoute: [
      [
        'interface',
        '接口类型',
        'select',
        externalInterfaceCatalog.map(r => ({value: r.id, label: r.name + ' · ' + r.id}))
      ],
      ['scope', '接入范围', 'select', [...interfaceScopes, '待企业确认']],
      ['masterWriter', '主写入方（§13.2）'],
      ['exceptionPosts', '异常责任岗位', 'selectMultiple', postOptions],
      ['postsVoucher', '是否生成凭证', 'select', [...interfaceVoucherModes, '待企业确认']],
      ['voucherPosts', '凭证责任岗位', 'selectMultiple', postOptions],
      ['basis', '接入范围与责任依据（Q12/Q13）', 'text']
    ],
    dashboardKpi: [
      ['label', '指标显示名称'],
      ['definition', '企业确认的计算口径（未确认填“待企业确认”）', 'text'],
      ['computation', '企业确认采用的看板已有计算（可空；空则显示计算未实现）', 'select', ['yield', 'gross', 'frozen']],
      ['cutoff', '数据截止口径'],
      ['owner', '责任数据源或岗位'],
      ['basis', '口径依据', 'text']
    ],
    migrationTemplate: [
      ['kind', '迁移类型', 'select', migrationKinds],
      ['columns', '模板列（导入列编码）', 'tags'],
      ['owners', '对账责任（§14.2 各自签认）', 'tags'],
      ['basis', '模板依据（Q12）', 'text']
    ],
    recallValuation: [
      ['mode', '计价口径（未确认选“待企业确认”）', 'select', [...recallValuationModes, '待企业确认']],
      ['basis', '批准依据（Q11）', 'text']
    ], // WP-FIX AUD-1-quality-production-12 (QA-17)
    // WP-FIX CLOSE-qa11-config (QA-11): U15 changeover waits and U16 trial-batch conversion (Q05/Q06), U20 LIMS inbound scope (Q12).
    changeoverWait: [
      ['cleaningHours', '换线清洗等待（小时）', 'number'],
      ['testingHours', '清洗检测等待（小时）', 'number'],
      ['basis', '批准依据（Q05/Q06；未确认填“待企业确认”）', 'text']
    ],
    trialBatchConversion: [
      ['purposes', '允许的转商业用途', 'tags'],
      ['basis', '批准依据（Q05/Q06；未确认填“待企业确认”）', 'text']
    ],
    limsInbound: [
      ['mode', '接入方式（未确认选“待企业确认”）', 'select', [...limsInboundModes, '待企业确认']],
      ['basis', '批准依据（Q12）', 'text']
    ],
    // WP-FIX CLOSE-ui-p2: voucher accounts per voucher type (Q11), batch-number rules (Q06/Q08), demo evidence text (UI-05).
    voucherAccounts: [
      ['accounts', '科目对应（每项“科目角色=科目”，未确认的科目填“待企业确认”）', 'tags'],
      ['basis', '批准依据（Q11）', 'text']
    ],
    batchNumbering: [
      ['rule', '编号规则（未确认选“待企业确认”）', 'select', [...batchNumberingRules, '待企业确认']],
      ['prefix', '批次号前缀'],
      ['digits', '序号位数', 'integer'],
      ['basis', '批准依据（Q06/Q08）', 'text']
    ],
    demoEvidence: [
      ['text', '演示依据文字（须标明 SIM）', 'text'],
      ['basis', '用途说明', 'text']
    ],
    qualityReleaseDuty: [
      ['conflictingDuties', '不得兼任的生产复核职责', 'selectMultiple', ['称量复核', '过程复核']],
      ['enforcement', '执行状态（未确认填“待企业确认”）'],
      ['basis', '授权矩阵依据', 'text']
    ],
    invoiceTolerance: [
      ['netCents', '价款容差（分）', 'integer'],
      ['taxCents', '税额容差（分）', 'integer'],
      ['basis', '批准依据', 'text']
    ],
    quality: [
      ['releasedOnly', '仅已放行可发出', 'check'],
      ['expiryRequired', '必填有效期', 'check'],
      ['market', '市场范围'],
      ['sampling', '抽样方案']
    ],
    inspection: [
      ['item', '适用物料'],
      ['standard', '标准版本'],
      ['methodVersion', '方法版本'],
      ['tests', '检验项目', 'inspectionTests']
    ],
    productionRoute: [
      ['template', '支持能力模板', 'select', productionRoutes.map(r => r.key)],
      [
        'steps',
        '工序顺序',
        'selectMultiple',
        productionRoutes.find(r => r.key === (routeTemplate || editing?.content?.template || record?.content?.template))
          ?.steps || []
      ],
      [
        'products',
        '适用产品身份',
        'selectMultiple',
        effectiveMaterialChoices(state, {
          org: editing?.org || record?.org || state.organization,
          date: editingDate || editing?.effective || record?.effective || filterDate
        }).map(r => ({value: r.id, label: r.name + ' · ' + (r.code || r.id)}))
      ],
      ['needsSeed', '需要菌种取用', 'check'],
      [
        'strains',
        '允许菌株',
        'selectMultiple',
        productionRouteStrains(state, editing?.org || record?.org || state.organization)
      ],
      ['needsEquipment', '需要设备预约', 'check'],
      [
        'resources',
        '限定物理资源（空为满足能力的资源）',
        'selectMultiple',
        resourceFitObjects(state, editing?.org || record?.org || state.organization)
      ],
      ['basis', '工序及菌种设备要求依据', 'text']
    ],
    cleaningMatrix: [
      ['sopNumber', 'SOP 编号'],
      ['sopVersion', 'SOP 版本'],
      ['basis', '清洗标准依据', 'text'],
      ['reviewRequired', '必须独立质量复核', 'check'],
      ['checks', '检查项目', 'cleaningChecks']
    ],
    resourceFit: [
      [
        'resources',
        '物理资源或资源组',
        'selectMultiple',
        resourceFitObjects(state, editing?.org || record?.org || state.organization)
      ],
      ['purpose', '资源用途 / 计量依据', 'select', resourceFitPurposes],
      ['aggregation', '数量聚合口径', 'select', ['同维度求和']],
      [
        'allowedMaterials',
        '允许物料身份',
        'selectMultiple',
        effectiveMaterialChoices(state, {
          org: editing?.org || record?.org || state.organization,
          date: editing?.effective || record?.effective || filterDate
        }).map(r => ({value: r.id, label: r.name + ' · ' + (r.code || r.id)}))
      ],
      [
        'allowedCategories',
        '允许存货分类',
        'selectMultiple',
        resourceFitCategoryChoices(
          state,
          editing?.org || record?.org || state.organization,
          editingDate || editing?.effective || record?.effective || filterDate
        )
      ],
      ['emptyPolicy', '空允许清单含义', 'select', ['禁止使用']],
      ['dimension', '容量维度', 'select', ['质量', '体积']],
      ['unit', '容量单位', 'select', ['kg', 't', 'g', 'm³', 'L']],
      ['minimum', '容量下限', 'number'],
      ['maximum', '容量上限', 'number'],
      ['basis', '资源用途及数量口径依据', 'text'],
      ['forbiddenPairs', '禁配物料组合', 'fitPairs'],
      ['noForbiddenBasis', '无禁配组合的确认依据', 'text']
    ],
    materialCoding: [
      ['objectType', '对象类别', 'select', ['MD']],
      ['segments', '编码组成顺序', 'codingSegments'],
      ['sequenceDigits', '流水位数', 'integer'],
      ['reset', '流水重置范围', 'select', ['不重置', '按年', '按月']],
      ['uniqueScope', '唯一性范围', 'select', ['组织内物料', '组织内物料类别']],
      [
        'separator',
        '组成段分隔符',
        'select',
        [
          {value: '', label: '无分隔符'},
          {value: '-', label: '短横线'},
          {value: '_', label: '下划线'}
        ]
      ]
    ],
    materialClass: [
      ['usages', '允许用途', 'tags'],
      ['markets', '允许市场', 'tags'],
      ['parent', '上级分类编码'],
      ['usage', '默认用途'],
      ['market', '默认市场'],
      ['quality', '默认质量模板'],
      ['base', '基本单位'],
      ['requiredFields', '发布前必填字段（WP-FIX MD-04）', 'tags']
    ],
    // WP-FIX MD-01 (Q08) / MD-04 (Q01/Q03): unit system and product families are maintained here and published after review.
    unitSystem: [
      ['massBase', '质量基本单位'],
      ['massUnits', '质量单位', 'tags'],
      ['volumeBase', '体积基本单位'],
      ['volumeUnits', '体积单位', 'tags'],
      ['packagingUnits', '包装单位', 'tags'],
      ['pricingUnits', '计价单位', 'tags'],
      ['quantityBases', '计量基准（湿基、干基等）', 'tags'],
      ['concentrationBases', '须填写浓度的计量基准', 'tags'],
      ['concentrationTypes', '浓度类型', 'tags'],
      ['basis', '批准依据（Q08）', 'text']
    ],
    productFamily: [
      ['name', '产品族名称'],
      ['products', '已确认产品', 'tags'],
      ['pendingProducts', '待企业确认产品名（Q01）', 'tags'],
      ['basis', '批准依据（Q01/Q03）', 'text']
    ],
    transport: [
      ['name', '运输方式名称'],
      ['documents', '适用单据', 'selectMultiple', ['RCV', 'SHIP']],
      ['evidenceRequired', '运输依据必填', 'check']
    ],
    template: [
      ['title', '打印标题'],
      ['columns', '打印字段', 'tags'],
      ['footer', '签字栏'],
      ['customFields', '扩展字段', 'custom']
    ],
    interface: [
      ['source', '来源系统'],
      ['target', '目标系统'],
      ['writer', '主写系统'],
      ['mode', '运行方式', 'select', ['模拟']],
      ['key', '幂等标识字段'],
      ['version', '版本字段']
    ],
    dictionary: [['values', '可用收发类别', 'tags']],
    seed: [
      ['maxGeneration', '最大代次', 'number'],
      ['evidenceRequired', '检测依据必填', 'check']
    ],
    researchStage: [['stages', '阶段与推进条件', 'researchStages']],
    pricePolicy: [
      ['scenario', '业务场景', 'select', pricePolicyScenarios],
      ['comparisonSources', '比较来源集合', 'selectMultiple', comparisonSources],
      ['sameCurrency', '必须同币种', 'check'],
      ['sameTaxBasis', '必须同价税口径', 'check'],
      ['costSource', '毛利成本来源'],
      ['costVersion', '成本版本'],
      ['referencePrice', '演练比较基准', 'number'],
      [
        'priceUnit',
        '基准价计价单位',
        'select',
        [
          ...new Set(
            state.configuration
              .filter(
                r => r.type === 'unit' && r.status === '有效' && r.content?.item === '*' && r.content.unit !== '袋'
              )
              .map(r => r.content.unit)
          ),
          pricePolicyUnitPending
        ]
      ],
      ['referenceCost', '演练成本基准', 'number'],
      ['maxDeviationPercent', '最大价格偏离 %', 'number'],
      ['minimumMarginPercent', '最低毛利率 %', 'number'],
      ['exceptionReasonRequired', '例外理由必填', 'check'],
      [
        'approvalRoute',
        '例外审批路由',
        'select',
        state.configuration
          .filter(r => r.type === 'approval' && r.status === '有效')
          .map(r => ({value: r.key, label: r.name + ' · ' + r.key}))
      ],
      ['basis', '政策依据', 'text']
    ],
    outsourcingTerms: [
      ['process', '适用工序', 'select', productionRoutes.flatMap(r => r.steps)],
      ['trustees', '受托方范围', 'tags'],
      ['materialOwnership', '材料归属', 'select', outsourcingOwnership],
      ['byproductOwnership', '副产归属', 'select', outsourcingOwnership],
      ['residualHandling', '余料处理', 'text'],
      ['feeBasis', '计费基础', 'select', outsourcingFeeBases],
      ['feeUnit', '计费单位'],
      ['currency', '币种', 'select', ['CNY', 'USD']],
      ['taxBasis', '税口径', 'select', ['含税', '不含税']],
      ['qualityBasis', '质量验收依据', 'text'],
      ['basis', '模板批准依据', 'text']
    ],
    // F-HAZ-N01: every value is entered by the safety officer; nothing is preset (business code = the governed location).
    hazardZone: [
      ['allowedClasses', '允许进入的危险属性分类', 'tags'],
      ['capacity', '库容上限 kg', 'number'],
      ['incompatible', '禁忌分类对及依据', 'hazardPairs'],
      ['noIncompatibilityBasis', '无禁忌声明依据（无禁忌对时必填）'],
      ['threshold', '临界量 kg（可空）', 'number'],
      ['evidence', '规则证据']
    ]
  };
  const commandPayload = r => ({
    id: r.id,
    editRevision: r.editRevision || 0,
    expectedFingerprint: configurationFingerprint(r),
    requestId: requestId('CFG')
  });
  async function apply(action, payload) {
    await transact(s => configurationCommand(s, action, {...commandPayload(record), ...payload}, user).s, action);
  }
  const edit = r => {
    setEditing(r);
    setEditError('');
    form.resetFields();
    form.setFieldsValue({
      name: r.name,
      key: r.key,
      effective: r.effective,
      ended: r.ended,
      evidence: r.evidence,
      sourceKind: r.sourceKind || '演示资料',
      attachments: r.attachments || [],
      scope: r.scope || {},
      override: r.override,
      content: r.content
    });
  };
  async function saveConfig() {
    try {
      if (editing?.type === 'compliancePolicy') {
        const c = form.getFieldValue('content') || {};
        if (c.classificationCode && c.activity)
          form.setFieldValue('key', compliancePolicyKey(c.classificationCode, c.activity));
        if (!c.requiredTypes) form.setFieldValue(['content', 'requiredTypes'], []);
        if (c.filings === undefined) form.setFieldValue(['content', 'filings'], complianceFilingPending);
      }
      const v = await form.validateFields();
      if (
        await transact(s => {
          try {
            return configurationCommand(
              s,
              'save',
              {
                ...commandPayload(editing),
                ...v,
                scope: Object.fromEntries(Object.entries(v.scope || {}).filter(([, value]) => value)),
                override: v.override?.id ? v.override : undefined
              },
              user
            ).s;
          } catch (e) {
            setEditError(e.message);
            throw e;
          }
        }, 'save')
      )
        setEditing(null);
    } catch (e) {
      if (!e.errorFields) setEditError(e.message);
    }
  }
  return (
    <>
      <div className="filter-bar">
        <Space wrap>
          <Select
            aria-label="配置类别"
            showSearch
            optionFilterProp="label"
            value={type}
            onChange={setType}
            options={choices.map(t => ({value: t.key, label: t.name}))}
          />
          <Input
            aria-label="配置名称或编码"
            placeholder="名称或编码"
            allowClear
            value={filter.name}
            onChange={e => setFilter({...filter, name: e.target.value})}
            style={{width: 'var(--cb-filter-max)'}}
          />
          <Select
            aria-label="配置状态"
            placeholder="全部状态"
            allowClear
            value={filter.status || undefined}
            onChange={status => setFilter({...filter, status: status || ''})}
            style={{width: 'var(--cb-filter-base)'}}
            options={['草稿', '已退回', '待审核', '已批准', '待生效', '生效中', '已失效', '已停用'].map(value => ({
              value,
              label: value
            }))}
          />
          <Select
            aria-label="配置适用范围"
            placeholder="全部适用范围"
            allowClear
            showSearch
            optionFilterProp="label"
            value={filter.scope || undefined}
            onChange={scope => setFilter({...filter, scope: scope || ''})}
            style={{width: 'var(--cb-filter-max)'}}
            options={scopeOptions}
          />
          <Select
            aria-label="配置维护人"
            placeholder="全部维护人"
            allowClear
            value={filter.maker || undefined}
            onChange={maker => setFilter({...filter, maker: maker || ''})}
            style={{width: 'var(--cb-filter-base)'}}
            options={users.map(u => ({value: u.id, label: u.name}))}
          />
          <DateValue aria-label="配置适用日期" value={filterDate} onChange={date => setFilter({...filter, date})} />
          <Button
            onClick={() =>
              setFilter({name: '', status: '', maker: '', scope: '', date: state.accessDate || '2026-09-30'})
            }
          >
            清空筛选
          </Button>
          {canDraftType && (
            <Button
              icon={<PlusOutlined />}
              onClick={async () => {
                let id;
                const sample = state.configuration.find(
                  r => r.type === type && r.status === '有效' && recordAllowed(state, currentUser, r)
                );
                if (
                  await transact(s => {
                    const r = configurationCommand(
                      s,
                      'draft',
                      {
                        requestId: requestId('CFG'),
                        org: state.organization,
                        type,
                        key: sample?.key || 'NEW',
                        name: sample?.name || '新配置',
                        content: sample?.content || {},
                        effective: '2026-10-01'
                      },
                      user
                    );
                    id = r.id;
                    return r.s;
                  }, 'create')
                )
                  openRecord(id);
              }}
            >
              新建配置版本
            </Button>
          )}
        </Space>
      </div>
      {sectionKey === 'access' && moduleAllowed(currentUser, 'AUTH') && (
        <Space wrap className="section-actions">
          <Button onClick={() => navigate('AUTH', 'Q')}>指定审批实例迁移</Button>
        </Space>
      )}
      {type === 'organization' && (
        <div className="section-stack">
          <Alert
            showIcon
            type="info"
            title="组织层级与实际岗位分别管理；业务数据按法人、账簿、工厂及仓库范围隔离。系统管理员不能取得业务审核、执行、付款或记账职责。"
          />
          {currentUser.role === '系统管理员' && configPermission && (
            <Button
              onClick={() =>
                setTask({
                  title: '新增组织岗位授权',
                  values: {effective: state.accessDate || '2026-09-30'},
                  fields: [
                    {
                      key: 'account',
                      label: '账号',
                      options: users.map(row => ({value: row.id, label: row.name + ' · ' + row.id}))
                    },
                    {
                      key: 'template',
                      label: '岗位模板',
                      options: (state.roleTemplates || []).map(row => ({
                        value: row.id,
                        label: row.name + ' · ' + row.role
                      }))
                    },
                    {
                      key: 'legalEntity',
                      label: '法人',
                      options: (state.organizationUnits || [])
                        .filter(row => row.type === '法人')
                        .map(row => ({value: row.id, label: row.name}))
                    },
                    {
                      key: 'book',
                      label: '账簿',
                      options: (state.organizationUnits || [])
                        .filter(row => row.type === '账簿')
                        .map(row => ({value: row.id, label: row.name}))
                    },
                    {
                      key: 'factory',
                      label: '工厂',
                      options: (state.organizationUnits || [])
                        .filter(row => row.type === '工厂')
                        .map(row => ({value: row.id, label: row.name}))
                    },
                    {
                      key: 'warehouses',
                      label: '仓库范围',
                      multiple: true,
                      required: false,
                      options: (state.organizationUnits || [])
                        .filter(row => row.type === '仓库')
                        .map(row => ({value: row.id, label: row.name}))
                    },
                    {key: 'effective', label: '生效日期', type: 'date'},
                    {key: 'ended', label: '失效日期', type: 'date', required: false},
                    {key: 'evidence', label: '授权依据', type: 'text'}
                  ],
                  apply: (s, v) => organizationAction(s, 'assign', v, user)
                })
              }
            >
              新增实际岗位授权
            </Button>
          )}
          <Title level={5}>组织层级</Title>
          <Grid
            nested
            rows={state.organizationUnits || []}
            columns={[
              ['id', '组织编码'],
              ['type', '层级'],
              ['name', '名称'],
              ['parent', '上级组织'],
              ['org', '业务组织']
            ]}
          />
          <Title level={5}>实际岗位授权</Title>
          <Grid
            nested
            rows={(state.organizationAssignments || []).map(row => ({
              ...row,
              role: state.roleTemplates?.find(template => template.id === row.template)?.role,
              scope: [row.legalEntity, row.book, row.factory, ...(row.warehouses || [])].join(' / ')
            }))}
            columns={[
              ['id', '授权编号'],
              ['account', '账号'],
              ['role', '实际岗位'],
              ['scope', '组织范围'],
              ['effective', '生效日期'],
              ['ended', '失效日期'],
              ['status', '状态', 'status']
            ]}
          />
        </div>
      )}
      <Grid
        rows={rows}
        columns={[
          ['name', '配置名称'],
          ['key', '业务编码'],
          ['version', '版本'],
          ['effective', '生效日期'],
          ['status', '状态', 'status'],
          ['evidence', '适用说明']
        ]}
        actions={r => (
          <Button type="link" onClick={() => openRecord(r.id)}>
            查看与办理
          </Button>
        )}
      />
      <Drawer title={record?.name} open={!!record && !editing} onClose={closeRecord} size={tokens.overlay.standard}>
        {record && (
          <>
            <Descriptions
              column={2}
              items={[
                {key: 'status', label: '状态', children: <Status value={recordView.status} />},
                {key: 'version', label: '版本', children: record.version},
                {key: 'effective', label: '生效日期', children: record.effective},
                {key: 'maker', label: '维护人', children: record.maker},
                {key: 'ended', label: '失效日期（不含）', children: record.ended || '未设定'},
                {key: 'source', label: '资料来源', children: record.sourceKind || '历史依据待核对'},
                {key: 'basis', label: '依据说明', children: record.evidence},
                {
                  key: 'attachments',
                  label: '依据附件',
                  children:
                    (record.attachments || []).map(a => a.id + '（版本 ' + a.version + '）').join('；') || '未关联附件'
                },
                {
                  key: 'scope',
                  label: '适用范围',
                  children: Object.values(record.scope || {}).join(' / ') || '所属组织默认'
                },
                {key: 'retired', label: '停用日期', children: record.retiredAt || '未停用'}
              ]}
            />
            <Descriptions
              bordered
              column={1}
              items={Object.entries(record.content).map(([k, v]) => ({
                key: k,
                label: fields[record.type]?.find(f => f[0] === k)?.[1] || {autoReview: '自动复核'}[k] || k,
                children: ['resourceFit', 'productionRoute'].includes(record.type)
                  ? resourceFitDescription(state, record, k, v)
                  : record.type === 'materialCoding' && k === 'segments'
                    ? v
                        .map(segment => (segment.type === '固定字符' ? '固定字符 ' + segment.value : segment.type))
                        .join(' → ')
                    : v == null || v === ''
                      ? '—'
                      : typeof v === 'object'
                        ? Array.isArray(v)
                          ? v.map(x => (typeof x === 'object' ? x.name || JSON.stringify(x) : x)).join('、') || '—'
                          : JSON.stringify(v)
                        : typeof v === 'boolean'
                          ? v
                            ? '是'
                            : '否'
                          : String(v)
              }))}
            />
            <Divider />
            {record.type === 'compliancePolicy' && canEditRecord && (
              <div className="panel-input-section section-stack">
                <Alert
                  showIcon
                  type="info"
                  title="使用真实业务上下文试算"
                  description="尚无物料或证照时会记录明确阻断原因。发布本参数只建立要求，不代表已取得许可。"
                />
                <Form layout="vertical">
                  <Form.Item label="业务日期" className="compact-date-field">
                    <DateValue
                      aria-label="合规试算日期"
                      value={fitSample.record === record.id ? fitSample.businessDate : record.effective}
                      onChange={businessDate => setFitSample({...fitSample, record: record.id, businessDate})}
                    />
                  </Form.Item>
                  <Form.Item label="实际物料身份">
                    <Select
                      allowClear
                      aria-label="合规试算物料"
                      value={fitSample.record === record.id ? fitSample.productIdentity : undefined}
                      options={effectiveMaterialChoices(state, {
                        org: record.org,
                        date: fitSample.businessDate || record.effective
                      })
                        .filter(x => recordAllowed(state, currentUser, state.docs[x.source]))
                        .map(x => ({value: x.id, label: x.name + ' · ' + x.id}))}
                      onChange={productIdentity => setFitSample({...fitSample, record: record.id, productIdentity})}
                    />
                  </Form.Item>
                  {[
                    ['use', '用途'],
                    ['market', '市场']
                  ].map(([key, label]) => (
                    <Form.Item key={key} label={label}>
                      <Input
                        aria-label={'合规试算' + label}
                        value={fitSample.record === record.id ? fitSample[key] : ''}
                        onChange={e => setFitSample({...fitSample, record: record.id, [key]: e.target.value})}
                      />
                    </Form.Item>
                  ))}
                  <Form.Item label="实际证照来源">
                    <Select
                      mode="multiple"
                      aria-label="合规试算证照来源"
                      value={fitSample.record === record.id ? fitSample.complianceDocuments : []}
                      options={Object.values(state.docs)
                        .filter(
                          d =>
                            d.code === 'CMP' &&
                            d.org === record.org &&
                            d.status === '已完成' &&
                            d.licenseContentSnapshot &&
                            recordAllowed(state, currentUser, d)
                        )
                        .map(d => ({value: d.id, label: d.id + ' · ' + d.fields.物料}))}
                      onChange={complianceDocuments =>
                        setFitSample({...fitSample, record: record.id, complianceDocuments})
                      }
                    />
                  </Form.Item>
                </Form>
              </div>
            )}
            {record.type === 'resourceFit' && canEditRecord && (
              <div className="section-stack panel-input-section configuration-fit-simulation">
                <Text type="secondary">适配试算使用所选单据的实际字段与明细；试算日期可单独指定，不修改原单据。</Text>
                <Form layout="vertical">
                  <Form.Item label="业务样本" style={{marginBottom: tokens.token.margin}}>
                    <Select
                      aria-label="适配试算业务样本"
                      placeholder="自动选取本资源已有业务，也可明确选择"
                      allowClear
                      className="full-control"
                      value={fitSample.record === record.id ? fitSample.documentId : undefined}
                      options={resourceFitSimulationDocuments(state, record)
                        .filter(d => recordAllowed(state, currentUser, d))
                        .map(d => ({value: d.id, label: d.id + ' · ' + d.status}))}
                      onChange={documentId => setFitSample({record: record.id, documentId, date: record.effective})}
                    />
                  </Form.Item>
                  <Form.Item label="试算日期" className="compact-date-field">
                    <DateValue
                      aria-label="适配试算日期"
                      value={fitSample.record === record.id ? fitSample.date : record.effective}
                      onChange={date => setFitSample({...fitSample, record: record.id, date})}
                    />
                  </Form.Item>
                </Form>
              </div>
            )}
            {record.type === 'productionRoute' && canEditRecord && (
              <div className="panel-input-section">
                <Text type="secondary">路线试算核对当前草稿与业务输入，显示匹配版本和阻断原因；不创建业务事实。</Text>
                <Form layout="vertical">
                  <Form.Item label="试算产品">
                    <Select
                      aria-label="路线试算产品"
                      value={fitSample.record === record.id ? fitSample.product : record.content.products?.[0]}
                      options={effectiveMaterialChoices(state, {
                        org: record.org,
                        date: fitSample.record === record.id ? fitSample.date || record.effective : record.effective
                      }).map(x => ({value: x.id, label: x.name}))}
                      onChange={product => setFitSample({...fitSample, record: record.id, product})}
                    />
                  </Form.Item>
                  <Form.Item label="试算工序">
                    <Select
                      mode="multiple"
                      aria-label="路线试算工序"
                      value={
                        fitSample.record === record.id
                          ? (fitSample.steps ?? record.content.steps)
                          : record.content.steps
                      }
                      options={(productionRoutes.find(x => x.key === record.content.template)?.steps || []).map(
                        value => ({value, label: value})
                      )}
                      onChange={steps => setFitSample({...fitSample, record: record.id, steps})}
                    />
                  </Form.Item>
                  {record.content.needsSeed && (
                    <Form.Item label="试算菌株">
                      <Select
                        aria-label="路线试算菌株"
                        value={
                          fitSample.record === record.id
                            ? (fitSample.strain ?? record.content.strains?.[0])
                            : record.content.strains?.[0]
                        }
                        options={productionRouteStrains(state, record.org).map(value => ({value, label: value}))}
                        onChange={strain => setFitSample({...fitSample, record: record.id, strain})}
                      />
                    </Form.Item>
                  )}
                  <Form.Item label="试算物理资源">
                    <Select
                      allowClear
                      aria-label="路线试算资源"
                      value={
                        fitSample.record === record.id
                          ? (fitSample.resource ?? record.content.resources?.[0])
                          : record.content.resources?.[0]
                      }
                      options={resourceFitObjects(state, record.org)}
                      onChange={resource => setFitSample({...fitSample, record: record.id, resource})}
                    />
                  </Form.Item>
                  <Form.Item label="试算日期" className="compact-date-field">
                    <DateValue
                      aria-label="路线试算日期"
                      value={fitSample.record === record.id ? fitSample.date || record.effective : record.effective}
                      onChange={date => setFitSample({...fitSample, record: record.id, date})}
                    />
                  </Form.Item>
                </Form>
              </div>
            )}
            {record.type === 'outsourcingTerms' && record.status === '有效' && currentUser.role === '经办员' && (
              <Alert
                className="inline-error"
                showIcon
                type="info"
                title="按已发布模板生成具体委外合同草稿"
                description="生成后模板来源与条款冻结在合同草稿；后续模板更新不会改写该合同。"
                action={
                  <Button
                    onClick={async () => {
                      let id;
                      const ok = await transact(s => {
                        const created = create(s, modules, 'CTR', user);
                        id = created.id;
                        const rule = created.s.configuration.find(row => row.id === record.id),
                          on = created.s.accessDate || record.effective,
                          patch = outsourcingContractPatch(created.s, rule, on);
                        return save(
                          created.s,
                          modules,
                          id,
                          {
                            fields: {
                              业务日期: on,
                              ...patch.fields,
                              合同编号: 'SIM-OUT-' + id,
                              合同名称: record.content.process + '委外合同草稿',
                              生效日期: on,
                              到期日: '2027-12-31',
                              额度控制: '数量及金额',
                              汇率: patch.fields.币种 === 'CNY' ? 1 : '',
                              付款条件: '按具体合同审批条款',
                              变更依据: ''
                            },
                            outsourcingTerms: patch.outsourcingTerms
                          },
                          user,
                          created.s.docs[id].version
                        );
                      }, 'createOutsourcingContract');
                      if (ok) navigate('CTR', 'C', id);
                    }}
                  >
                    生成合同草稿
                  </Button>
                }
              />
            )}
            <Space wrap>
              {canCopyRecord && (
                <Button
                  onClick={async () => {
                    let id;
                    const ok = await transact(s => {
                      const r = configurationCommand(
                        s,
                        'draft',
                        {...commandPayload(record), org: record.org, effective: '2026-10-01'},
                        user
                      );
                      id = r.id;
                      return r.s;
                    }, 'create');
                    if (ok) openRecord(id);
                  }}
                >
                  复制为新版本
                </Button>
              )}
              {canEditRecord && (
                <>
                  <Button onClick={() => edit(record)}>编辑配置</Button>
                  <Button
                    onClick={() =>
                      apply('simulate', {
                        id: record.id,
                        sample:
                          record.type === 'compliancePolicy'
                            ? {businessDate: record.effective, ...(fitSample.record === record.id ? fitSample : {})}
                            : ['resourceFit', 'productionRoute'].includes(record.type)
                              ? fitSample.record === record.id
                                ? fitSample
                                : {date: record.effective}
                              : record.type === 'cleaningMatrix'
                                ? {}
                                : {qty: 7, amount: 125.5}
                      })
                    }
                  >
                    校验并模拟
                  </Button>
                  <Button type="primary" onClick={() => apply('submit', {id: record.id})}>
                    提交审核
                  </Button>
                </>
              )}
              {canApproveRecord && (
                <>
                  <Button type="primary" onClick={() => apply('approve', {id: record.id})}>
                    批准配置
                  </Button>
                  <Button
                    onClick={() =>
                      setTask({
                        title: '驳回配置',
                        fields: [reasonField],
                        apply: (s, v) => configurationCommand(s, 'reject', {...commandPayload(record), ...v}, user).s
                      })
                    }
                  >
                    驳回
                  </Button>
                </>
              )}
              {record.status === '已批准' && currentUser.role === '系统管理员' && configPermission && (
                <>
                  <Button type="primary" disabled={!canPublishRecord} onClick={() => apply('publish', {id: record.id})}>
                    发布生效
                  </Button>
                  {impactTracked && (
                    <Button
                      disabled={!canPublishRecord}
                      onClick={() => apply('publish', {id: record.id, simulateFailure: true})}
                    >
                      模拟发布失败
                    </Button>
                  )}
                </>
              )}
              {canRetireRecord && (
                <Button
                  onClick={() =>
                    setTask({
                      title: '停用配置',
                      fields: [dateField, reasonField],
                      apply: (s, v) => configurationCommand(s, 'retire', {...commandPayload(record), ...v}, user).s
                    })
                  }
                >
                  申请停用
                </Button>
              )}
            </Space>
            <Divider />
            {record.simulation && (
              <Alert
                showIcon
                type={
                  record.simulation.resourceFit?.ok === false ||
                  record.simulation.productionRoute?.ok === false ||
                  record.simulation.compliance?.ok === false
                    ? 'warning'
                    : 'success'
                }
                title="模拟结果"
                description={record.simulation.result}
              />
            )}
            <Title level={5}>关联引用与待核业务</Title>
            <div className="section-stack">
              {impactStages && (
                <Space wrap>
                  {Object.entries(impactStages).map(([kind, ids]) => (
                    <Text key={kind}>
                      {
                        {
                          draft: '待提交／审核中',
                          approved: '已批准待执行',
                          partial: '部分执行',
                          historical: '历史完成',
                          balances: '库存与未清余额'
                        }[kind]
                      }
                      ：{ids.length}
                    </Text>
                  ))}
                </Space>
              )}
              {!impactTracked && (
                <Alert
                  type="warning"
                  showIcon
                  title="此配置类型尚未建立自动影响追踪，系统不能列全在途对象和历史引用，因此暂不允许发布。补齐影响清单后再启用发布。"
                />
              )}
              {impactTracked && (
                <Text type="secondary">
                  待核业务是按当前对象、规则编码和业务日期筛出的候选；新版本发布后须重新核对。已生成结果保留原版本，不随配置改写。
                </Text>
              )}
              {hiddenImpact && (
                <Alert
                  type="warning"
                  showIcon
                  title="部分关联业务超出当前岗位的查询权限；本岗位不能独立核对影响，发布前须由有来源权限的岗位处理。"
                />
              )}
              {record.type === 'account' && (
                <Alert
                  type="info"
                  showIcon
                  title="新凭证保存科目与辅助对象版本；历史无引用凭证仅按科目编码关联。下列影响列表仍按科目编码汇总，请逐项核对引用版本。"
                />
              )}
              <Grid
                rows={impactRows}
                columns={[
                  ['source', '引用对象', 'source'],
                  ['kind', '影响阶段'],
                  ['status', '对象状态'],
                  ['execution', '执行进度']
                ]}
                onSource={onSource}
              />
            </div>
            <Title level={5}>版本记录</Title>
            <Grid
              rows={(record.history || []).map((h, i) => ({...h, id: String(i)}))}
              columns={[
                ['action', '动作'],
                ['user', '办理人'],
                ['time', '时间'],
                ['detail', '说明']
              ]}
            />
          </>
        )}
      </Drawer>
      <Modal
        forceRender
        open={!!editing}
        title="编辑配置版本"
        onCancel={() => setEditing(null)}
        onOk={saveConfig}
        okText="保存草稿"
        cancelText="取消"
        width={tokens.overlay.standard}
      >
        {editError && (
          <Alert
            className="inline-error"
            showIcon
            type="error"
            title={editError}
            action={
              <Popconfirm
                title="放弃本页输入并读取最新配置？"
                okText="读取最新版本"
                cancelText="保留输入"
                onConfirm={() => edit(state.configuration.find(r => r.id === editing.id))}
              >
                <Button>读取最新版本</Button>
              </Popconfirm>
            }
          />
        )}
        <Form form={form} layout="vertical">
          <Row gutter={tokens.layout.gap}>
            {[
              ['name', '配置名称'],
              ['key', editing?.type === 'shipmentShelfLife' ? shelfLifeKeyLabel : '业务编码']
            ].map(([k, l]) => (
              <Col xs={24} sm={12} key={k}>
                <Form.Item name={k} label={l} rules={[{required: true}]}>
                  <Input />
                </Form.Item>
              </Col>
            ))}
            <Col span={24}>
              <Form.Item name="effective" label="生效日期">
                <DateValue />
              </Form.Item>
            </Col>
            <Col span={24}>
              <Form.Item name="ended" label="失效日期（当日不再适用）">
                <DateValue />
              </Form.Item>
            </Col>
            <Col span={24}>
              <Form.Item name="evidence" label="配置依据">
                <Input.TextArea rows={3} />
              </Form.Item>
              <Form.Item name="attachments" label="依据附件">
                <ConfigurationAttachments />
              </Form.Item>
            </Col>
            <Col span={24}>
              <Form.Item name="sourceKind" label="资料来源" rules={[{required: true}]}>
                <Select options={['演示资料', '企业提供'].map(value => ({value, label: value}))} />
              </Form.Item>
            </Col>
            {['unit', 'costing', 'materialCoding'].includes(editing?.type) && (
              <>
                <Col span={24}>
                  <Form.Item name={['scope', 'product']} label="适用物料（留空为组织默认）">
                    <Select
                      allowClear
                      showSearch
                      options={[
                        ...new Set([
                          ...state.configuration
                            .filter(
                              r =>
                                r.org === editing.org &&
                                r.type === 'unit' &&
                                r.status === '有效' &&
                                r.content.item !== '*'
                            )
                            .map(r => r.content.item),
                          ...(state.published || [])
                            .filter(r => r.org === editing.org && r.code === 'MD' && r.status !== '停用')
                            .map(r => r.fields['产品'])
                        ])
                      ].map(value => ({value, label: value}))}
                    />
                  </Form.Item>
                </Col>
                <Col span={24}>
                  <Form.Item name={['override', 'id']} label="覆盖的默认版本">
                    <Select
                      allowClear
                      options={state.configuration
                        .filter(
                          r =>
                            r.id !== editing?.id &&
                            r.type === editing?.type &&
                            r.key === editing?.key &&
                            r.org === editing?.org &&
                            r.status === '有效'
                        )
                        .map(r => ({value: r.id, label: r.name + ' V' + r.version}))}
                      onChange={id =>
                        form.setFieldValue(['override', 'version'], state.configuration.find(r => r.id === id)?.version)
                      }
                    />
                  </Form.Item>
                  <Form.Item hidden name={['override', 'version']}>
                    <InputNumber />
                  </Form.Item>
                  <Form.Item name={['override', 'reason']} label="覆盖依据">
                    <Input.TextArea rows={3} />
                  </Form.Item>
                </Col>
              </>
            )}
            {editing?.type === 'compliancePolicy' && (
              <Col span={24}>
                <Form.Item name={['scope', 'product']} label="产品身份范围（首个物料分类须留空）">
                  <Select
                    allowClear
                    showSearch
                    optionFilterProp="label"
                    options={effectiveMaterialChoices(state, {
                      org: editing.org,
                      date: editingDate || editing.effective || filterDate
                    })
                      .filter(x => recordAllowed(state, currentUser, state.docs[x.source]))
                      .map(x => ({value: x.id, label: x.name + ' · ' + x.id}))}
                  />
                </Form.Item>
                {[
                  ['use', '用途', 'usages', 'usage'],
                  ['market', '市场', 'markets', 'market']
                ].map(([key, label, multiple, single]) => (
                  <Form.Item key={key} name={['scope', key]} label={label + '范围（空为组织默认）'}>
                    <Select
                      allowClear
                      options={[
                        ...new Set(
                          state.configuration
                            .filter(
                              r =>
                                r.org === editing.org &&
                                r.type === 'materialClass' &&
                                r.status === '有效' &&
                                r.effective <= (editingDate || editing.effective || filterDate) &&
                                recordAllowed(state, currentUser, r)
                            )
                            .flatMap(r => r.content[multiple] || [r.content[single]])
                            .filter(Boolean)
                        )
                      ].map(value => ({value, label: value}))}
                    />
                  </Form.Item>
                ))}
                <Form.Item name={['override', 'id']} label="覆盖的默认版本">
                  <Select
                    allowClear
                    options={state.configuration
                      .filter(
                        r =>
                          r.id !== editing.id &&
                          r.type === 'compliancePolicy' &&
                          r.key === editing.key &&
                          r.org === editing.org &&
                          r.status === '有效' &&
                          recordAllowed(state, currentUser, r)
                      )
                      .map(r => ({value: r.id, label: r.name + ' V' + r.version}))}
                    onChange={id =>
                      form.setFieldValue(['override', 'version'], state.configuration.find(r => r.id === id)?.version)
                    }
                  />
                </Form.Item>
                <Form.Item hidden name={['override', 'version']}>
                  <InputNumber />
                </Form.Item>
                <Form.Item name={['override', 'reason']} label="覆盖依据">
                  <Input.TextArea rows={3} />
                </Form.Item>
              </Col>
            )}
            {editing?.type === 'productionRoute' && (
              <Col span={24}>
                <Form.Item
                  name={['scope', 'contract']}
                  label="历史工单补证范围（一般路线留空）"
                  extra="仅给真实旧工单办理本次共同补证；发布后还须独立审核员在工单确认，不改变原审批历史。"
                >
                  <Select
                    allowClear
                    showSearch
                    optionFilterProp="label"
                    options={Object.values(state.docs)
                      .filter(
                        d =>
                          d.code === 'PLAN' &&
                          d.org === editing.org &&
                          !hasProductionRouteContract(state, d) &&
                          ['已批准', '已完成'].includes(d.status) &&
                          recordAllowed(state, currentUser, d)
                      )
                      .map(d => ({value: d.id, label: d.id + ' · ' + d.fields.产品}))}
                  />
                </Form.Item>
              </Col>
            )}
            {editing?.type === 'materialCoding' && (
              <Col span={24}>
                <Form.Item name={['scope', 'category']} label="适用存货分类（留空为全部分类）">
                  <Select
                    allowClear
                    options={[
                      ...new Set(
                        state.configuration
                          .filter(r => r.type === 'materialClass' && r.org === editing.org && r.status === '有效')
                          .map(r => r.key)
                      )
                    ].map(value => ({value, label: value}))}
                  />
                </Form.Item>
              </Col>
            )}
            {editing?.type === 'cleaningMatrix' && (
              <Col span={24}>
                <Alert
                  className="inline-error"
                  showIcon
                  type="info"
                  title="清洗矩阵按物理设备及前后物料方向匹配"
                  description="首次使用须同时选择 FIRST_USE；反向切换须建立独立版本。配置只定义要求，不预填实际结果。"
                />
                {(() => {
                  const materials = effectiveMaterialChoices(state, {
                      org: editing.org,
                      date: editingDate || editing.effective || filterDate
                    }).map(row => ({value: row.id, label: row.name + ' · ' + row.id})),
                    categories = [
                      ...new Set(
                        state.configuration
                          .filter(
                            row => row.type === 'materialClass' && row.org === editing.org && row.status === '有效'
                          )
                          .map(row => row.key)
                      )
                    ].map(value => ({value, label: value})),
                    first = {value: 'FIRST_USE', label: 'FIRST_USE · 已核对首次使用'};
                  return (
                    <Row gutter={tokens.layout.gap}>
                      <Col xs={24} sm={12}>
                        <Form.Item name={['scope', 'resource']} label="物理设备" rules={[{required: true}]}>
                          <Select
                            showSearch
                            optionFilterProp="label"
                            options={resourceFitObjects(state, editing.org)}
                          />
                        </Form.Item>
                      </Col>
                      <Col xs={24} sm={12}>
                        <Form.Item name={['scope', 'factory']} label="工厂">
                          <Select allowClear options={[{value: editing.org, label: editing.org}]} />
                        </Form.Item>
                      </Col>
                      <Col xs={24} sm={12}>
                        <Form.Item name={['scope', 'previousProduct']} label="前物料身份" rules={[{required: true}]}>
                          <Select showSearch optionFilterProp="label" options={[first, ...materials]} />
                        </Form.Item>
                      </Col>
                      <Col xs={24} sm={12}>
                        <Form.Item name={['scope', 'previousCategory']} label="前存货分类" rules={[{required: true}]}>
                          <Select options={[first, ...categories]} />
                        </Form.Item>
                      </Col>
                      <Col xs={24} sm={12}>
                        <Form.Item name={['scope', 'nextProduct']} label="后物料身份" rules={[{required: true}]}>
                          <Select showSearch optionFilterProp="label" options={materials} />
                        </Form.Item>
                      </Col>
                      <Col xs={24} sm={12}>
                        <Form.Item name={['scope', 'nextCategory']} label="后存货分类" rules={[{required: true}]}>
                          <Select options={categories} />
                        </Form.Item>
                      </Col>
                    </Row>
                  );
                })()}
                <Divider />
                <Title level={5}>有效期限</Title>
                <Row gutter={tokens.layout.gap}>
                  <Col xs={24} sm={12}>
                    <Form.Item
                      name={['content', 'validity', 'durationMinutes']}
                      label="有效分钟数"
                      rules={[{required: true}]}
                    >
                      <InputNumber className="full-control" min={1} precision={0} />
                    </Form.Item>
                  </Col>
                  <Col xs={24} sm={12}>
                    <Form.Item name={['content', 'validity', 'origin']} label="起算时点" rules={[{required: true}]}>
                      <Select
                        options={[
                          {value: 'actualEnd', label: '实际清洗完成'},
                          {value: 'reviewedAt', label: '质量复核通过'}
                        ]}
                      />
                    </Form.Item>
                  </Col>
                  <Col xs={24} sm={12}>
                    <Form.Item name={['content', 'validity', 'coverage']} label="覆盖方式" rules={[{required: true}]}>
                      <Select
                        options={[
                          {value: 'useStart', label: '使用开始须在有效期内'},
                          {value: 'entireUseWindow', label: '整个使用窗口须在有效期内'}
                        ]}
                      />
                    </Form.Item>
                  </Col>
                  <Col xs={24} sm={12}>
                    <Form.Item name={['content', 'validity', 'basis']} label="期限依据" rules={[{required: true}]}>
                      <Input.TextArea autoSize={{minRows: 2, maxRows: 5}} />
                    </Form.Item>
                  </Col>
                </Row>
              </Col>
            )}
            {(fields[editing?.type] || []).map(([k, l, t, options]) => (
              <Col
                xs={24}
                sm={
                  [
                    'custom',
                    'inspectionTests',
                    'researchStages',
                    'hazardPairs',
                    'codingSegments',
                    'fitPairs',
                    'cleaningChecks',
                    'outputClassifications',
                    'complianceFilings',
                    'text'
                  ].includes(t)
                    ? 24
                    : 12
                }
                key={k}
              >
                <Form.Item name={['content', k]} label={l} valuePropName={t === 'check' ? 'checked' : 'value'}>
                  {t === 'check' ? (
                    <Checkbox>启用</Checkbox>
                  ) : t === 'integer' ? (
                    <InputNumber className="full-control" min={0} precision={0} />
                  ) : t === 'text' ? (
                    <Input.TextArea autoSize={{minRows: 3, maxRows: 8}} />
                  ) : t === 'number' ? (
                    <InputNumber className="full-control" min={0} precision={6} />
                  ) : t === 'date' ? (
                    <DateValue />
                  ) : t === 'tags' || t === 'selectMultiple' ? (
                    <Select
                      mode={t === 'tags' ? 'tags' : 'multiple'}
                      showSearch
                      optionFilterProp="label"
                      allowClear
                      options={(options || []).map(v => (typeof v === 'object' ? v : {value: v, label: v}))}
                    />
                  ) : t === 'select' ? (
                    <Select
                      showSearch
                      optionFilterProp="label"
                      allowClear
                      options={(options || []).map(v => (typeof v === 'object' ? v : {value: v, label: v}))}
                    />
                  ) : t === 'outputClassifications' ? (
                    <OutputClassifications />
                  ) : t === 'cleaningChecks' ? (
                    <CleaningChecks />
                  ) : t === 'fitPairs' ? (
                    <ResourceFitPairs
                      options={effectiveMaterialChoices(state, {
                        org: editing.org,
                        date: editing.effective || filterDate
                      }).map(r => ({value: r.id, label: r.name}))}
                    />
                  ) : t === 'codingSegments' ? (
                    <CodingSegments />
                  ) : t === 'custom' ? (
                    <CustomFields />
                  ) : t === 'inspectionTests' ? (
                    <InspectionTests />
                  ) : t === 'researchStages' ? (
                    <ResearchStages />
                  ) : t === 'hazardPairs' ? (
                    <HazardPairs />
                  ) : t === 'complianceFilings' ? (
                    <ComplianceFilings />
                  ) : (
                    <Input />
                  )}
                </Form.Item>
              </Col>
            ))}
          </Row>
        </Form>
      </Modal>
    </>
  );
}
function resourceFitDescription(state, record, key, value) {
  const materials = effectiveMaterialChoices(state, {org: record.org, date: record.effective}),
    name = id => materials.find(r => r.id === id)?.name || id;
  if (key === 'resources')
    return (value || [])
      .map(id => resourceFitObjects(state, record.org).find(r => r.value === id)?.label || id)
      .join('、');
  if (key === 'allowedMaterials' || key === 'products')
    return (value || []).map(name).join('、') || '空清单：须命中明确允许类别，否则禁止';
  if (key === 'forbiddenPairs')
    return (
      (value || []).map(p => (p.materials || []).map(name).join(' + ') + '：' + p.basis).join('；') ||
      '无禁配组合，见确认依据'
    );
  return Array.isArray(value) ? value.join('、') : String(value ?? '');
}
function ResourceFitPairs({value = [], onChange, options}) {
  return (
    <Space orientation="vertical" className="full-control">
      {value.map((row, index) => (
        <Space key={index} wrap>
          <Select
            aria-label={'禁配物料 ' + (index + 1)}
            mode="multiple"
            maxCount={2}
            style={{minWidth: 'var(--cb-filter-wide)'}}
            options={options}
            value={row.materials}
            onChange={materials => onChange(value.map((r, i) => (i === index ? {...r, materials} : r)))}
          />
          <Input
            aria-label={'禁配依据 ' + (index + 1)}
            placeholder="禁配依据"
            value={row.basis}
            onChange={e => onChange(value.map((r, i) => (i === index ? {...r, basis: e.target.value} : r)))}
          />
          <Button onClick={() => onChange(value.filter((_, i) => i !== index))}>删除组合</Button>
        </Space>
      ))}
      <Button onClick={() => onChange([...value, {materials: [], basis: ''}])}>添加禁配组合</Button>
    </Space>
  );
}
function CodingSegments({value = [], onChange}) {
  const update = (index, key, next) => onChange(value.map((row, i) => (i === index ? {...row, [key]: next} : row)));
  return (
    <Space orientation="vertical" className="full-control">
      {value.map((row, index) => (
        <Space key={index} wrap>
          <Typography.Text>第{index + 1}段</Typography.Text>
          <Select
            aria-label={'编码段类型 ' + (index + 1)}
            style={{width: 'var(--cb-filter-base)'}}
            value={row.type}
            options={['固定字符', '年份', '年月', '存货分类', '流水'].map(value => ({value, label: value}))}
            onChange={value => update(index, 'type', value)}
          />
          {row.type === '固定字符' && (
            <Input
              aria-label={'编码固定字符 ' + (index + 1)}
              value={row.value}
              onChange={e => update(index, 'value', e.target.value)}
            />
          )}
          <Button
            disabled={index === 0}
            onClick={() => {
              const next = [...value];
              [next[index - 1], next[index]] = [next[index], next[index - 1]];
              onChange(next);
            }}
          >
            上移
          </Button>
          <Button onClick={() => onChange(value.filter((_, i) => i !== index))}>删除此段</Button>
        </Space>
      ))}
      <Button onClick={() => onChange([...value, {type: '固定字符', value: ''}])}>添加组成段</Button>
    </Space>
  );
}
function OutputClassifications({value = [], onChange}) {
  const update = (index, key, next) => onChange(value.map((row, i) => (i === index ? {...row, [key]: next} : row)));
  return (
    <Space orientation="vertical" className="full-control">
      {value.map((row, index) => (
        <Row key={index} gutter={tokens.layout.gap}>
          <Col xs={24} sm={7}>
            <Text>产出物料</Text>
            <Input value={row.item} onChange={e => update(index, 'item', e.target.value)} />
          </Col>
          <Col xs={24} sm={5}>
            <Text>分类</Text>
            <Select
              className="full-control"
              value={row.classification}
              options={['联产品', '副产品'].map(value => ({value, label: value}))}
              onChange={next => update(index, 'classification', next)}
            />
          </Col>
          <Col xs={24} sm={9}>
            <Text>分类依据</Text>
            <Input.TextArea
              autoSize={{minRows: 1, maxRows: 4}}
              value={row.basis}
              onChange={e => update(index, 'basis', e.target.value)}
            />
          </Col>
          <Col xs={24} sm={3}>
            <Button onClick={() => onChange(value.filter((_, i) => i !== index))}>移除</Button>
          </Col>
        </Row>
      ))}
      <Button onClick={() => onChange([...value, {item: '', classification: '联产品', basis: ''}])}>
        添加产出分类
      </Button>
    </Space>
  );
}
function ConfigurationAttachments({value = [], onChange}) {
  const upload = (file, index) => {
    const reader = new FileReader();
    reader.onload = () =>
      onChange(
        value.map((row, i) => (i === index ? {...row, name: file.name, size: file.size, data: reader.result} : row))
      );
    reader.readAsDataURL(file);
    return false;
  };
  return (
    <Space orientation="vertical" className="full-control">
      {value.map((row, index) => (
        <Space key={index} wrap>
          <Input
            aria-label={'附件标识 ' + (index + 1)}
            placeholder="附件标识"
            value={row.id}
            onChange={e => onChange(value.map((r, i) => (i === index ? {...r, id: e.target.value} : r)))}
          />
          <InputNumber
            aria-label={'附件版本 ' + (index + 1)}
            placeholder="版本"
            min={1}
            precision={0}
            value={row.version}
            onChange={version => onChange(value.map((r, i) => (i === index ? {...r, version} : r)))}
          />
          <label className="ant-btn ant-btn-default">
            <span>{row.name ? '更换文件' : '选择实际文件'}</span>
            <input hidden type="file" onChange={e => e.target.files?.[0] && upload(e.target.files[0], index)} />
          </label>
          {row.name && (
            <Text type="secondary">
              {row.name} · {row.size} B
            </Text>
          )}
          <Button onClick={() => onChange(value.filter((_, i) => i !== index))}>移除附件</Button>
        </Space>
      ))}
      <Button onClick={() => onChange([...value, {id: '', version: 1, name: '', size: 0, data: ''}])}>
        关联依据附件
      </Button>
    </Space>
  );
}
function CleaningChecks({value = [], onChange}) {
  const update = (index, key, next) => onChange(value.map((row, i) => (i === index ? {...row, [key]: next} : row)));
  return (
    <Space orientation="vertical" className="full-control">
      {value.map((row, index) => (
        <Row key={row.id || index} gutter={tokens.layout.gap}>
          <Col xs={24} sm={5}>
            <Text>稳定标识</Text>
            <Input
              aria-label={'清洗检查标识 ' + (index + 1)}
              value={row.id}
              onChange={e => update(index, 'id', e.target.value)}
            />
          </Col>
          <Col xs={24} sm={6}>
            <Text>检查项目</Text>
            <Input
              aria-label={'清洗检查项目 ' + (index + 1)}
              value={row.name}
              onChange={e => update(index, 'name', e.target.value)}
            />
          </Col>
          <Col xs={24} sm={9}>
            <Text>判定依据</Text>
            <Input.TextArea
              aria-label={'清洗判定依据 ' + (index + 1)}
              autoSize={{minRows: 1, maxRows: 4}}
              value={row.criterion}
              onChange={e => update(index, 'criterion', e.target.value)}
            />
          </Col>
          <Col xs={24} sm={4}>
            <Button onClick={() => onChange(value.filter((_, i) => i !== index))}>移除</Button>
          </Col>
        </Row>
      ))}
      <Button onClick={() => onChange([...value, {id: '', name: '', criterion: ''}])}>添加检查项目</Button>
    </Space>
  );
}
// WP-FIX PUR-15: post-event filings a compliance policy declares for its classification and direction, each with its deadline.
// A policy saved from this editor always declares its filings: a list ([] = none required) or 待企业确认, which blocks the
// business event with a message (§7.1). An undeclared value is shown as 待企业确认 and saved as such (WP-FIX PUR-15 r1).
function ComplianceFilings({value, onChange}) {
  const pending = value === undefined || value === complianceFilingPending,
    rows = Array.isArray(value) ? value : [];
  const update = (index, key, entry) => onChange(rows.map((row, i) => (i === index ? {...row, [key]: entry} : row)));
  return (
    <Space orientation="vertical" className="full-control">
      <Checkbox
        aria-label="事后备案要求待企业确认"
        checked={pending}
        onChange={e => onChange(e.target.checked ? complianceFilingPending : [])}
      >
        事后备案要求{complianceFilingPending}（相关订单、发货等业务办理将被拦截）
      </Checkbox>
      {pending ? (
        <Text type="warning">尚未确认本分类与业务方向的事后备案要求；取消勾选后逐项填写，无需备案时保持空列表。</Text>
      ) : (
        <>
          {rows.map((row, index) => (
            <Row key={index} gutter={tokens.layout.gap}>
              {[
                ['id', '稳定标识'],
                ['name', '备案事项'],
                ['basis', '法规依据']
              ].map(([key, label]) => (
                <Col xs={24} sm={key === 'basis' ? 8 : 5} key={key}>
                  <Text>{label}</Text>
                  <Input
                    aria-label={label + ' ' + (index + 1)}
                    value={row[key]}
                    onChange={e => update(index, key, e.target.value)}
                  />
                </Col>
              ))}
              <Col xs={24} sm={3}>
                <Text>时限（天）</Text>
                <InputNumber
                  className="full-control"
                  aria-label={'备案时限 ' + (index + 1)}
                  min={1}
                  precision={0}
                  value={row.days}
                  onChange={entry => update(index, 'days', entry)}
                />
              </Col>
              <Col xs={24} sm={3}>
                <Button onClick={() => onChange(rows.filter((_, i) => i !== index))}>移除</Button>
              </Col>
            </Row>
          ))}
          <Button onClick={() => onChange([...rows, {id: '', name: '', days: null, basis: ''}])}>
            添加事后备案要求
          </Button>
          {!rows.length && <Text type="secondary">当前为空列表：表示本分类与业务方向无需事后备案。</Text>}
        </>
      )}
    </Space>
  );
}
// F-HAZ-N01: incompatibility pairs of a restricted-zone rule, each with its basis.
function HazardPairs({value = [], onChange}) {
  const update = (index, key, entry) => onChange(value.map((row, i) => (i === index ? {...row, [key]: entry} : row)));
  return (
    <Space orientation="vertical" className="full-control">
      {value.map((row, index) => (
        <Row key={index} gutter={tokens.layout.gap}>
          {[
            ['a', '分类甲'],
            ['b', '分类乙'],
            ['basis', '禁忌依据']
          ].map(([key, label]) => (
            <Col xs={24} sm={key === 'basis' ? 10 : 5} key={key}>
              <Text>{label}</Text>
              <Input
                aria-label={label + ' ' + (index + 1)}
                value={row[key]}
                onChange={e => update(index, key, e.target.value)}
              />
            </Col>
          ))}
          <Col xs={24} sm={4}>
            <Button onClick={() => onChange(value.filter((_, i) => i !== index))}>移除</Button>
          </Col>
        </Row>
      ))}
      <Button onClick={() => onChange([...value, {a: '', b: '', basis: ''}])}>添加禁忌分类对</Button>
    </Space>
  );
}
function InspectionTests({value = [], onChange}) {
  const update = (index, key, entry) => onChange(value.map((row, i) => (i === index ? {...row, [key]: entry} : row)));
  const fields = [
    ['item', '检验项目'],
    ['method', '检验方法'],
    ['unit', '计量单位'],
    ['low', '下限'],
    ['high', '上限']
  ];
  return (
    <Space orientation="vertical" className="full-control">
      {value.map((row, index) => (
        <Row key={index} gutter={tokens.layout.gap}>
          {fields.map(([key, label]) => (
            <Col xs={24} sm={8} key={key}>
              <Text>{label}</Text>
              {['low', 'high'].includes(key) ? (
                <InputNumber
                  className="full-control"
                  aria-label={label + ' ' + (index + 1)}
                  value={row[key]}
                  onChange={v => update(index, key, v)}
                />
              ) : (
                <Input
                  aria-label={label + ' ' + (index + 1)}
                  value={row[key]}
                  onChange={e => update(index, key, e.target.value)}
                />
              )}
            </Col>
          ))}
          <Col xs={24} sm={8}>
            <Button onClick={() => onChange(value.filter((_, i) => i !== index))}>移除项目</Button>
          </Col>
        </Row>
      ))}
      <Button onClick={() => onChange([...value, {item: '', method: '', unit: '', low: 0, high: 100}])}>
        添加检验项目
      </Button>
    </Space>
  );
}
function ResearchStages({value = [], onChange}) {
  const update = (index, key, entry) => onChange(value.map((row, i) => (i === index ? {...row, [key]: entry} : row)));
  return (
    <Space orientation="vertical" className="full-control">
      <Text type="secondary">编码用于历史引用；变更顺序或准入条件请复制为新版本，发布后仅影响后续项目。</Text>
      {value.map((row, index) => (
        <Row key={row.code || index} gutter={tokens.layout.gap}>
          <Col xs={24} sm={6}>
            <Text>稳定编码</Text>
            <Input
              aria-label={'阶段编码 ' + (index + 1)}
              value={row.code}
              onChange={e => update(index, 'code', e.target.value)}
            />
          </Col>
          <Col xs={24} sm={6}>
            <Text>阶段名称</Text>
            <Input
              aria-label={'阶段名称 ' + (index + 1)}
              value={row.name}
              onChange={e => update(index, 'name', e.target.value)}
            />
          </Col>
          <Col xs={24} sm={6}>
            <Text>下一阶段</Text>
            <Select
              aria-label={'下一阶段 ' + (index + 1)}
              allowClear
              value={row.next || undefined}
              onChange={v => update(index, 'next', v || '')}
              options={value
                .filter(x => x.code && x.code !== row.code)
                .map(x => ({value: x.code, label: x.name || x.code}))}
            />
          </Col>
          <Col xs={24} sm={6}>
            <Text>进入依据</Text>
            <Input
              aria-label={'进入依据 ' + (index + 1)}
              value={row.evidence}
              onChange={e => update(index, 'evidence', e.target.value)}
            />
          </Col>
          <Col span={24}>
            <Button onClick={() => onChange(value.filter((_, i) => i !== index))}>移除阶段</Button>
          </Col>
        </Row>
      ))}
      <Button onClick={() => onChange([...value, {code: '', name: '', next: '', evidence: ''}])}>添加阶段</Button>
    </Space>
  );
}
function CustomFields({value = [], onChange}) {
  const update = (i, patch) => onChange(value.map((field, index) => (i === index ? {...field, ...patch} : field)));
  return (
    <Space orientation="vertical" className="full-control">
      {value.map((f, i) => (
        <Row key={i} gutter={tokens.layout.gap} align="middle">
          <Col xs={24} sm={10}>
            <Input
              aria-label={'扩展字段名称 ' + (i + 1)}
              value={f.name}
              onChange={e => update(i, {name: e.target.value})}
            />
          </Col>
          <Col xs={12} sm={6}>
            <Select
              className="full-control"
              aria-label={'扩展字段类型 ' + (i + 1)}
              value={f.type || '文本'}
              options={['文本', '数字', '日期'].map(value => ({value, label: value}))}
              onChange={type => update(i, {type})}
            />
          </Col>
          <Col xs={6} sm={4}>
            <Checkbox checked={!!f.required} onChange={e => update(i, {required: e.target.checked})}>
              必填
            </Checkbox>
          </Col>
          <Col xs={6} sm={4}>
            <Button onClick={() => onChange(value.filter((_, j) => i !== j))}>移除</Button>
          </Col>
        </Row>
      ))}
      <Button onClick={() => onChange([...value, {name: '', type: '文本', required: false}])}>添加扩展字段</Button>
    </Space>
  );
}
