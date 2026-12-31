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

// Up to this width of the drawing the hands move together, and the camera
// tilts so that the rows and the recessed corner all show a 24 px square.
export const TIGHT = 860;
// Below this, one hand at a time (the same width as in studio.css)
export const PHONE = 684;
export const tightOverview: Pose = { ...overview, pitch: 36, spread: 3 };
export const tightProfile: Pose = { ...profile, pitch: 39, spread: 0 };
