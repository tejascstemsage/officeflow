/**
 * Supabase Storage via its REST API (no SDK dependency). The bucket is private:
 * objects are only reachable through short-lived signed URLs issued after an authorization check.
 */
import { env, features } from '../config/env.js';
import { HttpError } from '../utils/http.js';

const base = () => `${env.SUPABASE_URL!.replace(/\/$/, '')}/storage/v1`;
const headers = (): Record<string, string> => {
  const key = env.SUPABASE_SERVICE_ROLE_KEY!;
  // New-style secret keys (sb_secret_...) go in `apikey` only; legacy service_role JWTs also as Bearer.
  return key.startsWith('sb_') ? { apikey: key } : { apikey: key, Authorization: `Bearer ${key}` };
};
const encodePath = (p: string) => p.split('/').map(encodeURIComponent).join('/');

function ensure() {
  if (!features.storage) throw new HttpError(503, 'STORAGE_DISABLED', 'File storage is not configured on the server');
}

export async function putObject(path: string, body: Buffer, contentType: string) {
  ensure();
  const res = await fetch(`${base()}/object/${env.SUPABASE_STORAGE_BUCKET}/${encodePath(path)}`, {
    method: 'POST',
    headers: { ...headers(), 'Content-Type': contentType, 'x-upsert': 'true', 'Cache-Control': 'max-age=3600' },
    body: new Uint8Array(body),
  });
  if (!res.ok) throw new HttpError(502, 'STORAGE_ERROR', `Upload failed (${res.status}): ${(await res.text()).slice(0, 200)}`);
}

export async function removeObjects(paths: string[]) {
  if (!features.storage || paths.length === 0) return;
  await fetch(`${base()}/object/${env.SUPABASE_STORAGE_BUCKET}`, {
    method: 'DELETE',
    headers: { ...headers(), 'Content-Type': 'application/json' },
    body: JSON.stringify({ prefixes: paths }),
  }).catch(() => undefined);
}

/** Signed URL valid for `seconds` (default 5 minutes). */
export async function signedUrl(path: string, seconds = 300, downloadName?: string): Promise<string> {
  ensure();
  const res = await fetch(`${base()}/object/sign/${env.SUPABASE_STORAGE_BUCKET}/${encodePath(path)}`, {
    method: 'POST',
    headers: { ...headers(), 'Content-Type': 'application/json' },
    body: JSON.stringify({ expiresIn: seconds }),
  });
  if (!res.ok) throw new HttpError(502, 'STORAGE_ERROR', `Could not create file link (${res.status})`);
  const { signedURL } = (await res.json()) as { signedURL: string };
  const url = `${env.SUPABASE_URL!.replace(/\/$/, '')}/storage/v1${signedURL}`;
  return downloadName ? `${url}&download=${encodeURIComponent(downloadName)}` : url;
}

/** Checks real file signatures, not just the extension or the browser-supplied MIME type. */
export function sniffImage(buf: Buffer): 'image/png' | 'image/jpeg' | 'image/webp' | null {
  if (buf.length > 8 && buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'image/png';
  if (buf.length > 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'image/jpeg';
  if (buf.length > 12 && buf.subarray(0, 4).toString() === 'RIFF' && buf.subarray(8, 12).toString() === 'WEBP') return 'image/webp';
  return null;
}
