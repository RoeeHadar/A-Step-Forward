'use client';

import { motion } from 'framer-motion';
import type { ReactNode } from 'react';

export function Marquee({
  children,
  speed = 30,
  className = '',
}: {
  children: ReactNode;
  speed?: number;
  className?: string;
}) {
  return (
    <div className={`relative overflow-hidden ${className}`}>
      {/* AS-191: below 640px the ticker becomes a static wrapping chip list (nothing is cut off at the edges);
          from sm up it is the unchanged animated marquee. */}
      <motion.div
        className="flex shrink-0 gap-4 whitespace-nowrap max-sm:transform-none! max-sm:whitespace-normal"
        animate={{ x: ['0%', '-50%'] }}
        transition={{ duration: speed, ease: 'linear', repeat: Infinity }}
      >
        <div className="flex shrink-0 gap-4 max-sm:w-full max-sm:shrink max-sm:flex-wrap max-sm:justify-center max-sm:gap-2">{children}</div>
        <div className="flex shrink-0 gap-4 max-sm:hidden" aria-hidden>
          {children}
        </div>
      </motion.div>
      <div className="pointer-events-none absolute inset-y-0 start-0 w-16 bg-gradient-to-e from-background to-transparent max-sm:hidden" />
      <div className="pointer-events-none absolute inset-y-0 end-0 w-16 bg-gradient-to-w from-background to-transparent max-sm:hidden" />
    </div>
  );
}
