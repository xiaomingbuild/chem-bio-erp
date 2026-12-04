import {requireAccess} from './authorization.mjs';
import {
  copy,
  requireThat as check,
  quantity,
  cents,
  lineAmount,
  allocate,
  divideRounded,
  scaled,
  nextId,
  periodOf,
  journal,
  audit,
  assertPeriod,
  validDate
} from './core.mjs';
import {initializeDomain} from './configuration.mjs';
import {physicalQuantity, ruleAt} from './configuration-rules.mjs';
import {openingWorkPosition} from './opening-receipts.mjs';
import {adjustOrderMaterial} from './production.mjs';
import {releaseInspection} from './quality.mjs';
import {stockSnapshot, recordStockChanges, assertStockValuationPeriod, assertStockValuationDate} from './inventory.mjs';
import {
  capturePartnerReference,
  copyPartnerReference,
  sameCustomerRestriction,
  samePartnerReference
} from './partner-identity.mjs';
import {reconcilePurchaseBudget} from './budget.mjs';
import {receiptLineSettlementQuantity, requireMeasurementReviewed} from './receipt-measurement.mjs';
import {enterpriseParameter} from './enterprise-parameters.mjs';

const sum = (rows, key) => rows.reduce((n, r) => n + Number(r[key] || 0), 0);
const isOpeningReceipt = d => !!d?.opening && d.code !== 'RCV';
const effectiveMatchQty = (s, match) =>
  quantity(
    match.qty -
      sum(
        (s.purchaseCredits || []).filter(credit => credit.match === match.id),
        'qty'
      )
  );
export function cumulativeShare(total, whole, before, take) {
  const q = BigInt(scaled(whole, 6));
  check(q > 0n, '来源数量须大于零');
  return (
    divideRounded(BigInt(total) * BigInt(scaled(quantity(before + take), 6)), q) -
    divideRounded(BigInt(total) * BigInt(scaled(before, 6)), q)
  );
}
export function purchaseReceiptRows(s) {
  return [
    ...Object.values(s.docs).filter(
      d => d.code === 'RCV' && d.status === '已完成' && (!d.fields.货权 || d.fields.货权 === '本法人')
    ),
    ...(s.openingReceipts || [])
  ].flatMap(d =>
    d.lines.map(l => {
      const opening = isOpeningReceipt(d);
      const matches = s.invoiceMatches.filter(m => m.receipt === d.id && m.receiptLine === l.id && !m.reversed);
      const credits = (s.purchaseCredits || []).filter(c => c.receipt === d.id && c.receiptLine === l.id),
        returns = (s.purchaseReturns || []).filter(r => r.receipt === d.id && r.receiptLine === l.id);
      const total = physicalQuantity(l),
        matched = quantity(matches.reduce((n, match) => n + effectiveMatchQty(s, match), 0)),
        returned = quantity(sum(returns, 'qty'));
      // WP-FIX F7a R1 (PUR-06): the invoice-match balance is the settlement quantity (stock stays at the received quantity).
      const settled = opening ? total : receiptLineSettlementQuantity(d, l);
      return {
        id: d.id + ':' + l.id,
        receipt: d.id,
        line: l.id,
        item: l.item,
        batch: l.batch,
        unit: l.unit,
        qty: total,
        matched,
        returned,
        remaining: quantity(settled - matched - returned),
        supplier: d.fields['供应商'],
        partnerId: d.partnerId,
        partnerRole: d.partnerRole,
        partnerRoleVersion: d.partnerRoleVersion,
        partnerNameSnapshot: d.partnerNameSnapshot,
        creditCodeSnapshot: d.creditCodeSnapshot,
        partnerReference: d.partnerReference,
        date: d.date,
        price: l.price,
        provisional: l.receiptValue ?? lineAmount(l.qty, l.price, d.fields['汇率'] || 1),
        openValue:
          (l.receiptValue ?? lineAmount(l.qty, l.price, d.fields['汇率'] || 1)) -
          sum(matches, 'provisional') +
          sum(credits, 'provisional') -
          sum(returns, 'provisional'),
        quality: s.batches.find(b => b.id === l.batch)?.quality,
        org: d.org,
        currency: d.fields['币种'] || 'CNY',
        opening,
        legacyKey: d.legacyKey,
        source: d.source,
        returnable: opening
          ? l.openingWorkQty
            ? openingWorkPosition(s, l, returned).returnedPool
            : Math.max(0, quantity(l.openingStockQty - returned))
          : undefined,
        destinationKind: l.destinationKind,
        order: l.order,
        materialLot: l.materialLot
      };
    })
  );
}
export const purchaseReceipt = (s, id) => s.docs[id] || (s.openingReceipts || []).find(r => r.id === id);
function invoiceTolerance(s, invoice, date) {
  const rule = ruleAt(s, 'invoiceTolerance', 'default', date, invoice.org);
  return {rule, net: Number(rule?.content?.netCents || 0), tax: Number(rule?.content?.taxCents || 0)};
}
export function validateInvoiceLineIds(lines) {
  const seen = new Set();
  for (const [index, line] of lines.entries()) {
    const id = String(line.id ?? '').trim();
    check(id && id === line.id, `第${index + 1}行发票行号不能为空或包含首尾空格`);
    check(!seen.has(id), `发票行号重复：${id}`);
    seen.add(id);
  }
}
const scopeItems = value =>
  String(value || '')
    .split(/[、,，;；|/]/)
    .map(item => item.trim())
    .filter(Boolean);
export function validateSupplierQualification(s, order) {
  check(order?.code === 'PO', '采购资格校验仅适用于采购订单');
  const supplier = String(order.fields['供应商'] || '').trim();
  check(supplier, '采购订单缺少供应商');
  const candidates = (s.published || [])
    .filter(
      row =>
        row.code === 'SUP' &&
        row.status === '有效' &&
        row.org === order.org &&
        samePartnerReference(row, order, {leftName: row.fields['供应商'], rightName: supplier})
    )
    .map(row => ({row, doc: s.docs[row.source]}))
    .filter(({doc}) => doc?.code === 'SUP' && doc.status === '已完成' && doc.date <= order.date)
    .sort((a, b) => b.doc.date.localeCompare(a.doc.date) || b.doc.id.localeCompare(a.doc.id));
  const latest = candidates[0];
  check(latest, '供应商尚未完成当前组织的准入评审，不能提交采购订单');
  const {row, doc} = latest,
    expiry = String(row.fields['证照有效期'] || '');
  const validExpiry = (() => {
    try {
      return validDate(expiry) === expiry;
    } catch {
      return false;
    }
  })();
  check(validExpiry && expiry >= order.date, '供应商证照在采购订单日期已失效或日期无效');
  check(
    String(row.fields['样品报告'] || '').trim() && String(row.fields['评价依据'] || '').trim(),
    '供应商准入缺少样品或评审证据'
  );
  for (const line of order.lines) {
    const qualified = (row.lines || []).some(
      item => String(item.valid || '') >= order.date && scopeItems(item.scope).includes(line.item)
    );
    check(qualified, `供应商 ${supplier} 未在 ${order.date} 获准供应 ${line.item}`);
  }
  return {supplier, qualification: doc.id, expires: expiry};
}
export function settlementQualityRows(s, settlement) {
  const receipt = s.docs[settlement?.fields?.['收货单']];
  if (receipt?.code !== 'RCV') return [];
  return receipt.lines.map(line => {
    const batch = s.batches.find(row => row.id === line.batch);
    const settlementLine = (settlement.lines || []).find(row => (row.receiptLine || row.id) === line.id);
    const concession = settlementLine?.qualityDisposition ? s.docs[settlementLine.qualityDisposition] : null;
    const inspection =
      (concession && s.docs[concession.purchaseInspectionSource || concession.source]) ||
      Object.values(s.docs).find(
        row =>
          row.code === 'QC' &&
          row.source === receipt.id &&
          (row.fields['批次'] === line.batch ||
            (batch?.arrival && row.preUnloadArrival === batch.arrival && row.fields['批次'] === batch.arrival)) &&
          row.org === receipt.org &&
          row.status === '已完成' &&
          row.quality === '合格待放行'
      );
    const release =
      inspection &&
      Object.values(s.docs).find(
        row =>
          row.code === 'REL' &&
          row.source === inspection.id &&
          row.fields['检验版本'] === inspection.id &&
          row.fields['批次'] === line.batch &&
          row.org === receipt.org &&
          row.status === '已完成' &&
          row.quality === '已放行'
      );
    const quality =
      concession?.status === '已完成'
        ? (s.genealogy || []).some(event => event.source === concession.id && event.from === line.batch)
          ? '让步拆分放行'
          : '让步放行'
        : batch?.quality || '未找到批次';
    return {
      receipt: receipt.id,
      line: line.id,
      item: line.item,
      batch: line.batch,
      qty: physicalQuantity(line),
      settlementQty: settlementLine ? physicalQuantity(settlementLine, s, settlement.date, settlement.org) : 0,
      quality,
      inspection: inspection?.id || '',
      release: release?.id || '',
      qualityDisposition: concession?.id || ''
    };
  });
}
// Availability follows receipt-line identities; the current settlement owns its
// reservation, and its generated AP is not counted a second time.
export function settlementReceiptRows(s, settlement) {
  const receipt = s.docs[settlement.fields['收货单']];
  if (receipt?.code !== 'RCV') return [];
  const docs = Object.values(s.docs),
    others = docs.filter(
      d =>
        d.code === 'SET' &&
        d.id !== settlement.id &&
        d.fields['收货单'] === receipt.id &&
        ['待审核', '已批准', '已完成'].includes(d.status)
    );
  const matched = (line, document) =>
    (s.invoiceMatches || [])
      .filter(
        m =>
          !m.reversed &&
          m.receipt === receipt.id &&
          m.receiptLine === line &&
          (!document || (s.invoices || []).find(i => i.id === m.invoice)?.source === document)
      )
      .reduce((n, match) => n + effectiveMatchQty(s, match), 0);
  return receipt.lines.map(line => {
    const actual = receiptLineSettlementQuantity(receipt, line),
      returned = sum(
        (s.purchaseReturns || []).filter(r => r.receipt === receipt.id && r.receiptLine === line.id),
        'qty'
      ); // WP-FIX F7a R1 (PUR-06): settlement quantity
    const posted = matched(line.id);
    let reserved = 0;
    for (const other of others) {
      const allocated = sum(
        other.lines.filter(l => (l.receiptLine || l.id) === line.id).map(l => ({...l, qty: physicalQuantity(l)})),
        'qty'
      );
      // An invoice belongs to a settlement version by derivation or by citing it (结算版本), e.g. an invoice document entered separately.
      const invoiced = docs
        .filter(d => d.code === 'AP' && (d.source === other.id || d.fields?.['结算版本'] === other.id))
        .reduce((n, d) => n + matched(line.id, d.id), 0);
      reserved += Math.max(0, allocated - invoiced);
    }
    // WP-FIX F6 R1 (PUR-13, U32): an invoice of a superseded settlement version (已替代) reserves nothing beyond what it
    // still matches — the revision required its payable to be red-credited first and withdrew its drafts, and a later
    // match against a superseded version is refused (linkedSettlementAllowance).
    const superseded = id => s.docs[id]?.code === 'SET' && s.docs[id].status === '已替代';
    for (const invoice of docs.filter(
      d =>
        d.code === 'AP' &&
        d.status !== '已取消' &&
        d.source !== settlement.id &&
        d.fields?.['结算版本'] !== settlement.id &&
        !others.some(other => other.id === d.source || other.id === d.fields?.['结算版本']) &&
        !superseded(d.source) &&
        !superseded(d.fields?.['结算版本'])
    )) {
      const allocated = sum(
        invoice.lines
          .filter(
            l =>
              (l.source || invoice.fields['实收单']) === receipt.id &&
              (l.receiptLine || l.sourceLine || l.id) === line.id
          )
          .map(l => ({...l, qty: physicalQuantity(l)})),
        'qty'
      );
      reserved += Math.max(0, allocated - matched(line.id, invoice.id));
    }
    return {
      line: line.id,
      qty: actual,
      matched: quantity(posted),
      returned: quantity(returned),
      reserved: quantity(reserved),
      available: quantity(actual - returned - posted - reserved)
    };
  });
}
const settlementHasHeaderDeduction = settlement =>
  Number(settlement?.fields?.['合同扣减'] || 0) > 0 || Number(settlement?.fields?.['让步扣减'] || 0) > 0;
function settlementLineDeductions(settlement) {
  const rows = (settlement.lines || []).map(line => {
    const basis = lineAmount(line.qty, line.price, settlement.fields['汇率'] || 1),
      lineDeduction = cents(line.adjust || 0);
    return {lineDeduction, net: basis - lineDeduction};
  });
  const contract = cents(settlement.fields['合同扣减'] || 0),
    concession = cents(settlement.fields['让步扣减'] || 0);
  const headerDeduction = contract > 0 && concession > 0 ? Math.max(contract, concession) : contract + concession;
  const shares = headerDeduction
    ? allocate(
        headerDeduction,
        rows.map(row => row.net)
      )
    : rows.map(() => 0);
  return rows.map((row, index) => row.lineDeduction + shares[index]);
}
function settlementDeductionScope(s, settlement, row) {
  const line = row.line,
    receipt = s.docs[settlement.fields['收货单']],
    quality = settlementQualityRows(s, settlement).find(item => item.line === row.source.id);
  const indicator = String(line.deductionIndicator || '').trim(),
    termsVersion = String(line.termsVersion || '').trim(),
    reason = String(line.deductionReason || '').trim();
  check(indicator, '质量扣减须逐行填写扣减指标');
  check(termsVersion, '质量扣减须逐行填写质价条款版本');
  check(reason, '质量扣减须逐行填写扣减摘要');
  const start = quantity(line.deductionStart),
    qty = quantity(line.deductionQty),
    end = quantity(start + qty),
    sourceQty = physicalQuantity(row.source);
  check(start >= 0 && qty > 0, '质量扣减的受影响范围起点不能为负，受影响数量须大于零');
  check(qty <= row.qty, '质量扣减的受影响数量不能超过本行结算数量');
  check(end <= sourceQty, '质量扣减的受影响范围不能超过原实收行数量');
  const inspection = s.docs[quality?.inspection],
    disposition = s.docs[quality?.qualityDisposition],
    qualitySource = disposition?.id || inspection?.id;
  check(qualitySource, '质量扣减缺少对应的检验或质量处置来源');
  check(inspection?.code === 'QC', '质量扣减缺少对应的来源检验报告');
  const indicators = new Set(
    (inspection?.lines || [])
      .flatMap(item => [String(item.id || '').trim(), String(item.item || '').trim()])
      .filter(Boolean)
  );
  check(indicators.has(indicator), `扣减指标 ${indicator} 不在来源检验 ${inspection?.id || '—'} 中`);
  const identity = [receipt.id, row.source.id, qualitySource, indicator].join('|');
  return {
    receipt: receipt.id,
    receiptLine: row.source.id,
    inspection: inspection.id,
    qualityDisposition: disposition?.id || '',
    qualitySource,
    indicator,
    start,
    qty,
    end,
    termsVersion,
    reason,
    identity,
    key: [identity, termsVersion, start, end].join('|')
  };
}
function validateSettlementDeductionScopes(s, settlement, rows) {
  const current = rows.filter(row => row.deduction > 0).map(row => settlementDeductionScope(s, settlement, row));
  if (!current.length) return current;
  const active = Object.values(s.docs).filter(
    other =>
      other.code === 'SET' &&
      other.id !== settlement.id &&
      other.fields['收货单'] === settlement.fields['收货单'] &&
      ['待审核', '已批准', '已完成'].includes(other.status)
  );
  for (const other of active) {
    const receipt = s.docs[other.fields['收货单']];
    const deductions =
      settlementHasHeaderDeduction(other) || (other.lines || []).some(line => Number(line.adjust || 0) > 0)
        ? settlementLineDeductions(other)
        : (other.lines || []).map(() => 0);
    for (const [index, line] of (other.lines || []).entries()) {
      if (deductions[index] <= 0) continue;
      const source = receipt?.lines?.find(item => item.id === (line.receiptLine || line.id));
      check(source, '已有质量扣减引用的实收行已不存在');
      const shell = {line, source, qty: physicalQuantity(line)};
      let prior;
      try {
        prior = settlementDeductionScope(s, other, shell);
      } catch (error) {
        throw new Error(`已有结算 ${other.id} 的质量扣减缺少可复核来源范围：${error.message}`);
      }
      for (const scope of current) {
        if (scope.identity !== prior.identity) continue;
        check(
          scope.start >= prior.end || prior.start >= scope.end,
          `质量扣减来源范围与 ${other.id} 重叠；同一检验/处置、指标及受影响数量不能重复扣减`
        );
      }
    }
  }
  return current;
}
// WP-FIX PUR-16 (v1.0 §6.1 QS-01, Q08): when a quality-price rule is published for the line's material and deduction
// indicator (configuration qualityPriceTerms, key 物料:指标), the line deduction is computed from the indicator's
// inspection result: the tier the value falls in × the affected quantity. A rule awaiting enterprise confirmation stops
// the settlement; without a rule the deduction stays an entered amount reviewed by finance (the earlier behaviour).
function qualityPriceDeduction(s, settlement, line, source) {
  const indicator = String(line.deductionIndicator || '').trim();
  if (!indicator) return null;
  const found = enterpriseParameter(
    s,
    'qualityPriceTerms',
    `${line.item}:${indicator}`,
    settlement.date,
    settlement.org
  );
  if (!found) return null;
  const pending = found.pending || (found.content.tiers || []).some(tier => tier.deduction === '待企业确认');
  check(
    !pending,
    `质价扣款规则待企业确认（Q08）：${line.item} ${indicator}（配置 ${(found.record || found.rule).id}），不能按规则计算扣款`
  );
  const quality = settlementQualityRows(s, settlement).find(row => row.line === source.id),
    inspection = s.docs[quality?.inspection];
  const result = (inspection?.lines || []).find(row =>
    [String(row.id || '').trim(), String(row.item || '').trim()].includes(indicator)
  );
  const value = Number(result?.result);
  check(Number.isFinite(value), `质价扣款指标 ${indicator} 没有可用的检验值`);
  const contains = tier =>
    tier.boundary === '含上限不含下限'
      ? value > Number(tier.low) && value <= Number(tier.high)
      : value >= Number(tier.low) && value < Number(tier.high);
  const tier = found.content.tiers.find(contains),
    qty = quantity(line.deductionQty || 0);
  return {
    amount: tier ? lineAmount(qty, Number(tier.deduction), settlement.fields['汇率'] || 1) : 0,
    indicator,
    value,
    tier,
    qty,
    rule: found.rule.id,
    version: found.rule.version
  };
}
// The failed indicator of the concession a settlement line cites, when the line's own deduction prices that indicator.
function concessionDefect(s, line) {
  const disposition = s.docs[line.qualityDisposition];
  if (disposition?.code !== 'MRB' || disposition.status !== '已完成' || disposition.fields?.['处置方式'] !== '让步')
    return null;
  const inspection = s.docs[disposition.purchaseInspectionSource || disposition.source];
  const failed = (inspection?.lines || []).filter(item => {
    const result = Number(item.result),
      low = Number(item.low),
      high = Number(item.high);
    return (
      Number.isFinite(result) && ((Number.isFinite(low) && result < low) || (Number.isFinite(high) && result > high))
    );
  });
  const indicator = String(line.deductionIndicator || '').trim();
  return failed.length === 1 &&
    indicator &&
    [String(failed[0].id || '').trim(), String(failed[0].item || '').trim()].includes(indicator)
    ? indicator
    : null;
}
export function settlementPricing(s, settlement) {
  const receipt = s.docs[settlement.fields['收货单']];
  check(receipt?.code === 'RCV' && receipt.status === '已完成', '采购结算须引用已完成实收单');
  requireMeasurementReviewed(receipt); // WP-FIX PUR-06
  check(receipt.org === settlement.org, '结算与实收单组织不一致');
  check(!settlement.source || settlement.source === receipt.id, '结算来源与实收单不一致');
  check(
    (settlement.fields['币种'] || 'CNY') === (receipt.fields['币种'] || 'CNY') &&
      Number(settlement.fields['汇率'] || 1) === Number(receipt.fields['汇率'] || 1),
    '结算币种及汇率须与原实收一致'
  );
  const availability = settlementReceiptRows(s, settlement),
    seen = new Set();
  check(settlement.lines.length > 0, '请添加结算明细');
  validateInvoiceLineIds(settlement.lines);
  const rows = settlement.lines.map(line => {
    const key = line.receiptLine || line.id,
      source = receipt.lines.find(l => l.id === key);
    check(
      source && line.item === source.item && (!line.batch || line.batch === source.batch),
      '结算明细须对应原实收行、物料及批次'
    );
    check((line.unit || 'kg') === (source.unit || 'kg'), '结算计价单位须与原实收一致');
    check(!seen.has(key), '同一实收行不能在结算单内重复扣减');
    seen.add(key);
    const qty = physicalQuantity(line),
      available = availability.find(r => r.line === key).available;
    check(qty > 0 && qty <= available, `实收行 ${key} 结算数量超过可用余额 ${available} kg 或不大于零`);
    const price = Number(line.price);
    check(line.price !== '' && Number.isFinite(price) && price >= 0, '结算单价须为有效非负数');
    const basis = lineAmount(line.qty, line.price, settlement.fields['汇率'] || 1),
      deduction = cents(line.adjust || 0);
    check(deduction >= 0 && deduction <= basis, '行质量扣减不能为负或超过该行结算金额');
    const rule = qualityPriceDeduction(s, settlement, line, source);
    if (rule)
      check(
        deduction === rule.amount,
        `质价扣款须按检验值与规则计算：应扣 ${rule.amount / 100} 元（指标 ${rule.indicator} 检验值 ${rule.value}，${rule.tier ? `区间 ${rule.tier.low}–${rule.tier.high} 每 kg ${rule.tier.deduction} 元` : '不在任何扣款区间'}，受影响 ${rule.qty} kg，规则 ${rule.rule} V${rule.version}）`
      );
    return {line, source, qty, basis, lineDeduction: deduction, net: basis - deduction};
  });
  const contract = cents(settlement.fields['合同扣减'] || 0),
    concession = cents(settlement.fields['让步扣减'] || 0);
  check(contract >= 0 && concession >= 0, '合同及让步扣减不能为负数');
  let headerDeduction = contract + concession;
  if (contract > 0 && concession > 0) {
    check(rows.length === 1, '合同质价扣减与让步折让同时登记时，须先按同一来源行分别结算，不能跨行猜测扣减归属');
    const line = rows[0].line,
      disposition = s.docs[line.qualityDisposition];
    check(
      disposition?.code === 'MRB' && disposition.status === '已完成',
      '合同质价扣减与让步折让同时登记时，须引用同一已完成的采购质量处置'
    );
    const inspection = s.docs[disposition.purchaseInspectionSource || disposition.source];
    const failedIndicators = (inspection?.lines || []).filter(item => {
      const result = Number(item.result),
        low = Number(item.low),
        high = Number(item.high);
      return (
        Number.isFinite(result) && ((Number.isFinite(low) && result < low) || (Number.isFinite(high) && result > high))
      );
    });
    check(
      inspection?.code === 'QC' && failedIndicators.length === 1,
      '同一来源存在多个或无法识别的不合格指标；请明确逐指标扣减依据，系统不自动合并'
    );
    // Both amounts price the same defect on the same source quantity. They are
    // alternative valuations of that one deduction, not additive charges.
    headerDeduction = Math.max(contract, concession);
  }
  // WP-FIX PUR-13 (§6.1 QS-01, §14.4 U32): a line-level quality-price deduction and the concession allowance share one
  // mutual-exclusion key — receipt line, quality disposition, failed indicator. The concession only adds the
  // uncompensated net difference beyond what the contract terms already deducted for that same defect.
  if (concession > 0) {
    const compensated = rows.reduce(
      (sum, row) => sum + (row.lineDeduction > 0 && concessionDefect(s, row.line) ? row.lineDeduction : 0),
      0
    );
    if (compensated)
      headerDeduction = contract + Math.max(0, (contract > 0 ? headerDeduction - contract : concession) - compensated);
  }
  const subtotal = sum(rows, 'net'),
    deduction = headerDeduction;
  check(deduction <= subtotal, '扣减超过本次结算金额');
  const shares = deduction
    ? allocate(
        deduction,
        rows.map(r => r.net)
      )
    : rows.map(() => 0);
  rows.forEach((r, i) => {
    r.headerDeduction = shares[i];
    r.deduction = r.lineDeduction + shares[i];
    r.net -= shares[i];
    r.tax = lineAmount(r.net / 100, Number(r.source.tax || 0) / 100);
  });
  const scopes = validateSettlementDeductionScopes(s, settlement, rows);
  rows.forEach(row => {
    row.deductionScope = scopes.find(scope => scope.receiptLine === row.source.id) || null;
  });
  return {rows, net: subtotal - deduction, gross: sum(rows, 'net') + sum(rows, 'tax')};
}
export function validateSettlementQualityRelease(s, settlement) {
  check(settlement?.code === 'SET', '质量放行校验仅适用于采购结算');
  const receipt = s.docs[settlement.fields['收货单']];
  check(receipt?.code === 'RCV' && receipt.status === '已完成', '采购结算必须引用已完成的实收单');
  check(!settlement.date || settlement.date >= receipt.date, '结算日期不能早于实收日期');
  const qualityReviewers = new Set();
  const selected = new Set(settlement.lines.map(line => line.receiptLine || line.id));
  const rows = settlementQualityRows(s, settlement).filter(row => selected.has(row.line));
  const isConcession = settlement.fields['处置方式'] === '让步';
  check(isConcession || settlement.fields['处置方式'] === '正常结算', '请选择实际结算方式');
  for (const line of receipt.lines.filter(line => selected.has(line.id))) {
    const batch = s.batches.find(row => row.id === line.batch);
    check(!batch.originReceipt || batch.originReceipt === receipt.id, '实收批次来源与结算引用的实收单不一致');
    check(!batch.originLine || batch.originLine === line.id, '实收批次来源行与结算实收行不一致');
    const row = rows.find(row => row.line === line.id),
      settlementLine = settlement.lines.find(item => (item.receiptLine || item.id) === line.id);
    if (!isConcession && batch?.qualityReviewedAt)
      check(
        !settlement.date || settlement.date >= batch.qualityReviewedAt,
        '结算日期不能早于该批质量放行日期：' +
          batch.id +
          '（放行日期 ' +
          batch.qualityReviewedAt +
          '），请将结算业务日期调整为放行日或之后'
      );
    if (isConcession) {
      const disposition = s.docs[settlementLine?.qualityDisposition];
      check(disposition?.code === 'MRB' && disposition.status === '已完成', '让步结算须引用已完成的采购质量处置单');
      check(batch, '实收行关联批次不存在');
      const qc = s.docs[disposition.purchaseInspectionSource || disposition.source];
      check(
        qc?.code === 'QC' &&
          qc.status === '已完成' &&
          qc.quality === '不合格' &&
          qc.source === receipt.id &&
          qc.fields['批次'] === line.batch &&
          qc.org === receipt.org,
        '质量处置单与本次实收行的不合格检验来源不一致'
      );
      check(
        disposition.source === qc.id &&
          disposition.purchaseInspectionSource === qc.id &&
          disposition.fields['检验版本'] === qc.id &&
          disposition.fields['批次'] === line.batch &&
          disposition.org === receipt.org,
        '质量处置单的原检验或批次来源已变化'
      );
      const reviewedFields = [
        '批次',
        '检验版本',
        '处置数量',
        '处置方式',
        '限定客户',
        '原因',
        '风险依据',
        '让步安全结论'
      ];
      check(
        disposition.snapshot?.date === disposition.date &&
          reviewedFields.every(key => disposition.fields[key] === disposition.snapshot.fields[key]),
        '已执行质量处置不含一致的送审版本'
      );
      const lineFacts = lines =>
        (lines || []).map(item => [item.id, item.batch, quantity(item.qty), item.method || '', item.reason || '']);
      check(
        JSON.stringify(lineFacts(disposition.lines)) === JSON.stringify(lineFacts(disposition.snapshot.lines)) &&
          quantity(sum(disposition.lines, 'qty')) === quantity(disposition.fields['处置数量']),
        '采购让步明细已偏离批准数量或处置方案'
      );
      check(
        disposition.fields['处置方式'] === '让步' &&
          disposition.fields['让步安全结论'] === '不涉及禁售安全问题' &&
          String(disposition.fields['原因'] || '').trim() &&
          String(disposition.fields['风险依据'] || '').trim() &&
          String(disposition.fields['限定客户'] || '').trim(),
        '采购让步缺少安全结论、范围或风险依据'
      );
      check(settlement.date >= disposition.date && settlement.date >= qc.date, '结算日期不能早于原检验或质量处置');
      const output = (s.genealogy || []).filter(event => event.source === disposition.id && event.from === line.batch);
      let releasedQty = 0;
      if (output.length) {
        for (const event of output) {
          const child = s.batches.find(item => item.id === event.to);
          check(
            child?.quality === '让步放行' &&
              sameCustomerRestriction(child, disposition, {
                leftName: child?.customer,
                rightName: disposition.fields['限定客户']
              }),
            '让步拆分批次已改变质量状态或客户范围'
          );
          releasedQty += Number(event.qty || 0);
        }
      } else {
        check(
          batch?.quality === '让步放行' &&
            sameCustomerRestriction(batch, disposition, {
              leftName: batch?.customer,
              rightName: disposition.fields['限定客户']
            }),
          '原批次未按已批准让步范围放行'
        );
        releasedQty = Number(disposition.fields['处置数量']);
      }
      check(quantity(releasedQty) === quantity(disposition.fields['处置数量']), '让步放行批次与处置数量不一致');
      const reserved = Object.values(s.docs)
        .filter(
          other =>
            other.code === 'SET' &&
            other.id !== settlement.id &&
            other.fields['收货单'] === receipt.id &&
            ['待审核', '已批准', '已完成'].includes(other.status)
        )
        .flatMap(other => other.lines.map(item => ({other, item})))
        .filter(({item}) => item.qualityDisposition === disposition.id)
        .reduce((total, {other, item}) => total + physicalQuantity(item, s, other.date, other.org), 0);
      check(
        physicalQuantity(settlementLine, s, settlement.date, settlement.org) <= quantity(releasedQty - reserved),
        `质量处置 ${disposition.id} 的未结算让步数量不足`
      );
      check(
        sameCustomerRestriction(disposition, settlement, {
          leftName: disposition.fields['限定客户'],
          rightName: settlement.fields['限定客户']
        }),
        '结算限定客户须与已批准质量处置范围一致'
      );
      const reviewers = (disposition.approvalPlan?.approvals || [])
        .filter(approval => approval.role === '审核员')
        .map(approval => approval.user)
        .filter(id => id && id !== receipt.maker && id !== disposition.maker);
      check(reviewers.length > 0, '采购让步处置缺少独立质量审核记录');
      reviewers.forEach(id => qualityReviewers.add(id));
      row.qualityDisposition = disposition.id;
      row.quality = output.length ? '让步拆分放行' : '让步放行';
    } else {
      check(!settlementLine?.qualityDisposition, '正常结算不能混入采购让步处置来源');
      check(batch?.quality === '已放行', `批次 ${line.batch} 尚未完成独立质量放行，不能确认结算或生成应付`);
      const inspection = s.docs[row.inspection],
        release = s.docs[row.release];
      check(inspection && release, '缺少与本实收单及批次来源链完全对应的检验报告或质量放行单');
      releaseInspection(s, release, batch);
      const reviewers = (release.approvalPlan?.approvals || [])
        .filter(approval => approval.role === '审核员')
        .map(approval => approval.user)
        .filter(id => id && id !== receipt.maker && id !== release.maker);
      check(reviewers.length > 0, '质量放行缺少独立于采购经办人的审核记录');
      for (const reviewer of reviewers) qualityReviewers.add(reviewer);
    }
  }
  if (!isConcession)
    check(Number(settlement.fields['让步扣减'] || 0) === 0, '正常结算不能填写让步扣减，请核对质量处置及扣减依据');
  if (Number(settlement.fields['让步扣减'] || 0) > 0 || settlement.lines.some(line => Number(line.adjust || 0) > 0))
    check(String(settlement.fields['让步扣减依据'] || '').trim(), '质量扣减须填写可复核的金额依据');
  return {receipt, qualityReviewers, rows};
}
export function registerPurchaseInvoice(s, d) {
  const existing = s.invoices.find(i => i.source === d.id);
  if (existing) return existing;
  validateInvoiceLineIds(d.lines);
  const number = String(d.fields['发票号'] || '').trim(),
    supplier = d.fields['供应商'];
  check(number && supplier, '请填写发票号与供应商');
  capturePartnerReference(s, d);
  check(
    !s.invoices.some(
      i =>
        i.number === number &&
        samePartnerReference(i, d, {leftName: i.supplier, rightName: supplier}) &&
        i.org === d.org &&
        i.status !== '已作废'
    ),
    '该供应商发票已登记'
  );
  const exchange = Number(d.fields['汇率'] || 1);
  check(exchange > 0, '汇率须大于零');
  const lines = d.lines.map(l => {
    const qty = physicalQuantity(l, s, d.date, d.org);
    check(qty > 0, '发票数量须大于零');
    const net = lineAmount(l.qty, l.price, exchange) - cents(l.discount || 0);
    check(net >= 0, '折让超过发票行未税金额');
    const tax = lineAmount(net / 100, Number(l.tax || 0) / 100);
    return {
      id: l.id,
      item: l.item,
      qty,
      originalQty: Number(l.qty),
      unit: l.unit || 'kg',
      unitFactor: qty / Number(l.qty),
      unitRule: l.unitRule,
      price: Number(l.price),
      net,
      tax,
      gross: net + tax,
      matched: 0,
      matchedAmount: 0,
      source: l.source || d.fields['实收单'],
      receiptLine: l.receiptLine || l.sourceLine || l.id
    };
  });
  const total = sum(lines, 'gross'),
    declared = d.fields['发票金额'];
  check(total > 0, '发票金额须大于零');
  check(declared === '' || declared == null || cents(declared) === total, '发票金额与明细价税合计不一致');
  const invoice = {
    id: nextId(s, 'PI'),
    source: d.id,
    number,
    supplier,
    date: d.date,
    period: d.fields['期间'] || periodOf(d.date),
    org: d.org,
    currency: d.fields['币种'] || 'CNY',
    exchange,
    lines,
    total,
    matchedAmount: 0,
    status: '待匹配',
    version: 1
  };
  copyPartnerReference(d, invoice);
  s.invoices.push(invoice);
  return invoice;
}

// Follow remaining physical lots and known consumption destinations. Inventory
// transfers retain material provenance; production costs retain the work order.
function destinations(s, batchId, weight, period, seen = new Set(), valuationDate) {
  assertStockValuationPeriod(s, batchId, period);
  assertStockValuationDate(s, batchId, valuationDate);
  check(!seen.has(batchId), '库存来源存在循环关系');
  const path = new Set([...seen, batchId]);
  const b = s.batches.find(x => x.id === batchId);
  check(b, '价差来源批次不存在');
  const moves = s.moves.filter(m => m.batch === batchId && m.qty < 0);
  const processed = new Set();
  const parts =
    b.qty > 0
      ? [
          {
            kind: 'stock',
            id: b.id,
            weight: b.qty,
            account: b.account
              ? b.account.includes(' ')
                ? b.account
                : b.account === '1405'
                  ? '1405 库存商品'
                  : '1403 原材料'
              : b.item === '生物多糖A' || b.item === '生物多糖B'
                ? '1405 库存商品'
                : '1403 原材料'
          }
        ]
      : [];
  for (const m of moves) {
    // A completed purchase return extinguishes the receipt portion. Later
    // invoice variance belongs only to quantities still owned or consumed.
    if (m.type === '采购退货') continue;
    const children = s.genealogy.filter(
      e => e.from === batchId && e.source === m.document && s.batches.some(c => c.id === e.to)
    );
    if (children.length) {
      if (processed.has(m.document)) continue;
      processed.add(m.document);
      for (const child of children) parts.push(...destinations(s, child.to, child.qty, period, path, valuationDate));
      continue;
    }
    const d = s.docs[m.document];
    if (m.type === '生产发料') {
      if (processed.has(m.document)) continue;
      processed.add(m.document);
      const returnRows = (s.materialReturns || []).filter(
        row => row.issue === m.document && row.originBatch === batchId
      );
      for (const row of returnRows) parts.push(...destinations(s, row.batch, row.qty, period, path, valuationDate));
      const returned =
        returnRows.reduce((n, row) => n + row.qty, 0) +
        s.moves
          .filter(
            x => x.batch === batchId && (x.issue === m.document || x.document === m.document) && x.type === '生产退料'
          )
          .reduce((n, x) => n + x.qty, 0);
      const issued = -moves
        .filter(x => x.document === m.document && x.type === '生产发料')
        .reduce((n, x) => n + x.qty, 0);
      const net = quantity(issued - returned);
      if (net > 0)
        parts.push({
          kind: 'order',
          id: d?.fields['工单'],
          weight: net,
          account: '5001 生产成本',
          issue: m.document,
          batch: batchId
        });
    } else if (m.type === '其他领用') {
      const returned = (s.otherStock || []).filter(r => r.origin === m.document && r.status === '已执行');
      for (const r of returned) parts.push(...destinations(s, r.returnBatch, r.qty, period, path, valuationDate));
      const used = quantity(-m.qty - returned.reduce((n, r) => n + r.qty, 0));
      if (used > 0) parts.push({kind: 'expense', id: m.document, weight: used, account: '6602 管理费用'});
    } else if (m.type === '销售出库') {
      if (processed.has(m.document)) continue;
      processed.add(m.document);
      const shipped = quantity(
        -moves.filter(x => x.document === m.document && x.type === '销售出库').reduce((n, x) => n + x.qty, 0)
      );
      const returnedRows = (s.salesReturnLines || []).filter(
        r =>
          r.shipment === m.document &&
          (r.originalBatch === batchId || d?.lines?.find(l => l.id === r.sourceLine)?.batch === batchId)
      );
      const returned = quantity(sum(returnedRows, 'qty'));
      check(returned <= shipped, '销售退回数量超过原批出库数量');
      for (const row of returnedRows) parts.push(...destinations(s, row.batch, row.qty, period, path, valuationDate));
      const sold = quantity(shipped - returned);
      if (sold > 0) parts.push({kind: 'expense', id: m.document, weight: sold, account: '6401 主营业务成本'});
    } else parts.push({kind: 'expense', id: m.document, weight: -m.qty, account: '6602 管理费用'});
  }
  const total = sum(parts, 'weight');
  if (
    !total &&
    (s.purchaseReturns || []).some(r => r.batch === batchId || r.batches?.some(entry => entry.batch === batchId))
  )
    return [];
  check(total > 0, '找不到价差承接去向');
  return parts.map(p => ({...p, weight: (p.weight / total) * weight}));
}
export function adjustReceiptValue(s, {receipt, receiptLine, delta, source, period, date}) {
  if (!delta) return [];
  const before = stockSnapshot(s);
  const d = purchaseReceipt(s, receipt),
    line = d?.lines.find(l => l.id === receiptLine);
  check(line, '价差没有有效实收行');
  let dest;
  if (isOpeningReceipt(d) && line.openingWorkQty) {
    const returned = sum(
        (s.purchaseReturns || []).filter(r => r.receipt === receipt && r.receiptLine === receiptLine),
        'qty'
      ),
      position = openingWorkPosition(s, line, returned);
    const returnRows = (s.materialReturns || []).filter(
      row => row.materialLot === line.materialLot && row.originBatch === line.batch
    );
    const activeReturnRows = returnRows
      .map(row => ({
        row,
        remaining: quantity(
          row.qty -
            sum(
              (s.purchaseReturns || [])
                .flatMap(entry => entry.batches || [{batch: entry.batch, qty: entry.qty}])
                .filter(entry => entry.batch === row.batch),
              'qty'
            )
        )
      }))
      .filter(row => row.remaining > 0);
    const returnWeight = sum(activeReturnRows, 'remaining');
    check(
      !position.returnedPool || returnWeight >= position.returnedPool || !returnRows.length,
      '期初退料批次的剩余数量不足以承接价差'
    );
    const returnedDestinations = position.returnedPool
      ? returnRows.length
        ? activeReturnRows.flatMap(({row, remaining}) =>
            destinations(s, row.batch, (position.returnedPool * remaining) / returnWeight, period, new Set(), date)
          )
        : destinations(s, line.batch, position.returnedPool, period, new Set(), date)
      : [];
    dest = [
      ...(position.inOrder
        ? [
            {
              kind: 'order',
              id: line.order,
              batch: line.batch,
              materialLot: line.materialLot,
              weight: position.inOrder,
              account: '5001 生产成本'
            }
          ]
        : []),
      ...returnedDestinations
    ];
    check(dest.length, '期初生产材料缺少价差去向');
  } else if (isOpeningReceipt(d)) {
    const returned = sum(
        (s.purchaseReturns || []).filter(r => r.receipt === receipt && r.receiptLine === receiptLine),
        'qty'
      ),
      weight = quantity(line.openingStockQty - returned);
    check(weight >= 0, '期初暂估在库去向被重复退回');
    dest = [
      ...(weight ? destinations(s, line.batch, weight, period, new Set(), date) : []),
      ...(line.expenseQty ? [{kind: 'expense', id: d.id, weight: line.expenseQty, account: line.expenseAccount}] : [])
    ];
    check(dest.length, '期初暂估缺少价差承接依据');
  } else dest = destinations(s, line.batch, physicalQuantity(line), period, new Set(), date);
  const distributed = allocate(
    delta,
    dest.map(x => x.weight)
  );
  const entries = [];
  dest.forEach((target, index) => {
    const n = distributed[index];
    if (!n) return;
    if (target.kind === 'stock') {
      const b = s.batches.find(b => b.id === target.id);
      check(b.cost + n >= 0, '价差导致库存价值为负');
      b.cost += n;
    } else if (target.kind === 'order') {
      const orderEntries = adjustOrderMaterial(s, {
        order: target.id,
        batch: target.batch || line.batch,
        materialLot: target.materialLot,
        issue: target.issue,
        amount: n,
        source,
        period,
        date
      });
      for (const entry of orderEntries) {
        Object.assign(entry, {receipt, receiptLine, batch: line.batch});
        entries.push(entry);
      }
      s.costs.push({
        source,
        type: '采购结算差额',
        order: target.id,
        period,
        date,
        amount: n,
        org: d.org,
        destination: target.id
      });
      return;
    }
    const entry = {
      id: nextId(s, 'VAL'),
      source,
      receipt,
      receiptLine,
      batch: line.batch,
      destination: target.id,
      kind: target.kind,
      account: target.account,
      amount: n,
      period,
      date
    };
    s.valueEvents.push(entry);
    s.costs.push({
      source,
      type: '采购结算差额',
      order: target.kind === 'order' ? target.id : undefined,
      period,
      date,
      amount: n,
      org: d.org,
      destination: target.id
    });
    entries.push(entry);
  });
  recordStockChanges(s, before, {source, period, date, org: d.org});
  return entries;
}
// WP-FIX PUR-05 (§6.2 PU10–PU11 四单匹配, 应付节点 N03): matching an invoice at the receipt's provisional price is only the
// fallback for receipts outside an order's quality-price terms. A receipt from an order that carries quality-price terms
// is settled first (the settlement prices the inspected quality), and a receipt line already under a submitted or
// approved settlement waits for it: otherwise the invoice takes the quantity the settlement needs and the terms lapse.
export function requireReceiptPriceMatchAllowed(s, receipt, receiptLine) {
  const document = s.docs[receipt],
    order = document?.code === 'RCV' ? s.docs[document.source || document.fields?.['采购订单']] : null;
  // WP-FIX AUD-1-purchase-warehouse-1 (PUR-06, §6.1 RC-01/QS-01, U18): a receipt whose measurement difference still waits
  // for the independent review has no settlement quantity yet, so no invoice is matched (and no payable formed) against it.
  if (document?.code === 'RCV') requireMeasurementReviewed(document);
  check(
    !(order?.code === 'PO' && String(order.fields?.['质价条款'] || '').trim()),
    `实收 ${receipt} 的采购订单 ${order?.id} 带质价条款，发票不能按收货价匹配；请先办理采购结算，再引用结算版本匹配`
  );
  const pending = Object.values(s.docs).find(
    d =>
      d.code === 'SET' &&
      ['待审核', '已批准'].includes(d.status) &&
      d.fields?.['收货单'] === receipt &&
      (d.lines || []).some(row => (row.receiptLine || row.id) === receiptLine)
  );
  check(!pending, `实收行已有送审或已批准的采购结算 ${pending?.id}，发票须待结算完成后引用结算版本匹配`);
}
export function linkedSettlementAllowance(s, invoice, receipt, receiptLine) {
  const ap = s.docs[invoice.source],
    settlementId = ap?.code === 'AP' ? String(ap.fields?.['结算版本'] || '') : '';
  if (!settlementId) return null;
  const settlement = s.docs[settlementId];
  check(settlement?.code === 'SET' && settlement.status === '已完成', '关联采购结算版本不存在或尚未完成');
  check(
    settlement.org === invoice.org && settlement.fields['收货单'] === receipt,
    '发票与采购结算的组织或实收单不一致'
  );
  check(ap.fields['实收单'] === receipt, '应付发票的实收单与匹配实收行不一致');
  const receiptDoc = purchaseReceipt(s, receipt);
  check(
    receiptDoc &&
      samePartnerReference(receiptDoc, invoice, {
        leftName: receiptDoc.fields?.['供应商'],
        rightName: invoice.supplier
      }) &&
      (receiptDoc.fields['币种'] || 'CNY') === invoice.currency,
    '发票与原实收单的供应商或币种不一致'
  );
  const approved =
    settlement.settlementResult?.rows?.find(row => row.receiptLine === receiptLine) ||
    settlement.lines?.find(row => (row.receiptLine || row.id) === receiptLine);
  check(approved, '实收行不属于关联采购结算版本');
  const approvedQty = quantity(approved.qty);
  check(approvedQty > 0, '关联采购结算版本没有有效批准数量');
  const alreadyMatched = (s.invoiceMatches || [])
    .filter(
      match =>
        !match.reversed &&
        match.receipt === receipt &&
        match.receiptLine === receiptLine &&
        s.docs[match.source]?.code === 'AP' &&
        s.docs[match.source]?.fields?.['结算版本'] === settlementId
    )
    .reduce((n, match) => n + effectiveMatchQty(s, match), 0);
  const approvedNet = Number.isFinite(Number(approved.net))
    ? Number(approved.net)
    : lineAmount(approved.qty, approved.price, settlement.fields['汇率'] || 1) - cents(approved.adjust || 0);
  const receiptLineData = receiptDoc.lines.find(line => line.id === receiptLine),
    approvedTax = Number.isFinite(Number(approved.tax))
      ? Number(approved.tax)
      : lineAmount(approvedNet / 100, Number(receiptLineData?.tax || 0) / 100);
  return {
    remaining: quantity(Math.max(0, approvedQty - alreadyMatched)),
    alreadyMatched,
    approvedQty,
    net: approvedNet,
    tax: approvedTax,
    settlementId
  };
}
export function matchPurchaseInvoice(
  s,
  invoice,
  allocations,
  {source, user, requestId, date = invoice.date, period = periodOf(date)} = {}
) {
  check(allocations.length, '请选择需要匹配的发票行和实收行');
  validateInvoiceLineIds(invoice.lines);
  validDate(date);
  check(period === periodOf(date) && date >= invoice.date, '匹配日期不得早于发票日期，且须与记账期间一致');
  const key = requestId || source || nextId(s, 'MATCHREQ');
  const fingerprint = JSON.stringify({invoice: invoice.id, allocations, date, period});
  if (s.matchRequests[key]) {
    check(s.matchRequests[key] === fingerprint, '重复请求标识对应不同的匹配内容');
    return [];
  }
  assertPeriod(s, period);
  const results = [],
    settlementTakes = new Map(),
    invoiceTakes = new Map(),
    receiptTakes = new Map(),
    differences = [],
    availableRows = purchaseReceiptRows(s);
  // Validate all identities and cumulative quantities before isolating a price
  // variance. An invalid source must not become a reviewable financial exception.
  for (const a of allocations) {
    const l = invoice.lines.find(line => line.id === a.invoiceLine);
    check(l, '发票行不存在');
    check(!l.disputeReturned, '该发票行已作为争议行退回补正，请登记补正后的发票');
    const available = availableRows.find(row => row.receipt === a.receipt && row.line === a.receiptLine);
    check(available, '选择的实收行尚未完成或不存在');
    check(date >= available.date, '匹配日期不能早于实收日期');
    check(
      available.org === invoice.org &&
        samePartnerReference(available, invoice, {leftName: available.supplier, rightName: invoice.supplier}),
      '发票与实收的组织或供应商不一致'
    );
    check(available.currency === invoice.currency, '发票与实收的币种不一致');
    check(available.item === l.item, '发票与实收物料不一致');
    const qty = quantity(a.qty),
      receiptKey = `${a.receipt}\u0000${a.receiptLine}`,
      receiptTaken = receiptTakes.get(receiptKey) || 0;
    const invoiceTaken = invoiceTakes.get(l.id) || 0,
      invoiceBefore = quantity(l.matched + (l.unmatchedCredited || 0) + invoiceTaken);
    check(qty > 0 && quantity(invoiceBefore + qty) <= l.qty, '匹配数量超过发票剩余数量');
    check(quantity(receiptTaken + qty) <= available.remaining, '匹配数量超过实收未开票数量');
    const allowance = linkedSettlementAllowance(s, invoice, a.receipt, a.receiptLine);
    if (allowance === null) {
      check(
        !Object.values(s.docs).some(
          d =>
            d.code === 'SET' &&
            d.status === '已完成' &&
            d.org === invoice.org &&
            d.fields?.['收货单'] === a.receipt &&
            (d.settlementResult?.rows?.some(row => row.receiptLine === a.receiptLine) ||
              d.lines?.some(row => (row.receiptLine || row.id) === a.receiptLine))
        ),
        '该实收行已有完成的采购结算版本，发票须引用该结算版本匹配'
      );
      requireReceiptPriceMatchAllowed(s, a.receipt, a.receiptLine); // WP-FIX PUR-05
      // F-AP-N04 confirmed policy: when no settlement version applies, the receipt's provisional value and tax basis
      // are the approved comparison basis. Unconfigured tolerance means zero tolerance, never unlimited acceptance.
      const invoiceNet = cumulativeShare(l.net, l.qty, invoiceBefore, qty),
        invoiceTax = cumulativeShare(l.tax, l.qty, invoiceBefore, qty);
      const receiptBefore = quantity(available.qty - available.remaining + receiptTaken);
      const expectedNet = cumulativeShare(available.provisional, available.qty, receiptBefore, qty);
      const receiptLine = purchaseReceipt(s, a.receipt)?.lines?.find(row => row.id === a.receiptLine);
      const expectedTax = lineAmount(expectedNet / 100, Number(receiptLine?.tax || 0) / 100);
      if (invoiceNet !== expectedNet || invoiceTax !== expectedTax)
        differences.push({
          invoiceLine: l.id,
          receipt: a.receipt,
          receiptLine: a.receiptLine,
          qty,
          invoiceNet,
          settlementNet: expectedNet,
          netDifference: invoiceNet - expectedNet,
          invoiceTax,
          settlementTax: expectedTax,
          taxDifference: invoiceTax - expectedTax,
          basis: '实收暂估（未配置容差，按零容差）'
        });
    }
    if (allowance !== null) {
      const allocationKey = `${allowance.settlementId}\u0000${a.receipt}\u0000${a.receiptLine}`,
        settlementTaken = settlementTakes.get(allocationKey) || 0;
      check(quantity(settlementTaken + qty) <= allowance.remaining, '匹配数量超过关联采购结算版本的批准余额');
      const invoiceNet = cumulativeShare(l.net, l.qty, invoiceBefore, qty),
        invoiceTax = cumulativeShare(l.tax, l.qty, invoiceBefore, qty);
      const settlementBefore = quantity(allowance.alreadyMatched + settlementTaken);
      const settlementNet = cumulativeShare(allowance.net, allowance.approvedQty, settlementBefore, qty),
        settlementTax = cumulativeShare(allowance.tax, allowance.approvedQty, settlementBefore, qty);
      if (invoiceNet !== settlementNet || invoiceTax !== settlementTax)
        differences.push({
          invoiceLine: l.id,
          receipt: a.receipt,
          receiptLine: a.receiptLine,
          qty,
          invoiceNet,
          settlementNet,
          netDifference: invoiceNet - settlementNet,
          invoiceTax,
          settlementTax,
          taxDifference: invoiceTax - settlementTax
        });
      settlementTakes.set(allocationKey, quantity(settlementTaken + qty));
    }
    receiptTakes.set(receiptKey, quantity(receiptTaken + qty));
    invoiceTakes.set(l.id, quantity(invoiceTaken + qty));
  }
  const tolerance = invoiceTolerance(s, invoice, date);
  const outsideTolerance = differences.filter(
    row => Math.abs(row.netDifference) > tolerance.net || Math.abs(row.taxDifference) > tolerance.tax
  );
  // WP-FIX PUR-08 (v1.0 §6.2 PU10–PU11 争议部分挂起): only the invoice lines whose variance is outside tolerance are held
  // in the exception; the other lines of the same request are matched now and form the payable.
  let disputedLines = null;
  if (outsideTolerance.length) {
    disputedLines = new Set(outsideTolerance.map(row => row.invoiceLine));
    let exception = s.purchaseMatchExceptions.find(row => row.request === key);
    if (!exception) {
      const settlement = s.docs[s.docs[invoice.source]?.fields?.['结算版本']];
      exception = {
        id: nextId(s, 'APX'),
        request: key,
        invoice: invoice.id,
        source: invoice.source,
        settlement: settlement?.id,
        status: '待差异处理',
        kind: '价税差异',
        tolerance: Math.max(tolerance.net, tolerance.tax),
        toleranceNet: tolerance.net,
        toleranceTax: tolerance.tax,
        toleranceRule: tolerance.rule?.id,
        toleranceVersion: tolerance.rule?.version,
        tolerancePolicy: tolerance.rule
          ? `按已批准容差版本 ${tolerance.rule.id} V${tolerance.rule.version} 处理`
          : '未配置容差时按零容差处理',
        date,
        period,
        org: invoice.org,
        supplier: invoice.supplier,
        invoiceVersion: invoice.version,
        lines: [...disputedLines],
        allocations: copy(allocations.filter(a => disputedLines.has(a.invoiceLine))),
        differences: copy(outsideTolerance),
        maker: user?.id || s.docs[invoice.source]?.maker
      };
      s.purchaseMatchExceptions.push(exception);
    }
    const undisputed = allocations.filter(a => !disputedLines.has(a.invoiceLine));
    if (!undisputed.length) {
      invoice.status = '差异待处理';
      const sourceDocument = s.docs[invoice.source];
      if (sourceDocument) {
        sourceDocument.invoiceId = invoice.id;
        sourceDocument.financial = '待差异处理';
      }
      s.matchRequests[key] = fingerprint;
      return [];
    }
    allocations = undisputed;
    invoice.disputeStatus = '争议行挂起';
  }
  for (const a of allocations) {
    const l = invoice.lines.find(l => l.id === a.invoiceLine);
    check(l, '发票行不存在');
    const available = purchaseReceiptRows(s).find(r => r.receipt === a.receipt && r.line === a.receiptLine);
    check(available, '选择的实收行尚未完成或不存在');
    check(date >= available.date, '匹配日期不能早于实收日期');
    check(
      available.org === invoice.org &&
        samePartnerReference(available, invoice, {leftName: available.supplier, rightName: invoice.supplier}),
      '发票与实收的组织或供应商不一致'
    );
    check(available.currency === invoice.currency, '发票与实收的币种不一致');
    check(available.item === l.item, '发票与实收物料不一致');
    const qty = quantity(a.qty);
    check(qty > 0 && qty <= quantity(l.qty - l.matched - (l.unmatchedCredited || 0)), '匹配数量超过发票剩余数量');
    check(qty <= available.remaining, '匹配数量超过实收未开票数量');
    const net = cumulativeShare(l.net, l.qty, l.matched + (l.unmatchedCredited || 0), qty),
      tax = cumulativeShare(l.tax, l.qty, l.matched + (l.unmatchedCredited || 0), qty);
    const provisional = allocate(available.openValue, [qty, quantity(available.remaining - qty)])[0],
      delta = net - provisional;
    const match = {
      id: nextId(s, 'MATCH'),
      invoice: invoice.id,
      invoiceLine: l.id,
      receipt: a.receipt,
      receiptLine: a.receiptLine,
      batch: available.batch,
      source: invoice.source,
      qty,
      net,
      tax,
      gross: net + tax,
      provisional,
      delta,
      date,
      period,
      org: invoice.org,
      request: key
    };
    const adjustments = adjustReceiptValue(s, {...a, delta, source: match.id, period, date});
    const partnerAux = {aux: invoice.supplier, auxiliaryId: invoice.partnerId, auxiliaryRole: '供应商'},
      lines = [
        {account: '220201 应付暂估', debit: provisional / 100, ...partnerAux},
        ...adjustments.map(e => ({
          account: e.account,
          debit: e.amount > 0 ? e.amount / 100 : 0,
          credit: e.amount < 0 ? -e.amount / 100 : 0,
          aux: e.destination,
          department: e.department || ''
        })),
        ...(tax ? [{account: '222101 进项税额', debit: tax / 100, ...partnerAux}] : []),
        {account: '220202 应付货款', credit: (net + tax) / 100, ...partnerAux}
      ];
    journal(s, {
      source: match.id,
      type: '采购发票匹配',
      period,
      org: invoice.org,
      date,
      maker: user?.id || s.docs[invoice.source]?.maker,
      lines
    });
    s.invoiceMatches.push(match);
    results.push(match);
    l.matched = quantity(l.matched + qty);
    l.matchedAmount += net + tax;
    let payable = s.payables.find(p => p.invoiceId === invoice.id);
    if (!payable) {
      payable = {
        id: nextId(s, 'AP'),
        source: invoice.source,
        invoiceId: invoice.id,
        invoice: invoice.number,
        supplier: invoice.supplier,
        amount: 0,
        open: 0,
        currency: invoice.currency,
        org: invoice.org,
        date: invoice.date,
        due: s.docs[invoice.source]?.fields['到期日'] || invoice.date,
        settlement: s.docs[invoice.source]?.fields['结算版本']
      };
      copyPartnerReference(invoice, payable);
      s.payables.push(payable);
    }
    payable.amount += net + tax;
    payable.open += net + tax;
    const estimate = s.estimates.find(e => e.source === a.receipt);
    check(estimate, '实收缺少暂估记录');
    estimate.open -= provisional;
    check(estimate.open >= 0, '暂估被重复核销');
  }
  invoice.matchedAmount = sum(invoice.lines, 'matchedAmount');
  invoice.status = invoice.lines.some(l => l.credited)
    ? '部分红冲'
    : invoice.lines.every(l => l.matched === l.qty)
      ? '已匹配'
      : '部分匹配';
  invoice.version++;
  const sourceDocument = s.docs[invoice.source],
    payable = s.payables.find(p => p.invoiceId === invoice.id);
  if (sourceDocument) {
    sourceDocument.invoiceId = invoice.id;
    sourceDocument.financial = disputedLines
      ? '争议行待处理'
      : payable?.open === 0
        ? '已付款'
        : payable?.open < payable?.amount
          ? '部分付款'
          : '未付款';
  }
  s.matchRequests[key] = fingerprint;
  return results;
}
export function confirmInvoiceDocument(s, d, user) {
  const invoice = registerPurchaseInvoice(s, d);
  const matches = invoice.lines
    .filter(l => l.source)
    .map(l => ({invoiceLine: l.id, receipt: l.source, receiptLine: l.receiptLine, qty: l.qty - l.matched}))
    .filter(a => a.qty > 0);
  if (matches.length) matchPurchaseInvoice(s, invoice, matches, {source: d.id, requestId: d.id, user});
  d.financial = invoice.status === '差异待处理' ? '待差异处理' : invoice.status === '待匹配' ? '待匹配' : '未付款';
  d.invoiceId = invoice.id;
  return invoice;
}
// F-AP-N04: a finance reviewer decides a price/tax variance. Returning an unmatched invoice to the
// supplier for correction voids it and unblocks matching; accepting a variance stays policy-pending.
export function purchaseExceptionAction(state, action, payload, user) {
  const s = copy(state),
    row = (s.purchaseMatchExceptions || []).find(r => r.id === payload.exception);
  check(row, '价税差异记录不存在');
  const invoice = s.invoices.find(i => i.id === row.invoice);
  user = requireAccess(s, user, 'approve', s.docs[row.source] || invoice, 'INVMATCH');
  check(action === 'return', '不支持的价税差异处理动作');
  check(user.role === '审核员' && user.id !== row.maker, '需要独立财务复核人');
  check(row.status === '待差异处理', '差异记录不在待处理状态');
  check(payload.reason?.trim(), '请填写退回补正依据');
  // WP-FIX PUR-08: when other lines of the invoice are already matched, only the disputed lines are returned for
  // correction; the invoice and its payable stay. An invoice with nothing matched is voided as before.
  const disputed = new Set(row.lines || []),
    partial = disputed.size && invoice?.lines.some(l => !disputed.has(l.id) && (l.matched || l.credited));
  if (partial)
    check(
      invoice.lines.filter(l => disputed.has(l.id)).every(l => !l.matched && !l.unmatchedCredited && !l.credited),
      '争议行已有匹配或红冲，不能退回'
    );
  else
    check(
      invoice && invoice.lines.every(l => !l.matched && !l.unmatchedCredited && !l.credited),
      '发票已有匹配或红冲，不能作废退回'
    );
  row.status = '已退回补正';
  row.reviewer = user.id;
  row.reason = payload.reason.trim();
  row.resolvedOn = validDate(payload.date || s.accessDate || '2026-09-30');
  if (partial) {
    for (const l of invoice.lines.filter(l => disputed.has(l.id))) {
      l.disputeReturned = true;
      l.disputeReason = row.reason;
    }
    invoice.disputeStatus = '争议行已退回补正';
    invoice.version++;
  } else {
    invoice.status = '已作废';
    invoice.voidReason = row.reason;
    invoice.version++;
  }
  const doc = s.docs[row.source];
  if (doc) {
    doc.financial = partial ? '争议行已退回补正' : '发票已退回补正';
    doc.version++;
  }
  audit(s, row.source || row.id, user, '退回价税差异发票', row.reason);
  s.revision++;
  return s;
}
export function invoiceMatchAction(state, payload, user) {
  const s = copy(state);
  initializeDomain(s);
  user = requireAccess(
    s,
    user,
    'execute',
    s.invoices.find(i => i.id === payload.invoice),
    'INVMATCH'
  );
  check(['经办员', '执行员'].includes(user.role), '需要往来办理权限');
  const eventStart = s.valueEvents.length,
    stockStart = (s.stockValueChanges || []).length;
  const i = s.invoices.find(i => i.id === payload.invoice);
  check(i, '发票不存在');
  check(i.status !== '已作废', '发票已作废退回，请登记补正后的发票');
  check(!user.scope || user.scope === i.org, '不在发票组织权限范围');
  const retried = !!(payload.requestId && s.matchRequests?.[payload.requestId]);
  check(retried || payload.version === undefined || i.version === payload.version, '发票已更新，请重新读取未匹配余额');
  // WP-FIX PUR-08: a pending variance holds only its own lines (older records without lines hold the whole invoice).
  check(
    retried ||
      !s.purchaseMatchExceptions?.some(
        row =>
          row.invoice === i.id &&
          row.status === '待差异处理' &&
          (!row.lines || payload.allocations.some(a => row.lines.includes(a.invoiceLine)))
      ),
    '发票已有待处理价税差异，请先按票据补正或受控差异流程办理'
  );
  for (const allocation of payload.allocations)
    requireAccess(s, user, 'execute', purchaseReceipt(s, allocation.receipt), 'INVMATCH');
  matchPurchaseInvoice(s, i, payload.allocations, {
    requestId: payload.requestId,
    user,
    date: payload.date || i.date,
    period: payload.period || periodOf(payload.date || i.date)
  });
  if (retried) return state;
  if (s.docs[i.source]) reconcilePurchaseBudget(s, s.docs[i.source], user); // WP-FIX PUR-04: a later match forms the payable and its actual
  for (const event of [...s.valueEvents.slice(eventStart), ...(s.stockValueChanges || []).slice(stockStart)])
    requireAccess(s, user, 'execute', event, 'INVMATCH');
  const held = s.purchaseMatchExceptions?.some(row => row.request === payload.requestId);
  audit(s, i.source, user, held ? '采购发票差异待复核' : '匹配采购发票', i.number);
  s.revision++;
  return s;
}
