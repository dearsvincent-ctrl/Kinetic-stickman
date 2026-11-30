import { TrialHudPresentation } from "./TrialHudPresentation.js";
import {
  TRIAL_LAYOUTS,
  TRIAL_DEFAULTS,
  TRIAL_PARAMETERS,
  saveTrialSettings,
} from "../trials/TrialSettings.js";
const make = (tag, text, id) => {
  const n = document.createElement(tag);
  if (text) n.textContent = text;
  if (id) n.id = id;
  return n;
};
const button = (text, id, fn) => {
  const n = make("button", text, id);
  n.type = "button";
  n.addEventListener("click", fn);
  return n;
};
/** Compact live HUD and one scrollable native dialog. Text never injected as HTML. */
export class TrialPanel {
  constructor(trials) {
    this.trials = trials;
    trials.panel = this;
    this.game = trials.game;
    const g = this.game;
    this.hud = make("section", null, "trial-hud");
    this.hud.dataset.gameplayUi = "";
    this.hud.hidden = true;
    this.live = make("span", null, "trial-live");
    this.metrics = make("span", null, "trial-metrics");
    this.feedback = make("span", null, "trial-feedback");
    this.feedback.setAttribute("role", "status");
    this.hud.append(
      this.live,
      button("START / RETRY", "trial-start", () => trials.start()),
      button("Courses & results", "trial-options", () => this.open()),
      this.metrics,
      this.feedback,
    );
    document.querySelector(".arena-heading").after(this.hud);
    this.presentation = new TrialHudPresentation(this);
    this.dialog = make("dialog", null, "trial-dialog");
    this.dialog.className = "progression-dialog";
    this.dialog.dataset.gameplayUi = "";
    this.dialog.setAttribute(
      "aria-label",
      "Agility Trials courses and results",
    );
    this.dialog.append(
      make("h2", "Agility Trials / performance lab"),
      button("Close", "trial-close", () => this.dialog.close()),
    );
    const label = make("label", "Course ");
    this.select = make("select", null, "trial-course");
    for (const [value, text] of Object.entries(TRIAL_LAYOUTS)) {
      const o = make("option", text);
      o.value = value;
      this.select.append(o);
    }
    label.append(this.select);
    this.select.addEventListener("change", () =>
      trials.configure({ layout: this.select.value }),
    );
    this.rules = make(
      "p",
      "3-second countdown → cross START. Pass numbered windows in order, on the marked side and height. Wrong/missed gates invalidate the run; contact adds configured seconds. Stop zones require a grounded low-speed hold. Menus, focus loss or a >150ms frame gap invalidate active attempts. No trial XP or rewards.",
      "trial-rules",
    );
    this.details = make("p", null, "trial-course-info");
    this.results = make("section", null, "trial-results");
    this.compare = make("section", null, "trial-comparison");
    this.ghost = make("input", null, "trial-ghost");
    this.ghost.type = "checkbox";
    this.ghostLabel = make("label", " Show compatible personal-best ghost");
    this.ghostLabel.prepend(this.ghost);
    this.ghost.addEventListener("change", () =>
      trials.configure({ ghost: this.ghost.checked }),
    );
    this.dialog.append(
      label,
      this.rules,
      this.details,
      this.ghostLabel,
      button("Start selected course", "trial-dialog-start", () => {
        this.starting = true;
        g.trialsPanelOpen = false;
        this.dialog.close();
        trials.start();
      }),
      button("Reset this compatible personal best", "trial-reset-best", () => {
        if (
          window.confirm(
            "Delete this course/build/rules personal best and its ghost? Other records and saves remain.",
          )
        ) {
          const key = trials.run.key ?? trials.compatibilityKey();
          trials.records.reset(key);
          this.refresh();
        }
      }),
      button("Compare / change character build", "trial-character", () => {
        this.dialog.close();
        g.progressionPanel.open();
      }),
      this.results,
      this.compare,
    );
    const ruleBox = make("details");
    ruleBox.append(make("summary", "Rules & timing"));
    this.rules.replaceWith(ruleBox);
    ruleBox.append(this.rules);
    const startButton = this.dialog.querySelector("#trial-dialog-start");
    this.dialog.insertBefore(startButton, this.dialog.children[2]);
    this.dialog.insertBefore(this.results, startButton.nextSibling);
    this.dialog.addEventListener("close", () => {
      g.trialsPanelOpen = false;
      if (!this.starting) g.clearMotion();
      this.starting = false;
      g.input.setEnabled(
        !g.helpOpen &&
          !g.controlsOpen &&
          !g.progressionOpen &&
          !g.defeated &&
          trials.run.state !== "countdown",
      );
    });
    this.dialog.addEventListener("keydown", (e) => e.stopPropagation());
    document.body.append(this.dialog);
    this.refresh();
    if (g.physicsSandbox.enabled) {
      g.combatPolishPanel.addSection({
        id: "agility-trials",
        title: "Course geometry & validation",
        parameters: TRIAL_PARAMETERS,
        note: "Course tuning is independent of progression. Changes invalidate/reset the attempt. Default courses are baseline-accessible; tight and hairpin layouts reward control, not just maximum velocity. Named sandbox builds include these settings.",
        get: () => trials.settings,
        apply: (v) => trials.configure(v),
        defaults: TRIAL_DEFAULTS,
        save: saveTrialSettings,
      });
      const fields = document.querySelector("#agility-trials fieldset");
      const controls = make("div");
      const clone = label.cloneNode(true);
      clone.querySelector("select").id = "trials-layout";
      clone
        .querySelector("select")
        .addEventListener("change", (e) =>
          trials.configure({ layout: e.target.value }),
        );
      controls.append(clone);
      for (const [key, text] of [
        ["ghost", "Show personal-best ghost"],
        ["diagnostics", "Show trial diagnostics"],
      ]) {
        const row = make("label", text),
          i = make("input", null, "trials-" + key);
        i.type = "checkbox";
        i.checked = trials.settings[key];
        i.addEventListener("change", () =>
          trials.configure({ [key]: i.checked }),
        );
        row.prepend(i);
        controls.append(row);
      }
      fields.prepend(controls);
    }
  }
  refresh() {
    this.game.combatPolishPanel.sections.get("agility-trials")?.refresh();
    const t = this.trials;
    this.select.value = t.settings.layout;
    this.ghost.checked = t.settings.ghost;
    this.details.textContent = `${t.course.gates.length} gates · ${Math.round(t.course.gates.reduce((sum, a, i, arr) => sum + Math.hypot(a.x - (arr[i - 1]?.x ?? t.course.start.x), a.z - (arr[i - 1]?.z ?? t.course.start.z)), 0))} m gate route · ${t.settings.contactPenalty}s/contact · ${t.settings.missPenalty}s/miss (invalid). ${this.game.characterIdentity}`;
    document.querySelector("#trials-layout") &&
      (document.querySelector("#trials-layout").value = t.settings.layout);
    for (const key of ["ghost", "diagnostics"]) {
      const n = document.querySelector("#trials-" + key);
      if (n) n.checked = t.settings[key];
    }
    this.renderResults();
  }
  open() {
    this.game.physicsSandbox.setOpen(false);
    this.trials.interrupt("Trial menu opened");
    this.game.trialsPanelOpen = true;
    this.game.clearMotion();
    this.game.input.setEnabled(false);
    this.refresh();
    this.dialog.showModal();
    this.dialog.scrollTop = 0;
  }
  closeResults() {
    if (this.dialog.open) this.dialog.close();
  }
  showResults() {
    if (this.presentation.preferences.autoResults) {
      this.presentation.setCollapsed(false);
      this.open();
    }
  }
  renderResults() {
    const t = this.trials,
      r = t.run.result;
    this.dialog.querySelector("#trial-dialog-start").textContent = r
      ? "Retry this course"
      : "Start selected course";
    this.results.replaceChildren();
    if (r) {
      this.results.append(
        make("h3", r.valid ? "VALID FINISH" : "INVALID / INTERRUPTED"),
        make(
          "p",
          `Time ${r.elapsed.toFixed(3)}s + ${r.penalty.toFixed(1)}s = ${r.score.toFixed(3)}s · gates ${r.checkpoints}/${r.total} · contacts ${r.contacts} · missed ${r.missed}`,
        ),
        make(
          "p",
          `Ground average ${r.averageGroundSpeed.toFixed(2)} m/s · peak ${r.peakSpeed.toFixed(2)} m/s`,
        ),
      );
      const segments = make("details"),
        title = make("summary", "Maintained turn speeds / recorded build");
      segments.append(
        title,
        make(
          "p",
          "Each segment: total actual grounded distance divided by grounded time between successive gate planes. This is sustained segment speed, not a single entry/exit sample.",
        ),
      );
      for (const s of r.segments)
        segments.append(
          make(
            "p",
            `Gate ${s.gate} · ${s.maintainedSpeed.toFixed(2)} m/s over ${s.seconds.toFixed(2)}s`,
          ),
        );
      segments.append(make("pre", JSON.stringify(r.build, null, 2)));
      this.results.append(segments);
    }
    this.compare.replaceChildren(
      make("h3", "Local attempt comparison"),
      make(
        "p",
        "Compare equal invested-point budgets with the same course/rules. Build differences are shown; different keys are not shared personal bests. Use Character → fresh, clone or saved build. Character reset and redistribution stay in that interface.",
      ),
    );
    const rows = t.records.history
      .filter((r) => r.course?.id === t.course.id)
      .slice(-8)
      .reverse();
    for (const r of rows) {
      const d = make("details");
      d.append(
        make(
          "summary",
          `${r.valid ? "VALID" : "INVALID"} · ${r.score.toFixed(3)}s · ${r.build?.identity ?? ""} · level ${r.build?.level ?? 1} · invested ${r.build?.investment ?? 0} / budget ${r.build?.budget ?? 0} · ${r.build?.domain ?? ""}`,
        ),
        make(
          "pre",
          JSON.stringify(
            {
              course: r.course,
              attributes: r.build?.attributes,
              abilities: r.build?.abilities,
              physics: r.build?.physics,
              rules: r.build?.rules,
            },
            null,
            2,
          ),
        ),
      );
      this.compare.append(d);
    }
    const best = t.records.best(t.run.key ?? t.compatibilityKey());
    this.compare.append(
      make(
        "p",
        best
          ? `Compatible best ${best.result.score.toFixed(3)}s · ${best.replay.length} transform samples`
          : "No compatible personal best yet.",
      ),
    );
    if (!t.records.saved)
      this.compare.append(
        make(
          "p",
          "Browser storage unavailable/full: this session’s results remain available.",
        ),
      );
  }
  update() {
    const t = this.trials,
      r = t.run;
    this.hud.hidden = !t.active;
    this.presentation.update();
    if (this.wasActive !== t.active) {
      this.wasActive = t.active;
      queueMicrotask(() => this.game.controlLayoutEditor.refresh());
    }
    if (!t.active) return;
    this.live.textContent = `${r.state === "countdown" ? Math.ceil(r.countdownRemaining) : r.state.toUpperCase()} · ${r.elapsed.toFixed(2)}s · ${r.index}/${t.course.gates.length}`;
    this.feedback.textContent = r.feedback;
    this.metrics.textContent = `${r.valid ? "VALID" : "INVALID"} · avg ${r.groundTime ? (r.groundDistance / r.groundTime).toFixed(1) : "0.0"} / peak ${r.peak.toFixed(1)} m/s · contacts ${r.contacts} · missed ${r.missed}`;
    this.hud.dataset.state = r.state;
    this.hud.dataset.trial = JSON.stringify({
      state: r.state,
      elapsed: r.elapsed,
      index: r.index,
      total: t.course.gates.length,
      valid: r.valid,
      contacts: r.contacts,
      missed: r.missed,
      averageGroundSpeed: r.groundTime ? r.groundDistance / r.groundTime : 0,
      peak: r.peak,
      stopProgress: r.stopProgress,
      ghostVisible: t.view.ghost.root.visible,
    });
    if (t.settings.diagnostics)
      this.feedback.textContent += ` · ground ${r.groundTime ? r.groundDistance / r.groundTime : 0} m/s · contacts ${r.contacts}`;
  }
}
