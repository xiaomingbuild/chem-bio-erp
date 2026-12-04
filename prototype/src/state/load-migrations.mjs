import rawModules from '../modules.json' with {type: 'json'};
import {headers, lineDefaults} from '../domain/document-model.mjs';
import {audit, nextId} from '../domain/core.mjs';
import {simChangeoverWaits} from '../domain/changeover-wait.mjs';
import {simTrialBatchConversions} from '../domain/trial-batch.mjs';
import {simLimsInbound} from '../domain/lims-inbound.mjs';
import {simVoucherAccounts} from '../domain/voucher-posting.mjs';
import {simBatchNumbering} from '../domain/batch-numbering.mjs';
import {simDemoEvidence} from '../domain/demo-evidence.mjs';
import {initializeDomain} from '../domain/configuration.mjs';
import {migrateResearchRecords} from '../domain/research.mjs';
import {executionKeys} from '../domain/document-edit.mjs';

// Explicit migrations applied when the page opens a stored state (WP-FIX STATE-01). Each one changes only what
// an older save lacks or what older load code wrote into it, and records an audit entry when it changes anything.
// Running them again on a migrated state changes nothing and adds no audit entry.

const editing = d => ['草稿', '已退回'].includes(d.status);
const stable = value =>
  Array.isArray(value)
    ? value.map(stable)
    : value && typeof value === 'object'
      ? Object.fromEntries(
          Object.keys(value)
            .sort()
            .map(key => [key, stable(value[key])])
        )
      : value;
const same = (a, b) => JSON.stringify(stable(a)) === JSON.stringify(stable(b));
const sourcingKeys = ['请购来源', '寻源方式', '推荐供方', '币种', '定标理由'];

// The load code before U2SRC-01 merged page defaults into every stored document (missing header fields from
// headers(), missing line columns from lineDefaults(), and blank sourcing keys). Those values are removed only when
// that alone makes the document equal to its submission snapshot again; the snapshot is then restored as approved.
function withoutInjected(values, approved, defaults) {
  return Object.fromEntries(
    Object.entries(values || {}).filter(
      ([key, value]) =>
        Object.hasOwn(approved || {}, key) ||
        !Object.hasOwn(defaults, key) ||
        JSON.stringify(value) !== JSON.stringify(defaults[key])
    )
  );
}
function restoreLoadDefaultDrift(s) {
  const restored = [];
  for (const d of Object.values(s.docs || {})) {
    const m = rawModules.find(row => row.code === d.code),
      snapshot = d.snapshot;
    if (!m || editing(d) || !snapshot?.fields || !Array.isArray(snapshot.lines) || !Array.isArray(d.lines)) continue;
    if (
      JSON.stringify(d.fields) === JSON.stringify(snapshot.fields) &&
      JSON.stringify(d.lines) === JSON.stringify(snapshot.lines)
    )
      continue;
    if (d.lines.length !== snapshot.lines.length) continue;
    const fieldDefaults = d.code === 'SRC' ? Object.fromEntries(sourcingKeys.map(key => [key, ''])) : headers(m);
    const fields = withoutInjected(d.fields, snapshot.fields, fieldDefaults);
    const lines =
      d.code === 'SRC'
        ? d.lines
        : d.lines.map((line, i) => withoutInjected(line, snapshot.lines[i], lineDefaults(m.kind, i)));
    if (!same(fields, snapshot.fields) || !same(lines, snapshot.lines)) continue;
    // A column that execution writes after approval may legitimately be absent from the snapshot; when such a
    // column holds the page default it cannot be told apart from a load default, so the document is left alone.
    const addedFields = Object.keys(d.fields).filter(key => !Object.hasOwn(snapshot.fields, key));
    const addedLines = d.lines.flatMap((line, i) =>
      Object.keys(line).filter(key => !Object.hasOwn(snapshot.lines[i], key))
    );
    const written = new Set([...executionKeys(m), ...(d.code === 'ISS' ? ['issueValue', 'price'] : [])]);
    if (addedFields.some(key => m.executionFields.includes(key)) || addedLines.some(key => written.has(key))) continue;
    const added = [
      ...addedFields,
      ...d.lines.flatMap((line, i) =>
        Object.keys(line)
          .filter(key => !Object.hasOwn(snapshot.lines[i], key))
          .map(key => `${line.id || i + 1}.${key}`)
      )
    ];
    d.fields = structuredClone(snapshot.fields);
    d.lines = structuredClone(snapshot.lines);
    const event = audit(
      s,
      d.id,
      null,
      '加载迁移：恢复批准正文',
      `旧版加载补入的页面默认值已移除，表头与明细恢复为第 ${snapshot.version ?? d.version} 版送审快照${added.length ? '；移除：' + added.join('、') : '（仅字段顺序不同）'}`
    );
    event.migration = 'STATE-01-load-default-drift';
    restored.push(d.id);
  }
  return restored;
}

function migrateResearch(s) {
  if (!Array.isArray(s.researchPlans) || !Array.isArray(s.researchTrials) || !Array.isArray(s.researchTransfers))
    return [];
  const linked = migrateResearchRecords(s);
  if (linked.length) {
    const event = audit(
      s,
      undefined,
      null,
      '加载迁移：补登研发版本记录',
      `旧存档研发记录补登方案、试验或转移关联：${linked.join('、')}；项目表头与明细未改`
    );
    event.migration = 'STATE-01-research-links';
  }
  return linked;
}

// Saves made before a configuration type existed receive the demo (SIM) configuration rows; each row keeps its
// SIM or 演练 evidence and the backfill is recorded, so it is never mistaken for an enterprise-confirmed setting.
// initializeDomain also upgrades existing rows in place (for example the strict inspection-standard contract) and
// fills organization tables an older save lacks; those changes are listed in the same audit entry.
function completeDomainConfiguration(s) {
  const rows = new Map((s.configuration || []).map(row => [row.id, JSON.stringify(row)])),
    version = s.domainVersion;
  const tables = new Map(
    Object.keys(s)
      .filter(key => !['configuration', 'events', 'domainVersion', 'sequences'].includes(key))
      .map(key => [key, JSON.stringify(s[key])])
  );
  initializeDomain(s);
  const added = (s.configuration || []).filter(row => !rows.has(row.id)).map(row => row.id);
  const upgraded = (s.configuration || [])
    .filter(row => rows.has(row.id) && rows.get(row.id) !== JSON.stringify(row))
    .map(row => row.id);
  const filled = Object.keys(s).filter(
    key =>
      !['configuration', 'events', 'domainVersion', 'sequences'].includes(key) &&
      tables.get(key) !== JSON.stringify(s[key])
  );
  if (added.length || upgraded.length || filled.length || version !== s.domainVersion) {
    const parts = [
      `旧存档缺少的演示配置已按原型规则补登（均为 SIM/演练配置，正式启用前须企业确认）：${added.join('、') || '无'}`
    ];
    if (upgraded.length) parts.push(`既有配置按现行结构补齐（内容与版本号不变）：${upgraded.join('、')}`);
    if (filled.length) parts.push(`补登数据：${filled.join('、')}`);
    if (version !== s.domainVersion) parts.push(`业务域版本 ${version ?? '无'} → ${s.domainVersion}`);
    const event = audit(s, undefined, null, '加载迁移：补登演示配置', parts.join('；'));
    event.migration = 'STATE-01-domain-configuration';
  }
  return [...added, ...upgraded];
}

// WP-FIX POST-AUD-3 (STATE-01): the configuration types added by the WP-FIX closeout (changeover waits, trial-batch conversion
// and LIMS inbound scope from qa11-config; voucher accounts, batch-number rules and demo evidence text from ui-p2) are
// published only by createInitialState, so a save made before them would block every automatic voucher, PO→RCV batch
// numbering and plan release. Each missing type + business key + organization receives the same SIM record a new demo
// state carries (SIM evidence, sourceConfirmed false) and the backfill is audited. A record the save already has for that
// type, key and organization — whatever its status or version — is never replaced or duplicated.
const closeoutSimConfigurations = () => [
  ...simChangeoverWaits(),
  ...simTrialBatchConversions(),
  ...simLimsInbound(),
  ...simVoucherAccounts(),
  ...simBatchNumbering(),
  ...simDemoEvidence()
];
function completeCloseoutConfiguration(s) {
  if (!Array.isArray(s.configuration) || !s.organization) return [];
  const added = [];
  for (const [type, key, name, content, status, evidence] of closeoutSimConfigurations()) {
    if (s.configuration.some(row => row.type === type && row.key === key && row.org === s.organization)) continue;
    let id = nextId(s, 'CFG');
    while (s.configuration.some(row => row.id === id)) id = nextId(s, 'CFG');
    const row = {
      id,
      type,
      key,
      name,
      content: structuredClone(content),
      version: 1,
      status,
      effective: '2026-01-01',
      org: s.organization,
      maker: 'u1',
      reviewer: 'u2',
      publisher: 'u5',
      evidence,
      history: [],
      sourceKind: '演示资料',
      sourceConfirmed: false
    };
    s.configuration.push(row);
    added.push(row);
  }
  if (added.length) {
    const types = [...new Set(added.map(row => row.type))];
    const event = audit(
      s,
      undefined,
      null,
      '加载迁移：补登演示配置',
      `旧存档缺少收尾新增的配置类型（${types.join('、')}），已按新建演示状态补登 SIM 记录（正式启用前须企业确认）：${added.map(row => row.id + ' ' + row.type + '/' + row.key).join('、')}；既有同类型、同业务编码、同组织的记录未改动`
    );
    event.migration = 'STATE-01-closeout-configuration';
  }
  return added.map(row => row.id);
}

export function applyLoadMigrations(s) {
  if (!s?.docs || !Array.isArray(s.events)) return s;
  completeDomainConfiguration(s);
  completeCloseoutConfiguration(s); // WP-FIX POST-AUD-3
  restoreLoadDefaultDrift(s);
  migrateResearch(s);
  return s;
}
