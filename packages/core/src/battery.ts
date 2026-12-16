import curves from "./curves.json";
export const chemistries = ["NiMH", "アルカリ", "直線"] as const;
export type Chemistry = (typeof chemistries)[number];
// Provisional illustrative curves. Replace with load measurements.
export function battery(mv: number, type: Chemistry, usb = false) {
  if (usb && mv < 300) return { percent: null, state: "未装着" };
  if (!usb && mv <= 1100) return { percent: 0, state: "停止" };
  const curve = curves[type];
  let percent = 100;
  for (let i = 1; i < curve.length; i++) {
    const [a, x] = curve[i - 1],
      [b, y] = curve[i];
    if (mv <= b) {
      percent = Math.round(Math.max(0, x + ((mv - a) * (y - x)) / (b - a)));
      break;
    }
  }
  return { percent, state: mv < 1150 ? "低残量" : "正常" };
}
export function movingAverage(size = 4) {
  if (!Number.isInteger(size) || size < 1) throw RangeError();
  const samples: number[] = [];
  return (mv: number) => {
    samples.push(mv);
    if (samples.length > size) samples.shift();
    return samples.reduce((a, b) => a + b) / samples.length;
  };
}
