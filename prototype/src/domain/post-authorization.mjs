// WP-FIX F8b (§13.1, §2.5; Q13): named posts, the duty-separation matrix and approval routes by post are configuration
// records, never code values (§7.1 decision of 2026-10-17).
// - post (具名岗位): the §13.1 areas it belongs to, the accounts that hold it, the system duties it carries and the flow
//   node posts (modules.json node roles) it stands for. A system administrator account holds configuration duties only.
// - dutySeparation (职责互斥规则): two duties one person may not combine — in the same business chain (同一业务链, e.g.
//   receiving and paying for the same purchase; recording an inspection and releasing the batch) or at all (同一人员).
//   A published rule (enforcement 拦截) stops the second duty; a rule marked 待企业确认 records the conflict on the
//   business record instead of deciding the enterprise's matrix in code.
// - approval routes name posts (stepPosts) and a category (B/C, §2.5) per amount threshold; the approver of each step is
//   resolved from the post at submission and must still hold it at approval. Routes saved with account steps (steps)
//   keep their historical contract.
// A new demo state carries SIM posts mapped to the five demo accounts; saved states are not upgraded.
import {requireThat as check, nextId, copy, cents} from './core.mjs';
import {ruleAt} from './configuration-rules.mjs';
import {enterprisePending} from './enterprise-parameters.mjs';
import {productionReviewersOf} from './stock-release-controls.mjs';

const text = value => String(value ?? '').trim();
const list = value => (Array.isArray(value) ? value.map(text).filter(Boolean) : []);
const unique = values => new Set(values).size === values.length;
// §13.1 岗位与职责分离 table rows.
export const postAreas = [
  '研发／工艺',
  '菌种岗位',
  '计划／车间',
  '采购／仓储／计量',
  '检验／质量放行',
  '销售／外贸',
  '应收应付／出纳／总账',
  '成本／资产会计',
  '合规／环保／设备',
  '信息化／管理员'
];
// System duties a post may carry; each is a check point of this system, not an enterprise value.
export const postDuties = [
  '业务经办',
  '单据审批',
  '财务审批',
  '质量放行',
  '检验录入',
  '称量复核',
  '过程复核',
  '采购收货',
  '付款执行',
  '凭证记账',
  '配置维护'
];
export const approvalDuties = ['单据审批', '财务审批', '质量放行'];
export const separationScopes = ['同一业务链', '同一人员'];
export const separationEnforcements = ['拦截', enterprisePending];
export const approvalCategories = ['B', 'C'];
// Approval routes whose steps must carry a named duty (QA-02: release is decided by a quality post).
const routeDuty = {REL: '质量放行'};

const today = s => s.accessDate || '2026-09-30';
const postRows = (s, org) => (s.configuration || []).filter(r => r.type === 'post' && r.org === org);
export const routeStepKeys = c =>
  Array.isArray(c?.stepPosts) ? list(c.stepPosts) : Array.isArray(c?.steps) ? list(c.steps) : [];
export const postRoute = c => Array.isArray(c?.stepPosts);
function pendingPost(s, key, org) {
  return postRows(s, org).find(
    r => r.key === key && (r.status === enterprisePending || Object.values(r.content || {}).includes(enterprisePending))
  );
}
export function activePost(s, key, on = today(s), org = s.organization) {
  const rule = ruleAt(s, 'post', key, on, org);
  return rule && !Object.values(rule.content || {}).includes(enterprisePending) ? rule : null;
}
export function activePosts(s, on = today(s), org = s.organization) {
  return [...new Set(postRows(s, org).map(r => r.key))].map(key => activePost(s, key, on, org)).filter(Boolean);
}
export const postsConfigured = (s, org = s.organization) =>
  postRows(s, org).some(r => ['有效', enterprisePending].includes(r.status));
export function accountPosts(s, account, on = today(s), org = s.organization) {
  return activePosts(s, on, org).filter(r => list(r.content.accounts).includes(account));
}
export function holdsDuty(s, account, duty, on = today(s), org = s.organization) {
  return accountPosts(s, account, on, org).some(r => list(r.content.duties).includes(duty));
}
export function holdsPost(s, account, key, on = today(s), org = s.organization) {
  const post = activePost(s, key, on, org);
  return !!post && list(post.content.accounts).includes(account);
}
export const postLabel = r => (r ? `${r.name}（${r.key}）` : '');
// The posts of this organisation that stand for a flow node post (modules.json node role).
export function nodeRolePosts(s, role, on = today(s), org = s.organization) {
  return activePosts(s, on, org).filter(r => list(r.content.nodeRoles).includes(role));
}

const accountRole = (s, account) => {
  const assignment = (s.organizationAssignments || []).find(a => a.account === account && a.status === '有效');
  return (s.roleTemplates || []).find(t => t.id === assignment?.template)?.role;
};
const knownAccount = (s, account) =>
  (s.organizationAssignments || []).some(a => a.account === account) ||
  (s.configuration || []).some(r => r.type === 'person' && r.content?.account === account);

export function validatePost(s, r) {
  const c = r.content || {},
    areas = list(c.areas),
    accounts = list(c.accounts),
    duties = list(c.duties);
  check(/^[A-Z0-9-]+$/.test(text(r.key)), '具名岗位编码只能使用大写字母、数字和连字符');
  check(
    areas.length && unique(areas) && areas.every(a => postAreas.includes(a)),
    '请选择具名岗位所属的职责范围（§13.1）'
  );
  check(accounts.length && unique(accounts), '具名岗位须绑定不重复的在岗账号');
  check(
    accounts.every(a => knownAccount(s, a)),
    '具名岗位绑定的账号不存在'
  );
  check(
    duties.length && unique(duties) && duties.every(x => postDuties.includes(x)),
    '具名岗位职责只能从系统职责清单选择且不能重复'
  );
  // §13.1: 管理员不默认具有业务审批、付款或放行权限.
  for (const account of accounts)
    check(
      accountRole(s, account) !== '系统管理员' || duties.every(x => x === '配置维护'),
      `系统管理员账号 ${account} 只能担任配置维护职责，不能取得业务审批、付款、放行或记账职责`
    );
  check(Array.isArray(c.nodeRoles ?? []) && unique(list(c.nodeRoles)), '流程岗位映射不能重复');
  check(text(c.basis), '请填写岗位设置依据');
  // 同一人员 rules in force: nobody may hold both duties, through this post or another one.
  for (const rule of separationRulesInForce(s, r.org, r.effective).filter(x => x.content.scope === '同一人员'))
    for (const account of accounts) {
      const held = new Set([
        ...duties,
        ...accountPosts(s, account, r.effective, r.org)
          .filter(p => p.key !== r.key)
          .flatMap(p => list(p.content.duties))
      ]);
      check(
        !list(rule.content.duties).every(x => held.has(x)),
        `职责互斥规则「${rule.name}」：账号 ${account} 不能同时担任${list(rule.content.duties).join('与')}`
      );
    }
  return true;
}
// WP-FIX AUD-1-quality-production-9 (ORG-01/QA-02, §8.3, §13.1): the duty pairs a 同一业务链 rule is enforced on — each pair
// has a check point that knows the facts of the other duty in the business chain (payment execution ↔ receipt, release ↔
// inspection entry and the weighing / process reviews of the source reports). A same-chain rule on another pair would be
// published but never checked, so it is refused; 同一人员 rules apply to any pair through the posts.
export const chainSeparationPairs = [
  ['采购收货', '付款执行'],
  ['检验录入', '质量放行'],
  ['称量复核', '质量放行'],
  ['过程复核', '质量放行']
];
export function validateDutySeparation(s, r) {
  const c = r.content || {},
    duties = list(c.duties);
  check(
    duties.length === 2 && unique(duties) && duties.every(x => postDuties.includes(x)),
    '职责互斥规则须选择两项不同的系统职责'
  );
  check(separationScopes.includes(c.scope), '请选择互斥范围（同一业务链或同一人员）');
  if (c.scope === '同一业务链')
    check(
      chainSeparationPairs.some(pair => pair.every(x => duties.includes(x))),
      `“同一业务链”互斥：${duties.join('与')}在业务链中没有校验点，发布后不会被执行；可配置的职责对为 ${chainSeparationPairs.map(pair => pair.join('与')).join('、')}，其他职责对请改用“同一人员”范围`
    );
  check(separationEnforcements.includes(c.enforcement), '执行状态只能为“拦截”或“待企业确认”');
  check(text(c.basis), '请填写授权矩阵依据');
  if (c.scope === '同一人员' && c.enforcement === '拦截')
    for (const post of activePosts(s, r.effective, r.org))
      for (const account of list(post.content.accounts))
        check(
          !duties.every(x => holdsDuty(s, account, x, r.effective, r.org)),
          `账号 ${account} 现同时担任${duties.join('与')}，请先调整具名岗位再发布该规则`
        );
  return true;
}
function separationRulesInForce(s, org, on) {
  return [...new Set((s.configuration || []).filter(r => r.type === 'dutySeparation' && r.org === org).map(r => r.key))]
    .map(key => ruleAt(s, 'dutySeparation', key, on, org))
    .filter(r => r && r.content?.enforcement === '拦截');
}
function separationRules(s, duty, on, org) {
  const keys = [
    ...new Set((s.configuration || []).filter(r => r.type === 'dutySeparation' && r.org === org).map(r => r.key))
  ];
  return keys
    .map(key => {
      const rule = ruleAt(s, 'dutySeparation', key, on, org);
      if (rule) return {rule, pending: rule.content?.enforcement !== '拦截'};
      const record = (s.configuration || []).find(
        r => r.type === 'dutySeparation' && r.key === key && r.org === org && r.status === enterprisePending
      );
      return record ? {rule: record, pending: true} : null;
    })
    .filter(row => row && list(row.rule.content?.duties).includes(duty));
}
// Checks the duty `duty` that `account` is about to perform against the facts of the other duties (`facts`: rows of
// {duty, user, record}) in the same business chain. Enforced rules throw; pending ones return the conflicts found.
export function dutySeparationCheck(s, {duty, account, facts = [], on = today(s), org = s.organization, action}) {
  const results = [];
  for (const {rule, pending} of separationRules(s, duty, on, org)) {
    const other = list(rule.content.duties).find(x => x !== duty);
    const chain = facts.filter(f => f.duty === other && f.user === account);
    const conflicts =
      rule.content.scope === '同一人员' && holdsDuty(s, account, other, on, org) && !chain.length
        ? [{duty: other, user: account, record: '具名岗位'}]
        : chain;
    if (!pending) {
      check(
        !conflicts.length,
        `职责互斥：${rule.name}（配置 ${rule.id} V${rule.version}）——${account} 已办理 ${conflicts.map(f => f.record + ' 的' + f.duty).join('、')}，不能再${action || '办理' + duty}`
      );
      results.push({rule: rule.id, version: rule.version, status: '已校验'});
    } else results.push({rule: rule.id, status: enterprisePending, question: 'Q13', conflicts: copy(conflicts)});
  }
  return results;
}

// ---------------------------------------------------------------- purchase chain (PUR-19)
// The receipts and purchase orders a payment pays for: payables (direct, invoice-matched or by source document), the
// documents it names (PAY 来源单 / lines), contracts and their orders, settlements and their receipts.
export function purchaseChain(s, {payables = [], documents = []}) {
  const receipts = new Set(),
    orders = new Set(),
    seen = new Set();
  const visit = id => {
    if (!id || seen.has(id)) return;
    seen.add(id);
    const payable = (s.payables || []).find(p => p.id === id);
    if (payable) {
      if (payable.invoiceId)
        for (const m of (s.invoiceMatches || []).filter(m => m.invoice === payable.invoiceId)) visit(m.receipt);
      visit(payable.source);
      return;
    }
    const d = s.docs?.[id];
    if (!d) return;
    if (d.code === 'RCV') {
      receipts.add(d.id);
      if (d.source) visit(d.source);
    } else if (d.code === 'PO') {
      orders.add(d.id);
    } else if (d.code === 'CTR') {
      for (const o of Object.values(s.docs))
        if (o.code === 'PO' && (o.source === d.id || o.fields?.['合同版本'] === d.id)) visit(o.id);
    } else if (d.code === 'SET') visit(d.fields?.['收货单']);
    else if (d.code === 'PAY') {
      visit(d.fields?.['来源单']);
      for (const l of d.lines || []) visit(l.source);
    }
    for (const invoice of (s.invoices || []).filter(i => i.source === d.id))
      for (const m of (s.invoiceMatches || []).filter(m => m.invoice === invoice.id)) visit(m.receipt);
  };
  for (const id of [...payables, ...documents]) visit(id);
  for (const o of Object.values(s.docs || {})) if (o.code === 'RCV' && orders.has(o.source)) receipts.add(o.id);
  return {receipts: [...receipts], orders: [...orders]};
}
export const receiptFacts = (s, receipts) =>
  receipts
    .map(id => s.docs[id])
    .filter(d => d?.receivedBy)
    .map(d => ({duty: '采购收货', user: d.receivedBy, record: d.id}));
// Payments already executed whose chain includes this receipt or its order.
export function paymentFactsFor(s, receipt) {
  const rows = [];
  for (const p of Object.values(s.docs || {}).filter(d => d.code === 'PAY' && d.paidBy)) {
    const chain = purchaseChain(s, {documents: [p.id]});
    if (chain.receipts.includes(receipt.id) || chain.orders.includes(receipt.source))
      rows.push({duty: '付款执行', user: p.paidBy, record: p.id});
  }
  for (const i of (s.paymentInstructions || []).filter(i => i.executedBy)) {
    const chain = purchaseChain(s, {
      payables: (i.allocations || []).map(a => a.payable),
      documents: [i.source, i.prepaymentSource]
    });
    if (chain.receipts.includes(receipt.id) || chain.orders.includes(receipt.source))
      rows.push({duty: '付款执行', user: i.executedBy, record: i.id});
  }
  return rows;
}

// ---------------------------------------------------------------- inspector binding (ORG-01)
// 检验人 names a person who holds a post with the 检验录入 duty. `directory` lists {id,name} of the accounts (current
// person names). Without any post configuration (states saved before F8b) the recorded name is kept as before.
export function requireInspectorBinding(s, d, directory) {
  const name = text(d.fields?.['检验人']),
    on = today(s);
  if (!postsConfigured(s, d.org)) return null;
  const holders = activePosts(s, on, d.org).filter(p => list(p.content.duties).includes('检验录入'));
  if (!holders.length) {
    const pending = postRows(s, d.org).find(
      r => r.status === enterprisePending && list(r.content?.duties).includes('检验录入')
    );
    check(
      false,
      pending
        ? `检验岗位待企业确认（Q13，配置 ${pending.id}）：检验结果不能登记`
        : '尚未配置担任检验录入职责的具名岗位（Q13）：检验结果不能登记'
    );
  }
  const accounts = [...new Set(holders.flatMap(p => list(p.content.accounts)))];
  const matched = directory.filter(u => accounts.includes(u.id) && u.name === name);
  check(
    matched.length === 1,
    `检验人「${name}」不是检验岗位（${holders.map(postLabel).join('、')}）的在岗人员：请选择 ${
      directory
        .filter(u => accounts.includes(u.id))
        .map(u => u.name)
        .join('、') || '——'
    }`
  );
  const post = holders.find(p => list(p.content.accounts).includes(matched[0].id));
  return {account: matched[0].id, name, post: post.id, postKey: post.key, version: post.version};
}

// ---------------------------------------------------------------- approval routes by post (ORG-02)
export function validateApprovalRoute(s, r) {
  const c = r.content || {},
    keys = routeStepKeys(c);
  check(keys.length > 0, '审批路由没有审批岗位');
  check(unique(keys), '审批路由存在重复或循环');
  check(c.makerCannotReview !== false, '经办与审核职责必须分离');
  check(Number(c.threshold) >= 0, '审批阈值不能为负');
  const vouch = r.key === 'VOUCH',
    duty = routeDuty[r.key];
  if (postRoute(c)) {
    const below = list(c.belowThresholdPosts);
    check(
      approvalCategories.includes(c.category),
      '请选择审批类别（B 类或 C 类，§2.5；A 类由已批准规则判定，不配置人工审批路由）'
    );
    if (Number(c.threshold) > 0) {
      check(below.length && unique(below), '设置金额阈值时须配置低于阈值的审批岗位');
      check(approvalCategories.includes(c.belowThresholdCategory), '请选择低于阈值的审批类别');
    }
    for (const key of [...keys, ...below]) {
      const post = postRows(s, r.org)
        .filter(p => p.key === key && ['有效', enterprisePending, '已批准'].includes(p.status))
        .sort((a, b) => b.version - a.version)[0];
      check(post, `审批岗位 ${key} 不存在`);
      const duties = list(post.content?.duties);
      check(
        duties.some(x => approvalDuties.includes(x)),
        `审批岗位 ${postLabel(post)} 没有审批职责`
      );
      if (duty)
        check(duties.includes(duty), `${r.key} 审批须由担任${duty}职责的岗位办理，${postLabel(post)} 不担任该职责`);
      // F-VOUCH-N04/N05: a manual voucher is reviewed by someone other than the bookkeeper who posts it.
      check(
        !(vouch && duties.includes('凭证记账')),
        '手工凭证由记账岗位记账，审核路由不能包含记账岗位；审核与记账必须分离'
      );
    }
  } else {
    // Historical account routes: each step is an account whose post is a reviewer or bookkeeper.
    check(
      keys.every(id => ['审核员', '记账员'].includes(accountRole(s, id))),
      '审批人不存在或没有适用批准职责'
    );
    check(
      !(vouch && keys.some(id => accountRole(s, id) === '记账员')),
      '手工凭证由记账岗位记账，审核路由不能包含记账人；审核与记账必须分离'
    );
    // WP-FIX F8b R1 (ORG-02/QA-02): once named posts are configured, an account step must hold a post that carries an
    // approval duty (and the route's named duty), so an account route cannot bypass the post matrix.
    if (postsConfigured(s, r.org))
      for (const id of keys) {
        const held = accountPosts(s, id, today(s), r.org);
        check(
          held.some(p => list(p.content.duties).some(x => approvalDuties.includes(x))),
          `审批人 ${id} 未担任有审批职责的具名岗位（Q13），请按岗位配置审批路由`
        );
        if (duty)
          check(
            held.some(p => list(p.content.duties).includes(duty)),
            `${r.key} 审批须由担任${duty}职责的岗位办理，审批人 ${id} 未担任该职责的具名岗位`
          );
      }
  }
  return true;
}
export function approvalRouteText(s, r) {
  const c = r.content || {},
    name = key => {
      const p = postRows(s, r.org).find(x => x.key === key);
      return p ? p.name : key;
    };
  if (!postRoute(c)) return `审批人 ${routeStepKeys(c).join(' → ')}；经办与审批分离；阈值 ${c.threshold}`;
  return (
    `${c.category} 类：${c.stepPosts.map(name).join(' → ')}` +
    (Number(c.threshold) > 0
      ? `（金额 ≥ ${c.threshold}）；低于阈值 ${c.belowThresholdCategory} 类：${list(c.belowThresholdPosts).map(name).join(' → ')}`
      : '') +
    '；审批人按岗位在提交时确定，经办与审批分离'
  );
}
// Resolves route step keys (posts, or historical accounts) to accounts. `eligible(account)` says whether the account may
// approve now; the maker and accounts already taken are skipped.
export function resolveApprovalKeys(
  s,
  keys,
  {maker, on = today(s), org = s.organization, eligible = () => true, taken = [], duty}
) {
  const steps = [],
    stepPosts = [],
    used = new Set(taken),
    bound = postsConfigured(s, org);
  for (const key of keys) {
    const post = activePost(s, key, on, org);
    if (!post && postRows(s, org).some(r => r.key === key)) {
      const pending = pendingPost(s, key, org);
      check(
        false,
        pending
          ? `审批岗位 ${postLabel(pending)} 待企业确认（Q13）：不能确定审批人，单据不能提交`
          : `审批岗位 ${key} 在 ${on} 没有有效配置（Q13）`
      );
    }
    // WP-FIX F8b R1 (ORG-02): an account step is bound to the approval post the account holds (the route's named duty
    // first), so the approver must still hold that post at approval; without post configuration the account is kept as before.
    if (!post && bound) {
      const held = accountPosts(s, key, on, org).filter(p =>
        list(p.content.duties).some(x => approvalDuties.includes(x))
      );
      const chosen = (duty && held.find(p => list(p.content.duties).includes(duty))) || held[0];
      check(
        chosen && (!duty || list(chosen.content.duties).includes(duty)),
        `审批人 ${key} 在 ${on} 未担任${duty ? `担任${duty}职责的` : '有审批职责的'}具名岗位（Q13）：不能确定审批人，单据不能提交`
      );
      steps.push(key);
      stepPosts.push(chosen.key);
      used.add(key);
      continue;
    }
    if (!post) {
      steps.push(key);
      stepPosts.push(null);
      used.add(key);
      continue;
    }
    const holders = list(post.content.accounts).filter(a => !used.has(a));
    const account = holders.find(a => a !== maker && eligible(a));
    check(
      account,
      holders.includes(maker) && !holders.some(a => a !== maker && eligible(a))
        ? `审批人不存在或与经办职责冲突：审批岗位 ${postLabel(post)} 没有经办人以外的在岗人员`
        : `审批岗位 ${postLabel(post)} 没有可办理的在岗人员（须具备审批权限、不是经办人且未担任本路由其他环节）`
    );
    steps.push(account);
    stepPosts.push(post.key);
    used.add(account);
  }
  return {steps, stepPosts};
}
// The steps of `route` for a document of `amount` (cents). Below the threshold a post route takes its lower-category
// posts; a historical account route takes the steps of the default route, as the historical fallback did.
export function approvalRouteSteps(s, route, {amount, maker, on, org, eligible}) {
  const c = route.content || {},
    above = amount >= cents(c.threshold || 0);
  if (postRoute(c)) {
    const keys = above ? c.stepPosts : list(c.belowThresholdPosts);
    check(keys.length, `审批路由 ${route.name} 没有配置金额低于阈值时的审批岗位`);
    return {
      ...resolveApprovalKeys(s, keys, {maker, on, org, eligible, duty: routeDuty[route.key]}),
      category: above ? c.category : c.belowThresholdCategory
    };
  }
  if (above || route.key === 'default')
    return {
      ...resolveApprovalKeys(s, routeStepKeys(c), {maker, on, org, eligible, duty: routeDuty[route.key]}),
      category: null
    };
  const fallback = ruleAt(s, 'approval', 'default', on, org);
  check(fallback, '缺少适用审批路由');
  return approvalRouteSteps(s, fallback, {amount: Infinity, maker, on, org, eligible});
}
// The approval plan of a document waiting for review that was submitted without one (historical records): the default
// route as it applies now.
export function legacyApprovalPlan(s, d, eligible) {
  const route = ruleAt(s, 'approval', d.code, d.date, d.org) || ruleAt(s, 'approval', 'default', d.date, d.org);
  check(route, '缺少适用审批路由');
  const resolved = approvalRouteSteps(s, route, {amount: Infinity, maker: d.maker, on: d.date, org: d.org, eligible});
  return {rule: route.id, steps: resolved.steps, stepPosts: resolved.stepPosts, index: 0, approvals: []};
}
export function currentApprover(s, d) {
  if (d?.approvalPlan) return d.approvalPlan.steps?.[d.approvalPlan.index] || null;
  if (!s || !d) return null;
  try {
    return legacyApprovalPlan(s, d).steps[0] || null;
  } catch {
    return null;
  }
}
export function requireStepPost(s, d, plan, account) {
  const key = plan.stepPosts?.[plan.index];
  if (!key) return null;
  const post = activePost(s, key, today(s), d.org);
  check(
    post && list(post.content.accounts).includes(account),
    `当前审批环节的岗位 ${postLabel(post) || key} 已不由你担任：请按当前岗位办理审批迁移或退回重送`
  );
  return {post: post.id, key: post.key, version: post.version};
}

// ---------------------------------------------------------------- SIM demo records (new demo state only)
export function initializeF8bConfigurations(s) {
  const org = s.organization,
    on = '2026-01-01';
  const add = (type, key, name, content, status = '有效', evidence) =>
    s.configuration.push({
      id: nextId(s, 'CFG'),
      type,
      key,
      name,
      content: copy(content),
      version: 1,
      status,
      effective: on,
      org,
      maker: 'u5',
      reviewer: 'u2',
      publisher: 'u5',
      evidence,
      history: [],
      sourceKind: '演示资料',
      sourceConfirmed: false
    });
  const sim = 'SIM 演练：五个演示账号各担任若干具名岗位；正式岗位、人员与授权矩阵待企业确认（Q13）后替换';
  const posts = [
    [
      'SIM-MAKER',
      '业务经办岗（SIM）',
      ['研发／工艺', '计划／车间', '采购／仓储／计量', '销售／外贸', '合规／环保／设备'],
      ['u1'],
      ['业务经办'],
      [
        '采购员',
        '销售员',
        '计划员',
        '商务专员',
        '需求员',
        '研发员',
        '工艺员',
        '外贸员',
        '销售内勤',
        '合同管理员',
        '主数据专员',
        '项目专员',
        '信用专员',
        '合规专员',
        '安全专员',
        '环保专员',
        '设备专员'
      ]
    ],
    [
      'SIM-REVIEW',
      '业务审核岗（SIM）',
      ['计划／车间', '采购／仓储／计量', '销售／外贸', '合规／环保／设备'],
      ['u2'],
      ['单据审批', '称量复核', '过程复核'],
      [
        '采购负责人',
        '仓储负责人',
        '生产负责人',
        '车间负责人',
        '销售负责人',
        '业务负责人',
        '计划负责人',
        '研发负责人',
        '合规负责人',
        '安全负责人',
        '环保负责人',
        '设备负责人',
        '信用负责人',
        '罐区负责人',
        '法务负责人',
        '项目负责人',
        '计量负责人',
        '称量复核人',
        '计量复核人',
        '盘点复核人',
        '菌种复核人'
      ]
    ],
    ['SIM-QA', '质量放行岗（SIM）', ['检验／质量放行'], ['u2'], ['单据审批', '质量放行'], ['质量负责人', '检验复核人']],
    [
      'SIM-EXEC',
      '仓储与车间执行岗（SIM）',
      ['菌种岗位', '计划／车间', '采购／仓储／计量'],
      ['u3'],
      ['采购收货'],
      [
        '仓管员',
        '车间操作员',
        '车间班长',
        '罐区操作员',
        '车间领料员',
        '仓储专员',
        '菌种员',
        '设备员',
        '门岗员',
        '装置班长',
        '回收操作员',
        '装置操作员',
        '清洗操作员',
        '调出仓管员',
        '调入仓管员',
        '盘点员',
        '计量员'
      ]
    ],
    ['SIM-QC', '检验岗（SIM）', ['检验／质量放行'], ['u3'], ['检验录入'], ['质量员', '检验员', '取样员']],
    ['SIM-CASHIER', '出纳岗（SIM）', ['应收应付／出纳／总账'], ['u3'], ['付款执行'], ['出纳']],
    [
      'SIM-FIN',
      '财务复核与记账岗（SIM）',
      ['应收应付／出纳／总账', '成本／资产会计'],
      ['u4'],
      ['财务审批', '凭证记账'],
      [
        '成本会计',
        '财务负责人',
        '应付会计',
        '财务复核人',
        '总账会计',
        '成本复核人',
        '往来会计',
        '应收会计',
        '资金复核人',
        '记账员',
        '付款审批人',
        '资产会计',
        '凭证审核人',
        '开票员',
        '账户复核人'
      ]
    ],
    [
      'SIM-ADMIN',
      '信息化与配置岗（SIM）',
      ['信息化／管理员'],
      ['u5'],
      ['配置维护'],
      ['管理员', '数据发布人', '接口专员', '实施专员', '权限负责人', '发布管理员', '核算管理员', '技术发布人']
    ]
  ];
  for (const [key, name, areas, accounts, duties, nodeRoles] of posts)
    add(
      'post',
      key,
      name,
      {areas, accounts, duties, nodeRoles, basis: sim},
      '有效',
      'SIM 演练具名岗位；岗位设置与人员待企业确认（Q13）'
    );
  add(
    'dutySeparation',
    'RCV-PAY',
    '收货与付款执行互斥（待企业确认）',
    {
      duties: ['采购收货', '付款执行'],
      scope: '同一业务链',
      enforcement: enterprisePending,
      basis:
        '§13.1 改价格、计量出具、收货、付款不能形成单人闭环；演示账号李涛同时担任仓储执行与出纳岗，授权矩阵待企业确认（Q13），确认前付款记录列示冲突'
    },
    enterprisePending,
    '未经企业确认：收货与付款执行互斥（Q13）'
  );
  add(
    'dutySeparation',
    'QC-REL',
    '检验录入与质量放行互斥（待企业确认）',
    {
      duties: ['检验录入', '质量放行'],
      scope: '同一业务链',
      enforcement: enterprisePending,
      basis:
        '§13.1 检验录入、最终签发和处置按风险分岗，禁止自录自改自放；授权矩阵待企业确认（Q13），确认前放行记录列示冲突'
    },
    enterprisePending,
    '未经企业确认：检验录入与质量放行互斥（Q13）'
  );
}
// SIM approval routes by post for a new demo state (thresholds are Q13 SIM values: no amount threshold).
export const simApprovalRoutes = [
  [
    'default',
    '单据审批与职责分离（SIM）',
    {category: 'B', stepPosts: ['SIM-REVIEW'], threshold: 0, makerCannotReview: true}
  ],
  [
    'MRB',
    '质量处置与价值影响复核（SIM）',
    {category: 'C', stepPosts: ['SIM-QA', 'SIM-FIN'], threshold: 0, makerCannotReview: true}
  ],
  ['SET', '采购结算财务复核（SIM）', {category: 'B', stepPosts: ['SIM-FIN'], threshold: 0, makerCannotReview: true}],
  ['REL', '质量放行审批（SIM）', {category: 'B', stepPosts: ['SIM-QA'], threshold: 0, makerCannotReview: true}]
];

// ---------------------------------------------------------------- check points
// PUR-19: the payment executor against the receivers of the purchase chain it pays.
export function paymentSeparationCheck(s, {account, payables = [], documents = [], on, org}) {
  const chain = purchaseChain(s, {payables, documents});
  return dutySeparationCheck(s, {
    duty: '付款执行',
    account,
    facts: receiptFacts(s, chain.receipts),
    on,
    org,
    action: '执行本笔付款'
  });
}
// PUR-19 (reverse order, e.g. a prepayment before the goods arrive): the receiver against the payers of the chain.
export function receiptSeparationCheck(s, d, user) {
  return dutySeparationCheck(s, {
    duty: '采购收货',
    account: user.id,
    facts: paymentFactsFor(s, d),
    on: d.date,
    org: d.org,
    action: '办理本次收货'
  });
}
// QA-02 / ORG-01: the approvers and the executor of a release against the inspectors of the batch's inspection.
export function releaseSeparationCheck(s, d, b, user) {
  const inspections = [...new Set([d.fields?.['检验版本'], b.inspection].filter(Boolean))]
    .map(id => s.docs?.[id])
    .filter(Boolean);
  const facts = inspections
    .filter(q => q.inspectionResult?.inspection?.account)
    .map(q => ({duty: '检验录入', user: q.inspectionResult.inspection.account, record: q.id}));
  // WP-FIX AUD-1-quality-production-9: the weighing and process reviewers of the production reports the batch comes from.
  facts.push(...productionReviewersOf(s, b.id).map(row => ({duty: row.duty, user: row.user, record: row.report})));
  const actors = [...new Set([...(d.approvalPlan?.approvals || []).map(a => a.user), user.id])];
  const merged = new Map();
  for (const row of actors.flatMap(account =>
    dutySeparationCheck(s, {duty: '质量放行', account, facts, on: d.date, org: d.org, action: '办理质量放行'})
  )) {
    const seen = merged.get(row.rule);
    if (seen?.conflicts) seen.conflicts.push(...(row.conflicts || []));
    else if (!seen) merged.set(row.rule, row);
  }
  return [...merged.values()];
}
// The names a 检验人 may take now (holders of a post with the 检验录入 duty), for choices and SIM demo data.
export function inspectorNames(s, org, directory, on = today(s)) {
  const accounts = new Set(
    activePosts(s, on, org)
      .filter(p => list(p.content.duties).includes('检验录入'))
      .flatMap(p => list(p.content.accounts))
  );
  return directory.filter(u => accounts.has(u.id)).map(u => u.name);
}
