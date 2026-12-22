/* MatShape – standard holes for metric screws: clearance holes (ISO 273), tap drills and pitches of the coarse threads (ISO 261 / ISO 2306), counterbores for socket head cap screws
   (heads of ISO 4762, bores of DIN 974) and countersinks for 90° countersunk heads (ISO 10642, below M3 ISO 7721). The sizes are only filled into the fields of a hole, where every
   number can still be changed. */

/** size: [pitch, tap drill, clearance close / normal / loose, counterbore Ø, head height, countersink Ø] in mm */
const SIZES = {
  'M1.6': [0.35, 1.25, 1.7, 1.8, 2, 3.5, 1.6, 3.6],
  M2: [0.4, 1.6, 2.2, 2.4, 2.6, 4.4, 2, 4.4],
  'M2.5': [0.45, 2.05, 2.7, 2.9, 3.1, 5.5, 2.5, 5.5],
  M3: [0.5, 2.5, 3.2, 3.4, 3.6, 6.5, 3, 6.72],
  M4: [0.7, 3.3, 4.3, 4.5, 4.8, 8, 4, 8.96],
  M5: [0.8, 4.2, 5.3, 5.5, 5.8, 10, 5, 11.2],
  M6: [1, 5, 6.4, 6.6, 7, 11, 6, 13.44],
  M8: [1.25, 6.8, 8.4, 9, 10, 15, 8, 17.92],
  M10: [1.5, 8.5, 10.5, 11, 12, 18, 10, 22.4],
  M12: [1.75, 10.2, 13, 13.5, 14.5, 20, 12, 26.88],
  M14: [2, 12, 15, 15.5, 16.5, 24, 14, 30.8],
  M16: [2, 14, 17, 17.5, 18.5, 26, 16, 33.6],
  M20: [2.5, 17.5, 21, 22, 24, 33, 20, 40.32],
  M24: [3, 21, 25, 26, 28, 40, 24, null],
  M30: [3.5, 26.5, 31, 33, 35, 50, 30, null],
};

export const HOLE_SIZES = Object.keys(SIZES);
export const HOLE_FITS = ['normal', 'close', 'loose', 'tap'];

/** How much deeper than the head a counterbore is (DIN 974-2). */
const deeper = height => (height < 1.5 ? 0.2 : height <= 6 ? 0.4 : height <= 20 ? 0.6 : 0.8);

const mm = v => `${Math.round(v * 100) / 100} mm`;

/** The parameters of a hole for a screw: { diameter, cbDiameter, cbDepth, csDiameter, csAngle, pitch, thread }, as expressions. null: no such size. */
export function holeFor(size, fit) {
  const s = SIZES[size];
  if (!s || !HOLE_FITS.includes(fit)) return null;
  const [pitch, drill, close, normal, loose, bore, head, sink] = s;
  return {
    diameter: mm({ tap: drill, close, normal, loose }[fit]),
    cbDiameter: mm(bore), cbDepth: mm(head + deeper(head)),
    ...(sink ? { csDiameter: mm(sink), csAngle: '90' } : {}),
    pitch: mm(pitch), thread: fit === 'tap',
  };
}
