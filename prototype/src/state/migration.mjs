import {stateRegistry, stateDefault, validateStateLayout, STATE_REGISTRY_VERSION} from './registry.mjs';
import {migratePartnerIdentity} from '../domain/partner-identity.mjs';
import {applyLoadMigrations} from './load-migrations.mjs';

// Missing optional legacy collections are safe only without surviving activation evidence.
// A registered state is always complete; missing collections there are corruption, not an older feature.
function activationReason(state, key) {
  const rule = stateRegistry[key];
  const prefix = rule.activationPrefixes.find(prefix => Number(state.sequences?.[prefix] || 0) > 0);
  if (prefix) return '已有编号记录 ' + prefix;
  const docs = Object.values(state.docs || {}),
    completed = code => docs.some(d => d.code === code && d.status === '已完成');
  if (key === 'arrivals' && docs.some(d => d.preUnloadArrival)) return '已有卸货前检验来源';
  if (key === 'contracts' && (completed('CTR') || docs.some(d => d.contractRef))) return '已有生效合同或订单引用';
  if (key === 'jointAllocations' && completed('JOINT')) return '已有联产分配结果';
  if (key === 'lossAdjustments' && completed('LOSS')) return '已有损失处置结果';
  if (key === 'retainedSamples' && completed('SAMPLE')) return '已有留样登记';
  if (key === 'seedBank' && (completed('SEED') || (state.batches || []).some(b => b.seed)))
    return '已有菌种取用或种子批';
  if (key === 'matchRequests' && (state.invoiceMatches || []).length) return '已有发票匹配记录';
  if (key === 'productionRequests' && (state.productionEvents || []).some(e => e.type === '线边退料待检入库'))
    return '已有线边退料请求';
  if (key === 'importRows' && (state.importJobs || []).some(j => j.status === '已导入')) return '已有期初导入作业';
  if (key === 'openingReceipts' && (state.estimates || []).some(e => e.opening && e.source)) return '已有期初暂估来源';
  if (key === 'contractStops' && (state.contracts || []).some(c => c.status === '已终止')) return '已有合同终止结果';
  if (key === 'transferReceipts' && docs.some(d => d.code === 'MOV' && d.receipts?.length)) return '已有调拨签收';
  if (key === 'researchPlans' && (state.researchTrials || []).length) return '已有研发试验引用';
  if (key === 'researchTrials' && (state.researchTransfers || []).some(r => r.trial)) return '已有技术转移试验引用';
  if (
    key === 'researchTransfers' &&
    (docs.some(d => d.code === 'REC' && d.sourceTransfer) || (state.researchTrials || []).some(r => r.transfer))
  )
    return '已有配方技术转移来源';
  if (key === 'researchAgreements' && (state.researchTrials || []).some(r => r.agreement)) return '已有研发协议快照';
  if (
    key === 'bankCallbacks' &&
    ((state.paymentInstructions || []).some(i => i.bankVersion > 0 || i.history?.some(h => h.eventId)) ||
      (state.events || []).some(e => e.action === '查询模拟银行结果'))
  )
    return '已有付款回执记录';
  if (key === 'assetPeriods' && (state.events || []).some(e => e.action === '资产子账结账'))
    return '已有资产子账结账审计';
  if (
    key === 'reportSnapshots' &&
    ((state.events || []).some(e => e.action === '保存报表版本') ||
      (state.bankReconciliations || []).some(r => r.reports?.length))
  )
    return '已有报表版本或对账报告引用';
  const actions = {
    contractStops: ['申请终止合同', '批准终止合同', '驳回合同终止', '撤回合同终止', '执行合同终止'],
    salesRequests: ['确认交付', '登记销售发票', '销售发票红冲'],
    treasuryRequests: [
      '确认到账',
      '分配预收',
      '解除保障',
      '应收核销',
      '预付核销',
      '创建付款指令',
      '批准付款',
      '驳回付款指令',
      '申请应收核销冲回',
      '批准应收核销冲回',
      '驳回应收核销冲回',
      '撤回应收核销冲回',
      '执行应收核销冲回',
      '查询模拟银行结果',
      '核对矛盾银行回执',
      '核对已成功退款来源',
      '取消付款'
    ],
    reconciliationRequests: [
      '导入模拟银行流水',
      '撤销对账草稿',
      '提交资金对账范围',
      '重新匹配流水及账面',
      '撤回对账',
      '确认未达项与差异',
      '人工合并匹配',
      '完成对账复核',
      '退回对账',
      '发布对账及现金流报告'
    ]
  };
  if (actions[key] && (state.events || []).some(e => actions[key].includes(e.action)))
    return '已有该业务操作的审计记录';
  if (key === 'businessDateChanges' && (state.events || []).some(e => e.action === '设置演示业务日'))
    return '已有业务日调整审计';
  // WP-FIX STATE-07: preflight enforces the allocation-basis contract from this table as well as from the document.
  if (
    key === 'documentContractRegistry' &&
    docs.some(
      d =>
        d.code === 'ALLOC' &&
        (d.allocationBasisContractVersion === 1 ||
          d.snapshot?.allocationBasisContractVersion === 1 ||
          d.allocationBasisRequests)
    )
  )
    return '已有分摊依据契约单据';
  return '';
}
export function migrateState(input, {hydrate = false} = {}) {
  if (input === undefined) return undefined;
  if (input === null) throw Error('本地业务数据值无效，原数据已保留');
  const legacy =
    input.stateRegistryVersion === undefined || input.stateRegistryVersion === 1 || input.stateRegistryVersion === 2;
  validateStateLayout(input, {legacy});
  // Validate every absence against the original snapshot before filling anything.
  for (const [key, entry] of Object.entries(stateRegistry))
    if (!Object.hasOwn(input, key) && !entry.requiredLegacy) {
      const reason = activationReason(input, key);
      if (reason) throw Error('本地业务数据缺少已启用的数据表：' + key + '（' + reason + '），原数据已保留');
    }
  const state = structuredClone(input);
  for (const [key, entry] of Object.entries(stateRegistry))
    if (!Object.hasOwn(state, key) && !entry.requiredLegacy) state[key] = stateDefault(key);
  if (hydrate && state.accessDate === undefined) state.accessDate = stateRegistry.accessDate.hydrateDefault;
  migratePartnerIdentity(state);
  // Opening a stored state in the page: explicit, audited migrations of older saves (WP-FIX STATE-01).
  if (hydrate) applyLoadMigrations(state);
  state.stateRegistryVersion = STATE_REGISTRY_VERSION;
  validateStateLayout(state);
  return state;
}
