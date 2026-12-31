import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { questionForm } from './question-form';

describe('questionForm', () => {
  it.each([
    ['optimization_problems', 'Minimize $f(x)=x+\\dfrac{9}{x}$ for $x>0$.', 'graph'],
    ['functions_linear', 'Read the slope from the graph below.', 'graph'],
    ['quadrilaterals', 'Trapezoid bases $10$ and $16$, height $4$. Area?', 'drawing'],
    ['factoring', 'Factor $a^2-b^2$.', 'life'],
    ['functions_quadratic', 'For which $k$ does $x^2-kx+4$ have one root?', 'life'],
    ['word_problems', 'A car travels at $60$ km/h for $3$ hours. How far does it go?', 'numbers'],
    ['limits', 'Explain in words what a limit is.', 'words'],
    ['word_problems', 'מכונית נוסעת במהירות $60$ קמ"ש במשך $3$ שעות. מה המרחק?', 'numbers'],
    ['limits', 'הסבירו במילים מהו גבול.', 'words'],
  ])('%s: %s is %s', (topic, stem, way) => {
    expect(questionForm(topic, stem)).toBe(way);
  });

  it.each([
    ['a physics topic', 'friction', 'A block of $5$ kg on a rough floor, $\\mu=0.2$.'],
    ['a university topic', 'uni_limits', 'Explain in words what a limit is.'],
    ['two signs at once', 'quadrilaterals', 'Explain why the diagonals of a rhombus are perpendicular.'],
    ['using a derivative rule', 'derivatives_intro', "Differentiate $x^3$."],
    ['a common ratio that is a number', 'sequences_geometric', 'Find the ratio $q$ when $a_1=5$ and $q=3$.'],
    ['an ordinary equation in x', 'equations_linear', 'Solve $2x+3=11$.'],
    ['nothing written', 'limits', ' '],
  ])('says nothing about %s', (_, topic, stem) => {
    expect(questionForm(topic, stem)).toBeNull();
  });

  it('reads a question nearly always the same way in Hebrew and in English', () => {
    const dir = path.resolve(__dirname, '../../../../scripts/seed_data/lessons');
    const pairs = fs.readdirSync(dir).flatMap((file) => {
      const lesson = JSON.parse(fs.readFileSync(path.join(dir, file), 'utf8')) as {
        concept_id: string;
        questions?: Array<{ stem_en?: string; stem_he?: string }>;
      };
      return (lesson.questions ?? []).flatMap((q) =>
        q.stem_en && q.stem_he && /[א-ת]/.test(q.stem_he)
          ? [
              {
                stem: `${q.stem_en} | ${q.stem_he}`,
                en: questionForm(lesson.concept_id, q.stem_en),
                he: questionForm(lesson.concept_id, q.stem_he),
              },
            ]
          : [],
      );
    });
    const placed = pairs.filter((p) => p.en || p.he);
    const opposite = placed.filter((p) => p.en && p.he && p.en !== p.he);
    if (process.env.SHOW)
      fs.writeFileSync('/tmp/w/he.txt', JSON.stringify({ all: pairs.length, placed: placed.length, same: placed.filter((p) => p.en === p.he).length, diff: placed.filter((p) => p.en !== p.he) }, null, 1));
    expect(placed.length).toBeGreaterThan(400);
    expect(opposite.length / placed.length).toBeLessThan(0.03);
    expect(placed.filter((p) => p.en === p.he).length / placed.length).toBeGreaterThan(0.85);
  });
});
