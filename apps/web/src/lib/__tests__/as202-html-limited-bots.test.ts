/**
 * AS-202 (crawler metadata in <head>): next.config `htmlLimitedBots` makes Next render metadata blocking in <head> for
 * crawlers. It must keep every entry of Next's own default list, add Googlebot (Next streams metadata into <body> for it),
 * and never match a normal browser, so browser output stays streamed exactly as before.
 */
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { HTML_LIMITED_BOT_UA_RE } from 'next/dist/shared/lib/router/utils/html-bots';
import { describe, expect, it } from 'vitest';

const CONFIG = pathToFileURL(join(__dirname, '..', '..', '..', 'next.config.mjs')).href;
const loadBots = async (): Promise<RegExp | undefined> => {
  const mod = (await import(/* @vite-ignore */ CONFIG)) as { default: { htmlLimitedBots?: RegExp } };
  return mod.default.htmlLimitedBots;
};
// Next compiles the config value with the 'i' flag at runtime (server/lib/streaming-metadata.js); test it the same way.
const asNext = (re: RegExp) => new RegExp(re.source, 'i');

const BOTS = {
  Googlebot: 'Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)',
  'Googlebot smartphone':
    'Mozilla/5.0 (Linux; Android 6.0.1; Nexus 5X Build/MMB29P) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)',
  Bingbot: 'Mozilla/5.0 (compatible; bingbot/2.0; +http://www.bing.com/bingbot.htm)',
  'Google-InspectionTool': 'Mozilla/5.0 (compatible; Google-InspectionTool/1.0;)',
  DuckDuckBot: 'DuckDuckBot/1.1; (+http://duckduckgo.com/duckduckbot.html)',
  YandexBot: 'Mozilla/5.0 (compatible; YandexBot/3.0; +http://yandex.com/bots)',
  facebookexternalhit: 'facebookexternalhit/1.1 (+http://www.facebook.com/externalhit_uatext.php)',
  GPTBot: 'Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko; compatible; GPTBot/1.2; +https://openai.com/gptbot)',
  ClaudeBot: 'Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko; compatible; ClaudeBot/1.0; +claudebot@anthropic.com)',
};
const BROWSERS = {
  'Chrome desktop': 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
  'Chrome Android': 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36',
  'Safari iPhone': 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1',
  Firefox: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:132.0) Gecko/20100101 Firefox/132.0',
  Edge: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36 Edg/131.0.0.0',
};

describe('AS-202 htmlLimitedBots', () => {
  it('is set in next.config', async () => {
    expect(await loadBots()).toBeInstanceOf(RegExp);
  });

  for (const [name, ua] of Object.entries(BOTS)) {
    it(`matches ${name}`, async () => {
      const re = await loadBots();
      expect(re && asNext(re).test(ua)).toBe(true);
    });
  }

  for (const [name, ua] of Object.entries(BROWSERS)) {
    it(`does not match ${name}`, async () => {
      const re = await loadBots();
      expect(re, 'htmlLimitedBots must be set').toBeInstanceOf(RegExp);
      expect(asNext(re as RegExp).test(ua)).toBe(false);
      expect(HTML_LIMITED_BOT_UA_RE.test(ua)).toBe(false);
    });
  }

  it("keeps every entry of Next's default list", async () => {
    const re = await loadBots();
    const ours = new Set((re?.source ?? '').split('|'));
    for (const alt of HTML_LIMITED_BOT_UA_RE.source.split('|')) expect(ours.has(alt), alt).toBe(true);
  });
});
