import Link from 'next/link';
import { cn } from '@asf/ui';

/** One line of the course index: number, name and note, optional count. */
export function CourseRow({
  href,
  code,
  name,
  note,
  count,
}: {
  href: string;
  code?: string;
  name: string;
  note?: string;
  count?: string;
}) {
  return (
    <Link
      href={href}
      // Every prefetch is a server call, and an index shows many rows.
      prefetch={false}
      className={cn(
        'group grid grid-cols-[minmax(0,1fr)_auto] items-baseline gap-x-5 border-t border-border py-4 last:border-b',
        code && 'sm:grid-cols-[9.5rem_minmax(0,1fr)_auto]',
      )}
    >
      {code ? (
        <span className="font-display col-span-2 text-xl text-primary sm:col-span-1 sm:text-2xl">
          <bdi>{code}</bdi>
        </span>
      ) : null}
      <span>
        <strong className="block text-lg leading-snug group-hover:text-primary group-hover:underline group-hover:underline-offset-4">
          {name}
        </strong>
        {note ? <span className="text-muted-foreground">{note}</span> : null}
      </span>
      {count ? <span className="text-sm text-muted-foreground">{count}</span> : null}
    </Link>
  );
}
