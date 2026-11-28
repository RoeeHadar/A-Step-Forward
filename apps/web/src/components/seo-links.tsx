import type { Locale } from '@/i18n/config';
import { localeAlternates } from '@/lib/seo-page';

/**
 * AS-199: canonical + hreflang + og:url as plain elements (React 19 hoists them into <head>; server component, no client JS).
 * Only for the home page: Next's metadata resolver turns any URL whose pathname is "/" into the bare origin, which drops
 * `?lang=en` from the English canonical/alternate/og:url. Other pages use `alternates` in generateMetadata.
 */
export function SeoLinks({ path, locale }: { path: string; locale: Locale }) {
  const alt = localeAlternates(path, locale);
  const languages = Object.entries(alt.languages ?? {}) as Array<[string, string]>;
  return (
    <>
      <link rel="canonical" href={String(alt.canonical)} />
      {languages.map(([lang, href]) => (
        <link key={lang} rel="alternate" hrefLang={lang} href={href} />
      ))}
      <meta property="og:url" content={String(alt.canonical)} />
    </>
  );
}
