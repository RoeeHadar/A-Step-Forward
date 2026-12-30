/**
 * Opens the weekly test from inside the site while the server needs 4 s to
 * prepare it. The learner must see something happen within 1.5 s, and then a
 * question with a box for the answer:
 * node tests/cold-start/weekly-test.mjs [webDir]
 */
import path from 'node:path';
import { chromium } from '@playwright/test';
import { sessionToken, startServer, writeRows } from './lib.mjs';

const webDir = path.resolve(process.argv[2] ?? '.');
const server = await startServer(webDir, writeRows(webDir).dir);
const browser = await chromium.launch();
const page = await browser.newPage({ extraHTTPHeaders: { authorization: `Bearer ${sessionToken()}` } });
await page.route((url) => url.origin !== server.base, (route) => route.abort());
await page.goto(`${server.base}/learn`, { waitUntil: 'load' });
const before = await page.locator('main').innerText();
// The same in-site navigation that the button's link starts.
await page.waitForFunction(() => window.next?.router?.push);
await page.evaluate(() => window.next.router.push('/quiz/w1?plan_id=11111111-1111-4111-8111-111111111111&week_num=1'));
await page.waitForTimeout(1500);
const during = await page.locator('main').innerText();
const status = await page.locator('main [role="status"] h1').count();
await page.waitForTimeout(5000);
const after = await page.locator('main').innerText();
const boxes = await page.locator('main textarea').count();
await browser.close();
await server.stop();

const first = (text) => text.split('\n')[0];
console.log(`before the click: "${first(before)}" | 1.5 s after: "${first(during)}" | when ready: "${first(after)}"`);
const ok = during !== before && status === 1 && after !== before && boxes === 1;
console.log(ok ? 'the weekly test shows at once that it is being prepared, then opens' : 'FAIL: the weekly test stays silent while it is prepared, or does not open');
process.exit(ok ? 0 : 1);
