import { useRef, type ReactNode } from "react";
import type { Mode } from "@omnis/core";
import { chordParts, slotLabel } from "@omnis/ui";

export function Toggle({ text, on, set, disabled }: { text: ReactNode; on: boolean; set: (value: boolean) => void; disabled?: boolean }) {
  return (
    <button role="switch" className="toggle" aria-checked={on} disabled={disabled} onClick={() => set(!on)}>
      <span>{text}</span>
      <i />
    </button>
  );
}

// One of a few, side by side
export function Segments<T extends string | number>({
  label,
  value,
  options,
  set,
}: {
  label: string;
  value: T;
  options: readonly (readonly [T, string])[];
  set: (v: T) => void;
}) {
  return (
    <div className="segments" role="group" aria-label={label}>
      {options.map(([v, text]) => (
        <button key={v} aria-pressed={v === value} onClick={() => set(v)}>
          {text}
        </button>
      ))}
    </div>
  );
}

// One drag, or one press of an arrow key, is one step to undo
export function Slider({
  label,
  value,
  min,
  max,
  step = 1,
  show,
  ends,
  edit,
}: {
  label: string;
  value: number;
  min: number;
  max: number;
  step?: number;
  show: string;
  ends?: readonly [string, string];
  edit: (v: number, group: string) => void;
}) {
  const group = useRef("");
  const begin = () => (group.current = label + performance.now());
  return (
    <label className="slide">
      <span>{label}</span>
      <output>{show}</output>
      <input
        type="range"
        min={min}
        max={max}
        step={step}
        value={value}
        aria-label={label}
        aria-valuetext={show}
        onPointerDown={begin}
        onFocus={begin}
        onKeyDown={(e) => {
          if (!e.repeat) begin();
        }}
        onChange={(e) => edit(+e.target.value, group.current)}
      />
      {ends && (
        <span className="ends" aria-hidden="true">
          <small>{ends[0]}</small>
          <small>{ends[1]}</small>
        </span>
      )}
    </label>
  );
}

const full: Record<string, string> = { Bksp: "Backspace", Del: "Delete" };
const badges = (action: string, mode: Mode) => (chordParts(action, mode) ?? [slotLabel(action, mode)]).map((p) => full[p] ?? p);
// What is read on them
export const badgeText = (action: string, mode: Mode) => (action === "None" ? "なし" : badges(action, mode).join(""));
// An assignment as the keys to press
export function Badges({ action, mode }: { action: string; mode: Mode }) {
  if (action === "None") return <span className="badges none">なし</span>;
  return (
    <span className="badges">
      {badges(action, mode).map((p, i) => (
        <kbd key={i}>{p}</kbd>
      ))}
    </span>
  );
}
