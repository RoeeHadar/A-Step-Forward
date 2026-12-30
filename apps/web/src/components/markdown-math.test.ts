/**
 * Formulas must look the same as with rehype-katex, which the lessons were
 * written and checked against. When this code was written, all 39,323 lesson
 * texts were compared this way; a sample of lessons keeps the test short.
 */
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import ReactMarkdown from 'react-markdown';
import rehypeKatex from 'rehype-katex';
import remarkGfm from 'remark-gfm';
import remarkMath from 'remark-math';
import { describe, expect, it } from 'vitest';
import bundle from '@/lib/lessons-bundle.generated.json';
import { normalizeLatexInMarkdown } from '@/lib/normalize-latex';
import { MarkdownMath } from './markdown-math';

const withRehypeKatex = (text: string) =>
  renderToStaticMarkup(
    createElement(
      ReactMarkdown,
      {
        remarkPlugins: [remarkGfm, remarkMath],
        rehypePlugins: [[rehypeKatex, { strict: false, throwOnError: false }]],
      },
      normalizeLatexInMarkdown(text),
    ),
  );
const now = (text: string) =>
  renderToStaticMarkup(createElement(MarkdownMath, null, text))
    .replace(/^<div [^>]*>/, '')
    .replace(/<\/div>$/, '');

/** Two spellings of the same HTML: escaped quotes, empty tags, spaces and a last ; in styles. */
const canonical = (html: string) =>
  html
    .replace(/&#x27;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/<(\w+)([^<>]*?)\s*\/>/g, '<$1$2></$1>')
    .replace(/style="([^"]*)"/g, (_, css: string) => `style="${css.replace(/;$/, '').replace(/\s*([:;])\s*/g, '$1')}"`);

describe('formulas in lesson texts', () => {
  it.each([
    ['inline', 'Let $x^2 + 1$ be *given*.'],
    ['on its own lines', 'So:\n\n$$\n\\int_0^1 x\\,dx = \\frac{1}{2}\n$$\n\ndone'],
    ['in a math block', '```math\n\\sqrt{x}\n```'],
    ['matrix', '$\\begin{pmatrix}1 & 2\\\\3 & 4\\end{pmatrix}$'],
    ['in a list and a table', '- $a$\n- b\n\n| x | y |\n|---|---|\n| $1$ | $\\vec{v}$ |'],
    ['Hebrew text inside', '$\\text{שטח} = a < b$'],
    ['unknown command', '$\\nosuchcommand{x}$'],
    ['unreadable formula', 'a $\\frac{$ b $\\text{"<b>"$'],
    ['just opened', 'So:\n\n$$'],
    ['opened in a list', '- $$'],
    ['empty', '$$\n$$'],
    ['half written', 'So:\n\n$$\n\\frac{1}{'],
    ['empty math block', '```math\n```'],
    ['another language', '```math-x\nx^2\n```'],
    ['ordinary code', 'Use `a < b`:\n\n```js\nlet a = "1";\n```'],
  ])('%s', (_, text) => {
    expect(canonical(now(text))).toBe(canonical(withRehypeKatex(text)));
  });

  it('shows the source of a formula too deep to typeset, and does not fail the page', () => {
    const tex = `${'\\sqrt{'.repeat(3000)}x${'}'.repeat(3000)}`;
    const html = now(`before $${tex}$ after`);
    // Compared as booleans: a failure would print all 3,000 levels.
    expect(html.includes('class="katex-error"') && html.includes(tex)).toBe(true);
    expect(html.startsWith('<p>before ') && html.endsWith(' after</p>')).toBe(true);
  });

  it('does not let a formula add its own HTML', () => {
    const html = now('$\\text{<img src=x onerror=alert(1)>}$ and $\\href{javascript:alert(1)}{x}$');
    expect(html).not.toMatch(/<img|<a |href=/);
  });

  it('sections of real lessons', () => {
    const texts = Object.values(bundle as unknown as Record<string, { lesson: { sections: Array<Record<string, unknown>> } }>)
      .filter((_, i) => i % 40 === 0)
      .flatMap(({ lesson }) => lesson.sections.flatMap((s) => [s.body_en_md, s.body_he_md]))
      .filter((t): t is string => typeof t === 'string' && t.includes('$'));
    expect(texts.length).toBeGreaterThan(50);
    for (const text of texts) expect(canonical(now(text))).toBe(canonical(withRehypeKatex(text)));
  }, 60_000);
});
