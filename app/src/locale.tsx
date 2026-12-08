import { createContext, useContext, useEffect, useState, type ReactNode } from "react";
import { LANGUAGE_TABLE, isLanguage, systemLanguage, type Language } from "./languages";

export type { Language } from "./languages";
type Preference = Language | "system";
const storageKey = "sketchcraft.language";

export function resolveLanguage(preference: string | null, system: string): Language {
  return isLanguage(preference) ? preference : systemLanguage(system);
}

export function translate(language: Language, id: string, fallback = id): string {
  const lookup = (catalog: Readonly<Record<string, string | null>>) => Object.hasOwn(catalog, id) ? catalog[id] : null;
  return lookup(LANGUAGE_TABLE[language].catalog) ?? lookup(LANGUAGE_TABLE.en.catalog) ?? fallback;
}

/** A language the page that opened the app asks for: the website's /try passes its own (`/app/?lang=es`), so the app
 *  speaks the language the person picked on the site, not only their browser's first one (#517). */
export function linkLanguage(search: string): Language | null {
  try {
    const v = new URLSearchParams(search).get("lang");
    return isLanguage(v) ? v : null;
  } catch {
    return null;
  }
}

function readPreference(): Preference {
  try {
    const saved = localStorage.getItem(storageKey);
    if (isLanguage(saved)) return saved;
  } catch {}
  return "system";
}

type Locale = { language: Language; preference: Preference; setPreference: (value: string) => void; t: (id: string) => string };
const Context = createContext<Locale>({
  language: "en", preference: "system", setPreference: () => {}, t: (id) => translate("en", id),
});

export function LocaleProvider({ children }: { children: ReactNode }) {
  const [preference, choose] = useState(readPreference);
  // a choice made in the app wins; then the language the link asks for; then the system's
  const linked = typeof location === "undefined" ? null : linkLanguage(location.search);
  const [system, setSystem] = useState(linked ?? navigator.language);
  useEffect(() => {
    const update = () => setSystem(linked ?? navigator.language);
    window.addEventListener("languagechange", update);
    return () => window.removeEventListener("languagechange", update);
  }, []);
  const language = resolveLanguage(preference, system);
  useEffect(() => { document.documentElement.lang = LANGUAGE_TABLE[language].tag; }, [language]);
  const setPreference = (value: string) => {
    if (value !== "system" && !isLanguage(value)) return;
    choose(value);
    try { localStorage.setItem(storageKey, value); } catch {}
  };
  return <Context.Provider value={{ language, preference, setPreference, t: (id) => translate(language, id) }}>{children}</Context.Provider>;
}

export const useLocale = () => useContext(Context);
