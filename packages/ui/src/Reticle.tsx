import { facing, type Settings } from "@omnis/core";

// Which way the pointer goes when the ball rolls, and how fast: drawn from
// -100 to 100 both ways, over the ball itself
export function Reticle({ pointer }: { pointer: Settings["pointer"] }) {
  const { angle, swap, invert_x, invert_y } = facing(pointer);
  const length = 46 + Math.round(pointer.gain / 120);
  const across = invert_x ? -1 : 1,
    along = invert_y ? -1 : 1;
  return (
    <g fill="none" stroke="currentColor" strokeWidth="1">
      {Array.from({ length: 72 }, (_, i) => (
        <path key={i} d={i % 3 ? "M0 -87v3" : "M0 -87v7"} strokeOpacity={i % 3 ? 0.5 : 0.95} transform={`rotate(${i * 5})`} />
      ))}
      <path d="M-77 0H77M0 -77V77" strokeDasharray="2 4" strokeOpacity=".55" />
      <g transform={`rotate(${angle}) scale(${across} ${along})`}>
        <path d={`M-66 0H${length}l-6 -4M${length} 0l-6 4M0 66V${-length}l-4 6M0 ${-length}l4 6`} strokeWidth="1.6" />
        <circle r="4.2" fill="#fa2c33" stroke="none" />
        {[
          [length + 10, 0],
          [0, -length - 10],
        ].map(([x, y], i) => (
          <path
            key={i}
            transform={`translate(${x} ${y}) scale(${across} ${along}) rotate(${-angle})`}
            d={swap !== !!i ? "M-3 -4L0 0 3 -4M0 0V4" : "M-3 -4 3 4M3 -4-3 4"}
            strokeWidth="1.5"
          />
        ))}
      </g>
    </g>
  );
}
