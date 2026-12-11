const DATABASE_NAME = 'au-vol';
const STORE_NAMES = ['entries', 'outbox', 'settings'];

/** IndexedDB writes are atomic across cache, outbox and settings. */
export async function openStore({ name = DATABASE_NAME, indexedDB = globalThis.indexedDB } = {}) {
  if (!indexedDB) throw new Error('This browser cannot save your words. Open Au vol in Safari or another current browser.');
  const database = await new Promise((resolve, reject) => {
    const request = indexedDB.open(name, 1);
    request.onupgradeneeded = () => {
      const db = request.result;
      db.createObjectStore('entries', { keyPath: 'id' });
      db.createObjectStore('outbox', { keyPath: 'opId' });
      db.createObjectStore('settings', { keyPath: 'key' });
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
    request.onblocked = () => reject(new Error('Close other Au vol tabs, then reopen the app.'));
  });
  database.onversionchange = () => database.close();

  function transaction(mode, mutate) {
    return new Promise((resolve, reject) => {
      const tx = database.transaction(STORE_NAMES, mode);
      const state = { entries: [], outbox: [], settings: {} };
      let remaining = STORE_NAMES.length;
      let result;
      let problem;
      tx.oncomplete = () => resolve(mutate ? result : state);
      tx.onerror = () => reject(problem || tx.error || new Error('Could not save changes on this device.'));
      tx.onabort = () => reject(problem || tx.error || new Error('Could not save changes on this device.'));
      for (const name of STORE_NAMES) {
        const request = tx.objectStore(name).getAll();
        request.onsuccess = () => {
          if (name === 'settings') state.settings = Object.fromEntries(request.result.map(item => [item.key, item.value]));
          else state[name] = request.result;
          if (--remaining !== 0 || !mutate) return;
          try {
            const before = structuredClone(state);
            result = mutate(state);
            if (result && typeof result.then === 'function') throw new Error('Store mutations must be synchronous.');
            for (const storeName of STORE_NAMES) {
              const store = tx.objectStore(storeName);
              const key = storeName === 'entries' ? 'id' : storeName === 'outbox' ? 'opId' : 'key';
              const oldRecords = storeName === 'settings' ? Object.entries(before.settings).map(([key, value]) => ({ key, value })) : before[storeName];
              const newRecords = storeName === 'settings' ? Object.entries(state.settings).map(([key, value]) => ({ key, value })) : state[storeName];
              const next = new Map(newRecords.map(item => [item[key], item]));
              const old = new Map(oldRecords.map(item => [item[key], item]));
              for (const id of old.keys()) if (!next.has(id)) store.delete(id);
              for (const [id, record] of next) if (JSON.stringify(record) !== JSON.stringify(old.get(id))) store.put(record);
            }
          } catch (error) {
            problem = error;
            tx.abort();
          }
        };
      }
    });
  }

  return { read: () => transaction('readonly'), mutate: fn => transaction('readwrite', fn), close: () => database.close() };
}

/** Deterministic test adapter with the same atomic read/mutate interface. */
export class MemoryStore {
  constructor(state = {}) {
    this.data = { entries: [], outbox: [], settings: {}, ...structuredClone(state) };
    this.queue = Promise.resolve();
  }
  async read() { await this.queue; return structuredClone(this.data); }
  mutate(fn) {
    const operation = this.queue.then(() => {
      const next = structuredClone(this.data);
      const result = fn(next);
      if (result && typeof result.then === 'function') throw new Error('Store mutations must be synchronous.');
      this.data = next;
      return result;
    });
    this.queue = operation.catch(() => {});
    return operation;
  }
  close() {}
}
