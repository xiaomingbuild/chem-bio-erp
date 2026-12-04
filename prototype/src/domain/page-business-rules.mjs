// WP-FIX F7c (§4.8 页面业务校验与呈现): business checks that used to surface only at execution now run when the
// document is submitted and approved, with the real reason, and the page offers only the choices those checks accept.
import {requireThat as check, quantity} from './core.mjs';
import {activeRecallFor, inventoryStatus} from './inventory.mjs';
import {productionUse} from './production.mjs';
import {physicalQuantity} from './configuration.mjs';
import {fefoOrder, requireFefoChoice} from './stock-release-controls.mjs';
import {executionBaseQuantities} from './weighing-control.mjs';
import {warehouseLocationValid} from './warehouse-configuration.mjs';
import {requireOutboundCostingMethod} from './finance-policy.mjs'; // WP-FIX CST-11 (Q11)

const released = ['已放行', '让步放行'];
const text = value => String(value ?? '').trim();
const kg = value => quantity(Number(value || 0));

// UI-09: a measuring instrument (地磅、秤) is a bookable resource but never production equipment.
export const measuringResourceTypes = ['器具'];
export const isProductionEquipment = e => !!e && !measuringResourceTypes.includes(e.resourceType);
export function productionEquipmentChoices(s, org) {
  return (s.equipment || []).filter(e => (!e.org || e.org === org) && isProductionEquipment(e));
}
export function requireProductionEquipment(s, d) {
  const selected = text(d.fields?.['设备']);
  if (!selected) return;
  const e = (s.equipment || []).find(row => row.id === selected);
  check(
    !e || isProductionEquipment(e),
    `「${e?.name || selected}」是计量器具，不能作为生产设备；请选择发酵罐等生产设备`
  );
}

// UI-03: the lots offered for one issue line — same material and organisation, with quality status, available
// quantity and expiry; lots that cannot be issued stay visible but disabled with their reason, earliest expiry first.
export function issueBatchChoices(s, d, line, on = d.date) {
  const use = d.fields?.['工单'] ? productionUse(s, d.fields['工单'], d.org) : undefined;
  const rows = fefoOrder(
    (s.batches || []).filter(b => b.item === line?.item && b.org === d.org && !b.seed && b.qty > 0)
  );
  return rows.map(b => {
    const status = inventoryStatus(s, b, {use}, on),
      blocked = !released.includes(b.quality)
        ? `质量状态「${b.quality || '待检'}」`
        : status.available > 0
          ? ''
          : status.reasons.join('、') || '无可用量';
    return {
      value: b.id,
      disabled: !!blocked,
      label: `${b.batchNo || b.id} · ${b.quality || '待检'} · 可用 ${status.available} ${b.unit || 'kg'} · 效期 ${b.expires || '未登记'} · ${b.location || '未登记库位'}${blocked ? ' · 不可领用：' + blocked : ''}`
    };
  });
}
// UI-03 / UI-15: an issue is checked when it is submitted and approved, not first when the warehouse issues it.
export function issueSubmissionIssues(s, d, on = d.date, {locations = true} = {}) {
  const issues = [],
    use = d.fields?.['工单'] ? productionUse(s, d.fields['工单'], d.org) : undefined,
    header = text(d.fields?.['库位']);
  for (const [index, line] of (d.lines || []).entries()) {
    const row = `第${index + 1}行`,
      b = (s.batches || []).find(x => x.id === line.batch);
    if (!b) {
      issues.push(`${row}请选择领料批次`);
      continue;
    }
    if (b.seed || b.recovery) continue; // seed and recovered lots follow their own release rules at issue
    if (b.item !== line.item || b.org !== d.org) {
      issues.push(`${row}批次 ${b.id} 的物料或组织与领料行不一致`);
      continue;
    }
    if (!released.includes(b.quality)) {
      issues.push(
        `${row}批次 ${b.id} 质量状态为「${b.quality || '待检'}」：冻结待检批次禁止常规领料，请选择已放行批次`
      );
      continue;
    }
    const need = physicalQuantity(line, s, d.date, d.org),
      status = inventoryStatus(s, b, {use}, on);
    if (status.available < need)
      issues.push(
        `${row}批次 ${b.id} 可用 ${status.available} kg，少于领料 ${need} kg${status.reasons.length ? '（' + status.reasons.join('、') + '）' : ''}`
      );
    const location = text(line.location);
    if (locations && location && b.location && location !== b.location)
      issues.push(`${row}库位「${location}」与批次 ${b.id} 实际库位「${b.location}」不一致`);
    if (locations && header && b.location && header !== b.location)
      issues.push(`表头库位「${header}」与${row}批次 ${b.id} 实际库位「${b.location}」不一致`);
    try {
      requireFefoChoice(structuredClone(s), {
        line,
        batch: b,
        item: b.item,
        org: d.org,
        need,
        label: '领料',
        eligible: z => !z.seed && !z.recovery && (!z.owner || z.owner === '本法人'),
        usable: z => inventoryStatus(s, z, undefined, on).available
      });
    } catch (error) {
      issues.push(row + error.message);
    }
  }
  return issues;
}
export function requireIssueSubmission(s, d, on, options) {
  const issues = issueSubmissionIssues(s, d, on, options);
  check(!issues.length, issues.length === 1 ? issues[0] : `领料单有 ${issues.length} 处须修正：${issues.join('；')}`);
}
// UI-15: the header location of an issue follows the lots it issues (one location per issue document).
export function issueHeaderLocation(s, lines) {
  const locations = [
    ...new Set((lines || []).map(line => (s.batches || []).find(b => b.id === line.batch)?.location).filter(Boolean))
  ];
  return locations.length === 1 ? locations[0] : '';
}

// UI-04: a production execution is submitted only for issued, unconsumed lots of released quality on cleaned equipment.
export function executionSubmissionIssues(s, d) {
  const issues = [],
    order = text(d.fields?.['工单']),
    w = s.workOrders?.[order];
  if (!w) return [`工单 ${order || '（未选择）'} 尚未下达，不能提交生产执行`];
  const selected = text(d.fields?.['设备']);
  if (selected) {
    const e = (s.equipment || []).find(row => row.id === selected);
    if (e && !isProductionEquipment(e)) issues.push(`「${e.name || e.id}」是计量器具，不能作为生产设备`);
    else if (e && !e.clean)
      issues.push(`设备「${e.name || e.id}」当前${e.state || '待清洗'}，须完成清洗并经质量复核后再提交生产执行`);
  }
  let base = null;
  try {
    base = executionBaseQuantities(s, d).lines;
  } catch {}
  const lots = w.materialLots || [];
  if (!lots.length) issues.push(`工单 ${order} 尚未领料，不能提交生产执行；请先办理生产领料`);
  for (const [index, line] of (d.lines || []).entries()) {
    const row = `第${index + 1}行`,
      b = (s.batches || []).find(x => x.id === line.batch);
    if (!b) {
      issues.push(`${row}请选择投入批次`);
      continue;
    }
    if (activeRecallFor(s, [b.id])) issues.push(`${row}投料批次 ${b.id} 处于召回控制中，线边余料不能投料报工`);
    else if (!released.includes(b.quality) && !b.seed)
      issues.push(`${row}投入批次 ${b.id} 质量状态为「${b.quality || '待检'}」，不能投入生产`);
    if (!lots.length) continue;
    const need = base?.[index]?.qty ?? kg(line.qty),
      open = kg(
        lots
          .filter(lot => lot.batch === b.id)
          .reduce((n, lot) => n + Number(lot.qty || 0) - Number(lot.returned || 0) - Number(lot.used || 0), 0)
      );
    if (open < need)
      issues.push(`${row}投入批次 ${b.id} 在工单 ${order} 已领未投 ${open} kg，少于本次投入 ${need} kg；请先领料`);
  }
  return issues;
}
export function requireExecutionSubmission(s, d) {
  const issues = executionSubmissionIssues(s, d);
  check(
    !issues.length,
    issues.length === 1 ? issues[0] : `生产执行单有 ${issues.length} 处须修正：${issues.join('；')}`
  );
}
// UI-04: why 确认工序报工 is not available yet, naming the next step and who takes it.
export function executionReportBlock(d) {
  const weighing = d?.weighingReview?.status,
    process = d?.processReview?.status;
  if (!weighing || weighing === '已退回')
    return '称量记录尚未提交复核：请先保存实投、称量数量与投料明细，再点击「提交称量复核」';
  if (weighing === '待复核') return '称量记录待审核员独立复核，复核通过后才能确认工序报工';
  if (weighing !== '已通过') return '称量记录尚未通过独立复核';
  if (!process || process === '已退回') return '过程记录尚未提交确认：请先填写工序产量与操作人，再点击「提交过程确认」';
  if (process === '待复核') return '过程记录待审核员确认，确认后才能确认工序报工';
  if (!['已通过', '偏差已登记'].includes(process)) return '过程记录尚未确认';
  return '';
}

// UI-06: the bank result of a payment is written only by the bank receipt or the cashier's query, never by the maker
// of the draft; a draft therefore carries no 银行结果.
export function requireDraftWithoutBankResult(d) {
  if (d?.code !== 'PAY') return;
  check(
    !text(d.fields?.['银行结果']),
    '付款单草稿不能填写银行结果；银行结果只在出纳执行原银行指令时按银行回执登记，或由出纳查询原指令结果写入'
  );
}
export function bankResultEditable(d, user) {
  return d?.code === 'PAY' && d.status === '已批准' && user?.role === '执行员';
}

// UI-15: a released lot still lying in a quarantine location of its warehouse is reported (batch ledger, release
// detail) until the warehouse transfers it to a released-stock location; no location is moved without a transfer.
export function releasedInQuarantine(s, b, on = s?.accessDate || '2026-09-30') {
  if (!b?.location || !released.includes(b.quality) || b.transit) return '';
  let quarantine = false;
  try {
    quarantine = warehouseLocationValid(s, b.org, b.location, on, true);
  } catch {}
  return quarantine ? `批次 ${b.id} 已放行，但仍在待检库位「${b.location}」；请办理调拨移入合格品库位` : '';
}

// UI-11: purchase-request lines take the header 需求日期. A line whose date was blank or still equal to the previous
// header date follows a header change; a line with its own different date keeps it.
export function inheritHeaderDueDate(lines, previous, next) {
  return (lines || []).map(line => (!text(line.due) || line.due === previous ? {...line, due: next || ''} : line));
}

// The F7c checks at submission and approval (called from the command preflight).
export function requireSubmissionRules(s, d, type) {
  const on = type === 'submit' ? d.date : [d.date, s.accessDate].filter(Boolean).sort().at(-1);
  if (type === 'submit') requireDraftWithoutBankResult(d);
  if (['PLAN', 'EQ', 'EXEC'].includes(d.code)) requireProductionEquipment(s, d);
  // The location consistency (UI-15) is a submission rule; a pending issue saved before it is still approved on its lots.
  if (d.code === 'ISS') requireIssueSubmission(s, d, on, {locations: type === 'submit'});
  requireOutboundCostingMethod(s, d, on); // WP-FIX CST-11 (Q11): issues and shipments stop under 先进先出 or a pending method
  if (d.code === 'EXEC') requireExecutionSubmission(s, d);
}
