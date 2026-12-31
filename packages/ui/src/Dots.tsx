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
// Words and numbers set in dots. "OMNIS" is the wordmark, with its red period.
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
