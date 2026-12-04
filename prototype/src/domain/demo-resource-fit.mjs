import {configurationCommand, configurationFingerprint} from './configuration.mjs';
// Explicit new-demonstration construction only. Never called by load, migration or restore.
// All values are SIM examples, not enterprise capacities, permissions or cleaning evidence.
export function publishDemoResourceFit(state, modules, ids, {command, users}) {
  let s = state;
  const [maker, reviewer, executor, , admin] = users;
  for (const id of ids) {
    for (const [action, user, values] of [
      ['submit', maker, {}],
      ['approve', reviewer, {}],
      [
        'reviewCalibration',
        reviewer,
        {requestId: 'SIM-RESOURCE-REVIEW-' + id, reason: 'SIM-演练规格、有效容量与计量证书独立核对'}
      ],
      ['execute', executor, {}]
    ])
      s = command(s, modules, id, action, user, values);
    const source = s.published.find(r => r.source === id),
      scale = source.fields['资源类型'] === '器具',
      names = scale ? ['葡萄糖', '玉米淀粉', '生物多糖A', '生物多糖B'] : ['生物多糖A', '生物多糖B'];
    const content = {
      resources: source.lines.map(l => `${source.resourceIdentity}::${l.id}`),
      purpose: scale ? '计量称重负荷' : '产出能力',
      aggregation: '同维度求和',
      allowedMaterials: s.published
        .filter(r => r.code === 'MD' && r.org === source.org && names.includes(r.fields['产品']))
        .map(r => r.materialIdentity || r.source),
      allowedCategories: [],
      emptyPolicy: '禁止使用',
      dimension: '质量',
      unit: 'kg',
      minimum: 0,
      maximum: Number(source.fields['有效容量']),
      basis: scale
        ? 'SIM-一次实际毛重包含车辆及容器；仅列出的演练物料'
        : 'SIM-计划产品产出能力；不代表投入容器承载或储罐储存容量',
      forbiddenPairs: [],
      noForbiddenBasis: 'SIM-所列用途及演练物料已核对，无额外禁配；企业实施须另行确认'
    };
    const created = configurationCommand(
      s,
      'draft',
      {
        requestId: 'SIM-FIT-' + id,
        type: 'resourceFit',
        key: 'SIM-FIT-' + id,
        name: 'SIM-' + source.fields['资源名称'] + '适配',
        org: source.org,
        effective: source.fields['生效日期'],
        content
      },
      maker
    );
    s = created.s;
    for (const [action, user, payload] of [
      ['save', maker, {evidence: 'SIM-仅用于原型演练，企业正式启用前须批准实际物料及容量清单', sourceKind: '演示资料'}],
      ['simulate', maker, {}],
      ['submit', maker, {}],
      ['approve', reviewer, {}],
      ['publish', admin, {}]
    ]) {
      const r = s.configuration.find(r => r.id === created.id);
      s = configurationCommand(
        s,
        action,
        {
          id: r.id,
          editRevision: r.editRevision,
          expectedFingerprint: configurationFingerprint(r),
          requestId: 'SIM-' + r.id + '-' + action,
          ...payload
        },
        user
      ).s;
    }
  }
  s.revision = 0; // A newly constructed initial dataset starts at revision zero; document histories above remain intact.
  return s;
}
