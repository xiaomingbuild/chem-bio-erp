import {schema} from '../domain/document-model.mjs';
import {hydrateSourcing} from '../domain/sourcing.mjs';

const editing = d => ['草稿', '已退回'].includes(d.status);
const blankValue = type => (type === 'check' ? false : '');

// The page view of a stored state (WP-FIX STATE-01). Only drafts and returned documents are still being
// edited; a field or line column they lack is shown blank. No business value is filled in: no quantity,
// price, material, batch or evidence text. Submitted, approved and completed documents are left as stored.
// The input is not changed and the result is never written back; schema changes belong to migrateState.
export function hydrateDocuments(s, modules) {
  let docs = null;
  for (const [id, d] of Object.entries(s.docs || {})) {
    const m = modules.find(row => row.code === d.code);
    if (!m || !editing(d)) continue;
    const next =
      d.code === 'SRC'
        ? hydrateSourcing(structuredClone(d))
        : {...d, fields: {...d.fields}, lines: (d.lines || []).map(line => ({...line}))};
    if (d.code !== 'SRC') {
      for (const k of [...m.fields, ...m.executionFields]) if (next.fields[k] === undefined) next.fields[k] = '';
      next.lines.forEach((line, i) => {
        if (line.id === undefined) line.id = 'L' + (i + 1);
        for (const [k, , type] of schema[m.kind] || schema.material)
          if (line[k] === undefined) line[k] = blankValue(type);
      });
    }
    (docs ||= {...s.docs})[id] = next;
  }
  return docs ? {...s, docs} : s;
}
