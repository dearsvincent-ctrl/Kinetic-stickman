export const GHOST_DB_NAME = "kinetic.agility-trials.ghosts";
export const GHOST_DB_VERSION = 1;
export const emptyGhostState = () => ({
  version: 1,
  revision: 0,
  bests: {},
  latest: null,
  mode: "automatic",
  selectedId: null,
  migrations: [],
});
const copy = (v) => structuredClone(v);
/** Test/session backend has the same atomic contract as IndexedDB. */
export class MemoryGhostDatabase {
  constructor({ persistent = false } = {}) {
    this.persistent = persistent;
    this.state = emptyGhostState();
    this.headers = new Map();
    this.data = new Map();
    this.saved = new Map();
    this.failNext = null;
    this.reads = 0;
  }
  async load() {
    return copy({
      state: this.state,
      headers: [...this.headers.values()],
      saved: [...this.saved.values()],
    });
  }
  async read(id) {
    this.reads++;
    return copy(this.data.get(id) ?? null);
  }
  async commit(change) {
    if (this.failNext) {
      const e = this.failNext;
      this.failNext = null;
      throw e;
    }
    if (change.expectedRevision !== this.state.revision)
      throw Error("Ghost library changed in another tab");
    const h = new Map(this.headers),
      d = new Map(this.data),
      s = new Map(this.saved);
    for (const id of change.remove ?? []) {
      h.delete(id);
      d.delete(id);
    }
    for (const id of change.deleteSaved ?? []) s.delete(id);
    for (const item of change.headers ?? []) {
      if (h.has(item.id)) throw Error("Duplicate immutable recording ID");
      h.set(item.id, copy(item));
    }
    for (const item of change.data ?? []) {
      if (d.has(item.id)) throw Error("Duplicate immutable recording data");
      d.set(item.id, copy(item.data));
    }
    for (const item of change.saved ?? []) s.set(item.id, copy(item));
    this.headers = h;
    this.data = d;
    this.saved = s;
    this.state = copy(change.state);
  }
  close() {}
}
function browserDatabase() {
  try {
    return globalThis.indexedDB;
  } catch {
    return null;
  }
}
export class IndexedGhostDatabase {
  constructor(indexedDB = browserDatabase()) {
    this.indexedDB = indexedDB;
    this.persistent = true;
    this.pending = null;
  }
  open() {
    if (this.pending) return this.pending;
    this.pending = new Promise((resolve, reject) => {
      if (!this.indexedDB) {
        reject(Error("IndexedDB unavailable"));
        return;
      }
      let request;
      try {
        request = this.indexedDB.open(GHOST_DB_NAME, GHOST_DB_VERSION);
      } catch (e) {
        reject(e);
        return;
      }
      request.onupgradeneeded = () => {
        const db = request.result;
        for (const name of ["headers", "data", "saved"])
          if (!db.objectStoreNames.contains(name))
            db.createObjectStore(name, { keyPath: "id" });
        if (!db.objectStoreNames.contains("state"))
          db.createObjectStore("state");
      };
      request.onerror = () =>
        reject(request.error ?? Error("Ghost database could not open"));
      let blocked = false;
      request.onblocked = () => {
        blocked = true;
        reject(Error("Close other game tabs to open the ghost library"));
      };
      request.onsuccess = () => {
        const db = request.result;
        if (blocked) {
          db.close();
          return;
        }
        db.onversionchange = () => {
          db.close();
          this.pending = null;
        };
        resolve(db);
      };
    });
    return this.pending;
  }
  async load() {
    const db = await this.open();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(["headers", "saved", "state"], "readonly"),
        h = tx.objectStore("headers").getAll(),
        s = tx.objectStore("saved").getAll(),
        state = tx.objectStore("state").get("catalog");
      tx.oncomplete = () =>
        resolve({
          state: state.result ?? emptyGhostState(),
          headers: h.result,
          saved: s.result,
        });
      tx.onabort = tx.onerror = () =>
        reject(tx.error ?? Error("Could not read ghost library"));
    });
  }
  async read(id) {
    const db = await this.open();
    return new Promise((resolve, reject) => {
      const tx = db.transaction("data", "readonly"),
        r = tx.objectStore("data").get(id);
      tx.oncomplete = () => resolve(r.result?.data ?? null);
      tx.onabort = tx.onerror = () =>
        reject(tx.error ?? Error("Could not load recording"));
    });
  }
  async commit(change) {
    const db = await this.open();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(
          ["headers", "data", "saved", "state"],
          "readwrite",
        ),
        state = tx.objectStore("state"),
        r = state.get("catalog");
      let conflict = false,
        failure = null;
      r.onsuccess = () => {
        try {
          if ((r.result?.revision ?? 0) !== change.expectedRevision) {
            conflict = true;
            tx.abort();
            return;
          }
          for (const id of change.remove ?? []) {
            tx.objectStore("headers").delete(id);
            tx.objectStore("data").delete(id);
          }
          for (const id of change.deleteSaved ?? [])
            tx.objectStore("saved").delete(id);
          for (const h of change.headers ?? [])
            tx.objectStore("headers").add(h);
          for (const d of change.data ?? []) tx.objectStore("data").add(d);
          for (const s of change.saved ?? []) tx.objectStore("saved").put(s);
          state.put(change.state, "catalog");
        } catch (error) {
          failure = error;
          tx.abort();
        }
      };
      tx.oncomplete = resolve;
      tx.onabort = tx.onerror = () =>
        reject(
          Error(
            conflict
              ? "Ghost library changed in another tab"
              : (failure ?? tx.error)?.name === "QuotaExceededError"
                ? "Browser storage quota exceeded; existing ghosts are protected"
                : ((failure ?? tx.error)?.message ??
                  "Ghost write failed; existing ghosts are protected"),
          ),
        );
    });
  }
  async close() {
    const db = await this.pending;
    db?.close();
    this.pending = null;
  }
}
