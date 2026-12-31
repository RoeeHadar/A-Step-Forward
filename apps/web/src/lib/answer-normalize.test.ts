import { describe, expect, it } from 'vitest';
import {
  answersMatch,
  displayCorrectAnswer,
  getAcceptedAnswers,
  normalizeAnswerForGrading,
  numericClose,
} from './answer-normalize';

describe('answer-normalize', () => {
  it('strips LaTeX delimiters and normalizes case', () => {
    expect(normalizeAnswerForGrading('$x^2$')).toBe('x^2');
    expect(normalizeAnswerForGrading('  Hello  ')).toBe('hello');
  });

  it('matches answers with LaTeX wrappers', () => {
    const accepted = getAcceptedAnswers(['x^2'], 'x^2');
    expect(answersMatch('$x^2$', accepted)).toBe(true);
  });

  it('falls back to correct_answer when acceptable_answers are garbage', () => {
    const accepted = getAcceptedAnswers(['==', '[[TODO]]'], '42');
    expect(accepted).toEqual(['42']);
    expect(answersMatch('42', accepted)).toBe(true);
  });

  it('displayCorrectAnswer prefers correct_answer field', () => {
    expect(displayCorrectAnswer(['wrong template'], '7')).toBe('7');
  });

  it('numericClose tolerates small formatting differences', () => {
    expect(numericClose('$3.14$', '3.14')).toBe(true);
    expect(numericClose('3.141', '3.14')).toBe(true);
  });

  it('numericClose reads a typed fraction as its value', () => {
    expect(numericClose('5/6', '0.8333')).toBe(true);
    expect(numericClose('-2 / 3', '-0.6667')).toBe(true);
    expect(numericClose('$\\frac{5}{6}$', '0.8333')).toBe(true);
    expect(numericClose('-\\dfrac{5}{6}', '-0.8333')).toBe(true);
    expect(numericClose('5/6', '5')).toBe(false);
    expect(numericClose('1/0', '1')).toBe(false);
    expect(numericClose('5', '5/6')).toBe(false);
    expect(numericClose('120 km/h', '120')).toBe(true);
    expect(numericClose('5/6 m', '0.8333')).toBe(true);
    expect(numericClose('(5/6)', '0.8333')).toBe(true);
    expect(numericClose('5/-6', '-0.8333')).toBe(true);
    expect(numericClose('5/-6', '5')).toBe(false);
    expect(numericClose('10/2-1', '5')).toBe(false);
    expect(numericClose('10/2-1', '10')).toBe(false);
    for (const typed of ['5/2 m/s', '5/2 m/s^2', '\\frac{5}{2} m', '\\frac{5}{2}\\text{ m}']) {
      expect(numericClose(typed, '2.5'), typed).toBe(true);
    }
    for (const typed of ['5/2.', '5/2,', '5/2 Ω', '5/2 μC', '5/2 €', '5/2 [m]', '5/2 m s^-1', '5/2 \\Omega', '5/2 ס"מ']) {
      expect(numericClose(typed, '2.5'), typed).toBe(true);
    }
    for (const [typed, key] of [
      ['10/√2', '10'], ['10/sqrt(2)', '10'], ['10/\\sqrt{2}', '10'], ['10√2', '10'], ['10\\sqrt{2}', '10'],
      ['30/pi', '30'], ['30/x', '30'], ['3π', '3'], ['\\frac{5}{2}\\sqrt{3}', '2.5'], ['\\frac{1}{2}\\pi', '0.5'],
      ['5/2 m + 3', '2.5'], ['60/2 a/3', '30'], ['5/2x', '2.5'],
    ] as const) {
      expect(numericClose(typed, key), typed).toBe(false);
    }
    expect(numericClose('30/s', '30')).toBe(true);
    expect(numericClose('5 pixels', '5')).toBe(true);
    expect(numericClose('9.8 m/s^2', '9.8')).toBe(true);
  });

  it('accepts the usual ways of typing the same expression', () => {
    expect(answersMatch('u_yv_y', ['u_y v_y'])).toBe(true);
    expect(answersMatch('k²', ['k^2'])).toBe(true);
    expect(answersMatch('x^{2}', ['x^2'])).toBe(true);
    expect(answersMatch('x^{10}', ['x^10'])).toBe(true);
    expect(answersMatch('3/(2x)', ['3/(2*x)'])).toBe(true);
    expect(answersMatch('2 \\cdot x', ['2x'])).toBe(true);
    expect(answersMatch('2*3', ['23'])).toBe(false);
    expect(answersMatch('1 2', ['12'])).toBe(false);
    expect(answersMatch('x2', ['x^2'])).toBe(false);
    expect(answersMatch('x^{2y}', ['x^2y'])).toBe(false);
    expect(answersMatch('(x+3)^2', ['(x+3)**2'])).toBe(true);
    expect(answersMatch('(x+3)*2', ['(x+3)**2'])).toBe(false);
    expect(answersMatch('(x+3)2', ['(x+3)**2'])).toBe(false);
    expect(answersMatch('3x*2(2x+3)', ['3*x**2*(2*x+3)'])).toBe(false);
    expect(answersMatch('5-3', ['5*-3'])).toBe(false);
    for (const [typed, key] of [
      ['x^2 - 16', 'x^2-16'], ['x -1', 'x-1'], ['x = -3', 'x=-3'], ['(x - 4)(x + 3)', '(x-4)(x+3)'],
    ] as const) {
      expect(answersMatch(typed, [key]), typed).toBe(true);
    }
  });

  it('numericClose grades tiny scientific-notation answers strictly', () => {
    // Photon energy: 0 must NOT be accepted for 6.6e-19 J.
    expect(numericClose('0', '6.6e-19')).toBe(false);
    expect(numericClose('6.6e-19', '6.6e-19')).toBe(true);
    expect(numericClose('6.7e-19', '6.6e-19')).toBe(true); // within 5%
    expect(numericClose('8e-19', '6.6e-19')).toBe(false); // >5% off
    // Exact-zero answers still match a typed zero.
    expect(numericClose('0', '0')).toBe(true);
  });
});
