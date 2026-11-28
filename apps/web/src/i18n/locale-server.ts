import 'server-only';

import { cookies, headers } from 'next/headers';
import { LOCALE_REQUEST_HEADER } from './locale-param';
import { LOCALE_COOKIE, isLocale, resolveLocale } from './locale-storage';

export async function getServerLocale() {
  // AS-199: `?lang=en|he` (set by the middleware as a request header) wins, so each hreflang URL renders its language.
  const fromUrl = (await headers()).get(LOCALE_REQUEST_HEADER);
  if (isLocale(fromUrl)) return fromUrl;
  const cookieStore = await cookies();
  return resolveLocale(cookieStore.get(LOCALE_COOKIE)?.value);
}
