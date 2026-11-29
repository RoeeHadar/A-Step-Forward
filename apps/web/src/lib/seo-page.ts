import type { Metadata } from 'next';
import type { Locale } from '@/i18n/config';
import { LOCALE_PARAM } from '@/i18n/locale-param';
import { absoluteUrl } from '@/lib/site-url';
import { SITE_NAME, pageOpenGraph, pageTwitter } from '@/lib/site-metadata';

/** AS-199: absolute URL of `path` in `locale` (he = bare path, the default locale; en = `?lang=en`). */
export function localizedUrl(path: string, locale: Locale): string {
  const url = absoluteUrl(path);
  return locale === 'en' ? `${url}?${LOCALE_PARAM}=en` : url;
}

/** Self-referencing canonical for the page's language plus hreflang he / en / x-default (x-default = the bare path). */
export function localeAlternates(path: string, locale: Locale): NonNullable<Metadata['alternates']> {
  return {
    canonical: localizedUrl(path, locale),
    languages: { he: localizedUrl(path, 'he'), en: localizedUrl(path, 'en'), 'x-default': localizedUrl(path, 'he') },
  };
}

type PageSeo = {
  path: string;
  locale: Locale;
  title: string;
  description: string;
  /** Use `title` as the whole <title> (home page) instead of the layout template "%s · A Step Forward". */
  absoluteTitle?: boolean;
  ogType?: 'website' | 'article';
  robots?: Metadata['robots'];
  /** Home page only: canonical, hreflang and og:url come from <SeoLinks> (see components/seo-links.tsx). */
  linksInPage?: boolean;
};

/** Per-route metadata: title, description, canonical + hreflang, Open Graph (with og:locale) and Twitter card. */
export function pageSeo({ path, locale, title, description, absoluteTitle = false, ogType, robots, linksInPage = false }: PageSeo): Metadata {
  const fullTitle = absoluteTitle ? title : `${title} · ${SITE_NAME}`;
  return {
    title: absoluteTitle ? { absolute: title } : title,
    description,
    ...(linksInPage ? {} : { alternates: localeAlternates(path, locale) }),
    openGraph: pageOpenGraph({
      ...(ogType ? { type: ogType } : {}),
      ...(linksInPage ? {} : { url: localizedUrl(path, locale) }),
      title: fullTitle,
      description,
      locale: locale === 'he' ? 'he_IL' : 'en_US',
    }),
    twitter: pageTwitter({ title: fullTitle, description }),
    ...(robots ? { robots } : {}),
  };
}
