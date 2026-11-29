'use client';

import { useAnimate, useReducedMotion, type AnimationPlaybackControls } from 'framer-motion';
import { Pause, Play } from 'lucide-react';
import { useEffect, useRef, useState, type ReactNode } from 'react';

/** Below this width (Tailwind `sm`) the ticker is a static wrapping chip list (AS-191), so it must not animate (AS-193). */
export const MARQUEE_STATIC_QUERY = '(max-width: 639.98px)';

/** AS-193 (WCAG 2.2.2): the ticker only moves when the user has not asked for reduced motion, the viewport is from `sm`
 *  up, and the user has not paused it. */
export function marqueeShouldAnimate({ reducedMotion, narrow, paused }: { reducedMotion: boolean | null; narrow: boolean; paused: boolean }) {
  return !reducedMotion && !narrow && !paused;
}

function useNarrow() {
  const [narrow, setNarrow] = useState(false);
  useEffect(() => {
    const mq = window.matchMedia(MARQUEE_STATIC_QUERY);
    const on = () => setNarrow(mq.matches);
    on();
    mq.addEventListener('change', on);
    return () => mq.removeEventListener('change', on);
  }, []);
  return narrow;
}

export function Marquee({
  children,
  speed = 30,
  className = '',
  pauseLabel,
  playLabel,
}: {
  children: ReactNode;
  speed?: number;
  className?: string;
  /** Accessible names of the pause/play toggle (localised by the caller). */
  pauseLabel: string;
  playLabel: string;
}) {
  const [scope, animate] = useAnimate<HTMLDivElement>();
  const reducedMotion = useReducedMotion();
  const narrow = useNarrow();
  const [paused, setPaused] = useState(false);
  const controls = useRef<AnimationPlaybackControls | null>(null);
  const still = !!reducedMotion || narrow;

  // The loop exists only while motion is allowed at all (no reduced motion, >= sm); otherwise the track stays static.
  useEffect(() => {
    if (still || !scope.current) return;
    const el = scope.current;
    const a = animate(el, { x: ['0%', '-50%'] }, { duration: speed, ease: 'linear', repeat: Infinity });
    controls.current = a;
    return () => {
      a.stop();
      controls.current = null;
      el.style.transform = '';
    };
  }, [still, speed, animate, scope]);

  // Pause freezes the ticker in place; play resumes from there.
  useEffect(() => {
    const a = controls.current;
    if (!a) return;
    if (marqueeShouldAnimate({ reducedMotion, narrow, paused })) a.play();
    else a.pause();
  }, [paused, still, reducedMotion, narrow]);

  return (
    <div className={`relative overflow-hidden ${className}`}>
      {/* AS-191: below 640px the ticker becomes a static wrapping chip list (nothing is cut off at the edges);
          from sm up it is the animated marquee. AS-193: no animation below sm or under prefers-reduced-motion,
          and a keyboard-reachable pause/play toggle while it can move. */}
      <div
        ref={scope}
        className="flex shrink-0 gap-4 whitespace-nowrap max-sm:transform-none! motion-reduce:transform-none! max-sm:whitespace-normal"
      >
        <div className="flex shrink-0 gap-4 max-sm:w-full max-sm:shrink max-sm:flex-wrap max-sm:justify-center max-sm:gap-2">{children}</div>
        <div className="flex shrink-0 gap-4 max-sm:hidden" aria-hidden>
          {children}
        </div>
      </div>
      <div className="pointer-events-none absolute inset-y-0 start-0 w-16 bg-gradient-to-e from-background to-transparent max-sm:hidden" />
      <div className="pointer-events-none absolute inset-y-0 end-0 w-16 bg-gradient-to-w from-background to-transparent max-sm:hidden" />
      {(
        <button
          type="button"
          onClick={() => setPaused((p) => !p)}
          aria-label={paused ? playLabel : pauseLabel}
          title={paused ? playLabel : pauseLabel}
          className="absolute end-1 top-1/2 inline-flex h-8 w-8 -translate-y-1/2 items-center justify-center rounded-full border border-border bg-surface-1 text-muted-foreground shadow-sm transition-colors hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background max-sm:hidden motion-reduce:hidden"
        >
          {paused ? <Play className="h-3.5 w-3.5" aria-hidden /> : <Pause className="h-3.5 w-3.5" aria-hidden />}
        </button>
      )}
    </div>
  );
}
