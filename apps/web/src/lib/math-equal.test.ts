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
    ['20 N', '20'],
    ['300 K', '300'],
    ['24 cm^2', '24'],
    ['25 cm²', '25'],
    ['25 m', '25'],
    ['9.8 m/s^2', '9.8'],
    ['9.8 \\text{ m/s}^2', '9.8'],
    ['3.3e-19 J', '3.3e-19'],
    ['50^\\circ', '50'],
    ['50°', '50'],
    ['12 ס"מ', '12'],
    ['x = 20 N', '20'],
    ['24 cm2', '24'],
    ['24cm2', '24'],
    ['24 cm 2', '24'],
    ['24 cm**2', '24'],
    ['30 m3', '30'],
    ['9.8 m/s2', '9.8'],
    ['5 W/m2', '5'],
    ['20 Kg', '20'],
    ['5 J/(kg·K)', '5'],
    ['5 s^{-1}', '5'],
    ['20°C', '20'],
    ['2 pi m', '2π'],
    ['2 פאי', '2π'],
    ['2,5', '2.5'],
    ['-0,75', '-0.75'],
    ['x = 2,5', '2.5'],
    ['1,250', '1.25'],
    ['5x10^14', '5e14'],
    ['5 x 10¹⁴', '5e14'],
    ['5*10^14', '5e14'],
    ['3.3·10^(-19)', '3.3e-19'],
    ['3.3 \\cdot 10^{-19}', '3.3e-19'],
    ['x^3/3+c', 'x**3/3+C'],
    ['X^2 -16', 'x^2-16'],
    ['2ln(x)', 'ln(x^2)'],
    ['sqrt(x)*sqrt(x)', 'x'],
    ['1,250', '1250'],
    ['75%', '0.75'],
    ['75%', '75'],
    ['2 1/2', '2.5'],
    ['0.17', '1/6'],
    ['28.3', '9pi'],
    ['2e - 3', '2*e - 3'],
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
    ['15 N', '20'],
    ['201', '200'],
    ['101', '100'],
    ['0.2', '1/6'],
    ['5x', '5'],
    ['2,5', '7'],
    ['2, 5', '5'],
    ['2,5', '2, 6'],
    ['15 cm2', '24'],
    ['3x + 3X', '6x + 1'],
    ['6*10^14', '5e14'],
    ['x^3/3', 'x^3/3 + C'],
  ])('%s differs from %s', (a, b) => expect(compareMath(a, b)).toBe('different'));

  it.each([
    ['יורד', 'decreases'],
    ['both', '2'],
    ['x > 3', 'x > 3'],
    ['±2', '2, -2'],
    ['2x +', '2x'],
    ['', '5'],
    ['log_b y', 'log_b y'],
    ['2 km', '2000'],
    ['20 n', '20'],
    ['5 mg', '5'],
    ['20 m - 5', '20'],
    ['5 H', '5'],
    ['1.5 AU', '1.5'],
    ['5 qq', '5'],
    ['300 k', '300'],
    ['5 תפוזים', '5'],
    ['0.33x', 'x/3'],
    ['3', '3 cm^2'],
  ])('does not judge %s against %s', (a, b) => expect(compareMath(a, b)).toBe('unknown'));

  it('takes no time on a long sentence', () => {
    const start = performance.now();
    for (const s of [
      'נגזור ונקבל 6 ואז נציב בפונקציה המקורית כדי לקבל y=7',
      '5 כי הצבתי את הנתונים בנוסחה (בערך)',
      `5 ${'א'.repeat(190)}=`,
      `5 ${'א '.repeat(5000)}(`,
      `5 ${'m'.repeat(190)}=`,
      `5 ${'m/s*'.repeat(48)}=`,
      '('.repeat(199),
      '1^'.repeat(99),
      '{'.repeat(5000),
    ]) {
      expect(compareMath(s, '7')).toBe('unknown');
    }
    expect(performance.now() - start).toBeLessThan(500);
  });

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
