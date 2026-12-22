// Plain-language reasons for each SDK ValidationCode (see the SDK's index.d.ts).
// The count only advances while the code is kOk (0).

export const OK = 0;

const REASONS: Record<number, string> = {
  1: 'No face found. Sit facing the camera.',
  2: 'More than one face in view.',
  3: 'Center your face in the frame.',
  4: 'Move a little closer or further away.',
  5: 'Too dark. Add some light in front of you.',
  6: 'Too bright. Soften the light behind or in front of you.',
  7: 'Show your shoulders and upper chest.',
  10: 'Camera is adjusting…',
  11: 'Camera frame rate is too low. Close other camera apps.',
  12: 'Too much movement. Hold still for a moment.',
  13: 'Too close. Lean back a little.',
  14: 'Too far. Come a little closer.',
  15: 'Face too high in the frame.',
  16: 'Face too low in the frame.',
  17: 'Face the camera.',
};

export function reasonFor(code: number): string {
  return REASONS[code] ?? `Waiting for a steady reading (code ${code}).`;
}
