// Explicit new-demo setup only. Never called by seed, load, migration or restore.
import {create, save, command, users} from './erp-store.mjs';
import {configurationCommand} from './domain/configuration.mjs';
import {prepareMaterialRevision, effectiveMaterialChoices} from './domain/material-coding.mjs';
import {
  compliancePolicyKey,
  previewRegulatoryClassification,
  previewDocumentCompliance,
  hasComplianceContract
} from './domain/compliance-configuration.mjs';
let request = 0;
export function publishDemoCompliance(state, modules) {
  let s = state;
  const date = '2026-09-25',
    code = '非管制',
    type = 'SIM-演练许可';
  for (const activity of ['采购', '销售', '出口']) {
    const made = configurationCommand(
      s,
      'draft',
      {
        type: 'compliancePolicy',
        key: compliancePolicyKey(code, activity),
        name: 'SIM-演练物料' + activity + '证照要求',
        org: s.organization,
        effective: date,
        evidence: 'SIM-仅演示重置使用；四个样例物料要求一项有限范围演练证照，非企业正式法律判断',
        sourceKind: '演示资料',
        content: {
          classificationCode: code,
          classificationName: 'SIM-演练非管制分类',
          activity,
          requiredTypes: [type],
          basis: 'SIM-明确核验样例持证，无实际监管效力'
        },
        requestId: 'SIM-COMPLIANCE-' + ++request
      },
      users[0]
    );
    s = made.s;
    for (const [op, user] of [
      ['simulate', users[0]],
      ['submit', users[0]],
      ['approve', users[1]],
      ['publish', users[4]]
    ])
      s = configurationCommand(
        s,
        op,
        {
          id: made.id,
          editRevision: s.configuration.find(r => r.id === made.id).editRevision,
          requestId: 'SIM-COMPLIANCE-' + ++request,
          sample: {businessDate: date}
        },
        user
      ).s;
  }
  const identities = ['MD-202609-0002', 'MD-202609-0003', 'MD-202609-0004', 'MD-202609-0005'];
  for (const source of identities) {
    const made = create(s, modules, 'MD', users[0], date);
    s = made.s;
    prepareMaterialRevision(s, source, s.docs[made.id]);
    s = save(
      s,
      modules,
      made.id,
      {fields: {业务日期: date, 监管活动: ['采购', '销售', '出口'], 生效日期: date}},
      users[0]
    );
    s = save(
      s,
      modules,
      made.id,
      {regulatoryClassificationPreview: previewRegulatoryClassification(s, s.docs[made.id])},
      users[0]
    );
    for (const [op, user] of [
      ['submit', users[0]],
      ['approve', users[1]],
      ['execute', users[2]]
    ])
      s = command(s, modules, made.id, op, user);
    const md = s.docs[made.id],
      cmp = create(s, modules, 'CMP', users[0], date);
    s = cmp.s;
    const attachment = {
      id: 'SIM-LICENSE-' + cmp.id,
      version: 1,
      org: md.org,
      document: cmp.id,
      name: 'SIM-演练证照-' + md.fields['产品'] + '.txt',
      size: new TextEncoder().encode('SIM approved demonstration evidence only').length,
      data: 'data:text/plain;base64,' + btoa('SIM approved demonstration evidence only')
    };
    s = save(
      s,
      modules,
      cmp.id,
      {
        fields: {
          业务日期: date,
          物料: md.fields['产品'],
          监管类别: code,
          业务方向: '采购',
          用途: md.fields['用途'],
          适用市场: md.fields['目标市场'],
          审核结论: 'SIM-资料已核对'
        },
        lines: [{id: 'CHECK1', stage: '购前', name: 'SIM有限覆盖范围核对', evidence: 'SIM-演练证照原件', pass: true}],
        attachments: [attachment],
        licenseEvidence: [
          {
            id: 'LICENSE1',
            type,
            number: 'SIM-' + source,
            holderOrg: md.org,
            products: [source],
            uses: [md.fields['用途']],
            markets: [md.fields['目标市场']],
            activities: ['采购', '销售', '出口'],
            validFrom: date,
            validTo: '2027-12-31',
            basis: 'SIM-仅此物料、食品配料用途和国内市场演练覆盖',
            attachments: [{id: attachment.id, version: 1}]
          }
        ]
      },
      users[0]
    );
    s = save(s, modules, cmp.id, {compliancePreview: previewDocumentCompliance(s, s.docs[cmp.id])}, users[0]);
    for (const [op, user] of [
      ['submit', users[0]],
      ['approve', users[1]],
      ['execute', users[2]]
    ])
      s = command(s, modules, cmp.id, op, user);
  }
  const latest = effectiveMaterialChoices(s, {org: s.organization, date});
  for (const d of Object.values(s.docs).filter(
    row => row.code === 'BP' && row.status === '已完成' && row.partnerTradeContractVersion === 1
  )) {
    const attachment = d.attachments[0],
      prior = new Map(d.partnerTradeScope.rows.map(row => [row.material.id, row]));
    d.partnerTradeScope.rows = latest.map((material, index) => {
      const old = prior.get(material.id);
      return {
        ...old,
        id: old?.id || `R${index + 1}`,
        material: {id: material.id, source: material.source, version: material.version},
        use: material.fields['用途'],
        market: material.fields['目标市场'] || '国内',
        effective: date,
        until: d.fields['证照有效期'],
        evidence: old?.evidence || `SIM-演练客商范围依据-${d.id}-${material.source}`,
        attachment: {id: attachment.id, version: attachment.version}
      };
    });
    d.snapshot.partnerTradeScope = structuredClone(d.partnerTradeScope);
    d.masterReview.snapshot = structuredClone(d.snapshot);
    d.masterReview.lines = [
      d.masterReview.lines.find(row => row.line === 'business'),
      ...d.partnerTradeScope.rows.map(row => ({
        line: 'trade:' + row.id,
        decision: '适用',
        evidence: 'SIM-逐项核对客商产品用途范围'
      }))
    ];
    const published = s.published.find(row => row.code === 'BP' && row.source === d.id);
    published.partnerTradeScope = structuredClone(d.partnerTradeScope);
    published.review = structuredClone(d.masterReview);
  }
  return s;
}
export function prepareDemoComplianceConsumer(state, modules, id) {
  const d = state.docs[id];
  if (!hasComplianceContract(state, d) || !['PR', 'PO', 'SO', 'SHIP', 'EXPORT'].includes(d.code)) return state;
  let s = state;
  const records = Object.values(s.docs).filter(
    x =>
      x.code === 'CMP' &&
      x.org === d.org &&
      x.status === '已完成' &&
      x.licenseEvidence?.some(row => row.type === 'SIM-演练许可')
  );
  const ids = [...new Set(records.map(x => x.id))];
  const fields = {合规来源: ids};
  if (['PR', 'PO'].includes(d.code)) {
    fields['用途'] = d.fields['用途'] || '食品配料';
    fields['适用市场'] = d.fields['适用市场'] || '国内';
  }
  const lines = ['PR', 'PO', 'SO'].includes(d.code)
    ? d.lines.map(line => ({
        ...line,
        complianceDocuments: records.filter(x => x.fields['物料'] === line.item).map(x => x.id)
      }))
    : d.lines;
  s = save(s, modules, id, {fields, lines}, users[0]);
  return save(s, modules, id, {compliancePreview: previewDocumentCompliance(s, s.docs[id])}, users[0]);
}
