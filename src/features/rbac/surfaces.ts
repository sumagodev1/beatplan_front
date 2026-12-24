/**
 * Portal ↔ navigation surface (navigation_surfaces, platform data from the generated authorization seed). The portal
 * key a surface needs is data (`accessPermissionKey`); only which web route base renders which surface is client code.
 */
import { SURFACE_PORTAL_KEY, type NavSurface } from './seed';

export type SurfacePortal = 'ORG' | 'MANAGER' | 'EMPLOYEE' | 'MOBILE';

export const PORTAL_SURFACE: Record<SurfacePortal, NavSurface> = { ORG: 'WEB_ORG', MANAGER: 'WEB_MANAGER', EMPLOYEE: 'WEB_EMPLOYEE', MOBILE: 'MOBILE_TAB' };

/** The permission a portal needs (its surface's access key). */
export function portalAccessKey(portal: SurfacePortal): string {
  return SURFACE_PORTAL_KEY[PORTAL_SURFACE[portal]];
}

/** Web portals with their access key, in landing priority order (the surfaces' order). */
export const WEB_PORTAL_ACCESS: readonly { permission: string; portal: Exclude<SurfacePortal, 'MOBILE'> }[] = (['ORG', 'MANAGER', 'EMPLOYEE'] as const).map((portal) => ({ permission: portalAccessKey(portal), portal }));
