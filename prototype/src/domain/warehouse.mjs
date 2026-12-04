import {warehouseLocationValid} from './warehouse-configuration.mjs';
import {
  copy,
  requireThat as check,
  quantity,
  scaled,
  allocate,
  nextId,
  periodOf,
  assertPeriod,
  audit,
  validDate,
  notApprover
} from './core.mjs';
import {requireAccess, warehouseAllowed} from './authorization.mjs';
import {
  inventoryStatus,
  inventoryMove,
  takeBatchValue,
  stockSnapshot,
  recordStockChanges,
  assertStockValuationDate
} from './inventory.mjs';
import {quantityFactor} from './configuration.mjs';
const sum = (rows, key) => rows.reduce((n, r) => n + Number(r[key] || 0), 0);

function validateTransformation(s, p, user, operation = 'execute') {
  check(p.reason?.trim(), '请填写合批或拆包装依据');
  check(p.inputs?.length && p.outputs?.length, '来源批和目标批不能为空');
  validDate(p.date);
  check(new Set(p.inputs.map(l => l.batch)).size === p.inputs.length, '同一来源批次只能选择一次');
  check(new Set(p.outputs.map(l => l.batch)).size === p.outputs.length, '目标批号重复');
  const sources = p.inputs.map(l => {
    const b = s.batches.find(b => b.id === l.batch);
    check(b, '来源批次不存在');
    requireAccess(s, user, operation, b, 'STK');
    assertStockValuationDate(s, b.id, p.date, '合批拆包装日期');
    const qty = quantity(l.qty);
    check(
      qty > 0 && qty <= inventoryStatus(s, b, p.customer, p.date).available,
      '合批拆包数量超过可用库存或存在质量限制'
    );
    return {...l, qty, b};
  });
  check(
    sources.every(
      l =>
        l.b.org === sources[0].b.org &&
        l.b.item === sources[0].b.item &&
        l.b.spec === sources[0].b.spec &&
        (l.b.owner || '本法人') === (sources[0].b.owner || '本法人')
    ),
    '合批的组织、物料、规格和货权必须一致'
  );
  const customers = [...new Set(sources.map(l => l.b.customer).filter(Boolean))];
  check(customers.length <= 1, '来源批存在相互冲突的客户用途限制');
  const requestedCustomer = String(p.customer || '').trim();
  check(!customers[0] || !requestedCustomer || customers[0] === requestedCustomer, '适用客户不能超出来源批客户限制');
  const outputs = p.outputs.map(l => {
    const qty = quantity(l.qty);
    check(l.batch?.trim() && l.location && qty > 0, '目标批号、库位和正数量必填');
    check(!s.batches.some(b => b.id === l.batch), '目标批号已经存在');
    check(warehouseAllowed(user, l.location), '目标库位超出授权仓库');
    check(warehouseLocationValid(s, sources[0].b.org, l.location, p.date), '目标库位在办理日期无有效配置或当前已停用');
    const spec = String(l.packageSpec || '').trim();
    if (!spec) {
      check(!l.packageRule && !l.packageVersion, '散装目标批不能保留包装规则版本');
      return {...l, qty, packageSpec: '', packageRule: null, packageVersion: null, packageCount: 0};
    }
    const rule = quantityFactor(s, sources[0].b.item, '袋', p.date, sources[0].b.org, spec);
    const baseUnits = scaled(qty, 6),
      bagUnits = scaled(rule.factor, 6);
    check(bagUnits > 0 && baseUnits % bagUnits === 0, '目标包装批基本量须为所选规格的整袋数量');
    const packages = baseUnits / bagUnits;
    check(
      (!l.packageRule || l.packageRule === rule.rule) && (!l.packageVersion || l.packageVersion === rule.version),
      '包装规格规则版本已变化，请重新申请并审核'
    );
    return {
      ...l,
      qty,
      packageSpec: rule.packageSpec,
      packageRule: rule.rule,
      packageVersion: rule.version,
      packageCount: packages
    };
  });
  check(
    quantity(sum(sources, 'qty')) === quantity(sum(outputs, 'qty')),
    '来源与目标基本数量必须守恒；损耗应单独审批处理'
  );
  check(sources.length === 1 || outputs.length === 1, '合批后再拆包装请分两次办理，保留中间批及各步来源数量');
  return {sources, outputs, customer: customers[0] || requestedCustomer || undefined};
}
function transform(s, r, user) {
  assertPeriod(s, r.period, true);
  const {sources, outputs, customer} = validateTransformation(s, r.payload, user),
    before = stockSnapshot(s),
    sourceDoc = {id: r.id, date: r.date, org: r.org, fields: {期间: r.period}};
  const inputs = sources.map(l => {
    const cost = takeBatchValue(l.b, l.qty);
    inventoryMove(s, sourceDoc, l.b, -l.qty, '合批拆包调出');
    return {batch: l.batch, qty: l.qty, cost};
  });
  const costs = allocate(
      sum(inputs, 'cost'),
      outputs.map(l => l.qty)
    ),
    expiry = sources
      .map(l => l.b.expires)
      .filter(Boolean)
      .sort()[0];
  const quality = sources.every(l => l.b.quality === '已放行') ? '已放行' : '让步放行';
  outputs.forEach((l, i) => {
    const b = {
      ...copy(sources[0].b),
      id: l.batch,
      qty: 0,
      cost: costs[i],
      quality,
      freeze: 0,
      customer,
      expires: expiry,
      location: l.location,
      unit: 'kg',
      packageSpec: l.packageSpec,
      packageRule: l.packageRule,
      packageVersion: l.packageVersion,
      packageCount: l.packageCount,
      ranges: [],
      rangeEnd: 0,
      source: r.id,
      date: r.date
    };
    if (sources.length > 1) {
      delete b.originReceipt;
      delete b.originLine;
      delete b.originBatch;
    }
    delete b.parent;
    delete b.unitRule;
    delete b.unitVersion;
    s.batches.push(b);
    inventoryMove(s, sourceDoc, b, l.qty, '合批拆包入库');
    for (const source of inputs)
      s.genealogy.push({from: source.batch, to: b.id, qty: inputs.length === 1 ? l.qty : source.qty, source: r.id});
  });
  r.inputResults = inputs;
  r.outputResults = outputs.map((l, i) => ({...l, cost: costs[i]}));
  r.status = '已执行';
  r.executor = user.id;
  recordStockChanges(s, before, {source: r.id, period: r.period, org: r.org, date: r.date});
}
export function warehouseAction(state, action, payload, user) {
  const s = copy(state);
  user = requireAccess(
    s,
    user,
    ['approve', 'reject', 'cancel'].includes(action) ? 'approve' : action === 'request' ? 'create' : 'execute',
    null,
    'STK'
  );
  let r = s.stockTransformations.find(r => r.id === payload.id);
  if (action === 'request') {
    check(['经办员', '执行员'].includes(user.role), '需要仓储办理权限');
    check(payload.requestId, '缺少本次申请标识');
    const fingerprint = JSON.stringify(payload),
      old = s.stockTransformations.find(r => r.requestId === payload.requestId);
    if (old) {
      check(old.fingerprint === fingerprint, '相同申请标识内容不一致');
      return s;
    }
    const date = payload.date || '2026-09-30',
      period = periodOf(date),
      validation = validateTransformation(s, {...payload, date}, user, 'create');
    assertPeriod(s, period, true);
    r = {
      id: nextId(s, 'TRANSFORM'),
      requestId: payload.requestId,
      fingerprint,
      date,
      period,
      org: validation.sources[0].b.org,
      type: payload.inputs.length > 1 ? '合批' : '拆包装',
      payload: copy({...payload, date, outputs: validation.outputs}),
      status: '待审核',
      maker: user.id
    };
    s.stockTransformations.push(r);
  } else {
    check(r, '仓储作业申请不存在');
    requireAccess(s, user, action === 'execute' ? 'execute' : 'approve', r, 'STK');
    if (action === 'approve' || action === 'reject') {
      check(user.role === '审核员' && user.id !== r.maker, '需要独立仓储审核人');
      check(r.status === '待审核', '申请不在待审核状态');
      if (action === 'reject') check(payload.reason?.trim(), '请填写驳回依据');
      r.status = action === 'approve' ? '已批准' : '已驳回';
      r.reviewer = user.id;
      r.reviewNote = payload.reason;
    } else if (action === 'cancel') {
      check(user.role === '审核员' && user.id !== r.maker, '需要独立仓储审核人');
      check(r.status === '已批准', '仅已批准且未执行的作业可作废');
      check(payload.reason?.trim(), '请填写作废依据');
      r.status = '已作废';
      r.cancelledBy = user.id;
      r.cancelReason = payload.reason;
    } else if (action === 'execute') {
      check(user.role === '执行员', '需要仓储执行权限');
      if (r.status === '已执行') return s;
      check(r.status === '已批准', '申请尚未批准');
      notApprover(r.reviewer, user);
      transform(s, r, user);
    } else throw Error('不支持的仓储作业动作');
  }
  audit(
    s,
    r.id,
    user,
    {
      request: '申请合批拆包装',
      approve: '批准合批拆包装',
      reject: '驳回合批拆包装',
      cancel: '作废已批准仓储作业',
      execute: '执行合批拆包装'
    }[action],
    payload.reason || r.payload.reason
  );
  s.revision++;
  return s;
}
