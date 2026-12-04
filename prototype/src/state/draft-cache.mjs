// Unsaved form drafts kept in the tab (WP-FIX STATE-04). A draft belongs to one document as it was when editing
// started, in one generation of the business data: the state epoch (state.dataEpoch, renewed by every restore and demo
// reset) and a fingerprint of the stored document. A draft whose epoch or base fingerprint no longer matches belongs to
// discarded data: it is removed and never reloaded into the form, so it cannot be written back by the next save.
// `store` is a guarded key/value store (ui/browser-storage.mjs sessionStore, or webStore(...) around a Storage).
export const draftPrefix = 'erp-draft-';
export const draftKey = id => draftPrefix + id;
export const stateEpoch = s => s?.dataEpoch || '';

// FNV-1a over the stored content that a save would replace; enough to tell two versions of a document apart.
export function documentFingerprint(d) {
  const text = JSON.stringify([
    d?.id,
    d?.code,
    d?.version,
    d?.status,
    d?.date,
    d?.fields,
    d?.lines,
    d?.attachments || []
  ]);
  let hash = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash.toString(16).padStart(8, '0') + ':' + text.length;
}
function parse(store, id) {
  const raw = store.get(draftKey(id));
  if (raw === null) return null;
  try {
    return JSON.parse(raw);
  } catch {
    store.remove(draftKey(id));
    return null;
  }
}
// Writes the draft. While the same editing session continues (same epoch, same starting version) the base fingerprint
// of the document as it was when editing started is kept, so a later change by another tab still shows as a conflict.
export function writeDraft(store, s, d, content) {
  const prior = parse(store, d.id),
    epoch = stateEpoch(s);
  const base =
    prior && prior.epoch === epoch && prior.version === content.version && prior.base
      ? prior.base
      : documentFingerprint(d);
  return store.set(draftKey(d.id), JSON.stringify({...content, epoch, base}));
}
// Returns {draft, conflict, discarded}. conflict: the stored document has a newer version than the draft started from.
export function readDraft(store, s, d) {
  const draft = d ? parse(store, d.id) : null;
  if (!draft) return {draft: null, conflict: false, discarded: false};
  const stale =
    draft.epoch !== stateEpoch(s) ||
    !draft.base ||
    (draft.version === d.version && draft.base !== documentFingerprint(d));
  if (stale) {
    store.remove(draftKey(d.id));
    return {draft: null, conflict: false, discarded: true};
  }
  return {draft, conflict: draft.version !== d.version, discarded: false};
}
export function removeDraft(store, id) {
  store.remove(draftKey(id));
}
export function clearDrafts(store) {
  for (const key of store.keys()) if (key.startsWith(draftPrefix)) store.remove(key);
}
// Adapts a Web Storage object (tests, or a storage other than the page's sessionStore) to the store interface.
export function webStore(storage) {
  return {
    get: key => storage.getItem(key),
    set: (key, value) => {
      storage.setItem(key, value);
      return true;
    },
    remove: key => storage.removeItem(key),
    keys: () => Object.keys(storage)
  };
}
