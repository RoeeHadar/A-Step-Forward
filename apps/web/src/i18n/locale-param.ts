/**
 * AS-199: the URL that selects a locale for one request, so each language has its own crawlable address for hreflang.
 * Hebrew (the default locale, what a visitor or crawler without a cookie gets) is the bare path; English is `?lang=en`.
 * The middleware turns `?lang=en|he` into this request header (and the locale cookie); getServerLocale reads it first.
 * Dependency-free so middleware (edge), server pages and tests can all import it.
 */
export const LOCALE_PARAM = 'lang';
export const LOCALE_REQUEST_HEADER = 'x-asf-locale';
