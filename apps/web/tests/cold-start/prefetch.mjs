/**
 * Opens a subject page in a real browser, scrolls through it and counts the
 * lesson requests sent before any click: node tests/cold-start/prefetch.mjs [webDir] [expected]
 * Then checks that opening a public page asks the server for that page only.
 */
import path from 'node:path';
import { chromium } from '@playwright/test';
import { startServer, writeRows } from './lib.mjs';

const webDir = path.resolve(process.argv[2] ?? '.');
const server = await startServer(webDir, writeRows(webDir).dir);
const browser = await chromium.launch();
const page = await browser.newPage();
await page.route((url) => url.origin !== server.base, (route) => route.abort());
const seen = [];
page.on('request', (r) => { if (new URL(r.url()).pathname.includes('/concept/')) seen.push(r.url()); });
await page.goto(`${server.base}/learn/calculus_1`, { waitUntil: 'load' });
const cards = await page.locator('a[href*="/concept/"]').count();
for (let i = 0; i < 40; i += 1) { await page.mouse.wheel(0, 400); await page.waitForTimeout(50); }
await page.waitForTimeout(1000);
const beforeClick = seen.length;
await page.locator('a[href*="/concept/"]').first().click();
await page.waitForURL(/\/concept\//, { timeout: 20_000 });
await page.close();
const extra = [];
for (const [width, height] of [[1280, 800], [390, 844]]) {
  for (const visit of ['/', '/learn', '/learn/calculus_1', '/learn/calculus_1/concept/derivatives_rules', '/sign-in']) {
    const context = await browser.newContext({ viewport: { width, height } });
    const tab = await context.newPage();
    await tab.route((url) => url.origin !== server.base, (route) => route.abort());
    const asked = [];
    tab.on('request', (r) => {
      const url = new URL(r.url());
      if (url.origin === server.base && !/^\/_next\/|\.\w+$/.test(url.pathname)) asked.push(url.pathname);
    });
    await tab.goto(server.base + visit, { waitUntil: 'load' });
    for (let i = 0; i < 20; i += 1) { await tab.mouse.wheel(0, 600); await tab.waitForTimeout(40); }
    await tab.waitForTimeout(700);
    if (asked.length !== 1) extra.push(`${width}px ${visit} also asked for ${asked.slice(1).join(', ') || 'nothing, not even itself'}`);
    await context.close();
  }
}
const robots = await fetch(`${server.base}/robots.txt`, { redirect: 'manual' });
if (robots.status !== 200 || !(await robots.text()).includes('User-agent')) extra.push(`/robots.txt answers ${robots.status}, not the rules`);
await browser.close();
await server.stop();
const expected = Number(process.argv[3] ?? 0);
console.log(`${cards} lesson cards, ${beforeClick} lesson requests before any click (expected ${expected}); clicking a card opens the lesson`);
console.log(extra.length ? extra.join('\n') : 'public pages ask the server for themselves only');
process.exit(cards > 0 && beforeClick === expected && extra.length === 0 ? 0 : 1);
