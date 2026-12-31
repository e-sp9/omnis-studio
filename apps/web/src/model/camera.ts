// The camera stands still: one place for the whole keyboard and one close to
// each corner. Nothing on screen turns it, so what is drawn over the keys
// stays where the hand expects it.
export type Pose = { pitch: number; spread: number; pan: number };
// Both key planes, the 35° facet with its controls and the ball at once
export const whole: Pose = { pitch: 32, spread: 7, pan: 0 };
// View perpendicular to the 35° facet with its 15° lean.
export const detail = (right: boolean): Pose => ({ pitch: 75, spread: 55, pan: right ? -1 : 1 });

// Up to this width of the drawing the hands move together, and the camera
// tilts so that the rows and the recessed corner all show a 24 px square.
export const TIGHT = 860;
// Below this, one hand at a time (the same width as in studio.css)
export const PHONE = 684;
export const tightWhole: Pose = { pitch: 36, spread: 3, pan: 0 };
