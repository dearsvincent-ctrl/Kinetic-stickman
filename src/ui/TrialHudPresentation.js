import {
  loadTrialHud,
  saveTrialHud,
  TrialHudSwipe,
} from "./TrialHudPreferences.js";
import { constrainPosition } from "./controlLayoutModel.js";
const node = (tag, id, text) => {
  const n = document.createElement(tag);
  n.id = id;
  if (text) n.textContent = text;
  return n;
};
/** HUD-only state: never alters simulation, input ownership, trial rules or records. */
export class TrialHudPresentation {
  constructor(panel) {
    this.panel = panel;
    this.game = panel.game;
    this.storage = panel.trials.storage;
    this.preferences = loadTrialHud(this.storage);
    this.collapsed = this.preferences.collapsed;
    this.swipe = new TrialHudSwipe();
    this.collapse = node("button", "trial-collapse", "‹ Hide");
    this.collapse.type = "button";
    this.collapse.setAttribute("aria-label", "Collapse trial panel");
    this.collapse.setAttribute("aria-controls", "trial-hud");
    panel.hud.prepend(this.collapse);
    this.tab = node("button", "trial-hud-tab", "›");
    this.tab.type = "button";
    this.tab.dataset.gameplayUi = "";
    this.tab.title = "Expand Agility Trials";
    this.tab.setAttribute("aria-label", "Expand Agility Trials panel");
    this.tab.setAttribute("aria-controls", "trial-hud");
    this.compact = node("output", "trial-compact");
    this.compact.dataset.gameplayUi = "";
    this.compact.dataset.layoutAuxiliary = "";
    this.compact.setAttribute(
      "aria-label",
      "Trial elapsed time and checkpoints",
    );
    this.tab.hidden = this.compact.hidden = true;
    panel.hud.after(this.tab, this.compact);
    this.bindTap(this.collapse, () => this.setCollapsed(true, true));
    this.bindTap(this.tab, () => this.setCollapsed(false, true));
    const options = node("details", "trial-hud-preferences");
    this.options = options;
    options.append(
      node("summary", "trial-hud-preferences-title", "HUD options"),
    );
    for (const [key, text] of [
      ["autoRetract", "Auto-hide when timing starts"],
      ["compact", "Show compact time / checkpoints when hidden"],
      ["autoResults", "Open results automatically at finish"],
    ]) {
      const label = node("label", "trial-hud-label-" + key, text);
      const input = node("input", "trial-hud-" + key);
      input.type = "checkbox";
      input.checked = this.preferences[key];
      input.addEventListener("change", () => {
        this.preferences[key] = input.checked;
        this.save();
        this.render();
      });
      label.prepend(input);
      options.append(label);
    }
    options.append(
      node(
        "small",
        "trial-hud-layout-hint",
        "Move the compact HUD in Settings → Edit Controls.",
      ),
    );
    this.notice = node("small", "trial-hud-storage");
    options.append(this.notice);
    panel.hud.append(options);
    panel.hud.addEventListener("pointerdown", (e) => {
      if (
        !this.editing &&
        !this.collapsed &&
        !this.swipe.pointer &&
        (e.pointerType !== "mouse" || e.button === 0)
      ) {
        this.swipe.start(e.pointerId, e.clientX, e.clientY);
        this.swipeDistance = 0;
        this.suppressClick = false;
      }
    });
    document.addEventListener(
      "pointermove",
      (e) => {
        const move = this.swipe.move(e.pointerId, e.clientX, e.clientY);
        if (!move?.claimed) return;
        e.preventDefault();
        this.suppressClick = true;
        this.swipeDistance = move.dx;
        panel.hud.classList.add("is-swiping");
        panel.hud.style.setProperty("--trial-drag-x", move.dx + "px");
        try {
          panel.hud.setPointerCapture(e.pointerId);
        } catch {
          /* document listeners retain ownership */
        }
      },
      { passive: false },
    );
    const end = (e) => {
      // Capturing a swipe from a child button emits a lost-capture event for
      // that child. Only loss of the panel's own capture cancels the swipe.
      if (e.type === "lostpointercapture" && e.target !== panel.hud) return;
      const claimed = this.swipe.end(e.pointerId, e.type !== "pointerup");
      if (claimed === null) return;
      panel.hud.classList.remove("is-swiping");
      panel.hud.style.removeProperty("--trial-drag-x");
      if (claimed && this.swipeDistance <= -36) this.setCollapsed(true, true);
    };
    document.addEventListener("pointerup", end);
    document.addEventListener("pointercancel", end);
    document.addEventListener("lostpointercapture", end);
    panel.hud.addEventListener(
      "click",
      (e) => {
        if (this.suppressClick) {
          e.preventDefault();
          e.stopImmediatePropagation();
          this.suppressClick = false;
        }
      },
      true,
    );
    document.addEventListener("control-layout", (e) =>
      this.layoutEvent(e.detail),
    );
    document.addEventListener("pointerdown", (e) => this.dragStart(e), true);
    document.addEventListener("pointermove", (e) => this.dragMove(e), true);
    for (const type of ["pointerup", "pointercancel", "lostpointercapture"])
      document.addEventListener(
        type,
        (e) => {
          if (this.drag?.id === e.pointerId) {
            this.drag = null;
            this.compact.classList.remove("is-layout-dragging");
            this.game.controlLayoutEditor.refresh();
          }
        },
        true,
      );
    this.sizeObserver = new ResizeObserver(() => this.placeCompact());
    this.sizeObserver.observe(this.compact);
    window.addEventListener("resize", () => this.placeCompact());
    window.visualViewport?.addEventListener("resize", () =>
      this.placeCompact(),
    );
  }
  // Secondary touch contacts may not synthesize clicks while a joystick is held.
  // Handle a completed touch tap directly, without changing joystick ownership.
  bindTap(button, activate) {
    let pointer = null,
      handled = false;
    button.addEventListener("pointerdown", (e) => {
      if (e.pointerType === "mouse") {
        handled = false;
        return;
      }
      if (pointer) return;
      pointer = { id: e.pointerId, x: e.clientX, y: e.clientY };
      handled = false;
    });
    button.addEventListener("pointerup", (e) => {
      if (pointer?.id !== e.pointerId) return;
      const tap = Math.hypot(e.clientX - pointer.x, e.clientY - pointer.y) < 12;
      pointer = null;
      if (tap) {
        e.preventDefault();
        handled = true;
        activate();
      }
    });
    button.addEventListener("pointercancel", () => {
      pointer = null;
    });
    button.addEventListener("click", (e) => {
      if (handled && e.detail !== 0) {
        handled = false;
        return;
      }
      handled = false;
      activate();
    });
  }
  save() {
    this.notice.textContent = saveTrialHud(this.storage, this.preferences)
      ? ""
      : "Storage unavailable: HUD changes apply for this session.";
  }
  setCollapsed(value, persist = false) {
    this.collapsed = value;
    if (persist) {
      this.preferences.collapsed = value;
      this.save();
    }
    this.render();
    // Visibility changes must not reflow controls underneath an active thumb.
    if (value && this.panel.hud.contains(document.activeElement))
      this.tab.focus({ preventScroll: true });
  }
  runStarted() {
    if (this.preferences.autoRetract) this.setCollapsed(true);
  }
  update() {
    const { active, run, course } = this.panel.trials;
    if (this.sequence !== run.sequence) {
      this.sequence = run.sequence;
      this.options.open = false;
    }
    if (this.active !== active) {
      this.active = active;
      if (active) this.collapsed = this.preferences.collapsed;
      this.render();
    }
    this.compact.textContent = `${run.elapsed.toFixed(2)}s · ${run.index}/${course.gates.length}`;
  }
  render() {
    const active = this.panel.trials.active;
    this.panel.hud.classList.toggle("is-collapsed", this.collapsed);
    this.panel.hud.dataset.collapsed = String(this.collapsed);
    this.panel.hud.inert = this.collapsed;
    this.panel.hud.setAttribute("aria-hidden", String(this.collapsed));
    this.tab.hidden = !active || !this.collapsed || this.editing;
    this.tab.setAttribute("aria-expanded", String(!this.collapsed));
    this.collapse.setAttribute("aria-expanded", String(!this.collapsed));
    this.compact.hidden =
      !active ||
      !(this.editing || (this.collapsed && this.preferences.compact));
    this.compact.classList.toggle("is-layout-editable", !!this.editing);
    this.placeCompact();
  }
  layoutEvent(action) {
    if (action === "edit") {
      this.editing = true;
      this.draft = this.preferences.position;
    }
    if (action === "reset") this.draft = null;
    if (action === "save") {
      this.preferences.position = this.draft;
      this.save();
    }
    if (action === "save" || action === "cancel") {
      this.editing = false;
      this.drag = null;
      this.compact.classList.remove("is-layout-dragging");
      queueMicrotask(() => this.placeCompact());
    }
    this.render();
  }
  placeCompact(requested) {
    if (this.compact.hidden) return;
    const editor = this.game.controlLayoutEditor;
    const b = editor.bounds(),
      w = b.right - b.left,
      h = b.bottom - b.top;
    if (w <= 0 || h <= 0) return;
    const p = this.editing ? this.draft : this.preferences.position;
    const center =
      requested ??
      (p
        ? { x: b.left + p.x * w, y: b.top + p.y * h }
        : { x: b.left + w / 2, y: b.top + Math.min(80, h / 3) });
    const rect = this.compact.getBoundingClientRect();
    const exclusions = [
      ".topbar",
      ".camera-tools",
      ".movement-readout",
      "#battle-status",
      "#trial-hud:not(.is-collapsed)",
      "#trial-hud-tab",
    ]
      .map((s) => document.querySelector(s)?.getBoundingClientRect())
      .filter((r) => r?.width && r?.height);
    if (this.editing) exclusions.push(editor.toolbarRect());
    const occupied = Object.values(editor.controls).map((n) =>
      n.getBoundingClientRect(),
    );
    const legal = constrainPosition(
      center,
      { width: rect.width, height: rect.height },
      b,
      exclusions,
      occupied,
    ) ?? {
      // A very crowded layout may have no unobstructed slot. Keep the readout
      // on-screen; it remains transparent to gameplay touches.
      x: Math.max(
        b.left + rect.width / 2,
        Math.min(b.right - rect.width / 2, center.x),
      ),
      y: Math.max(
        b.top + rect.height / 2,
        Math.min(b.bottom - rect.height / 2, center.y),
      ),
    };
    this.compact.style.left = legal.x + "px";
    this.compact.style.top = legal.y + "px";
    if (requested)
      this.draft = { x: (legal.x - b.left) / w, y: (legal.y - b.top) / h };
  }
  dragStart(e) {
    if (
      !this.editing ||
      !this.compact.contains(e.target) ||
      this.drag ||
      (e.pointerType === "mouse" && e.button !== 0)
    )
      return;
    e.preventDefault();
    e.stopPropagation();
    const r = this.compact.getBoundingClientRect();
    this.drag = {
      id: e.pointerId,
      dx: r.left + r.width / 2 - e.clientX,
      dy: r.top + r.height / 2 - e.clientY,
    };
    this.compact.classList.add("is-layout-dragging");
    try {
      this.compact.setPointerCapture(e.pointerId);
    } catch {
      /* document drag fallback */
    }
  }
  dragMove(e) {
    if (!this.editing || this.drag?.id !== e.pointerId) return;
    e.preventDefault();
    e.stopPropagation();
    this.placeCompact({
      x: e.clientX + this.drag.dx,
      y: e.clientY + this.drag.dy,
    });
  }
}
