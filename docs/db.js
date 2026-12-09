// 모든 심방 기록은 이 휴대폰 안(IndexedDB)에만 저장됩니다.
const DB_NAME = 'simbang-note';
const DB_VERSION = 1;
let dbPromise;

function openDB() {
  if (!dbPromise) {
    dbPromise = new Promise((resolve, reject) => {
      const req = indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains('visits')) db.createObjectStore('visits', { keyPath: 'id' });
        if (!db.objectStoreNames.contains('audio')) db.createObjectStore('audio', { keyPath: 'id' });
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  }
  return dbPromise;
}

async function tx(store, mode, fn) {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const t = db.transaction(store, mode);
    const result = fn(t.objectStore(store));
    t.oncomplete = () => resolve(result && 'result' in result ? result.result : result);
    t.onerror = () => reject(t.error);
  });
}

export const db = {
  listVisits: () => tx('visits', 'readonly', (s) => s.getAll()),
  getVisit: (id) => tx('visits', 'readonly', (s) => s.get(id)),
  putVisit: (v) => tx('visits', 'readwrite', (s) => s.put(v)),
  deleteVisit: async (id) => {
    await tx('visits', 'readwrite', (s) => s.delete(id));
    await tx('audio', 'readwrite', (s) => s.delete(id));
  },
  getAudio: (id) => tx('audio', 'readonly', (s) => s.get(id)),
  putAudio: (id, blob, mime) => tx('audio', 'readwrite', (s) => s.put({ id, blob, mime })),
};
