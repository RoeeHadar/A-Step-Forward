'use client';

import { useEffect, useState } from 'react';
import { ChevronDown } from 'lucide-react';
import { cn } from '@asf/ui';
import { MathText } from '@/components/lesson-reader';

export type ContentsItem = { id: string; title: string };

/** Index of the last heading above the line; the first section before any has passed. */
export function sectionAt(tops: number[], line: number): number {
  return Math.max(0, tops.filter((top) => top < line).length - 1);
}

/** Which section is being read: the last one whose heading has passed the top third. */
function useCurrentSection(ids: string[]): number {
  const [current, setCurrent] = useState(0);
  const key = ids.join('|');

  useEffect(() => {
    const elements = key
      .split('|')
      .map((id) => document.getElementById(id))
      .filter((el): el is HTMLElement => el !== null);
    const update = () => {
      const line = window.innerHeight * 0.3;
      setCurrent(sectionAt(elements.map((el) => el.getBoundingClientRect().top), line));
    };
    update();
    window.addEventListener('scroll', update, { passive: true });
    return () => window.removeEventListener('scroll', update);
  }, [key]);

  return current;
}

/** The lesson's sections: always open beside the text, folded above it on a phone. */
export function LessonContents({
  items,
  isHe,
  screen,
}: {
  items: ContentsItem[];
  isHe: boolean;
  /** For a lesson read one screen at a time: the open screen, and how to open another. */
  screen?: { current: number; go: (to: number) => void };
}) {
  const reading = useCurrentSection(screen ? [] : items.map((item) => item.id));
  const current = screen?.current ?? reading;
  const [open, setOpen] = useState(false);
  const label = isHe ? 'בשיעור הזה' : 'In this lesson';

  return (
    <nav aria-label={label}>
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        className="flex w-full items-center justify-between border-y border-border py-3 font-bold lg:hidden"
      >
        {label}
        <ChevronDown className={cn('h-5 w-5 transition-transform', open && 'rotate-180')} aria-hidden />
      </button>
      <ol className={cn('text-sm max-lg:border-b max-lg:border-border max-lg:py-2', !open && 'max-lg:hidden')}>
        {items.map((item, i) => (
          <li key={item.id}>
            <a
              href={`#${item.id}`}
              onClick={(e) => {
                setOpen(false);
                if (!screen) return;
                e.preventDefault();
                screen.go(i);
              }}
              aria-current={i === current ? 'location' : undefined}
              className={cn(
                'block px-2.5 py-1.5 leading-snug lg:-ms-2.5',
                i === current
                  ? 'bg-mark font-bold text-mark-foreground'
                  : 'text-muted-foreground hover:text-foreground',
              )}
            >
              <MathText text={item.title} />
            </a>
          </li>
        ))}
      </ol>
    </nav>
  );
}
