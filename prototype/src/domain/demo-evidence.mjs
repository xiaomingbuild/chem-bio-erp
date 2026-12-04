// WP-FIX CLOSE-ui-p2-5 (AUD-1-ui-e2e-8 residual; UI-05, §8.3 QL02, §7.1): the demo documents generated for a new demo
// state (seed) leave their reason, basis and evidence fields to a SIM configuration record (type demoEvidence, key *):
// each field that the document template would fill with a code text (业务记录已核对 or a fixed demo record number) takes
// the record's SIM text, and the document cites the record and version. Without a published record, or while it is
// marked 待企业确认, those fields stay empty and are entered from the real business record before submission.
import {requireThat as check} from './core.mjs';
import {enterpriseParameter} from './enterprise-parameters.mjs';

export const demoEvidenceLabel = '演示单据依据文字';
const evidenceKey = key => /原因|依据|证据/.test(key);
// codeDefaults: the document template defaults (document-model defaultValues), passed in to keep this module free of
// the document model (the configuration types import it).
const codeText = (key, value, codeDefaults) =>
  value === '业务记录已核对' || (!!codeDefaults[key] && value === codeDefaults[key]);
export function validateDemoEvidence(r) {
  check(String(r.key || '') === '*', `${demoEvidenceLabel}的业务编码须为 *（全部演示单据）`);
  check(/SIM/.test(String(r.content?.text || '')), `${demoEvidenceLabel}须标明 SIM（演示用途），不能作为正式业务依据`);
  check(String(r.content?.basis || '').trim(), `请填写${demoEvidenceLabel}的批准依据`);
  return true;
}
export const simDemoEvidence = () => [
  [
    'demoEvidence',
    '*',
    '演示单据依据文字（SIM 演练）',
    {
      text: 'SIM-演示：演示单据依据，正式依据由经办人按实际业务录入',
      basis: 'SIM 演练：仅用于新建演示数据的草稿和样例单据；正式业务的原因、依据和证据由经办人录入'
    },
    '有效',
    'SIM 演示单据依据文字'
  ]
];

export function applyDemoEvidence(s, codeDefaults = {}) {
  const found = enterpriseParameter(s, 'demoEvidence', '*', s.accessDate || '2026-09-30', s.organization),
    text = found && !found.pending ? found.content.text : '';
  for (const d of Object.values(s.docs || {})) {
    const keys = Object.keys(d.fields || {}).filter(
      key => evidenceKey(key) && codeText(key, d.fields[key], codeDefaults)
    );
    if (!keys.length) continue;
    for (const key of keys) d.fields[key] = text;
    if (text) d.demoEvidence = {rule: found.rule.id, version: found.rule.version, fields: keys};
  }
  return s;
}
