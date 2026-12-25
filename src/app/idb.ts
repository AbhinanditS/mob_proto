// A minimal IndexedDB wrapper: two stores, get, put, delete, all.

const NAME = "river";
let open: Promise<IDBDatabase> | null = null;

function db(): Promise<IDBDatabase> {
  open ??= new Promise<IDBDatabase>((resolve, reject) => {
    const req = indexedDB.open(NAME, 1);
    req.onupgradeneeded = () => {
      req.result.createObjectStore("state");
      req.result.createObjectStore("uploads");
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  }).catch((err) => {
    open = null;
    throw err;
  });
  return open;
}

type StoreName = "state" | "uploads";

async function run<T>(store: StoreName, mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const d = await db();
  return new Promise((resolve, reject) => {
    const tx = d.transaction(store, mode);
    const req = fn(tx.objectStore(store));
    if (mode === "readonly") req.onsuccess = () => resolve(req.result);
    else tx.oncomplete = () => resolve(req.result);
    req.onerror = () => reject(req.error);
    tx.onabort = () => reject(tx.error);
  });
}

export const get = <T>(store: StoreName, key: string) => run<T | undefined>(store, "readonly", (s) => s.get(key));
export const all = <T>(store: StoreName) => run<T[]>(store, "readonly", (s) => s.getAll());
export const put = (store: StoreName, key: string, value: unknown) => run(store, "readwrite", (s) => s.put(value, key));
