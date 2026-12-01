import {
  IndexedGhostDatabase,
  MemoryGhostDatabase,
  emptyGhostState,
} from "./GhostDatabase.js";
import {
  GHOST_LIMITS,
  validateHeader,
  validateRecording,
  clone,
  ghostId,
  ghostName,
  bytesOf,
  importGhost,
  exportGhost,
} from "./GhostFormat.js";
/** Metadata-only catalog. One selected replay is loaded on demand. Immutable
 * buffers can be referenced by best/latest and independent named save entries. */
export class GhostLibrary {
  constructor({
    database = new IndexedGhostDatabase(),
    legacy = null,
    budget = GHOST_LIMITS.budget,
  } = {}) {
    this.database = database;
    this.legacy = legacy;
    this.budget = Math.max(4096, Math.min(GHOST_LIMITS.budget, budget));
    this.state = emptyGhostState();
    this.headers = new Map();
    this.validHeaders = new Map();
    this.saved = new Map();
    this.listeners = new Set();
    this.message = "Loading ghost library…";
    this.error = null;
    this.unsavedLatest = null;
    this.pendingLatest = null;
    this.playback = null;
    this.queue = Promise.resolve();
    this.ready = this.initialize();
  }
  async initialize() {
    try {
      await this.reload();
    } catch (e) {
      this.database = new MemoryGhostDatabase();
      await this.reload();
      this.message =
        "Persistent ghost storage unavailable. Session-only ghosts; export anything you want to keep.";
      this.error = e.message;
    }
    try {
      await this.migrate();
    } catch (e) {
      this.error =
        "Legacy ghosts retained for a later migration retry: " + e.message;
    }
    if (this.database.persistent && !this.error)
      this.message = "Ghost library saved on this browser";
    this.emit();
    return this;
  }
  async reload() {
    const raw = await this.database.load();
    if (
      raw.state?.version !== 1 ||
      !Number.isInteger(raw.state.revision) ||
      !raw.state.bests ||
      Array.isArray(raw.state.bests) ||
      typeof raw.state.bests !== "object" ||
      !Array.isArray(raw.state.migrations)
    )
      throw Error(
        "Unsupported or corrupt ghost catalog; persistent data was not changed",
      );
    this.state = { ...emptyGhostState(), ...raw.state };
    this.state.bests = { ...raw.state?.bests };
    this.headers = new Map(raw.headers.map((h) => [h.id, h]));
    this.saved = new Map(raw.saved.map((s) => [s.id, s]));
    this.validHeaders = new Map();
    for (const [id, h] of this.headers) {
      try {
        validateHeader(h);
        this.validHeaders.set(id, h);
      } catch {
        this.error =
          "Some recording metadata is unavailable/corrupt; saved entries were retained.";
      }
    }
    this.cachedUsage = this.usage(this.headers, this.saved, this.state);
    this.state.mode = ["automatic", "saved", "disabled"].includes(
      this.state.mode,
    )
      ? this.state.mode
      : "automatic";
  }
  subscribe(fn) {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }
  emit() {
    for (const fn of this.listeners) fn();
  }
  enqueue(fn) {
    const task = this.queue
      .catch(() => {})
      .then(() => this.ready)
      .then(async () => {
        for (let i = 0; i < 2; i++) {
          try {
            return await fn();
          } catch (e) {
            if (i === 0 && e.message.includes("another tab")) {
              await this.reload();
              continue;
            }
            this.error = e.message;
            this.message = e.message;
            this.emit();
            throw e;
          }
        }
      });
    this.queue = task;
    return task;
  }
  async settled() {
    await this.ready;
    let pending;
    do {
      pending = this.queue;
      await pending.catch(() => {});
    } while (pending !== this.queue);
  }
  best(signature) {
    return this.validHeaders.get(this.state.bests[signature]) ?? null;
  }
  latest() {
    return (
      this.pendingLatest?.meta ??
      this.unsavedLatest?.meta ??
      this.validHeaders.get(this.state.latest) ??
      null
    );
  }
  entry(id) {
    const s = this.saved.get(id);
    return s
      ? { ...s, meta: this.validHeaders.get(s.recordingId) ?? null }
      : null;
  }
  list({ signature = null, courseId = null, sort = "date" } = {}) {
    const rows = [...this.saved.values()]
      .map((s) => this.entry(s.id))
      .filter(
        (s) =>
          (!signature || s.meta?.signature === signature) &&
          (!courseId || s.meta?.course.id === courseId),
      );
    rows.sort((a, b) =>
      sort === "time"
        ? (a.meta?.time ?? Infinity) - (b.meta?.time ?? Infinity)
        : sort === "course"
          ? String(a.meta?.courseName ?? "").localeCompare(
              String(b.meta?.courseName ?? ""),
            ) || (a.meta?.time ?? 0) - (b.meta?.time ?? 0)
          : Date.parse(b.savedAt) - Date.parse(a.savedAt),
    );
    return rows;
  }
  usage(headers = this.headers, saved = this.saved, state = this.state) {
    if (arguments.length === 0 && this.cachedUsage) return this.cachedUsage;
    let bytes = bytesOf(state) + 4096 + (this.legacy?.legacyBytes ?? 0);
    for (const h of headers.values())
      bytes +=
        (Number.isFinite(h.byteLength)
          ? h.byteLength
          : GHOST_LIMITS.recording) + bytesOf(h);
    for (const s of saved.values()) bytes += bytesOf(s);
    return {
      count: saved.size,
      maximum: GHOST_LIMITS.saved,
      bytes,
      budget: this.budget,
      remaining: Math.max(0, this.budget - bytes),
      persistent: this.database.persistent,
    };
  }
  async write({
    state = clone(this.state),
    recording = null,
    savedPuts = [],
    savedDeletes = [],
  } = {}) {
    const headers = new Map(this.headers),
      saved = new Map(this.saved);
    for (const id of savedDeletes) saved.delete(id);
    for (const s of savedPuts) saved.set(s.id, s);
    if (saved.size > GHOST_LIMITS.saved)
      throw Error(
        "Ghost library is full (50 saved/imported ghosts). Export or delete a save first.",
      );
    if (recording) {
      validateRecording(recording);
      headers.set(recording.meta.id, recording.meta);
    }
    const referenced = new Set(
        [
          ...Object.values(state.bests),
          state.latest,
          ...[...saved.values()].map((s) => s.recordingId),
        ].filter(Boolean),
      ),
      remove = [];
    for (const id of headers.keys())
      if (!referenced.has(id)) {
        headers.delete(id);
        remove.push(id);
      }
    state.revision = this.state.revision + 1;
    if (this.usage(headers, saved, state).bytes > this.budget)
      throw Error(
        "Ghost storage budget is full (64 MiB). Export/delete saved ghosts or explicitly reset an automatic best. Nothing was deleted.",
      );
    await this.database.commit({
      expectedRevision: this.state.revision,
      state,
      headers: recording ? [recording.meta] : [],
      data: recording ? [{ id: recording.meta.id, data: recording.data }] : [],
      saved: savedPuts,
      deleteSaved: savedDeletes,
      remove,
    });
    this.state = state;
    this.headers = headers;
    this.saved = saved;
    this.error = null;
    if (recording) this.validHeaders.set(recording.meta.id, recording.meta);
    for (const id of remove) this.validHeaders.delete(id);
    this.cachedUsage = this.usage(headers, saved, state);
    this.message = this.database.persistent
      ? "Saved on this browser"
      : "Session only · export to keep ghosts";
    this.emit();
  }
  complete(recording) {
    validateRecording(recording);
    if (recording.meta.origin !== "local")
      throw Error(
        "Only a local completed attempt can update automatic best/latest records",
      );
    this.pendingLatest = recording;
    this.message = "Saving latest valid recording…";
    this.emit();
    return this.enqueue(async () => {
      const state = clone(this.state),
        old = this.best(recording.meta.signature),
        newBest = !old || recording.meta.time < old.time;
      state.latest = recording.meta.id;
      if (newBest) state.bests[recording.meta.signature] = recording.meta.id;
      try {
        await this.write({ state, recording });
        this.unsavedLatest = null;
        this.emit();
        return { newBest, persisted: this.database.persistent };
      } catch (e) {
        this.unsavedLatest = recording;
        this.emit();
        throw e;
      } finally {
        if (this.pendingLatest?.meta.id === recording.meta.id)
          this.pendingLatest = null;
        this.emit();
      }
    });
  }
  async recording(id) {
    await this.ready;
    if (this.pendingLatest?.meta.id === id) return this.pendingLatest;
    if (this.unsavedLatest?.meta.id === id) return this.unsavedLatest;
    const meta = this.headers.get(id);
    if (!meta)
      throw Error(
        "Recording is unavailable; existing library entries are retained",
      );
    const data = await this.database.read(id);
    return validateRecording({ meta, data });
  }
  save(sourceId, name) {
    return this.enqueue(async () => {
      const meta =
        this.unsavedLatest?.meta.id === sourceId
          ? this.unsavedLatest.meta
          : this.headers.get(sourceId);
      if (!meta) throw Error("Complete a valid run before saving");
      validateHeader(meta);
      const saved = {
        id: ghostId(),
        recordingId: sourceId,
        name: ghostName(name || meta.name),
        savedAt: new Date().toISOString(),
        origin: meta.origin,
      };
      const recording = this.headers.has(sourceId) ? null : this.unsavedLatest;
      const state = clone(this.state);
      if (recording) {
        state.latest = sourceId;
        const best = this.best(meta.signature);
        if (!best || meta.time < best.time)
          state.bests[meta.signature] = sourceId;
      }
      await this.write({ state, recording, savedPuts: [saved] });
      if (recording) this.unsavedLatest = null;
      return saved.id;
    });
  }
  rename(id, name) {
    return this.enqueue(async () => {
      const s = this.saved.get(id);
      if (!s) throw Error("Save not found");
      await this.write({ savedPuts: [{ ...s, name: ghostName(name) }] });
    });
  }
  delete(id) {
    return this.enqueue(async () => {
      const state = clone(this.state);
      if (state.selectedId === id) {
        const signature = this.entry(id)?.meta?.signature;
        state.selectedId = null;
        state.mode =
          signature && this.best(signature) ? "automatic" : "disabled";
      }
      await this.write({ state, savedDeletes: [id] });
      if (this.playback?.entryId === id) this.playback = null;
    });
  }
  resetBest(signature) {
    return this.enqueue(async () => {
      const state = clone(this.state);
      delete state.bests[signature];
      await this.write({ state });
    });
  }
  setMode(mode, id = this.state.selectedId) {
    return this.enqueue(async () => {
      if (!["automatic", "saved", "disabled"].includes(mode))
        throw Error("Unknown ghost racing mode");
      const state = clone(this.state);
      state.mode = mode;
      state.selectedId = id;
      await this.write({ state });
    });
  }
  async opponent(signature) {
    await this.settled();
    await this.reload();
    let requestedMode = this.state.mode,
      requestedSelection = this.state.selectedId;
    let entryId = null,
      id;
    if (this.state.mode === "disabled") return null;
    if (this.state.mode === "saved") {
      const entry = this.entry(this.state.selectedId);
      if (entry?.meta?.signature === signature) {
        id = entry.recordingId;
        entryId = entry.id;
      } else {
        const notice =
          "Selected saved ghost is missing or incompatible with this course. It was not deleted; racing the automatic best where available.";
        await this.setMode(this.best(signature) ? "automatic" : "disabled");
        this.message = notice;
        requestedMode = this.state.mode;
        requestedSelection = this.state.selectedId;
        this.emit();
      }
    }
    if (this.state.mode === "disabled") return null;
    id ??= this.state.bests[signature];
    if (!id) return null;
    try {
      const recording = await this.recording(id);
      if (
        this.state.mode !== requestedMode ||
        this.state.selectedId !== requestedSelection
      )
        return null;
      this.playback = { id, entryId };
      return {
        recording,
        entryId,
        name: entryId ? this.saved.get(entryId).name : recording.meta.name,
      };
    } catch (e) {
      if (
        this.state.mode !== requestedMode ||
        this.state.selectedId !== requestedSelection
      )
        return null;
      const notice =
        "Ghost playback unavailable; stored data was retained. " + e.message;
      const fallback = this.best(signature);
      await this.setMode(
        entryId && fallback && fallback.id !== id ? "automatic" : "disabled",
      );
      this.error = e.message;
      this.message = notice;
      this.emit();
      return this.state.mode === "automatic" ? this.opponent(signature) : null;
    }
  }

  import(text, size) {
    const recording = importGhost(text, size);
    return this.enqueue(async () => {
      const saved = {
        id: ghostId(),
        recordingId: recording.meta.id,
        name: ghostName(recording.meta.name),
        savedAt: new Date().toISOString(),
        origin: "imported",
      };
      await this.write({ recording, savedPuts: [saved] });
      return saved.id;
    });
  }
  async exportRecording(id, name) {
    return exportGhost(await this.recording(id), name);
  }
  async exportSaved(id) {
    const s = this.entry(id);
    if (!s) throw Error("Save not found");
    return exportGhost(await this.recording(s.recordingId), s.name, s.id);
  }
  async migrate() {
    // Imported below to keep old localStorage history separate from the new DB.
    if (!this.legacy || this.state.migrations.includes("legacy-v1-complete"))
      return;
    const { migrateLegacyGhosts } = await import("./GhostMigration.js");
    await migrateLegacyGhosts(this, this.legacy);
  }
}
