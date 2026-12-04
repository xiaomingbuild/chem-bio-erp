// One read contract for COUNT. Local browser persistence is not a server security boundary.
const pick = (row, keys) =>
  Object.fromEntries(keys.filter(k => row?.[k] !== undefined).map(k => [k, structuredClone(row[k])]));
export const countStrict = (s, d) =>
  d?.code === 'COUNT' &&
  !!(
    d.countContractVersion ||
    d.countBlind ||
    (s.events || []).some(e => e.document === d.id && e.action === '初始化盲盘契约')
  );
export const countBlindActor = (s, d, user) =>
  countStrict(s, d) && [d.countBlind, ...(d.countBlind?.history || [])].some(round => round?.counter === user?.id);
export const countHasBlindAssignment = (s, user) => Object.values(s.docs || {}).some(d => countBlindActor(s, d, user));
export function countSourceToken(value) {
  let a = 2166136261,
    b = 2246822507;
  for (const ch of String(value)) {
    a = Math.imul(a ^ ch.charCodeAt(0), 16777619);
    b = Math.imul(b ^ ch.charCodeAt(0), 3266489909);
  }
  return 'COUNT-' + (a >>> 0).toString(16).padStart(8, '0') + (b >>> 0).toString(16).padStart(8, '0');
}
export function countObjectView(row) {
  return {
    ...pick(row, ['id', 'type', 'source', 'sourceKind', 'batch', 'order', 'org', 'owner', 'location', 'item', 'unit']),
    ...(row?.processes ? {processes: row.processes.filter(p => typeof p === 'string')} : {}),
    ...(row?.materialLots ? {materialLots: row.materialLots.map(l => pick(l, ['id', 'item', 'batch']))} : {})
  };
}
export const productionComponentView = c => ({
  ...pick(c, [
    'id',
    'process',
    'materialLot',
    'actual',
    'materialCompletion',
    'processingCompletion',
    'materialBasis',
    'processingBasis'
  ]),
  attachments: (c.attachments || []).map(a => pick(a, ['id', 'name', 'size', 'data']))
});
export function countDocumentView(s, d, user) {
  if (!countBlindActor(s, d, user)) return structuredClone(d);
  const result = pick(d, [
    'id',
    'code',
    'org',
    'date',
    'owner',
    'maker',
    'version',
    'status',
    'approval',
    'execution',
    'countContractVersion'
  ]);
  const round = d.countBlind || {};
  result.blindProjection = true;
  result.fields = {盘点方式: d.fields?.['盘点方式'] || '', 盘点阶段: round.stage || '范围准备'};
  result.lines = (round.objects || d.lines || []).map(row => ({
    ...countObjectView(row),
    ...pick(
      round.entries?.find(e => e.object === row.id),
      ['actual', 'unit', 'recordedBy', 'recordedAt', 'measurement']
    )
  }));
  result.countBlind = {
    ...pick(round, ['stage', 'round', 'counter', 'reviewer', 'startedAt', 'handedAt', 'recordVersion']),
    objects: (round.objects || []).map(countObjectView),
    entries: (round.entries || []).map(e => ({
      ...pick(e, ['object', 'actual', 'unit', 'note', 'recordedBy', 'recordedAt', 'measurement']),
      ...(e.components ? {components: e.components.map(productionComponentView)} : {})
    })),
    measurements: (round.measurements || [])
      .map(m =>
        pick(m, [
          'id',
          'physicalName',
          'method',
          'qty',
          'unit',
          'measuredAt',
          'validUntil',
          'basis',
          'volume',
          'density',
          'temperature',
          'factor',
          'tableVersion',
          'conversionBasis'
        ])
      )
      .map((m, i) => ({
        ...m,
        allocations: (round.measurements[i].allocations || []).map(a => pick(a, ['object', 'actual'])),
        attachments: (round.measurements[i].attachments || []).map(a => pick(a, ['id', 'name', 'size', 'data']))
      }))
  };
  result.productionHandoff = d.productionHandoff
    ? {
        ...pick(d.productionHandoff, ['stage', 'receiver', 'sentBy', 'round']),
        ...(d.productionHandoff.receipt ? {receipt: pick(d.productionHandoff.receipt, ['wip', 'by'])} : {})
      }
    : undefined;
  result.attachments = [];
  result.events = [];
  result.source = null;
  result.sourceLines = [];
  return result;
}
export function initializeCountBlind(s, d) {
  if (d.code !== 'COUNT') return;
  d.countContractVersion = 1;
  d.countBlind = {stage: '范围准备', round: 0, history: [], requests: {}};
  d.lines = (d.lines || []).map(l => ({...l, book: '', actual: ''}));
  s.events.push({
    id: 'EV' + String(s.events.length + 1).padStart(6, '0'),
    document: d.id,
    code: 'COUNT',
    org: d.org,
    user: d.owner,
    action: '初始化盲盘契约',
    detail: '新单须先确定范围，再由指定人员盲盘',
    time: new Date().toISOString()
  });
}
