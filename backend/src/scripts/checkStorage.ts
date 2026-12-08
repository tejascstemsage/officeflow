/** Verifies Supabase Storage credentials end-to-end: upload → signed URL → download → delete. */
import { features } from '../config/env.js';
import { putObject, removeObjects, signedUrl } from '../services/storage.js';

if (!features.storage) {
  console.error('SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY are not set.');
  process.exit(1);
}
const path = `_healthcheck/${Date.now()}.txt`;
try {
  await putObject(path, Buffer.from('officeflow storage check'), 'text/plain');
  console.log('✓ upload');
  const url = await signedUrl(path, 60);
  const body = await (await fetch(url)).text();
  console.log(body === 'officeflow storage check' ? '✓ signed download' : `✗ download returned: ${body.slice(0, 100)}`);
  const pub = await fetch(url.split('/object/sign/')[0] + '/object/public/' + url.split('/object/sign/')[1]!.split('?')[0]);
  console.log(pub.ok ? '✗ bucket is PUBLIC — switch it to private in Supabase' : '✓ bucket is private');
  await removeObjects([path]);
  console.log('✓ delete\nStorage is working.');
} catch (e) {
  console.error('✗', (e as Error).message);
  process.exit(1);
}
