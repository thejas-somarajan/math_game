const open = () =>
  new Promise<IDBDatabase>((resolve, reject) => {
    const r = indexedDB.open("sky-cloud-cache", 1);
    r.onupgradeneeded = () => r.result.createObjectStore("cache");
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error);
  });
export async function cacheGet<T>(key: string): Promise<T | undefined> {
  const db = await open();
  try {
    return await new Promise((resolve, reject) => {
      const r = db.transaction("cache").objectStore("cache").get(key);
      r.onsuccess = () => resolve(r.result);
      r.onerror = () => reject(r.error);
    });
  } finally {
    db.close();
  }
}
let writes = Promise.resolve();
export function cachePut(key: string, value: unknown): Promise<void> {
  const snapshot = structuredClone(value);
  writes = writes.catch(() => {}).then(() => write(key, snapshot));
  return writes;
}
async function write(key: string, value: unknown) {
  const db = await open();
  try {
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction("cache", "readwrite");
      if (value === undefined) tx.objectStore("cache").delete(key);
      else tx.objectStore("cache").put(value, key);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error);
    });
  } finally {
    db.close();
  }
}
