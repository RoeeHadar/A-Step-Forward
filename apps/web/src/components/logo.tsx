import { cn } from '@asf/ui';

/** A curve and the point that moves along it, with the name in the page's language. */
export function Logo({ locale, className }: { locale: 'he' | 'en'; className?: string }) {
  return (
    <span
      className={cn('font-display flex items-center gap-2.5 whitespace-nowrap text-lg', className)}
    >
      <svg width="28" height="28" viewBox="0 0 30 30" aria-hidden>
        <path d="M2 25C10 25 12 6 28 5" fill="none" stroke="currentColor" strokeWidth="3" />
        <circle cx="15.5" cy="13.5" r="5" className="fill-primary" />
      </svg>
      {locale === 'he' ? 'צעד קדימה' : 'A Step Forward'}
    </span>
  );
}
