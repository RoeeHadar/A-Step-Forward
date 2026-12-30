import { describe, expect, it } from 'vitest';
import { qualityRepairInstruction, scoreResponseQuality } from './chat-response-quality';

describe('chat-response-quality (ADR-0015)', () => {
  it('rejects empty / too short', () => {
    expect(scoreResponseQuality('', 'he').ok).toBe(false);
    expect(scoreResponseQuality('קצר', 'he').failures).toContain('too_short');
  });

  it('rejects garbage Hebrew and filler', () => {
    const garbage = scoreResponseQuality('זה חשוך באחריות להביא לדמיון עכשיו', 'he');
    expect(garbage.ok).toBe(false);
    expect(garbage.failures).toContain('garbage_hebrew');

    const filler = scoreResponseQuality('אני חושב שזה יעזור לך מאוד מאוד ללמוד את זה עכשיו', 'he');
    expect(filler.failures).toContain('filler');
  });

  it('rejects prompt label leaks', () => {
    const leak = scoreResponseQuality('הצעה להמשך: ללמוד אינטגרלים עכשיו בבקשה', 'he');
    expect(leak.failures).toContain('raw_dump');
  });

  it('flags script mismatch for Hebrew locale', () => {
    const enOnly = scoreResponseQuality(
      'The derivative of x squared is two x. Here is a longer English explanation.',
      'he',
    );
    expect(enOnly.failures).toContain('script_mismatch');
  });

  it.each([
    'בוא נתחיל. First we factor the quadratic expression, and then we set each factor equal to zero.',
    'כדי לפתור נשתמש ב-power rule ואז נעשה simplify ל-expression ונקבל את ה-answer',
    'The derivative is 2x. הנגזרת היא שיפוע הפונקציה בכל נקודה.',
  ])('rejects English prose inside a Hebrew reply: %s', (reply) => {
    expect(scoreResponseQuality(reply, 'he').failures).toContain('english_in_hebrew');
    expect(scoreResponseQuality(reply, 'he').failures).not.toContain('foreign_script');
  });

  it.each(['הנגזרת היא производная של הפונקציה', 'נחשב את המשתנים 变量 ואז נציב', 'זה حد של הפונקציה כולה'])(
    'rejects letters from another alphabet: %s',
    (reply) => {
      expect(scoreResponseQuality(reply, 'he').failures).toEqual(['foreign_script']);
      expect(qualityRepairInstruction('he', ['foreign_script'])).toContain('אותיות משפה זרה');
    },
  );

  it('does not blame the model for a script the learner used', () => {
    const reply = 'המילה производная פירושה נגזרת, כלומר קצב השינוי.';
    expect(scoreResponseQuality(reply, 'he', { learnerMessage: 'מה זה производная' }).ok).toBe(true);
  });

  it.each(['אל תענה לי באנגלית', 'די עם האנגלית, מה זה נגזרת', 'stop using English', 'התרגיל באנגלית, איך פותרים אותו'])(
    'keeps the check on for a learner who wrote "%s"',
    (learnerMessage) => {
      const reply = 'בוא נתחיל. The derivative tells us how fast the function changes at a point.';
      expect(scoreResponseQuality(reply, 'he', { learnerMessage }).failures).toEqual([
        'english_in_hebrew',
      ]);
    },
  );

  it('does not take the marks in ס"מ for quotes', () => {
    const reply = 'הגובה הוא 5 ס"מ. The area is ten and that is the answer. הרוחב הוא 3 ס"מ.';
    expect(scoreResponseQuality(reply, 'he').failures).toEqual(['english_in_hebrew']);
  });

  it('allows English the learner pasted or asked about', () => {
    const exercise = 'התרגיל מבקש Find the tangent line, כלומר למצוא את משוואת המשיק.';
    expect(scoreResponseQuality(exercise, 'he').ok).toBe(false);
    expect(
      scoreResponseQuality(exercise, 'he', { learnerMessage: 'Find the tangent line. איך פותרים' }).ok,
    ).toBe(true);
    const terms = 'נגזרת היא derivative, אינטגרל הוא integral, גבול הוא limit, שיפוע הוא slope.';
    expect(scoreResponseQuality(terms, 'he').ok).toBe(false);
    expect(
      scoreResponseQuality(terms, 'he', { learnerMessage: 'איך אומרים את המונחים האלה באנגלית?' }).ok,
    ).toBe(true);
  });

  it.each([
    'לפי כלל השרשרת (chain rule) גוזרים קודם את הפונקציה החיצונית, ואז כופלים בנגזרת הפנימית.',
    'הזווית היא $\\theta$ והמהירות היא $v = v_0 + at$, ולכן נציב α = 30 ונקבל את התוצאה.',
    'נחשב: $$\\lim_{x \\to \\infty} \\frac{\\sqrt{x^2+1}}{x} \\text{ equals one by the rule}$$ ולכן הגבול הוא 1.',
    'ההצבה נותנת \\(\\sin(2x) = 2 \\sin x \\cos x\\) ומכאן ממשיכים לפתור את המשוואה.',
    'בתרגיל כתוב: “Find the equation of the tangent line at x = 2”. כלומר צריך למצוא את משוואת המשיק.',
    'השאלה אומרת:\n\n> A ball is thrown upward with an initial velocity of 20 m/s.\n\nכלומר כדור נזרק כלפי מעלה.',
    'פירוש השאלה "Find the equation of the tangent line to the graph of the function at the given point" הוא מציאת משוואת המשיק.',
    '**The Chain Rule** הוא כלל השרשרת: גוזרים את החיצונית וכופלים בנגזרת הפנימית.',
    'המהירויות הן Vmax ו Vmin, והמתיחויות הן Tmax ו Tmin.',
    'כלל החזקה – Power Rule. כלל המכפלה – Product Rule. שניהם מופיעים בשאלות גזירה בבגרות.',
  ])('accepts Hebrew with formulas and a term in brackets: %s', (reply) => {
    expect(scoreResponseQuality(reply, 'he')).toEqual({ ok: true, failures: [] });
  });

  it('accepts a coherent Hebrew answer', () => {
    const ok = scoreResponseQuality(
      'הממוצע הוא סכום הערכים חלקי מספרם. אם חסר ערך אחד, נבודד אותו מהמשוואה.',
      'he',
    );
    expect(ok.ok).toBe(true);
  });

  it('builds a repair instruction listing failures', () => {
    const he = qualityRepairInstruction('he', ['filler', 'raw_dump']);
    expect(he).toContain('quality repair');
    expect(he).toContain('filler');
    const en = qualityRepairInstruction('en', ['script_mismatch']);
    expect(en).toContain('English');
  });

  it('flags status denial and new-plan offers only on status turns', () => {
    const denial =
      'אני רואה שאין מידע על הסטטוס הנוכחי שלך. האם תרצה לדבר על מה שאתה לומד כרגע או לשאול שאלה ספציפית? אני כאן כדי לעזור.';
    expect(scoreResponseQuality(denial, 'he').failures).not.toContain('status_denial');
    expect(scoreResponseQuality(denial, 'he', { statusTurn: true }).failures).toContain(
      'status_denial',
    );

    const fishing =
      'לצורך קבלת סטטוס התקדמות שלך, אני זקוק למידע נוסף. מהו הקצב הנוכחי שלך בלימודים? כמה חומר תיאורטי אתה מספיק ללמוד בשבוע?';
    expect(scoreResponseQuality(fishing, 'he', { statusTurn: true }).failures).toContain(
      'status_denial',
    );

    const newPlan =
      'נראה שהתוכנית הנוכחית שלך לא נבנית עקב חוסר מידע על הנושאים שאתה צריך ללמוד. אם אתה רוצה, אני יכול לעזור לך לבנות תוכנית לימודים חדשה שתתאים לצרכים שלך.';
    const scored = scoreResponseQuality(newPlan, 'he', { statusTurn: true });
    expect(scored.failures).toContain('status_denial');
    expect(scored.failures).toContain('invented_plan_offer');

    const ok = scoreResponseQuality(
      'היעד שלך הוא בגרות מתמטיקה 5 יחידות ל־8 בינואר 2027. לפי הקצב בתוכנית אתה על המסלול, והצעד הבא הוא נושא אחד מהשבוע הפעיל.',
      'he',
      { statusTurn: true },
    );
    expect(ok.failures).not.toContain('status_denial');
    expect(ok.failures).not.toContain('invented_plan_offer');

    const repair = qualityRepairInstruction('he', ['status_denial']);
    expect(repair).toContain('אסור להגיד שאין מידע');
  });

  it('flags mentor/profile redirects and ISO/English goal dumps on status turns', () => {
    const redirect =
      'אין לי פרטים על השיעורים שאתה סיימת. אני ממליץ לבדוק את הפרופיל שלך או לפנות למנטור שלך כדי לקבל עדכון.';
    expect(scoreResponseQuality(redirect, 'he', { statusTurn: true }).failures).toContain(
      'status_denial',
    );

    const dump = scoreResponseQuality(
      'התוכנית שלך היא Pass Bagrut — Math 5pt עם תאריך יעד של 2027-01-08. כרגע אין לי מידע על ההתקדמות.',
      'he',
      { statusTurn: true },
    );
    expect(dump.failures).toContain('raw_dump');
    expect(dump.failures).toContain('status_denial');
  });
});
