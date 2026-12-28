/**
 * Opens a subject page in a real browser, scrolls through it and counts the
 * lesson requests sent before any click: node tests/cold-start/prefetch.mjs [webDir] [expected]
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
await browser.close();
await server.stop();
const expected = Number(process.argv[3] ?? 0);
console.log(`${cards} lesson cards, ${beforeClick} lesson requests before any click (expected ${expected}); clicking a card opens the lesson`);
process.exit(cards > 0 && beforeClick === expected ? 0 : 1);
