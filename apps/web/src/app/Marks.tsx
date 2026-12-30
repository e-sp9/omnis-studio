const paths = {
  undo: "M9 5 3 11l6 6M3 11h11a6 6 0 0 1 6 6v2",
  redo: "m15 5 6 6-6 6m6-6H10a6 6 0 0 0-6 6v2",
  search: "M17 10a7 7 0 1 1-14 0 7 7 0 1 1 14 0Zm-2 5 6 6",
  keyboard: "M2 5h20v14H2zM6 9h.1M10 9h.1M14 9h.1M18 9h.1M6 12h.1M10 12h.1M14 12h.1M18 12h.1M8 15h8",
  down: "m6 9 6 6 6-6",
  back: "m10 5-7 7 7 7M3 12h18",
  next: "m9 5 7 7-7 7",
  close: "M5 5l14 14M5 19 19 5",
  cube: "m12 2 9 5v10l-9 5-9-5V7zM3 7l9 5 9-5m-9 5v10",
  near: "M4 9V4h5M15 4h5v5M20 15v5h-5M9 20H4v-5M15 12a3 3 0 1 1-6 0 3 3 0 1 1 6 0Z",
  top: "M3 4h7v16H3zM14 4h7v16h-7z",
  grid: "M3 3h7v7H3zM14 3h7v7h-7zM3 14h7v7H3zM14 14h7v7h-7z",
  out: "M12 2v13m-5-5 5 5 5-5M4 15v6h16v-6",
  in: "M12 15V2m-5 5 5-5 5 5M4 15v6h16v-6",
  check: "m4 12 5 5L20 6",
  ball: "M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0ZM8 4Q20 10 15 20M4 16Q10 6 20 9",
  dial: "M7 8a5 5 0 0 1 10 0v8a5 5 0 0 1-10 0zM7 9h10M7 12h10M7 15h10",
  arrow: "M3 12h18m-6-6 6 6-6 6",
  link: "M9 12h6M9.5 7H7a5 5 0 0 0 0 10h2.5M14.5 7H17a5 5 0 0 1 0 10h-2.5",
  play: "M7 4v16l13-8z",
  rotate: "M4 6v5h5M4 11a8 8 0 1 1 1 5",
};
export function Icon({ name, size = 18 }: { name: keyof typeof paths; size?: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.65"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d={paths[name]} />
    </svg>
  );
}
const glyphs: Record<string, string> = {
  O: "234 15 06 06 06 06 06 15 234",
  M: "06 0156 0246 036 06 06 06 06 06",
  N: "06 016 016 026 036 046 056 056 06",
  I: "12345 3 3 3 3 3 3 3 12345",
  S: "12345 06 0 1 234 5 6 06 12345",
  "0": "123 04 04 04 04 04 123",
  "1": "2 12 2 2 2 2 01234",
  "2": "123 04 4 3 2 1 01234",
  "3": "0123 4 4 123 4 4 0123",
  "4": "3 23 13 03 01234 3 3",
  "5": "01234 0 0123 4 4 04 123",
  "6": "123 0 0 0123 04 04 123",
  "7": "01234 4 3 2 2 1 1",
  "8": "123 04 04 123 04 04 123",
  "9": "123 04 04 1234 4 4 123",
};
export function Dots({ value }: { value: string }) {
  const logo = value === "OMNIS",
    step = logo ? 9 : 7;
  return (
    <svg
      className={logo ? "wordmark" : "digits"}
      viewBox={`0 0 ${value.length * step + (logo ? 2 : -2)} ${logo ? 9 : 7}`}
      fill="currentColor"
      aria-label={value}
      role="img"
    >
      {[...value].map((ch, i) => (
        <g key={i}>
          {glyphs[ch].split(" ").map((row, j) => (
            <g key={j}>
              {[...row].map((x) => (
                <circle key={x} r={logo ? 0.415 : 0.398} cx={i * step + Number(x) + 0.5} cy={j + 0.5} />
              ))}
            </g>
          ))}
        </g>
      ))}
      {logo && <circle cx="45.5" cy="7.9" r="1" fill="#d71921" />}
    </svg>
  );
}
