import { STATISTICS } from "../progression/ProgressionCatalog.js";
import { Vector3 } from "three";
import { createTrialCourse } from "./TrialCourse.js";
import { TrialRun } from "./TrialRun.js";
import { TrialRecords, trialCompatibility } from "./TrialRecords.js";
import {
  loadTrialSettings,
  saveTrialSettings,
  sanitizeTrialSettings,
} from "./TrialSettings.js";
import { TrialView } from "./TrialView.js";
/** Mode adapter owns lifecycle only; the existing controller owns all movement. */
export class AgilityTrials {
  constructor(game, storage) {
    this.game = game;
    this.storage = storage;
    this.settings = loadTrialSettings(storage);
    this.course = createTrialCourse(this.settings);
    this.records = new TrialRecords(storage);
    this.run = new TrialRun(this.course, this.records);
    this.view = new TrialView(game.scene);
    this.view.setCourse(this.course);
    this.active = false;
    this.lastPosition = new Vector3();
    this.uiTime = 0;
  }
  configure(values) {
    this.settings = sanitizeTrialSettings({ ...this.settings, ...values });
    saveTrialSettings(this.storage, this.settings);
    const geometryChanged = Object.keys(this.settings).some(
      (k) =>
        !["ghost", "diagnostics"].includes(k) &&
        this.settings[k] !== this.course.settings[k],
    );
    if (!geometryChanged) {
      this.panel?.refresh();
      return;
    }
    if (this.active) {
      this.run.interrupt("Course settings changed");
      this.game.clearMotion();
    }
    this.course = createTrialCourse(this.settings);
    this.run = new TrialRun(this.course, this.records);
    this.view.setCourse(this.course);
    if (this.active) {
      this.game.controller.world.structures = [
        ...this.originalStructures,
        ...this.course.structures,
      ];
      this.resetPosition();
    }
    this.panel?.refresh();
  }
  enter() {
    const g = this.game;
    this.active = true;
    document.body.classList.add("has-agility-trials");
    this.savedEnabled = g.battle.enabled;
    this.savedOrbit = {
      yaw: g.followCamera.renderYaw,
      pitch: g.followCamera.renderPitch,
    };
    g.battle.trialsActive = true;
    g.battle.enabled = false;
    g.battle.reset();
    g.battle.targets.length = g.controller.world.obstacles.length = 0;
    g.dummy.root.visible = false;
    g.punchAim.targets = [];
    this.originalStructures = g.controller.world.structures;
    g.controller.world.structures = [
      ...this.originalStructures,
      ...this.course.structures,
    ];
    this.resetPosition();
  }
  leave() {
    if (!this.active) return;
    const g = this.game;
    this.run.interrupt("Left Trials");
    this.active = false;
    document.body.classList.remove("has-agility-trials");
    g.battle.trialsActive = false;
    g.battle.enabled = this.savedEnabled;
    g.controller.world.structures = this.originalStructures;
    g.dummy.root.visible = true;
    g.battle.reset();
    g.respawn();
    if (this.savedOrbit) {
      g.followCamera.yaw =
        g.followCamera.targetYaw =
        g.followCamera.renderYaw =
          this.savedOrbit.yaw;
      g.followCamera.pitch =
        g.followCamera.targetPitch =
        g.followCamera.renderPitch =
          this.savedOrbit.pitch;
      g.followCamera.recenter(g.character.root.position);
      g.followCamera.update(1 / 60, g.character.root.position, { x: 0, y: 0 });
    }
    this.view.group.visible = false;
    this.panel?.closeResults();
    this.panel?.update();
  }
  resetPosition() {
    const g = this.game;
    this.positioning = true;
    g.clearMotion();
    g.respawn();
    g.controller.world.obstacles.length = g.targets.length = 0;
    g.character.root.position.copy(this.course.spawn);
    g.controller.heading = Math.PI;
    g.character.root.rotation.set(0, Math.PI, 0);
    g.bodyRotation.reset(Math.PI);
    g.acrobaticPresenter.reset();
    g.runningTrails?.reset();
    g.animator.initialized = false;
    g.animator.previousPosition.copy(g.character.root.position);
    g.followCamera.reset(Math.PI);
    g.followCamera.recenter(g.character.root.position);
    g.followCamera.yaw =
      g.followCamera.targetYaw =
      g.followCamera.renderYaw =
        Math.PI;
    g.followCamera.update(1 / 60, g.character.root.position, { x: 0, y: 0 });
    g.battle.player.previousPosition.copy(g.character.root.position);
    g.battle.lastPlayerPosition.copy(g.character.root.position);
    g.battle.player.impulse.set(0, 0, 0);
    g.input.setEnabled(true);
    this.run.ready();
    this.resultShown = false;
    this.positioning = false;
  }
  buildSnapshot() {
    const g = this.game,
      c = g.activeCharacter;
    return {
      identity: g.characterIdentity,
      domain:
        g.sandboxEnabled &&
        ((!g.progressionPreview && !g.mainProgressionTest) ||
          g.progressionSandboxOverlay)
          ? "sandbox-assisted"
          : g.progressionPreview
            ? "experimental-progression"
            : "progression",
      level: c.state.level,
      attributes: Object.fromEntries(
        STATISTICS.map(({ id }) => [id, c.attribute(id)]),
      ),
      values: c.values,
      abilities: { unlocked: c.state.unlocked, selected: c.state.selected },
      unlocked: c.state.unlocked,
      investment: c.investment(),
      budget: c.state.points + c.investment(),
      rules: c.rules,
      physics:
        g.sandboxEnabled &&
        ((!g.progressionPreview && !g.mainProgressionTest) ||
          g.progressionSandboxOverlay)
          ? g.physicsSandbox.values
          : null,
      movementConfig: g.controller.config,
    };
  }
  compatibilityKey() {
    return trialCompatibility(this.course, this.buildSnapshot());
  }
  start() {
    if (!this.active) return;
    this.panel?.closeResults();
    this.resetPosition();
    this.run.countdown(this.buildSnapshot());
    this.game.input.setEnabled(false);
    this.panel?.update(true);
  }
  interrupt(reason) {
    if (this.active && !this.positioning) {
      this.run.interrupt(reason);
      this.panel?.update(true);
    }
  }
  frame(dt, elapsed, paused) {
    if (!this.active) return;
    const g = this.game;
    if (
      paused ||
      !g.physicsSandbox.panel.hidden ||
      g.controlLayoutEditor.active ||
      document.querySelector("#settings-dialog")?.open
    )
      this.interrupt("Menu opened or application paused");
    if (elapsed > 0.15) this.interrupt("Frame or focus interruption");
    if (this.run.state === "countdown") {
      // Keep the existing idle presentation alive while only movement is held.
      g.animator.update(dt, {
        speed: 0,
        jump: g.controller.jump,
        movement: g.controller,
        renderDt: dt,
      });
      if (this.run.tickCountdown(dt)) g.input.setEnabled(true);
    }
    this.view.update(this.run, true, this.settings.ghost);
    this.uiTime += dt;
    if (this.uiTime > 0.08) {
      this.uiTime = 0;
      this.panel?.update();
    }
  }
  step(dt, start, end) {
    if (!this.active) return;
    const previousState = this.run.state;
    this.run.step(dt, start, end, {
      grounded: gGround(this.game.controller),
      speed: start.distanceTo(end) / dt,
      rotation: this.game.character.root.quaternion,
      contactId:
        !this.game.controller.world.floorHit &&
        this.game.controller.world.hitStructure?.kind === "box"
          ? this.game.controller.world.hitStructure.id
          : null,
    });
    if (previousState === "armed" && this.run.state === "running")
      this.panel?.presentation.runStarted();
    if (this.run.state === "finished" && !this.resultShown) {
      this.resultShown = true;
      this.panel?.showResults();
    }
  }
}
const gGround = (c) => c.jump.canActOnGround && !c.parkour?.attached;
