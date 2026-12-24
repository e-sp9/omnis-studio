export type Pose = { pitch: number; yaw: number; spread: number; zoom: number; pan: number };
export const overview: Pose = { pitch: 18, yaw: 0, spread: 6, zoom: 1, pan: 0 };
export const profile: Pose = { pitch: 53, yaw: 0, spread: 0, zoom: 1, pan: 0 };
export const detail = (right: boolean): Pose => ({
  pitch: 51,
  yaw: 0,
  spread: 34,
  zoom: 1.08,
  pan: right ? -1 : 1,
});
