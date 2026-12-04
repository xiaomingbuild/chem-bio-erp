// WP-FIX F7c (UI-09, UI-16): what a page shows for stored values. Pages show business names and formatted dates;
// account ids, material identity keys, internal record paths and raw ISO timestamps stay in the stored record.
import {users} from '../domain/context.mjs';

const pad = value => String(value).padStart(2, '0');
const localDateTime = /^(\d{4}-\d{2}-\d{2})T(\d{2}:\d{2})(?::\d{2}(?:\.\d+)?)?$/;
const zonedDateTime = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:?\d{2})$/;
// UI-16: a business date-time (2026-09-25T12:00) reads 2026-09-25 12:00; a system timestamp with a zone is shown in
// local time. Any other value is returned unchanged.
export function formatDisplayValue(value) {
  if (typeof value !== 'string') return value;
  const local = value.match(localDateTime);
  if (local) return local[1] + ' ' + local[2];
  if (zonedDateTime.test(value)) {
    const at = new Date(value);
    if (!Number.isNaN(at.getTime()))
      return `${at.getFullYear()}-${pad(at.getMonth() + 1)}-${pad(at.getDate())} ${pad(at.getHours())}:${pad(at.getMinutes())}`;
  }
  return value;
}
// UI-09: an account id is shown as the person and post.
export function userLabel(id, list = users) {
  const user = list.find(row => row.id === id);
  return user ? `${user.name}（${user.role}）` : id || '—';
}
// UI-09: a material identity key is shown as the published material name and code.
export function materialIdentityLabel(state, identity) {
  const rows = [...(state?.published || []), ...Object.values(state?.docs || {})].filter(
    row => row.code === 'MD' && (row.materialIdentity || row.source || row.id) === identity
  );
  const row = rows.find(r => r.status === '有效') || rows.at(-1);
  if (!row) return identity || '—';
  const name = row.fields?.['产品'] || '物料',
    code = row.materialCode || row.fields?.['物料编码'];
  return code ? `${name} · ${code}` : name;
}
// UI-09: the stored reference path of a material impact row, in business words.
const pathParts = [
  [/^plan\.snapshot\.recipeSnapshot\.lines\[(\d+)\]/, i => `计划送审版本配方第 ${i} 行`],
  [/^plan\.recipeSnapshot\.lines\[(\d+)\]/, i => `计划配方快照第 ${i} 行`],
  [/^workOrder\.recipe\.lines\[(\d+)\]/, i => `工单配方第 ${i} 行`],
  [/^workOrder\.approvedMaterials\[(\d+)\]/, i => `工单批准用料第 ${i} 行`],
  [/^workOrder\.materialLots\[(\d+)\]/, i => `工单领料批次第 ${i} 项`],
  [/^plan\.snapshot\.materialReferences\[product\]/, () => '计划送审版本产品物料引用'],
  [/^plan\.materialReferences\[product\]/, () => '计划产品物料引用'],
  [/^plan\.snapshot\.fields\.产品/, () => '计划送审版本产品'],
  [/^plan\.fields\.产品/, () => '计划产品']
];
export function referencePathLabel(path) {
  const text = String(path ?? '');
  for (const [pattern, label] of pathParts) {
    const match = text.match(pattern);
    if (!match) continue;
    const rest = text.slice(match[0].length);
    return (
      label(match[1] === undefined ? undefined : Number(match[1]) + 1) +
      (rest.includes('ISS→RCV→PO') ? '（领料、收货至采购订单物料引用）' : '')
    );
  }
  return text || '—';
}
