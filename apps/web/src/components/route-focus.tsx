'use client';

import { useEffect, useRef } from 'react';
import { usePathname } from 'next/navigation';

/** AS-188: true when a client-side route change left keyboard focus on nothing (body / a removed node). */
export function focusWasLost(doc: Document): boolean {
  const a = doc.activeElement;
  return !a || a === doc.body || a === doc.documentElement || !a.isConnected;
}

/** Where focus goes after a route change: the page's main landmark, else its first h1. */
export function routeFocusTarget(doc: Document): HTMLElement | null {
  return doc.querySelector<HTMLElement>('main') ?? doc.querySelector<HTMLElement>('h1');
}

/** Move focus to the new page when a route change dropped it; marks the target so it shows no ring. */
export function restoreRouteFocus(doc: Document): HTMLElement | null {
  if (!focusWasLost(doc)) return null;
  const t = routeFocusTarget(doc);
  if (!t) return null;
  if (!t.hasAttribute('tabindex')) {
    t.setAttribute('tabindex', '-1');
    t.setAttribute('data-route-focus', '');
  }
  t.focus({ preventScroll: true });
  return t;
}

/**
 * AS-188: after a client-side navigation the link that had focus is often unmounted, which drops
 * focus to <body> and sends the next Tab back to the top of the document. Put it on the new page.
 */
export function RouteFocus() {
  const pathname = usePathname();
  const first = useRef(true);
  useEffect(() => {
    if (first.current) {
      first.current = false;
      return;
    }
    const id = requestAnimationFrame(() => restoreRouteFocus(document));
    return () => cancelAnimationFrame(id);
  }, [pathname]);
  return null;
}
