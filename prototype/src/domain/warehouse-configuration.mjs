import {requireThat as check, validDate} from './core.mjs';
import {resolveConfiguration, ruleAt, configurationFingerprint} from './configuration-rules.mjs';

const text = value => String(value ?? '').trim();
const today = (s, on) => [s.accessDate || '2026-09-30', on].filter(Boolean).sort().at(-1) || '2026-09-30';
// Business-date versions and a current forced stop are different checks. Invalid
// rules are never rendered as selectable locations or revived from an older row.
export function activeWarehouseRules(s, org, on = s.accessDate || '2026-09-30') {
  validDate(on);
  const current = today(s, on),
    all = (s.configuration || []).filter(r => r.type === 'warehouse' && r.org === org),
    rows = [];
  for (const key of new Set(all.map(r => r.key))) {
    const versions = all.filter(r => r.key === key);
    let rule;
    if (versions.some(r => r.contractVersion === 1 || Object.keys(r.scope || {}).length)) {
      if (resolveConfiguration(s, {type: 'warehouse', key, org, date: current}).code === 'RETIRED') continue;
      const result = resolveConfiguration(s, {type: 'warehouse', key, org, date: on});
      if (!result.ok) continue;
      rule = result.rule;
    } else {
      const latest = versions
        .filter(r => r.effective <= on && ['有效', '停用', '已停用'].includes(r.status))
        .sort((a, b) => b.effective.localeCompare(a.effective) || b.version - a.version)[0];
      if (
        (latest && latest.status !== '有效') ||
        versions.some(
          r =>
            r.retiredAt &&
            r.retiredAt <= current &&
            !versions.some(next => next.status === '有效' && next.effective > r.effective && next.effective <= current)
        )
      )
        continue;
      try {
        rule = ruleAt(s, 'warehouse', key, on, org);
      } catch {
        continue;
      }
    }
    if (!rule || Object.keys(rule.scope || {}).length || (rule.retiredAt && rule.retiredAt <= current)) continue;
    rows.push(rule);
  }
  const counts = new Map();
  for (const r of rows)
    for (const location of new Set(r.content.locations || [])) counts.set(location, (counts.get(location) || 0) + 1);
  return rows.filter(r => (r.content.locations || []).every(location => counts.get(location) === 1));
}
export function warehouseLocations(s, org, on) {
  return [...new Set(activeWarehouseRules(s, org, on).flatMap(r => r.content.locations || []))];
}
export function warehouseLocationValid(s, org, location, on, quarantine = false) {
  return activeWarehouseRules(s, org, on).some(
    r => r.content.locations?.includes(location) && (!quarantine || r.content.quarantineLocations?.includes(location))
  );
}

const terminal = new Set(['已完成', '已结账', '已关闭', '已执行']);
const excluded = new Set(['已取消', '已作废', '已驳回']);
const fieldKeys = ['仓库', '库位', '调出位置', '调入位置', '收货地点', '范围', '来源罐', '目标罐', '位置', '盘点范围'];
function referenced(s, document, names) {
  const lineHit = line =>
    names.has(line?.location) ||
    names.has(line?.destination) ||
    names.has(line?.name) ||
    [line?.batch, line?.transitBatch, line?.sourceBatch].some(id => {
      const b = (s.batches || []).find(b => b.id === id);
      return b && (names.has(b.location) || names.has(b.destination));
    });
  const parts = [document, document.snapshot].filter(Boolean);
  if (
    parts.some(
      d =>
        fieldKeys.some(key => names.has(d.fields?.[key])) ||
        (d.lines || []).some(lineHit) ||
        (d.countScope?.rows || []).some(lineHit)
    )
  )
    return true;
  if ((document.transfer?.lines || []).some(lineHit)) return true;
  if ((document.payload?.outputs || []).some(lineHit) || (document.payload?.inputs || []).some(lineHit)) return true;
  return (s.workOrders?.[document.id]?.materialLots || []).some(lineHit);
}
function currentResourceSources(s, org, on) {
  const rows = (s.published || []).filter(r => r.code === 'RM' && r.org === org),
    identity = r => r.resourceIdentity || r.source || r.id;
  const stopped = new Set(rows.filter(r => r.status === '停用').map(identity)),
    groups = new Map();
  for (const r of rows.filter(
    r =>
      r.status === '有效' &&
      !stopped.has(identity(r)) &&
      (r.fields?.['生效日期'] || s.docs?.[r.source]?.date || '0000-01-01') <= on
  )) {
    const old = groups.get(identity(r));
    if (!old || Number(r.resourceVersion || r.version || 1) > Number(old.resourceVersion || old.version || 1))
      groups.set(identity(r), r);
  }
  return new Set([...groups.values()].map(r => r.source));
}
function references(s, rule, names) {
  const on = today(s, rule.effective),
    masters = currentResourceSources(s, rule.org, on),
    open = [],
    historical = [];
  for (const d of Object.values(s.docs || {}).filter(
    d => d.org === rule.org && !excluded.has(d.status) && referenced(s, d, names)
  )) {
    const live = masters.has(d.id) || (d.code === 'WARN' && d.warningRule?.status === '有效');
    (terminal.has(d.status) && !live ? historical : open).push(d.id);
  }
  for (const r of (s.stockTransformations || []).filter(
    r => r.org === rule.org && !excluded.has(r.status) && referenced(s, r, names)
  ))
    (terminal.has(r.status) ? historical : open).push(r.id);
  for (const key of new Set(
    (s.configuration || [])
      .filter(r => r.type === 'hazardZone' && r.org === rule.org && names.has(r.key))
      .map(r => r.key)
  )) {
    try {
      const r = ruleAt(s, 'hazardZone', key, on, rule.org);
      if (r) open.push(r.id);
    } catch {
      for (const r of s.configuration.filter(
        r => r.type === 'hazardZone' && r.org === rule.org && r.key === key && r.status === '有效'
      ))
        open.push(r.id);
    }
  }
  const stocks = (s.batches || [])
    .filter(b => b.org === rule.org && (names.has(b.location) || names.has(b.destination)))
    .map(b => b.id);
  return {open: [...new Set(open)], historical: [...new Set(historical)], stocks};
}
// A copied draft is a proposal, not a location owner. Publication history is
// selected independently of its copy pointer, including after retirement.
function publishedWarehouseHistory(s, rule) {
  return (s.configuration || [])
    .filter(r => r.id !== rule.id && r.type === 'warehouse' && r.org === rule.org && r.key === rule.key)
    .filter(r => {
      const publication =
        (r.history || []).some(e => e.action === 'publish') ||
        (s.configRuns || []).some(e => e.config === r.id && e.action === 'publish') ||
        (s.events || []).some(e => e.document === r.id && e.action === '配置publish');
      const claimed =
        ['有效', '停用', '已停用'].includes(r.status) || !!r.retiredAt || !!r.publishedFingerprint || publication;
      if (!claimed) return false;
      const strictPublication =
        r.contractVersion === 1 || !!r.approvedFingerprint || !!r.publishedFingerprint || publication;
      if (strictPublication) {
        const fingerprint = configurationFingerprint(r);
        check(
          publication && r.approvedFingerprint === fingerprint && r.publishedFingerprint === fingerprint,
          '既有仓库发布来源或批准指纹已失效，须先核对原版本'
        );
      } else check(!r.contractVersion, '既有仓库发布契约版本不受支持');
      return true;
    });
}
export function warehouseConfigurationImpact(s, rule) {
  const versions = publishedWarehouseHistory(s, rule);
  const names = new Set(
    [rule, ...versions].flatMap(r => [r.content.name, ...(r.content.locations || [])]).filter(Boolean)
  );
  return references(s, rule, names);
}
export function validateWarehouseConfiguration(s, r) {
  const c = r.content,
    locations = c.locations;
  check(
    Array.isArray(locations) &&
      locations.length > 0 &&
      locations.every(v => typeof v === 'string' && text(v) && v === text(v)) &&
      new Set(locations).size === locations.length,
    '库位须逐项填写非空名称，不能重复或含首尾空格'
  );
  check(
    !c.quarantineLocations ||
      (Array.isArray(c.quarantineLocations) &&
        new Set(c.quarantineLocations).size === c.quarantineLocations.length &&
        c.quarantineLocations.every(l => locations.includes(l))),
    '隔离库位必须属于该仓库的有效库位清单'
  );
  if (r.contractVersion === 1) {
    check(text(c.name) && text(c.name) === c.name, '请填写无首尾空格的仓库名称');
    check(!Object.keys(r.scope || {}).length, '仓库配置暂仅支持明确组织范围，不能设置未被库位业务支持的细范围');
  }
  if (text(c.custodian)) check(text(c.custodian) !== text(c.owner || '本法人'), '外部代储仓的保管方须独立于货主');
  for (const other of (s.configuration || []).filter(
    o => o.id !== r.id && o.type === 'warehouse' && o.org === r.org && o.key !== r.key && o.status === '有效'
  )) {
    const nextDates = (s.configuration || [])
      .filter(
        next =>
          next.type === 'warehouse' &&
          next.org === other.org &&
          next.key === other.key &&
          next.status === '有效' &&
          next.effective > other.effective
      )
      .map(next => next.effective);
    const start = [r.effective, other.effective].sort().at(-1),
      end = [
        r.ended || '9999-12-31',
        other.ended || '9999-12-31',
        other.retiredAt || '9999-12-31',
        ...nextDates
      ].sort()[0];
    if (start >= end) continue;
    check(
      !locations.some(l => other.content.locations?.includes(l)),
      '同一生效范围的库位不能属于多个仓库：' + other.key
    );
  }
}
export function requireWarehouseChangeSafe(s, r, {retire = false} = {}) {
  const history = publishedWarehouseHistory(s, retire ? {...r, id: null} : r),
    resolved = resolveConfiguration(
      {...s, configuration: (s.configuration || []).filter(x => x.id !== r.id)},
      {type: 'warehouse', key: r.key, org: r.org, date: r.effective}
    );
  check(
    !['CONFLICT', 'APPROVAL_INVALID', 'CONTEXT_INCOMPLETE', 'INVALID_DATE'].includes(resolved.code),
    resolved.message
  );
  // An expired or forcibly stopped published warehouse still owns its physical
  // positions; a draft chain cannot erase that responsibility.
  const previous = resolved.ok
    ? history.find(x => x.id === resolved.rule.id)
    : history
        .filter(x => x.effective <= r.effective)
        .sort((a, b) => b.effective.localeCompare(a.effective) || b.version - a.version)[0];
  const base = retire ? r : previous;
  if (!base) return;
  const before = base.content,
    after = retire ? {locations: [], quarantineLocations: []} : r.content;
  const custody =
    text(before.owner || '本法人') !== text(after.owner || '本法人') ||
    text(before.custodian) !== text(after.custodian);
  const affected = (before.locations || []).filter(
    l =>
      retire ||
      custody ||
      !after.locations.includes(l) ||
      !!before.quarantineLocations?.includes(l) !== !!after.quarantineLocations?.includes(l)
  );
  if (!affected.length) return;
  const names = new Set(affected);
  if (retire || custody || (before.locations || []).every(l => names.has(l))) names.add(before.name);
  const impact = references(s, r, names);
  check(
    !impact.stocks.some(id => Number(s.batches.find(b => b.id === id)?.qty) > 0),
    '库位仍有实物或在途库存，不能移除、停用或改变隔离用途及保管货权；请先完成合法库存处理'
  );
  check(!impact.open.length, '库位仍被未完成业务或现用资源、预警、库区规则引用；请先完成、撤回或批准替代引用');
}
