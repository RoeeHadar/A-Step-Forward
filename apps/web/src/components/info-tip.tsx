'use client';

import { HelpCircle } from 'lucide-react';
import { useEffect, useId, useReducer, useRef } from 'react';

/** AS-195: one state drives both aria-expanded and visibility. `false` = closed; otherwise the reason it is open:
 *  'click' (tap/click/Enter, toggles), 'focus' (keyboard focus), 'hover' (mouse pointer over the trigger). */
export type InfoTipState = false | 'click' | 'focus' | 'hover';
export type InfoTipEvent = 'press' | 'keyboard-focus' | 'blur' | 'mouse-enter' | 'mouse-leave' | 'escape' | 'outside';

export function infoTipReducer(state: InfoTipState, event: InfoTipEvent): InfoTipState {
  switch (event) {
    case 'press':
      // A tap/click/Enter/Space toggles it. Exception: opened by mouse hover, a click pins it open (so the click does not
      // hide what the pointer just revealed). Opened by keyboard focus, Enter closes it, so the key always changes state.
      return state === 'hover' ? 'click' : state ? false : 'click';
    case 'keyboard-focus':
      return state || 'focus';
    case 'mouse-enter':
      return state || 'hover';
    case 'mouse-leave':
      return state === 'hover' ? false : state;
    case 'blur':
    case 'escape':
    case 'outside':
      return false;
  }
}

/** The tooltip box is shown exactly when the state is open (no CSS hover/focus-within rules that could disagree). */
export function infoTipClass(open: boolean) {
  return `pointer-events-none absolute start-0 top-full z-20 mt-2 w-64 rounded-lg border border-border bg-surface-1 p-3 text-xs font-normal leading-relaxed text-foreground shadow-lg ${
    open ? 'block' : 'hidden'
  }`;
}

/** Help icon with an info box. A tap/click/Enter toggles it; keyboard focus and mouse hover show it; Escape (focus stays on
 *  the trigger), Tab away or a tap/click outside close it. */
export function InfoTip({ title, body }: { title: string; body: string }) {
  const [state, dispatch] = useReducer(infoTipReducer, false);
  const open = state !== false;
  const id = useId();
  const root = useRef<HTMLSpanElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!open) return;
    const away = (e: PointerEvent) => {
      if (root.current && !root.current.contains(e.target as Node)) dispatch('outside');
    };
    document.addEventListener('pointerdown', away);
    return () => document.removeEventListener('pointerdown', away);
  }, [open]);

  return (
    <span ref={root} className="relative inline-flex">
      <button
        ref={trigger}
        type="button"
        aria-label={title}
        aria-expanded={open}
        aria-describedby={id}
        onClick={() => dispatch('press')}
        onFocus={(e) => {
          // Only keyboard focus opens it; a tap also focuses the button and is handled by the click.
          if (e.currentTarget.matches(':focus-visible')) dispatch('keyboard-focus');
        }}
        onBlur={() => dispatch('blur')}
        onPointerEnter={(e) => {
          if (e.pointerType === 'mouse') dispatch('mouse-enter');
        }}
        onPointerLeave={(e) => {
          if (e.pointerType === 'mouse') dispatch('mouse-leave');
        }}
        onKeyDown={(e) => {
          if (e.key === 'Escape' && open) {
            e.stopPropagation();
            dispatch('escape');
            trigger.current?.focus();
          }
        }}
        className="-m-[5px] inline-flex rounded-full p-[5px] text-muted-foreground hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
      >
        <HelpCircle className="h-3.5 w-3.5" aria-hidden />
      </button>
      <span role="tooltip" id={id} className={infoTipClass(open)}>
        <span className="font-semibold">{title}</span>
        <span className="mt-1 block text-muted-foreground">{body}</span>
      </span>
    </span>
  );
}
