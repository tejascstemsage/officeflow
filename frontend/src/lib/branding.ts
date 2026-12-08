/** Branding is config-driven so the org name/logo can change without code edits (org settings override at runtime in Phase 3). */
export const branding = {
  appName: import.meta.env.VITE_APP_NAME ?? 'OfficeFlow',
  orgName: import.meta.env.VITE_ORG_NAME ?? 'Your Organization',
  logoUrl: '/logo.svg',
};
