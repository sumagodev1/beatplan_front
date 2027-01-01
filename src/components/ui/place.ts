const GAP = 6;
const EDGE = 8;

export type Placed = { left: number; width: number; maxHeight: number } & ({ top: number } | { bottom: number });
/**
 * Where a list that opens from a button goes: always inside the window. Under the button when it fits there or there is
 * more room there, else above it, with at most the height of the room that is left (the list scrolls inside). A window
 * too low for both (text at 200 %, a phone held sideways) gives the list its whole height.
 */
export function placeBeside(button: Pick<DOMRect, 'top' | 'bottom' | 'left' | 'right'>, wanted: { width: number; height: number }, align: 'start' | 'end', view: { width: number; height: number }): Placed {
  const width = Math.min(wanted.width, view.width - 2 * EDGE);
  const left = Math.max(EDGE, Math.min(align === 'end' ? button.right - width : button.left, view.width - width - EDGE));
  const most = view.height * 0.75;
  const height = Math.min(wanted.height, most);
  const below = view.height - EDGE - (button.bottom + GAP);
  const above = button.top - GAP - EDGE;
  if (Math.max(below, above) < Math.min(height, 200)) return { left, width, top: EDGE, maxHeight: view.height - 2 * EDGE };
  return height <= below || below >= above ? { left, width, top: button.bottom + GAP, maxHeight: Math.min(most, below) } : { left, width, bottom: view.height - button.top + GAP, maxHeight: Math.min(most, above) };
}
