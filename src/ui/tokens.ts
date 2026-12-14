/**
 * JS mirror of the design tokens in src/styles/tokens.css (palette A, "Cream and Coral").
 * Only code that cannot read CSS variables (Three.js materials in the intro) needs these
 * values; everything else should use `var(--name)` or `readToken`, which reads the live
 * CSS value so palette B and any future change flow through. Keep these hexes equal to
 * tokens.css.
 *
 * The keys are the old role names the intro still asks for; each comment names the
 * token it now mirrors (design/token-map.md).
 */

export const TOKENS = {
  void: '#0B0B0D', // --bg: matte carbon canvas
  core: '#D6B585', // --accent: brushed titanium
  hub: '#DEC094', // --accent-ink: highlighted node and label
  edge: '#26262C', // --rule: hairline web
  ring: '#706E78', // --rule-strong: the meridian ring
  text: '#F4F3EE', // --ink
  muted: '#AAA8A0', // --ink-2
  faint: '#918F87', // --ink-3
  accent2: '#E6CCA4', // --accent-2: intro node glow
  peach: '#26221C', // --peach
  sand: '#242329', // --sand
} as const;

/** Chart series, in order of use (--series-1 to --series-5). */
export const SERIES = ['var(--series-1)', 'var(--series-2)', 'var(--series-3)', 'var(--series-4)', 'var(--series-5)'] as const;

/**
 * Solid hues for Three line materials, which carry `opacity` separately from `color`.
 */
export const EDGE_SOLID = '#3A3A44';
export const RING_SOLID = '#706E78';

/** Read a live CSS custom property (so `:root` can override at launch); falls back to `fallback`. */
export function readToken(name: string, fallback = ''): string {
  if (typeof document === 'undefined') return fallback;
  const v = getComputedStyle(document.documentElement).getPropertyValue(name).trim();
  return v || fallback;
}
