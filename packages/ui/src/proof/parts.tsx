import { useId } from "react";

// The five-step grey wedge from the product page; here it shows progress
export function Wedge({ steps }: { steps: number }) {
  return (
    <span className="wedge" aria-hidden="true">
      {[0, 1, 2, 3, 4].map((i) => (
        <i key={i} className={i < steps ? "on" : ""} />
      ))}
    </span>
  );
}

// Connection dot. "on" glows in the colour of the status light.
export function Dot({ state }: { state: "off" | "half" | "on" }) {
  return (
    <svg className={`dot ${state === "on" ? "on" : ""}`} viewBox="0 0 10 10" aria-hidden="true" data-lamp={state === "on" ? "" : undefined}>
      <circle className="ring" cx="5" cy="5" r="4.5" />
      {state === "half" && <path className="fill" d="M5 0.5A4.5 4.5 0 0 0 5 9.5Z" />}
    </svg>
  );
}

// A Space key with the light under it, as drawn in the guide
export function LampFigure() {
  const id = "lf" + useId().replace(/[^a-zA-Z0-9_-]/g, "");
  return (
    <svg width="92" height="40" viewBox="0 0 46 20" aria-hidden="true" data-lamp="">
      <defs>
        <radialGradient id={id}>
          <stop offset=".3" stopColor="#ffc27a" />
          <stop offset="1" stopColor="#ffc27a" stopOpacity="0" />
        </radialGradient>
      </defs>
      <ellipse cx="23" cy="11" rx="22" ry="9" fill={`url(#${id})`} />
      <rect x="10" y="3" width="26" height="13" fill="var(--surface)" stroke="var(--val)" strokeWidth=".8" />
      <text x="23" y="11.6" textAnchor="middle" fontSize="5.4" fontFamily="Jost,sans-serif" fontWeight="600" fill="var(--val)">
        Space
      </text>
    </svg>
  );
}
