import { describe, expect, it } from "vitest";
import { unpricedNote } from "../src/cutplannote";

describe("the Cut plan's Total says what it leaves out (#356)", () => {
  it("names the materials with no price", () => {
    expect(unpricedNote([{ material: "Birch ply", priced: true }, { material: "Pine", priced: false }, { material: "Oak", priced: false }], "no price")).toBe(" (no price: Pine, Oak)");
  });
  it("says nothing when everything is priced", () => {
    expect(unpricedNote([{ material: "Birch ply", priced: true }], "no price")).toBe("");
  });
});
