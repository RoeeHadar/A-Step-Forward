import { describe, expect, it } from 'vitest';
import { compareMath, compareWithAccepted, parseFormula } from './math-equal';

describe('compareMath', () => {
  it.each([
    ['8x cos(4x^2+1)', '8*x*cos(4*x**2 + 1)'],
    ['$8x\\cos(4x^2+1)$', '8 x \\cos{\\left(4 x^{2} + 1 \\right)}'],
    ["f'(x) = 20x³ − 6x² + 7", '20*x**3 - 6*x**2 + 7'],
    ['x/sqrt(x^2+9)', '\\frac{2x}{2\\sqrt{x^{2}+9}}'],
    ['x/√(x²+9)', '\\dfrac{x}{\\sqrt{x^2+9}}'],
    ['e^x(2x+x^2)', 'x**2*exp(x) + 2*x*exp(x)'],
    ['2 sin x cos x', 'sin(2x)'],
    ['sin^2 x + cos^2 x', '1'],
    ['-2x sin(x^2+1)', '-\\sin(x^2+1)\\cdot 2x'],
    ['1/2x', 'x/2'],
    ['3/4', '0.75'],
    ['9pi', '9π'],
    ['x=2, x=-3', '-3, 2'],
    ['x=2 או x=-3', 'x=-3 or x=2'],
    ['( -1 , 5 )', '(-1, 5)'],
    ['y = 5', '5'],
    ['\\frac{\\frac{1}{2}}{3}', '1/6'],
    ['|x-1|', '|1-x|'],
    ['\\sqrt[3]{8}', '2'],
    ['MR^2', 'M R^2'],
  ])('%s equals %s', (a, b) => expect(compareMath(a, b)).toBe('equal'));

  it.each([
    ['1/(2sqrt(x^2+9))', 'x/sqrt(x^2+9)'],
    ['x^3 e^x', 'x**3*exp(x) + 3*x**2*exp(x)'],
    ['2x', '3x'],
    ['x=2', 'x=2, x=-3'],
    ['(5, -1)', '(-1, 5)'],
    ['0', '0.5'],
    ['ln x', 'log x'],
    ['-x^2', '(-x)^2'],
  ])('%s differs from %s', (a, b) => expect(compareMath(a, b)).toBe('different'));

  it.each([
    ['יורד', 'decreases'],
    ['both', '2'],
    ['x > 3', 'x > 3'],
    ['±2', '2, -2'],
    ['2x +', '2x'],
    ['', '5'],
    ['log_b y', 'log_b y'],
  ])('does not judge %s against %s', (a, b) => expect(compareMath(a, b)).toBe('unknown'));

  it('reads nothing dangerous', () => {
    for (const s of ['constructor', 'process.exit()', '(((((', '2^2^2^2^2^2', '__proto__']) {
      expect(() => parseFormula(s)?.evaluate({})).not.toThrow();
    }
  });

  it('leaves an answer to the checker when a word is also accepted', () => {
    expect(compareWithAccepted('x', ['y', 'the slope'])).toBe('unknown');
    expect(compareWithAccepted('2x', ['2*x', 'the slope'])).toBe('equal');
    expect(compareWithAccepted('3x', ['2*x', '2x'])).toBe('different');
    expect(compareWithAccepted('3x', [])).toBe('unknown');
  });
});
