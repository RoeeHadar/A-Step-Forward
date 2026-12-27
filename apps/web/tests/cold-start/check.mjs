/**
 * Fails when a request that does not need the lesson bundle loads it.
 * Runs against a real production build: node tests/cold-start/check.mjs [webDir]
 */
import path from 'node:path';
import { coldRequest, SCENARIOS, writeRows } from './lib.mjs';

const webDir = path.resolve(process.argv[2] ?? '.');
const rows = writeRows(webDir);
let failed = 0;
for (const s of SCENARIOS) {
  const r = await coldRequest(webDir, rows.dir, s);
  const ok = r.status === s.status && r.bundle === s.bundle;
  if (!ok) failed += 1;
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${s.name}: status ${r.status} (expected ${s.status}), lesson bundle ${r.bundle ? 'loaded' : 'not loaded'} (expected ${s.bundle ? 'loaded' : 'not loaded'})`);
  if (!ok) console.log(r.log.split('\n').filter((l) => l.includes('[lesson-bundle]')).join('\n') || 'no [lesson-bundle] log line');
  if (r.status !== s.status) console.log('sign-in check:', r.auth, r.log.slice(-1500), r.body.slice(0, 500));
}
console.log(failed ? `${failed} of ${SCENARIOS.length} failed` : `all ${SCENARIOS.length} passed`);
process.exit(failed ? 1 : 0);
