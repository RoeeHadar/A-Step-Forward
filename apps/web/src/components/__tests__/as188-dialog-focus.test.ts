/**
 * AS-188: keyboard focus for dialogs (packages/ui dialog-focus + Dialog) and route changes (RouteFocus).
 * Node environment (no jsdom on the box), so the DOM is a small fake: elements know their children,
 * focus() sets document.activeElement, and keydown listeners are called directly.
 */
import { describe, it, expect } from 'vitest';
import {
  activateDialogFocus,
  focusableIn,
  trapTarget,
} from '../../../../../packages/ui/src/dialog-focus';
import { Dialog, DialogContent, DialogTitle } from '../../../../../packages/ui/src/dialog';
import { focusWasLost, restoreRouteFocus, routeFocusTarget } from '../route-focus';

// packages/ui resolves its own React copy (pnpm), so render with that copy: one React for the hooks.
const UI_MODULES = new URL('../../../../../packages/ui/node_modules/', import.meta.url).href;
const { createElement } = (await import(`${UI_MODULES}react/index.js`)) as typeof import('react');
const { renderToStaticMarkup } = (await import(
  `${UI_MODULES}react-dom/server.node.js`
)) as typeof import('react-dom/server');

type Listener = (e: FakeKey) => void;
interface FakeKey {
  key: string;
  shiftKey: boolean;
  defaultPrevented: boolean;
  preventDefault(): void;
  stopPropagation(): void;
}

class FakeDoc {
  activeElement: FakeEl | null = null;
  body: FakeEl;
  documentElement: FakeEl;
  listeners: Listener[] = [];
  constructor() {
    this.documentElement = new FakeEl(this, 'html');
    this.body = new FakeEl(this, 'body');
    this.documentElement.append(this.body);
    this.activeElement = this.body;
  }
  addEventListener(_t: string, fn: Listener) {
    this.listeners.push(fn);
  }
  removeEventListener(_t: string, fn: Listener) {
    this.listeners = this.listeners.filter((f) => f !== fn);
  }
  querySelector(sel: string) {
    return this.documentElement.querySelectorAll(sel)[0] ?? null;
  }
  press(key: string, shiftKey = false): FakeKey {
    const e: FakeKey = {
      key,
      shiftKey,
      defaultPrevented: false,
      preventDefault() {
        this.defaultPrevented = true;
      },
      stopPropagation() {},
    };
    for (const fn of [...this.listeners]) fn(e);
    return e;
  }
}

class FakeEl {
  children: FakeEl[] = [];
  parent: FakeEl | null = null;
  attrs = new Map<string, string>();
  hidden = false;
  constructor(
    public ownerDocument: FakeDoc,
    public tag: string,
  ) {}
  append(...els: FakeEl[]) {
    for (const el of els) {
      el.parent = this;
      this.children.push(el);
    }
    return this;
  }
  remove() {
    if (this.parent) this.parent.children = this.parent.children.filter((c) => c !== this);
    this.parent = null;
  }
  get isConnected(): boolean {
    if (this === this.ownerDocument.documentElement) return true;
    return this.parent ? this.parent.isConnected : false;
  }
  focus() {
    this.ownerDocument.activeElement = this;
  }
  contains(o: unknown): boolean {
    for (let n = o as FakeEl | null; n; n = n.parent) if (n === this) return true;
    return false;
  }
  closest() {
    return null;
  }
  getClientRects() {
    return this.isConnected ? [{}] : [];
  }
  hasAttribute(k: string) {
    return this.attrs.has(k);
  }
  getAttribute(k: string) {
    return this.attrs.get(k) ?? null;
  }
  setAttribute(k: string, v: string) {
    this.attrs.set(k, v);
  }
  private all(): FakeEl[] {
    return this.children.flatMap((c) => [c, ...c.all()]);
  }
  // Only what the code under test asks for: the focusable selector list, 'main' and 'h1'.
  querySelectorAll(sel: string): FakeEl[] {
    if (sel === 'main' || sel === 'h1') return this.all().filter((e) => e.tag === sel);
    return this.all().filter(
      (e) =>
        ['button', 'a', 'input', 'textarea', 'select'].includes(e.tag) ||
        (e.attrs.has('tabindex') && e.attrs.get('tabindex') !== '-1'),
    );
  }
}

function setup() {
  const doc = new FakeDoc();
  const opener = new FakeEl(doc, 'button');
  const dialog = new FakeEl(doc, 'div');
  const first = new FakeEl(doc, 'a');
  const middle = new FakeEl(doc, 'button');
  const last = new FakeEl(doc, 'button');
  dialog.append(first, middle, last);
  doc.body.append(opener, dialog);
  opener.focus();
  const el = dialog as unknown as HTMLElement;
  return { doc, opener, dialog, el, first, middle, last };
}

describe('dialog-focus (AS-188)', () => {
  it('moves focus into the dialog on open', () => {
    const { doc, el, first } = setup();
    const release = activateDialogFocus(el, { modal: true });
    expect(doc.activeElement).toBe(first);
    release();
  });

  it('focuses the container itself when it has no focusable child', () => {
    const doc = new FakeDoc();
    const box = new FakeEl(doc, 'div');
    doc.body.append(box);
    const release = activateDialogFocus(box as unknown as HTMLElement, { modal: false });
    expect(doc.activeElement).toBe(box);
    expect(box.getAttribute('tabindex')).toBe('-1');
    release();
  });

  it('modal: Tab wraps last -> first and Shift+Tab first -> last', () => {
    const { doc, el, first, last } = setup();
    const release = activateDialogFocus(el, { modal: true });
    last.focus();
    expect(doc.press('Tab').defaultPrevented).toBe(true);
    expect(doc.activeElement).toBe(first);
    expect(doc.press('Tab', true).defaultPrevented).toBe(true);
    expect(doc.activeElement).toBe(last);
    release();
  });

  it('modal: Tab in the middle is left to the browser', () => {
    const { doc, el, middle } = setup();
    const release = activateDialogFocus(el, { modal: true });
    middle.focus();
    expect(doc.press('Tab').defaultPrevented).toBe(false);
    release();
  });

  it('non-modal: Tab is never trapped', () => {
    const { doc, el, last } = setup();
    const release = activateDialogFocus(el, { modal: false });
    last.focus();
    expect(doc.press('Tab').defaultPrevented).toBe(false);
    release();
  });

  it('Escape calls onClose, only for the top-most dialog', () => {
    const { doc, el } = setup();
    const calls: string[] = [];
    const r1 = activateDialogFocus(el, { modal: true, onClose: () => calls.push('outer') });
    const inner = new FakeEl(doc, 'div').append(new FakeEl(doc, 'button'));
    doc.body.append(inner);
    const r2 = activateDialogFocus(inner as unknown as HTMLElement, {
      modal: true,
      onClose: () => calls.push('inner'),
    });
    doc.press('Escape');
    expect(calls).toEqual(['inner']);
    r2();
    doc.press('Escape');
    expect(calls).toEqual(['inner', 'outer']);
    r1();
    expect(doc.listeners).toHaveLength(0);
  });

  it('returns focus to the opener when the dialog closes (node removed)', () => {
    const { doc, el, dialog, opener } = setup();
    const release = activateDialogFocus(el, { modal: true });
    dialog.remove();
    doc.activeElement = doc.body;
    release();
    expect(doc.activeElement).toBe(opener);
  });

  it('does not steal focus back if the user already moved it elsewhere', () => {
    const { doc, el, opener } = setup();
    const other = new FakeEl(doc, 'button');
    doc.body.append(other);
    const release = activateDialogFocus(el, { modal: false });
    other.focus();
    release();
    expect(doc.activeElement).toBe(other);
    expect(doc.activeElement).not.toBe(opener);
  });

  it('trapTarget / focusableIn on an empty container return the container', () => {
    const doc = new FakeDoc();
    const box = new FakeEl(doc, 'div');
    doc.body.append(box);
    const el = box as unknown as HTMLElement;
    expect(focusableIn(el)).toHaveLength(0);
    expect(trapTarget(el, null, false)).toBe(box);
  });
});

describe('Dialog markup (AS-188)', () => {
  it('DialogContent is a labelled modal dialog', () => {
    const html = renderToStaticMarkup(
      createElement(
        Dialog,
        { open: true },
        createElement(DialogContent, { className: 'x' }, createElement(DialogTitle, null, 'Menu')),
      ),
    );
    expect(html).toContain('role="dialog"');
    expect(html).toContain('aria-modal="true"');
    const labelled = /aria-labelledby="([^"]+)"/.exec(html)?.[1];
    expect(labelled).toBeTruthy();
    const title = /<h2([^>]*)>Menu<\/h2>/.exec(html)?.[1] ?? '';
    expect(title).toContain(`id="${labelled}"`);
  });

  it('renders nothing when closed', () => {
    const html = renderToStaticMarkup(
      createElement(Dialog, { open: false }, createElement(DialogContent, null, 'x')),
    );
    expect(html).toBe('');
  });
});

describe('RouteFocus (AS-188)', () => {
  it('moves lost focus to main and marks it as a non-control target', () => {
    const doc = new FakeDoc();
    const main = new FakeEl(doc, 'main');
    doc.body.append(main.append(new FakeEl(doc, 'h1')));
    const d = doc as unknown as Document;
    expect(focusWasLost(d)).toBe(true);
    expect(routeFocusTarget(d)).toBe(main);
    expect(restoreRouteFocus(d)).toBe(main);
    expect(doc.activeElement).toBe(main);
    expect(main.getAttribute('tabindex')).toBe('-1');
    expect(main.hasAttribute('data-route-focus')).toBe(true);
  });

  it('leaves focus alone when it is still on a connected element', () => {
    const doc = new FakeDoc();
    const link = new FakeEl(doc, 'a');
    doc.body.append(new FakeEl(doc, 'main'), link);
    link.focus();
    expect(restoreRouteFocus(doc as unknown as Document)).toBeNull();
    expect(doc.activeElement).toBe(link);
  });

  it('treats focus on a removed node as lost', () => {
    const doc = new FakeDoc();
    const link = new FakeEl(doc, 'a');
    doc.body.append(link);
    link.focus();
    link.remove();
    expect(focusWasLost(doc as unknown as Document)).toBe(true);
  });
});
