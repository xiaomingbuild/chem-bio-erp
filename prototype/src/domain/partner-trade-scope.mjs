import {audit, copy, requireThat as check, validDate} from './core.mjs';
import {stableConfigurationValue as stable} from './configuration-rules.mjs';
import {inactiveMaster} from './master-references.mjs';
import {requireMasterReview} from './master-reviews.mjs';
import {effectiveMaterialChoices} from './material-coding.mjs';
import {capturePartnerReference, sameCustomerRestriction, samePartnerReference} from './partner-identity.mjs';
import {awardLine} from './sourcing.mjs';

const text = value => typeof value === 'string' && value.trim() === value && value.length > 0;
const same = (a, b) => stable(a) === stable(b);
const latest = (rows, key = 'version') => [...rows].sort((a, b) => Number(b[key] || 0) - Number(a[key] || 0))[0];
const populated = (...values) => values.find(value => Array.isArray(value) && value.length) || [];
const contractCodes = new Set(['BP', 'SRC', 'CTR', 'PO', 'SO', 'SHIP']);
export function hasPartnerTradeContract(s, d) {
  return (
    d?.partnerTradeContractVersion === 1 ||
    (s.events || []).some(event => event.document === d?.id && event.partnerTradeContractVersion === 1)
  );
}
export function markPartnerTradeContract(s, d, user) {
  if (!contractCodes.has(d.code)) return;
  d.partnerTradeContractVersion = 1;
  const event = audit(s, d.id, user, '启用客商产品用途契约', '新业务按批准客商范围与批次用途办理');
  event.partnerTradeContractVersion = 1;
  event.org = d.org;
  event.code = d.code;
}

function partyOf(d) {
  const role =
    d.code === 'SO'
      ? '客户'
      : d.code === 'PO' || d.code === 'SRC'
        ? '供应商'
        : d.code === 'CTR'
          ? d.fields?.['合同方向'] === '销售'
            ? '客户'
            : '供应商'
          : d.fields?.['角色标签'];
  const name =
    d.code === 'SO'
      ? d.fields?.['客户']
      : d.code === 'PO'
        ? d.fields?.['供应商']
        : d.code === 'SRC'
          ? d.fields?.['推荐供方']
          : d.code === 'CTR'
            ? d.fields?.['客商']
            : d.fields?.['主体名称'];
  check(text(role) && text(name) && text(d.org), '客商、角色和组织不能为空');
  if (d.code === 'BP') {
    const credit = d.creditCodeSnapshot || d.fields?.['信用代码'];
    check(text(credit) && text(d.partnerId), '客商信用代码和稳定身份不能为空');
    return {id: d.partnerId, role, name, credit, org: d.org, source: d.id, roleVersion: d.partnerRoleVersion};
  }
  check(text(d.partnerId) && Number.isSafeInteger(d.partnerRoleVersion), '交易单据缺少稳定客商身份和角色版本');
  return {
    id: d.partnerId,
    role,
    name,
    credit: d.creditCodeSnapshot,
    org: d.org,
    source: d.partnerReference?.source,
    roleVersion: d.partnerRoleVersion
  };
}
const sameParty = (transaction, source) =>
  transaction.id === source.id && transaction.role === source.role && transaction.org === source.org;
function controlDate(s, d, on) {
  const dates = [d.date, s.accessDate, on].filter(Boolean).map(validDate);
  return dates.sort().at(-1);
}

function approvedPartnerSource(s, source, on) {
  const d = s.docs[source],
    p = (s.published || []).find(row => row.code === 'BP' && row.source === source);
  check(
    d?.code === 'BP' && d.status === '已完成' && d.approval === '已批准' && p?.status === '有效',
    '客商产品用途范围尚未批准发布'
  );
  check(
    !inactiveMaster(s, 'BP', '主体名称', d.fields?.['主体名称'], d.org, d.fields?.['角色标签']),
    '客商产品用途范围来源已停用'
  );
  check(
    d.partnerTradeScope?.contractVersion === 1 && same(d.partnerTradeScope, p.partnerTradeScope),
    '客商范围原单与发布版本不一致'
  );
  check(d.snapshot && same(d.snapshot.partnerTradeScope, d.partnerTradeScope), '客商范围未纳入批准快照');
  check(same(d.snapshot.attachments, d.attachments), '客商范围依据附件已偏离批准快照');
  check(
    d.masterReview?.reviewer && d.masterReview.reviewer !== d.maker && same(d.masterReview.snapshot, d.snapshot),
    '客商范围缺少当前送审版本的独立资格审查'
  );
  requireMasterReview(d, on || [s.accessDate, d.date].filter(Boolean).sort().at(-1));
  return {document: d, published: p};
}

function materialSource(s, row, org, on) {
  check(
    row.material?.id && row.material?.source && Number.isSafeInteger(row.material?.version),
    '范围行须引用具体物料身份及版本'
  );
  const published = (s.published || []).find(
      item =>
        item.code === 'MD' &&
        item.org === org &&
        (item.materialIdentity || item.source) === row.material.id &&
        item.source === row.material.source &&
        (item.materialVersion || item.version || 1) === row.material.version
    ),
    origin = s.docs[row.material.source];
  check(
    published?.status === '有效' && origin?.code === 'MD' && origin.status === '已完成' && origin.approval === '已批准',
    '范围行引用的物料版本未批准发布或不属于当前组织'
  );
  check(!inactiveMaster(s, 'MD', '产品', published.fields?.['产品'], org), '范围行引用的物料版本已停用');
  return {
    id: published.materialIdentity || published.source,
    source: published.source,
    version: published.materialVersion || published.version || 1,
    name: published.fields['产品'],
    code: published.materialCode || published.fields['物料编码'] || '',
    fields: published.fields
  };
}

function attachmentSource(d, row) {
  check(
    text(row.attachment?.id) && Number.isSafeInteger(row.attachment?.version) && row.attachment.version > 0,
    '范围行须选择与核对依据相邻的实际附件及版本'
  );
  const file = (d.attachments || []).find(item => item.id === row.attachment.id);
  check(
    file &&
      file.version === row.attachment.version &&
      file.org === d.org &&
      file.document === d.id &&
      text(file.name) &&
      Number.isSafeInteger(file.size) &&
      file.size > 0 &&
      text(file.data),
    '范围行依据附件不存在、版本变化或不属于当前客商记录'
  );
  const match = /^data:[^;,]+;base64,([A-Za-z0-9+/]+={0,2})$/.exec(file.data);
  let decoded;
  try {
    decoded = match && atob(match[1]);
  } catch {}
  check(
    decoded !== undefined && btoa(decoded) === match?.[1] && decoded.length === file.size,
    '范围行依据附件须为规范 Base64，且大小与实际内容一致'
  );
  return {
    id: file.id,
    version: file.version,
    org: file.org,
    document: file.document,
    name: file.name,
    size: file.size,
    fingerprint: stable({
      id: file.id,
      version: file.version,
      org: file.org,
      document: file.document,
      name: file.name,
      size: file.size,
      data: file.data
    })
  };
}

export function validatePartnerTradeScope(s, d, trail = new Set()) {
  if (d.code !== 'BP' || !hasPartnerTradeContract(s, d)) return null;
  check(d.partnerTradeContractVersion === 1, '客商产品用途契约标记不可移除或降级');
  const party = partyOf(d),
    scope = d.partnerTradeScope;
  check(['供应商', '客户'].includes(party.role), '产品用途范围只适用于供应商或客户角色');
  check(
    scope?.contractVersion === 1 &&
      Number.isSafeInteger(scope.version) &&
      scope.version > 0 &&
      Array.isArray(scope.rows) &&
      scope.rows.length > 0,
    '须逐项登记结构化产品用途范围'
  );
  const ids = new Set(),
    pairs = new Set();
  const rows = scope.rows.map(row => {
    check(
      text(row.id) && !ids.has(row.id) && text(row.use) && text(row.evidence),
      '范围行须有唯一标识、具体用途和核对依据'
    );
    ids.add(row.id);
    check(
      !['全部', '所有', '*'].includes(row.use) && (!row.market || !['全部', '所有', '*'].includes(row.market)),
      '用途和市场不得使用通配范围'
    );
    const effective = validDate(row.effective),
      until = validDate(row.until);
    check(effective <= until, '范围有效日期顺序不正确');
    check(until <= validDate(d.fields?.['证照有效期']), '产品用途范围有效期不能晚于客商证照有效期');
    const material = materialSource(s, row, d.org, d.date),
      attachment = attachmentSource(d, row),
      key = stable({
        id: row.material.id,
        source: row.material.source,
        version: row.material.version,
        use: row.use,
        market: row.market || ''
      });
    check(!pairs.has(key), '同一物料版本、用途和市场范围重复');
    pairs.add(key);
    return {
      ...copy(row),
      material: {
        id: material.id,
        source: material.source,
        version: material.version,
        name: material.name,
        code: material.code
      },
      attachment
    };
  });
  let previous = null;
  if (scope.version === 1) check(scope.previous == null, '首个客商范围版本不能伪造前序来源');
  else {
    const ref = scope.previous;
    check(
      text(ref?.source) &&
        Number.isSafeInteger(ref?.version) &&
        ref.version === scope.version - 1 &&
        text(ref?.fingerprint),
      '客商范围修订须明确引用上一批准发布来源'
    );
    const prior = publishedSource(s, ref.source, new Set(trail), s.docs[ref.source]?.date);
    check(
      prior.version === ref.version &&
        prior.fingerprint === ref.fingerprint &&
        prior.party.id === party.id &&
        prior.party.org === party.org &&
        prior.party.credit === party.credit &&
        prior.party.role === party.role,
      '客商范围前序来源身份、版本或内容不一致'
    );
    previous = {source: prior.source, version: prior.version, fingerprint: prior.fingerprint};
  }
  return {contractVersion: 1, party, version: scope.version, previous, rows};
}

function publishedSource(s, source, trail = new Set(), on) {
  check(!trail.has(source), '客商范围版本链存在循环');
  trail.add(source);
  const {document, published} = approvedPartnerSource(s, source, on),
    validated = validatePartnerTradeScope(s, document, trail);
  check(
    validated && published.partnerId === validated.party.id && published.fields?.['角色标签'] === validated.party.role,
    '客商发布身份与范围不一致'
  );
  const value = {
    contractVersion: 1,
    source,
    party: validated.party,
    version: validated.version,
    previous: validated.previous,
    rows: validated.rows
  };
  return {...value, fingerprint: stable(value)};
}
export function publishedPartnerTradeScope(s, source, on) {
  return publishedSource(s, source, new Set(), on);
}

function qualification(s, party, on) {
  const code = party.role === '供应商' ? 'SUP' : 'CUS',
    field = party.role === '供应商' ? '供应商' : '客户';
  check(!inactiveMaster(s, code, field, party.name, party.org), `${party.role}准入已停用`);
  const rows = (s.published || []).filter(
    p =>
      p.code === code &&
      p.org === party.org &&
      p.status === '有效' &&
      (p.partnerId === party.id || (!p.partnerId && p.fields?.[field] === party.name))
  );
  check(rows.length, `${party.role}尚未完成实际准入`);
  const p = latest(rows);
  const expiry = p.fields?.['证照有效期'] || p.fields?.['有效期'];
  if (expiry) check(validDate(expiry) >= on, `${party.role}准入已过期`);
  return {code, source: p.source, version: p.version || s.docs[p.source]?.version || 1};
}

function transactionRows(s, d) {
  check(['SRC', 'CTR', 'PO', 'SO'].includes(d.code), '交易范围仅适用于询价、合同或采购销售订单');
  const party = partyOf(d),
    source =
      d.code === 'SRC'
        ? s.docs[d.fields?.['请购来源']]
        : d.code === 'CTR' && d.sourcingOrigin
          ? s.docs[d.sourcingOrigin.request]
          : null;
  const use = d.code === 'SRC' ? source?.fields?.['用途'] : d.fields?.['用途'],
    market =
      d.code === 'SO'
        ? d.fields?.['目标市场']
        : d.code === 'PO'
          ? d.fields?.['适用市场']
          : d.code === 'SRC'
            ? source?.fields?.['适用市场']
            : null;
  check(text(use), '交易用途不能为空');
  if (d.code !== 'CTR') check(text(market), '交易市场不能为空');
  check(d.lines?.length, '交易明细不能为空');
  const selected = d.code === 'SRC' ? d.lines.filter(line => awardLine(line, d)) : d.lines;
  const sourceRefs = populated(
      source?.materialReferences,
      source?.snapshot?.materialReferences,
      source?.materialPreview?.references
    ),
    ownRefs = populated(d.materialReferences, d.materialPreview?.references),
    choices = effectiveMaterialChoices(s, {org: d.org, date: d.date});
  const rows = selected.map(line => {
    const sourceLine = line.sourceLine || line.id,
      ref =
        (sourceRefs || []).find(item => item.line === sourceLine && item.item === line.item) ||
        (ownRefs || []).find(item => item.line === line.id && item.item === line.item) ||
        (() => {
          const possible = choices.filter(item => item.name === line.item);
          check(possible.length === 1, '交易明细缺少唯一已发布物料身份：' + line.item);
          return possible[0];
        })();
    check(ref?.id && ref.source && ref.version, '交易明细缺少唯一物料版本');
    return {
      line: line.id,
      sourceLine,
      item: line.item,
      material: {id: ref.id, source: ref.source, version: ref.version}
    };
  });
  check(rows.length, '推荐客商没有本次交易明细');
  return {party, use, market, marketPending: d.code === 'CTR', rows};
}
function matchRows(source, tx, d, on) {
  return tx.rows.map(line => {
    const candidates = source.rows.filter(
      row =>
        row.material.id === line.material.id &&
        row.material.source === line.material.source &&
        row.material.version === line.material.version &&
        row.use === tx.use &&
        (tx.marketPending || !row.market || row.market === tx.market) &&
        row.effective <= d.date &&
        row.effective <= on &&
        row.until >= d.date &&
        row.until >= on
    );
    check(candidates.length === 1, `${line.item}：没有唯一有效的客商产品用途范围`);
    return {
      line: line.line,
      ...(line.sourceLine ? {sourceLine: line.sourceLine} : {}),
      item: line.item,
      material: copy(line.material),
      approvedMaterial: {
        id: candidates[0].material.id,
        source: candidates[0].material.source,
        version: candidates[0].material.version
      },
      scopeRow: candidates[0].id,
      use: tx.use,
      market: tx.market || null,
      marketPending: tx.marketPending === true
    };
  });
}

export function previewPartnerTradeScope(s, d, on) {
  if (!['SRC', 'CTR', 'PO', 'SO'].includes(d.code) || !hasPartnerTradeContract(s, d)) return null;
  check(d.partnerTradeContractVersion === 1, '客商产品用途契约标记不可移除或降级');
  capturePartnerReference(s, d);
  on = controlDate(s, d, on);
  const tx = transactionRows(s, d),
    sources = (s.published || [])
      .filter(
        p =>
          p.code === 'BP' &&
          p.org === d.org &&
          p.status === '有效' &&
          p.partnerId === tx.party.id &&
          p.fields?.['角色标签'] === tx.party.role
      )
      .map(p => publishedPartnerTradeScope(s, p.source, on));
  check(sources.length, '客商尚无批准的结构化产品用途范围');
  const maxVersion = Math.max(...sources.map(row => row.version)),
    current = sources.filter(row => row.version === maxVersion);
  check(current.length === 1, '客商产品用途范围存在同版本歧义，须先明确唯一批准修订');
  const source = current[0];
  const qualificationSource = qualification(s, tx.party, on);
  const matches = matchRows(source, tx, d, on);
  const value = {
    contractVersion: 1,
    document: d.id,
    org: d.org,
    date: d.date,
    party: copy(source.party),
    use: tx.use,
    market: tx.market || null,
    marketPending: tx.marketPending === true,
    source,
    qualification: qualificationSource,
    rows: matches
  };
  return {...value, fingerprint: stable(value)};
}

export function capturePartnerTradeScope(s, d) {
  if (!hasPartnerTradeContract(s, d) || !['SRC', 'CTR', 'PO', 'SO'].includes(d.code)) return;
  check(d.partnerTradeContractVersion === 1, '客商产品用途契约标记不可移除或降级');
  const current = previewPartnerTradeScope(s, d);
  check(d.partnerTradePreview && same(d.partnerTradePreview, current), '客商产品用途范围或来源已变化，请重新预览');
  d.partnerTradeReferences = copy(current);
  return current;
}

export function requirePartnerTradeScope(s, d, on) {
  if (!hasPartnerTradeContract(s, d) || !['SRC', 'CTR', 'PO', 'SO'].includes(d.code)) return null;
  check(d.partnerTradeContractVersion === 1, '客商产品用途契约标记不可移除或降级');
  const frozen = d.partnerTradeReferences;
  check(frozen && same(frozen, d.snapshot?.partnerTradeReferences), '客商产品用途范围未冻结在批准快照');
  on = controlDate(s, d, on);
  const tx = transactionRows(s, d),
    source = publishedPartnerTradeScope(s, frozen.source.source, on);
  check(source.fingerprint === frozen.source.fingerprint && same(source, frozen.source), '冻结客商范围批准来源已变化');
  check(
    sameParty(tx.party, frozen.party) &&
      frozen.party.credit === source.party.credit &&
      frozen.party.source === source.source &&
      tx.use === frozen.use &&
      (tx.market || null) === frozen.market &&
      tx.marketPending === frozen.marketPending,
    '交易客商、用途、信用身份或市场上下文已偏离批准版本'
  );
  qualification(s, tx.party, on);
  const rows = matchRows(source, tx, d, on);
  check(same(rows, frozen.rows), '交易明细或冻结范围匹配已变化');
  return copy(frozen);
}

export function captureShipmentUseQualification(s, shipment) {
  if (!hasPartnerTradeContract(s, shipment) || shipment.code !== 'SHIP') return null;
  check(shipment.partnerTradeContractVersion === 1, '发货用途资格契约标记不可移除或降级');
  const order = s.docs[shipment.fields?.['销售订单'] || shipment.source];
  check(order?.code === 'SO' && order.partnerTradeContractVersion === 1, '发货任务缺少受控销售订单来源');
  const trade = requirePartnerTradeScope(s, order, shipment.date);
  check(
    samePartnerReference(shipment, order, {leftName: shipment.fields['客户'], rightName: order.fields['客户']}),
    '发货客户偏离批准订单'
  );
  const rows = shipment.lines.map(line => {
    const original = order.lines.find(row => row.id === (line.sourceLine || line.id));
    check(original?.item === line.item, '发货行偏离批准订单');
    const match = trade.rows.find(row => row.line === original.id);
    check(match, '发货行缺少订单用途范围来源');
    const batch = s.batches.find(row => row.id === line.batch);
    check(batch && batch.org === shipment.org && batch.item === line.item, '发货批次、物料或组织不一致');
    check(batch.purpose === order.fields['用途'], `批次 ${batch.id} 获准用途与订单用途不一致`);
    check(
      !batch.customer ||
        sameCustomerRestriction(batch, order, {leftName: batch.customer, rightName: order.fields['客户']}),
      `批次 ${batch.id} 限定客户与订单客户不一致`
    );
    return {
      line: line.id,
      sourceLine: original.id,
      batch: batch.id,
      purpose: batch.purpose,
      customer: batch.customer || '',
      customerPartnerId: batch.customerRestriction?.partnerId || '',
      scopeRow: match.scopeRow,
      tradeSource: trade.source.source,
      tradeVersion: trade.source.version
    };
  });
  return {
    contractVersion: 1,
    shipment: shipment.id,
    order: order.id,
    org: shipment.org,
    date: shipment.date,
    use: order.fields['用途'],
    customer: order.fields['客户'],
    rows
  };
}

export function requireShipmentUseQualification(s, shipment) {
  if (!hasPartnerTradeContract(s, shipment) || shipment.code !== 'SHIP') return null;
  check(shipment.partnerTradeContractVersion === 1, '发货用途资格契约标记不可移除或降级');
  const current = captureShipmentUseQualification(s, shipment);
  check(
    shipment.shipmentUseQualification && same(shipment.shipmentUseQualification, current),
    '发货用途资格与批准或执行前实际条件不一致'
  );
  return current;
}
