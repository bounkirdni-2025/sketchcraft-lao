// The dope sheet (#412): object keyframes under the Previz timeline. A time ruler and playhead, play / stop / loop, the
// frame rate and range, Set Key (S) on the picked groups and components, one row per animated object with its keys.
//
// The engine holds the keys (core/src/anim.rs) and works out every pose. Scrubbing and playing only ask it to *show*
// the model posed at a time (`anim_show`): nothing is edited, nothing goes on the undo list, and Stop (or closing the
// panel, or any edit to the model) puts the model back as it was. Like the flipbook bar, this is app code: the Animation
// timeline plugin turns it on, and a model that already has keys shows it without the plugin.

import { pickSave } from "./files";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { exec, type Reply, type Scene } from "./engine";
import { useLocale } from "./locale";
import { isTypingTarget } from "./keymap";
import type { Sel } from "./selection";
import {
  CHANNEL_GROUPS,
  CHANNELS,
  EASES,
  INTERPS,
  animRange,
  keyAt,
  keyTimes,
  neighbourKey,
  rest,
  sameTime,
  snap,
  tickEvery,
  timeAt,
  toFrame,
  type AnimData,
  type AnimKey,
  type ChannelId,
  type Ease,
  type Interp,
} from "./anim";

type Run = (cmd: Record<string, unknown>) => Promise<Reply>;
type Picked = { id: string; ch: ChannelId | null; t: number };

/** a number as it is shown in a box: no long tails */
const show3 = (v: number) => String(Math.round(v * 1000) / 1000);

export function DopeSheet({ scene, run, refresh, sel, onToast }: { scene: Scene; run: Run; refresh: () => Promise<void>; sel: Sel; onToast: (t: string, bad?: boolean) => void }) {
  const { t } = useLocale();
  const anim = scene.anim ?? null;
  const fps = anim?.fps ?? 24;
  const [rs, re] = animRange(anim);
  const span = Math.max(re, 1);
  const [time, setTime] = useState(scene.anim_at ?? rs);
  const [playing, setPlaying] = useState(false);
  const [loop, setLoop] = useState(true);
  const [graph, setGraph] = useState(false);
  const [busy, setBusy] = useState(false);
  const [picked, setPicked] = useState<Picked | null>(null);
  const [open, setOpen] = useState<Record<string, boolean>>({});
  const lane = useRef<HTMLDivElement>(null);
  const raf = useRef(0);
  const timeRef = useRef(time);
  timeRef.current = time;

  // ---- showing a pose (display only), one request at a time, the latest wins
  const inflight = useRef(false);
  const want = useRef<number | null | undefined>(undefined);
  const refreshRef = useRef(refresh);
  refreshRef.current = refresh;
  const showAt = useCallback((at: number | null) => {
    want.current = at;
    if (inflight.current) return;
    inflight.current = true;
    void (async () => {
      try {
        while (want.current !== undefined) {
          const w = want.current;
          want.current = undefined;
          await exec({ cmd: "anim_show", time: w });
          await refreshRef.current();
        }
      } finally {
        inflight.current = false;
      }
    })();
  }, []);

  // closing the panel puts the model back
  useEffect(
    () => () => {
      cancelAnimationFrame(raf.current);
      void exec({ cmd: "anim_show", time: null }).then(() => refreshRef.current());
    },
    [],
  );

  // play: ticks from the clock, loops or stops at the end of the range
  useEffect(() => {
    if (!playing) return;
    let t0 = performance.now() - (timeRef.current >= re - 1e-6 || timeRef.current < rs ? 0 : (timeRef.current - rs) * 1000);
    const tick = () => {
      let at = rs + (performance.now() - t0) / 1000;
      if (at >= re) {
        if (loop) {
          t0 = performance.now();
          at = rs;
        } else {
          setTime(re);
          showAt(re);
          setPlaying(false);
          return;
        }
      }
      setTime(at);
      showAt(at);
      raf.current = requestAnimationFrame(tick);
    };
    raf.current = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf.current);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [playing, loop, rs, re]);

  const stop = () => {
    setPlaying(false);
    setTime(rs);
    showAt(null);
  };
  const goto = (at: number, keepPlaying = false) => {
    const v = Math.max(0, snap(at, fps));
    if (!keepPlaying) setPlaying(false);
    setTime(v);
    showAt(v);
  };
  const scrub = (e: React.PointerEvent<HTMLDivElement>) => {
    const r = lane.current?.getBoundingClientRect();
    if (r) goto(timeAt(e.clientX - r.left, r.width, span, fps));
  };

  // ---- names of the objects with keys
  const nameOf = useMemo(() => {
    const m = new Map<string, string>();
    for (const g of scene.groups) m.set(String(g.id), g.name);
    for (const i of scene.instances) m.set(String(i.id), i.name);
    return m;
  }, [scene.groups, scene.instances]);
  const ids = Object.keys(anim?.tracks ?? {});
  const picks = [...sel.groups, ...sel.instances];

  // ---- Set Key: the picked objects, every channel as the animation has it at the playhead
  const setKey = async () => {
    if (!picks.length) return onToast(t("anim.pick"), true);
    const at = snap(timeRef.current, fps);
    const r = await run({ cmd: "anim_key", ids: picks, time: at });
    if (r.ok) onToast(t("anim.keyed").replace("{n}", () => String(picks.length)).replace("{f}", () => String(toFrame(at, fps))));
  };
  const setKeyRef = useRef(setKey);
  setKeyRef.current = setKey;

  const remove = async (p: Picked) => {
    await run({ cmd: "anim_clear", ids: [Number(p.id)], ...(p.ch ? { channels: [p.ch] } : {}), time: p.t });
    setPicked(null);
  };
  const removeRef = useRef(remove);
  removeRef.current = remove;
  const pickedRef = useRef(picked);
  pickedRef.current = picked;

  // S sets a key while the sheet is open (it is the Scale tool's key everywhere else); Delete removes the picked key
  // (and is kept from deleting the model's selection too)
  useEffect(() => {
    const h = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey || isTypingTarget(e.target)) return;
      if (e.key.toLowerCase() === "s" && !e.shiftKey) {
        e.preventDefault();
        e.stopImmediatePropagation();
        void setKeyRef.current();
      } else if ((e.key === "Delete" || e.key === "Backspace") && pickedRef.current) {
        e.preventDefault();
        e.stopImmediatePropagation();
        void removeRef.current(pickedRef.current);
      }
    };
    window.addEventListener("keydown", h, true);
    return () => window.removeEventListener("keydown", h, true);
  }, []);

  // ---- moving a key (or all of an object's keys at one time) to another frame
  const move = async (p: Picked, to: number) => {
    const id = Number(p.id);
    const track = anim?.tracks[p.id];
    if (!track || sameTime(p.t, to) || to < 0) return;
    const chans = p.ch ? [p.ch] : CHANNELS.filter((c) => keyAt(track, c, p.t));
    const b = await exec({ cmd: "begin_batch" });
    for (const c of chans) {
      const k = keyAt(track, c, p.t);
      if (!k) continue;
      await exec({ cmd: "anim_clear", ids: [id], channels: [c], time: p.t });
      await exec({ cmd: "anim_key", ids: [id], time: to, values: { [c]: k.v }, interp: k.interp, ease: k.ease ?? "none" });
    }
    if (b.ok) await exec(typeof b.batch === "number" ? { cmd: "end_batch", id: b.batch } : { cmd: "end_batch" });
    setPicked({ ...p, t: to });
    await refresh();
  };
  const dragFrom = useRef<{ x: number; p: Picked } | null>(null);

  // ---- the animation as a picture file: the engine renders every frame of the range, posed (the model is not touched)
  const exportAnim = async () => {
    const path = await pickSave(`${t("anim.file")}.gif`, "gif", "GIF");
    if (!path) return;
    setBusy(true);
    try {
      const r = await run({ cmd: "anim_export", path });
      if (r.ok) onToast(t("anim.exported").replace("{n}", () => String(r.frames)).replace("{file}", () => String(path.split("/").pop() ?? path)));
    } finally {
      setBusy(false);
    }
  };

  // ---- the picked object's values at the playhead (a channel box): type one and press Enter to key it
  const one = picks.length === 1 ? String(picks[0]) : null;
  const [vals, setVals] = useState<Record<ChannelId, number>>(() => Object.fromEntries(CHANNELS.map((c) => [c, rest(c)])) as Record<ChannelId, number>);
  const [typed, setTyped] = useState<Partial<Record<ChannelId, string>>>({});
  useEffect(() => {
    if (!one) return;
    let live = true;
    // what was typed belongs to the last time and object: let go of it now, not when the answer comes (a late answer
    // must not wipe what is being typed)
    setTyped({});
    void exec({ cmd: "anim_eval", time: snap(time, fps), ids: [Number(one)] }).then((r) => {
      if (!live || !r.ok) return;
      const p = (r.poses as { position: number[]; rotation: number[]; scale: number[]; visible: boolean }[])[0];
      const v = p
        ? { px: p.position[0], py: p.position[1], pz: p.position[2], rx: p.rotation[0], ry: p.rotation[1], rz: p.rotation[2], sx: p.scale[0], sy: p.scale[1], sz: p.scale[2], vis: p.visible ? 1 : 0 }
        : Object.fromEntries(CHANNELS.map((c) => [c, rest(c)]));
      setVals(v as Record<ChannelId, number>);
    });
    return () => {
      live = false;
    };
  }, [one, time, fps, anim]);
  const commit = async (c: ChannelId) => {
    const text = typed[c];
    if (text === undefined || !one) return;
    const v = Number(text);
    setTyped((x) => ({ ...x, [c]: undefined }));
    if (!isFinite(v) || text.trim() === "" || v === vals[c]) return;
    await run({ cmd: "anim_key", ids: [Number(one)], time: snap(time, fps), values: { [c]: v } });
  };

  const pct = (x: number) => `${Math.min(100, Math.max(0, (x / span) * 100))}%`;
  const ticks = useMemo(() => {
    const every = tickEvery(span);
    return Array.from({ length: Math.floor(span / every) + 1 }, (_, i) => i * every);
  }, [span]);
  const shownAt = scene.anim_at;
  const pickedKey: AnimKey | undefined = picked && picked.ch ? keyAt(anim?.tracks[picked.id], picked.ch, picked.t) : undefined;
  const channelName = (c: ChannelId) => c.toUpperCase().replace("VIS", t("anim.vis"));

  return (
    <div className="dopesheet" data-testid="anim-sheet" role="group" aria-label={t("anim.aria")}>
      <div className="ds-head">
        <b>{t("anim.title")}</b>
        <button data-testid="anim-play" className="tl-play" onClick={() => setPlaying((p) => !p)} aria-label={playing ? t("timeline.pause") : t("timeline.play")} title={playing ? t("timeline.pause") : t("timeline.play")}>
          {playing ? "❚❚" : "▶"}
        </button>
        <button data-testid="anim-stop" className="tl-play" onClick={stop} aria-label={t("anim.stop")} title={t("anim.stop")}>
          ■
        </button>
        <label className="check">
          <input data-testid="anim-loop" type="checkbox" checked={loop} onChange={(e) => setLoop(e.target.checked)} />
          {t("anim.loop")}
        </label>
        <button onClick={() => { const n = neighbourKey(anim, ids, timeRef.current, -1); if (n != null) goto(n); }} disabled={!ids.length} aria-label={t("anim.prevKey")} title={t("anim.prevKey")} data-testid="anim-prev-key">
          ◂◆
        </button>
        <span className="tl-time" data-testid="anim-time">
          {t("anim.frame")} {toFrame(time, fps)} · {time.toFixed(2)}s
        </span>
        <button onClick={() => { const n = neighbourKey(anim, ids, timeRef.current, 1); if (n != null) goto(n); }} disabled={!ids.length} aria-label={t("anim.nextKey")} title={t("anim.nextKey")} data-testid="anim-next-key">
          ◆▸
        </button>
        <span className="sep" />
        <label>
          {t("anim.fps")}
          <input
            data-testid="anim-fps"
            className="num"
            type="number"
            min={1}
            max={120}
            value={fps}
            onChange={(e) => Number(e.target.value) >= 1 && Number(e.target.value) <= 120 && void run({ cmd: "anim_range", fps: Number(e.target.value) })}
          />
        </label>
        <label>
          {t("anim.start")}
          <input data-testid="anim-start" className="num" type="number" min={0} step={1} value={toFrame(rs, fps)} onChange={(e) => Number(e.target.value) >= 0 && void run({ cmd: "anim_range", start: Number(e.target.value) / fps })} />
        </label>
        <label>
          {t("anim.end")}
          <input data-testid="anim-end" className="num" type="number" min={1} step={1} value={toFrame(re, fps)} onChange={(e) => Number(e.target.value) >= 1 && void run({ cmd: "anim_range", end: Number(e.target.value) / fps })} />
        </label>
        <span style={{ flex: 1 }} />
        <button data-testid="anim-graph-toggle" className={graph ? "on" : ""} aria-pressed={graph} onClick={() => setGraph((g) => !g)} title={t("anim.graph.tip")}>
          {t("anim.graph")}
        </button>
        <button data-testid="anim-export" disabled={busy || ids.length === 0} onClick={() => void exportAnim()} title={t("anim.export.tip")}>
          {busy ? t("anim.exporting") : t("anim.export")}
        </button>
        <button data-testid="anim-setkey" className="on" onClick={() => void setKey()} title={t("anim.setKey.tip")}>
          {t("anim.setKey")} (S)
        </button>
      </div>

      {shownAt != null && (
        <div className="ds-note muted small" data-testid="anim-shown">
          {t("anim.shown").replace("{t}", () => shownAt.toFixed(2))}
        </div>
      )}

      {graph && <GraphView anim={anim} picked={picked} setPicked={setPicked} pickIds={picks} time={time} span={span} run={run} goto={goto} nameOf={nameOf} />}

      {!graph && <div className="ds-body">
        <div className="ds-labels">
          <div className="ds-corner" />
          {ids.map((id) => (
            <div key={id}>
              <button className={`ds-name ${picks.includes(Number(id)) ? "sel" : ""}`} data-testid={`anim-row-${id}`} onClick={() => setOpen((o) => ({ ...o, [id]: !o[id] }))} aria-expanded={!!open[id]} title={t("anim.expand")}>
                {open[id] ? "▾" : "▸"} {nameOf.get(id) ?? t("anim.gone")}
              </button>
              {open[id] && CHANNELS.filter((c) => anim?.tracks[id]?.channels[c]?.length).map((c) => (
                <div key={c} className="ds-chan">{channelName(c)}</div>
              ))}
            </div>
          ))}
        </div>
        <div className="ds-lane" ref={lane}>
          <div className="ds-ruler" data-testid="anim-ruler" title={t("anim.scrub")} onPointerDown={(e) => (e.currentTarget.setPointerCapture(e.pointerId), scrub(e))} onPointerMove={(e) => e.buttons & 1 && scrub(e)}>
            {ticks.map((s) => (
              <span key={s} style={{ left: pct(s) }}>{Number.isInteger(s) ? `${s}s` : `${s}`}</span>
            ))}
          </div>
          <div className="ds-range" style={{ left: pct(rs), width: `calc(${pct(re)} - ${pct(rs)})` }} />
          {ids.length === 0 && <div className="ds-empty muted small">{t("anim.empty")}</div>}
          {ids.map((id) => {
            const track = anim!.tracks[id];
            return (
              <div key={id}>
                <div className="ds-row" onPointerDown={(e) => e.target === e.currentTarget && (e.currentTarget.setPointerCapture(e.pointerId), scrub(e as unknown as React.PointerEvent<HTMLDivElement>))}>
                  {keyTimes(track).map((kt) => (
                    <KeyDot key={kt} id={id} ch={null} t={kt} left={pct(kt)} on={picked?.id === id && picked.ch === null && sameTime(picked.t, kt)} setPicked={setPicked} dragFrom={dragFrom} lane={lane} span={span} fps={fps} move={move} goto={goto} />
                  ))}
                </div>
                {open[id] && CHANNELS.filter((c) => track.channels[c]?.length).map((c) => (
                  <div key={c} className="ds-row chan">
                    {track.channels[c]!.map((k) => (
                      <KeyDot key={k.t} id={id} ch={c} t={k.t} left={pct(k.t)} on={picked?.id === id && picked.ch === c && sameTime(picked.t, k.t)} setPicked={setPicked} dragFrom={dragFrom} lane={lane} span={span} fps={fps} move={move} goto={goto} stepped={k.interp === "stepped"} />
                    ))}
                  </div>
                ))}
              </div>
            );
          })}
          <div className="ds-head-line" data-testid="anim-playhead" style={{ left: pct(time) }} />
        </div>
      </div>}

      {picked && (
        <div className="ds-inspect" data-testid="anim-key-inspector">
          <b>{nameOf.get(picked.id) ?? t("anim.gone")}</b>
          {picked.ch && <span>{channelName(picked.ch)}</span>}
          <label>
            {t("anim.frame")}
            <input className="num" type="number" min={0} step={1} defaultValue={toFrame(picked.t, fps)} key={`f${picked.id}${picked.ch}${picked.t}`} onKeyDown={(e) => e.key === "Enter" && (e.target as HTMLInputElement).blur()} onBlur={(e) => Number(e.target.value) >= 0 && void move(picked, snap(Number(e.target.value) / fps, fps))} />
          </label>
          {pickedKey && picked.ch && (
            <>
              <label>
                {t("anim.key.value")}
                <input className="num" type="number" step="any" defaultValue={show3(pickedKey.v)} key={`v${picked.id}${picked.ch}${picked.t}${pickedKey.v}`} onKeyDown={(e) => e.key === "Enter" && (e.target as HTMLInputElement).blur()} onBlur={(e) => e.target.value.trim() !== "" && isFinite(Number(e.target.value)) && Number(e.target.value) !== pickedKey.v && void run({ cmd: "anim_key", ids: [Number(picked.id)], time: picked.t, values: { [picked.ch!]: Number(e.target.value) } })} />
              </label>
              <label>
                {t("anim.key.interp")}
                <select data-testid="anim-interp" value={pickedKey.interp} disabled={picked.ch === "vis"} onChange={(e) => void run({ cmd: "anim_key", ids: [Number(picked.id)], time: picked.t, values: { [picked.ch!]: pickedKey.v }, interp: e.target.value as Interp })}>
                  {INTERPS.map((i) => (
                    <option key={i} value={i}>{t(`anim.interp.${i}`)}</option>
                  ))}
                </select>
              </label>
              <label>
                {t("anim.key.ease")}
                <select data-testid="anim-ease" value={pickedKey.ease ?? "none"} disabled={picked.ch === "vis"} onChange={(e) => void run({ cmd: "anim_key", ids: [Number(picked.id)], time: picked.t, values: { [picked.ch!]: pickedKey.v }, ease: e.target.value as Ease })}>
                  {EASES.map((i) => (
                    <option key={i} value={i}>{t(`anim.ease.${i}`)}</option>
                  ))}
                </select>
              </label>
            </>
          )}
          <span style={{ flex: 1 }} />
          <button data-testid="anim-delete-key" onClick={() => void remove(picked)}>{t("menu.delete")}</button>
        </div>
      )}

      {one && (
        <div className="ds-values" data-testid="anim-values">
          <b>{nameOf.get(one) ?? ""}</b>
          <span className="muted small">{t("anim.values")}</span>
          {CHANNEL_GROUPS.map((g) => (
            <span key={g.id} className="ds-group">
              <span className="muted small">{t(g.label)}</span>
              {g.channels.map((c) =>
                c === "vis" ? (
                  <input key={c} type="checkbox" data-testid="anim-val-vis" checked={vals.vis >= 0.5} onChange={(e) => void run({ cmd: "anim_key", ids: [Number(one)], time: snap(time, fps), values: { vis: e.target.checked ? 1 : 0 } })} aria-label={t("anim.vis")} />
                ) : (
                  <input
                    key={c}
                    data-testid={`anim-val-${c}`}
                    className="num"
                    type="number"
                    step="any"
                    aria-label={`${t(g.label)} ${c.slice(1).toUpperCase()}`}
                    value={typed[c] ?? show3(vals[c])}
                    onChange={(e) => setTyped((x) => ({ ...x, [c]: e.target.value }))}
                    onBlur={() => void commit(c)}
                    onKeyDown={(e) => e.key === "Enter" && (e.target as HTMLInputElement).blur()}
                  />
                ),
              )}
            </span>
          ))}
        </div>
      )}
    </div>
  );
}

function KeyDot({
  id,
  ch,
  t,
  left,
  on,
  setPicked,
  dragFrom,
  lane,
  span,
  fps,
  move,
  goto,
  stepped = false,
}: {
  id: string;
  ch: ChannelId | null;
  t: number;
  left: string;
  on: boolean;
  setPicked: (p: Picked | null) => void;
  dragFrom: React.MutableRefObject<{ x: number; p: Picked } | null>;
  lane: React.RefObject<HTMLDivElement | null>;
  span: number;
  fps: number;
  move: (p: Picked, to: number) => Promise<void>;
  goto: (t: number) => void;
  stepped?: boolean;
}) {
  const p: Picked = { id, ch, t };
  return (
    <button
      className={`ds-key ${on ? "on" : ""} ${stepped ? "stepped" : ""}`}
      data-testid="ds-key"
      data-id={id}
      data-ch={ch ?? ""}
      data-t={t}
      style={{ left }}
      aria-label={`${ch ?? ""} ${toFrame(t, fps)}`}
      onPointerDown={(e) => {
        e.stopPropagation();
        e.currentTarget.setPointerCapture(e.pointerId);
        dragFrom.current = { x: e.clientX, p };
        setPicked(p);
        goto(t);
      }}
      onPointerUp={(e) => {
        const d = dragFrom.current;
        dragFrom.current = null;
        const w = lane.current?.getBoundingClientRect().width ?? 0;
        if (!d || !w) return;
        const to = snap(Math.max(0, t + ((e.clientX - d.x) / w) * span), fps);
        if (Math.abs(e.clientX - d.x) > 3 && !sameTime(to, t)) void move(p, to);
      }}
    />
  );
}

/**
 * The graph editor: one channel's curve of one object, as the engine works it out (`anim_curve`, so this draws what
 * the model does and works out nothing itself), with its keys on it. Clicking a key picks it (the inspector below
 * changes its value, curve and ease); clicking the graph moves the playhead.
 */
function GraphView({ anim, picked, setPicked, pickIds, time, span, run, goto, nameOf }: { anim: AnimData | null; picked: Picked | null; setPicked: (p: Picked | null) => void; pickIds: number[]; time: number; span: number; run: Run; goto: (t: number) => void; nameOf: Map<string, string> }) {
  const { t } = useLocale();
  const ids = Object.keys(anim?.tracks ?? {});
  const id = picked?.id ?? ids.find((i) => pickIds.includes(Number(i))) ?? ids[0];
  const have = id ? CHANNELS.filter((c) => anim?.tracks[id]?.channels[c]?.length) : [];
  const [chosen, setChosen] = useState<ChannelId | null>(null);
  const ch = (picked?.ch && have.includes(picked.ch) ? picked.ch : chosen && have.includes(chosen) ? chosen : have[0]) as ChannelId | undefined;
  const [curve, setCurve] = useState<number[]>([]);
  const keys = id && ch ? anim?.tracks[id]?.channels[ch] ?? [] : [];
  const sig = JSON.stringify([id, ch, keys, span]);
  useEffect(() => {
    let live = true;
    if (!id || !ch) return setCurve([]);
    void run({ cmd: "anim_curve", id: Number(id), channels: [ch], from: 0, to: span, samples: 240 }).then((r) => {
      if (live && r.ok) setCurve(((r.curves as Record<string, number[]>)[ch] ?? []) as number[]);
    });
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sig]);
  const W = 1000;
  const H = 160;
  const vs = [...curve, ...keys.map((k) => k.v)];
  let lo = Math.min(...vs, 0);
  let hi = Math.max(...vs, ch === "vis" ? 1 : 0.0001);
  if (hi - lo < 1e-6) hi = lo + 1;
  const pad = (hi - lo) * 0.1;
  lo -= pad;
  hi += pad;
  const X = (s: number) => (s / span) * W;
  const Y = (v: number) => H - ((v - lo) / (hi - lo)) * H;
  const d = curve.map((v, i) => `${i ? "L" : "M"}${X((i / Math.max(1, curve.length - 1)) * span).toFixed(1)},${Y(v).toFixed(1)}`).join("");
  return (
    <div className="ds-graph" data-testid="anim-graph">
      <div className="ds-graph-bar">
        <b>{id ? nameOf.get(id) ?? t("anim.gone") : ""}</b>
        {have.map((c) => (
          <button key={c} className={c === ch ? "on" : ""} data-testid={`anim-graph-ch-${c}`} onClick={() => setChosen(c)}>
            {c.toUpperCase().replace("VIS", t("anim.vis"))}
          </button>
        ))}
        <span className="muted small">{ch ? `${show3(lo + pad)} .. ${show3(hi - pad)}` : t("anim.empty")}</span>
      </div>
      <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" onPointerDown={(e) => {
        const b = e.currentTarget.getBoundingClientRect();
        goto(Math.max(0, ((e.clientX - b.left) / b.width) * span));
      }}>
        <line x1={0} x2={W} y1={Y(0)} y2={Y(0)} className="zero" />
        {d && <path d={d} data-testid="anim-graph-curve" vectorEffect="non-scaling-stroke" />}
        <line x1={X(time)} x2={X(time)} y1={0} y2={H} className="head" vectorEffect="non-scaling-stroke" />
        {id && ch && keys.map((k) => (
          <circle
            key={k.t}
            data-testid="anim-graph-key"
            data-t={k.t}
            className={picked && picked.id === id && picked.ch === ch && sameTime(picked.t, k.t) ? "on" : ""}
            cx={X(k.t)}
            cy={Y(k.v)}
            r={6}
            onPointerDown={(e) => {
              e.stopPropagation();
              setPicked({ id, ch, t: k.t });
              goto(k.t);
            }}
          />
        ))}
      </svg>
    </div>
  );
}
