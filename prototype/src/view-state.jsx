import {useState, useEffect} from 'react';
import {sessionStore, readJSON, writeJSON} from './ui/browser-storage.mjs';

// Navigation context belongs to the current browser tab. Business transactions
// remain in the shared ERP state and are never copied into a view preference.
export function useViewState(key, initial) {
  const storageKey = 'cb-erp-view-v13:' + key;
  // WP-FIX STATE-08: guarded tab storage; a full or blocked storage keeps the default view.
  const [value, setValue] = useState(() => readJSON(sessionStore, storageKey, initial));
  useEffect(() => {
    writeJSON(sessionStore, storageKey, value);
  }, [storageKey, value]);
  return [value, setValue];
}
