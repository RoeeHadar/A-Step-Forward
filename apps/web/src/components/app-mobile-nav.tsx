'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { cn } from '@asf/ui';
import { useI18n } from '@/providers/i18n-provider';
import { APP_NAV_ITEMS, isAppNavItemActive } from '@/lib/app-nav-items';

/** Phone version of the top menu: the same five destinations, within thumb reach. */
export function AppMobileNav() {
  const pathname = usePathname();
  const { messages } = useI18n();

  return (
    <nav
      className="fixed inset-x-0 bottom-0 z-40 border-t border-border bg-card pb-[env(safe-area-inset-bottom)] md:hidden"
      aria-label={messages.common.appNavigation}
    >
      <div className="mx-auto flex max-w-lg px-1">
        {APP_NAV_ITEMS.map((item) => {
          const active = isAppNavItemActive(pathname, item);
          return (
            <Link
              key={item.href}
              href={item.href}
              // On every page, and each prefetch is a server call.
              prefetch={false}
              aria-current={active ? 'page' : undefined}
              className={cn(
                'flex min-h-13 flex-1 items-center justify-center whitespace-nowrap border-y-[3px] border-transparent px-0.5 text-center text-sm font-semibold',
                active ? 'border-t-primary text-foreground' : 'text-muted-foreground',
              )}
            >
              {messages.nav[item.labelKey]}
            </Link>
          );
        })}
      </div>
    </nav>
  );
}
