import {lineDefaults} from '../domain/document-model.mjs';
// WP-FIX AUD-1-ui-e2e-1 (§14.4 U10/U15): the cleaning part of a page save follows the document state. A draft or returned
// job saves the previous-product evidence and the standard preview; only an approved job records the cleaning actual.
export function cleaningSavePatch(d, draft = {}) {
  if (d?.status === '已批准')
    return Object.hasOwn(draft, 'cleaningActual') ? {cleaningActual: draft.cleaningActual} : {};
  const patch = {};
  for (const key of ['cleaningPreviousEvidence', 'cleaningPreview'])
    if (Object.hasOwn(draft, key)) patch[key] = draft[key];
  return patch;
}

// WP-FIX AUD-1-ui-e2e-9 (§14.4 U10, UI-04/UI-05): a line added on the page starts without item, spec, quantity, price,
// date, batch, output or operator; the user enters them (lineDefaults keeps the seed values for demo documents).
const blankKeys = ['item', 'spec', 'qty', 'price', 'due', 'batch', 'output', 'input', 'operator'];
export function newLineBlanks(kind) {
  const base = lineDefaults(kind, 0);
  return Object.fromEntries(blankKeys.filter(key => Object.hasOwn(base, key)).map(key => [key, '']));
}

// WP-FIX AUD-1-ui-e2e-4 (UI-09): the production equipment list shows fermenters and other equipment, not measuring
// instruments (器具, for example weighbridges), and names each by its business name.
export function productionEquipment(state) {
  return (state.equipment || []).filter(e => e.resourceType !== '器具');
}
