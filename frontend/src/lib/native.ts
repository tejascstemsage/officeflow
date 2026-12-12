/**
 * Native app integration (Android / iPhone app built with Capacitor).
 *
 * The mobile app loads this same website, so everything here is skipped in a normal browser.
 * Inside the app it adds the bits a web page can't do by itself:
 *  - hides the launch screen once the first page is ready
 *  - status bar colours that follow light/dark mode
 *  - Android back button: go back a page, or leave the app from the home screen
 *  - links to other sites (Google Drive, attachments) open in the phone's browser
 *  - downloads (CSV/PDF reports, files) are saved and offered through the share sheet
 */
import { Capacitor } from '@capacitor/core';

export const isNativeApp = () => Capacitor.isNativePlatform();

let started = false;
export async function initNative() {
  if (started || !isNativeApp()) return;
  started = true;
  document.documentElement.classList.add('native-app', `native-${Capacitor.getPlatform()}`);

  const [{ SplashScreen }, { StatusBar, Style }, { App }, { Browser }] = await Promise.all([
    import('@capacitor/splash-screen'), import('@capacitor/status-bar'), import('@capacitor/app'), import('@capacitor/browser'),
  ]);

  // Status bar follows the theme (the theme toggles the `dark` class on <html>).
  const syncBar = () => {
    const dark = document.documentElement.classList.contains('dark');
    StatusBar.setStyle({ style: dark ? Style.Dark : Style.Light }).catch(() => undefined);
    if (Capacitor.getPlatform() === 'android')
      StatusBar.setBackgroundColor({ color: dark ? '#0b1020' : '#ffffff' }).catch(() => undefined);
  };
  syncBar();
  new MutationObserver(syncBar).observe(document.documentElement, { attributes: true, attributeFilter: ['class'] });

  // Android hardware back button.
  App.addListener('backButton', ({ canGoBack }) => {
    const atHome = ['/', '/login'].includes(location.pathname);
    // Close an open dialog/menu first (they listen for Escape).
    const open = document.querySelector('[role="dialog"][data-state="open"], [role="menu"][data-state="open"]');
    if (open) { document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); return; }
    if (canGoBack && !atHome) history.back(); else App.minimizeApp().catch(() => App.exitApp());
  });

  // Links to other websites open in the phone's browser instead of replacing the app.
  const external = (href: string) => {
    try { const u = new URL(href, location.href); return /^https?:$/.test(u.protocol) && u.origin !== location.origin ? u.href : null; } catch { return null; }
  };
  document.addEventListener('click', (e) => {
    const a = (e.target as Element | null)?.closest?.('a[href]') as HTMLAnchorElement | null;
    if (!a || a.hasAttribute('download')) return;
    const url = external(a.href);
    if (url) { e.preventDefault(); void Browser.open({ url }); }
  }, true);
  const nativeOpen = window.open.bind(window);
  window.open = ((url?: string | URL, target?: string, features?: string) => {
    const ext = url ? external(String(url)) : null;
    if (ext) { void Browser.open({ url: ext }); return null; }
    return nativeOpen(url, target, features);
  }) as typeof window.open;

  // The page is ready: drop the launch screen.
  requestAnimationFrame(() => SplashScreen.hide({ fadeOutDuration: 200 }).catch(() => undefined));
}

/** Saves a downloaded file on the phone and opens the share sheet (Save to Files, Drive, WhatsApp, email…). */
export async function saveFileNative(blob: Blob, name: string) {
  const [{ Filesystem, Directory }, { Share }] = await Promise.all([import('@capacitor/filesystem'), import('@capacitor/share')]);
  const data = await new Promise<string>((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result).split(',')[1] ?? '');
    r.onerror = () => reject(r.error);
    r.readAsDataURL(blob);
  });
  const safe = name.replace(/[^\w.\- ]+/g, '_');
  const { uri } = await Filesystem.writeFile({ path: safe, data, directory: Directory.Cache, recursive: true });
  await Share.share({ title: safe, url: uri, dialogTitle: 'Save or share' }).catch(() => undefined); // dismissing the sheet is fine
}
