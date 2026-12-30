import { isValidElement, type ComponentPropsWithoutRef } from 'react';
import katex from 'katex';
import type { Components, ExtraProps } from 'react-markdown';

/**
 * Formulas for react-markdown, with the same markup as rehype-katex.
 *
 * rehype-katex parses KaTeX's HTML back into a tree, and react-markdown then
 * makes one React element per tag. That was about half the server CPU of a
 * lesson page, so here KaTeX's HTML goes to the page as it is.
 */
export function KatexHtml({ tex, displayMode }: { tex: string; displayMode: boolean }) {
  let html: string;
  try {
    html = katex.renderToString(tex, { displayMode, strict: false, throwOnError: true });
  } catch (error) {
    // Unknown commands are shown in red inside the formula; a formula that
    // cannot be read at all is shown as its source, with the reason on hover.
    try {
      html = katex.renderToString(tex, { displayMode, strict: 'ignore', throwOnError: false });
    } catch {
      html = ''; // Not a reading error: thousands of nested brackets overflow the stack.
    }
    if (!html || html.startsWith('<span class="katex-error"')) {
      return (
        <span className="katex-error" title={String(error)} style={{ color: '#cc0000' }}>
          {tex}
        </span>
      );
    }
  }
  // KaTeX wraps every formula in one span; React makes that one, KaTeX the rest.
  const className = displayMode ? 'katex-display' : 'katex';
  const inner = html.slice(`<span class="${className}">`.length, -'</span>'.length);
  return <span className={className} dangerouslySetInnerHTML={{ __html: inner }} />;
}

/** Empty while the tutor is still writing: the opening $$ arrives before the formula. */
const texOf = (children: unknown) => String(children ?? '');
const isMath = (className: string | undefined) => (className ?? '').split(' ').includes('language-math');

function Code({ node, ...props }: ComponentPropsWithoutRef<'code'> & ExtraProps) {
  void node; // the parsed tree, not an HTML attribute
  return isMath(props.className) ? (
    <KatexHtml tex={texOf(props.children)} displayMode={false} />
  ) : (
    <code {...props} />
  );
}

/** Formulas on their own lines ($$ or a ```math block) arrive as code inside pre. */
function Pre({ node, ...props }: ComponentPropsWithoutRef<'pre'> & ExtraProps) {
  void node;
  const { children } = props;
  if (isValidElement<{ className?: string; children?: unknown }>(children) && isMath(children.props.className)) {
    return <KatexHtml tex={texOf(children.props.children)} displayMode />;
  }
  return <pre {...props} />;
}

export const mathComponents: Components = { code: Code, pre: Pre };
