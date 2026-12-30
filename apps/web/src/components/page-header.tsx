'use client';

import type { ReactNode } from 'react';
import Link from 'next/link';
import { ArrowLeft } from 'lucide-react';
import { useI18n } from '@/providers/i18n-provider';

export function PageHeader({
  title,
  description,
  backHref,
  actions,
}: {
  title: string;
  description?: string;
  backHref?: string;
  /** Optional trailing controls (buttons, filters) aligned to the row end. */
  actions?: ReactNode;
}) {
  const { messages } = useI18n();

  return (
    <header className="mb-8">
      {backHref ? (
        <Link
          href={backHref}
          className="mb-3 inline-flex min-h-11 items-center gap-2 text-muted-foreground hover:text-foreground"
        >
          <ArrowLeft className="h-4 w-4 rtl:rotate-180" aria-hidden />
          {messages.common.back}
        </Link>
      ) : null}
      <div className="flex flex-wrap items-end justify-between gap-x-8 gap-y-4">
        <div>
          <h1 className="font-display text-3xl font-bold sm:text-4xl">{title}</h1>
          {description ? (
            <p className="mt-2 max-w-[65ch] text-pretty text-lg text-muted-foreground">{description}</p>
          ) : null}
        </div>
        {actions ? <div className="flex shrink-0 items-center gap-2">{actions}</div> : null}
      </div>
    </header>
  );
}
