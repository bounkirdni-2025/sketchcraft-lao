// The plugin library (#590, #594): entries cleaned, filtered, and installed only after asking when they should be.
import { beforeEach, describe, expect, it, vi } from "vitest";

const { exec } = vi.hoisted(() => ({ exec: vi.fn() }));
vi.mock("../src/engine", () => ({ exec, inTauri: false }));

import { cleanEntry, featuredOf, filterEntries, installEntry, loadLibrary, needsAsking, pictureOf, topTags, type LibEntry } from "../src/pluginlibrary";

const raw = (over: Record<string, unknown> = {}) => ({
  id: "stairs",
  name: "Stair maker",
  version: "1.2.0",
  author: "SketchCraft",
  tier: "official",
  summary: "Straight and L stairs",
  description: "Makes stairs.",
  tags: ["building", "stairs"],
  commands: ["Stairs…"],
  pictures: ["a.jpg", "b.jpg"],
  hosts: [],
  installed: null,
  update: false,
  fits: true,
  new_hosts: [],
  ...over,
});
const entry = (over: Record<string, unknown> = {}) => cleanEntry(raw(over))!;
const steps = (ask = true) => ({ ask: vi.fn(async () => ask), reload: vi.fn(async () => {}), toast: vi.fn(), t: (k: string) => k });

beforeEach(() => exec.mockReset());

describe("an entry from the library", () => {
  it("keeps what the window shows", () => {
    const e = entry();
    expect(e).toMatchObject({ id: "stairs", name: "Stair maker", tier: "official", tags: ["building", "stairs"], pictures: 2, fits: true });
  });
  it("is dropped without an id or a name", () => {
    expect(cleanEntry(raw({ id: "" }))).toBeNull();
    expect(cleanEntry(raw({ name: null }))).toBeNull();
  });
  it("counts as Community when its tier is unknown", () => {
    expect(entry({ tier: "trusted-by-me" }).tier).toBe("community");
  });
  it("loads the list, and says when it is the kept copy", async () => {
    exec.mockResolvedValueOnce({ ok: true, plugins: [raw(), { id: "x" }], offline: true, error: "no network" });
    const lib = await loadLibrary();
    expect(exec).toHaveBeenCalledWith({ cmd: "plugin_library" });
    expect(lib.plugins.map((e) => e.id)).toEqual(["stairs"]);
    expect(lib).toMatchObject({ offline: true, error: "no network" });
  });
  it("is empty and offline when the engine can't reach it", async () => {
    exec.mockResolvedValueOnce({ ok: false, error: "unreachable" });
    expect(await loadLibrary()).toEqual({ plugins: [], offline: true, error: "unreachable" });
  });
});

describe("Browse filters", () => {
  const list: LibEntry[] = [
    entry(),
    entry({ id: "deck", name: "Deck builder", summary: "Decks with railings", tier: "reviewed", tags: ["building", "outdoor"], featured: true }),
    entry({ id: "trees", name: "Scatter trees", summary: "Trees on terrain", author: "Maple", tier: "community", tags: ["outdoor"] }),
  ];
  it("search matches every word, in name, author or tags", () => {
    expect(filterEntries(list, { query: "maple", tier: null, tags: [] }).map((e) => e.id)).toEqual(["trees"]);
    expect(filterEntries(list, { query: "deck outdoor", tier: null, tags: [] }).map((e) => e.id)).toEqual(["deck"]);
    expect(filterEntries(list, { query: "deck stairs", tier: null, tags: [] })).toEqual([]);
  });
  it("tier and tags narrow it", () => {
    expect(filterEntries(list, { query: "", tier: "community", tags: [] }).map((e) => e.id)).toEqual(["trees"]);
    expect(filterEntries(list, { query: "", tier: null, tags: ["building", "outdoor"] }).map((e) => e.id)).toEqual(["deck"]);
  });
  it("offers the most used tags first", () => {
    expect(topTags(list)).toEqual(["building", "outdoor", "stairs"]);
    expect(topTags(list, 1)).toEqual(["building"]);
  });
  it("features the first featured plugin", () => {
    expect(featuredOf(list)?.id).toBe("deck");
    expect(featuredOf([list[0]])).toBeNull();
    const old = entry({ id: "new", featured: true, fits: false });
    expect(featuredOf([old, ...list])?.id).toBe("deck");
    expect(featuredOf([old])?.id).toBe("new");
  });
});

describe("asking before installing", () => {
  it("asks for Community plugins and for updates that reach new hosts", () => {
    expect(needsAsking(entry())).toBe(false);
    expect(needsAsking(entry({ tier: "community" }))).toBe(true);
    expect(needsAsking(entry({ installed: "1.0.0", update: true, new_hosts: ["tiles.example.org"] }))).toBe(true);
    expect(needsAsking(entry({ installed: "1.0.0", update: true }))).toBe(false);
  });
});

describe("installing from the library", () => {
  it("previews, installs and reloads an official plugin without asking", async () => {
    exec.mockResolvedValueOnce({ ok: true, sha256: "aa" }).mockResolvedValueOnce({ ok: true, id: "stairs", sha256: "aa" });
    const s = steps();
    expect(await installEntry(entry(), s)).toBe(true);
    expect(exec.mock.calls.map((c) => c[0])).toEqual([
      { cmd: "plugin_library_install", id: "stairs", preview: true, replace: false },
      { cmd: "plugin_library_install", id: "stairs", replace: false },
    ]);
    expect(s.ask).not.toHaveBeenCalled();
    expect(s.reload).toHaveBeenCalled();
    expect(s.toast).toHaveBeenCalledWith("plugins.installed");
  });
  it("stops when a Community install is declined", async () => {
    exec.mockResolvedValueOnce({ ok: true, sha256: "aa" });
    const s = steps(false);
    expect(await installEntry(entry({ tier: "community" }), s)).toBe(false);
    expect(s.ask).toHaveBeenCalled();
    expect(exec).toHaveBeenCalledTimes(1);
  });
  it("replaces an installed plugin when updating", async () => {
    exec.mockResolvedValueOnce({ ok: true, sha256: "bb" }).mockResolvedValueOnce({ ok: true, id: "stairs", sha256: "bb" });
    const s = steps();
    await installEntry(entry({ installed: "1.0.0", update: true }), s);
    expect(exec.mock.calls[1][0]).toEqual({ cmd: "plugin_library_install", id: "stairs", replace: true });
    expect(s.toast).toHaveBeenCalledWith("plugins.updated");
  });
  it("removes what it installed when it isn't what was previewed", async () => {
    exec.mockResolvedValueOnce({ ok: true, sha256: "aa" }).mockResolvedValueOnce({ ok: true, id: "stairs", sha256: "zz" }).mockResolvedValueOnce({ ok: true });
    const s = steps();
    expect(await installEntry(entry(), s)).toBe(false);
    expect(exec.mock.calls[2][0]).toEqual({ cmd: "remove_plugin", id: "stairs" });
    expect(s.toast).toHaveBeenCalledWith("plugins.mismatch", true);
  });
  it("says why when the download is refused", async () => {
    exec.mockResolvedValueOnce({ ok: false, error: "the download doesn't match the library" });
    const s = steps();
    expect(await installEntry(entry(), s)).toBe(false);
    expect(s.toast).toHaveBeenCalledWith("plugins.cantInstall", true);
  });
});

describe("pictures", () => {
  it("are fetched once and only shown as image data", async () => {
    exec.mockResolvedValueOnce({ ok: true, data: "data:image/png;base64,iVBO" });
    expect(await pictureOf("p1", 0)).toBe("data:image/png;base64,iVBO");
    expect(await pictureOf("p1", 0)).toBe("data:image/png;base64,iVBO");
    expect(exec).toHaveBeenCalledTimes(1);
    exec.mockResolvedValueOnce({ ok: true, data: "javascript:alert(1)" });
    expect(await pictureOf("p2", 0)).toBeNull();
  });
});
