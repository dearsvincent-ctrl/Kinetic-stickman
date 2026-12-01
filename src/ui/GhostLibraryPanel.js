import {
  GHOST_LIMITS,
  ghostFilename,
  canRestoreCourse,
} from "../trials/ghosts/GhostFormat.js";
const node = (tag, text, id) => {
  const n = document.createElement(tag);
  if (text) n.textContent = text;
  if (id) n.id = id;
  return n;
};
const button = (text, id, fn) => {
  const n = node("button", text, id);
  n.type = "button";
  n.addEventListener("click", fn);
  return n;
};
const option = (value, text) => {
  const n = node("option", text);
  n.value = value;
  return n;
};
const time = (m) => (m ? m.time.toFixed(3) + "s" : "—");
const mib = (n) => (n / (1024 * 1024)).toFixed(2) + " MiB";
/** Reuses the trial dialog: one modal, one native Android-compatible file input.
 * Lists metadata only; trajectories are loaded on selection/export, never per row. */
export class GhostLibraryPanel {
  constructor(panel) {
    this.panel = panel;
    this.trials = panel.trials;
    this.library = this.trials.ghosts;
    this.page = 0;
    this.pageSize = 10;
    this.root = node("section", null, "ghost-library");
    this.root.append(node("h3", "Ghost racing & library"));
    this.summary = node("p", null, "ghost-times");
    this.summary.setAttribute("aria-live", "polite");
    this.status = node("p", null, "ghost-storage");
    this.notice = node("p", null, "ghost-notice");
    this.notice.setAttribute("role", "status");
    this.mode = node("select", null, "trial-racing-mode");
    this.mode.append(
      option("automatic", "Automatic Personal Best"),
      option("saved", "Saved Ghost"),
      option("disabled", "Ghost Disabled"),
    );
    this.mode.addEventListener("change", () =>
      this.act(() =>
        this.trials.setRacingMode(
          this.mode.value,
          this.opponent.value || undefined,
        ),
      ),
    );
    const modeLabel = node("label", "Racing mode ");
    modeLabel.append(this.mode);
    this.opponent = node("select", null, "ghost-opponent");
    this.opponent.setAttribute("aria-label", "Saved ghost opponent");
    this.opponent.addEventListener("change", () => {
      if (this.opponent.value)
        this.act(() => this.trials.setRacingMode("saved", this.opponent.value));
      else this.act(() => this.trials.setRacingMode("automatic", null));
    });
    this.saveName = node("input", null, "ghost-save-name");
    this.saveName.type = "text";
    this.saveName.maxLength = 80;
    this.saveName.placeholder = "Optional name for a new saved ghost";
    this.saveName.setAttribute("aria-label", "New ghost name");
    this.saveLatest = button("Save Latest Run", "ghost-save-latest", () =>
      this.act(() =>
        this.library.save(this.library.latest()?.id, this.saveName.value),
      ),
    );
    this.saveBest = button("Save Personal Best", "ghost-save-best", () => {
      const signature = this.trials.compatibilityKey(),
        name = this.saveName.value;
      this.act(async () => {
        await this.library.settled();
        return this.library.save(this.library.best(signature)?.id, name);
      });
    });
    this.race = button("Race Selected Ghost", "ghost-race-selected", () =>
      this.act(async () => {
        if (!this.opponent.value)
          throw Error("Select a compatible saved ghost first");
        await this.trials.setRacingMode("saved", this.opponent.value);
        this.panel.dialog.close();
        await this.trials.start();
      }),
    );
    this.details = node("details", null, "ghost-library-details");
    this.details.append(
      node("summary", "Saved ghosts / import, export & statistics"),
    );
    this.filter = node("select", null, "ghost-filter");
    this.filter.setAttribute("aria-label", "Filter ghost course");
    this.filter.value = "all";
    this.sort = node("select", null, "ghost-sort");
    this.sort.setAttribute("aria-label", "Sort saved ghosts");
    this.sort.append(
      option("date", "Newest first"),
      option("time", "Fastest first"),
      option("course", "Course then time"),
    );
    for (const n of [this.filter, this.sort])
      n.addEventListener("change", () => {
        this.page = 0;
        this.render();
      });
    this.input = node("input", null, "ghost-import-file");
    this.input.type = "file";
    this.input.accept = ".json,.kinetic-ghost.json,application/json";
    this.input.hidden = true;
    this.input.addEventListener("change", () => {
      const file = this.input.files?.[0];
      if (!file) return;
      this.act(async () => {
        if (file.size > GHOST_LIMITS.file)
          throw Error("Ghost file exceeds 24 MiB");
        if (this.library.saved.size >= GHOST_LIMITS.saved)
          throw Error(
            "Ghost library is full (50 saved/imported ghosts). Export or delete a save first.",
          );
        const id = await this.library.import(await file.text(), file.size);
        this.localNotice =
          "Imported safely; choose Race to select it. Your local personal best and character settings were not changed.";
        this.details.open = true;
        this.filter.value = "all";
        this.page = 0;
        this.importedId = id;
      }).finally(() => {
        this.input.value = "";
      });
    });
    const importButton = button("Import ghost file", "ghost-import", () =>
      this.input.click(),
    );
    this.rows = node("div", null, "ghost-entries");
    this.pagination = node("p", null, "ghost-pagination");
    this.historical = node("details", null, "ghost-historical");
    this.details.append(
      this.filter,
      this.sort,
      importButton,
      this.input,
      this.rows,
      this.pagination,
      this.historical,
    );
    this.exportLatest = button("Export Latest Run", "ghost-export-latest", () =>
      this.act(() => this.downloadSource(this.library.latest())),
    );
    this.exportBest = button("Export Personal Best", "ghost-export-best", () =>
      this.act(() =>
        this.downloadSource(this.library.best(this.trials.compatibilityKey())),
      ),
    );
    this.root.append(
      this.summary,
      modeLabel,
      this.opponent,
      this.race,
      this.saveName,
      this.saveLatest,
      this.saveBest,
      this.exportLatest,
      this.exportBest,
      this.status,
      this.notice,
      this.details,
    );
    this.panel.dialog.append(this.root);
    this.toast = node("div", null, "ghost-toast");
    this.toast.hidden = true;
    this.toast.setAttribute("role", "status");
    this.toast.dataset.gameplayUi = "";
    document.body.append(this.toast);
    this.unsubscribe = this.library.subscribe(() => this.render());
    this.render();
  }
  async act(fn) {
    this.localNotice = "";
    try {
      await fn();
    } catch (e) {
      this.localNotice = e.message;
    }
    this.render();
  }
  notifyBest(value) {
    this.toast.textContent = "New personal best · " + value.toFixed(3) + "s";
    this.toast.hidden = false;
    clearTimeout(this.toastTimer);
    this.toastTimer = setTimeout(() => {
      this.toast.hidden = true;
    }, 2800);
  }
  async download(entry, share = false) {
    const meta = entry.meta;
    if (!meta)
      throw Error("Recording unavailable; the saved entry was retained");
    const text = await this.library.exportSaved(entry.id),
      name = ghostFilename(meta, entry.name),
      file = new File([text], name, { type: "application/json" });
    if (share && navigator.canShare?.({ files: [file] })) {
      try {
        await navigator.share({ files: [file], title: entry.name });
      } catch (e) {
        if (e.name !== "AbortError") throw e;
      }
      return;
    }
    const url = URL.createObjectURL(file),
      a = node("a");
    a.href = url;
    a.download = name;
    document.body.append(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 5000);
  }
  async downloadSource(meta) {
    if (!meta) throw Error("No valid completed recording available");
    const text = await this.library.exportRecording(meta.id),
      url = URL.createObjectURL(new Blob([text], { type: "application/json" })),
      a = node("a");
    a.href = url;
    a.download = ghostFilename(meta);
    document.body.append(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 5000);
  }
  async raceEntry(entry) {
    if (!entry.meta)
      throw Error(
        "Recording unavailable; export/delete the retained entry if needed",
      );
    if (entry.meta.signature !== this.trials.compatibilityKey())
      throw Error(
        "Different course configuration. Restore this ghost’s course explicitly before racing.",
      );
    await this.trials.setRacingMode("saved", entry.id);
    this.panel.dialog.close();
    await this.trials.start();
  }
  render() {
    const l = this.library,
      t = this.trials,
      key = t.compatibilityKey(),
      best = l.best(key),
      latest = l.latest(),
      usage = l.usage();
    const source =
      l.state.mode === "saved" ? l.entry(l.state.selectedId) : null;
    this.summary.textContent = `Best ${time(best)} · latest ${time(latest)}${latest && latest.signature !== key ? " (other course)" : ""} · ${l.state.mode === "saved" ? `Selected: ${source?.name ?? "unavailable"} / ${time(source?.meta)} / ${source?.origin ?? "unknown"}` : l.state.mode === "disabled" ? "Playback disabled; recording stays active" : "Automatic Personal Best"}`;
    this.mode.value = l.state.mode;
    const chosen = l.state.selectedId;
    this.opponent.replaceChildren(option("", "Choose compatible saved ghost"));
    for (const s of l.list({ signature: key, sort: "time" }))
      this.opponent.append(
        option(s.id, `${s.name} · ${time(s.meta)} · ${s.origin}`),
      );
    this.opponent.value = chosen ?? "";
    this.race.disabled = !this.opponent.value;
    this.saveLatest.disabled = !latest || usage.count >= usage.maximum;
    this.saveBest.disabled = !best || usage.count >= usage.maximum;
    this.exportLatest.disabled = !latest;
    this.exportBest.disabled = !best;
    this.status.textContent = `${usage.count}/${usage.maximum} saved/imported · ${mib(usage.bytes)} / ${mib(usage.budget)} estimated · ${mib(usage.remaining)} remaining. Automatic bests/latest share this budget. ${usage.persistent ? "Local IndexedDB; no cloud sync." : "SESSION ONLY · export to keep ghosts."}`;
    this.notice.textContent = this.localNotice || l.error || l.message;
    this.historical.hidden = !l.state.historical?.length;
    this.historical.replaceChildren(
      node("summary", "Historical times without a usable ghost"),
    );
    for (const old of l.state.historical ?? [])
      this.historical.append(
        node(
          "p",
          `${old.courseName} · ${old.time.toFixed(3)}s · ${old.date} · ${old.reason}`,
        ),
      );
    const filtered = this.filter.value || "all";
    this.filter.replaceChildren(
      option("all", "All courses"),
      option("current", "Current compatible configuration"),
    );
    const courses = new Map();
    for (const s of l.list())
      if (s.meta) courses.set(s.meta.course.id, s.meta.courseName);
    for (const [id, name] of courses) this.filter.append(option(id, name));
    this.filter.value = [...this.filter.options].some(
      (o) => o.value === filtered,
    )
      ? filtered
      : "all";
    const rows = l.list({
      signature: this.filter.value === "current" ? key : null,
      courseId: !["all", "current"].includes(this.filter.value)
        ? this.filter.value
        : null,
      sort: this.sort.value,
    });
    this.page = Math.min(
      this.page,
      Math.max(0, Math.ceil(rows.length / this.pageSize) - 1),
    );
    this.rows.replaceChildren();
    for (const s of rows.slice(
      this.page * this.pageSize,
      (this.page + 1) * this.pageSize,
    ))
      this.rows.append(this.row(s, key));
    if (!rows.length)
      this.rows.append(
        node(
          "p",
          "No saved ghosts match. Save a valid latest run/personal best, or import a friend’s file.",
        ),
      );
    this.pagination.replaceChildren();
    const prev = button("Previous", null, () => {
        this.page--;
        this.render();
      }),
      next = button("Next", null, () => {
        this.page++;
        this.render();
      });
    prev.disabled = this.page === 0;
    next.disabled = (this.page + 1) * this.pageSize >= rows.length;
    this.pagination.append(
      prev,
      document.createTextNode(
        ` ${rows.length} recordings · page ${this.page + 1}/${Math.max(1, Math.ceil(rows.length / this.pageSize))} `,
      ),
      next,
    );
  }
  row(s, key) {
    const row = node("article");
    row.className = "ghost-entry";
    row.dataset.ghostId = s.id;
    const compatible = s.meta?.signature === key;
    row.append(
      node("strong", s.name),
      node(
        "p",
        `${s.meta?.courseName ?? "Unavailable recording"} · ${time(s.meta)} · ${s.origin} · ${compatible ? "compatible" : "different/unavailable course configuration"}${this.library.state.mode === "saved" && this.library.state.selectedId === s.id ? " · SELECTED" : ""}`,
      ),
    );
    const name = node("input");
    name.type = "text";
    name.maxLength = 80;
    name.value = s.name;
    name.setAttribute("aria-label", "Rename " + s.name);
    name.dataset.ghostRename = "";
    row.append(
      name,
      button("Rename", null, () =>
        this.act(() => this.library.rename(s.id, name.value)),
      ),
    );
    const race = button("Race", null, () => this.act(() => this.raceEntry(s)));
    race.disabled = !compatible;
    race.dataset.ghostRace = "";
    row.append(race);
    if (s.meta && !compatible && canRestoreCourse(s.meta))
      row.append(
        button("Restore this course…", null, () =>
          this.act(async () => {
            if (
              !window.confirm(
                "Restore only this ghost’s course geometry and trial rules? This restarts the current attempt. Your character and developer movement settings are unchanged.",
              )
            )
              return;
            this.trials.configure({
              ...s.meta.course.settings,
              layout: s.meta.course.id,
            });
            await this.trials.setRacingMode("saved", s.id);
          }),
        ),
      );
    row.append(button("Export", null, () => this.act(() => this.download(s))));
    if (navigator.canShare)
      row.append(
        button("Share…", null, () => this.act(() => this.download(s, true))),
      );
    const del = button("Delete", null, () =>
      this.act(async () => {
        if (
          window.confirm(
            `Delete saved ghost “${s.name}”? Other saves and automatic records are protected.`,
          )
        ) {
          await this.library.delete(s.id);
          await this.trials.refreshOpponent();
        }
      }),
    );
    del.dataset.ghostDelete = "";
    row.append(del);
    const details = node("details");
    details.append(node("summary", "Recorded statistics / original build"));
    details.addEventListener("toggle", () => {
      if (!details.open || details.children.length > 1) return;
      const m = s.meta;
      if (!m) {
        details.append(
          node(
            "p",
            "Recording metadata unavailable. This entry has not been deleted.",
          ),
        );
        return;
      }
      details.append(
        node(
          "p",
          `Full-precision official time ${m.time.toPrecision(17)}s · physical duration ${m.duration.toPrecision(17)}s · ${m.legacyDateUnknown ? "original date unknown" : m.date} · ${m.byteLength} trajectory/pose bytes${m.legacyTiming ? " · Legacy transform recording; original joint poses/checkpoint times unavailable" : ""}. Imported performances are not verified competitive records.`,
        ),
        node(
          "pre",
          JSON.stringify(
            {
              statistics: m.stats,
              checkpointTimes: m.checkpointTimes,
              character: m.build,
              originalMovementAndAnimation: m.settings,
              compatibility: m.signature,
              course: m.course,
            },
            null,
            2,
          ),
        ),
      );
    });
    row.append(details);
    return row;
  }
}
