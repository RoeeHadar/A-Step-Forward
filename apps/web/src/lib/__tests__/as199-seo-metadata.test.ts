/**
 * AS-199 (R5 SEO): every public route has its own title + description in EN and HE, a self-referencing canonical, hreflang
 * he / en / x-default alternates (he = bare path, en = ?lang=en), and `?lang=` really selects the language (middleware ->
 * request header -> getServerLocale). Titles and descriptions are unique per language across the public routes.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { beforeEach, describe, expect, it, vi } from 'vitest';

let cookieLocale: string | undefined;
let headerLocale: string | null = null;
vi.mock('next/headers', () => ({
  cookies: async () => ({ get: () => (cookieLocale ? { value: cookieLocale } : undefined) }),
  headers: async () => ({ get: (k: string) => (k === 'x-asf-locale' ? headerLocale : null) }),
}));
vi.mock('@clerk/nextjs', () => ({ SignIn: () => null, SignUp: () => null }));
// Page UI / data modules are not under test here (only generateMetadata is called).
vi.mock('@/components/site-header', () => ({ SiteHeader: () => null }));
vi.mock('@/components/landing-hero', () => ({ LandingHero: () => null }));
vi.mock('@/components/ambient-background', () => ({ AmbientBackground: () => null }));
vi.mock('@/components/book-lesson-client', () => ({ BookLessonClient: () => null }));
vi.mock('@/components/book-status-client', () => ({ BookStatusClient: () => null }));
vi.mock('@/lib/auth', () => ({ getAuthContext: async () => null }));
vi.mock('@/lib/neon-db', () => ({ getPublicShareStats: async () => null }));

const SRC = join(__dirname, '..', '..');
const read = (p: string) => readFileSync(join(SRC, p), 'utf8');
const load = async <T>(p: string) => (await import(/* @vite-ignore */ '@/' + p)) as T;
type Meta = {
  title?: string | { absolute: string };
  description?: string;
  alternates?: { canonical?: string; languages?: Record<string, string> };
  openGraph?: { url?: string; title?: string; description?: string; locale?: string; images?: unknown };
  robots?: { index?: boolean };
};
type GM = { generateMetadata: (a?: unknown) => Promise<Meta> | Meta };

// Public routes whose generateMetadata has no DB/content dependency (route -> page module).
const SIMPLE: Array<[string, string, unknown?]> = [
  ['/', 'app/page'],
  ['/book', 'app/book/page'],
  ['/book/r/tok', 'app/book/r/[token]/page', { params: Promise.resolve({ token: 'tok' }) }],
  ['/sign-in', 'app/sign-in/[[...sign-in]]/page'],
  ['/sign-up', 'app/sign-up/[[...sign-up]]/page'],
  ['/privacy', 'app/privacy/page'],
  ['/terms', 'app/terms/page'],
  ['/accessibility', 'app/accessibility/page'],
  ['/progress/share/u1', 'app/progress/share/[userId]/page', { params: Promise.resolve({ userId: 'u1' }) }],
];
const titleOf = (m: Meta) => (typeof m.title === 'string' ? m.title : m.title?.absolute);

async function metaFor(locale: 'en' | 'he') {
  cookieLocale = locale;
  const out: Array<[string, Meta]> = [];
  for (const [route, mod, arg] of SIMPLE) {
    const m = await (await load<GM>(mod)).generateMetadata(arg);
    // Home: canonical/hreflang/og:url are rendered by <SeoLinks> (Next drops ?lang=en from "/" URLs); merge them for the checks.
    if (route === '/') {
      const seo = await load<{ localeAlternates: (p: string, l: 'en' | 'he') => Meta['alternates'] }>('lib/seo-page');
      expect(m.alternates, 'home metadata must not emit Next alternates').toBeUndefined();
      const alt = seo.localeAlternates('/', locale);
      out.push([route, { ...m, alternates: alt, openGraph: { ...m.openGraph, url: alt?.canonical } }]);
    } else out.push([route, m]);
  }
  return out;
}

describe('AS-199 SEO metadata', () => {
  beforeEach(() => {
    cookieLocale = undefined;
    headerLocale = null;
  });

  it('localizedUrl / localeAlternates: he = bare path, en = ?lang=en, x-default = he, canonical = own language', async () => {
    const seo = await load<{ localeAlternates: (p: string, l: 'en' | 'he') => Meta['alternates'] }>('lib/seo-page');
    const en = seo.localeAlternates('/privacy', 'en');
    const he = seo.localeAlternates('/privacy', 'he');
    expect(en?.canonical).toMatch(/^https:\/\/[^/]+\/privacy\?lang=en$/);
    expect(he?.canonical).toMatch(/^https:\/\/[^/]+\/privacy$/);
    expect(he?.languages).toEqual(en?.languages);
    expect(Object.keys(en?.languages ?? {}).sort()).toEqual(['en', 'he', 'x-default']);
    expect(en?.languages?.['x-default']).toBe(he?.canonical);
  });

  it('every simple public route: title, description, canonical, hreflang and og in EN and HE', async () => {
    for (const locale of ['en', 'he'] as const) {
      for (const [route, m] of await metaFor(locale)) {
        expect(titleOf(m), `${locale} ${route} title`).toBeTruthy();
        expect(m.description, `${locale} ${route} description`).toBeTruthy();
        expect(new URL(m.alternates!.canonical!).pathname, `${locale} ${route} canonical`).toBe(route);
        expect(new URL(m.alternates!.canonical!).search).toBe(locale === 'en' ? '?lang=en' : '');
        expect(Object.keys(m.alternates?.languages ?? {}).sort()).toEqual(['en', 'he', 'x-default']);
        expect(m.openGraph?.url).toBe(m.alternates?.canonical);
        expect(m.openGraph?.locale).toBe(locale === 'he' ? 'he_IL' : 'en_US');
        expect(m.openGraph?.images).toBeTruthy();
        if (locale === 'he') expect(`${titleOf(m)} ${m.description}`, `${route} he text`).toMatch(/[\u0590-\u05FF]/);
      }
    }
  });

  it('titles and descriptions are unique per language across public routes', async () => {
    for (const locale of ['en', 'he'] as const) {
      const metas = await metaFor(locale);
      const titles = metas.map(([, m]) => titleOf(m));
      const descs = metas.map(([, m]) => m.description);
      expect(new Set(titles).size, `${locale} titles ${titles.join(' | ')}`).toBe(titles.length);
      expect(new Set(descs).size, `${locale} descriptions`).toBe(descs.length);
    }
  });

  it('home page renders canonical, hreflang and og:url with ?lang=en intact (SeoLinks)', async () => {
    const { renderToStaticMarkup } = await import('react-dom/server');
    const { createElement } = await import('react');
    const { SeoLinks } = await load<{ SeoLinks: (p: { path: string; locale: 'en' | 'he' }) => unknown }>('components/seo-links');
    const en = renderToStaticMarkup(createElement(SeoLinks as never, { path: '/', locale: 'en' }));
    expect(en).toMatch(/<link rel="canonical" href="https:\/\/[^/"]+\/\?lang=en"\/>/);
    expect(en).toMatch(/<link rel="alternate" hrefLang="en" href="https:\/\/[^/"]+\/\?lang=en"\/>/);
    expect(en).toMatch(/<link rel="alternate" hrefLang="he" href="https:\/\/[^/"]+\/"\/>/);
    expect(en).toMatch(/<link rel="alternate" hrefLang="x-default" href="https:\/\/[^/"]+\/"\/>/);
    expect(en).toMatch(/<meta property="og:url" content="https:\/\/[^/"]+\/\?lang=en"\/>/);
    const he = renderToStaticMarkup(createElement(SeoLinks as never, { path: '/', locale: 'he' }));
    expect(he).toMatch(/<link rel="canonical" href="https:\/\/[^/"]+\/"\/>/);
  });

  it('the private booking-status link is noindex', async () => {
    cookieLocale = 'en';
    const m = await (await load<GM>('app/book/r/[token]/page')).generateMetadata({ params: Promise.resolve({ token: 't' }) });
    expect(m.robots?.index).toBe(false);
  });

  it('?lang= (request header from the middleware) wins over the cookie in getServerLocale', async () => {
    const { getServerLocale } = await load<{ getServerLocale: () => Promise<string> }>('i18n/locale-server');
    cookieLocale = 'he';
    headerLocale = 'en';
    expect(await getServerLocale()).toBe('en');
    headerLocale = 'bogus';
    expect(await getServerLocale()).toBe('he');
  });

  it('middleware maps ?lang=en|he to the request header and the locale cookie', () => {
    const src = read('middleware.ts');
    expect(src).toMatch(/searchParams\.get\(LOCALE_PARAM\)/);
    expect(src).toMatch(/requestHeaders\.set\(LOCALE_REQUEST_HEADER, lang\)/);
    expect(src).toMatch(/cookies\.set\(LOCALE_COOKIE, lang/);
  });

  it('DB-backed public pages (courses, course, lesson, Bagrut) build canonical + hreflang via localeAlternates/pageSeo', () => {
    for (const p of ['app/learn/page.tsx', 'app/learn/[subject]/page.tsx', 'app/learn/[subject]/concept/[conceptId]/page.tsx', 'app/learn/[subject]/bagrut/page.tsx']) {
      const src = read(p);
      expect(src, p).toMatch(/generateMetadata/);
      expect(src, p).toMatch(/localeAlternates\(|pageSeo\(/);
      expect(src, p).not.toMatch(/alternates: \{ canonical: url \}/);
    }
  });

  it('new SEO strings are server-only and exist in both languages (Hebrew text in he)', async () => {
    expect(read('lib/seo-copy.ts')).toMatch(/^import 'server-only';/);
    const { SEO_COPY } = await load<{ SEO_COPY: Record<string, { en: string; he: string }> }>('lib/seo-copy');
    for (const [k, v] of Object.entries(SEO_COPY)) {
      expect(v.en, k).toBeTruthy();
      expect(v.he, k).toMatch(/[\u0590-\u05FF]/);
    }
  });
});
