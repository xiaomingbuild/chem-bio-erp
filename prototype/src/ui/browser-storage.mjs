// Guarded access to the browser's sessionStorage and localStorage for page conveniences (WP-FIX STATE-08): remembered
// filters, tabs, scroll positions, the chosen demo user and unsaved form drafts. A full, blocked or missing storage
// (private mode, quota, disabled site data) must never break a page action, so every call is wrapped: a failed read
// gives null, a failed write or removal is skipped. Business data never goes through here (see adapters/storage.mjs).
function guarded(area) {
  const target = () => {
    try {
      return globalThis[area] || null;
    } catch {
      return null;
    }
  };
  return {
    get(key) {
      try {
        return target()?.getItem(key) ?? null;
      } catch {
        return null;
      }
    },
    set(key, value) {
      try {
        target()?.setItem(key, value);
        return true;
      } catch {
        return false;
      }
    },
    remove(key) {
      try {
        target()?.removeItem(key);
      } catch {
        /* nothing stored can be removed */
      }
    },
    keys() {
      try {
        const store = target();
        return store ? Object.keys(store) : [];
      } catch {
        return [];
      }
    }
  };
}
export const sessionStore = guarded('sessionStorage');
export const localStore = guarded('localStorage');
export function readJSON(store, key, fallback = null) {
  const raw = store.get(key);
  if (raw === null) return fallback;
  try {
    const value = JSON.parse(raw);
    return value === null || value === undefined ? fallback : value;
  } catch {
    return fallback;
  }
}
export function writeJSON(store, key, value) {
  return store.set(key, JSON.stringify(value));
}
