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

// Plain-language messages for SmartSpectraErrorCode values (see the SDK's index.d.ts).
const ERRORS: Record<number, string> = {
  2: 'Your SmartSpectra API key was not accepted. Check it on the Presage dashboard (Show API key, then Copy) and paste it again.',
  4: 'Your SmartSpectra allowance is used up. Check your plan and remaining credits on the Presage dashboard.',
  5: 'Could not reach Presage. Check your internet connection and try again.',
  6: 'Presage had a server problem. Try again in a few minutes.',
  7: 'The camera stopped sending frames. Close other camera apps and try again.',
  13: 'Your SmartSpectra API key is not allowed to measure breathing. Check your plan on the Presage dashboard.',
  14: 'The camera frame rate stayed too low. Close other camera apps and add light.',
};

export function errorFor(code: number | undefined, message: string): string {
  return (code !== undefined && ERRORS[code]) || `The SDK reported an error${code !== undefined ? ` (${code})` : ''}: ${message}`;
}
