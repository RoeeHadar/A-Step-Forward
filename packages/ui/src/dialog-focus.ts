/**
 * AS-188: keyboard focus management shared by every dialog, sheet and popover.
 * - On open, focus moves into the container (first focusable element, else the container itself).
 * - Escape closes the top-most open dialog only.
 * - A modal keeps Tab / Shift+Tab inside the container.
 * - On close, focus goes back to the element that had it before the dialog opened, unless the user
 *   already moved focus somewhere else.
 * Framework-free so it can be unit-tested with plain objects; `useDialogFocus` is the React wrapper.
 */
import { useEffect, useRef, type RefObject } from 'react';

export const FOCUSABLE_SELECTOR = [
  'a[href]',
  'button:not([disabled])',
  'input:not([disabled]):not([type="hidden"])',
  'select:not([disabled])',
  'textarea:not([disabled])',
  'summary',
  '[contenteditable="true"]',
  '[tabindex]:not([tabindex="-1"])',
].join(',');

type FocusableEl = HTMLElement;

function isShown(el: FocusableEl): boolean {
  if (el.hidden || el.closest('[inert],[aria-hidden="true"]')) return false;
  if (typeof el.getClientRects === 'function' && el.getClientRects().length === 0) return false;
  return true;
}

export function focusableIn(container: ParentNode): FocusableEl[] {
  return Array.from(container.querySelectorAll<FocusableEl>(FOCUSABLE_SELECTOR)).filter(isShown);
}

/** Element to focus for a Tab press inside a modal, or null to let the browser move focus. */
export function trapTarget(
  container: HTMLElement,
  active: Element | null,
  shift: boolean,
): FocusableEl | null {
  const items = focusableIn(container);
  if (items.length === 0) return container;
  const first = items[0]!;
  const last = items[items.length - 1]!;
  if (!active || !container.contains(active)) return shift ? last : first;
  if (!shift && active === last) return first;
  if (shift && (active === first || active === container)) return last;
  return null;
}

export interface DialogFocusOptions {
  modal: boolean;
  onClose?: () => void;
}

interface Controller {
  container: HTMLElement;
  opts: DialogFocusOptions;
}

const stack: Controller[] = [];

function onKeyDown(e: KeyboardEvent): void {
  const top = stack[stack.length - 1];
  if (!top) return;
  if (e.key === 'Escape' && top.opts.onClose) {
    e.preventDefault();
    e.stopPropagation();
    top.opts.onClose();
    return;
  }
  if (e.key === 'Tab' && top.opts.modal) {
    const doc = top.container.ownerDocument;
    const target = trapTarget(top.container, doc.activeElement, e.shiftKey);
    if (target) {
      e.preventDefault();
      target.focus();
    }
  }
}

/** Start managing focus for an open container; returns the release function for when it closes. */
export function activateDialogFocus(container: HTMLElement, opts: DialogFocusOptions): () => void {
  const doc = container.ownerDocument;
  const opener = doc.activeElement as FocusableEl | null;
  const ctl: Controller = { container, opts };
  if (stack.length === 0) doc.addEventListener('keydown', onKeyDown, true);
  stack.push(ctl);
  if (!container.contains(doc.activeElement)) {
    const first = focusableIn(container)[0];
    if (first) first.focus();
    else {
      if (!container.hasAttribute('tabindex')) container.setAttribute('tabindex', '-1');
      container.focus();
    }
  }
  return () => {
    const i = stack.indexOf(ctl);
    if (i >= 0) stack.splice(i, 1);
    if (stack.length === 0) doc.removeEventListener('keydown', onKeyDown, true);
    const now = doc.activeElement;
    const lost = !now || now === doc.body || now === doc.documentElement || container.contains(now);
    if (lost && opener && opener !== doc.body && opener.isConnected) opener.focus();
  };
}

/** React wrapper: manages focus while `open` is true and `ref` points at the dialog element. */
export function useDialogFocus(
  ref: RefObject<HTMLElement | null>,
  open: boolean,
  opts: DialogFocusOptions,
): void {
  const latest = useRef(opts);
  latest.current = opts;
  useEffect(() => {
    const el = ref.current;
    if (!open || !el) return;
    return activateDialogFocus(el, {
      modal: latest.current.modal,
      onClose: () => latest.current.onClose?.(),
    });
  }, [open, ref]);
}
