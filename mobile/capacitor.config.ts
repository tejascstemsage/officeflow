import type { CapacitorConfig } from '@capacitor/cli';

/**
 * OfficeFlow mobile app (Android + iPhone).
 *
 * The app shows the live OfficeFlow website inside a native shell, so it is always exactly the same
 * as the website, and every deploy to Vercel updates the app too, with no app-store release needed.
 * It talks to the same server and database, and live updates (server-sent events) keep the app,
 * the website and every other device in sync.
 *
 * If you change the website address, update APP_URL below, then run `npx cap sync`.
 */
const APP_URL = 'https://officeflow-jade.vercel.app';

const config: CapacitorConfig = {
  appId: 'cc.stemsage.officeflow',
  appName: 'OfficeFlow',
  webDir: 'www',
  server: {
    url: APP_URL,
    cleartext: false,
    errorPath: 'offline.html', // shown when the phone is offline or the site can't be reached
  },
  appendUserAgent: 'OfficeFlowApp',
  backgroundColor: '#ffffff',
  android: { allowMixedContent: false, captureInput: true, adjustMarginsForEdgeToEdge: 'auto' }, // keep content clear of the status and navigation bars
  ios: { contentInset: 'always', scrollEnabled: true, limitsNavigationsToAppBoundDomains: false },
  plugins: {
    SplashScreen: {
      launchAutoHide: false, // the website hides it as soon as the first screen is ready
      launchShowDuration: 3000,
      backgroundColor: '#ffffff',
      showSpinner: false,
      androidScaleType: 'CENTER_CROP',
    },
    StatusBar: { overlaysWebView: false, style: 'LIGHT', backgroundColor: '#ffffff' },
  },
};

export default config;
