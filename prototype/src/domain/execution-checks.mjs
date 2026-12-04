// WP-04 R4a: moved verbatim from erp-store.mjs (declarations in their original order).
import {baseQty, delegationWindow, ensure, q, users} from './context.mjs';
import {configuredPurchaseLocations} from './document-model.mjs';
import {remaining} from './order-state.mjs';
import {inspectionLinePassed} from './quality.mjs';
import {validDate} from './core.mjs';
import {activeRecallFor} from './inventory.mjs';

export function validatePurchaseLocations(s, d) {
  const locations = new Set(configuredPurchaseLocations(s, d.org, d.date));
  ensure(locations.size > 0, '本组织没有有效收货库位，请先维护仓库配置');
  for (const [index, line] of d.lines.entries()) {
    ensure(line.location && locations.has(line.location), `第${index + 1}行：请选择本组织有效的收货地点`);
    if (d.code === 'PO' && s.docs[d.source]?.code === 'PR') {
      const demand = s.docs[d.source].lines.find(row => row.id === line.sourceLine);
      ensure(demand && line.location === demand.location, `第${index + 1}行：采购订单收货地点须与请购来源一致`);
    }
  }
}
export function returnCountTarget(s, d, b) {
  const returned = (s.materialReturns || []).find(row => row.batch === b.id);
  if (!returned) return null;
  ensure(d.date >= returned.date, '退料隔离批盘点日期不能早于退料入库日期');
  ensure(
    (returned.countAdjustments || []).every(event => event.date <= d.date),
    '退料隔离批盘点日期不能早于已执行的盘点差异'
  );
  ensure(
    (returned.dispositions || [returned.disposition].filter(Boolean)).every(event => event.date <= d.date),
    '退料隔离批盘点日期不能早于已执行的处置'
  );
  const snapshotDate = String(d.fields['快照时点'] || '').slice(0, 10);
  ensure(
    !snapshotDate || (validDate(snapshotDate) >= returned.date && snapshotDate <= d.date),
    '退料隔离批快照时点须在退料入库后且不晚于盘点日期'
  );
  return returned;
}
export function issueReceiptBasis(s, d) {
  return {
    fields: {工单: d.fields?.['工单'] || '', 组织: d.org, 发料日期: d.date},
    lines: (d.lines || []).map(line => {
      const lot = s.workOrders[d.fields?.['工单']]?.materialLots?.find(
        row => row.source === d.id && row.line === line.id
      );
      return {
        id: line.id,
        item: line.item,
        batch: line.batch,
        qty: q(baseQty(line)),
        unit: line.unit || 'kg',
        materialLot: lot?.id || '',
        amount: lot?.amount ?? null
      };
    })
  };
}
// F-QC-N03 / F-TRACE-N01: an inspection is dated no earlier than its source fact, its report version only
// moves forward, and a passing result cannot re-grade a batch under an active recall. Checked from submission
// so an approved inspection never becomes unexecutable for these reasons.
export function validateInspectionSequence(s, d) {
  if (d.code !== 'QC' || d.preUnloadArrival) return;
  const b = s.batches.find(row => row.id === d.fields?.['批次']);
  if (!b) return;
  const origin = s.docs[b.originReceipt] || s.docs[d.source];
  ensure(!origin?.date || d.date >= origin.date, '检验日期不能早于来源实收、产出或退回日期（' + origin?.date + '）');
  ensure(
    !Number(b.reportVersion) || Number(d.fields['报告版本']) > Number(b.reportVersion),
    '检验报告版本须高于批次现有版本 V' + b.reportVersion + '，不能以旧版本覆盖'
  );
  const passed = d.lines.length > 0 && d.lines.every(inspectionLinePassed);
  ensure(!passed || !activeRecallFor(s, [b.id]), '批次处于召回控制中，不能以检验结果改判合格；请先完成召回追回与关闭');
}
// F-STK-N02/N04: a hold or release request names its scope and reason item before approval; the
// executor only carries out the approved range (F-STK-N05).
export function validateStockControlRequest(s, d) {
  const x = d.fields;
  if (x['动作'] === '解除') {
    const active = (s.holds || []).filter(h => h.batch === x['批次'] && h.active);
    ensure(
      x['冻结记录'] ? active.some(h => h.id === x['冻结记录']) : active.length === 1,
      '解除申请须指明一项有效冻结记录；解冻必须明确原因项'
    );
    const hold = x['冻结记录'] ? active.find(h => h.id === x['冻结记录']) : active[0];
    ensure(
      !['召回', '召回在途控制'].includes(hold.kind) || !activeRecallFor(s, [hold.batch]),
      '召回控制尚未关闭，不能申请解除召回冻结'
    );
    ensure(
      !['盘点冻结', '在管待复核', '在管已确认'].includes(hold.kind),
      '盘点冻结随盘点单办理，在管控制随储罐计量复核办理，不能通过解除申请解除'
    ); // F-COUNT-N02 / F-TANK-N06
  } else ensure(Number(x['冻结数量']) > 0 && String(x['冻结原因'] || '').trim(), '冻结申请须填写冻结数量和冻结原因');
}
// F-PO-N01 / F-PR-N06: an order converted from a request stays within the
// request's unconverted balance, including after its draft is edited.
export function validatePurchaseRequestBalance(s, d) {
  const request = d.code === 'PO' ? s.docs[d.source] : null;
  if (request?.code !== 'PR') return;
  ensure(
    remaining(s, request).every(line => line.remaining >= -0.0000001),
    '采购订单数量超过请购未转余额'
  );
}
// F-AUTH-N01/N03/N04: a delegation window is readable, and the system administrator is never given a business
// duty role or approval, payment or posting duties.
export function validateAuthorization(d) {
  const window = delegationWindow(d.fields['代理起止']);
  ensure(
    window && (window.open || window.from <= window.to),
    '代理起止须留空、填写“长期有效”或“YYYY-MM-DD 至 YYYY-MM-DD”，且开始不晚于结束'
  );
  for (const line of d.lines) {
    const target = users.find(u => u.name === line.user);
    ensure(
      !(
        target?.role === '系统管理员' &&
        (['审核员', '执行员', '记账员'].includes(line.role) ||
          /付款|记账|过账|审核|批准|post|全部/.test(String(line.operation || '')))
      ),
      '管理员不能自授付款、审批或记账权限'
    );
  }
}
