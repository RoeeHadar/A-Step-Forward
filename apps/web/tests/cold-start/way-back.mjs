/**
 * Leaves lessons in a real browser and checks that the way back returns to the
 * same line on the screen: node tests/cold-start/way-back.mjs [webDir] [screenshotDir]
 */
import path from 'node:path';
import { chromium } from '@playwright/test';
import { sessionToken, sleep, startServer, writeRows } from './lib.mjs';

const webDir = path.resolve(process.argv[2] ?? '.');
const shots = process.argv[3];
// A university lesson, so that it keeps links inside its text: the school lessons
// that are read one screen at a time have none.
const LESSON = '/learn/calculus_1/concept/continuity_uniform';
const server = await startServer(webDir, writeRows(webDir).dir);
await server.probe('?db=learner');
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH });
const problems = [];
const check = (ok, what) => {
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${what}`);
  if (!ok) problems.push(what);
};

/** The text under the menu: a position in pixels means nothing if the page above it changed height. */
const readingLine = (page) =>
  page.evaluate(() => {
    const blocks = [...document.querySelectorAll('article p, article h2, article li')];
    const el = blocks.find((b) => b.getBoundingClientRect().top > 130);
    return el && { text: el.textContent.slice(0, 60), top: Math.round(el.getBoundingClientRect().top) };
  });
const settled = async (page) => {
  let last = '';
  for (let same = 0, i = 0; same < 5 && i < 100; i += 1) {
    const now = await page.evaluate(() => `${location.pathname.includes('/concept/') && !document.querySelector('[data-typeset]') ? Math.random() : ''} ${location.pathname} ${Math.round(scrollY)} ${document.body.scrollHeight}`);
    same = now === last ? same + 1 : 0;
    last = now;
    await page.waitForTimeout(100);
  }
};
const sameLine = (a, b) => a && b && a.text === b.text && Math.abs(a.top - b.top) <= 3;

async function run(name, viewport) {
  const context = await browser.newContext({ viewport, hasTouch: viewport.width < 500, deviceScaleFactor: 2 });
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  const authorization = `Bearer ${sessionToken()}`;
  let slowMs = 0;
  await page.route('**/*', async (route) => {
    const request = route.request();
    if (new URL(request.url()).origin !== server.base) return route.abort();
    if (slowMs && request.url().includes('/_next/static/chunks/')) await sleep(slowMs);
    return route.continue({ headers: { ...request.headers(), authorization } });
  });
  const strip = page.locator('[data-way-back]');
  const shot = (what) => shots && page.screenshot({ path: path.join(shots, `${name}-${what}.png`) });
  const at = (pathname) => page.waitForURL((url) => url.pathname === pathname, { timeout: 15_000 });

  await page.goto(server.base + LESSON, { waitUntil: 'load' });
  await settled(page);
  check((await strip.count()) === 0, `${name}: no way back on the first lesson`);

  // A link to another lesson, inside the text.
  const link = page.locator('article section a[href*="/concept/"]').last();
  await link.evaluate((el) => window.scrollTo(0, el.getBoundingClientRect().top + scrollY - innerHeight / 2));
  await settled(page);
  const before = await readingLine(page);
  const other = new URL(await link.evaluate((el) => el.href)).pathname;
  await shot('1-reading');
  await link.click();
  await at(other);
  await strip.waitFor({ timeout: 15_000 });
  await settled(page);
  check((await page.evaluate(() => scrollY)) < 5, `${name}: the other lesson opens at its start`);
  await shot('2-other-lesson');
  await strip.locator('a').click();
  await at(LESSON);
  await settled(page);
  let after = await readingLine(page);
  check(sameLine(before, after), `${name}: strip returns to the same line (${JSON.stringify(before)} / ${JSON.stringify(after)})`);
  check((await strip.count()) === 0, `${name}: strip is gone after returning`);
  await shot('3-returned');

  // The browser's own Back button. Links in the text load the whole page.
  await link.click();
  await at(other);
  await settled(page);
  await page.goBack();
  await at(LESSON);
  await settled(page);
  after = await readingLine(page);
  check(sameLine(before, after), `${name}: browser Back returns to the same line (${JSON.stringify(after)})`);
  await page.reload({ waitUntil: 'load' });
  await settled(page);
  after = await readingLine(page);
  check(sameLine(before, after), `${name}: a reload keeps the same line (${JSON.stringify(after)})`);

  // On a slow connection the lesson can be scrolled before its scripts arrive.
  slowMs = 1500;
  await page.reload({ waitUntil: 'commit' });
  await page.waitForTimeout(700);
  await page.mouse.move(200, 400);
  await page.mouse.wheel(0, -900);
  await page.waitForTimeout(300);
  await page.waitForLoadState('load');
  slowMs = 0;
  await page.waitForTimeout(1500);
  await settled(page);
  after = await readingLine(page);
  check(!sameLine(before, after), `${name}: an early scroll is not pulled back to the saved line (${JSON.stringify(after)})`);

  // The tutor, by a link that does not load the whole page.
  const tutor = page.locator('article a[href^="/app/chat/tutor"]').first();
  await page.mouse.wheel(0, 50); // a learner's own scroll ends the return
  await tutor.evaluate((el) => window.scrollTo(0, el.getBoundingClientRect().top + scrollY - innerHeight / 2));
  await settled(page);
  const beforeTutor = await readingLine(page);
  await tutor.click();
  await at('/app/chat/tutor');
  await strip.waitFor({ timeout: 15_000 });
  await settled(page);
  const box = await page.locator('textarea').boundingBox();
  const bottomBar = viewport.width < 768 ? 60 : 0;
  check(box && box.y + box.height <= viewport.height - bottomBar, `${name}: the message box still fits on the screen`);
  await shot('4-tutor');
  await page.goBack();
  await at(LESSON);
  await settled(page);
  after = await readingLine(page);
  check(sameLine(beforeTutor, after), `${name}: browser Back returns from the tutor (${JSON.stringify(beforeTutor)} / ${JSON.stringify(after)})`);

  await tutor.click();
  await at('/app/chat/tutor');
  await page.reload({ waitUntil: 'load' });
  await strip.locator('a').click();
  await at(LESSON);
  await settled(page);
  after = await readingLine(page);
  check(sameLine(beforeTutor, after), `${name}: strip returns from the tutor, even after a reload there (${JSON.stringify(after)})`);

  // Closing the strip.
  await tutor.click();
  await at('/app/chat/tutor');
  await strip.locator('button').click();
  check((await strip.count()) === 0, `${name}: the strip can be closed`);
  check(errors.length === 0, `${name}: no page errors ${errors.join(' | ')}`);
  await context.close();
}

try {
  await Promise.all([
    run('desktop', { width: 1280, height: 800 }),
    run('phone', { width: 390, height: 844 }),
  ]);
} catch (err) {
  check(false, `stopped: ${err.message}`);
}
await browser.close();
await server.stop();
process.exit(problems.length ? 1 : 0);
