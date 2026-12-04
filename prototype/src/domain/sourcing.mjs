import {requireThat as check, validDate, scaled, divideRounded} from './core.mjs';
import {resolvePartnerReference, samePartnerReference} from './partner-identity.mjs';

export const awardLine = (line, d) =>
  line.partnerId && d.partnerId ? line.partnerId === d.partnerId : line.supplier === d.fields['推荐供方'];
export function captureSourcingPartners(s, d) {
  if (d.code !== 'SRC') return;
  for (const line of d.lines || []) {
    const reference = resolvePartnerReference(s, {
      org: d.org,
      name: String(line.supplier || '').trim(),
      role: '供应商',
      partnerId: line.partnerId
    });
    Object.assign(line, {
      partnerId: reference.partnerId,
      partnerRole: reference.role,
      partnerRoleVersion: reference.roleVersion,
      partnerNameSnapshot: reference.nameSnapshot,
      creditCodeSnapshot: reference.creditCodeSnapshot
    });
  }
}

export function validateSourcing(s, d, available, {transferring = false} = {}) {
  const source = s.docs[d.fields['请购来源']];
  check(source?.code === 'PR' && ['已批准', '已完成'].includes(source.status), '询价须引用已批准的采购申请');
  check(source.org === d.org, '询价与请购来源组织必须一致');
  check(validDate(d.date) >= source.date, '询价日期不能早于请购来源');
  const items = new Set(available.filter(line => line.remaining > 0).map(line => line.item));
  check(items.size > 0, '请购来源没有可转余额，请核对需求');
  check(['CNY', 'USD'].includes(d.fields['币种']), '请明确本次询价统一报价币种');
  check(d.lines.length > 0, '请登记候选供方报价');
  const quotes = new Set();
  for (const line of d.lines) {
    check(!line.sourceDocument || line.sourceDocument === source.id, '报价明细仍引用原请购，请重新选择来源行');
    const demand = available.find(row => row.id === line.sourceLine);
    check(
      demand && (transferring ? demand.remaining >= 0 : demand.remaining > 0),
      '报价须选择仍有可转余额的请购明细行'
    );
    check(demand.item === line.item, '报价物料必须与请购明细行一致');
    check(line.unit === demand.unit, '报价单位必须与请购明细行一致；换算后再比较');
    check(['含税', '不含税'].includes(line.priceBasis), '请明确每条报价的价税口径');
    check(
      line.freight != null &&
        String(line.freight).trim() !== '' &&
        Number.isFinite(Number(line.freight)) &&
        Number(line.freight) >= 0,
      '请明确单位含税运费，已含运费可填写0'
    );
    check(String(line.supplier || '').trim(), '报价须明确供应商');
    const quoteKey = JSON.stringify([line.sourceLine, String(line.supplier).trim()]);
    check(!quotes.has(quoteKey), '同一供方对同一请购行存在重复报价，请保留本次有效报价');
    quotes.add(quoteKey);
    check(
      line.price != null &&
        String(line.price).trim() !== '' &&
        Number.isFinite(Number(line.price)) &&
        Number(line.price) >= 0,
      '报价须为有效非负金额'
    );
    check(
      line.tax != null &&
        String(line.tax).trim() !== '' &&
        Number.isFinite(Number(line.tax)) &&
        Number(line.tax) >= 0 &&
        Number(line.tax) <= 100,
      '报价税率须在0至100之间'
    );
    check(validDate(line.due) >= d.date, '报价交期不能早于询价日期');
  }
  check(
    d.lines.some(line => awardLine(line, d)),
    '推荐供方必须有本次询价的报价记录'
  );
  const quotedLines = new Set(d.lines.map(line => line.sourceLine));
  check(
    [...quotedLines].every(id => d.lines.some(line => line.sourceLine === id && awardLine(line, d))),
    '推荐供方未覆盖本次询价全部需求行；请补充报价或拆分定标范围'
  );
  check(String(d.fields['定标理由'] || '').trim(), '请填写送审定标理由');
  if (d.snapshot)
    check(
      d.date === d.snapshot.date &&
        JSON.stringify(d.lines) === JSON.stringify(d.snapshot.lines) &&
        ['请购来源', '寻源方式', '推荐供方', '币种', '定标理由'].every(key => d.fields[key] === d.snapshot.fields[key]),
      '询价内容已偏离送审版本，请退回补正后重审'
    );
}

// Quotation references a demand document; it does not reserve purchase quantities.
export function syncSourcingSource(s, d) {
  const source = s.docs[d.fields['请购来源']];
  d.source = source?.code === 'PR' && source.org === d.org ? source.id : null;
  d.sourceLines = d.source
    ? d.lines
        .filter(line => source.lines.some(row => row.id === line.sourceLine && row.item === line.item))
        .map(line => ({source: d.source, line: line.sourceLine, quoteLine: line.id}))
    : [];
}

export function reviewSourcing(d, values, user) {
  check(d.code === 'SRC' && d.status === '待审核', '技术适配复核须针对待审核询价');
  check(user.role === '审核员' && user.id !== d.maker, '技术适配复核须由独立审核岗位办理');
  check(d.snapshot && JSON.stringify(d.lines) === JSON.stringify(d.snapshot.lines), '报价已偏离送审版本，请退回补正');
  const rows = values.lines;
  check(
    Array.isArray(rows) && rows.length === d.lines.length && new Set(rows.map(row => row.line)).size === rows.length,
    '请逐条登记候选报价的技术结论'
  );
  for (const line of d.lines) {
    const row = rows.find(row => row.line === line.id);
    check(row && ['适配', '不适配'].includes(row.decision), '每条报价须明确技术适配结论');
    check(String(row.evidence || '').trim(), '请填写样品、规格及技术评审依据');
  }
  if (
    d.sourcingReview?.reviewer === user.id &&
    JSON.stringify(d.sourcingReview.snapshot) === JSON.stringify(d.snapshot) &&
    JSON.stringify(d.sourcingReview.lines) === JSON.stringify(rows)
  )
    return;
  if (d.sourcingReview) (d.sourcingReviewHistory ||= []).push(structuredClone(d.sourcingReview));
  d.sourcingReview = {
    reviewer: user.id,
    reviewerName: user.name,
    version: d.snapshot.version,
    snapshot: structuredClone(d.snapshot),
    lines: structuredClone(rows)
  };
}
export function requireSourcingReview(d) {
  const review = d.sourcingReview;
  check(
    review && review.reviewer !== d.maker && JSON.stringify(review.snapshot) === JSON.stringify(d.snapshot),
    '缺少当前送审版本的独立技术适配复核'
  );
  const recommended = d.lines.filter(line => awardLine(line, d));
  check(
    recommended.length &&
      recommended.every(line => review.lines.find(row => row.line === line.id)?.decision === '适配'),
    '推荐供方存在技术不适配报价，请退回补正推荐'
  );
}

// Cash-outlay comparison only: no assumed VAT recoverability or quality-loss policy.
export function sourcingComparison(d) {
  return d.lines.map(line => {
    const valid =
      ['CNY', 'USD'].includes(d.fields['币种']) &&
      !!line.unit &&
      ['含税', '不含税'].includes(line.priceBasis) &&
      [line.price, line.tax, line.freight].every(
        value => value != null && String(value).trim() !== '' && Number.isFinite(Number(value)) && Number(value) >= 0
      ) &&
      Number(line.tax) <= 100;
    if (!valid) return {...line, comparable: false};
    const price = BigInt(scaled(line.price, 6)),
      tax = BigInt(scaled(line.tax, 4));
    const gross = line.priceBasis === '含税' ? Number(price) : divideRounded(price * (1000000n + tax), 1000000n);
    return {
      ...line,
      comparable: true,
      grossPerUnit: (gross + scaled(line.freight, 6)) / 1e6,
      currency: d.fields['币种']
    };
  });
}

export function hydrateSourcing(d) {
  // Existing documents must never inherit demo commercial assumptions.
  d.fields = {...d.fields};
  for (const key of ['请购来源', '寻源方式', '推荐供方', '币种', '定标理由'])
    if (d.fields[key] === undefined) d.fields[key] = '';
  d.lines = d.lines.map(line => ({...line}));
  return d;
}

// The source PR remains the quantity ledger; the award is immutable commercial evidence.
export function sourcingOrderLines(d, available, quantities) {
  const quotes = d.lines.filter(line => awardLine(line, d));
  const scope = new Set(quotes.map(line => line.sourceLine));
  check(quantities && Object.keys(quantities).every(id => scope.has(id)), '转单数量须属于本次定标请购行');
  const lines = [];
  for (const quote of quotes) {
    const demand = available.find(line => line.id === quote.sourceLine);
    const raw = quantities[quote.sourceLine] ?? 0,
      n = Number(raw);
    check(raw !== '' && Number.isFinite(n) && n >= 0 && demand && n <= demand.remaining, '转单数量超过未转余额或无效');
    check(n === scaled(n, 6) / 1e6, '转单数量最多保留六位小数');
    if (!n) continue;
    const net =
      quote.priceBasis === '含税'
        ? divideRounded(BigInt(scaled(quote.price, 6)) * 1000000n, 1000000n + BigInt(scaled(quote.tax, 4))) / 1e6
        : Number(quote.price);
    lines.push({
      ...structuredClone(demand),
      remaining: undefined,
      qty: n,
      sourceLine: demand.id,
      price: net,
      tax: Number(quote.tax),
      due: quote.due,
      quoteLine: quote.id
    });
  }
  check(lines.length, '没有可转数量');
  return lines;
}

export function validateSourcedOrder(d, {submitting = true, state} = {}) {
  if (d.code !== 'PO' || !d.sourcingOrigin) return;
  const basis = d.sourcingOrigin;
  const revision = (state?.orderChanges || [])
    .filter(row => row.order === d.id && row.status === '已执行' && row.kind === '数量与交期变更')
    .at(-1);
  check(validDate(d.date) >= basis.snapshot.date, '订单日期不能早于定标依据');
  check(d.source === basis.request, '定标订单不可更换请购来源');
  const award = {
    partnerId: basis.snapshot.partnerReference?.partnerId,
    partnerNameSnapshot: basis.snapshot.partnerReference?.partnerNameSnapshot || basis.snapshot.fields['推荐供方']
  };
  check(
    samePartnerReference(d, award, {leftName: d.fields['供应商'], rightName: basis.snapshot.fields['推荐供方']}) &&
      d.fields['币种'] === basis.snapshot.fields['币种'],
    '订单供应商和币种须与批准定标一致'
  );
  check(
    d.lines.length === basis.allocation.length && new Set(d.lines.map(line => line.sourceLine)).size === d.lines.length,
    '定标订单明细不可重复来源行'
  );
  for (const line of d.lines) {
    const allocated = basis.allocation.find(row => row.sourceLine === line.sourceLine);
    const effectiveQty = revision?.after.lines.find(row => row.sourceLine === line.sourceLine)?.qty ?? allocated?.qty;
    check(
      allocated &&
        line.item === allocated.item &&
        line.unit === allocated.unit &&
        Number(line.qty) >= 0 &&
        Number(line.qty) === effectiveQty,
      '订单明细或数量超出定标转单范围'
    );
    check(String(line.location || '') === String(allocated.location || ''), '订单收货地点须与批准定标来源一致');
    check(
      ['spec', 'packageSpec'].every(key => String(line[key] || '') === String(allocated[key] || '')),
      '订单规格或包装偏离定标依据，请重新核定技术适配后生成订单'
    );
    check(
      Number(line.price) === allocated.price && Number(line.tax) === allocated.tax,
      '订单价税偏离定标依据，请重新定标后生成订单'
    );
  }
  // Freight taxation/allocation has not been agreed. Preserve it, never silently expense it as zero.
  if (submitting)
    check(
      !basis.snapshot.lines.some(
        line =>
          (line.partnerId && basis.snapshot.partnerReference?.partnerId
            ? line.partnerId === basis.snapshot.partnerReference.partnerId
            : line.supplier === basis.snapshot.fields['推荐供方']) &&
          basis.allocation.some(row => row.quoteLine === line.id) &&
          Number(line.freight) > 0
      ),
      '报价含独立运费，请先明确运费结算及分摊方案；当前订单草稿保留报价依据，暂不能提交'
    );
}

// A draft handoff is not a signed contract and does not consume PR quantities.
export function validateSourcedContract(d, {submitting = true} = {}) {
  if (d.code !== 'CTR' || !d.sourcingOrigin) return;
  const basis = d.sourcingOrigin;
  const award = {
    partnerId: basis.snapshot.partnerReference?.partnerId,
    partnerNameSnapshot: basis.snapshot.partnerReference?.partnerNameSnapshot || basis.snapshot.fields['推荐供方']
  };
  check(
    d.fields['合同方向'] === '采购' &&
      samePartnerReference(d, award, {leftName: d.fields['客商'], rightName: basis.snapshot.fields['推荐供方']}) &&
      d.fields['币种'] === basis.snapshot.fields['币种'],
    '合同主体和币种须与批准定标一致'
  );
  validateSourcedOrder(
    {...d, code: 'PO', source: basis.request, fields: {...d.fields, 供应商: d.fields['客商']}},
    {submitting}
  );
}
