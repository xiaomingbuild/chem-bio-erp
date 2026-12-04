// Pre-restore archives live under their own storage key (WP-FIX STATE-06). restoreBackup keeps a complete copy of the
// state it replaces; storing that copy inside the business state made every restore add a full state (2.27 MB →
// 10.37 MB after two). The business state keeps only the archive list (id, time, reason); the storage adapter moves
// each snapshot to `<state key>:restore-archive:<id>` in the same database transaction as the state.
export const archiveKey = (key, id) => key + ':restore-archive:' + id;

// Returns the state with snapshot-free archive rows and the snapshots to store separately. The input is not changed.
export function splitRestoreArchives(state) {
  const rows = state?.restoreArchives;
  if (!Array.isArray(rows) || !rows.some(row => row && Object.hasOwn(row, 'snapshot'))) return {state, archives: []};
  const archives = [],
    list = rows.map(row => {
      if (!row || !Object.hasOwn(row, 'snapshot')) return row;
      const {snapshot, ...meta} = row;
      archives.push({id: row.id, snapshot});
      return {...meta, storage: 'separate'};
    });
  return {state: {...state, restoreArchives: list}, archives};
}
