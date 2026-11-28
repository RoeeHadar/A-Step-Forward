'use client';

import { HelpCircle } from 'lucide-react';
import { useEffect, useId, useRef, useState } from 'react';

/** AS-193: the tooltip box is shown on hover/keyboard focus (CSS, unchanged) or when opened by tap/click (state). */
export function infoTipClass(open: boolean) {
  return `pointer-events-none absolute start-0 top-full z-20 mt-2 w-64 rounded-lg border border-border bg-surface-1 p-3 text-xs font-normal leading-relaxed text-foreground shadow-lg ${
    open ? 'block' : 'hidden group-hover:block group-focus-within:block'
  }`;
}

/** Help icon with an info box. Hover and keyboard focus show it as before; a tap/click on the icon toggles it (touch has
 *  no hover, AS-193); Escape or a tap outside closes it. */
export function InfoTip({ title, body }: { title: string; body: string }) {
  const [open, setOpen] = useState(false);
  const [dismissed, setDismissed] = useState(false);
  const id = useId();
  const root = useRef<HTMLSpanElement>(null);

  useEffect(() => {
    if (!open) return;
    const away = (e: PointerEvent) => {
      if (root.current && !root.current.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener('pointerdown', away);
    return () => document.removeEventListener('pointerdown', away);
  }, [open]);

  return (
    <span ref={root} className="group relative inline-flex">
      <button
        type="button"
        aria-label={title}
        aria-expanded={open}
        aria-describedby={id}
        onClick={() => {
          setDismissed(false);
          setOpen((o) => !o);
        }}
        onKeyDown={(e) => {
          if (e.key === 'Escape') {
            setOpen(false);
            setDismissed(true);
          }
        }}
        onBlur={() => setDismissed(false)}
        className="-m-[5px] inline-flex rounded-full p-[5px] text-muted-foreground hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
      >
        <HelpCircle className="h-3.5 w-3.5" aria-hidden />
      </button>
      <span role="tooltip" id={id} className={dismissed && !open ? `${infoTipClass(false)} group-focus-within:hidden!` : infoTipClass(open)}>
        <span className="font-semibold">{title}</span>
        <span className="mt-1 block text-muted-foreground">{body}</span>
      </span>
    </span>
  );
}
