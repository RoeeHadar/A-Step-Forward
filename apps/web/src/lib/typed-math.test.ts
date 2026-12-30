import katex from 'katex';
import { describe, expect, it } from 'vitest';
import { typedToLatex, typedToMarkdown } from './typed-math';

describe('typed maths', () => {
  it.each([
    ['x/sqrt(x^2+9)', '\\frac{x}{\\sqrt{x^{2}+9}}'],
    ['(2x+1)/(x-3)', '\\frac{2x+1}{x-3}'],
    ['3/4', '\\frac{3}{4}'],
    ['√(x)+√5', '\\sqrt{x}+\\sqrt{5}'],
    ['e^(2x)', 'e^{2x}'],
    ['x^12', 'x^{12}'],
    ['((x+1)/2)/(x)', '\\frac{\\frac{x+1}{2}}{x}'],
    ['2*sin(x)', '2\\cdot \\sin (x)'],
  ])('%s is drawn as maths', (typed, expected) => {
    expect(typedToLatex(typed)).toBe(expected);
    expect(() => katex.renderToString(expected)).not.toThrow();
  });

  it.each(['sqrt(x^2', '(x+1)/', 'x^', '/', '1/2/3', '^(', ')(', ''])(
    'survives "%s" while it is still being typed',
    (typed) => expect(typeof typedToLatex(typed)).toBe('string'),
  );

  it('keeps words as text around the maths', () => {
    expect(typedToMarkdown('הנגזרת היא 2x, ולכן\nx=3')).toBe('הנגזרת היא $2x$, ולכן\n\n$x=3$');
    expect(typedToMarkdown('כתבתי $x^2$')).toBe('כתבתי $x^2$');
    expect(typedToMarkdown('the slope is')).toBe('the slope is');
  });
});
