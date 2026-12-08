// A window that floats over the app and is not modal: drag it by its title, drag its corner to resize it. Where it was left
// is kept. Used by the Dope Sheet and the Graph Editor (#412).

import { useRef, useState, type ReactNode } from "react";
import { useLocale } from "./locale";

type Box = { x: number; y: number; w: number; h: number };
const KEY = (id: string) => `sketchcraft.win.${id}`;
const MIN_W = 380;
const MIN_H = 200;

const clamp = (b: Box): Box => {
  const w = Math.max(MIN_W, Math.min(b.w, window.innerWidth - 8));
  const h = Math.max(MIN_H, Math.min(b.h, window.innerHeight - 8));
  return { w, h, x: Math.max(0, Math.min(b.x, window.innerWidth - 80)), y: Math.max(0, Math.min(b.y, window.innerHeight - 40)) };
};

function load(id: string, fallback: Box): Box {
  try {
    const v = JSON.parse(localStorage.getItem(KEY(id)) ?? "null") as Box | null;
    if (v && [v.x, v.y, v.w, v.h].every(Number.isFinite)) return clamp(v);
  } catch {
    /* no saved place */
  }
  return clamp(fallback);
}

export function FloatingWindow({ id, title, onClose, initial, children, testid }: { id: string; title: string; onClose: () => void; initial: Box; children: ReactNode; testid: string }) {
  const { t } = useLocale();
  const [box, setBox] = useState<Box>(() => load(id, initial));
  const boxRef = useRef(box);
  boxRef.current = box;
  const save = (b: Box) => {
    try {
      localStorage.setItem(KEY(id), JSON.stringify(b));
    } catch {
      /* private window */
    }
  };
  const drag = (mode: "move" | "size") => (e: React.PointerEvent) => {
    if ((e.target as HTMLElement).closest("button")) return;
    e.preventDefault();
    const el = e.currentTarget as HTMLElement;
    el.setPointerCapture(e.pointerId);
    const [x0, y0, b0] = [e.clientX, e.clientY, boxRef.current];
    const move = (m: PointerEvent) => {
      const [dx, dy] = [m.clientX - x0, m.clientY - y0];
      setBox(clamp(mode === "move" ? { ...b0, x: b0.x + dx, y: b0.y + dy } : { ...b0, w: b0.w + dx, h: b0.h + dy }));
    };
    const up = () => {
      el.removeEventListener("pointermove", move);
      el.removeEventListener("pointerup", up);
      el.removeEventListener("pointercancel", up);
      save(boxRef.current);
    };
    el.addEventListener("pointermove", move);
    el.addEventListener("pointerup", up);
    el.addEventListener("pointercancel", up);
  };
  return (
    <div className="float-win" role="dialog" aria-label={title} data-testid={testid} style={{ left: box.x, top: box.y, width: box.w, height: box.h }}>
      <div className="fw-title" data-testid={`${testid}-title`} onPointerDown={drag("move")}>
        <b>{title}</b>
        <button className="fw-close" data-testid={`${testid}-close`} aria-label={t("cut.close")} title={t("cut.close")} onClick={onClose}>
          ×
        </button>
      </div>
      <div className="fw-body">{children}</div>
      <div className="fw-size" data-testid={`${testid}-size`} aria-hidden="true" onPointerDown={drag("size")} />
    </div>
  );
}
