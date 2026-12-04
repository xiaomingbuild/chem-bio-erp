import {demoSeed} from '../demo-state.mjs';
import {migrateState} from './migration.mjs';
import {hydrateDocuments} from './hydrate-documents.mjs';

// The page load path (WP-FIX STATE-01). main.jsx only delegates here, so tests run the same code the page runs.
// storedState: the stored state as commands use it — explicit load migrations only, each recorded in the audit.
export function storedState(s, modules) {
  if (!s) s = demoSeed(modules);
  if (s.schema !== 2) throw Error('本地数据版本不兼容，原数据已保留，请通过备份恢复处理');
  return migrateState(s, {hydrate: true});
}
// pageView: drafts show blank fields they lack. It is never written back to storage.
export function pageView(s, modules) {
  return hydrateDocuments(storedState(s, modules), modules);
}
