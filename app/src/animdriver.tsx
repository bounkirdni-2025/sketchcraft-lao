// The part of the animation that is always running while it is on screen (#412): it turns the playhead into
// `anim_show` requests (the model drawn posed, nothing edited, nothing on the undo list), plays and loops, handles the
// animation keys (S, Shift+W/E/R, Delete) and puts the model back when it goes away. No picture of its own: the Time
// slider, the Channel Box and the Dope Sheet and Graph Editor windows are its faces (animstore.ts is what they share).

import { useCallback, useEffect, useRef } from "react";
import { exec, type Reply, type Scene } from "./engine";
import { useLocale } from "./locale";
import { isTypingTarget } from "./keymap";
import type { Sel } from "./selection";
import { animRange, hasKeys, snap, toFrame, type AnimData } from "./anim";
import { animActions, animState, setAnim } from "./animstore";
import { deleteKeysAt, setKeys, type KeyKind, KIND_CHANNELS } from "./animops";

type Run = (cmd: Record<string, unknown>) => Promise<Reply>;

/** the range played: the animation's own, else (nothing keyed yet) the Time slider's extent */
export function playRange(anim: AnimData | null | undefined, viewStart: number | null, viewEnd: number | null): [number, number] {
  const fps = Math.max(1, anim?.fps ?? 24);
  if (hasKeys(anim) || anim?.start != null || anim?.end != null) return animRange(anim);
  return [(viewStart ?? 0) / fps, Math.max((viewEnd ?? 96) / fps, 1 / fps)];
}

export function AnimDriver({ scene, run, refresh, sel, onToast, keys }: { scene: Scene; run: Run; refresh: () => Promise<void>; sel: Sel; onToast: (t: string, bad?: boolean) => void; /** the animation keys (S ...) work: the Animate workspace is up */ keys: boolean }) {
  const { t } = useLocale();
  const anim = scene.anim ?? null;
  const fps = anim?.fps ?? 24;
  const live = useRef({ scene, sel, fps, anim, t, run, onToast });
  live.current = { scene, sel, fps, anim, t, run, onToast };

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

  // the model was already posed (a reload, another window): the playhead starts where it is shown
  useEffect(() => {
    if (scene.anim_at != null && !animState().playing) setAnim({ time: scene.anim_at });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const raf = useRef(0);
  animActions.goto = (at, keepPlaying = false) => {
    const f = live.current.fps;
    const v = Math.max(0, snap(at, f));
    setAnim(keepPlaying ? { time: v } : { time: v, playing: false });
    showAt(v);
  };
  animActions.stop = () => {
    cancelAnimationFrame(raf.current);
    const [rs] = playRange(live.current.anim, animState().viewStart, animState().viewEnd);
    setAnim({ playing: false, time: rs });
    showAt(null);
  };

  // closing it all puts the model back
  useEffect(
    () => () => {
      cancelAnimationFrame(raf.current);
      setAnim({ playing: false });
      void exec({ cmd: "anim_show", time: null }).then(() => refreshRef.current());
    },
    [],
  );

  // play: ticks from the clock; loops or stops at the end of the range (the other end, backwards)
  const playing = useAnimPlaying();
  useEffect(() => {
    if (!playing.on) return;
    const [rs, re] = playRange(live.current.anim, animState().viewStart, animState().viewEnd);
    const back = playing.reverse;
    const from = animState().time;
    // start from the playhead, or the start of the way (the end, backwards) when it is at the end already
    let t0 = performance.now() - (back ? (from > re - 1e-9 || from <= rs ? 0 : (re - from) * 1000) : from >= re - 1e-9 || from < rs ? 0 : (from - rs) * 1000);
    const tick = () => {
      const run = (performance.now() - t0) / 1000;
      let at = back ? re - run : rs + run;
      if (back ? at <= rs : at >= re) {
        if (animState().loop) {
          t0 = performance.now();
          at = back ? re : rs;
        } else {
          const end = back ? rs : re;
          setAnim({ time: end, playing: false });
          showAt(end);
          return;
        }
      }
      setAnim({ time: at });
      showAt(at);
      raf.current = requestAnimationFrame(tick);
    };
    raf.current = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf.current);
  }, [playing.on, playing.reverse, showAt]);

  // ---- the keys: S sets a key (it is the Scale tool's key everywhere else), Shift+W/E/R key one kind of channel, Delete removes the picked key
  useEffect(() => {
    if (!keys) return;
    const key = async (kind: KeyKind) => {
      const L = live.current;
      const ids = [...L.sel.groups, ...L.sel.instances];
      if (!ids.length) return L.onToast(L.t("anim.pick"), true);
      const at = snap(animState().time, L.fps);
      const r = await setKeys(L.run, ids, at, L.fps, KIND_CHANNELS[kind]);
      if (r.ok) L.onToast(L.t("anim.keyed").replace("{n}", () => String(ids.length)).replace("{f}", () => String(toFrame(at, L.fps))));
    };
    const h = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey || isTypingTarget(e.target)) return;
      const k = e.key.toLowerCase();
      const kind: KeyKind | null = k === "s" && !e.shiftKey ? "all" : e.shiftKey && k === "w" ? "translate" : e.shiftKey && k === "e" ? "rotate" : e.shiftKey && k === "r" ? "scale" : null;
      if (kind) {
        e.preventDefault();
        e.stopImmediatePropagation();
        void key(kind);
      } else if ((e.key === "Delete" || e.key === "Backspace") && animState().picked) {
        e.preventDefault();
        e.stopImmediatePropagation();
        const p = animState().picked!;
        void deleteKeysAt(live.current.run, [Number(p.id)], p.t, p.ch ? [p.ch] : null).then(() => setAnim({ picked: null }));
      }
    };
    window.addEventListener("keydown", h, true);
    return () => window.removeEventListener("keydown", h, true);
  }, [keys]);

  return null;
}

import { useAnimPick } from "./animstore";
function useAnimPlaying() {
  const on = useAnimPick((s) => s.playing);
  const reverse = useAnimPick((s) => s.reverse);
  return { on, reverse };
}
