/**
 * Current value of a design token (CSS custom property on :root), for places that need a concrete colour (the colour
 * picker's start value, the workflow minimap). Falls back to the token's var() when there is no document.
 */
export function tokenColor(name: string): string {
  if (typeof document === 'undefined') return `var(${name})`;
  const v = getComputedStyle(document.documentElement).getPropertyValue(name).trim();
  return v || `var(${name})`;
}
