// #519 / #513 / #521: the selection look and the autosave interval a person sets, kept per person.
import { afterEach, beforeEach, expect, it } from "vitest";
import { cleanSelectionStyle, DEFAULT_SELECTION, loadSelectionStyle, onSelectionStyle, saveSelectionStyle } from "../src/selectionstyle";
import { loadAutosaveMinutes, saveAutosaveMinutes, worthKeeping } from "../src/autosave";

const g = globalThis as unknown as { localStorage?: unknown; window?: unknown; CustomEvent?: unknown };
beforeEach(() => {
  const m = new Map<string, string>();
  g.localStorage = { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v) };
  g.window = new EventTarget();
});
afterEach(() => {
  delete g.localStorage;
  delete g.window;
});

it("selection: the default until set, then what was set, and listeners hear it", () => {
  expect(loadSelectionStyle()).toEqual(DEFAULT_SELECTION);
  const heard: unknown[] = [];
  const off = onSelectionStyle((s) => heard.push(s));
  saveSelectionStyle({ color: "#FF8800", width: 6 });
  off();
  expect(loadSelectionStyle()).toEqual({ ...DEFAULT_SELECTION, color: "#ff8800", width: 6 });
  expect(heard).toHaveLength(1);
});

it("selection: odd stored values fall back", () => {
  expect(cleanSelectionStyle({ color: "red", width: 99, tint: -1 })).toEqual({ color: DEFAULT_SELECTION.color, width: 8, tint: 0.1 });
  expect(cleanSelectionStyle("nonsense")).toEqual(DEFAULT_SELECTION);
});

it("autosave: on every 2 minutes in the browser, off on the desktop, until set", () => {
  expect(loadAutosaveMinutes(true)).toBe(2);
  expect(loadAutosaveMinutes(false)).toBe(0);
  saveAutosaveMinutes(0);
  expect(loadAutosaveMinutes(true)).toBe(0);
  saveAutosaveMinutes(10);
  expect(loadAutosaveMinutes(false)).toBe(10);
});

it("autosave: an empty model is not worth a copy", () => {
  expect(worthKeeping(0, 0)).toBe(false);
  expect(worthKeeping(1, 0)).toBe(true);
  expect(worthKeeping(0, 4)).toBe(true);
});
