// The plugin library (#590, #594): the plugins on trysketchcraft.com, as the engine lists them (plugin_library: checked
// against the site's index, matched with what is installed, kept for offline), filtered for the Browse tab, and
// installed from there (plugin_library_install: the download must match the index's size and fingerprint).
import { exec } from "./engine";
import { cleanLabel, cleanText } from "./pluginclean";

export type Tier = "official" | "reviewed" | "community";
export const TIERS: Tier[] = ["official", "reviewed", "community"];

export interface LibEntry {
  id: string;
  name: string;
  version: string;
  author: string;
  tier: Tier;
  summary: string;
  description: string;
  tags: string[];
  /** the menu items it adds */
  commands: string[];
  /** what this version changed */
  changes: string | null;
  featured: boolean;
  /** how many pictures it has (plugin_library_picture gets each) */
  pictures: number;
  /** the hosts it may download from */
  hosts: string[];
  /** the installed version, or null */
  installed: string | null;
  builtin: boolean;
  /** a newer version than the installed one */
  update: boolean;
  /** this app can run it */
  fits: boolean;
  /** why it can't, when it can't (it needs a newer SketchCraft) */
  why: string | null;
  /** hosts an update adds to the installed version's */
  newHosts: string[];
}

export interface Library {
  plugins: LibEntry[];
  /** shown from the copy kept the last time the library was reached */
  offline: boolean;
  /** why the library couldn't be reached (null: it was) */
  error: string | null;
}

const MAX_TAGS_SHOWN = 6;
const strings = (v: unknown, max: number, each: number): string[] => (Array.isArray(v) ? v.map((x) => cleanLabel(x, each)).filter(Boolean).slice(0, max) : []);

/** One entry from the engine, every text cleaned again before React sees it (the index is from the web). */
export function cleanEntry(v: Record<string, unknown>): LibEntry | null {
  const id = cleanLabel(v.id, 60);
  const name = cleanLabel(v.name, 80);
  if (!id || !name) return null;
  const tier = TIERS.includes(v.tier as Tier) ? (v.tier as Tier) : "community";
  return {
    id,
    name,
    version: cleanLabel(v.version, 30),
    author: cleanLabel(v.author, 60),
    tier,
    summary: cleanLabel(v.summary, 160),
    description: cleanText(v.description, 600),
    tags: strings(v.tags, 8, 30),
    commands: strings(v.commands, 20, 80),
    changes: v.changes == null ? null : cleanText(v.changes, 300),
    featured: v.featured === true,
    pictures: Array.isArray(v.pictures) ? Math.min(v.pictures.length, 6) : 0,
    hosts: strings(v.hosts, 20, 120),
    installed: v.installed == null ? null : cleanLabel(v.installed, 30),
    builtin: v.builtin === true,
    update: v.update === true,
    fits: v.fits !== false,
    why: v.why == null ? null : cleanLabel(v.why, 200),
    newHosts: strings(v.new_hosts, 20, 120),
  };
}

export async function loadLibrary(): Promise<Library> {
  const r = await exec({ cmd: "plugin_library" });
  if (!r.ok) return { plugins: [], offline: true, error: cleanLabel(r.error, 300) || "unreachable" };
  const plugins = (Array.isArray(r.plugins) ? (r.plugins as Record<string, unknown>[]) : []).map(cleanEntry).filter((e): e is LibEntry => e != null);
  return { plugins, offline: r.offline === true, error: r.error == null ? null : cleanLabel(r.error, 300) };
}

export interface LibFilter {
  query: string;
  tier: Tier | null;
  tags: string[];
}

/** The entries that match: every word of the query in its name, summary, author or tags; the tier; every tag picked. */
export function filterEntries(list: readonly LibEntry[], f: LibFilter): LibEntry[] {
  const words = f.query.toLowerCase().split(/\s+/).filter(Boolean);
  return list.filter((e) => {
    if (f.tier && e.tier !== f.tier) return false;
    if (f.tags.some((t) => !e.tags.includes(t))) return false;
    const hay = [e.name, e.summary, e.author, ...e.tags].join(" ").toLowerCase();
    return words.every((w) => hay.includes(w));
  });
}

/** The tags to offer as filters: the most used first (ties by name), at most a handful. */
export function topTags(list: readonly LibEntry[], max = MAX_TAGS_SHOWN): string[] {
  const n = new Map<string, number>();
  for (const e of list) for (const t of e.tags) n.set(t, (n.get(t) ?? 0) + 1);
  return [...n.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).slice(0, max).map(([t]) => t);
}

/** The big card at the top of Browse: the first featured plugin this app can run (else the first featured one). */
export function featuredOf(list: readonly LibEntry[]): LibEntry | null {
  return list.find((e) => e.featured && e.fits) ?? list.find((e) => e.featured) ?? null;
}

/** Ask before installing: anything nobody has reviewed, and an update that may reach more of the web than before. */
export function needsAsking(e: LibEntry): boolean {
  return e.tier === "community" || (e.installed != null && e.newHosts.length > 0);
}

// pictures come from the engine as data: URLs (the app only shows its own pictures): each fetched once per run
const pictures = new Map<string, Promise<string | null>>();
export function pictureOf(id: string, n: number): Promise<string | null> {
  const key = `${id}#${n}`;
  let p = pictures.get(key);
  if (!p) {
    p = exec({ cmd: "plugin_library_picture", id, n }).then((r) => (r.ok && typeof r.data === "string" && /^data:image\/(jpeg|png|webp);base64,/.test(r.data) ? r.data : null));
    pictures.set(key, p);
  }
  return p;
}

export interface InstallSteps {
  /** whether to go ahead, after showing what the preview says */
  ask: (e: LibEntry, preview: Record<string, unknown>) => Promise<boolean>;
  reload: () => Promise<void>;
  toast: (text: string, bad?: boolean) => void;
  t: (key: string) => string;
}

/** Install (or update) a library plugin: preview, ask when it should, install, and check it is what was previewed. */
export async function installEntry(e: LibEntry, s: InstallSteps): Promise<boolean> {
  const replace = e.installed != null;
  const cant = (error: unknown) => s.t("plugins.cantInstall").replace("{name}", () => e.name).replace("{error}", () => cleanLabel(error, 300));
  const look = await exec({ cmd: "plugin_library_install", id: e.id, preview: true, replace });
  if (!look.ok) return (s.toast(cant(look.error), true), false);
  if (needsAsking(e) && !(await s.ask(e, look))) return false;
  const r = await exec({ cmd: "plugin_library_install", id: e.id, replace });
  if (!r.ok) return (s.toast(cant(r.error), true), false);
  // what was shown must be what was installed
  if (r.sha256 !== look.sha256) {
    await exec({ cmd: "remove_plugin", id: r.id });
    await s.reload();
    return (s.toast(s.t("plugins.mismatch").replace("{name}", () => e.name), true), false);
  }
  await s.reload();
  s.toast(s.t(replace ? "plugins.updated" : "plugins.installed").replace("{name}", () => e.name));
  return true;
}
