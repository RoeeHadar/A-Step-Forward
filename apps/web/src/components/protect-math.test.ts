/** Formulas that markdown used to break before KaTeX saw them. */
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { MarkdownMath } from '@/components/markdown-math';
import { protectMath } from '@/lib/protect-math';

const render = (md: string) => renderToStaticMarkup(createElement(MarkdownMath, null, md));
/** The LaTeX that KaTeX received, formula by formula. */
const formulas = (html: string) =>
  [...html.matchAll(/<annotation encoding="application\/x-tex">([\s\S]*?)<\/annotation>/g)].map((m) => m[1]);
const cells = (html: string) => [...html.matchAll(/<td[^>]*>([\s\S]*?)<\/td>/g)].map((m) => m[1] ?? '');

describe('a formula with | inside a table', () => {
  it('keeps the formula whole and every cell in place', () => {
    // From the lesson on analytic geometry; the distance formula was cut at the first |.
    const html = render(
      '| Task | Formula |\n|---|---|\n| Distance | $\\dfrac{|Ax_0+By_0+C|}{\\sqrt{A^2+B^2}}$ |\n| Slope | $m$ |',
    );
    expect(cells(html)).toHaveLength(4);
    expect(formulas(html)).toEqual(['\\dfrac{\\vert Ax_0+By_0+C\\vert }{\\sqrt{A^2+B^2}}', 'm']);
    expect(html.replace(/<annotation[\s\S]*?<\/annotation>/g, '')).not.toMatch(/\$|\\dfrac/);
  });

  it('keeps cells after the formula, and \\left| \\right|', () => {
    const html = render('| a | b | c |\n|:--|:-:|--:|\n| $\\left|x\\right|$ | $|y|$ | last |');
    expect(cells(html)).toHaveLength(3);
    expect(cells(html)[2]).toBe('last');
    expect(html).not.toContain('#cc0000');
  });

  it('leaves prices, norms, code and text outside tables alone', () => {
    for (const md of [
      '| a | b |\n|---|---|\n| $5 | $6 |',
      '|a|b|\n|---|---|\n|$5|$6|',
      '| a |\n|---|\n| $\\|v\\|$ |',
      '```\n| a |\n|---|\n| $|x|$ |\n```',
      'If $|x|<1$ then it converges.',
      // A dollar in one cell must not pair with one in the next.
      '| a | b |\n|---|---|\n| `$PATH` | `$HOME` |',
      '|a|b|\n|---|---|\n|$5|$x$|',
      '|a|b|\n|---|---|\n|5$|$x$|',
      '|a|b|\n|---|---|\n|5$|6$|',
      '| a | b |\n|---|---|\n| $5 | US$ |',
      '| a | b |\n|---|---|\n| $5/kg | 6$ |',
      '| a | b |\n|---|---|\n| $5 | `$x$` |',
    ]) {
      expect(protectMath(md)).toBe(md);
    }
  });
});

describe('a single bar inside a table', () => {
  it.each([
    ['conditional probability', 'P(A|B)', 'P(A\\vert B)'],
    ['limits of an integral', 'x^2|_0^1', 'x^2\\vert _0^1'],
    ['a sized bar', '\\left.x\\right|_0', '\\left.x\\right\\vert _0'],
  ])('%s', (_, tex, sent) => {
    const html = render(`| a | b |\n|---|---|\n| $${tex}$ | last |`);
    expect(formulas(html)).toEqual([sent]);
    expect(cells(html)[1]).toBe('last');
  });
});

describe('a dollar price inside a formula', () => {
  it('shows the price, not a red backslash', () => {
    const html = render('A jacket costs $\\$90$ after a $10\\%$ discount.');
    expect(formulas(html)).toEqual(['\\$90', '10\\%']);
    expect(html).not.toContain('#cc0000');
  });

  it('keeps the formulas that follow it', () => {
    const html = render('$\\$1500$ grows at $6\\%$ for $5$ years.');
    expect(formulas(html)).toEqual(['\\$1500', '6\\%', '5']);
  });

  it('leaves code and an ordinary price before it alone', () => {
    for (const md of [
      '~~~\n$\\$5$\n~~~',
      '```\n$\\$5$',
      '- ```\n  $\\$5$\n  ```',
      'It costs $5. With \\$2 off, solve $x+2=5$.',
    ]) {
      expect(protectMath(md)).toBe(md);
    }
  });

  it('leaves an escaped dollar in the text alone', () => {
    const md = 'It costs \\$5 and $x$ more, or \\$6 and $y$.';
    expect(protectMath(md)).toBe(md);
    expect(formulas(render(md))).toEqual(['x', 'y']);
  });
});
