// The tag of the selected groups and components, as one picker: choosing a tag applies it at once (one Undo), and
// "New tag…" asks for a name, which makes the tag and applies it (#602; it was a list, a box and a Set button).
import { useState } from "react";
import type { Scene } from "./engine";
import type { Run } from "./panelkit";
import { useLocale } from "./locale";

const MIXED = "__mixed";
const NEW = "__new";

export function TagSelect({ scene, ids, tags, run, className, testId }: {
  scene: Scene;
  /** the groups and components to tag */
  ids: number[];
  /** each one's tag ("" for none) */
  tags: string[];
  run: Run;
  className?: string;
  testId?: string;
}) {
  const { t } = useLocale();
  const [naming, setNaming] = useState(false);
  const [name, setName] = useState("");
  const tag = tags.length && tags.every((x) => x === tags[0]) ? tags[0] : null;
  const apply = (to: string) => void run({ cmd: "tag", ids, tag: to || null });
  if (naming)
    return (
      <input
        className={className}
        data-testid={testId && `${testId}-new`}
        aria-label={t("entity.newTag")}
        placeholder={t("entity.tagPlaceholder")}
        autoFocus
        value={name}
        onChange={(e) => setName(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter" && name.trim()) apply(name.trim());
          if (e.key === "Enter" || e.key === "Escape") {
            setNaming(false);
            setName("");
          }
        }}
        onBlur={() => {
          setNaming(false);
          setName("");
        }}
      />
    );
  return (
    <select
      className={className}
      data-testid={testId}
      aria-label={t("cb.tag")}
      value={tag ?? MIXED}
      onChange={(e) => {
        const v = e.target.value;
        if (v === NEW) setNaming(true);
        else if (v !== MIXED) apply(v);
      }}
    >
      {tag == null && <option value={MIXED}>{t("cb.mixed")}</option>}
      <option value="">{t("cb.none")}</option>
      {Object.keys(scene.tags).map((x) => (
        <option key={x} value={x}>
          {x}
        </option>
      ))}
      <option value={NEW}>{t("entity.newTag")}</option>
    </select>
  );
}
