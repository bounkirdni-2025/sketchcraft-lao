// How a selection looks in the model (#513): the colour of the tint on selected faces and of selected edges, the
// edges' width on screen, and how strong the face tint is. Kept per person (not in the model), like the language.

export interface SelectionStyle {
  /** "#rrggbb" */
  color: string;
  /** selected edges' width, screen px */
  width: number;
  /** the tint over selected faces, 0..1 */
  tint: number;
}

export const DEFAULT_SELECTION: SelectionStyle = { color: "#6b5cff", width: 3, tint: 0.38 };
export const SELECTION_WIDTHS = [1, 2, 3, 4, 6] as const;
export const SELECTION_TINTS = { light: 0.22, medium: 0.38, strong: 0.55 } as const;

const KEY = "sketchcraft.selectionStyle";
const EVENT = "sketchcraft:selection-style";

/** a stored value back to a whole style: anything missing or odd falls back to the default */
export function cleanSelectionStyle(v: unknown): SelectionStyle {
  const o = (v && typeof v === "object" ? v : {}) as Partial<Record<keyof SelectionStyle, unknown>>;
  const color = typeof o.color === "string" && /^#[0-9a-f]{6}$/i.test(o.color) ? o.color.toLowerCase() : DEFAULT_SELECTION.color;
  const width = typeof o.width === "number" && Number.isFinite(o.width) ? Math.min(8, Math.max(1, o.width)) : DEFAULT_SELECTION.width;
  const tint = typeof o.tint === "number" && Number.isFinite(o.tint) ? Math.min(0.8, Math.max(0.1, o.tint)) : DEFAULT_SELECTION.tint;
  return { color, width, tint };
}

export function loadSelectionStyle(): SelectionStyle {
  try {
    const raw = localStorage.getItem(KEY);
    return cleanSelectionStyle(raw ? JSON.parse(raw) : null);
  } catch {
    return { ...DEFAULT_SELECTION };
  }
}

export function saveSelectionStyle(s: Partial<SelectionStyle>) {
  const next = cleanSelectionStyle({ ...loadSelectionStyle(), ...s });
  try {
    localStorage.setItem(KEY, JSON.stringify(next));
  } catch {}
  window.dispatchEvent(new CustomEvent(EVENT, { detail: next }));
}

/** called with the new style whenever it changes; returns the unsubscribe */
export function onSelectionStyle(f: (s: SelectionStyle) => void): () => void {
  const h = (e: Event) => f((e as CustomEvent<SelectionStyle>).detail);
  window.addEventListener(EVENT, h);
  return () => window.removeEventListener(EVENT, h);
}

/** "#rrggbb" → 0xrrggbb */
export const hexNumber = (c: string) => parseInt(c.slice(1), 16);
