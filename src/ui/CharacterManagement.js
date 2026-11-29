import { STATISTICS } from "../progression/ProgressionCatalog.js";
const el = (tag, text) => {
  const n = document.createElement(tag);
  if (text) n.textContent = text;
  return n;
};
const button = (id, text, fn) => {
  const b = el("button", text);
  b.type = "button";
  b.id = id;
  b.addEventListener("click", fn);
  return b;
};
export class CharacterManagement {
  constructor(game, parent) {
    this.game = game;
    this.section = el("details");
    this.section.id = "character-management";
    this.section.append(
      el(
        "summary",
        "Character management · resets, redistribution & test builds",
      ),
    );
    this.status = el("p");
    this.status.id = "character-management-status";
    this.status.setAttribute("aria-live", "polite");
    this.section.append(this.status);
    this.section.append(
      button("character-reset-main", "Reset Main Character", () => {
        if (
          !confirm(
            "Reset MAIN character to level 1, zero XP, attributes 1 and configured starting points? Purchased upgrades and advanced unlocks are removed. Sandbox settings, builds, curves, controls and camera preferences are preserved.",
          )
        )
          return;
        game.progression.resetCharacter();
        this.message("Main character reset; unrelated saves preserved.");
      }),
      button(
        "character-redistribute-main",
        "Redistribute Main Attributes",
        () => {
          if (
            !confirm(
              "Redistribute MAIN attributes for free? Level and XP stay unchanged. Recorded invested points are refunded; invalid ability purchases are refunded and unequipped. Older reconstructed costs remain labelled.",
            )
          )
            return;
          const result = game.progression.redistributeAll();
          this.message(
            `Main attributes redistributed · ${result.refund} points refunded${result.estimated ? " (includes reconstructed legacy prices)" : ""}`,
          );
        },
      ),
    );
    this.section.append(
      button("character-new-temporary", "New Temporary Character", () =>
        game.setProgressionPreview(true, { kind: "fresh" }),
      ),
      button("character-clone-current", "Clone Current Main Character", () =>
        game.setProgressionPreview(true, { kind: "clone" }),
      ),
    );
    this.tempButtons = [
      button("character-reset-temporary", "Reset Temporary Character", () => {
        if (!game.progressionPreview) return;
        if (
          confirm(
            "Reset ONLY the temporary character to level 1, zero XP, attributes 1 and its configured starting points?",
          )
        )
          game.progressionPreview.resetCharacter();
      }),
      button(
        "character-redistribute-temporary",
        "Redistribute Temporary Attributes",
        () => {
          if (!game.progressionPreview) return;
          const r = game.progressionPreview.redistributeAll();
          this.message(`${r.refund} temporary points refunded; main unchanged`);
        },
      ),
      button("character-return-main", "Return to Main Character", () =>
        game.setProgressionPreview(false),
      ),
      button("character-discard-temporary", "Discard Temporary Character", () =>
        game.setProgressionPreview(false),
      ),
    ];
    this.section.append(...this.tempButtons);
    const tools = el("details");
    tools.id = "character-temporary-tools";
    tools.append(el("summary", "Temporary grants & numerical assignments"));
    this.level = this.number(
      tools,
      "character-temporary-level",
      "Temporary level",
      1,
      100,
      1,
    );
    this.xp = this.number(
      tools,
      "character-temporary-xp",
      "Temporary XP",
      0,
      1e9,
      0,
    );
    this.points = this.number(
      tools,
      "character-temporary-points",
      "Points to grant",
      0,
      1e6,
      10,
    );
    tools.append(
      button(
        "character-apply-level",
        "Set Temporary Level / XP (points unchanged)",
        () => {
          const r = game.progressionPreview?.setTestLevel(
            Number(this.level.value),
            Number(this.xp.value),
          );
          this.message(
            r?.ok
              ? "Temporary level and XP applied"
              : (r?.reason ?? "Create a temporary character first"),
          );
        },
      ),
      button("character-grant-points", "Grant Temporary Points", () => {
        game.progressionPreview?.awardPoints(Number(this.points.value));
        this.refresh();
      }),
    );
    this.attribute = el("select");
    this.attribute.id = "character-temporary-attribute";
    this.attribute.setAttribute("aria-label", "Temporary attribute to assign");
    for (const d of STATISTICS) {
      const o = el("option", d.name);
      o.value = d.id;
      this.attribute.append(o);
    }
    tools.append(this.attribute);
    this.value = this.number(
      tools,
      "character-temporary-value",
      "Numerical attribute value",
      1,
      100,
      1,
    );
    tools.append(
      button(
        "character-apply-attribute",
        "Assign Temporary Attribute (free test allocation)",
        () => {
          const r = game.progressionPreview?.assignTestAttribute(
            this.attribute.value,
            Number(this.value.value),
          );
          this.message(
            r?.ok
              ? "Temporary attribute applied; any required points were experimental grants"
              : (r?.reason ?? "Create a temporary character first"),
          );
        },
      ),
    );
    if (game.sandboxEnabled)
      tools.append(
        button(
          "character-test-main",
          "Test Main Character Stats (pure progression)",
          () => game.setMainProgressionTest(true),
        ),
        button("character-use-sandbox", "Use Unrestricted Sandbox", () =>
          game.setMainProgressionTest(false),
        ),
        button(
          "character-layer-sandbox",
          "Toggle Sandbox Multipliers over Progression Test",
          () => {
            if (!game.progressionPreview && !game.mainProgressionTest)
              return this.message("Begin a progression test first");
            game.progressionSandboxOverlay = !game.progressionSandboxOverlay;
            game.applyCharacterProgression();
            this.message(
              game.progressionSandboxOverlay
                ? "Sandbox multipliers layered over test"
                : "Pure character progression; sandbox values remain stored",
            );
          },
        ),
      );
    this.section.append(tools);
    this.library();
    parent.append(this.section);
    this.refresh();
  }
  number(parent, id, label, min, max, value) {
    const row = el("label", label),
      input = el("input");
    input.id = id;
    input.type = "number";
    input.inputMode = "numeric";
    input.min = min;
    input.max = max;
    input.value = value;
    input.setAttribute("aria-label", label);
    row.className = "character-number";
    row.append(input);
    parent.append(row);
    return input;
  }
  message(text) {
    this.status.textContent = text;
    this.refresh();
  }
  library() {
    const section = el("details");
    section.id = "character-experimental-builds";
    section.append(el("summary", "Save / load experimental builds"));
    this.select = el("select");
    this.select.id = "character-build-select";
    this.select.setAttribute("aria-label", "Saved experimental character");
    this.name = el("input");
    this.name.id = "character-build-name";
    this.name.placeholder = "Build name";
    this.name.maxLength = 48;
    this.name.setAttribute("aria-label", "Experimental build name");
    section.append(this.select, this.name);
    const action = (fn) => () => {
      try {
        fn();
      } catch (e) {
        this.message(e.message);
      }
    };
    section.append(
      button(
        "character-save-build",
        "Save Experimental Build",
        action(() => {
          const c = this.game.progressionPreview;
          if (!c) throw Error("Create a temporary character first");
          const item = this.game.progressionLab.save(
            "builds",
            this.name.value,
            {
              character: c.snapshot(),
              rules: c.rules,
              budget: c.investment() + c.state.points,
            },
          );
          this.game.markPreviewSaved(item.name);
          this.refresh();
          this.select.value = item.id;
          this.message(
            "Experimental build saved " +
              (this.game.progressionLab.persistence === "local"
                ? "locally"
                : "for this session only"),
          );
        }),
      ),
      button(
        "character-load-build",
        "Load Experimental Build",
        action(() => {
          const item = this.game.progressionLab.builds.find(
            (x) => x.id === this.select.value,
          );
          if (!item) throw Error("Select a build");
          if (item.unavailable)
            throw Error(
              "Unsupported build is preserved; it cannot be loaded by this version",
            );
          this.game.setProgressionPreview(true, {
            state: item.value.character,
            rules: item.value.rules,
            kind: "saved",
            name: item.name,
          });
          this.refresh();
        }),
      ),
      button(
        "character-rename-build",
        "Rename Selected Build",
        action(() => {
          const item = this.game.progressionLab.builds.find(
            (x) => x.id === this.select.value,
          );
          if (!item) throw Error("Select a build");
          this.game.progressionLab.save(
            "builds",
            this.name.value,
            item.value,
            item.id,
          );
          this.refresh();
        }),
      ),
      button(
        "character-delete-build",
        "Delete Selected Experimental Build",
        () => {
          if (
            this.select.value &&
            confirm(
              "Delete this saved experimental build? Main progression is preserved.",
            )
          ) {
            this.game.progressionLab.remove("builds", this.select.value);
            this.refresh();
          }
        },
      ),
    );
    this.section.append(section);
  }
  refresh() {
    const g = this.game,
      c = g.progressionPreview;
    for (const b of this.tempButtons) b.disabled = !c;
    const signature = g.progressionLab.builds
      .map((x) => x.id + ":" + x.name)
      .join("|");
    if (signature !== this.signature) {
      const selected = this.select.value;
      this.select.replaceChildren();
      for (const item of g.progressionLab.builds) {
        const o = el(
          "option",
          item.name + (item.unavailable ? " (unsupported; preserved)" : ""),
        );
        o.value = item.id;
        this.select.append(o);
      }
      if ([...this.select.options].some((o) => o.value === selected))
        this.select.value = selected;
      this.signature = signature;
    }
    const owner = c ?? g.progression;
    if (this.owner !== owner || document.activeElement !== this.level)
      this.level.value = owner.state.level;
    if (this.owner !== owner || document.activeElement !== this.xp)
      this.xp.value = owner.state.experience;
    this.owner = owner;
  }
}
