/** The real header, rendered to HTML. Page address, theme, language, links and the sign-in service are stand-ins. */
import { readFileSync } from 'node:fs';
import { createElement, isValidElement, type ReactElement, type ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const state = vi.hoisted(() => ({
  pathname: '/',
  theme: 'light',
  signedIn: false,
  userButtonKeys: [] as Array<string | null>,
}));

vi.mock('next/navigation', () => ({ usePathname: () => state.pathname }));
vi.mock('next/link', () => ({
  default: (props: Record<string, unknown>) => createElement('a', props as never),
}));
vi.mock('@/providers/theme-provider', () => ({
  useTheme: () => ({ resolved: state.theme, setTheme: () => {} }),
}));
vi.mock('@/providers/i18n-provider', async () => {
  const { getMessages } = await import('@/i18n/messages');
  return { useI18n: () => ({ locale: 'en', messages: getMessages('en'), setLocale: () => {} }) };
});
vi.mock('@/components/notifications-bell', () => ({ NotificationsBell: () => null }));
vi.mock('@clerk/nextjs', () => {
  const nothing = () => null;
  // Clerk reads its menu from the children; the key decides when it reads them again.
  const SignedIn = ({ children }: { children: ReactNode }) => {
    const button = (Array.isArray(children) ? children : [children]).find(
      (c): c is ReactElement => isValidElement(c) && c.type === UserButton,
    );
    if (state.signedIn && button) state.userButtonKeys.push(button.key);
    return null;
  };
  const UserButton = Object.assign(() => null, { MenuItems: nothing, Link: nothing, Action: nothing });
  return {
    useUser: () => ({ user: state.signedIn ? { publicMetadata: {} } : null }),
    SignedIn,
    SignedOut: ({ children }: { children: ReactNode }) => (state.signedIn ? null : children),
    SignInButton: ({ children }: { children: ReactNode }) => children,
    UserButton,
  };
});

import { SiteHeader } from './site-header';

const render = () => renderToStaticMarkup(createElement(SiteHeader, { signedIn: state.signedIn }));
const links = (html: string) => [...html.matchAll(/href="([^"]+)"/g)].map((m) => m[1]);

beforeEach(() => {
  Object.assign(state, { pathname: '/', theme: 'light', signedIn: false, userButtonKeys: [] });
});

describe('site header', () => {
  it('gives a guest sign-in, sign-up and the open pages', () => {
    const html = render();
    expect(html).toContain('Sign in');
    expect(links(html)).toEqual(['/', '/learn', '/book', '/sign-up']);
  });

  it('shows sign-in at every phone width: in the bar from 380px, in the menu below it', () => {
    const source = readFileSync(new URL('./site-header.tsx', import.meta.url), 'utf8');
    const [inBar] = source.match(/hidden [^"]*min-\[(\d+)px\]:inline-flex/)!.slice(1);
    const [inMenu] = source.match(/min-\[(\d+)px\]:hidden/)!.slice(1);
    expect(inBar).toBe(inMenu);
  });

  it('gives a learner the five destinations', () => {
    Object.assign(state, { signedIn: true, pathname: '/app/practice' });
    const html = render();
    expect(links(html)).toEqual(['/', '/app', '/learn', '/app/practice', '/app/quiz', '/app/chat/tutor']);
    expect(html.match(/aria-current="page"/g)).toHaveLength(1);
  });

  it('offers no way out of a half-filled setup form', () => {
    Object.assign(state, { signedIn: true, pathname: '/onboarding' });
    expect(links(render())).toEqual(['/']);
  });

  it.each(['/', '/app', '/app/chat/tutor', '/learn', '/book', '/onboarding', '/educator', '/admin'])(
    'opens the homepage from the site icon when signed in on %s',
    (pathname) => {
      Object.assign(state, { signedIn: true, pathname });
      const icon = render().match(/<a [^>]*href="([^"]+)"[^>]*>(?:(?!<\/a>).)*A Step Forward<\/span><\/a>/);
      expect(icon?.[1]).toBe('/');
    },
  );

  it('keeps the teacher menu for teachers', () => {
    Object.assign(state, { signedIn: true, pathname: '/educator' });
    expect(links(render())).toEqual(['/', '/educator', '/educator/tasks', '/educator/tests', '/educator/notifications', '/educator/profile']);
  });

  it('has a phone menu wherever there is no bottom bar', () => {
    const hasMenu = (pathname: string) => {
      Object.assign(state, { signedIn: true, pathname });
      return render().includes('aria-expanded');
    };
    expect(hasMenu('/book')).toBe(true);
    expect(hasMenu('/u/someone')).toBe(true);
    expect(hasMenu('/app/progress')).toBe(false);
    expect(hasMenu('/learn')).toBe(false);
  });

  it('rebuilds the profile menu when the theme changes, or its theme button would work once', () => {
    state.signedIn = true;
    render();
    state.theme = 'dark';
    render();
    expect(state.userButtonKeys).toHaveLength(2);
    expect(state.userButtonKeys[0]).not.toBe(state.userButtonKeys[1]);
  });
});
