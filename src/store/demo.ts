import { clearAllDemoData, saveJSON } from './persist';
import { DATA_VERSION, type DataMode } from './platform';

/**
 * Discard everything stored in this browser and start again:
 * - CLEAN: no organizations — begin with Super Admin → onboard a tenant.
 * - SAMPLE: twelve ready-made demo organizations with generated activity.
 */
export function resetDemo(mode: DataMode = 'CLEAN') {
  clearAllDemoData();
  saveJSON('meta', { v: DATA_VERSION, mode });
  window.location.assign('/');
}
