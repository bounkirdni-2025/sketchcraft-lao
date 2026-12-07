import { describe, expect, it } from "vitest";
import { STYLE_PRESETS, presetOf } from "../src/styledefaults";

describe("the Style panel's Preset list shows the preset in use", () => {
  it("names each preset once its styles are applied", () => {
    for (const p of STYLE_PRESETS) expect(presetOf({ ...p.styles })).toBe(p.name);
  });
  it("ignores settings a preset doesn't set", () => {
    const night = STYLE_PRESETS.find((p) => p.name === "Night")!;
    expect(presetOf({ ...night.styles, somethingElse: 3 })).toBe("Night");
  });
  it("is blank (Choose…) once a setting is changed by hand", () => {
    const clay = STYLE_PRESETS.find((p) => p.name === "Clay")!;
    expect(presetOf({ ...clay.styles, ao: !clay.styles.ao })).toBe("");
  });
});
