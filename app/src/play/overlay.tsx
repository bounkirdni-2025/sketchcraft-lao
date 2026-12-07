// Play mode (#413): what is drawn over the view while it plays: a dot to aim with, how to get around, a trigger's
// message, and a way out for the mouse (the keyboard's is Esc).
import { useLocale } from "../locale";
import type { PlayHud } from "./session";

/** the download that offers Play (its id is its name, `Play mode`, as the engine makes it) */
export const PLAY_PLUGIN = "play-mode";

export function PlayOverlay({ hud, onLeave }: { hud: PlayHud; onLeave: () => void }) {
  const { t } = useLocale();
  return (
    <div className="play-overlay" data-play-mode={hud.mode} data-play-locked={hud.locked ? "1" : "0"}>
      <div className="play-dot" />
      {hud.message && (
        <div className="play-message" role="status">
          {hud.message}
        </div>
      )}
      <div className="play-hint">
        {t(hud.mode === "fly" ? "play.hintFly" : "play.hint")}
        {!hud.locked ? ` ${t("play.drag")}` : ""}
      </div>
      <button className="play-hud play-leave" onClick={onLeave}>
        {t("play.leave")}
      </button>
    </div>
  );
}
