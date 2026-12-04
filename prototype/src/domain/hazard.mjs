import {warehouseLocations} from './warehouse-configuration.mjs';
// F-HAZ 仓储相容性与安全检查 — 按已确认危险物料启用；不推断企业实际使用.
// Nothing here applies until a material master version publishes a hazard class (F-HAZ-N01 input) and a hazardZone
// rule for a location is published through the configuration center (F-HAZ-N01/N02/N04). Classes, incompatibility
// pairs, capacities, thresholds, check items and whether to report are entered by the user; nothing is preset.
import {copy, requireThat as check, quantity, nextId, validDate, audit, notApprover, docApprovers} from './core.mjs';
import {ruleAt, physicalQuantity} from './configuration-rules.mjs';
import {requireAccess} from './authorization.mjs';

export const HAZARD_MODULE_NOTE = '按已确认危险物料启用；不推断企业实际使用';
const text = value => String(value ?? '').trim();
const effectiveDate = value => {
  try {
    return validDate(value);
  } catch {
    return '';
  }
};
const blank = value => value === '' || value === null || value === undefined;
const sum = (rows, key) => quantity(rows.reduce((n, row) => n + Number(row[key] || 0), 0));

// F-HAZ-N01: hazard class of a material = the latest effective published material master version that names one.
// null means the material is not a confirmed hazardous material.
export function materialHazardClassification(s, item, org, on = '2026-09-30') {
  const rows = (s.published || [])
    .filter(
      row =>
        row.code === 'MD' &&
        row.status === '有效' &&
        row.org === org &&
        row.fields?.['产品'] === item &&
        text(row.fields['危险属性分类']) &&
        effectiveDate(row.fields['危险分类生效日期']) &&
        row.fields['危险分类生效日期'] <= on
    )
    .map(row => ({row, document: s.docs?.[row.source]}))
    .filter(({document}) => document?.code === 'MD' && document.status === '已完成')
    .sort(
      (a, b) =>
        String(b.row.fields['危险分类生效日期']).localeCompare(String(a.row.fields['危险分类生效日期'])) ||
        String(b.document.date).localeCompare(String(a.document.date)) ||
        Number(b.row.version || 0) - Number(a.row.version || 0)
    );
  const hit = rows[0];
  if (!hit) return null;
  return {
    class: text(hit.row.fields['危险属性分类']),
    basis: text(hit.row.fields['危险分类依据']),
    effectiveDate: hit.row.fields['危险分类生效日期'],
    source: hit.document.id
  };
}
// F-HAZ-N01: a material master version that names a hazard class carries its basis and effective date.
export function validateMaterialHazard(d) {
  const x = d.fields || {};
  if (!text(x['危险属性分类'])) return;
  check(text(x['危险分类依据']), '物料危险属性分类须填写分类依据');
  check(effectiveDate(x['危险分类生效日期']), '请填写有效的危险分类生效日期');
  check(x['危险分类生效日期'] <= d.date, '危险分类生效日期不能晚于物料版本业务日期');
}

// F-HAZ-N01/N02: structure of a restricted-zone rule (configuration type hazardZone, business code = location).
export function validateHazardZone(s, r) {
  const c = r.content || {};
  const locations = new Set(warehouseLocations(s, r.org, r.effective));
  check(locations.has(r.key), '库区危险物料限制的业务编码须为本组织有效仓库配置中的库位');
  const classes = Array.isArray(c.allowedClasses) ? c.allowedClasses.map(text) : [];
  check(
    classes.length > 0 && classes.every(Boolean) && new Set(classes).size === classes.length,
    '请逐项录入允许进入的危险属性分类，且不能重复'
  );
  check(
    !blank(c.capacity) && Number.isFinite(Number(c.capacity)) && Number(c.capacity) > 0,
    '请录入库容上限（kg，正数）；系统不预置库容'
  );
  const pairs = Array.isArray(c.incompatible) ? c.incompatible : [];
  check(
    pairs.every(p => text(p?.a) && text(p?.b) && text(p.a) !== text(p.b) && text(p.basis)),
    '禁忌分类对须填写两个不同的分类及依据'
  );
  check(
    pairs.length > 0 !== Boolean(text(c.noIncompatibilityBasis)),
    '请录入禁忌分类对，或填写无禁忌声明的依据（二者择一，不能空着默认无禁忌）'
  );
  if (!blank(c.threshold))
    check(
      Number.isFinite(Number(c.threshold)) && Number(c.threshold) > 0 && Number(c.threshold) <= Number(c.capacity),
      '临界量须为正数且不大于库容上限；不设临界量时留空'
    );
  check(text(c.evidence), '请填写规则证据（如安全评价、物料安全资料或企业确认文件）');
  return true;
}

// F-HAZ-N03: pure trial of capacity and compatibility for one location. With incoming lines it judges an inbound
// (incoming vs. stock already there, capacity of stock + incoming); without, it judges the stock already in the zone
// against a (draft) rule. Occupancy counts every lot in the location, including recovered, returned and recall
// quarantine lots (「同库区新料与回收量合计」). No role or override parameter is read.
export function hazardZoneTrial(s, {location, org = s.organization, date = '2026-09-30', incoming = [], rule} = {}) {
  const active = rule || ruleAt(s, 'hazardZone', location, date, org);
  if (!active) return {governed: false, ok: true, blocks: [], warnings: [], location, org, date};
  const c = active.content || {},
    capacity = quantity(Number(c.capacity)),
    threshold = blank(c.threshold) ? null : quantity(Number(c.threshold));
  const allowed = new Set((c.allowedClasses || []).map(text)),
    pairs = (c.incompatible || []).map(p => [text(p.a), text(p.b), text(p.basis)]);
  const classOf = item => materialHazardClassification(s, item, org, date)?.class || '';
  const stock = (s.batches || [])
    .filter(b => b.org === org && b.location === location && !b.transit && quantity(b.qty) > 0)
    .map(b => ({batch: b.id, item: b.item, qty: quantity(b.qty), class: classOf(b.item)}));
  const arriving = incoming
    .filter(row => quantity(row.qty || 0) > 0)
    .map(row => ({item: row.item, qty: quantity(row.qty), class: classOf(row.item)}));
  const occupied = sum(stock, 'qty'),
    incomingQty = sum(arriving, 'qty'),
    after = quantity(occupied + incomingQty);
  const subjects = arriving.length ? arriving : stock,
    pool = arriving.length ? [...stock, ...arriving] : stock,
    blocks = [],
    seen = new Set();
  const block = (code, detail, batches = []) => {
    if (!seen.has(detail)) {
      seen.add(detail);
      blocks.push({code, detail, batches});
    }
  };
  for (const row of subjects) {
    if (!row.class)
      block(
        'unclassified',
        `${row.item}${row.batch ? '（批次 ' + row.batch + '）' : ''}缺少已发布的危险属性分类，不能进入受控库区`,
        row.batch ? [row.batch] : []
      );
    else if (!allowed.has(row.class))
      block(
        'class',
        `${row.item}${row.batch ? '（批次 ' + row.batch + '）' : ''}的危险属性分类「${row.class}」不在本库区允许范围`,
        row.batch ? [row.batch] : []
      );
  }
  subjects.forEach((row, index) => {
    for (const other of pool) {
      if (other === row || !row.class || !other.class || (!arriving.length && pool.indexOf(other) < index)) continue;
      const pair = pairs.find(
        ([a, b]) => (a === row.class && b === other.class) || (a === other.class && b === row.class)
      );
      if (pair)
        block(
          'incompatible',
          `${row.item}（${row.class}）与${other.batch ? '库内批次 ' + other.batch : '同批来料 ' + other.item}（${other.class}）属禁忌组合：${pair[2]}`,
          [row.batch, other.batch].filter(Boolean)
        );
    }
  });
  if (after > capacity)
    block(
      'capacity',
      `库位 ${location} 现存 ${occupied} kg${incomingQty ? ` + 本次 ${incomingQty} kg = ${after} kg` : ''}，超过库容上限 ${capacity} kg，超出 ${quantity(after - capacity)} kg`
    );
  const warnings =
    threshold !== null && after >= threshold
      ? [`库位 ${location} 占用量 ${after} kg 已达到临界量 ${threshold} kg`]
      : [];
  return {
    governed: true,
    ok: !blocks.length,
    blocks,
    warnings,
    location,
    org,
    date,
    occupied,
    incoming: incomingQty,
    after,
    capacity,
    threshold,
    rule: {id: active.id, version: active.version},
    stock
  };
}
// F-HAZ-N02/N04: a rule is submitted, approved and published only when the stock already in the zone satisfies it,
// judged with the classifications in force when the rule starts or on the current business date, whichever is later.
const trialDate = (s, r) => [r.effective, s.accessDate || '2026-09-30'].sort().at(-1);
export function requireHazardZoneTrial(s, r) {
  const trial = hazardZoneTrial(s, {location: r.key, org: r.org, date: trialDate(s, r), rule: r});
  check(trial.ok, '库区规则试算未通过，不能带病提交、批准或发布：' + trial.blocks.map(b => b.detail).join('；'));
  return trial;
}
export function hazardZoneSimulation(s, r) {
  const trial = hazardZoneTrial(s, {location: r.key, org: r.org, date: trialDate(s, r), rule: r});
  const known = new Set(
    (s.published || [])
      .filter(p => p.code === 'MD' && p.org === r.org && p.status === '有效')
      .map(p => text(p.fields?.['危险属性分类']))
      .filter(Boolean)
  );
  const unused = (r.content.allowedClasses || []).map(text).filter(c => !known.has(c));
  return `库位 ${r.key} 现存 ${trial.occupied} kg / 库容上限 ${trial.capacity} kg；临界量 ${trial.threshold ?? '未设'}；${trial.ok ? '现存库存满足本规则' : '阻断：' + trial.blocks.map(b => b.detail).join('；')}${unused.length ? `；提示：分类 ${unused.join('、')} 尚无已发布物料使用` : ''}；规则发布后对该库位的全部入库路径硬拦截，任何岗位不可覆盖`;
}
// F-HAZ-N04: stock in the zone and documents that move material into it, for review and publication.
export function hazardZoneImpact(s, rule) {
  const location = rule.key,
    targets = d =>
      (d.lines || []).some(l => l.location === location || l.destination === location) ||
      d.fields?.['调入位置'] === location;
  const docs = Object.values(s.docs || {}).filter(d => d.org === rule.org && d.status !== '已取消' && targets(d));
  const checked = [
    ...new Set((s.hazardChecks || []).filter(c => [rule.id, rule.previous].includes(c.rule)).map(c => c.document))
  ].filter(id => s.docs?.[id]);
  return {
    open: docs.filter(d => d.status !== '已完成').map(d => d.id),
    historical: checked,
    stocks: (s.batches || []).filter(b => b.org === rule.org && b.location === location && b.qty > 0).map(b => b.id)
  };
}

// F-HAZ-N03/N05 hard gate and F-HAZ-N06 trigger, called by inventoryMove for every positive non-transit stock change:
// receipts, transfers, tank moves, finished output, recovery, returns, recall recovery, count gains, splits.
export function hazardInbound(s, d, b, delta) {
  const on = d?.date || s.accessDate || '2026-09-30',
    rule = ruleAt(s, 'hazardZone', b.location, on, b.org);
  if (!rule) return null;
  const trial = hazardZoneTrial(s, {
    location: b.location,
    org: b.org,
    date: on,
    incoming: [{item: b.item, qty: delta}],
    rule
  });
  check(
    trial.ok,
    `受控库区 ${b.location} 拒绝入库（规则硬拦截，任何岗位不可覆盖；请返回选址或拒收）：${trial.blocks.map(x => x.detail).join('；')}`
  );
  if (trial.threshold !== null && trial.after >= trial.threshold)
    raiseThresholdWarning(s, trial, {
      document: d?.id || '',
      batch: b.id,
      qty: quantity(delta),
      occupied: trial.after,
      date: on
    });
  return trial;
}
// F-HAZ-N06: an inbound that crosses the threshold upwards raises a warning; while one is open for the location and rule
// version, further inbound at or above the threshold only updates it instead of raising another.
function raiseThresholdWarning(s, trial, crossing) {
  const open = s.hazardWarnings.find(
    w => w.location === trial.location && w.org === trial.org && w.rule === trial.rule.id && w.status !== '预警已交接'
  );
  if (open) {
    open.occupied = trial.after;
    open.crossings.push(crossing);
    return open;
  }
  if (trial.occupied >= trial.threshold) return null;
  const warning = {
    id: nextId(s, 'HAZWARN'),
    location: trial.location,
    org: trial.org,
    rule: trial.rule.id,
    ruleVersion: trial.rule.version,
    threshold: trial.threshold,
    capacity: trial.capacity,
    occupied: trial.after,
    crossings: [crossing],
    status: '待处置',
    createdAt: crossing.date,
    history: []
  };
  s.hazardWarnings.push(warning);
  return warning;
}

// F-HAZ-N05: the inbound lines a document plans, for the keeper's check form.
export function plannedInbound(s, d) {
  const x = d?.fields || {},
    lines = d?.lines || [],
    item = batch => (s.batches || []).find(b => b.id === batch)?.item || '';
  const base = line => {
    try {
      return physicalQuantity(line, s, d.date, d.org);
    } catch {
      return quantity(line.qty || 0);
    }
  };
  const row = (line, material, qty, location) => ({
    line,
    item: material,
    qty: quantity(qty || 0),
    location: location || ''
  });
  if (['RCV', 'FIN'].includes(d?.code)) return lines.map(l => row(l.id, l.item, base(l), l.location));
  if (d?.code === 'TANK')
    return lines.map(l => row(l.id, item(l.batch), l.actual ?? l.qty, l.location || x['调入位置'] || x['目标罐']));
  if (d?.code === 'MOV')
    return d.transfer
      ? d.transfer.lines.map(l =>
          row(l.id, l.item, (s.batches || []).find(b => b.id === l.transitBatch)?.qty || 0, l.destination)
        )
      : lines.map(l => row(l.id, item(l.batch), l.qty, l.location || x['调入位置']));
  if (d?.code === 'RECOV') return [row('H', x['回收物料'], x['溶液质量'], '回收待检区')];
  if (d?.code === 'RET') return lines.map(l => row(l.id, item(l.batch), l.qty, '退货待检区'));
  return [];
}
// An inbound task can be checked while its stock has not yet arrived.
export function pendingInbound(s, d) {
  return (
    d?.status === '已批准' ||
    (d?.code === 'MOV' && !!d.transfer && ['在途', '部分接收', '差异待处理'].includes(d.status)) ||
    (d?.code === 'TRACE' && (s.recalls || []).some(r => r.source === d.id && r.active))
  );
}
// Governed planned lines grouped by location, for the keeper's queue.
export function hazardInboundTasks(s) {
  return Object.values(s.docs || {})
    .filter(d => pendingInbound(s, d))
    .flatMap(d => {
      const byLocation = new Map();
      for (const line of plannedInbound(s, d)) {
        const rule = line.location && ruleAt(s, 'hazardZone', line.location, d.date, d.org);
        if (!rule || !(line.qty > 0)) continue;
        (byLocation.get(line.location) || byLocation.set(line.location, []).get(line.location)).push(line);
      }
      return [...byLocation].map(([location, lines]) => {
        const latest = (s.hazardChecks || [])
          .filter(c => c.document === d.id && c.location === location && c.status === '有效')
          .at(-1);
        return {
          id: d.id + ':' + location,
          document: d.id,
          code: d.code,
          org: d.org,
          date: d.date,
          location,
          lines,
          qty: sum(lines, 'qty'),
          check: latest?.id || '',
          result: latest ? latest.result : '待检查'
        };
      });
    });
}
// F-HAZ-N05: executing an inbound document needs a passing keeper check for every governed location it fills,
// under the rule version in force, covering each material's net inbound quantity (partial receipts consume it).
export function requireInboundChecks(s, d, moves) {
  const net = new Map();
  for (const m of moves || []) {
    const b = (s.batches || []).find(row => row.id === m.batch);
    if (!b || b.transit || !m.location) continue;
    const key = m.location + '\u0000' + m.item;
    const row = net.get(key) || {
      location: m.location,
      item: m.item,
      org: m.org || d.org,
      date: m.date || d.date,
      qty: 0
    };
    row.qty = quantity(row.qty + Number(m.qty || 0));
    net.set(key, row);
  }
  for (const row of net.values()) {
    if (!(row.qty > 0)) continue;
    const rule = ruleAt(s, 'hazardZone', row.location, row.date, row.org);
    if (!rule) continue;
    const record = (s.hazardChecks || [])
      .filter(c => c.document === d.id && c.location === row.location && c.status === '有效')
      .at(-1);
    check(record, `${row.location} 受库区危险物料限制：${d.id} 入库前须由仓管员完成入库安全检查`);
    check(
      record.result === '通过',
      `${d.id} 在 ${row.location} 的入库安全检查结论为不通过，不能入库；请返回选址或拒收`
    );
    check(
      record.rule === rule.id,
      `${row.location} 的库区规则已更新为 V${rule.version}，原检查依据 V${record.ruleVersion} 已失效，请重新检查`
    );
    const checked = sum(
        record.items.filter(i => i.item === row.item),
        'qty'
      ),
      used = quantity(record.consumed?.[row.item] || 0);
    check(
      quantity(checked - used) >= row.qty,
      `${row.item} 本次入库 ${row.qty} kg 超过入库安全检查覆盖的剩余数量 ${quantity(checked - used)} kg，请重新检查`
    );
    record.consumed = {...record.consumed, [row.item]: quantity(used + row.qty)};
  }
}

const reportOutcomes = ['成功', '失败', '未知已接收', '未知未接收'];
// F-HAZ-N05 inbound check by the warehouse keeper; F-HAZ-N06 warning handling and simulated platform report.
export function hazardAction(state, action, payload, user) {
  const s = copy(state);
  let source, detail;
  if (action === 'inboundCheck') {
    const d = s.docs[payload.document];
    check(d, '入库任务不存在');
    user = requireAccess(s, user, 'execute', d, 'HAZ');
    check(user.role === '执行员', '入库安全检查须由仓管员（执行员）办理');
    check(text(payload.requestId), '缺少本次检查标识');
    const content = {
      document: d.id,
      location: text(payload.location),
      items: (payload.items || []).map(r => ({item: text(r.item), qty: quantity(r.qty || 0)})),
      checks: (payload.checks || []).map(r => ({name: text(r.name), basis: text(r.basis), pass: r.pass === true})),
      qualification: text(payload.qualification),
      evidence: text(payload.evidence),
      date: payload.date || s.accessDate || d.date
    };
    const fingerprint = JSON.stringify(content),
      prior = s.hazardChecks.find(r => r.requestId === payload.requestId);
    if (prior) {
      check(prior.fingerprint === fingerprint && prior.executor === user.id, '同一入库安全检查标识对应不同内容');
      return state;
    }
    check(pendingInbound(s, d), '只有已批准、尚未完成入库的任务可以做入库安全检查');
    notApprover(docApprovers(d), user);
    validDate(content.date);
    const rule = ruleAt(s, 'hazardZone', content.location, content.date, d.org);
    check(rule, '该库位在检查日期没有生效的库区危险物料限制，无需入库安全检查');
    check(content.items.length && content.items.every(r => r.item && r.qty > 0), '请逐项填写本次入库物料和基本数量');
    check(
      content.checks.length && content.checks.every(r => r.name && r.basis),
      '请逐项登记检查项及依据；检查项由企业确认后录入，系统不预置'
    );
    check(content.qualification, '请填写检查人员资格');
    check(content.evidence, '请填写检查证据');
    const trial = hazardZoneTrial(s, {
      location: content.location,
      org: d.org,
      date: content.date,
      incoming: content.items,
      rule
    });
    const reasons = [
      ...trial.blocks.map(b => b.detail),
      ...content.checks.filter(r => !r.pass).map(r => '检查项未通过：' + r.name)
    ];
    for (const old of s.hazardChecks.filter(
      r => r.document === d.id && r.location === content.location && r.status === '有效'
    ))
      old.status = '已替代';
    const record = {
      id: nextId(s, 'HAZCHECK'),
      requestId: payload.requestId,
      fingerprint,
      ...content,
      code: d.code,
      org: d.org,
      documentVersion: d.version,
      rule: rule.id,
      ruleVersion: rule.version,
      occupied: trial.occupied,
      after: trial.after,
      capacity: trial.capacity,
      result: reasons.length ? '不通过' : '通过',
      reasons,
      status: '有效',
      executor: user.id,
      consumed: {}
    };
    s.hazardChecks.push(record);
    source = d.id;
    detail = record.id + ' · ' + content.location + ' · ' + record.result;
  } else {
    const w = s.hazardWarnings.find(r => r.id === payload.id);
    check(w, '临界量预警不存在');
    user = requireAccess(s, user, 'save', {org: w.org, location: w.location}, 'HAZ');
    check(user.role === '经办员', '临界量预警由安全专员（经办员）处置和上报');
    source = w.id;
    // A platform send or query carrying a request identifier replays its recorded result on a repeated click; the same
    // identifier with other content (another warning, event, outcome or action) is refused.
    const platformRequest = ['report', 'query'].includes(action) && text(payload.requestId);
    if (platformRequest) {
      const fingerprint = JSON.stringify({
        action,
        warning: w.id,
        ...(action === 'report' ? {eventId: text(payload.eventId), outcome: payload.outcome || '成功'} : {})
      });
      const prior = s.hazardWarnings.flatMap(x => x.report?.history || []).find(h => h.requestId === platformRequest);
      if (prior) {
        check(prior.fingerprint === fingerprint && prior.user === user.id, '同一平台办理标识对应不同内容');
        return state;
      }
      payload = {...payload, fingerprint};
    }
    if (action === 'handleWarning') {
      check(text(payload.requestId), '缺少本次处置标识');
      const content = {
        disposition: text(payload.disposition),
        note: text(payload.note),
        evidence: text(payload.evidence),
        report: text(payload.report),
        reportBasis: text(payload.reportBasis),
        date: payload.date || s.accessDate || w.createdAt
      };
      const fingerprint = JSON.stringify(content);
      if (w.handling?.requestId === payload.requestId) {
        check(w.handling.fingerprint === fingerprint && w.handling.by === user.id, '同一预警处置标识对应不同内容');
        return state;
      }
      check(w.status === '待处置', '该预警已处置');
      check(content.disposition && content.note, '请填写处置方式与处置说明');
      check(content.evidence, '请填写处置证据');
      check(
        ['需上报', '无需上报'].includes(content.report),
        '请选择是否向外部安全平台上报（上报对象与时限待企业确认，由处置人逐次判断并留痕）'
      );
      check(content.report === '需上报' || content.reportBasis, '选择无需上报时请填写依据');
      validDate(content.date);
      const now = hazardZoneTrial(s, {location: w.location, org: w.org, date: content.date});
      w.handling = {
        ...content,
        requestId: payload.requestId,
        fingerprint,
        by: user.id,
        occupiedAtHandling: now.governed ? now.occupied : null
      };
      const reportNeeded = content.report === '需上报';
      w.status = reportNeeded ? '已处置待上报' : '预警已交接';
      detail = w.status;
    } else if (action === 'report') {
      const eventId = text(payload.eventId);
      check(eventId, '外部平台事件标识必填');
      if (w.report?.id === eventId && w.report.status === '已接收（模拟）') return state;
      check(w.status === '已处置待上报', '只有已处置且需上报的预警可以向模拟平台发送');
      let event = w.report;
      if (event && event.id !== eventId) {
        check(event.status !== '结果未知', '原上报事件结果未知，请先查询原事件，不能另建事件绕过');
        check(false, '发送失败的事件请使用同一事件标识重试，不能另建事件');
      }
      check(event?.status !== '结果未知', '结果未知时先查询原事件回执，不能重新发送');
      const outcome = payload.outcome || '成功';
      check(reportOutcomes.includes(outcome), '请选择模拟平台返回结果');
      if (!event)
        w.report = event = {
          id: eventId,
          payload: {
            warning: w.id,
            location: w.location,
            occupied: w.occupied,
            threshold: w.threshold,
            rule: w.rule,
            disposition: w.handling?.disposition
          },
          status: '待发送',
          attempts: 0,
          history: [],
          channel: '模拟安全平台，非真实监管接口'
        };
      event.attempts++;
      const known = s.hazardPlatformReceipts.find(r => r.event === event.id);
      if (known) {
        event.status = '已接收（模拟）';
        event.receipt = known.id;
      } else if (outcome === '失败') event.status = '发送失败';
      else {
        if (outcome !== '未知未接收')
          s.hazardPlatformReceipts.push({
            id: nextId(s, 'SIM-HAZ-ACK'),
            event: event.id,
            warning: w.id,
            at: payload.date || s.accessDate || w.createdAt
          });
        const received = outcome === '成功';
        event.status = received ? '已接收（模拟）' : '结果未知';
        if (received) event.receipt = s.hazardPlatformReceipts.at(-1).id;
      }
      event.history.push({
        action: 'send',
        outcome,
        result: event.status,
        user: user.id,
        ...(platformRequest ? {requestId: platformRequest, fingerprint: payload.fingerprint} : {})
      });
      detail = event.id + ' · ' + event.status;
    } else if (action === 'query') {
      const event = w.report;
      check(event?.status === '结果未知', '只查询结果未知的原上报事件');
      const known = s.hazardPlatformReceipts.find(r => r.event === event.id);
      event.status = known ? '已接收（模拟）' : '发送失败';
      event.receipt = known?.id;
      event.history.push({
        action: 'query',
        result: event.status,
        user: user.id,
        ...(platformRequest ? {requestId: platformRequest, fingerprint: payload.fingerprint} : {})
      });
      detail = event.id + ' · ' + event.status;
    } else throw Error('不支持的受控库区操作');
    if (w.report?.status === '已接收（模拟）' && w.status === '已处置待上报') w.status = '预警已交接';
    w.history.push({action, user: user.id, status: w.status, detail});
  }
  audit(
    s,
    source,
    user,
    {
      inboundCheck: '入库安全检查',
      handleWarning: '处置临界量预警',
      report: '上报模拟安全平台',
      query: '查询模拟平台原事件'
    }[action],
    detail
  );
  s.revision++;
  return s;
}
