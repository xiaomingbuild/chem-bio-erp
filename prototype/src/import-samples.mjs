// Explicit prototype opening figures; independent source/control downloads are
// kept separate so users can introduce and locate dimensional discrepancies.
export function openingSample() {
  const details = [
    {
      kind: '库存',
      key: 'RM-OPEN-01',
      item: '葡萄糖',
      batch: 'RM-LEGACY-0831',
      qty: '37.5',
      unit: 'kg',
      amount: '751.25',
      location: '原料库 A-01',
      owner: '本法人',
      quality: '已放行',
      account: '1403',
      expires: '2027-08-31',
      purpose: '食品配料'
    },
    {kind: '冻结', key: 'HOLD-01', stock: 'RM-OPEN-01', start: '0', qty: '10', reason: '待复核运输温度'},
    {kind: '冻结', key: 'HOLD-02', stock: 'RM-OPEN-01', start: '5', qty: '10', reason: '客诉抽查'},
    {
      kind: '应付',
      key: 'AP-OPEN-01',
      supplier: '演练原料供应方',
      amount: '599.13',
      date: '2026-08-20',
      due: '2026-09-20'
    },
    {
      kind: '暂估',
      key: 'EST-OPEN-01',
      supplier: '演练原料供应方',
      amount: '100.01',
      date: '2026-08-26',
      item: '葡萄糖',
      qty: '5',
      unit: 'kg',
      stock: 'RM-OPEN-01',
      expenseQty: '0',
      reason: '原实收未票5kg，暂估价值已包含于对应期初库存'
    },
    {
      kind: '应收',
      key: 'AR-OPEN-01',
      customer: '华北食品配料有限公司',
      amount: '303.07',
      date: '2026-08-21',
      due: '2026-09-21'
    },
    {
      kind: '合同资产',
      key: 'CA-OPEN-01',
      customer: '华北食品配料有限公司',
      amount: '88.88',
      date: '2026-08-23',
      reason: '已交付确认收入，待客户验收后取得无条件收款权'
    },
    {kind: '预付', key: 'PREPAY-OPEN-01', supplier: '演练原料供应方', amount: '145.18', date: '2026-08-25'},
    {kind: '预收', key: 'RECEIPT-OPEN-01', customer: '华北食品配料有限公司', amount: '234.56', date: '2026-08-24'},
    {
      kind: '资产',
      key: 'ASSET-OPEN-01',
      item: '灭菌设备',
      department: '发酵车间',
      original: '10000.00',
      depreciation: '1250.25',
      impairment: '150.13',
      months: '60',
      depreciatedMonths: '12',
      residual: '5',
      date: '2025-09-01'
    },
    {kind: '在建', key: 'CIP-OPEN-01', item: '发酵罐技改', department: '发酵车间', amount: '777.77'}
  ];
  const ledger = [
    ['1403', 'RM-OPEN-01', '751.25', '0'],
    ['220202', '演练原料供应方', '0', '599.13'],
    ['220201', '演练原料供应方', '0', '100.01'],
    ['1122', '华北食品配料有限公司', '303.07', '0'],
    ['1131', '华北食品配料有限公司', '88.88', '0'],
    ['1123', '演练原料供应方', '145.18', '0'],
    ['2203', '华北食品配料有限公司', '0', '234.56'],
    ['1002', '银行账户A', '234.56', '0'],
    ['1601', 'ASSET-OPEN-01', '10000.00', '0', '发酵车间'],
    ['1602', 'ASSET-OPEN-01', '0', '1250.25'],
    ['1603', 'ASSET-OPEN-01', '0', '150.13'],
    ['1604', 'CIP-OPEN-01', '777.77', '0', '发酵车间', 'CIP-OPEN-01'],
    ['4001', '期初权益', '0', '9966.63']
  ].map(([account, aux, debit, credit, department = '', project = ''], i) => ({
    kind: '总账',
    key: 'GL-' + (i + 1),
    account,
    aux,
    debit,
    credit,
    department,
    project
  }));
  return [...details, ...ledger];
}

// Quantities and costs are explicit, independently checkable training figures.
// The 5kg historical output is already outside this unfinished cost object.
export function openingProductionSample() {
  return [
    {
      kind: '工单',
      key: 'WO-OPEN-01',
      item: '生物多糖A',
      department: '发酵车间',
      route: '复配加工',
      unit: 'kg',
      qty: '32',
      completedQty: '5',
      wipQty: '21.25',
      date: '2026-08-21',
      reason: '演练：历史完工5kg已另行结转；期初23.75kg实投形成21.25kg在制，损耗2.5kg'
    },
    {
      kind: '生产材料',
      key: 'MAT-OPEN-01',
      order: 'WO-OPEN-01',
      department: '发酵车间',
      item: '葡萄糖',
      batch: 'RM-LINE-0831',
      location: '原料库 A-01',
      owner: '本法人',
      quality: '已放行',
      unit: 'kg',
      account: '1403',
      qty: '30.25',
      usedQty: '23.75',
      amount: '913.57',
      usedAmount: '731.19',
      expires: '2027-08-31',
      reason: '已核对领料与实投；未投6.5kg价值182.38元，材料总额属于期初生产成本'
    },
    {
      kind: '在制费用',
      key: 'LABOUR-OPEN-01',
      order: 'WO-OPEN-01',
      department: '发酵车间',
      element: '直接人工',
      amount: '111.13',
      reason: '在制人工分配原表'
    },
    {
      kind: '在制费用',
      key: 'OVERHEAD-OPEN-01',
      order: 'WO-OPEN-01',
      department: '发酵车间',
      element: '制造费用',
      amount: '47.29',
      reason: '在制制造费用原表'
    },
    {
      kind: '总账',
      key: 'GL-WIP-01',
      account: '5001',
      aux: 'WO-OPEN-01',
      department: '发酵车间',
      debit: '1071.99',
      credit: '0'
    },
    {kind: '总账', key: 'GL-WIP-02', account: '4001', aux: '期初在制承接权益', debit: '0', credit: '1071.99'}
  ];
}

// Unbilled material split across warehouse, unfinished production and prior
// consumption. These are training balances, not a production yield standard.
export function openingProductionEstimateSample() {
  return [
    {
      kind: '工单',
      key: 'WO-UNBILLED-01',
      item: '生物多糖A',
      department: '发酵车间',
      route: '发酵制造',
      equipment: '发酵罐 T-01',
      plannedStart: '2026-09-01 08:00',
      plannedEnd: '2026-09-30 20:00',
      unit: 'kg',
      qty: '15',
      completedQty: '1',
      wipQty: '7.5',
      date: '2026-08-21',
      reason: '演练工单余额，历史完工1kg已结转；数量不代表企业正式收率'
    },
    {
      kind: '生产材料',
      key: 'MAT-UNBILLED-01',
      order: 'WO-UNBILLED-01',
      department: '发酵车间',
      item: '葡萄糖',
      batch: 'RM-UNBILLED-LINE',
      location: '原料库 A-01',
      owner: '本法人',
      quality: '已放行',
      unit: 'kg',
      account: '1403',
      qty: '12.5',
      usedQty: '7.5',
      amount: '126.25',
      usedAmount: '75.75',
      expires: '2027-08-31',
      reason: '领用12.5kg，已投7.5kg，线边余料5kg；均属于期初生产成本'
    },
    {
      kind: '在制费用',
      key: 'FEE-UNBILLED-01',
      order: 'WO-UNBILLED-01',
      department: '发酵车间',
      element: '直接人工',
      amount: '6.25',
      reason: '期初在制人工分配原表'
    },
    {
      kind: '库存',
      key: 'STOCK-UNBILLED-01',
      item: '葡萄糖',
      batch: 'RM-UNBILLED-STOCK',
      qty: '3.75',
      unit: 'kg',
      amount: '37.88',
      location: '原料库 A-01',
      owner: '本法人',
      quality: '已放行',
      account: '1403',
      expires: '2027-08-31'
    },
    {
      kind: '暂估',
      key: 'EST-UNBILLED-01',
      supplier: '演练原料供应方',
      amount: '176.75',
      date: '2026-08-26',
      item: '葡萄糖',
      qty: '17.5',
      unit: 'kg',
      stock: 'STOCK-UNBILLED-01',
      workQty: '12.5',
      material: 'MAT-UNBILLED-01',
      expenseQty: '1.25',
      expenseAccount: '6401',
      reason: '原收货未票17.5kg：在库3.75kg、工单12.5kg、历史已结转1.25kg，按原暂估单价10.10元分拆；尾差归首行'
    },
    {
      kind: '总账',
      key: 'GL-UNBILLED-WIP',
      account: '5001',
      aux: 'WO-UNBILLED-01',
      department: '发酵车间',
      debit: '132.50',
      credit: '0'
    },
    {kind: '总账', key: 'GL-UNBILLED-STOCK', account: '1403', aux: 'STOCK-UNBILLED-01', debit: '37.88', credit: '0'},
    {kind: '总账', key: 'GL-UNBILLED-EST', account: '220201', aux: '演练原料供应方', debit: '0', credit: '176.75'},
    {kind: '总账', key: 'GL-UNBILLED-EQUITY', account: '4001', aux: '期初未票承接权益', debit: '6.37', credit: '0'}
  ];
}

// SIM only: these archived amounts and identities are training examples, never
// inferred balances or historical facts. Source and control files remain separate.
export function openingObligationSample(cutoff = '2026-08-31', org = '示例化工生物 · 一工厂') {
  const supplier = '东海原料供应有限公司',
    customer = '华北食品配料有限公司',
    payload = {
      id: 'SIM-ARCHIVED-PO-01',
      code: 'PO',
      org,
      date: cutoff,
      version: 3,
      status: '已批准',
      fields: {'供应商': supplier, '仓库': '原料库', '依据': 'SIM-原系统导出示例'},
      lines: [{id: 'SIM-L1', item: '葡萄糖', qty: 5, location: '原料库 A-01'}]
    };
  const common = {
    kind: '往来占用',
    externalSystem: 'SIM-旧系统',
    legacyStatus: '已批准',
    statusVersion: '2',
    statusEvidence: 'SIM-原系统未清清单',
    makerName: 'SIM-原经办陈敏',
    makerId: 'u1',
    makerMapping: 'SIM-职工身份映射示例',
    reviewerName: 'SIM-原批准王宁',
    reviewerId: 'u2',
    reviewerMapping: 'SIM-原批准身份映射示例',
    approvedDate: cutoff,
    approvalEvidence: 'SIM-原审批记录',
    receiptVersion: '0',
    date: cutoff,
    reason: 'SIM-原余额与占用分开承接',
    amount: '100'
  };
  return [
    {kind: '应付', key: 'SIM-AP-01', supplier, amount: '1000', date: cutoff},
    {kind: '预收', key: 'SIM-FUND-01', customer, amount: '500', date: cutoff},
    {
      ...common,
      key: 'SIM-OCC-AP',
      externalId: 'SIM-OLD-PAY-01',
      occupationKind: '应付付款',
      balanceKey: 'SIM-AP-01',
      supplier
    },
    {
      ...common,
      key: 'SIM-OCC-REFUND',
      externalId: 'SIM-OLD-REFUND-01',
      occupationKind: '客户退款',
      balanceKey: 'SIM-FUND-01',
      customer
    },
    {
      kind: '接口未清',
      key: 'SIM-EVENT-01',
      externalSystem: 'SIM-旧系统',
      externalId: 'SIM-OLD-EVENT-01',
      sourceDocument: payload.id,
      legacyStatus: '结果未知',
      statusVersion: '2',
      statusEvidence: 'SIM-原发送超时记录',
      date: cutoff,
      sendId: 'SIM-OLD-SEND-01',
      sendDate: cutoff,
      deliveryAttempts: '1',
      objectVersion: '3',
      eventSnapshot: JSON.stringify(payload),
      eventFingerprint: JSON.stringify(payload),
      reason: 'SIM-保留原导出，不重建或重发'
    },
    {kind: '总账', key: 'SIM-GL-AP', account: '220202', aux: supplier, debit: '0', credit: '1000'},
    {kind: '总账', key: 'SIM-GL-FUND', account: '2203', aux: customer, debit: '0', credit: '500'},
    {kind: '总账', key: 'SIM-GL-BANK', account: '1002', aux: 'SIM-银行期初', debit: '1500', credit: '0'}
  ];
}
