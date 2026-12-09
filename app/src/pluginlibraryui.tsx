// The Plugins window's Browse tab (the "gallery" design, .design/plugin-catalog): a featured plugin and a grid of
// cards, a click opens that plugin's own page; installing a Community plugin, or an update that reaches more of the
// web, asks first. Logic in pluginlibrary.ts.
import { useEffect, useMemo, useState, type ReactElement } from "react";
import { Icons } from "./icons";
import { useLocale } from "./locale";
import { openLink } from "./links";
import { featuredOf, filterEntries, pictureOf, TIERS, topTags, type LibEntry, type Library, type Tier } from "./pluginlibrary";

const TIER_ICON: Record<Tier, () => ReactElement> = { official: Icons.official, reviewed: Icons.reviewed, community: Icons.community };

export function TierBadge({ tier }: { tier: Tier }) {
  const { t } = useLocale();
  const Icon = TIER_ICON[tier];
  return (
    <span className={`lib-tier ${tier}`}>
      <Icon />
      {t(`lib.tier.${tier}`)}
    </span>
  );
}

/** Picture `n` of a plugin, once the engine has it (null until then, or when it has none). */
function usePicture(e: LibEntry, n: number): string | null {
  const [src, setSrc] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    setSrc(null);
    if (n < e.pictures) void pictureOf(e.id, n).then((s) => live && setSrc(s));
    return () => {
      live = false;
    };
  }, [e.id, e.pictures, n]);
  return src;
}

/** What a card or a page offers: install, update, installed, or why it can't. */
function Action({ e, busy, onInstall, big = false }: { e: LibEntry; busy: boolean; onInstall: (e: LibEntry) => void; big?: boolean }) {
  const { t } = useLocale();
  const size = big ? "btn" : "btn small";
  if (!e.fits)
    return (
      <span className="lib-needs small" title={e.why ?? undefined}>
        {t("lib.needsNewer")}
      </span>
    );
  if (e.installed && !e.update)
    return (
      <span className={`${size} lib-done`} aria-label={t("lib.installedBtn")}>
        {t("lib.installedBtn")}
      </span>
    );
  return (
    <button
      className={`${size}${big ? " primary" : ""}`}
      disabled={busy}
      data-testid={`lib-install-${e.id}`}
      onClick={(ev) => {
        ev.stopPropagation();
        onInstall(e);
      }}
    >
      {e.update ? t("lib.update") : t("plugins.installBtn")}
    </button>
  );
}

function Thumb({ e }: { e: LibEntry }) {
  const src = usePicture(e, 0);
  return src ? (
    <img className="lib-thumb" src={src} alt="" />
  ) : (
    <span className="lib-thumb plain">
      <Icons.plugin />
    </span>
  );
}

function Card({ e, busy, onOpen, onInstall }: { e: LibEntry; busy: boolean; onOpen: (e: LibEntry) => void; onInstall: (e: LibEntry) => void }) {
  return (
    <article className="lib-card" data-testid={`lib-card-${e.id}`}>
      <button className="lib-card-open" onClick={() => onOpen(e)} aria-label={e.name}>
        <Thumb e={e} />
      </button>
      <div className="lib-card-body">
        <button className="lib-card-title" onClick={() => onOpen(e)}>
          <h3>{e.name}</h3>
          <span className="muted small">{e.author}</span>
        </button>
        <p>{e.summary}</p>
        <div className="lib-card-foot">
          <TierBadge tier={e.tier} />
          <span className="lib-tags">{e.tags.slice(0, 2).join(" · ")}</span>
          <Action e={e} busy={busy} onInstall={onInstall} />
        </div>
      </div>
    </article>
  );
}

function Featured({ e, busy, onOpen, onInstall }: { e: LibEntry; busy: boolean; onOpen: (e: LibEntry) => void; onInstall: (e: LibEntry) => void }) {
  const { t } = useLocale();
  const src = usePicture(e, 0);
  return (
    <section className="lib-feature" aria-label={t("lib.featured")} data-testid="lib-featured">
      {src && <img className="lib-feature-pic" src={src} alt="" />}
      <TierBadge tier={e.tier} />
      <button className="lib-feature-title" onClick={() => onOpen(e)}>
        <h3>{e.name}</h3>
      </button>
      <p>{e.description || e.summary}</p>
      <div>
        <Action e={e} busy={busy} onInstall={onInstall} big />
      </div>
    </section>
  );
}

/** What any plugin may do, in the app's words, with its own web addresses. */
export function CanDo({ hosts }: { hosts: string[] }) {
  const { t } = useLocale();
  return (
    <ul className="lib-can">
      <li>
        <Icons.build />
        <span>{t("lib.canModel")}</span>
      </li>
      <li>
        <Icons.file />
        <span>{t("lib.canFiles")}</span>
      </li>
      <li>
        <Icons.globe />
        <span>
          {hosts.length ? (
            <>
              {t("lib.canNet")}{" "}
              {hosts.map((h) => (
                <code key={h} className="lib-host">
                  {h}
                </code>
              ))}
            </>
          ) : (
            t("lib.noNet")
          )}
        </span>
      </li>
    </ul>
  );
}

function Page({ e, busy, onBack, onInstall, onRemove }: { e: LibEntry; busy: boolean; onBack: () => void; onInstall: (e: LibEntry) => void; onRemove?: (e: LibEntry) => void }) {
  const { t } = useLocale();
  const pics = [usePicture(e, 0), usePicture(e, 1), usePicture(e, 2)];
  const shown = pics.filter((p): p is string => !!p);
  return (
    <div className="lib-page" data-testid={`lib-page-${e.id}`}>
      <div className="lib-back">
        <button onClick={onBack}>{t("lib.back")}</button>
        {e.tags[0] && <span className="muted small">/ {e.tags[0]}</span>}
      </div>
      <div className="lib-page-head">
        <span className="lib-ico">
          <Icons.plugin />
        </span>
        <div>
          <h2>{e.name}</h2>
          <div className="muted">
            {t("lib.byVersion")
              .replace("{author}", () => e.author)
              .replace("{version}", () => e.version)}
            {e.tags.length ? ` · ${e.tags.join(", ")}` : ""}
          </div>
        </div>
        <div className="lib-page-act">
          <Action e={e} busy={busy} onInstall={onInstall} big />
          {e.installed && !e.builtin && onRemove && (
            <button className="btn ghost" onClick={() => onRemove(e)}>
              {t("plugins.remove")}
            </button>
          )}
        </div>
      </div>
      {shown.length > 0 && (
        <div className={`lib-gallery n${Math.min(shown.length, 3)}`}>
          {shown.slice(0, 3).map((s, i) => (
            <img key={i} src={s} alt="" />
          ))}
        </div>
      )}
      {e.description && <p className="lib-about">{e.description}</p>}
      {!e.fits && e.why && <p className="lib-why small">{e.why}</p>}
      <div className="lib-facts">
        <div className="lib-box">
          <h4>{t("lib.whoMade")}</h4>
          <TierBadge tier={e.tier} /> <span className="small">{t(`lib.tierNote.${e.tier}`)}</span>
        </div>
        <div className="lib-box">
          <h4>{t("lib.canDo")}</h4>
          <CanDo hosts={e.hosts} />
        </div>
      </div>
      {e.commands.length > 0 && (
        <div className="lib-box">
          <h4>{t("lib.adds")}</h4>
          <ul className="lib-cmds small">
            {e.commands.map((c) => (
              <li key={c}>{c}</li>
            ))}
          </ul>
        </div>
      )}
      {e.changes && (
        <div className="lib-box">
          <h4>{t("lib.changes").replace("{version}", () => e.version)}</h4>
          <p className="small">{e.changes}</p>
        </div>
      )}
    </div>
  );
}

/** The question before installing an unreviewed plugin, or an update that reaches more of the web. */
export function LibraryConfirm({ e, onAnswer }: { e: LibEntry; onAnswer: (yes: boolean) => void }) {
  const { t } = useLocale();
  const update = e.installed != null;
  return (
    <div className="lib-dim" onClick={() => onAnswer(false)}>
      <div className="lib-confirm" role="dialog" aria-label={t(update ? "lib.updateQ" : "lib.installQ").replace("{name}", () => e.name)} onClick={(ev) => ev.stopPropagation()}>
        <div className="lib-page-head">
          <span className="lib-ico">
            <Icons.plugin />
          </span>
          <div>
            <h2>{t(update ? "lib.updateQ" : "lib.installQ").replace("{name}", () => e.name)}</h2>
            <div className="muted small">
              {t("lib.byVersion")
                .replace("{author}", () => e.author)
                .replace("{version}", () => e.version)}
            </div>
          </div>
        </div>
        {e.tier === "community" && (
          <div className="lib-warn">
            <TierBadge tier={e.tier} /> <b>{t("lib.unread")}</b> {t("lib.unreadMore")}
          </div>
        )}
        {update && e.newHosts.length > 0 && (
          <div className="lib-warn">
            {t("lib.newHosts")}{" "}
            {e.newHosts.map((h) => (
              <code key={h} className="lib-host">
                {h}
              </code>
            ))}
          </div>
        )}
        <b>{t("lib.runsIn")}</b>
        <CanDo hosts={e.hosts} />
        <div className="lib-foot">
          <span className="lib-note">
            <Icons.shield />
            {t("lib.anyTime")}
          </span>
          <span className="grow" />
          <button className="btn" onClick={() => onAnswer(false)}>
            {t("lib.cancel")}
          </button>
          <button className="btn primary" data-testid="lib-confirm-yes" autoFocus onClick={() => onAnswer(true)}>
            {update ? t("lib.update") : t("plugins.installBtn")}
          </button>
        </div>
      </div>
    </div>
  );
}

/** Browse: search, who made it, topics; the featured plugin and the cards; or one plugin's page. */
export function LibraryBrowse({ lib, busy, onInstall, onRemove, onRetry }: { lib: Library | null; busy: boolean; onInstall: (e: LibEntry) => void; onRemove: (e: LibEntry) => void; onRetry: () => void }) {
  const { t } = useLocale();
  const [query, setQuery] = useState("");
  const [tier, setTier] = useState<Tier | null>(null);
  const [tags, setTags] = useState<string[]>([]);
  const [open, setOpen] = useState<string | null>(null);
  const all = lib?.plugins ?? [];
  const chips = useMemo(() => topTags(all), [all]);
  const shown = useMemo(() => filterEntries(all, { query, tier, tags }), [all, query, tier, tags]);
  if (!lib) return <div className="lib-empty muted">{t("lib.loading")}</div>;
  const page = open ? all.find((e) => e.id === open) : undefined;
  if (page) return <Page e={page} busy={busy} onBack={() => setOpen(null)} onInstall={onInstall} onRemove={onRemove} />;
  const plain = !query && !tier && !tags.length;
  const feature = plain ? featuredOf(all) : null;
  const rest = feature ? shown.filter((e) => e.id !== feature.id) : shown;
  const openEntry = (e: LibEntry) => setOpen(e.id);
  return (
    <>
      {(lib.offline || lib.error) && (
        <div className="lib-offline small" role="status">
          {all.length ? t("lib.offline") : t("lib.unreachable")}
          <button className="btn small ghost" onClick={onRetry}>
            {t("lib.retry")}
          </button>
          {!all.length && (
            <button className="btn small ghost" onClick={() => openLink("plugins")}>
              {t("lib.website")}
            </button>
          )}
        </div>
      )}
      <div className="lib-bar">
        <label className="lib-search">
          <Icons.search />
          <input value={query} onChange={(ev) => setQuery(ev.target.value)} placeholder={t("lib.search")} aria-label={t("lib.search")} data-testid="lib-search" />
        </label>
        <div className="lib-seg" role="group" aria-label={t("lib.whoMade")}>
          {[null, ...TIERS].map((x) => (
            <button key={x ?? "all"} className={tier === x ? "on" : ""} aria-pressed={tier === x} onClick={() => setTier(x)}>
              {x ? t(`lib.tier.${x}`) : t("lib.all")}
            </button>
          ))}
        </div>
        <div className="lib-chips">
          {chips.map((c) => {
            const on = tags.includes(c);
            return (
              <button key={c} className={`lib-chip${on ? " on" : ""}`} aria-pressed={on} onClick={() => setTags((v) => (on ? v.filter((x) => x !== c) : [...v, c]))}>
                {c}
              </button>
            );
          })}
        </div>
      </div>
      <div className="lib-grid" data-testid="lib-grid">
        {feature && <Featured e={feature} busy={busy} onOpen={openEntry} onInstall={onInstall} />}
        {rest.map((e) => (
          <Card key={e.id} e={e} busy={busy} onOpen={openEntry} onInstall={onInstall} />
        ))}
        {!rest.length && !feature && <div className="lib-empty muted">{t("lib.none")}</div>}
      </div>
    </>
  );
}
