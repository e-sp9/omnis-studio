export type Pose = { pitch: number; yaw: number; spread: number; pan: number };
export const overview: Pose = { pitch: 24, yaw: 0, spread: 9, pan: 0 };
export const profile: Pose = { pitch: 42, yaw: 0, spread: 0, pan: 0 };
// View perpendicular to the 35° facet with its 15° lean.
export const detail = (right: boolean): Pose => ({
  pitch: 75,
  yaw: 0,
  spread: 55,
  pan: right ? -1 : 1,
});

// On a phone each hand fills one scroll stop. Keep both the tilted rows
// and the recessed corner visible enough to pick a 24 px square on each.
export const handOverview: Pose = { ...overview, pitch: 31, spread: 8 };
export const handProfile: Pose = { ...profile, pitch: 39, spread: -2 };
