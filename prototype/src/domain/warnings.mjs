import {activeWarehouseRules} from './warehouse-configuration.mjs';
// F-WARN: inventory warning rules are versioned documents. The draft names one warning type, a scope, the task owner
// and per-item thresholds (N01, all entered by the user — the source forbids enterprise defaults); submission checks
// them and freezes a read-only trial of the objects the rule would hit (N02/N03); the reviewer approves the version
// (N04); the executor enables it, which supersedes the older version of the same type and scope and runs the first
// scan; scans create one task per rule version and object, claimed by the designated owner (N05); a quality reviewer
// hands each task to re-inspection (QC), disposition (MRB) or replenishment (PR), or closes it with a reason (N06).
import {copy, requireThat as check, quantity, nextId, validDate, audit, notApprover, docApprovers} from './core.mjs';
import {requireAccess, moduleAllowed, operationAllowed} from './authorization.mjs';
import {inventoryStatus, holdStock, prepareStock} from './inventory.mjs';
import {derived} from './document-create.mjs';
import {users, effectiveUser} from './context.mjs';

export const warningTypes = ['临期', '到期', '安全库存', '呆滞'];
export const warningDecisions = ['交复检', '交处置', '交补料', '关闭'];
export const warningThresholdUnit = type => ({临期: '天', 呆滞: '天', 安全库存: 'kg', 到期: '不设阈值'})[type] || '';
const blank = value => value === '' || value == null;
const days = (from, to) => Math.round((Date.parse(to + 'T00:00:00Z') - Date.parse(from + 'T00:00:00Z')) / 86400000);
const warehouses = (s, org, on) => activeWarehouseRules(s, org || s.organization, on);
// A scope is a configured warehouse (all its locations) or one location of it.
export function warningScopes(s, org, on) {
  return [...new Set(warehouses(s, org, on).flatMap(r => [r.content.name, ...(r.content.locations || [])]))];
}
const inScope = (s, scope, org, location, on) =>
  warehouses(s, org, on).some(
    r => (r.content.locations || []).includes(location) && (location === scope || r.content.name === scope)
  );
// The owner claims the tasks of the rule: a warehouse executor holding WARN execution rights.
export function warningOwnerChoices(s) {
  return users
    .map(u => effectiveUser(s, u))
    .filter(u => u.role === '执行员' && !u.expired && operationAllowed(u, 'execute') && moduleAllowed(u, 'WARN'));
}
export function warningOwner(s, name) {
  const base = users.find(u => u.name === name) || users.find(u => effectiveUser(s, u).name === name);
  return base ? effectiveUser(s, base) : null;
}
export const warningRuleKey = d => [d.org, d.fields?.['预警类型'], d.fields?.['范围']].join('|');
function ruleOf(d, fields = d.fields, lines = d.lines) {
  return {
    type: fields['预警类型'],
    scope: fields['范围'],
    owner: fields['责任人'],
    org: d.org,
    lines: (lines || []).map(l => ({
      id: l.id,
      item: l.item,
      threshold: blank(l.threshold) ? null : Number(l.threshold)
    }))
  };
}

// F-WARN-N02: one type per rule, a valid scope and owner, thresholds by type, no second open version of the same rule.
export function validateWarningRule(s, d) {
  const r = ruleOf(d);
  check(warningTypes.includes(r.type), '请选择预警类型：临期、到期、安全库存、呆滞分开设置，每张规则单只设一种');
  check(warningScopes(s, d.org, d.date).includes(r.scope), '请选择本组织有效的仓库或库位作为预警范围');
  const owner = warningOwner(s, r.owner);
  check(
    owner &&
      owner.role === '执行员' &&
      !owner.expired &&
      operationAllowed(owner, 'execute') &&
      moduleAllowed(owner, 'WARN') &&
      (!owner.scope || owner.scope === d.org),
    '预警任务责任人须为本组织具有库存预警执行授权的仓储岗位（执行员）'
  );
  check(r.lines.length > 0, '请至少添加一个预警物料');
  const items = new Set();
  for (const [index, line] of r.lines.entries()) {
    const row = `第${index + 1}行：`;
    check(String(line.item || '').trim(), row + '请选择物料');
    check(!items.has(line.item), row + '物料 ' + line.item + ' 重复，同一规则每个物料只设一个阈值');
    items.add(line.item);
    if (r.type === '到期') check(line.threshold == null, row + '到期预警按批次有效期判定，不设阈值，请清空预警阈值');
    else {
      check(
        line.threshold != null && Number.isFinite(line.threshold) && line.threshold > 0,
        row + '请填写大于零的预警阈值（' + warningThresholdUnit(r.type) + '；数值由业务确认，系统不设默认）'
      );
      if (r.type !== '安全库存') check(Number.isInteger(line.threshold), row + r.type + '阈值按整天数填写');
    }
  }
  const pending = Object.values(s.docs).find(
    o =>
      o.code === 'WARN' &&
      o.id !== d.id &&
      o.org === d.org &&
      ['待审核', '已批准'].includes(o.status) &&
      warningRuleKey(o) === warningRuleKey(d)
  );
  check(
    !pending,
    '同一预警类型与范围已有待审核或待启用的规则版本' + (pending ? ' ' + pending.id : '') + '，请先完成或撤回该版本'
  );
  return {...r, ownerId: owner.id};
}

function openingDate(s, b) {
  return (s.openingStocks || []).some(o => o.id === b.id) ? (s.openingPeriod || '2026-09') + '-01' : null;
}
function lastMovement(s, b) {
  return (
    [b.date, openingDate(s, b), ...(s.moves || []).filter(m => m.batch === b.id).map(m => m.date)]
      .filter(Boolean)
      .sort()
      .at(-1) || null
  );
}
// F-WARN-N03: the objects a rule hits on a date. Read only — safe stock is compared with available quantity and is
// never reserved or deducted again ("安全库存只预警不重复扣可用量").
export function warningObjects(s, rule, asOf) {
  validDate(asOf);
  const thresholds = new Map(rule.lines.map(l => [l.item, l.threshold]));
  const stock = s.batches.filter(
    b =>
      b.org === rule.org &&
      thresholds.has(b.item) &&
      quantity(b.qty) > 0 &&
      !b.transit &&
      inScope(s, rule.scope, rule.org, b.location, asOf)
  );
  const rows = [],
    row = (b, observed, threshold, basis) => ({
      object: b ? '批次:' + b.id : '',
      type: rule.type,
      item: b?.item,
      batch: b?.id || '',
      location: b?.location || rule.scope,
      qty: b ? quantity(b.qty) : null,
      expires: b?.expires || '',
      observed,
      threshold,
      basis
    });
  if (rule.type === '安全库存') {
    for (const [item, threshold] of thresholds) {
      const available = quantity(
        stock.filter(b => b.item === item).reduce((n, b) => n + inventoryStatus(s, b, undefined, asOf).available, 0)
      );
      if (available < threshold)
        rows.push({
          ...row(
            null,
            available,
            threshold,
            `范围内可用 ${available} kg，低于安全库存 ${threshold} kg（只预警，不占用可用量）`
          ),
          object: '物料:' + item,
          item
        });
    }
    return rows;
  }
  for (const b of stock) {
    const threshold = thresholds.get(b.item);
    if (rule.type === '临期' && b.expires && b.expires >= asOf && days(asOf, b.expires) <= threshold)
      rows.push(row(b, days(asOf, b.expires), threshold, `有效期 ${b.expires}，距基准日 ${days(asOf, b.expires)} 天`));
    if (rule.type === '到期' && b.expires && b.expires < asOf)
      rows.push(row(b, days(b.expires, asOf), null, `有效期 ${b.expires} 已过 ${days(b.expires, asOf)} 天`));
    if (rule.type === '呆滞') {
      const last = lastMovement(s, b);
      if (last && days(last, asOf) >= threshold)
        rows.push(row(b, days(last, asOf), threshold, `最近库存移动 ${last}，已 ${days(last, asOf)} 天未动`));
    }
  }
  return rows;
}
export const warningBasisNote = type =>
  type === '呆滞'
    ? '呆滞按批次最近一次库存移动（含收发、调拨、盘点调整及期初）计算；口径待企业确认'
    : type === '临期'
      ? '临期含基准日当天到期的批次'
      : '';
export function warningTrial(s, d, asOf = d.date) {
  const rule = ruleOf(d),
    rows = warningObjects(s, rule, asOf);
  return {
    asOf,
    rule: copy(rule),
    rows,
    note: warningBasisNote(rule.type),
    fingerprint: JSON.stringify({asOf, rule, rows})
  };
}
// F-WARN-N02/N03: submission validates the rule and freezes the trial; nothing is reserved, frozen or created.
export function submitWarningRule(s, d) {
  validateWarningRule(s, d);
  return warningTrial(s, d, d.date);
}
// Versions of the same rule that the approval of this one would replace.
export const warningSuperseded = (s, d) =>
  Object.values(s.docs).filter(
    o =>
      o.code === 'WARN' && o.id !== d.id && o.warningRule?.status === '有效' && o.warningRule.key === warningRuleKey(d)
  );

const closedTask = (s, t) => t.status === '已关闭' || (!!t.handoff && s.docs[t.handoff.id]?.status === '已完成');
// Task statuses: 待认领 → 待质量评审 (claimed) → 已承接 (handed to QC/MRB/PR) or 已关闭. A hand-off whose derived
// document was cancelled returns the task to quality review; the earlier review stays in its history.
export function warningTaskState(s, t) {
  if (t.handoff) {
    const doc = s.docs[t.handoff.id];
    if (!doc || doc.status === '已取消') return '待质量评审';
  }
  return t.status;
}
function scan(s, d, user, {asOf, requestId}) {
  validDate(asOf);
  check(asOf >= d.date, '扫描基准日不能早于规则业务日期');

  const fingerprint = JSON.stringify({rule: d.id, asOf}),
    prior = s.warningScans.find(r => r.requestId === requestId);
  if (prior) {
    check(prior.fingerprint === fingerprint, '同一扫描请求对应不同规则或基准日，请重新发起扫描');
    return {record: prior, replay: true};
  }
  const rows = warningObjects(s, ruleOf(d), asOf),
    record = {
      id: nextId(s, 'WARNSCAN'),
      requestId,
      fingerprint,
      rule: d.id,
      asOf,
      hits: rows.length,
      created: [],
      by: user.id
    };
  for (const row of rows) {
    // F-WARN-N05: one open task per rule and object (any version of the rule); once that task is closed or its
    // hand-off completed, a recurring hit opens a new occurrence. How often to scan stays enterprise policy.
    if (s.warningTasks.some(t => t.ruleKey === d.warningRule.key && t.object === row.object && !closedTask(s, t)))
      continue;
    const occurrence = s.warningTasks.filter(t => t.rule === d.id && t.object === row.object).length + 1;
    const task = {
      id: nextId(s, 'WARNTASK'),
      rule: d.id,
      ruleKey: d.warningRule.key,
      org: d.org,
      ...copy(row),
      occurrence,
      asOf,
      scan: record.id,
      owner: d.warningRule.owner,
      ownerName: d.fields['责任人'],
      status: '待认领',
      history: [{action: '扫描生成', by: user.id, on: asOf}],
      reviews: []
    };
    // "到期冻结": the in-stock range of an expired lot is held; only a quality disposition or an approved release lifts it.
    if (row.type === '到期' && row.batch) {
      const b = s.batches.find(x => x.id === row.batch);
      prepareStock(s, b);
      if (b.ranges.length)
        task.hold = holdStock(s, b, task.id, {
          ranges: copy(b.ranges),
          reason: '到期冻结：' + task.id + '（规则 ' + d.id + '）',
          kind: '效期冻结'
        }).id;
    }
    s.warningTasks.push(task);
    record.created.push(task.id);
  }
  s.warningScans.push(record);
  return {record, replay: false};
}
// F-WARN-N05: the executor (not an approver of the version) enables the approved rule; the first scan runs with it.
export function enableWarningRule(s, d, user, {asOf}) {
  const rule = validateWarningRule(s, d);
  check(d.warningTrial, '规则缺少提交时的试算结果，请撤回后重新提交');
  const superseded = warningSuperseded(s, d);
  for (const old of superseded) {
    old.warningRule.status = '已被替代';
    old.warningRule.supersededBy = d.id;
    old.execution = '已被 ' + d.id + ' 替代';
    old.version++;
  }
  d.warningRule = {
    key: warningRuleKey(d),
    status: '有效',
    owner: rule.ownerId,
    enabledBy: user.id,
    enabledOn: asOf,
    supersedes: superseded.map(o => o.id)
  };
  const {record} = scan(s, d, user, {asOf, requestId: d.id + '-ENABLE'});
  return record;
}
// QC execution may set an expiry for a lot without one or shorten it, never move it later: "临期不能擅自延长效期；
// 复检不自动延长标签期限". A controlled extension approval is enterprise policy the prototype does not provide.
export function requireNoExpiryExtension(batch, next) {
  check(
    !batch?.expires || !next || String(next) <= batch.expires,
    '检验或复检不得延长批次原标签有效期（' + batch?.expires + '）；有效期延长须经企业确认的受控审批，原型未提供该通道'
  );
}

// Panel actions on an enabled rule: scan (N05), claim (N05), decide (N06). Same requestId with other content is refused.
export function warningAction(state, action, payload, user, modules) {
  const s = copy(state);
  const task = s.warningTasks.find(t => t.id === payload.task),
    d = s.docs[payload.document || task?.rule];
  check(d?.code === 'WARN', '预警规则不存在');
  user = requireAccess(s, user, action === 'decide' ? 'approve' : 'execute', d, 'WARN');
  check(!user.scope || user.scope === d.org, '不在该预警规则的组织范围');
  const requestId = String(payload.requestId || '').trim();
  check(requestId, '缺少本次办理标识');
  if (action === 'scan') {
    check(user.role === '执行员', '预警扫描须由仓储执行岗位办理');
    notApprover(docApprovers(d), user);
    check(d.status === '已完成' && d.warningRule?.status === '有效', '规则版本未生效或已被替代，不能扫描');
    const asOf = validDate(payload.asOf),
      {record, replay} = scan(s, d, user, {asOf, requestId});
    if (replay) return state;
    audit(
      s,
      d.id,
      user,
      '运行预警扫描',
      `基准日 ${asOf}：命中 ${record.hits} 项，新建任务 ${record.created.length} 项`
    );
  } else {
    check(task && task.rule === d.id, '预警任务不存在');
    const t = task,
      on = validDate(payload.date || s.accessDate || t.asOf);
    check(on >= t.asOf, '办理日期不能早于任务扫描基准日');
    if (action === 'claim') {
      if (t.claim?.requestId === requestId) {
        check(t.claim.by === user.id, '同一认领标识对应不同办理人');
        return state;
      }
      check(
        user.role === '执行员' && user.id === t.owner,
        '预警任务只能由规则指定的责任人认领；需转交请由业务主管发起规则新版本调整责任人'
      );
      notApprover(docApprovers(d), user);
      check(t.status === '待认领', '该任务已被认领或已处理');
      t.claim = {requestId, by: user.id, on};
      t.status = '待质量评审';
      t.history.push({action: '认领', by: user.id, on});
      audit(s, d.id, user, '认领预警任务', t.id + ' · ' + t.object);
    } else if (action === 'decide') {
      const decision = payload.decision,
        reason = String(payload.reason || '').trim(),
        qty = blank(payload.qty) ? null : quantity(payload.qty);
      const fingerprint = JSON.stringify({decision, qty, reason, on}),
        prior = (t.reviews || []).find(r => r.requestId === requestId);
      if (prior) {
        check(prior.fingerprint === fingerprint && prior.by === user.id, '同一评审标识对应不同评审内容');
        return state;
      }
      check(user.role === '审核员', '预警任务评审须由质量审核岗位办理');
      check(user.id !== t.claim?.by && user.id !== d.maker, '质量评审人不能是任务认领人或规则经办人');
      const current = warningTaskState(s, t);
      check(
        current === '待质量评审',
        current === '待认领' ? '任务尚未被责任人认领' : '该任务已交下游或已关闭，不能重复评审'
      );
      check(warningDecisions.includes(decision), '请选择评审结论：交复检、交处置、交补料或关闭');
      check(reason, '请填写评审依据');
      const b = t.batch ? s.batches.find(x => x.id === t.batch) : null;
      let child = null;
      if (decision === '交复检') {
        check(b, '安全库存预警没有具体批次，不能交复检');
        // The re-inspection never carries a new expiry: requireNoExpiryExtension stops a later date at QC.
        child = derived(s, modules, d, 'QC', {'批次': b.id, '检验类型': '复检'});
      } else if (decision === '交处置') {
        check(b, '安全库存预警没有具体批次，不能交处置');
        check(qty > 0 && qty <= quantity(b.qty), '处置数量须大于零且不超过批次当前数量 ' + quantity(b.qty) + ' kg');
        child = derived(
          s,
          modules,
          d,
          'MRB',
          {
            '批次': b.id,
            '处置数量': qty,
            '处置方式': '',
            '限定客户': '',
            '原因': '预警任务 ' + t.id + '：' + reason,
            '风险依据': '',
            '让步安全结论': '',
            '检验版本': ''
          },
          [{id: 'L1', batch: b.id, qty, method: '', reason}]
        );
      } else if (decision === '交补料') {
        check(t.type === '安全库存', '只有安全库存预警可交采购补料');
        check(qty > 0, '请填写补料需求数量（由评审人按业务确认录入，系统不计算再订货量）');
        child = derived(s, modules, d, 'PR', {'用途': '安全库存补充', '需求日期': on}, [
          {id: 'L1', item: t.item, spec: '', unit: 'kg', packageSpec: '', qty, price: '', due: on, location: ''}
        ]);
      } else check(t.type !== '到期' || !(quantity(b?.qty || 0) > 0), '到期批次仍有库存，须交复检或处置，不能直接关闭');
      if (child) {
        child.date = on;
        child.warningTask = t.id;
        child.warningSource = {
          warningTask: t.id,
          rule: d.id,
          type: t.type,
          object: t.object,
          observed: t.observed,
          threshold: t.threshold
        };
      }
      const handoff = child ? {code: child.code, id: child.id} : null;
      t.reviews.push({requestId, fingerprint, decision, qty, reason, by: user.id, on, handoff});
      t.handoff = handoff;
      const closing = decision === '关闭';
      t.status = closing ? '已关闭' : '已承接';
      t.history.push({action: '质量评审：' + decision, by: user.id, on, handoff: handoff?.id || ''});
      audit(s, d.id, user, '评审预警任务', t.id + ' → ' + decision + (handoff ? ' ' + handoff.id : '') + '：' + reason);
    } else throw Error('不支持的预警任务操作');
  }
  d.version++;
  s.revision++;
  return s;
}

// Who may act on a task from the workbench: the owner claims (never an approver of the rule), a quality reviewer reviews.
function canClaim(d, t, user) {
  try {
    check(user.role === '执行员' && user.id === t.owner, '');
    notApprover(docApprovers(d), user);
    return true;
  } catch {
    return false;
  }
}
// Workbench rows: tasks waiting for their owner's claim, and claimed tasks waiting for quality review.
export function warningQueueRows(s, user, stage) {
  return (s.warningTasks || [])
    .filter(t => (stage === 'claim' ? warningTaskState(s, t) === '待认领' : warningTaskState(s, t) === '待质量评审'))
    .filter(t => s.docs[t.rule])
    .map(t => {
      const doc = s.docs[t.rule],
        claim = stage === 'claim' && canClaim(doc, t, user),
        review = stage === 'review' && user.role === '审核员' && user.id !== t.claim?.by && user.id !== doc.maker;
      return {
        id: t.id,
        name: t.id,
        status: warningTaskState(s, t),
        detail: `${t.type} · ${t.batch || t.item} · ${t.basis}`,
        code: 'WARN',
        view: 'D',
        source: t.rule,
        action: claim ? '认领预警任务' : review ? '评审复检或处置' : '查看预警任务'
      };
    });
}
