// WP-FIX AUD-1-quality-production-12 (QA-17; §8.4, §12, §14.4 U20; Q11): a rejudge recall generates its value-difference
// record — one line for every lot in the recall scope (in stock, in transit, outside) and one for every sold movement —
// valued by the published recall valuation basis (configuration type recallValuation, key = item or *). The basis is an
// enterprise parameter: the demo publishes a SIM record (账面成本); a record marked 待企业确认, or none at all, leaves the
// lines unvalued and the record 待企业确认, and the finance hand-over of the recall (reviewRecallValue) is refused until the
// basis is confirmed. The recall itself — holds, cancelled instructions, notices — is never held back by the valuation.
import {requireThat as check, quantity} from './core.mjs';
import {enterpriseParameter, enterprisePending} from './enterprise-parameters.mjs';

// Bases this prototype can value; any other basis the enterprise confirms needs its own implementation first.
export const recallValuationModes = ['账面成本'];
export const recallValuationLabel = '召回价值差额计价口径';
export function validateRecallValuation(r) {
  const c = r.content || {},
    key = String(r.key || '').trim();
  check(key, '召回价值差额计价口径的业务编码须为物料名称，或 * 表示全部物料');
  check(
    [...recallValuationModes, enterprisePending].includes(c.mode),
    `召回价值差额计价口径只能为 ${recallValuationModes.join('、')}，或标记为${enterprisePending}（Q11）`
  );
  check(String(c.basis || '').trim(), '请填写召回价值差额计价口径的批准依据');
  return true;
}
export const simRecallValuations = () => [
  [
    'recallValuation',
    '*',
    '召回价值差额计价口径（SIM 演练）',
    {
      mode: '账面成本',
      basis: 'SIM 演练：在库、在途、在外批次按批次账面成本，已售按出库成本；正式口径待企业确认（Q11）'
    },
    '有效',
    'SIM 演练召回计价口径；正式口径待企业确认（Q11）'
  ]
];

function soldCost(s, row) {
  const shipment = s.docs?.[row.document],
    lines = (shipment?.lines || []).filter(l => l.batch === row.batch && Number.isFinite(Number(l.issuedCost)));
  const qty = lines.reduce((n, l) => n + Number(l.weight ?? l.qty ?? 0), 0);
  if (!lines.length || !(qty > 0)) return null;
  return Math.round((lines.reduce((n, l) => n + Number(l.issuedCost), 0) * Number(row.qty)) / qty);
}
export function recallValueRecord(s, rc, d) {
  const on = d.date,
    item = s.batches.find(b => b.id === rc.root)?.item || '';
  const found =
    (item && enterpriseParameter(s, 'recallValuation', item, on, d.org)) ||
    enterpriseParameter(s, 'recallValuation', '*', on, d.org);
  const confirmed = found && !found.pending,
    rule = found?.rule || found?.record || null;
  const lots = [
    ...rc.inventory.map(r => ({...r, scope: '在库'})),
    ...(rc.transit || []).map(r => ({...r, scope: '在途'})),
    ...(rc.outside || []).map(r => ({...r, scope: '在外'}))
  ];
  const lines = [
    ...lots.map(r => {
      const b = s.batches.find(x => x.id === r.batch);
      return {
        batch: r.batch,
        scope: r.scope,
        qty: quantity(r.qty),
        amount: confirmed ? Math.round(Number(b?.cost || 0)) : null,
        basis: confirmed ? '批次账面成本' : ''
      };
    }),
    ...rc.sold.map(r => {
      const amount = confirmed ? soldCost(s, r) : null;
      return {
        movement: r.movement,
        document: r.document,
        batch: r.batch,
        scope: '已售',
        qty: quantity(r.qty),
        amount: confirmed ? (amount ?? 0) : null,
        basis: confirmed ? (amount === null ? '出库成本待核对（未找到出库成本，按 0 列示）' : '出库成本') : ''
      };
    })
  ];
  const policy = rule ? {rule: rule.id, version: rule.version, mode: rule.content?.mode, key: rule.key} : null;
  if (!confirmed)
    return {
      status: enterprisePending,
      question: 'Q11',
      policy,
      lines,
      amount: null,
      message: `${recallValuationLabel}${policy ? '（配置 ' + policy.rule + '）' : ''}待企业确认（Q11），召回价值差额未计价，价值交接须待口径确认后办理`
    };
  return {
    status: '已生成',
    policy,
    lines,
    amount: lines.reduce((n, l) => n + l.amount, 0),
    generatedAt: on,
    source: d.id
  };
}
// The finance hand-over of a recall whose value-difference record still waits for the enterprise basis is refused.
export function requireRecallValuation(rc) {
  check(!rc.value || rc.value.status !== enterprisePending, rc.value?.message || '');
}
