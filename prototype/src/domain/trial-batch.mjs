// WP-FIX CLOSE-qa11-config-2 (AUD-1-quality-production-13, QA-11; §4, §8; §14.4 U16; Q05/Q06): every positive output line of
// a completed research trial is registered as its own trial batch, kept under the trial record (never in the commercial
// batch table), so a good trial result never reaches commercial stock by itself. Converting a trial batch to commercial
// use needs the approved technology-transfer review, a purpose from the published conversion rule (configuration type
// trialBatchConversion, key = product or *) and its evidence, decided by the quality reviewer. The rule is an enterprise
// parameter: the demo publishes a SIM record; a record marked 待企业确认, or none at all, refuses the conversion. The
// approved conversion is a record only: putting the batch into commercial stock (receipt, release, valuation) is a
// separate business step this prototype does not perform.
import {requireThat as check, copy} from './core.mjs';
import {enterpriseParameter, enterprisePending} from './enterprise-parameters.mjs';

export const trialBatchConversionLabel = '试验批转商业规则';
export function validateTrialBatchConversion(r) {
  const c = r.content || {};
  check(String(r.key || '').trim(), `${trialBatchConversionLabel}的业务编码须为产品名称，或 * 表示全部产品`);
  check(
    c.purposes === enterprisePending ||
      (Array.isArray(c.purposes) && c.purposes.length > 0 && c.purposes.every(p => String(p || '').trim())),
    `请列出允许的试验批转商业用途，或标记为${enterprisePending}（Q05/Q06）`
  );
  check(String(c.basis || '').trim(), `请填写${trialBatchConversionLabel}的批准依据`);
  return true;
}
export const simTrialBatchConversions = () => [
  [
    'trialBatchConversion',
    '*',
    '试验批转商业规则（SIM 演练）',
    {
      purposes: ['商业试销', '商业生产投料'],
      basis: 'SIM 演练：技术转移评审全部通过后，试验批可按所列用途申请转商业；正式用途与放行条件待企业确认（Q05/Q06）'
    },
    '有效',
    'SIM 演练试验批转商业用途；正式规则待企业确认（Q05/Q06）'
  ]
];

export const trialBatches = s => (s.researchTrials || []).flatMap(run => run.trialBatches || []);
// Called when a trial run is completed (project execution or trial execution).
export function registerTrialBatches(s, run) {
  if (run.trialBatches?.length) return run.trialBatches;
  const project = s.docs?.[run.project],
    item = project?.fields?.['产品'] || '';
  run.trialBatches = (run.actualLines || [])
    .filter(line => Number(line.output) > 0)
    .map(line => ({
      id: `TB-${run.id}-${line.id}`,
      trialRun: run.id,
      project: run.project,
      line: line.id,
      name: line.name,
      item,
      qty: Number(line.output),
      unit: 'kg',
      org: run.org,
      status: '试验批',
      quality: '试验批（未商业转化）',
      purpose: '研发试验',
      created: run.date,
      freeze: 0
    }));
  return run.trialBatches;
}
export function convertTrialBatch(s, payload, user, on) {
  const run = (s.researchTrials || []).find(r => (r.trialBatches || []).some(b => b.id === payload.id)),
    batch = run?.trialBatches.find(b => b.id === payload.id);
  check(batch, '试验批不存在');
  check(batch.status === '试验批', '只有未转化的试验批可以申请转商业');
  check(user.role === '审核员', '试验批转商业须由质量审核岗位批准');
  const transfer = (s.researchTransfers || []).find(r => r.trial === run.id);
  check(transfer?.status === '已批准', '技术转移评审未全部通过，试验批不能转商业');
  const found =
    enterpriseParameter(s, 'trialBatchConversion', batch.item, on, batch.org) ||
    enterpriseParameter(s, 'trialBatchConversion', '*', on, batch.org);
  check(
    found && !found.pending,
    `${trialBatchConversionLabel}${found?.pending ? '（配置 ' + found.record.id + '）待企业确认' : '未配置'}（Q05/Q06），试验批不能转商业`
  );
  const rule = found.rule;
  check(
    rule.content.purposes.includes(payload.purpose),
    `用途“${payload.purpose || ''}”不在已发布的试验批转商业用途内（${rule.content.purposes.join('、')}）`
  );
  check(String(payload.evidence || '').trim(), '请登记试验批转商业的用途依据');
  batch.status = '已批准转商业';
  batch.conversion = {
    purpose: payload.purpose,
    evidence: payload.evidence,
    rule: rule.id,
    version: rule.version,
    transfer: transfer.id,
    user: user.id,
    date: on
  };
  (batch.history ||= []).push(copy({action: '批准转商业', ...batch.conversion}));
  return batch;
}
