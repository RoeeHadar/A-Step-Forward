'use client';

import Link from 'next/link';
import { cn } from '@asf/ui';
import { useI18n } from '@/providers/i18n-provider';
import {
  WEB_LIVE_AGENTS,
  WEB_LIVE_AGENT_BLURBS,
  WEB_LIVE_AGENT_NAMES,
  type WebLiveAgent,
} from '@/lib/web-agents';

export function ChatAgentSwitcher({ activeAgent }: { activeAgent: WebLiveAgent }) {
  const { locale } = useI18n();
  const isHe = locale === 'he';
  const blurb = WEB_LIVE_AGENT_BLURBS[activeAgent][isHe ? 'he' : 'en'];

  return (
    <header className="flex flex-wrap items-baseline gap-x-6 gap-y-2">
      <nav className="-ms-2 flex" aria-label={isHe ? 'עם מי לדבר' : 'Who to talk to'}>
        {WEB_LIVE_AGENTS.map((name) => (
          <Link
            key={name}
            href={`/app/chat/${name}`}
            className={cn(
              'border-b-[3px] px-2 py-1 font-semibold sm:px-3',
              name === activeAgent
                ? 'border-primary text-foreground'
                : 'border-transparent text-muted-foreground hover:text-foreground',
            )}
            aria-current={name === activeAgent ? 'page' : undefined}
          >
            {WEB_LIVE_AGENT_NAMES[name][isHe ? 'he' : 'en']}
          </Link>
        ))}
      </nav>
      <p className="text-muted-foreground max-sm:hidden">{blurb}</p>
    </header>
  );
}
