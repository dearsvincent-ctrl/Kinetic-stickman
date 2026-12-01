import { GhostLibrary } from "./ghosts/GhostLibrary.js";
import { GhostRecorder } from "./ghosts/GhostRecorder.js";
import { STATISTICS } from "../progression/ProgressionCatalog.js";
import { Vector3 } from "three";
import { createTrialCourse } from "./TrialCourse.js";
import { TrialRun } from "./TrialRun.js";
import { TrialRecords, trialCompatibility, stableKey } from "./TrialRecords.js";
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
    this.signature = trialCompatibility(this.course);
    this.records = new TrialRecords(storage, { storeReplays: false });
    this.records.ghostPreference = this.settings.ghost;
    this.ghosts = new GhostLibrary({ legacy: this.records });
    this.ghosts.subscribe(() => {
      const ghost = this.ghosts.state.mode !== "disabled";
      if (ghost !== this.settings.ghost) {
        this.settings = sanitizeTrialSettings({ ...this.settings, ghost });
        saveTrialSettings(this.storage, this.settings);
      }
      this.panel?.refresh();
    });
    this.run = new TrialRun(this.course, this.records);
    this.run.legacySamples = false;
    this.view = new TrialView(game.scene);
    this.view.setCourse(this.course);
    this.active = false;
    this.lastPosition = new Vector3();
    this.uiTime = 0;
  }
  configure(values, { preserveGhostMode = false } = {}) {
    if (
      !preserveGhostMode &&
      typeof values.ghost === "boolean" &&
      ((values.ghost && this.ghosts.state.mode === "disabled") || !values.ghost)
    )
      this.setRacingMode(values.ghost ? "automatic" : "disabled").catch(
        () => {},
      );
    this.settings = sanitizeTrialSettings({
      ...this.settings,
      ...values,
      ...(preserveGhostMode
        ? { ghost: this.ghosts.state.mode !== "disabled" }
        : {}),
    });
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
    this.signature = trialCompatibility(this.course);
    this.run = new TrialRun(this.course, this.records);
    this.run.legacySamples = false;
    this.view.setCourse(this.course);
    if (this.active) {
      this.game.controller.world.structures = [
        ...this.originalStructures,
        ...this.course.structures,
      ];
      this.resetPosition();
    }
    this.refreshOpponent().catch(() => {});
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
    this.run.recorder = null;
    this.opponentRequest = (this.opponentRequest ?? 0) + 1;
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
    return this.signature;
  }
  async start() {
    if (!this.active || this.starting) return;
    this.starting = true;
    const startingCourse = this.course;
    try {
      await this.ghosts.settled();
      await this.refreshOpponent();
      if (!this.active || this.course !== startingCourse) return;
      this.panel?.closeResults();
      // Fold before respawn refreshes the control layout, so an expanded
      // options drawer cannot displace the saved joystick on a rapid retry.
      if (this.panel?.presentation?.options)
        this.panel.presentation.options.open = false;
      this.resetPosition();
      const build = this.buildSnapshot(),
        g = this.game;
      this.run.recorder = new GhostRecorder(this.course, build, {
        movement: g.controller.config,
        physics: build.physics,
        running: g.combatPolishPanel?.animation ?? {},
        airborne: g.combatPolishPanel?.airborne ?? {},
        landing: g.combatPolishPanel?.landing ?? {},
      });
      this.run.countdown(build);
      g.input.setEnabled(false);
      this.panel?.update(true);
    } catch (e) {
      this.ghosts.message = e.message;
      this.panel?.refresh();
    } finally {
      this.starting = false;
    }
  }
  async refreshOpponent() {
    const token = (this.opponentRequest = (this.opponentRequest ?? 0) + 1);
    const opponent = await this.ghosts.opponent(this.compatibilityKey());
    if (token !== this.opponentRequest) return;
    this.opponent = opponent;
    this.view.playback.set(opponent?.recording ?? null);
    this.panel?.refresh();
  }
  async setRacingMode(mode, id) {
    await this.ghosts.setMode(mode, id);
    this.settings = sanitizeTrialSettings({
      ...this.settings,
      ghost: mode !== "disabled",
    });
    saveTrialSettings(this.storage, this.settings);
    await this.refreshOpponent();
  }
  capturePose() {
    if (
      !this.active ||
      !this.run.recorder ||
      !["running", "finished"].includes(this.run.state)
    )
      return;
    const g = this.game,
      c = g.controller;
    const flags =
      (c.jump.canActOnGround ? 1 : 2) |
      (c.parkour?.attached ? 4 : 0) |
      (c.dash.active ? 8 : 0) |
      (c.braking.engaged ? 16 : 0) |
      (g.combat.attack.active ? 32 : 0) |
      (g.input.blocking ? 64 : 0) |
      (g.bodyRotation.phase !== "idle" ? 128 : 0);
    if (!this.run.recorder.poseCount)
      this.run.recorder.pose(0, g.character, flags);
    this.run.recorder.pose(
      this.run.elapsed,
      g.character,
      flags,
      this.run.state === "finished",
    );
    if (this.run.state === "finished" && !this.resultShown) {
      this.resultShown = true;
      const recorder = this.run.recorder,
        run = this.run;
      this.run.recorder = null;
      if (run.result.valid) {
        try {
          const recording = recorder.finish(run.result);
          this.ghosts
            .complete(recording)
            .then(({ newBest }) => {
              run.newBest = newBest;
              if (newBest) this.panel?.notifyBest(recording.meta.time);
              this.panel?.refresh();
            })
            .catch(() => this.panel?.refresh());
        } catch (e) {
          this.ghosts.message = e.message;
          this.ghosts.error = e.message;
        }
      }
      this.panel?.showResults();
    }
  }
  configurationChanged(next, previous) {
    if (!this.active || this.positioning || !previous) return;
    const relevant = (e) => ({
      movement: e.movement,
      rotation: e.rotation,
      climbSpeed: e.climbSpeed,
      descentSpeed: e.descentSpeed,
    });
    if (stableKey(relevant(next)) !== stableKey(relevant(previous)))
      this.interrupt("Movement configuration changed");
  }
  interrupt(reason) {
    if (this.active && !this.positioning) {
      this.run.interrupt(reason);
      if (this.run.state === "interrupted") this.run.recorder = null;
      this.panel?.update(true);
    }
  }
  frame(dt, elapsed, paused) {
    if (!this.active) return;
    const g = this.game;
    // Modal menus pause the official clock and playback together. Editing
    // actual movement values still interrupts the attempt via the existing hook.
    if (elapsed > 0.15 && !paused && !this.menuPaused)
      this.interrupt("Frame or focus interruption");
    this.menuPaused = paused;
    if (this.run.state === "countdown" && !paused && !this.starting) {
      // Keep the existing idle presentation alive while only movement is held.
      g.animator.update(dt, {
        speed: 0,
        jump: g.controller.jump,
        movement: g.controller,
        renderDt: dt,
      });
      if (this.run.tickCountdown(dt)) g.input.setEnabled(true);
    }
    this.uiTime += dt;
  }
  render() {
    if (!this.active) return;
    this.view.update(this.run, true, this.ghosts.state.mode !== "disabled");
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
    if (previousState === "armed" && this.run.state === "running") {
      this.run.recorder?.pose(0, this.game.character);
      this.panel?.presentation.runStarted();
    }
  }
}
const gGround = (c) => c.jump.canActOnGround && !c.parkour?.attached;
