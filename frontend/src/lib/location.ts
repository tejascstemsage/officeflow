/**
 * Location for attendance.
 *  - Browser / website: the standard Geolocation API. Works only while the page is open.
 *  - Android / iPhone app: the native background-location plugin (when the installed app includes it),
 *    so tracking continues with the screen off; Android shows a "location in use" notification.
 *    Older app builds without the plugin fall back to the browser API.
 */
import { Capacitor, registerPlugin } from '@capacitor/core';

export interface Fix { lat: number; lng: number; accuracy: number; at: number }

interface BgLocation { latitude: number; longitude: number; accuracy: number; time: number | null }
interface BgPlugin {
  addWatcher(o: { backgroundMessage?: string; backgroundTitle?: string; requestPermissions?: boolean; stale?: boolean; distanceFilter?: number },
    cb: (loc?: BgLocation, err?: { code?: string; message?: string }) => void): Promise<string>;
  removeWatcher(o: { id: string }): Promise<void>;
  openSettings(): Promise<void>;
}
const BackgroundGeolocation = registerPlugin<BgPlugin>('BackgroundGeolocation');
const nativeBackground = () => Capacitor.isNativePlatform() && Capacitor.isPluginAvailable('BackgroundGeolocation');

export class LocationError extends Error {
  constructor(message: string, readonly kind: 'denied' | 'unavailable' | 'timeout' | 'unsupported') { super(message); }
}

const explain = (code?: number | string) =>
  code === 1 || code === 'NOT_AUTHORIZED'
    ? new LocationError('Location permission is off. Allow location for OfficeFlow in your browser or phone settings, then try again.', 'denied')
    : code === 3
      ? new LocationError('Couldn’t get your location in time. Make sure location is on and try again, ideally near a window.', 'timeout')
      : new LocationError('Your location isn’t available right now. Turn on location (GPS) and try again.', 'unavailable');

/** One precise reading (waits up to ~20 s for a good GPS fix). */
export function currentPosition(): Promise<Fix> {
  if (nativeBackground()) {
    // Briefly watch with the native plugin and take the first good reading.
    return new Promise((resolve, reject) => {
      let id: string | undefined; let best: Fix | null = null;
      const done = (f: Fix | null, e?: LocationError) => {
        clearTimeout(timer);
        if (id) void BackgroundGeolocation.removeWatcher({ id });
        if (f) resolve(f); else reject(e ?? explain());
      };
      const timer = setTimeout(() => done(best, explain(3)), 20_000);
      BackgroundGeolocation.addWatcher({ requestPermissions: true, stale: false }, (loc, err) => {
        if (err) return done(null, explain(err.code));
        if (!loc) return;
        const f = { lat: loc.latitude, lng: loc.longitude, accuracy: loc.accuracy, at: loc.time ?? Date.now() };
        if (!best || f.accuracy < best.accuracy) best = f;
        if (f.accuracy <= 30) done(f);
      }).then((w) => { id = w; }).catch(() => done(null, explain()));
    });
  }
  if (!('geolocation' in navigator)) return Promise.reject(new LocationError('This browser can’t share location.', 'unsupported'));
  return new Promise((resolve, reject) => {
    navigator.geolocation.getCurrentPosition(
      (p) => resolve({ lat: p.coords.latitude, lng: p.coords.longitude, accuracy: p.coords.accuracy, at: p.timestamp }),
      (e) => reject(explain(e.code)),
      { enableHighAccuracy: true, timeout: 20_000, maximumAge: 0 },
    );
  });
}

/** Keep reporting the position until the returned stop function is called. */
export function watchPosition(onFix: (f: Fix) => void, onError: (e: LocationError) => void): () => void {
  if (nativeBackground()) {
    let id: string | undefined; let stopped = false;
    BackgroundGeolocation.addWatcher(
      { backgroundTitle: 'OfficeFlow attendance', backgroundMessage: 'You are punched in. Your location is shared with your lead until you punch out.', requestPermissions: true, stale: false, distanceFilter: 3 },
      (loc, err) => {
        if (err) return onError(explain(err.code));
        if (loc) onFix({ lat: loc.latitude, lng: loc.longitude, accuracy: loc.accuracy, at: loc.time ?? Date.now() });
      },
    ).then((w) => { id = w; if (stopped) void BackgroundGeolocation.removeWatcher({ id: w }); }).catch(() => onError(explain()));
    return () => { stopped = true; if (id) void BackgroundGeolocation.removeWatcher({ id }); };
  }
  if (!('geolocation' in navigator)) { onError(new LocationError('This browser can’t share location.', 'unsupported')); return () => undefined; }
  const id = navigator.geolocation.watchPosition(
    (p) => onFix({ lat: p.coords.latitude, lng: p.coords.longitude, accuracy: p.coords.accuracy, at: p.timestamp }),
    (e) => { if (e.code !== 3) onError(explain(e.code)); }, // timeouts while still: keep waiting
    { enableHighAccuracy: true, maximumAge: 10_000, timeout: 60_000 },
  );
  return () => navigator.geolocation.clearWatch(id);
}

export const keepsTrackingInBackground = () => nativeBackground();
