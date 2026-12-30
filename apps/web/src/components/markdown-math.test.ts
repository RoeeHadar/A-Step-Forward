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
import { convertBracketMath } from '@/lib/bracket-math';
import { normalizeLatexInMarkdown } from '@/lib/normalize-latex';
import { protectMath } from '@/lib/protect-math';
import { MarkdownMath } from './markdown-math';

const withRehypeKatex = (text: string) =>
  renderToStaticMarkup(
    createElement(
      ReactMarkdown,
      {
        remarkPlugins: [remarkGfm, remarkMath],
        rehypePlugins: [[rehypeKatex, { strict: false, throwOnError: false }]],
      },
      // Both sides get it: rehype-katex has the same trouble with | in tables and with \$.
      protectMath(normalizeLatexInMarkdown(text)),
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

describe('formulas a model writes with \\( \\) and \\[ \\]', () => {
  // First what the model wrote, then the same text with dollar signs.
  it.each([
    ['inline in Hebrew', 'הנגזרת של \\(x^{2}\\) היא \\(2x\\).', 'הנגזרת של $x^{2}$ היא $2x$.'],
    [
      'on a line of its own',
      'לפי ההגדרה:\n\\[ \\frac{f(x+h)-f(x)}{h}=2x+h \\]\nולכן',
      'לפי ההגדרה:\n$$\n\\frac{f(x+h)-f(x)}{h}=2x+h\n$$\nולכן',
    ],
    ['over several lines', 'So:\n\n\\[\nx^2\n\n+ 1\n\\]\n\ndone', 'So:\n\n$$\nx^2\n+ 1\n$$\n\ndone'],
    ['in a numbered step', '1. Expand:\n   \\[x^2\\]\n2. Next', '1. Expand:\n   $$\n   x^2\n   $$\n2. Next'],
    ['a block in running text', 'so \\[x^2\\] holds', 'so\n$$\nx^2\n$$\nholds'],
    ['a block with a full stop', 'so\n\\[x \\tag{1}\\].', 'so\n$$\nx \\tag{1}.\n$$'],
    [
      'a block after a list marker',
      '- \\[\\begin{align*}a&=b\\\\c&=d\\end{align*}\\]\n- b',
      '- $$\n  \\begin{align*}a&=b\\\\c&=d\\end{align*}\n  $$\n- b',
    ],
    ['a block in a quote', '> Rule:\n> \\[\n> \\frac{a}{b}\n> \\]\n> ok', '> Rule:\n> $$\n> \\frac{a}{b}\n> $$\n> ok'],
    ['a block in bold', '**\\[x\\]**', '**$x$**'],
    ['ending in a dollar sign', 'Cost: \\(20\\$\\).', 'Cost: $$ 20\\$ $$.'],
    ['side by side', '\\(a\\)\\(b\\)', '$a$ $b$'],
    ['ending in a space command', '\\(x\\ \\)', '$$ x\\  $$'],
    [
      'between prices',
      'A pen is $3. Let \\(x\\) be pens, total $20, so \\(3x=20\\).',
      'A pen is \\$3. Let $$x$$ be pens, total \\$20, so $$3x=20$$.',
    ],
    [
      'between escaped prices',
      'A pen is \\$3. Let \\(x\\) be pens, total \\$20.',
      'A pen is \\$3. Let $$x$$ be pens, total \\$20.',
    ],
    ['after two prices', '$3 and $5, so \\(x\\)', '\\$3 and \\$5, so $$x$$'],
    [
      'after prices with the dollar last',
      'עט עולה 3$ ומחברת 8$. נסמן ב-\\(x\\), ואז $y=5$ וגם $z$.',
      'עט עולה 3\\$ ומחברת 8\\$. נסמן ב-$$x$$, ואז $y=5$ וגם $z$.',
    ],
    ['a number as the answer', 'So:\n\\[ 42 \\]', 'So:\n$$\n42\n$$'],
    ['a block followed by a dash', 'נקבל \\[x=2\\] - זו התשובה', 'נקבל $x=2$ - זו התשובה'],
    ['a sum of blocks', '\\[a\\] + \\[b\\]', '$a$ +\n$$\nb\n$$'],
    ['right after a dollar formula', '$a$\\(b\\)', '$a$ $b$'],
    ['a block in a quoted table', '> | a |\n> |---|\n> | \\[x\\] |', '> | a |\n> |---|\n> | $x$ |'],
    ['in a table', '| a |\n|---|\n| \\(x^2\\) |', '| a |\n|---|\n| $x^2$ |'],
    [
      'matrix rows with spacing',
      '\\[\\begin{pmatrix}1\\\\[4pt]2\\end{pmatrix}\\]',
      '$$\n\\begin{pmatrix}1\\\\[4pt]2\\end{pmatrix}\n$$',
    ],
    ['beside dollar formulas', '$a$ and \\(b\\) and $c$', '$a$ and $b$ and $c$'],
  ])('%s', (_, written, meant) => {
    expect(now(written)).toBe(now(meant));
    expect(now(written)).toMatch(/class="katex(-display)?"/);
    expect(now(written)).not.toContain('katex-error');
  });

  it('keeps a price next to a formula as a price', () => {
    expect(now('It costs $5 and \\(x^2\\) more')).toMatch(/^<p>It costs \$5 and <span class="katex">/);
  });

  it.each([
    ['inline code', 'Type `\\(x\\)` here'],
    ['a code block', '```\n\\[x\\]\n```'],
    ['an empty quoted block', '> \\[\n>\n> \\]'],
    ['a tilde code block', '~~~\n\\(x\\)\n~~~'],
    ['a longer code block', '````\n```\n\\(x\\)\n```\n````'],
    ['code still being written', '```\n\\(x\\) $5'],
    ['a reference, and a dollar block still being written', 'As \\[1\\] says:\n\n$$\n\\frac{1}{'],
    ['row spacing in a dollar formula', '$$\n\\begin{pmatrix}1\\\\[4pt]2\\end{pmatrix}\n$$'],
    ['a formula still being written', 'So \\(x^'],
    ['ordinary brackets', 'f(x) and [1, 2]'],
  ])('leaves %s alone', (_, text) => {
    expect(convertBracketMath(text)).toBe(text);
  });
});
