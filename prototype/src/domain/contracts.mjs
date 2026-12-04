import {warehouseLocations} from './warehouse-configuration.mjs';
import {
  copy,
  requireThat as check,
  quantity,
  lineAmount,
  cents,
  validDate,
  audit,
  clearOperationFailure,
  notApprover
} from './core.mjs';
import {requireAccess} from './authorization.mjs';
import {physicalQuantity} from './configuration.mjs';
import {fulfilmentLineValue} from './commercial-values.mjs';
import {orderQuantityLimit} from './order-balance.mjs';
import {validateSourcedOrder, validateSourcedContract} from './sourcing.mjs';
import {markPartnerTradeContract} from './partner-trade-scope.mjs';
import {copyPartnerReference, samePartnerReference} from './partner-identity.mjs';

const committed = d => ['待审核', '已批准', '已完成'].includes(d.status);
const direction = code => (code === 'PO' ? '采购' : '销售');
const signedContent = r =>
  JSON.stringify({
    key: r.key,
    number: r.number,
    name: r.name,
    version: r.version,
    previous: r.previous,
    org: r.org,
    direction: r.direction,
    party: r.party,
    partnerId: r.partnerId,
    partnerRole: r.partnerRole,
    partnerRoleVersion: r.partnerRoleVersion,
    partnerNameSnapshot: r.partnerNameSnapshot,
    creditCodeSnapshot: r.creditCodeSnapshot,
    currency: r.currency,
    exchange: r.exchange,
    effective: r.effective,
    expires: r.expires,
    control: r.control,
    terms: r.terms,
    lines: r.lines,
    signatures: r.signatures,
    ...(r.partnerTradeReferences ? {partnerTradeReferences: r.partnerTradeReferences} : {}),
    ...(r.outsourcingTerms ? {outsourcingTerms: r.outsourcingTerms} : {}),
    ...(r.sourcingOrigin ? {sourcingOrigin: r.sourcingOrigin} : {})
  });
const orderContent = d =>
  JSON.stringify({
    org: d.org,
    date: d.date,
    version: d.fields['合同版本'],
    party: d.fields[d.code === 'PO' ? '供应商' : '客户'],
    partnerId: d.partnerId,
    partnerRole: d.partnerRole,
    partnerRoleVersion: d.partnerRoleVersion,
    currency: d.fields['币种'],
    exchange: Number(d.fields['汇率']),
    terms: d.contractTerms,
    headers: [d.fields['付款条件'], d.fields['质价条款'], d.fields['用途']],
    lines: d.lines.map(l => ({
      id: l.id,
      contractLine: l.contractLine,
      item: l.item,
      spec: l.spec,
      unit: l.unit,
      packageSpec: l.packageSpec,
      unitFactor: l.unitFactor,
      unitRule: l.unitRule,
      unitVersion: l.unitVersion,
      qty: quantity(l.qty),
      price: Number(l.price),
      tax: Number(l.tax || 0)
    }))
  });
// Object member order is not business content; array order and every value remain significant.
const canonicalJSON = value =>
  JSON.stringify(value, (_, v) =>
    v && typeof v === 'object' && !Array.isArray(v)
      ? Object.fromEntries(
          Object.keys(v)
            .sort()
            .map(k => [k, v[k]])
        )
      : v
  );
const sameJSON = (left, right) => canonicalJSON(left) === canonicalJSON(right);
const immutableSourcingOrigin = origin => {
  const {allocation, ...basis} = origin || {};
  return basis;
};
const sameApproval = (stored, current) => {
  try {
    return sameJSON(JSON.parse(stored), JSON.parse(current));
  } catch {
    return false;
  }
};
export const contractApprovalContent = d =>
  JSON.stringify({
    org: d.org,
    date: d.date,
    previous: d.contractPrevious,
    fields: Object.fromEntries(
      Object.entries(d.fields).filter(([k]) => !['本方签署日期', '对方签署日期', '签署证据'].includes(k))
    ),
    lines: d.lines
  });
export function contractRecord(s, id) {
  const r = (s.contracts || []).find(r => r.id === id);
  check(r, '请选择已签署生效的具体合同版本');
  check(r.signedContent === signedContent(r), '已签合同内容已改变，请核对签署原件并通过补充协议处理');
  return r;
}
export function currentContract(s, key, on) {
  return (s.contracts || [])
    .filter(r => r.key === key && r.effective <= on)
    .sort((a, b) => b.effective.localeCompare(a.effective) || b.version - a.version)[0];
}
export function contractStatus(s, r, on = s.accessDate || '2026-09-30') {
  if ((s.contractStops || []).some(x => x.key === r.key && x.status === '已执行' && x.date <= on)) return '已终止';
  if (r.effective > on) return '待生效';
  if (r.expires < on) return '已到期';
  return currentContract(s, r.key, on)?.id === r.id ? '有效' : '历史版本';
}
export function contractOrders(s, key) {
  const ids = new Set((s.contracts || []).filter(r => r.key === key).map(r => r.id));
  return Object.values(s.docs).filter(d => ['PO', 'SO'].includes(d.code) && ids.has(d.fields['合同版本']));
}
// References follow order/receipt/shipment identity, never a shared party name.
export function contractEvidence(s, key) {
  const orders = contractOrders(s, key),
    orderIds = new Set(orders.map(d => d.id));
  const physical = Object.values(s.docs).filter(
    d =>
      ['RCV', 'SHIP'].includes(d.code) &&
      d.status === '已完成' &&
      orderIds.has(d.source || d.fields[d.code === 'RCV' ? '采购订单' : '销售订单'])
  );
  const receipts = new Set(physical.filter(d => d.code === 'RCV').map(d => d.id)),
    ships = new Set(physical.filter(d => d.code === 'SHIP').map(d => d.id));
  const receivables = (s.receivables || []).filter(r => orderIds.has(r.order)),
    receivableIds = new Set(receivables.map(r => r.id));
  const moneyDifferences = physical
    .filter(d => d.code === 'SHIP')
    .flatMap(d =>
      d.lines.map(l => {
        const delivered = (s.deliveries || [])
          .filter(e => e.shipment === d.id)
          .flatMap(e => e.lines)
          .filter(x => x.sourceLine === l.id);
        const qty = quantity(delivered.reduce((n, x) => n + x.qty, 0)),
          deliveryNet = delivered.reduce((n, x) => n + x.net, 0),
          sourceNet = fulfilmentLineValue(d, l);
        return {
          id: d.id + ':' + l.id,
          source: d.id,
          line: l.id,
          item: l.item,
          qty,
          sourceNet,
          deliveryNet,
          difference: sourceNet - deliveryNet,
          complete: qty === physicalQuantity(l)
        };
      })
    )
    .filter(r => r.complete && r.difference !== 0);
  return {
    moneyDifferences,
    physical: physical.flatMap(d =>
      d.lines.map(l => ({
        id: d.id + ':' + l.id,
        source: d.id,
        code: d.code,
        order: d.source || d.fields[d.code === 'RCV' ? '采购订单' : '销售订单'],
        line: l.id,
        item: l.item,
        qty: physicalQuantity(l),
        date: d.date,
        net: fulfilmentLineValue(d, l)
      }))
    ),
    deliveries: (s.deliveries || [])
      .filter(r => orderIds.has(r.order))
      .map(r => ({...r, qty: quantity(r.lines.reduce((n, l) => n + l.qty, 0))})),
    invoices: [
      ...(s.salesInvoices || []).flatMap(i =>
        i.lines
          .filter(l => ships.has(l.shipment))
          .map(l => ({
            ...l,
            id: i.id + ':' + l.id,
            invoice: i.id,
            number: i.number,
            date: i.date,
            source: l.shipment,
            type: '销售开票',
            net: l.net,
            tax: l.tax,
            creditNet: l.creditedNet || 0
          }))
      ),
      ...(s.invoiceMatches || [])
        .filter(m => receipts.has(m.receipt) && !m.reversed)
        .map(m => {
          const i = s.invoices.find(i => i.id === m.invoice);
          return {
            ...m,
            source: m.receipt,
            number: i?.number,
            type: '采购匹配',
            date: m.date || i?.date,
            creditNet: (s.purchaseCredits || []).filter(c => c.match === m.id).reduce((n, c) => n + (c.net || 0), 0)
          };
        })
    ],
    receivables,
    allocations: (s.allocations || [])
      .filter(a => orderIds.has(a.order))
      .map(a => ({...a, date: s.funds.find(f => f.id === a.fund)?.date})),
    cashMatches: (s.cashMatches || [])
      .filter(m => receivableIds.has(m.receivable))
      .map(m => ({...m, effectiveAmount: m.amount - (m.reversed || 0)})),
    returns: [
      ...(s.purchaseReturns || [])
        .filter(r => receipts.has(r.receipt))
        .map(r => ({...r, type: '采购退货', origin: r.receipt})),
      ...(s.salesReturnLines || [])
        .filter(r => ships.has(r.shipment))
        .map(r => ({...r, type: '销售退货', origin: r.shipment}))
    ]
  };
}
export function contractBalances(s, version, {excludeOrder} = {}) {
  const r = typeof version === 'string' ? contractRecord(s, version) : version,
    orders = contractOrders(s, r.key).filter(d => d.id !== excludeOrder && committed(d));
  return r.lines.map(l => {
    let pendingQty = 0,
      orderedQty = 0,
      pendingAmount = 0,
      orderedAmount = 0,
      fulfilledQty = 0,
      fulfilledAmount = 0,
      returnedQty = 0;
    for (const order of orders) {
      const matches = order.lines.filter(x => x.contractLine === l.id),
        pending = order.status === '待审核';
      for (const x of matches) {
        const qty = orderQuantityLimit(s, order, x),
          amount = lineAmount(qty / physicalQuantity({...x, qty: 1}), x.price);
        if (pending) {
          pendingQty += qty;
          pendingAmount += amount;
        } else {
          orderedQty += qty;
          orderedAmount += amount;
        }
        const children = Object.values(s.docs).filter(
          d =>
            d.code === (order.code === 'PO' ? 'RCV' : 'SHIP') &&
            d.status === '已完成' &&
            (d.source === order.id || d.fields[order.code === 'PO' ? '采购订单' : '销售订单'] === order.id)
        );
        for (const child of children)
          for (const row of child.lines.filter(y => (y.sourceLine || y.id) === x.id)) {
            fulfilledQty += physicalQuantity(row);
            fulfilledAmount += lineAmount(row.qty, row.price);
            returnedQty += (
              order.code === 'PO'
                ? (s.purchaseReturns || []).filter(e => e.receipt === child.id && e.receiptLine === row.id)
                : (s.salesReturnLines || []).filter(e => e.shipment === child.id && e.sourceLine === row.id)
            ).reduce((n, e) => n + e.qty, 0);
          }
      }
    }
    const limitQty = physicalQuantity(l),
      limitAmount = cents(l.limit);
    return {
      ...l,
      limitQty,
      limitAmount,
      pendingQty: quantity(pendingQty),
      orderedQty: quantity(orderedQty),
      pendingAmount,
      orderedAmount,
      fulfilledQty: quantity(fulfilledQty),
      fulfilledAmount,
      returnedQty: quantity(returnedQty),
      netFulfilledQty: quantity(fulfilledQty - returnedQty),
      toFulfillQty: quantity(orderedQty - fulfilledQty),
      remainingQty: quantity(limitQty - pendingQty - orderedQty),
      remainingAmount: limitAmount - pendingAmount - orderedAmount
    };
  });
}
export function validateContract(s, d, execute = false) {
  validateSourcedContract(d);
  const f = d.fields;
  check(['采购', '销售'].includes(f['合同方向']), '请选择采购或销售合同方向');
  check(['数量', '金额', '数量及金额'].includes(f['额度控制']), '请选择有效合同额度控制方式');
  check(f['合同编号']?.trim() && f['合同名称']?.trim() && f['客商']?.trim(), '合同编号、名称和签约客商不能为空');
  validDate(f['生效日期']);
  validDate(f['到期日']);
  check(f['到期日'] >= f['生效日期'], '合同到期日不能早于生效日期');
  check(['CNY', 'USD'].includes(f['币种']) && Number(f['汇率']) > 0, '合同币种或汇率无效');
  if (f['币种'] === 'CNY') check(Number(f['汇率']) === 1, '本位币 CNY 的汇率必须为 1');
  check(d.lines.length && new Set(d.lines.map(l => l.id)).size === d.lines.length, '合同明细不能为空且行号不能重复');
  const previous = d.contractPrevious ? contractRecord(s, d.contractPrevious) : null;
  if (previous) {
    check(
      previous.org === d.org &&
        samePartnerReference(previous, d, {leftName: previous.party, rightName: f['客商']}) &&
        previous.direction === f['合同方向'] &&
        previous.currency === f['币种'] &&
        previous.number === f['合同编号'],
      '补充协议不能更换签约主体、方向、币种或合同编号'
    );
    check(f['生效日期'] >= previous.effective, '补充协议生效日不能早于原版本');
    check(f['变更依据']?.trim(), '请填写补充协议变更依据');
    const last = (s.contracts || []).filter(r => r.key === previous.key).sort((a, b) => b.version - a.version)[0];
    check(last.id === previous.id, '已有更新合同版本，请以最新版本重新起草补充协议');
    check(
      !(s.contractStops || []).some(r => r.key === previous.key && r.status === '已执行'),
      '已终止合同不能通过补充协议重新启用'
    );
  } else
    check(
      !(s.contracts || []).some(r => r.org === d.org && r.number === f['合同编号']),
      '合同编号已存在，请从原合同起草补充协议'
    );
  for (const l of d.lines) {
    check(l.item && l.unit && Number(l.qty) > 0 && Number(l.price) >= 0, '合同明细需有效物料、单位、数量和价格');
    check(Number(l.tax) >= 0 && Number(l.tax) <= 100, '合同税率须在0到100之间');
    check(Number(l.limit) >= 0, '合同明细额度不能为负');
    if (f['额度控制'] !== '数量') check(Number(l.limit) > 0, '金额控制的合同明细额度须大于零');
    physicalQuantity(l);
    const old = previous?.lines.find(x => x.id === l.id);
    check(!old || old.item === l.item, '已有合同行不能替换物料，请新增合同明细行');
  }
  if (previous) {
    const priorBalances = contractBalances(s, previous);
    for (const old of priorBalances)
      check(
        d.lines.some(l => l.id === old.id) || old.pendingQty + old.orderedQty === 0,
        '已有订单占用的合同行不能删除'
      );
    const proposed = {...previous, lines: d.lines};
    for (const l of contractBalances(s, proposed)) {
      if (f['额度控制'] !== '金额') check(l.remainingQty >= 0, '补充协议数量低于已承接及待审占用');
      if (f['额度控制'] !== '数量') check(l.remainingAmount >= 0, '补充协议金额低于已承接及待审占用');
    }
  }
  if (execute) {
    check(sameApproval(d.contractApproval, contractApprovalContent(d)), '合同批准内容或签约组织已改变，请重新提交审核');
    const keys = Object.keys(d.snapshot?.fields || {}).filter(
      k => !['本方签署日期', '对方签署日期', '签署证据'].includes(k)
    );
    check(
      d.snapshot &&
        d.snapshot.date === d.date &&
        JSON.stringify(keys.map(k => d.snapshot.fields[k])) === JSON.stringify(keys.map(k => d.fields[k])) &&
        sameJSON(d.snapshot.lines, d.lines),
      '合同批准内容已改变，请重新提交审核'
    );
    for (const k of ['本方签署日期', '对方签署日期']) {
      check(f[k], '请填写' + k);
      try {
        validDate(f[k]);
      } catch {
        throw Error('请填写有效的' + k);
      }
      check(f[k] <= f['生效日期'], '签署日期不得晚于约定生效日期，请修订生效约定');
    }
    check(f['签署证据']?.trim(), '请填写与批准版本一致的签署证据');
  }
}
export function activateContract(s, d, user) {
  user = requireAccess(s, user, 'execute', d, 'CTR');
  check(d.status === '已批准' && user.role === '执行员', '合同须批准后由签署登记执行岗位办理');
  validateContract(s, d, true);
  if (s.contracts.some(r => r.id === d.id)) return;
  const f = d.fields,
    previous = d.contractPrevious ? contractRecord(s, d.contractPrevious) : null;
  const r = {
    id: d.id,
    source: d.id,
    key: previous?.key || d.id,
    number: f['合同编号'],
    name: f['合同名称'],
    version: (previous?.version || 0) + 1,
    previous: previous?.id || null,
    org: d.org,
    direction: f['合同方向'],
    party: f['客商'],
    currency: f['币种'],
    exchange: Number(f['汇率']),
    effective: f['生效日期'],
    expires: f['到期日'],
    control: f['额度控制'],
    terms: {payment: f['付款条件'], quality: f['质价条款'], purpose: f['用途'], change: f['变更依据'] || ''},
    lines: copy(d.lines),
    partnerTradeReferences: copy(d.partnerTradeReferences),
    ...(d.outsourcingTerms ? {outsourcingTerms: copy(d.outsourcingTerms)} : {}),
    signatures: {
      ours: f['本方签署日期'],
      theirs: f['对方签署日期'],
      evidence: f['签署证据'],
      attachments: copy(d.attachments),
      actor: user.id
    },
    impact: previous
      ? contractOrders(s, previous.key).map(x => ({
          order: x.id,
          version: x.fields['合同版本'],
          status: x.status,
          handling: '保持原批准条款；未执行部分变更须另行批准'
        }))
      : []
  };
  copyPartnerReference(d, r);
  if (d.sourcingOrigin) r.sourcingOrigin = copy(d.sourcingOrigin);
  r.signedContent = signedContent(r);
  s.contracts.push(r);
  d.contractVersion = r.version;
  return `合同 ${r.number} V${r.version} 已登记签署，生效日 ${r.effective}`;
}
export function contractOrderPatch(s, id, code, date, quantities) {
  const r = contractRecord(s, id);
  check(direction(code) === r.direction, '采购/销售订单与合同方向不一致');
  check(contractStatus(s, r, date) === '有效', '所选日期没有可新增下单的有效合同版本');
  const defaultLocation = warehouseLocations(s, r.org, date)[0] || '';
  const balances = contractBalances(s, r),
    lines = balances
      .map((l, i) => {
        const byQty = Math.max(0, l.remainingQty) / l.unitFactor,
          byAmount =
            Number(l.price) > 0
              ? Math.floor((Math.max(0, l.remainingAmount) / 100 / Number(l.price)) * 1e6) / 1e6
              : Number(l.qty);
        const proposed = r.control === '金额' ? byAmount : r.control === '数量' ? byQty : Math.min(byQty, byAmount);
        const qty = quantity(quantities?.[l.id] ?? proposed);
        check(qty >= 0, '下单数量不能为负');
        return {
          ...copy(r.lines[i]),
          ...(code === 'PO' ? {location: r.lines[i].location || defaultLocation} : {}),
          qty,
          contractLine: l.id
        };
      })
      .filter(l => l.qty > 0);
  check(lines.length, '合同没有可下单数量，请核对履约余额');
  return {
    fields: {
      合同版本: r.id,
      [code === 'PO' ? '供应商' : '客户']: r.party,
      币种: r.currency,
      汇率: r.exchange,
      付款条件: r.terms.payment,
      质价条款: r.terms.quality,
      用途: r.terms.purpose
    },
    lines,
    contractTerms: copy(r.terms)
  };
}
// Attaching a contract to an existing order must not replace its demand or quantities.
export function contractPatchForExistingOrder(s, d, id, on) {
  const r = contractRecord(s, id);
  check(r.org === d.org && r.direction === direction(d.code), '订单组织或方向与合同不一致');
  check(contractStatus(s, r, on) === '有效', '所选日期没有可新增下单的有效合同版本');
  check(d.lines.length > 0, '请先明确本次下单明细');
  const mapped = d.lines.map(line => {
    const matches = r.lines.filter(
      original =>
        original.item === line.item &&
        String(original.spec || '') === String(line.spec || '') &&
        original.unit === line.unit &&
        String(original.packageSpec || '') === String(line.packageSpec || '')
    );
    const original =
      line.contractSource === id
        ? matches.find(row => row.id === line.contractLine)
        : matches.length === 1
          ? matches[0]
          : null;
    check(original, '订单行 ' + line.id + ' 无唯一同物料、规格、单位和包装的合同行；请明确选择合同来源行');
    return {
      ...copy(original),
      ...copy(line),
      price: original.price,
      tax: original.tax,
      contractLine: original.id,
      contractSource: id,
      unitFactor: original.unitFactor,
      unitRule: original.unitRule,
      unitVersion: original.unitVersion,
      packageRule: original.packageRule,
      packageVersion: original.packageVersion
    };
  });
  const requested = {};
  for (const line of mapped)
    requested[line.contractLine] = quantity((requested[line.contractLine] || 0) + Number(line.qty));
  // Explicit zeroes exclude unrelated contract lines from this order.
  const patch = contractOrderPatch(
    s,
    id,
    d.code,
    on,
    Object.fromEntries(r.lines.map(line => [line.id, requested[line.id] || 0]))
  );
  const candidate = {...copy(d), date: on, fields: {...d.fields, ...patch.fields}, lines: mapped};
  validateSourcedOrder(candidate, {submitting: false, state: s});
  validateOrderContract(s, candidate, {binding: true});
  return {...patch, lines: mapped};
}
export function validateOrderContract(s, d, {binding = false} = {}) {
  if (!['PO', 'SO'].includes(d.code)) return;
  const id = d.fields['合同版本'];
  if (!id) {
    check(!d.contractRef, '已承接的合同引用不能直接清空');
    return;
  }
  const r = contractRecord(s, id);
  check(r.org === d.org && r.direction === direction(d.code), '订单组织或方向与合同不一致');
  if (r.sourcingOrigin) {
    check(
      d.source === r.sourcingOrigin.request && d.sourcingOrigin?.award === r.sourcingOrigin.award,
      '请从定标合同下单入口生成订单，保留请购及定标来源'
    );
    check(
      sameJSON(immutableSourcingOrigin(d.sourcingOrigin), immutableSourcingOrigin(r.sourcingOrigin)),
      '订单定标来源版本、批准或复核依据与已签合同不一致'
    );
    validateSourcedOrder(d, {submitting: false, state: s});
  }
  check(
    samePartnerReference(r, d, {leftName: r.party, rightName: d.fields[d.code === 'PO' ? '供应商' : '客户']}),
    '订单客商与签约主体不一致'
  );
  check(r.currency === d.fields['币种'] && r.exchange === Number(d.fields['汇率']), '订单币种与汇率须承接合同版本');
  check(
    d.fields['付款条件'] === r.terms.payment &&
      d.fields['质价条款'] === r.terms.quality &&
      d.fields['用途'] === r.terms.purpose,
    '订单付款、质价和用途条款须承接合同版本'
  );
  check(new Set(d.lines.map(l => l.id)).size === d.lines.length, '订单明细行号不能重复');
  if (binding) {
    check(contractStatus(s, r, d.date) === '有效', '新订单必须引用订单日期适用的有效合同版本');
    check(
      !(s.contractStops || []).some(
        x => x.key === r.key && x.status === '已执行' && x.date <= (s.accessDate || '2026-09-30')
      ),
      '合同已终止，停止新增订单承接'
    );
  } else
    check(
      d.contractRef?.source === r.id && d.approvedContractOrder === orderContent(d),
      '订单合同来源或批准条款已改变，请通过受控变更重新审核'
    );
  const totals = new Map();
  for (const l of d.lines) {
    const original = r.lines.find(x => x.id === l.contractLine);
    check(original, '订单行缺少有效合同明细来源');
    check(l.item === original.item, '订单物料与合同来源行不一致');
    check(String(l.spec || '') === String(original.spec || ''), '订单规格必须承接签署合同行，变更须使用批准的补充协议');
    if (original.packageSpec)
      check(l.packageSpec === original.packageSpec, '订单包装规格必须承接签署合同行，变更须使用批准的补充协议');
    if (original.packageRule)
      check(
        l.packageRule === original.packageRule && l.packageVersion === original.packageVersion,
        '订单包装版本必须承接签署合同行，变更须使用批准的补充协议'
      );
    if (l.unit === original.unit && l.unit === '袋')
      check(l.unitFactor === original.unitFactor, '订单袋装换算必须承接签署合同行，变更须使用批准的补充协议');
    check(
      quantity(Number(l.price) / l.unitFactor) === quantity(Number(original.price) / original.unitFactor) &&
        Number(l.tax || 0) === Number(original.tax),
      '订单价格或税率与引用合同版本不一致'
    );
    const qty = orderQuantityLimit(s, d, l),
      total = totals.get(original.id) || {qty: 0, amount: 0};
    total.qty = quantity(total.qty + qty);
    total.amount += lineAmount(qty / physicalQuantity({...l, qty: 1}), l.price);
    totals.set(original.id, total);
  }
  // Enforce the latest published ceiling as well when a later amendment exists.
  const newest = (s.contracts || []).filter(x => x.key === r.key).sort((a, b) => b.version - a.version)[0];
  const ceilings = binding && newest.id !== r.id ? [r, newest] : [newest];
  for (const key of totals.keys())
    check(
      newest.lines.some(l => l.id === key),
      '合同行已被后续补充协议移除，请核对变更影响'
    );
  for (const ceiling of ceilings)
    for (const l of contractBalances(s, ceiling, {excludeOrder: d.id})) {
      const total = totals.get(l.id);
      if (!total) continue;
      if (ceiling.control !== '金额') check(total.qty <= l.remainingQty, '订单累计数量超过合同剩余可执行量');
      if (ceiling.control !== '数量') check(total.amount <= l.remainingAmount, '订单累计金额超过合同剩余可执行额度');
    }
  if (binding) {
    d.contractRef = {source: r.id, key: r.key, version: r.version, org: r.org};
    d.contractTerms = copy(r.terms);
    d.approvedContractOrder = orderContent(d);
  }
}
export function rebindControlledOrder(s, d) {
  if (!d.fields['合同版本']) return;
  check(d.contractRef?.source === d.fields['合同版本'], '受控变更必须保留原签署版本');
  d.approvedContractOrder = orderContent(d);
  validateOrderContract(s, d);
}
export function contractAction(state, action, payload, user) {
  const s = copy(state),
    r = contractRecord(s, payload.contract || payload.id);
  user = requireAccess(
    s,
    user,
    {
      amend: 'create',
      stop: 'create',
      approveStop: 'approve',
      rejectStop: 'approve',
      withdrawStop: 'save',
      executeStop: 'execute'
    }[action] || 'execute',
    r,
    'CTR'
  );
  if (action === 'amend') {
    check(user.role === '经办员', '需要合同经办权限');
    validDate(payload.date);
    check(payload.reason?.trim(), '请填写补充协议变更依据');
    const original = s.docs[r.id];
    check(original, '原合同单据不存在');
    const id = 'CTR-202609-' + String(Object.values(s.docs).filter(d => d.code === 'CTR').length + 1).padStart(4, '0');
    check(!s.docs[id], '合同单号冲突，请核对记录');
    const d = {
      ...copy(original),
      id,
      date: payload.date,
      owner: user.name,
      maker: user.id,
      version: 1,
      status: '草稿',
      approval: '未提交',
      execution: '未执行',
      contractPrevious: r.id,
      fields: {
        ...copy(original.snapshot.fields),
        生效日期: payload.effective || payload.date,
        变更依据: payload.reason,
        本方签署日期: '',
        对方签署日期: '',
        签署证据: ''
      },
      lines: copy(r.lines),
      attachments: [],
      source: r.id,
      sourceLines: [],
      events: [],
      exception: null,
      operationFailure: null
    };
    for (const key of [
      'snapshot',
      'contractApproval',
      'contractVersion',
      'approvalPlan',
      'reviewer',
      'reviewNote',
      'result',
      'partnerTradeReferences',
      'partnerTradePreview'
    ])
      delete d[key];
    d.partnerTradeContractVersion = 1;
    d.createdAt = new Date().toISOString();
    s.docs[id] = d;
    markPartnerTradeContract(s, d, user);
    audit(s, id, user, '起草补充协议', r.id + '；' + payload.reason);
    s.revision++;
    return {s, id};
  }

  if (action === 'stop') {
    check(user.role === '经办员', '需要合同经办权限');
    validDate(payload.date);
    check(payload.reason?.trim(), '请填写合同终止依据');
    check(
      !(s.contractStops || []).some(x => x.key === r.key && ['待审核', '已批准', '已执行'].includes(x.status)),
      '已有合同终止记录，请继续办理原申请'
    );
    check(payload.date >= r.effective, '终止日期不能早于合同生效日');
    const id = 'CTR-STOP-' + String(s.contractStops.length + 1).padStart(4, '0');
    s.contractStops.push({
      id,
      source: r.id,
      key: r.key,
      org: r.org,
      date: payload.date,
      reason: payload.reason,
      status: '待审核',
      maker: user.id
    });
  } else {
    const stop = s.contractStops.find(x => x.id === payload.request && x.key === r.key);
    check(stop, '终止申请不存在');
    const content = () =>
      JSON.stringify({
        source: stop.source,
        key: stop.key,
        org: stop.org,
        date: stop.date,
        reason: stop.reason,
        maker: stop.maker
      });
    check(stop.org === r.org, '终止申请组织与合同不一致');
    if (action === 'approveStop' || action === 'rejectStop') {
      check(user.role === '审核员' && user.id !== stop.maker, '需要独立合同审核人');
      check(stop.status === '待审核', '终止申请不在待审核状态');
      if (action === 'rejectStop') check(payload.reason?.trim(), '请填写驳回原因');
      stop.status = action === 'approveStop' ? '已批准' : '已退回';
      stop.reviewer = user.id;
      stop.reviewNote = payload.reason || '审核通过';
      stop.snapshot = content();
    } else if (action === 'withdrawStop') {
      check(user.id === stop.maker && user.role === '经办员', '仅原申请人可撤回');
      check(['待审核', '已批准'].includes(stop.status), '该终止申请不能撤回');
      check(payload.reason?.trim(), '请填写撤回依据');
      stop.status = '已撤回';
      stop.withdrawReason = payload.reason;
    } else if (action === 'executeStop') {
      check(user.role === '执行员', '需要合同终止执行权限');
      if (stop.status === '已执行') return {s};
      check(stop.status === '已批准', '终止申请尚未批准');
      notApprover(stop.reviewer, user);
      check(stop.snapshot === content(), '终止批准内容已改变');
      stop.status = '已执行';
      stop.executor = user.id;
      stop.openOrders = contractOrders(s, r.key)
        .filter(committed)
        .map(d => d.id);
    } else throw Error('不支持的合同操作');
  }
  clearOperationFailure(s.docs[r.id]);
  audit(
    s,
    r.id,
    user,
    {
      stop: '申请终止合同',
      approveStop: '批准终止合同',
      rejectStop: '驳回合同终止',
      withdrawStop: '撤回合同终止',
      executeStop: '执行合同终止'
    }[action],
    payload.reason || payload.request
  );
  s.revision++;
  return {s};
}
