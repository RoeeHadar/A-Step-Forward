import * as React from 'react';
import { cva, type VariantProps } from 'class-variance-authority';

import { cn } from './index';

/** A quiet word beside a title. Not a pill: status is read, not decorated. */
const badgeVariants = cva(
  'inline-flex items-center text-sm font-semibold',
  {
    variants: {
      variant: {
        default: 'text-primary',
        secondary: 'text-muted-foreground',
        outline: 'text-muted-foreground',
        success: 'text-primary',
        warning: 'text-accent-amber',
        destructive: 'text-destructive',
      },
    },
    defaultVariants: {
      variant: 'default',
    },
  },
);

export interface BadgeProps
  extends React.HTMLAttributes<HTMLSpanElement>,
    VariantProps<typeof badgeVariants> {}

export function Badge({ className, variant = 'default', ...props }: BadgeProps) {
  return <span className={cn(badgeVariants({ variant }), className)} {...props} />;
}
