// UX-FLOW-01: choices for purchase header fields that used to be free text; values come from published configuration and materials.
import {effectiveMaterialChoices} from './domain/material-coding.mjs';

const unique = values => [...new Set(values.filter(value => value != null && String(value).trim()))];
const active = (row, org, date) =>
  row.status === '有效' &&
  (!row.org || row.org === org) &&
  (!row.effective || row.effective <= date) &&
  (!row.ended || date < row.ended);
const classes = (s, {org, date}) =>
  (s.configuration || [])
    .filter(row => row.type === 'materialClass' && active(row, org, date))
    .map(row => row.content || {});
const materials = (s, context) => {
  try {
    return effectiveMaterialChoices(s, context);
  } catch {
    return [];
  }
};

export const usageOptions = (s, context) =>
  unique([
    ...classes(s, context).flatMap(c => c.usages || [c.usage]),
    ...materials(s, context).map(m => m.fields?.['用途'])
  ]);
export const marketOptions = (s, context) =>
  unique([
    ...classes(s, context).flatMap(c => c.markets || [c.market]),
    ...materials(s, context).map(m => m.fields?.['目标市场'])
  ]);
export const regulatoryOptions = (s, context) =>
  unique(['非管制', ...materials(s, context).map(m => m.fields?.['监管类别'])]);
// WP-FIX UI-10 (§11.1): sales-order header choices. Payment terms are the published 付款条件 records (paymentTerm, whose
// key is the term text); quality-price terms are those of the signed sales contracts of this organisation. A value
// outside the lists stays visible as not current; nothing is typed freely.
const contractTerms = (s, {org, date, customer}) =>
  (s.contracts || [])
    .filter(
      row =>
        row.direction === '销售' &&
        (!org || row.org === org) &&
        (!customer || row.party === customer) &&
        (!row.effective || row.effective <= date) &&
        (!row.expires || date <= row.expires)
    )
    .map(row => row.terms || {});
export const paymentTermOptions = (s, context) =>
  unique([
    ...(s.configuration || [])
      .filter(row => row.type === 'paymentTerm' && active(row, context.org, context.date))
      .map(row => row.key),
    ...contractTerms(s, context).map(t => t.payment)
  ]);
export const qualityTermOptions = (s, context) => unique(contractTerms(s, context).map(t => t.quality));
export function salesHeaderOptions(s, key, context) {
  return key === '用途'
    ? usageOptions(s, context)
    : key === '目标市场'
      ? marketOptions(s, context)
      : key === '付款条件'
        ? paymentTermOptions(s, context)
        : key === '质价条款'
          ? qualityTermOptions(s, context)
          : [];
}
