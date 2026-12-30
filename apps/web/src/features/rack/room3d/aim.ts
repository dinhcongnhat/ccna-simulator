/** How far a camera has to turn to look from one spot of the floor (mm) to another. At 0 it looks away from the viewer, and to the right it is more. Kept apart from pole.ts, which brings the 3D library with it. */
export const panTo = (from: readonly [number, number], to: readonly [number, number]) => Math.round((Math.atan2(to[0] - from[0], from[1] - to[1]) * 180) / Math.PI);
