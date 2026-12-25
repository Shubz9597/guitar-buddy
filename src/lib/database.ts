/** One table in this app's own database (IndexedDB) on this PC, keyed by `id`. */
export function openTable<Row extends { id: string }>(databaseName: string, table: string) {
  const settle = <T>(request: IDBRequest<T>) =>
    new Promise<T>((resolve, reject) => {
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
  const run = async <T>(mode: IDBTransactionMode, action: (store: IDBObjectStore) => IDBRequest<T>): Promise<T> => {
    const opening = indexedDB.open(databaseName, 1);
    opening.onupgradeneeded = () => opening.result.createObjectStore(table, { keyPath: "id" });
    const database = await settle(opening);
    try {
      return await settle(action(database.transaction(table, mode).objectStore(table)));
    } finally {
      database.close();
    }
  };
  return {
    all: () => run<Row[]>("readonly", (store) => store.getAll()),
    get: (id: string) => run<Row | undefined>("readonly", (store) => store.get(id)),
    put: (row: Row) => run("readwrite", (store) => store.put(row)),
    remove: (id: string) => run("readwrite", (store) => store.delete(id)),
  };
}
