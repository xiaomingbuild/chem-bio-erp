import {warehouseLocations} from './warehouse-configuration.mjs';
// Shared existing helpers extracted without rule or state-schema changes.
import {date} from './context.mjs';
import {org} from './context.mjs';

export const schema = {
  contract: [
    ['item', '物料', 'item'],
    ['spec', '规格', 'text'],
    ['unit', '单位', 'unit'],
    ['packageSpec', '包装规格', 'packageSpec'],
    ['qty', '约定数量', 'number'],
    ['price', '不含税单价', 'money'],
    ['tax', '税率 %', 'number'],
    ['limit', '不含税额度', 'money'],
    ['due', '计划交期', 'date']
  ],
  material: [
    ['item', '物料', 'item'],
    ['spec', '规格', 'text'],
    ['unit', '单位', 'unit'],
    ['packageSpec', '包装规格', 'packageSpec'],
    ['qty', '数量', 'number'],
    ['price', '单价', 'money'],
    ['due', '需求日期', 'date']
  ],
  purchaseMaterial: [
    ['item', '物料', 'item'],
    ['spec', '规格', 'text'],
    ['unit', '单位', 'unit'],
    ['packageSpec', '包装规格', 'packageSpec'],
    ['qty', '数量', 'number'],
    ['price', '单价', 'money'],
    ['due', '需求日期', 'date'],
    ['location', '收货地点', 'location']
  ],
  sales: [
    ['item', '产品', 'item'],
    ['spec', '规格', 'text'],
    ['unit', '单位', 'unit'],
    ['packageSpec', '包装规格', 'packageSpec'],
    ['qty', '数量', 'number'],
    ['price', '单价', 'money'],
    ['due', '交货日期', 'date']
  ],
  receipt: [
    ['item', '物料', 'item'],
    ['batch', '入库批次', 'text'],
    ['qty', '本次收货数量', 'number'],
    ['unit', '单位', 'unit'],
    ['packageSpec', '包装规格', 'packageSpec'],
    ['price', '订单单价', 'money'],
    ['location', '入库库位', 'location']
  ],
  issue: [
    ['item', '物料', 'item'],
    ['batch', '发料批次', 'batch'],
    ['qty', '实发数量', 'number'],
    ['price', '材料单价', 'money'],
    ['location', '领料库位', 'location'],
    ['fefoReason', '跳过先到期原因', 'text']
  ], // WP-FIX QA-10 R1: reason for skipping an earlier-expiring lot
  shipping: [
    ['item', '产品', 'item'],
    ['batch', '出库批次', 'batch'],
    ['qty', '本次发货数量', 'number'],
    ['unit', '单位', 'unit'],
    ['packageSpec', '包装规格', 'packageSpec'],
    ['price', '销售单价', 'money'],
    ['weight', '复磅实重', 'number'],
    ['fefoReason', '跳过先到期原因', 'text']
  ], // WP-FIX QA-10 R1
  inspection: [
    ['item', '检验项目', 'text'],
    ['method', '方法', 'text'],
    ['low', '下限', 'number'],
    ['high', '上限', 'number'],
    ['unit', '单位', 'text'],
    ['result', '检验结果', 'number']
  ],
  voucher: [
    ['summary', '摘要', 'text'],
    ['account', '科目', 'account'],
    ['aux', '辅助核算', 'text'],
    ['department', '部门', 'text'],
    ['project', '项目', 'text'],
    ['debit', '借方金额', 'money'],
    ['credit', '贷方金额', 'money']
  ],
  count: [
    ['batch', '盘点批次', 'batch'],
    ['location', '库位', 'location'],
    ['book', '账面数量', 'readonly'],
    ['actual', '实盘数量', 'number'],
    ['reason', '差异说明', 'text']
  ],
  recipe: [
    ['item', '组成物料', 'item'],
    ['qty', '配方用量', 'number'],
    ['unit', '单位', 'unit'],
    ['phase', '工序', 'text'],
    ['loss', '损耗率 %', 'number']
  ],
  // WP-FIX QA-03 / QA-12: each input line names its unit (converted by rule) and may state the approved planned charge of this report.
  execution: [
    ['phase', '工序', 'text'],
    ['item', '投料物料', 'item'],
    ['batch', '投料批次', 'batch'],
    ['qty', '实际投入', 'number'],
    ['unit', '单位', 'unit'],
    ['planned', '本次计划投料量', 'optionalNumber'],
    ['output', '工序产量', 'number'],
    ['operator', '操作人', 'text']
  ],
  output: [
    ['item', '产出产品', 'item'],
    ['outputClass', '产出角色', 'outputClass'],
    ['batch', '产出批次', 'text'],
    ['qty', '产出数量', 'number'],
    ['unit', '单位', 'unit'],
    ['location', '入库库位', 'location']
  ],
  stockTransfer: [
    ['batch', '来源批次', 'batch'],
    ['qty', '调出基本数量 kg', 'number'],
    ['location', '目标库位', 'location'],
    ['rangeStart', '隔离范围起点 kg', 'number']
  ],
  transfer: [
    ['batch', '来源批次', 'batch'],
    ['qty', '调出数量', 'number'],
    ['actual', '实收数量', 'readonly'],
    ['location', '目标库位', 'readonly']
  ], // F-TANK-N03: 实收数量 and 目标库位 are written at submission
  units: [
    ['unit', '计量单位', 'unit'],
    ['factor', '换算系数', 'number'],
    ['purpose', '使用场景', 'text']
  ],
  contacts: [
    ['name', '联系人', 'text'],
    ['phone', '联系电话', 'text'],
    ['bank', '开户行', 'text'],
    ['accountNo', '银行账号', 'text'],
    ['version', '账户版本', 'text']
  ],
  resources: [
    ['name', '库位/资源', 'text'],
    ['capacity', '额定容量', 'number'],
    ['effectiveCapacity', '有效容量', 'number'],
    ['material', '允许介质', 'text'],
    ['clean', '清洗要求', 'text']
  ],
  prices: [
    ['item', '物料', 'item'],
    ['price', '基础单价', 'money'],
    ['index', '指标', 'text'],
    ['low', '区间下限', 'optionalNumber'],
    ['high', '区间上限', 'optionalNumber'],
    ['boundary', '区间归属', 'tierBoundary'],
    ['adjust', '扣补价', 'money'],
    ['valid', '有效日期', 'date']
  ],
  experiments: [
    ['name', '试验项目', 'text'],
    ['input', '投料量', 'number'],
    ['output', '产出量', 'number'],
    ['result', '试验结论', 'text'],
    ['deviation', '偏差', 'text']
  ],
  quotes: [
    ['sourceLine', '请购明细行', 'sourcingLine'],
    ['supplier', '供应商', 'supplier'],
    ['item', '物料', 'item'],
    ['unit', '报价单位', 'unit'],
    ['price', '报价', 'money'],
    ['priceBasis', '价税口径', 'priceBasis'],
    ['tax', '税率 %', 'number'],
    ['freight', '单位含税运费', 'money'],
    ['due', '交期', 'date']
  ],
  qualifications: [
    ['name', '资质名称', 'text'],
    ['number', '证照编号', 'text'],
    ['valid', '有效期', 'date'],
    ['scope', '适用范围', 'text']
  ],
  checks: [
    ['name', '检查项', 'text'],
    ['evidence', '依据', 'text'],
    ['pass', '检查结果', 'check']
  ],
  // F-CMP-N03: compliance checks name their stage; a post-purchase filing carries its time limit (F-CMP-N06).
  complianceChecks: [
    ['stage', '检查阶段', 'checkStage'],
    ['name', '检查项', 'text'],
    ['evidence', '依据', 'text'],
    ['days', '购后时限（天）', 'optionalNumber'],
    ['pass', '检查结果', 'check']
  ],
  settlement: [
    ['receiptLine', '实收行', 'text'],
    ['item', '物料', 'item'],
    ['qty', '结算数量', 'number'],
    ['price', '基础单价', 'money'],
    ['qualityDisposition', '质量处置单', 'qualityDisposition'],
    ['adjust', '质量扣减', 'money'],
    ['deductionIndicator', '扣减指标', 'text'],
    ['deductionStart', '受影响范围起点 kg', 'number'],
    ['deductionQty', '受影响数量 kg', 'number'],
    ['termsVersion', '质价条款版本', 'text'],
    ['deductionReason', '扣减摘要', 'text']
  ],
  invoice: [
    ['item', '发票项目', 'item'],
    ['qty', '数量', 'number'],
    ['price', '单价', 'money'],
    ['tax', '税率 %', 'number'],
    ['discount', '折让金额', 'money'],
    ['source', '实收单', 'receipt'],
    ['receiptLine', '实收行', 'text']
  ],
  payment: [
    ['source', '应付单', 'document'],
    ['amount', '本次付款', 'money'],
    ['due', '付款日期', 'date']
  ],
  stock: [
    ['batch', '批次', 'batch'],
    ['qty', '处理数量', 'number'],
    ['reason', '控制原因', 'text']
  ],
  warnings: [
    ['item', '物料', 'item'],
    ['threshold', '预警阈值', 'number']
  ],
  packages: [
    ['name', '包装物', 'packageResource'],
    ['identity', '器具身份', 'readonly'],
    ['source', '器具来源', 'packageSource'],
    ['sent', '发出数', 'number'],
    ['quality', '包装质量依据', 'text']
  ],
  reconcile: [
    ['sourceLine', '来源行', 'readonly'],
    ['batch', '批次', 'readonly'],
    ['book', '系统账面数量', 'readonly'],
    ['actual', '回执数量', 'number']
  ], // F-3PL-N01: lines come from the source document; the book is the system quantity
  disposition: [
    ['batch', '批次', 'batch'],
    ['qty', '处置数量', 'number'],
    ['method', '处置方案', 'text'],
    ['reason', '依据', 'text']
  ],
  samples: [
    ['name', '样品', 'text'],
    ['qty', '留样数量', 'number'],
    ['location', '保存位置', 'text'],
    ['due', '复验日期', 'date']
  ],
  recall: [
    ['customer', '客户', 'customer'],
    ['shipped', '发出数量', 'number'],
    ['recovered', '追回数量', 'number'],
    ['reason', '未追回原因', 'text']
  ],
  // F-SEED-N05: each line takes from a preservation tube or an earlier stage batch and yields one stage batch.
  seed: [
    ['source', '取用来源', 'seedSource'],
    ['qty', '取用数量', 'number'],
    ['target', '目标种子批', 'text'],
    ['output', '产出量 kg', 'number']
  ],
  // WP-FIX AUD-1-purchase-warehouse-2 (§9.3, §14.4 U34): a tank-difference line names its tank group, so a posted transfer within that group is an in-group movement.
  meter: [
    ['name', '计量点', 'text'],
    ['group', '罐组', 'text'],
    ['start', '期初累计', 'number'],
    ['end', '期末累计', 'number'],
    ['inflow', '边界流入', 'number'],
    ['outflow', '边界流出', 'number']
  ],
  maintenance: [
    ['name', '作业项目', 'text'],
    ['result', '检查记录', 'text'],
    ['operator', '作业人', 'text'],
    ['pass', '验收合格', 'check']
  ],
  // F-OUT-N06: the line loss is the actual loss; the header 批准损耗 is the approved allowance.
  outsourcing: [
    ['item', '委外物料', 'item'],
    ['batch', '发出批次', 'batch'],
    ['sent', '发出量', 'number'],
    ['received', '收回量', 'number'],
    ['remaining', '在外余料', 'number'],
    ['loss', '实际损耗', 'number']
  ],
  // F-RECOV-N05: one recovery document records one recovered material in its header; there are no lines.
  recovery: [],
  // F-ENV-N01/N05: lines reference controlled residue registrations; the receipt quantity is entered at execution.
  environment: [
    ['residue', '残余物登记', 'residue'],
    ['qty', '转出数量', 'number'],
    ['actual', '签收数量', 'number'],
    ['receiver', '接收单位', 'text']
  ],
  allocation: [
    ['source', '订单', 'document'],
    ['amount', '分配金额', 'money']
  ],
  receivable: [
    ['source', '发货单', 'document'],
    ['amount', '确认收入', 'money'],
    ['right', '收款权', 'text']
  ],
  returns: [
    ['batch', '原出库批次', 'batch'],
    ['sourceLine', '原出库行', 'text'],
    ['qty', '退货基本数量 kg', 'number'],
    ['price', '原销售价', 'money']
  ],
  documents: [
    ['name', '单证名称', 'text'],
    ['number', '单证号', 'text'],
    ['due', '有效日期', 'date'],
    ['received', '已收齐', 'check']
  ],
  costObjects: [
    ['name', '成本对象', 'text'],
    ['type', '成本项目', 'text'],
    ['basis', '核算口径', 'text']
  ],
  allocationCost: [
    ['object', '成本对象', 'workorder'],
    ['driver', '分配动因', 'number'],
    ['amount', '分配金额', 'money']
  ],
  cost: [
    ['object', '工单/批次', 'text'],
    ['input', '投入成本', 'money'],
    ['completed', '完工量', 'number'],
    ['wip', '在制量', 'number'],
    ['equivalent', '在制约当比例', 'number']
  ],
  joint: [
    ['batch', '完工批次', 'batch'],
    ['item', '产出物料', 'item'],
    ['classification', '产出分类', 'classification'],
    ['recovery', '副产品回收价值', 'money'],
    ['qty', '产量', 'number'],
    ['price', '售价', 'money'],
    ['allocated', '分配成本', 'money']
  ],
  loss: [
    ['batch', '损失批次', 'batch'],
    ['book', '账面价值', 'money'],
    ['salvage', '残值', 'money'],
    ['compensation', '赔偿', 'money']
  ],
  variance: [
    ['object', '分析对象', 'readonly'],
    ['qty', '完工量 kg', 'readonly'],
    ['amount', '差异金额', 'readonly']
  ], // F-VAR-N01/N03: one line per work order, written from the variance result
  closing: [
    ['name', '检查项目', 'text'],
    ['result', '处理结果', 'text']
  ],
  asset: [
    ['name', '资产名称', 'text'],
    ['value', '原值', 'money'],
    ['life', '使用年限', 'number'],
    ['residual', '残值率 %', 'number']
  ],
  clearing: [
    ['source', '应收单', 'document'],
    ['amount', '本次核销', 'money']
  ],
  permissions: [
    ['user', '用户', 'text'],
    ['role', '角色', 'text'],
    ['scope', '数据范围', 'text'],
    ['operation', '操作权限', 'text']
  ],
  events: [
    ['name', '异常项目', 'text'],
    ['reason', '失败原因', 'text'],
    ['resolution', '处理结果', 'text']
  ],
  migration: [
    ['item', '物料', 'item'],
    ['batch', '期初批次', 'text'],
    ['qty', '期初数量', 'number'],
    ['price', '单位成本', 'money'],
    ['location', '库位', 'location']
  ]
};

export const options = {
  '价税口径': ['不含税', '含税'],
  '调拨用途': ['普通调拨', '受控隔离'],
  '产品': [
    '生物多糖A',
    '生物多糖B',
    '可得然胶',
    '温轮胶',
    '三赞胶',
    '粗蛋白',
    '葡聚糖',
    '露寡糖',
    '植物甾醇',
    '芸苔素内酯',
    '麦角硫因',
    '乙酰基多肽',
    '生物有机肥料'
  ],
  '物料': ['葡萄糖', '玉米淀粉', '生物多糖A', '生物多糖B'],
  '供应商': ['东海原料供应有限公司', '江南生物材料有限公司'],
  '客户': ['华北食品配料有限公司', '华东生物科技有限公司'],
  '角色标签': ['供应商', '客户', '承运商'],
  '结算方式': ['账期', '严格款到'],
  '保障方式': ['混合保障', '严格款到'],
  '收款权': ['无条件应收', '附条件合同资产'],
  '处置方式': ['让步', '退货', '报废', '返工'],
  '收货模式': ['先卸后检', '先检后卸'],
  '动作': ['冻结', '解除'],
  '银行结果': ['成功', '失败', '结果未知'],
  '货权': ['本法人', '供应商代管'],
  '资源类型': ['仓库', '库位', '储罐', '器具'],
  '基本单位': ['kg', 't', '袋'],
  '币种': ['CNY', 'USD'],
  '损失分类': ['正常损失', '非正常损失'],
  '跨法人': ['否', '是'],
  '付款性质': ['应付款', '合同预付'],
  '费用来源类型': ['供应商发票', '内部成本', '批准预估', '零费用声明']
};

export const numericField =
  /数量|金额|单价|产量|用量|分数|比例|容积|上限|系数|毛重|皮重|费用池|联合成本|价值|期初成本|本期投入|程度|成本$|额度|期初$|期末$|边界流|原值|残值|赔偿|损耗|净重|差额|预算|容差|代次|汇率|税率|阈值/;

export const defaultValues = {
  '价税口径': '',
  '适用税率': '',
  '税率来源': '',
  '存货分类': '',
  '分类覆盖依据': '',
  '运输方式': 'ROAD',
  '运输依据': '',
  '调拨用途': '普通调拨',
  '隔离依据': '',
  '产品': '生物多糖A',
  '物料': '葡萄糖',
  '客户': options['客户'][0],
  '供应商': options['供应商'][0],
  '主体名称': '江南生物材料有限公司',
  '信用代码': '91610000MA00123456',
  '角色标签': '供应商',
  '用途': '食品配料',
  '产品用途': '食品配料',
  '目标市场': '国内',
  '基本单位': 'kg',
  '换算系数': 1,
  '质量模板': '食品级质量标准 V1',
  '批次规则': '日期＋生产序号',
  '证照有效期': '2027-12-31',
  '有效期': '2027-12-31',
  '有效日期': '2026-09-25',
  '生效日期': date,
  '资源名称': '发酵罐一号',
  '资源类型': '储罐',
  '容积': 1e4,
  '允许物料': '葡萄糖溶液',
  '检定有效期': '2027-12-31',
  '包装方式': '一次性',
  '币种': 'CNY',
  '基础单价': 20,
  '条款版本': 'V1',
  '指标': '含量',
  '扣减金额': 0,
  '配方版本': 'V1',
  '路线模板': '发酵工艺',
  '基准产量': 100,
  '容差': 0.5,
  '回用比例': 0.1,
  '需求日期': '2026-10-01',
  '交期': '2026-10-08',
  '承诺交期': '2026-10-01',
  '成本中心': '发酵车间',
  '管制类别': '非管制',
  '购前凭证': '原料资质档案 2026-01',
  '紧急原因': '',
  '收货模式': '先卸后检',
  '货权': '本法人',
  '库位': '待检区 A-02',
  '仓库': '成品库 C-02',
  '毛重': 125,
  '皮重': 25,
  '供方批号': 'G20260925',
  '合同版本': '采购框架合同 V1',
  '限定客户': '',
  '检验版本': 'V1',
  '合同扣减': 0,
  '让步扣减': 0,
  '处置方式': '让步',
  '账户版本': 'V1',
  '银行结果': '成功',
  '付款性质': '应付款',
  '计划数量': 100,
  '设备': '发酵罐 T-01',
  '开始时间': '2026-10-01T08:00',
  '结束时间': '2026-10-02T08:00',
  '领用部门': '发酵车间',
  '退回数量': 0,
  '实投数量': 80,
  '称量数量': 80,
  '秤号': 'SC-01',
  '称量时间': '2026-10-01T07:50',
  '批记录证据': '电子称量记录 WR20261001',
  '工序产出量': 60,
  '来源数量': 80,
  '留样数量': 0,
  '损耗数量': 20,
  '位置': '原料库 A-01',
  '货主': '本法人',
  '批次': 'RM20260901',
  '冻结数量': 10,
  '动作': '冻结',
  '盘点范围': '原料库',
  '快照时点': date,
  '定额损耗': 1,
  '调出位置': '原料库 A-01',
  '调入位置': '成品库 C-02',
  '跨法人': '否',
  '来源罐': '储罐 T-01',
  '目标罐': '储罐 T-02',
  '移动数量': 20,
  '检验类型': '原料',
  '样品编号': 'YP20260925',
  '标准版本': 'V1',
  '方法版本': 'V1',
  '放行数量': 100,
  '处置数量': 10,
  '留样数量': 1,
  '代次': 1,
  '阶段': '试验',
  '取用数量': 1,
  '种子批': 'ZZ20260925',
  '菌株': '生物多糖A生产菌株',
  '保藏管': 'JZ001',
  '期间': '2026-09',
  '主计量源': '边界计量',
  '期初': 100,
  '期末': 108,
  '边界流入': 0,
  '边界流出': 2,
  '发出数量': 100,
  '收回数量': 80,
  '在外余料': 10,
  '批准损耗': 10,
  '加工费': 200,
  '溶液质量': 100,
  '质量分数': 0.8,
  '基准浓度': 0.95,
  '允许比例': 0.25,
  '再投数量': 20,
  '数量': 10,
  '处理费用': 100,
  '信用额度': 1e5,
  '临时额度': 0,
  '结算方式': '账期',
  '保障方式': '混合保障',
  '到账金额': 1e3,
  '分配金额': 800,
  '收款权': '无条件应收',
  '收入金额': 800,
  '开票金额': 800,
  '核销金额': 800,
  '申请金额': 800,
  '发票金额': 2e3,
  '退货数量': 10,
  '退款金额': 200,
  '追回数量': 0,
  '新报告版本': 2,
  '账簿': '主账簿',
  '费用池': 100,
  '期初成本': 0,
  '本期投入': 1e3,
  '完工数量': 60,
  '在制数量': 20,
  '材料完工程度': 1,
  '加工完工程度': 0.5,
  '联合成本': 1e3,
  '回收价值': 100,
  '账面金额': 100,
  '残值': 0,
  '赔偿': 0,
  '调整金额': 100,
  '实际成本': 1e3,
  '标准成本': 900,
  '数量差异': 0,
  '未计价数量': 0,
  '对账差额': 0,
  '金额差额': 0,
  '数量差额': 0,
  '资产原值': 1e4,
  '预算': 12e3,
  '可使用日期': date,
  '折旧方法': '直线法',
  '组织范围': org,
  '岗位': '仓库员',
  '规则版本': 'V1',
  '代理起止': '2026-09-25 至 2026-10-25',
  '监管类别': '非管制',
  '拟入数量': 10,
  '库容上限': 100,
  '清洗方案': 'CIP清洗规程 V1',
  '维修状态': '已完工',
  '差异原因': '',
  '回执编号': 'WH20260925',
  '付款条件': '月结30日',
  '客商': options['供应商'][0],
  '寻源方式': '询比价',
  '推荐供方': options['供应商'][0],
  '评价期间': '2026-09',
  '汇率': 1,
  '贸易条款': 'FOB',
  '发出计价方法': '月末加权平均',
  '计算方法': '实际成本',
  '在制方法': '约当产量',
  '产出分类': '联产品',
  '分配方法': '相对售价',
  '损失分类': '',
  '清理日期': date,
  '基准日': date,
  '迁移对象': '期初库存'
};

export function lineDefaults(kind, index = 0) {
  const l = {id: 'L' + (index + 1)};
  for (const [k, label, t] of schema[kind] || schema.material) {
    l[k] =
      t === 'number' || t === 'money'
        ? 0
        : t === 'check'
          ? false
          : t === 'date'
            ? date
            : t === 'item'
              ? '葡萄糖'
              : t === 'batch'
                ? 'RM20260901'
                : t === 'location'
                  ? '原料库 A-01'
                  : t === 'unit'
                    ? 'kg'
                    : t === 'supplier'
                      ? options['供应商'][0]
                      : t === 'customer'
                        ? options['客户'][0]
                        : '';
  }
  Object.assign(l, {
    ...([
      'material',
      'purchaseMaterial',
      'sales',
      'receipt',
      'issue',
      'shipping',
      'output',
      'returns',
      'migration'
    ].includes(kind)
      ? {
          item: kind === 'sales' || kind === 'shipping' || kind === 'output' ? '生物多糖A' : '葡萄糖',
          qty: 100,
          price: 20,
          unit: 'kg',
          spec: '食品级 / 25kg',
          batch:
            kind === 'shipping'
              ? 'FG20260901'
              : kind === 'output'
                ? 'FG20260925'
                : kind === 'receipt'
                  ? 'RM20260925'
                  : 'RM20260901',
          ...(kind === 'output' ? {outputClass: '主产品'} : {})
        }
      : {})
  });
  const overrides = {
    resources: {name: '储罐 T-01', capacity: 1e4, material: '葡萄糖溶液', clean: '每批清洗验收'},
    prices: {item: '葡萄糖', price: 20, index: '含量', adjust: 0, valid: date},
    experiments: {name: '发酵产率试验', input: 80, output: 60, result: '待分析', deviation: ''},
    qualifications: {name: '营业执照', number: '91610000MA00123456', valid: '2027-12-31', scope: '原料供应'},
    checks: {name: '适用资质有效', evidence: '资质档案V1', pass: false},
    warnings: {item: '葡萄糖', qty: 500, threshold: 600, owner: '陈敏'},
    disposition: {batch: 'RM20260901', qty: 10, method: '让步', reason: '含量偏差'},
    recall: {customer: options['客户'][0], shipped: 0, recovered: 0, reason: ''},
    maintenance: {name: 'CIP清洗验收', result: '已完成清洗', operator: '李涛', pass: false},
    documents: {name: '装箱单', number: 'ZX20260925', received: false},
    costObjects: {name: '生物多糖A生产', type: '直接材料', basis: '实际耗用'},
    events: {name: '单据同步', reason: '外部回执超时', resolution: '已核对原指令回执'},
    inspection: {item: '含量', method: '滴定法', low: 95, high: 100, unit: '%', result: 98},
    count: {book: 500, actual: 498, reason: '复核实盘'},
    voucher: {
      summary: '原材料采购',
      account: index ? '2202 应付账款' : '1403 原材料',
      aux: options['供应商'][0],
      debit: index ? 0 : 100,
      credit: index ? 100 : 0
    },
    recipe: {qty: 80, phase: '投料', loss: 1},
    execution: {phase: '发酵', item: '葡萄糖', batch: 'RM20260901', qty: 80, output: '', operator: '李涛'},
    stockTransfer: {qty: 20, rangeStart: 0, location: '成品库 C-02'},
    transfer: {qty: '', actual: '', location: ''},
    units: {unit: 'kg', factor: 1, purpose: '库存计量'},
    quotes: {sourceLine: 'L1', unit: 'kg', price: 20, tax: 13, priceBasis: '不含税', freight: 0},
    settlement: {
      qty: 100,
      price: 20,
      adjust: 0,
      deductionStart: 0,
      deductionQty: 0,
      deductionIndicator: '',
      termsVersion: '',
      deductionReason: ''
    },
    invoice: {qty: 100, price: 20, tax: 0},
    payment: {amount: 800},
    stock: {qty: 10},
    packages: {sent: 100, received: 80, damaged: 10},
    reconcile: {book: '', actual: ''},
    samples: {qty: 1},
    seed: {qty: 1},
    meter: {start: 100, end: 108, inflow: 0, outflow: 2},
    outsourcing: {sent: 100, received: 80, remaining: 10, loss: 10},
    environment: {qty: 10, actual: null},
    allocation: {amount: 800},
    receivable: {amount: 800, right: '无条件应收'},
    allocationCost: {object: '生物多糖A发酵工单', driver: 1, amount: 100},
    cost: {object: '生物多糖A生产', input: 1e3, completed: 60, wip: 20, equivalent: 0.5},
    joint: {qty: 60, price: 20, allocated: 900},
    loss: {book: 100, salvage: 0, compensation: 0},
    variance: {qty: 100, amount: 100},
    asset: {name: '发酵设备', value: 1e4, life: 10, residual: 5},
    clearing: {amount: 800},
    permissions: {user: '陈敏', role: '经办员', scope: org, operation: '查看、创建、提交'},
    contacts: {name: '张经理', phone: '13800000000', bank: '工商银行', accountNo: '6222000000000000', version: 'V1'},
    closing: {name: '业务与总账勾稽', result: '待检查'}
  };
  Object.assign(overrides, {warnings: {item: '', threshold: ''}, packages: {sent: ''}}); // F-WARN-N01 / F-PKG-N01: no demo threshold, owner or counts on a new line
  // WP-FIX UI-04 R1 (AUD-1-quality-production-7): an execution line (page 添加明细行, new execution) starts without a process output; it is entered when the step is reported.
  return {
    ...l,
    ...overrides[kind],
    ...(kind === 'contract'
      ? {item: '葡萄糖', spec: '食品级', unit: 'kg', qty: 100, price: 20, tax: 0, limit: 2000, due: '2026-10-01'}
      : {})
  };
}

// WP-FIX UI-05: a quality disposition (MRB) starts without a method and without a pre-filled reason or risk basis;
// both are entered from the actual deviation. Other documents keep their existing draft defaults (see WP-FIX §10, F2).
// WP-FIX UI-06: a payment draft starts without a bank result (not the first option 成功); the cashier records it from the receipt.
// WP-FIX UI-04 R1 (AUD-1-quality-production-7): a production execution starts without a process output (工序产出量); it is entered when the step is reported.
export function headers(m, empty = false) {
  return Object.fromEntries(
    [...m.fields, ...m.executionFields].map(k => [
      k,
      m.code === 'PRC' && ['合同版本', '价税口径', '适用税率', '税率来源'].includes(k)
        ? ''
        : m.code === 'SET' && k === '处置方式'
          ? '正常结算'
          : m.code === 'MRB' && k === '处置方式'
            ? ''
            : m.code === 'PAY' && k === '银行结果'
              ? ''
              : m.code === 'EXEC' && k === '工序产出量'
                ? ''
                : empty
                  ? (options[k]?.[0] ?? (k === '期间' ? '2026-09' : k === '汇率' ? 1 : ''))
                  : (defaultValues[k] ??
                    (k.includes('日期') || k === '到期日' || k === '截止日期'
                      ? date
                      : numericField.test(k)
                        ? 0
                        : (k.includes('原因') || k.includes('依据') || k.includes('证据')) && m.code !== 'MRB'
                          ? '业务记录已核对'
                          : ''))
    ])
  );
}

// WP-FIX STATE-03: a new document is dated on the business date (state.accessDate), numbered and given its 期间 in
// that period, unless the caller names the date; the fixed demo date only applies to a state without a business date (seed generation).
export function makeDoc(s, m, user, empty = false, idDate) {
  const on = idDate || s.accessDate || date;
  const period = on.slice(0, 7).replace('-', '');
  const prefix = m.code + '-' + period + '-';
  // WP-FIX AUD-1-data-integrity-4 (§13.2): numbers issued before a restore are reserved in sequences['DOC:'+prefix]
  // (restoreBackup carries them), and a number already in use is skipped, so no number is issued twice.
  let count =
    Math.max(
      Object.values(s.docs).filter(d => d.code === m.code && d.id?.startsWith(prefix)).length,
      s.sequences?.['DOC:' + prefix] || 0
    ) + 1;
  while (s.docs[prefix + String(count).padStart(4, '0')]) count++;
  const id = prefix + String(count).padStart(4, '0');
  const fields = {
    ...headers(m, empty),
    ...(m.code === 'CTR' ? {合同编号: id} : {}),
    ...(m.code === 'PAY' ? {银行指令: 'FK-' + id} : {}),
    ...(m.code === 'ALLOC' && !empty ? {费用来源类型: '批准预估', 来源事件: `演练制造费用批准预估依据-${id}`} : {})
  };
  // The 期间 header follows the same business date as the number (WP-FIX STATE-03); without one the default stays.
  if (Object.hasOwn(fields, '期间') && (idDate || s.accessDate)) fields['期间'] = on.slice(0, 7);
  // A supplier qualification draft starts with the credit code of its supplier's partner identity.
  if (m.code === 'SUP') {
    const candidates = (s.published || []).filter(
      p =>
        p.code === 'BP' &&
        p.org === org &&
        p.status === '有效' &&
        p.fields?.['主体名称'] === fields['供应商'] &&
        (!p.fields?.['角色标签'] || p.fields['角色标签'] === '供应商')
    );
    const identities = new Set(candidates.map(p => p.partnerId || p.source));
    if (identities.size === 1) fields['信用代码'] = candidates.at(-1).fields['信用代码'];
  }
  // WP-FIX UI-11: a purchase request line starts with the header 需求日期, not the fixed demo date.
  return {
    id,
    code: m.code,
    org,
    date: on,
    owner: user.name,
    maker: user.id,
    version: 1,
    status: '草稿',
    approval: '未提交',
    execution: '未执行',
    quality: null,
    financial: null,
    fields,
    lines:
      empty || m.code === 'STK'
        ? []
        : [
            {...lineDefaults(m.kind), ...(m.code === 'PR' && fields['需求日期'] ? {due: fields['需求日期']} : {})},
            ...(m.kind === 'voucher' ? [lineDefaults('voucher', 1)] : [])
          ],
    attachments: [],
    source: null,
    sourceLines: [],
    events: [],
    exception: null,
    createdAt: /* @__PURE__ */ new Date().toISOString()
  };
}

export function configuredPurchaseLocations(s, org, on) {
  return warehouseLocations(s, org, on);
}

export function defaultPurchaseLocation(s, org, on) {
  return configuredPurchaseLocations(s, org, on)[0] || '';
}

export function currentAccountVersion(s, org, supplier, partnerId) {
  const partner = s.published
    .filter(
      p =>
        p.code === 'BP' &&
        p.org === org &&
        (partnerId ? p.partnerId === partnerId : p.fields?.['主体名称'] === supplier) &&
        (!p.fields?.['角色标签'] || p.fields['角色标签'] === '供应商')
    )
    .at(-1);
  return String(partner?.fields?.['账户版本'] || '').trim();
}
