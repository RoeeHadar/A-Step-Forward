'use client';

import * as React from 'react';

import { cn } from './index';
import { useDialogFocus } from './dialog-focus';

export interface DialogProps {
  children?: React.ReactNode;
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
}

interface DialogCtx {
  titleId: string;
  onOpenChange?: (open: boolean) => void;
}

const DialogContext = React.createContext<DialogCtx | null>(null);

export function Dialog({ children, open = true, onOpenChange }: DialogProps) {
  const titleId = React.useId();
  const ctx = React.useMemo(() => ({ titleId, onOpenChange }), [titleId, onOpenChange]);
  return open ? <DialogContext.Provider value={ctx}>{children}</DialogContext.Provider> : null;
}

/**
 * AS-188: a real modal dialog (role, aria-modal, labelled by DialogTitle). Focus moves in on open,
 * Tab stays inside, Escape calls onOpenChange(false) and focus returns to the opener on close.
 */
export const DialogContent = React.forwardRef<HTMLDivElement, React.HTMLAttributes<HTMLDivElement>>(
  ({ className, ...props }, ref) => {
    const ctx = React.useContext(DialogContext);
    const inner = React.useRef<HTMLDivElement | null>(null);
    const setRef = React.useCallback(
      (node: HTMLDivElement | null) => {
        inner.current = node;
        if (typeof ref === 'function') ref(node);
        else if (ref) ref.current = node;
      },
      [ref],
    );
    useDialogFocus(inner, true, {
      modal: true,
      onClose: ctx?.onOpenChange ? () => ctx.onOpenChange?.(false) : undefined,
    });
    return (
      <div
        ref={setRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={ctx?.titleId}
        tabIndex={-1}
        className={cn(className)}
        {...props}
      />
    );
  },
);
DialogContent.displayName = 'DialogContent';

export const DialogHeader = React.forwardRef<HTMLDivElement, React.HTMLAttributes<HTMLDivElement>>(
  ({ className, ...props }, ref) => <div ref={ref} className={cn(className)} {...props} />,
);
DialogHeader.displayName = 'DialogHeader';

export const DialogTitle = React.forwardRef<HTMLHeadingElement, React.HTMLAttributes<HTMLHeadingElement>>(
  ({ className, children, ...props }, ref) => {
    const ctx = React.useContext(DialogContext);
    return (
      <h2 ref={ref} id={ctx?.titleId} className={cn(className)} {...props}>
        {children}
      </h2>
    );
  },
);
DialogTitle.displayName = 'DialogTitle';
