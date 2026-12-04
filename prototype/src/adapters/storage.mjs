import {migrateState} from '../state/migration.mjs';
import {archiveKey, splitRestoreArchives} from '../state/restore-archives.mjs';
// IndexedDB is authoritative. The small localStorage mirror only preserves
// inspection/legacy compatibility; large states use a revision marker there.
const databaseName = 'cb-erp-prototype',
  storeName = 'business-state';
let connection, channel;
const conflict = '业务数据已在其他窗口更新，本次输入已保留，请重新核对';
function database() {
  if (!connection)
    connection = new Promise((resolve, reject) => {
      if (!globalThis.indexedDB) {
        reject(new Error('当前浏览器无法使用本地业务数据库，请使用支持 IndexedDB 的浏览器'));
        return;
      }
      const request = indexedDB.open(databaseName, 1);
      request.onupgradeneeded = () => request.result.createObjectStore(storeName);
      request.onerror = () => reject(request.error);
      request.onblocked = () => reject(new Error('其他窗口正在使用旧数据版本，请关闭旧窗口后重新加载'));
      request.onsuccess = () => {
        const db = request.result;
        db.onversionchange = () => {
          db.close();
          connection = null;
        };
        resolve(db);
      };
    }).catch(error => {
      connection = null;
      throw error;
    });
  return connection;
}
function legacy(key) {
  // WP-FIX STATE-08: a blocked localStorage (private mode, disabled site data) is a business message, not a raw error.
  let raw;
  try {
    raw = globalThis.localStorage?.getItem(key);
  } catch {
    throw new Error('浏览器本地存储不可用，无法确认原有业务数据，原数据已保留；请允许本站使用本地存储后重新加载');
  }
  if (raw == null) return undefined;
  let value;
  try {
    value = JSON.parse(raw);
  } catch {
    throw new Error('原本地数据无法解析，已保留原数据；请通过备份恢复处理');
  }
  if (value?.storage === 'indexeddb') throw new Error('本地业务数据库记录缺失，已保留版本标记；请通过备份恢复处理');
  return value;
}
function storedState(value, present, key) {
  if (present && value === undefined) throw new Error('本地业务数据值无效，原数据已保留');
  return migrateState(present ? value : legacy(key));
}
function notificationChannel() {
  if (!channel && globalThis.BroadcastChannel) channel = new BroadcastChannel(databaseName);
  return channel;
}
function publish(key, value) {
  const marker = JSON.stringify({storage: 'indexeddb', revision: value.revision}),
    json = JSON.stringify(value);
  try {
    globalThis.localStorage.setItem(key, json.length <= 750000 ? json : marker);
  } catch {
    try {
      globalThis.localStorage.setItem(key, marker);
    } catch {
      /* IndexedDB commit has succeeded; mirror failure is not business failure. */
    }
  }
  notificationChannel()?.postMessage({key, revision: value.revision});
}
export async function readState(key) {
  const db = await database();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(storeName, 'readonly'),
      store = tx.objectStore(storeName),
      request = store.get(key),
      count = store.count(key);
    let value, present;
    count.onsuccess = () => {
      present = count.result > 0;
    };
    request.onsuccess = () => {
      value = request.result;
    };
    tx.oncomplete = () => {
      try {
        resolve(storedState(value, present, key));
      } catch (e) {
        reject(e);
      }
    };
    tx.onabort = () => reject(tx.error || new Error('读取本地业务数据失败'));
  });
}
export async function writeState(key, value, {expectedRevision, ifAbsent = false} = {}) {
  if (value === undefined) throw new Error('待保存业务数据为空，原数据已保留');
  value = migrateState(value);
  const db = await database();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(storeName, 'readwrite'),
      store = tx.objectStore(storeName),
      request = store.get(key),
      count = store.count(key);
    let failure,
      result = value,
      stored,
      written = false;
    request.onsuccess = () => {
      stored = request.result;
    };
    count.onsuccess = () => {
      try {
        const present = count.result > 0,
          current = storedState(stored, present, key);
        // WP-FIX STATE-08: opening the page finds the state present; nothing is written and no other tab is notified.
        if (ifAbsent && present) {
          result = current;
          return;
        }
        if (expectedRevision !== undefined && current?.revision !== expectedRevision) throw new Error(conflict);
        // WP-FIX STATE-06: pre-restore snapshots go to their own keys in the same transaction; the state keeps the list.
        const split = splitRestoreArchives(ifAbsent && current ? current : value);
        result = split.state;
        store.put(result, key);
        for (const archive of split.archives) store.put(archive.snapshot, archiveKey(key, archive.id));
        written = true;
      } catch (e) {
        failure = e;
        tx.abort();
      }
    };
    tx.oncomplete = () => {
      if (written)
        try {
          publish(key, result);
        } catch {
          /* Notification failure cannot roll back a committed database transaction. */
        }
      resolve(result);
    };
    tx.onabort = () => reject(failure || tx.error || new Error('本地业务数据未能保存，本次操作未入账'));
  });
}
// WP-FIX STATE-06: the pre-restore snapshot kept for one restore record. A state saved before archives had their own
// key still carries the snapshot inline until its next save.
export async function readRestoreArchive(key, id) {
  const db = await database();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(storeName, 'readonly'),
      store = tx.objectStore(storeName),
      archive = store.get(archiveKey(key, id)),
      state = store.get(key);
    tx.oncomplete = () => {
      const inline = state.result?.restoreArchives?.find?.(row => row?.id === id)?.snapshot;
      const snapshot = archive.result ?? inline;
      if (snapshot === undefined) reject(new Error('恢复前快照不在本浏览器存储中：' + id));
      else resolve(snapshot);
    };
    tx.onabort = () => reject(tx.error || new Error('读取恢复前快照失败'));
  });
}
export function subscribeState(key, callback) {
  const onStorage = e => {
      if (e.key === key) callback();
    },
    onMessage = e => {
      if (e.data?.key === key) callback();
    };
  window.addEventListener('storage', onStorage);
  const bus = notificationChannel();
  bus?.addEventListener('message', onMessage);
  return () => {
    window.removeEventListener('storage', onStorage);
    bus?.removeEventListener('message', onMessage);
  };
}
