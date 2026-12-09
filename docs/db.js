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

// 한 심방에 녹음이 여러 개(끊겼다가 다시 녹음한 경우) 있을 수 있습니다.
// 예전 형식 { blob, mime } 도 녹음 1개로 읽어 줍니다.
function normalizeAudio(rec) {
  if (!rec) return [];
  if (Array.isArray(rec.segments)) return rec.segments;
  if (rec.blob) return [{ blob: rec.blob, mime: rec.mime, createdAt: 0 }];
  return [];
}

export const db = {
  listVisits: () => tx('visits', 'readonly', (s) => s.getAll()),
  getVisit: (id) => tx('visits', 'readonly', (s) => s.get(id)),
  putVisit: (v) => tx('visits', 'readwrite', (s) => s.put(v)),
  deleteVisit: async (id) => {
    await tx('visits', 'readwrite', (s) => s.delete(id));
    await tx('audio', 'readwrite', (s) => s.delete(id));
  },
  getSegments: async (id) => normalizeAudio(await tx('audio', 'readonly', (s) => s.get(id))),
  putSegments: (id, segments) => tx('audio', 'readwrite', (s) => s.put({ id, segments })),
  // index 번째 녹음을 저장(없으면 추가)합니다. 녹음 중에도 몇 초마다 불러 중간 저장합니다.
  putSegment: async (id, index, segment) => {
    const segments = await db.getSegments(id);
    segments[index] = segment;
    await db.putSegments(id, segments.filter(Boolean));
  },
};
