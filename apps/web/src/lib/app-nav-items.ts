export type AppNavLabelKey = 'dashboard' | 'learn' | 'practice' | 'tests' | 'chat';

export type AppNavItem = {
  href: string;
  labelKey: AppNavLabelKey;
  /** Other path prefixes that belong to this destination. */
  also?: string[];
};

/**
 * The learner's five destinations: the top bar on wide screens, the bottom bar
 * on phones. Everything else (progress, memory, friends) is in the profile menu.
 */
export const APP_NAV_ITEMS: AppNavItem[] = [
  { href: '/app', labelKey: 'dashboard', also: ['/app/plan'] },
  { href: '/learn', labelKey: 'learn', also: ['/app/lessons'] },
  { href: '/app/practice', labelKey: 'practice' },
  { href: '/app/quiz', labelKey: 'tests', also: ['/app/tests', '/quiz'] },
  { href: '/app/chat/tutor', labelKey: 'chat', also: ['/app/chat'] },
];

function isUnder(pathname: string, prefix: string): boolean {
  return pathname === prefix || pathname.startsWith(`${prefix}/`);
}

export function isAppNavItemActive(pathname: string, item: AppNavItem): boolean {
  // '/app' is a prefix of every app route, so the home item matches exactly.
  const own = item.href === '/app' ? pathname === '/app' : isUnder(pathname, item.href);
  return own || (item.also ?? []).some((prefix) => isUnder(pathname, prefix));
}
