'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { SignedIn, SignedOut, UserButton, useUser } from '@clerk/nextjs';
import {
  Brain,
  CalendarDays,
  Languages,
  Menu,
  Moon,
  Shield,
  Sun,
  TrendingUp,
  Users,
  X,
} from 'lucide-react';
import { cn } from '@asf/ui';
import { useTheme } from '@/providers/theme-provider';
import { useI18n } from '@/providers/i18n-provider';
import { Logo } from '@/components/logo';
import { NotificationsBell } from '@/components/notifications-bell';
import { APP_NAV_ITEMS, isAppNavItemActive } from '@/lib/app-nav-items';
import type { Locale } from '@/i18n/config';

const otherLanguageName: Record<Locale, string> = { he: 'English', en: 'עברית' };

type NavLinkItem = { href: string; label: string; active: boolean };

function isClerkAdmin(user: ReturnType<typeof useUser>['user']): boolean {
  return (user?.publicMetadata?.role as string | undefined) === 'admin';
}

const iconButtonClass =
  'inline-flex h-10 w-10 items-center justify-center rounded-md text-muted-foreground transition-colors hover:text-foreground';

/**
 * The site's only menu. `signedIn` comes from shells that already know it on the
 * server, so the right links are there in the first HTML.
 */
export function SiteHeader({ signedIn }: { signedIn?: boolean }) {
  const pathname = usePathname();
  const { resolved, setTheme } = useTheme();
  const { messages, locale, setLocale } = useI18n();
  const { user } = useUser();
  const [menuOpen, setMenuOpen] = useState(false);

  const isAdmin = isClerkAdmin(user);
  const isSignedIn = signedIn ?? Boolean(user);
  const isEducatorShell = pathname.startsWith('/educator');
  const isAdminShell = pathname.startsWith('/admin');
  const isStaffShell = isEducatorShell || isAdminShell;

  const nav = messages.nav;
  const isDark = resolved === 'dark';
  const themeLabel = isDark ? messages.common.lightMode : messages.common.darkMode;
  const toggleTheme = () => setTheme(isDark ? 'light' : 'dark');
  const otherLocale: Locale = locale === 'he' ? 'en' : 'he';
  const toggleLocale = () => setLocale(otherLocale);

  useEffect(() => setMenuOpen(false), [pathname]);

  const under = (href: string) => pathname === href || pathname.startsWith(`${href}/`);

  let links: NavLinkItem[];
  if (isEducatorShell) {
    links = [
      { href: '/educator', label: nav.roster, active: pathname === '/educator' },
      {
        href: '/educator/notifications',
        label: nav.notifications,
        active: under('/educator/notifications'),
      },
      { href: '/educator/profile', label: nav.profile, active: under('/educator/profile') },
    ];
  } else if (isAdminShell) {
    links = [
      { href: '/admin', label: nav.admin, active: pathname === '/admin' },
      {
        href: '/admin/bookings',
        label: messages.book.adminBookingsCta,
        active: under('/admin/bookings'),
      },
      { href: '/learn', label: nav.learn, active: false },
    ];
  } else if (isSignedIn) {
    links = APP_NAV_ITEMS.map((item) => ({
      href: item.href,
      label: nav[item.labelKey],
      active: isAppNavItemActive(pathname, item),
    }));
  } else {
    links = [
      { href: '/learn', label: nav.learn, active: under('/learn') },
      { href: '/book', label: nav.book, active: under('/book') },
    ];
  }

  const brandHref = isEducatorShell
    ? '/educator'
    : isAdminShell
      ? '/admin'
      : isSignedIn
        ? '/app'
        : '/';

  // Learners have the bottom bar on phones; everyone else needs these links in the menu.
  const needsPhoneMenu = !isSignedIn || isStaffShell;

  return (
    <header className="sticky top-0 z-50 border-b border-border bg-background">
      <div className="mx-auto flex h-16 max-w-[75rem] items-center gap-2 px-5 sm:gap-4 lg:gap-8">
        <Link href={brandHref} className="shrink-0">
          <Logo locale={locale} />
        </Link>

        <nav
          className="hidden h-full flex-1 items-stretch gap-1 md:flex"
          aria-label={messages.common.mainNavigation}
        >
          {links.map((link) => (
            <Link
              key={link.href}
              href={link.href}
              aria-current={link.active ? 'page' : undefined}
              className={cn(
                'flex items-center border-y-[3px] border-transparent px-3 font-semibold transition-colors hover:text-foreground',
                link.active ? 'border-b-primary text-foreground' : 'text-muted-foreground',
              )}
            >
              {link.label}
            </Link>
          ))}
        </nav>

        <div className="ms-auto flex items-center gap-1">
          <SignedOut>
            <div className="hidden items-center gap-1 md:flex">
              <button
                type="button"
                onClick={toggleLocale}
                lang={otherLocale}
                className="h-10 rounded-md px-3 text-sm font-semibold text-muted-foreground transition-colors hover:text-foreground"
              >
                {otherLanguageName[locale]}
              </button>
              <button
                type="button"
                onClick={toggleTheme}
                aria-label={themeLabel}
                title={themeLabel}
                className={iconButtonClass}
              >
                {isDark ? <Sun className="h-5 w-5" /> : <Moon className="h-5 w-5" />}
              </button>
            </div>
            <Link
              href="/sign-in"
              className="hidden h-10 items-center whitespace-nowrap rounded-md px-2 font-semibold text-foreground hover:text-primary min-[380px]:inline-flex sm:px-3"
            >
              {nav.signIn}
            </Link>
            <Link
              href="/sign-up"
              className="inline-flex h-10 items-center whitespace-nowrap rounded-md bg-primary px-3 sm:px-4 font-bold text-primary-foreground transition-[filter] hover:brightness-110"
            >
              {nav.signUp}
            </Link>
          </SignedOut>

          <SignedIn>
            <NotificationsBell />
            <UserButton afterSignOutUrl="/">
              <UserButton.MenuItems>
                {[
                  ...(isStaffShell
                    ? []
                    : [
                        <UserButton.Link
                          key="progress"
                          label={nav.progress}
                          href="/app/progress"
                          labelIcon={<TrendingUp className="h-4 w-4" />}
                        />,
                        <UserButton.Link
                          key="memory"
                          label={nav.memory}
                          href="/app/memory"
                          labelIcon={<Brain className="h-4 w-4" />}
                        />,
                        <UserButton.Link
                          key="friends"
                          label={nav.friends}
                          href="/app/friends"
                          labelIcon={<Users className="h-4 w-4" />}
                        />,
                      ]),
                  ...(isAdmin
                    ? [
                        <UserButton.Link
                          key="admin"
                          label={nav.admin}
                          href="/admin"
                          labelIcon={<Shield className="h-4 w-4" />}
                        />,
                        <UserButton.Link
                          key="bookings"
                          label={messages.book.adminBookingsCta}
                          href="/admin/bookings"
                          labelIcon={<CalendarDays className="h-4 w-4" />}
                        />,
                      ]
                    : [
                        <UserButton.Link
                          key="book"
                          label={nav.book}
                          href="/book"
                          labelIcon={<CalendarDays className="h-4 w-4" />}
                        />,
                      ]),
                  <UserButton.Action
                    key="theme"
                    label={themeLabel}
                    labelIcon={
                      isDark ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />
                    }
                    onClick={toggleTheme}
                  />,
                  <UserButton.Action
                    key="language"
                    label={otherLanguageName[locale]}
                    labelIcon={<Languages className="h-4 w-4" />}
                    onClick={toggleLocale}
                  />,
                ]}
              </UserButton.MenuItems>
            </UserButton>
          </SignedIn>

          {needsPhoneMenu ? (
            <button
              type="button"
              className={cn(iconButtonClass, '-me-2 md:hidden')}
              aria-expanded={menuOpen}
              aria-controls="site-menu"
              aria-label={messages.common.mainNavigation}
              onClick={() => setMenuOpen((open) => !open)}
            >
              {menuOpen ? <X className="h-6 w-6" /> : <Menu className="h-6 w-6" />}
            </button>
          ) : null}
        </div>
      </div>

      {needsPhoneMenu && menuOpen ? (
        <nav
          id="site-menu"
          className="border-t border-border px-5 py-2 md:hidden"
          aria-label={messages.common.mainNavigation}
        >
          {links.map((link) => (
            <Link
              key={link.href}
              href={link.href}
              aria-current={link.active ? 'page' : undefined}
              onClick={() => setMenuOpen(false)}
              className="block border-b border-border py-3 font-semibold"
            >
              {link.label}
            </Link>
          ))}
          <SignedOut>
            <Link
              href="/sign-in"
              onClick={() => setMenuOpen(false)}
              className="block border-b border-border py-3 font-semibold min-[360px]:hidden"
            >
              {nav.signIn}
            </Link>
          </SignedOut>
          <div className="flex gap-6 py-3 text-muted-foreground">
            <button type="button" onClick={toggleLocale} lang={otherLocale}>
              {otherLanguageName[locale]}
            </button>
            <button type="button" onClick={toggleTheme}>
              {themeLabel}
            </button>
          </div>
        </nav>
      ) : null}
    </header>
  );
}
