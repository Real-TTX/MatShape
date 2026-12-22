/* MatShape – the colour schemes of the 3D view. Lines have real widths in pixels (WebGL alone draws 1 px). "auto" follows the light and dark mode of the app. */

const PREVIEW = { add: 0x22a55b, remove: 0xe5484d, new: 0x3b82f6 };
const AXES = { x: 0xe5484d, y: 0x30a46c, z: 0x3b82f6 };

// rim: a dark border of the light lines of a sketch, or they are lost on the light face of a part
const AUTO_LIGHT = { background: null, edge: 0x1f2937, edgeOpacity: 0.9, edgeWidth: 1.6, sketch: 0x2563eb, defined: 0x111827, used: 0x9333ea, conflict: 0xdc2626, sketchWidth: 2.2, cons: 0x6b7280, dim: 0x374151, grid: 0x6b7280, gridOpacity: 0.16, axis: 0x4b5563, plane: 0x3cb764, select: 0xf59e0b, hover: 0x3b82f6, paper: 0xffffff, shadow: 0.3, halo: 0xffffff };
const AUTO_DARK = { background: null, edge: 0xe5e7eb, edgeOpacity: 0.95, edgeWidth: 1.6, sketch: 0x60a5fa, defined: 0xf9fafb, used: 0xc084fc, conflict: 0xf87171, sketchWidth: 2.2, cons: 0x9ca3af, dim: 0xd1d5db, grid: 0x9ca3af, gridOpacity: 0.16, axis: 0x9ca3af, plane: 0x3cb764, select: 0xfbbf24, hover: 0x93c5fd, paper: 0x24272d, shadow: 0.55, halo: 0x111318, rim: 0x111318 };
const THEMES = {
  contrast: { background: '#ffffff', edge: 0x000000, edgeOpacity: 1, edgeWidth: 2.4, sketch: 0x0050ff, defined: 0x000000, used: 0x7e22ce, conflict: 0xdc2626, sketchWidth: 2.8, cons: 0x374151, dim: 0x111827, grid: 0x111827, gridOpacity: 0.22, axis: 0x111827, plane: 0x15803d, select: 0xd97706, hover: 0x2563eb, paper: 0xffffff, shadow: 0, halo: 0xffffff },
  dark: { background: 'linear-gradient(180deg, #2c313a 0%, #121418 100%)', edge: 0xf9fafb, edgeOpacity: 1, edgeWidth: 1.9, sketch: 0x7dd3fc, defined: 0xffffff, used: 0xc084fc, conflict: 0xf87171, sketchWidth: 2.5, cons: 0xa1a1aa, dim: 0xe5e7eb, grid: 0xe5e7eb, gridOpacity: 0.14, axis: 0xd1d5db, plane: 0x4ade80, select: 0xfbbf24, hover: 0x93c5fd, paper: 0x1d2026, shadow: 0.6, halo: 0x111318, rim: 0x111318 },
  blueprint: { background: 'linear-gradient(180deg, #1e4f93 0%, #0b2a57 100%)', edge: 0xffffff, edgeOpacity: 1, edgeWidth: 1.9, sketch: 0xffd166, defined: 0xffffff, used: 0x86efac, conflict: 0xff6b6b, sketchWidth: 2.6, cons: 0xbfdbfe, dim: 0xffffff, grid: 0xffffff, gridOpacity: 0.13, axis: 0xdbeafe, plane: 0x93c5fd, select: 0xfb923c, hover: 0xfde68a, paper: 0x143b72, shadow: 0, halo: 0x0b2a57, rim: 0x0b2a57 },
};
export const VIEW_THEMES = ['auto', 'contrast', 'dark', 'blueprint'];

export function isDark() {
  const theme = document.documentElement.getAttribute('data-theme');
  return theme === 'dark' || (theme !== 'light' && window.matchMedia('(prefers-color-scheme: dark)').matches);
}

/** The colours of a scheme as they are now. */
export function paletteOf(name) {
  return { ...(THEMES[name] || (isDark() ? AUTO_DARK : AUTO_LIGHT)), ...PREVIEW, axes: AXES };
}
