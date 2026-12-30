import * as React from 'react';

import { cn } from './index';

export const Textarea = React.forwardRef<HTMLTextAreaElement, React.TextareaHTMLAttributes<HTMLTextAreaElement>>(
  ({ className, ...props }, ref) => <textarea ref={ref} className={cn('min-h-11 w-full rounded-md border border-border bg-background px-3 py-2 placeholder:text-muted-foreground focus-visible:border-primary focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-primary disabled:opacity-50', className)} {...props} />,
);
Textarea.displayName = 'Textarea';
