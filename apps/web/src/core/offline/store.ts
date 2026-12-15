// Where the device keeps its copy and its waiting list: one IndexedDB database per agency and user, so that nothing of
// one user is even opened under another. Where IndexedDB does not exist (tests in jsdom), the same interface is kept
// in memory, on the global object, so that a page reload inside a test finds it again as a browser would on its disk.

export interface KeyValueStore {
  get<T = unknown>(key: string): Promise<T | undefined>;
  set(key: string, value: unknown): Promise<void>;
  del(key: string): Promise<void>;
  /** The keys that start with this prefix. */
  keys(prefix: string): Promise<string[]>;
  close(): void;
}

export interface StoreFactory {
  open(name: string): Promise<KeyValueStore>;
  /** Deletes the whole database, as if it had never been there. */
  destroy(name: string): Promise<void>;
  /** The names of the databases of this application on the device. */
  list(): Promise<string[]>;
}

export const DB_PREFIX = 'bv-offline:';
const REGISTRY_KEY = 'bv-offline-dbs';
const OBJECTS = 'kv';

/** Browsers that cannot list their databases still know which ones this application made. */
function registry(): string[] {
  try {
    const raw = globalThis.localStorage?.getItem(REGISTRY_KEY);
    const list: unknown = raw ? JSON.parse(raw) : [];
    return Array.isArray(list) ? list.filter((v): v is string => typeof v === 'string') : [];
  } catch {
    return [];
  }
}

function setRegistry(names: string[]): void {
  try {
    globalThis.localStorage?.setItem(REGISTRY_KEY, JSON.stringify([...new Set(names)]));
  } catch {
    /* storage full or refused: the list of databases is a help, not a need */
  }
}

function request<T>(req: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

class IdbStore implements KeyValueStore {
  constructor(private readonly db: IDBDatabase) {}

  private async run<T>(mode: IDBTransactionMode, fn: (objects: IDBObjectStore) => IDBRequest<T>): Promise<T> {
    const tx = this.db.transaction(OBJECTS, mode);
    const result = await request(fn(tx.objectStore(OBJECTS)));
    await new Promise<void>((resolve, reject) => {
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error);
    });
    return result;
  }

  async get<T>(key: string): Promise<T | undefined> {
    return (await this.run('readonly', (s) => s.get(key))) as T | undefined;
  }

  async set(key: string, value: unknown): Promise<void> {
    await this.run('readwrite', (s) => s.put(value, key));
  }

  async del(key: string): Promise<void> {
    await this.run('readwrite', (s) => s.delete(key));
  }

  async keys(prefix: string): Promise<string[]> {
    const found = await this.run('readonly', (s) => s.getAllKeys(IDBKeyRange.bound(prefix, `${prefix}￿`)));
    return found.map(String);
  }

  close(): void {
    this.db.close();
  }
}

export const indexedDbFactory: StoreFactory = {
  async open(name) {
    const opening = indexedDB.open(name, 1);
    opening.onupgradeneeded = () => {
      if (!opening.result.objectStoreNames.contains(OBJECTS)) opening.result.createObjectStore(OBJECTS);
    };
    const db = await request(opening);
    setRegistry([...registry(), name]);
    return new IdbStore(db);
  },
  async destroy(name) {
    await new Promise<void>((resolve) => {
      const req = indexedDB.deleteDatabase(name);
      req.onsuccess = () => resolve();
      req.onerror = () => resolve();
      // Another tab still has it open: it is deleted as soon as that tab lets go.
      req.onblocked = () => resolve();
    });
    setRegistry(registry().filter((n) => n !== name));
  },
  async list() {
    const known = registry();
    const listing = (indexedDB as IDBFactory & { databases?: () => Promise<IDBDatabaseInfo[]> }).databases;
    if (typeof listing !== 'function') return known;
    try {
      const all = await listing.call(indexedDB);
      return [...new Set([...known, ...all.map((d) => d.name ?? '').filter((n) => n.startsWith(DB_PREFIX))])];
    } catch {
      return known;
    }
  },
};

type MemoryDisk = Map<string, Map<string, unknown>>;

function memoryDisk(): MemoryDisk {
  const holder = globalThis as typeof globalThis & { __bvOfflineDisk?: MemoryDisk };
  holder.__bvOfflineDisk ??= new Map();
  return holder.__bvOfflineDisk;
}

const copy = <T>(value: T): T => (value === undefined ? value : structuredClone(value));

/** The same store kept in memory: for tests, and for a browser that refuses IndexedDB (private windows of some). */
export const memoryFactory: StoreFactory = {
  async open(name) {
    const disk = memoryDisk();
    let data = disk.get(name);
    if (!data) {
      data = new Map();
      disk.set(name, data);
    }
    const map = data;
    return {
      get: async <T,>(key: string) => copy(map.get(key)) as T | undefined,
      set: async (key, value) => {
        map.set(key, copy(value));
      },
      del: async (key) => {
        map.delete(key);
      },
      keys: async (prefix) => [...map.keys()].filter((k) => k.startsWith(prefix)).sort(),
      close: () => undefined,
    };
  },
  async destroy(name) {
    memoryDisk().delete(name);
  },
  async list() {
    return [...memoryDisk().keys()];
  },
};

export function defaultFactory(): StoreFactory {
  return typeof indexedDB === 'undefined' ? memoryFactory : indexedDbFactory;
}

export function databaseName(agencyId: string, userId: string): string {
  return `${DB_PREFIX}${agencyId}:${userId}`;
}
