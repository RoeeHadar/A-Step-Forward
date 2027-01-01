/**
 * Puts a question that was made in English into the Hebrew of an Israeli exam.
 * Formulas and values stay out of it: the model moves their marks, and code puts
 * them back, so none can change or get lost. Two could still trade places in one
 * text: the solve of the Hebrew text that follows is there for that.
 */
import 'server-only';
import { inHebrew } from '@/lib/teacher-test-model';
import { naturalHebrew } from '@/lib/teacher-test-steps';
import { attr, FORMULA, tags } from '@/lib/teacher-test-text';
import type { TestQuestion } from '@/lib/teacher-test';

/** Without it the model invents terms, or translates English ones word by word. */
export const HEBREW = {
  style:
    'Hebrew style: "גוף שמסתו $2\\,\\mathrm{kg}$", not "גוף בעל מסה"; "החיכוך זניח"; "חשבו", never "חשב/ו" or "חשב"; "סעיף", not "חלק". Use the terms of Israeli textbooks, and choose a simpler sentence over a term you are not sure of.',
  physics:
    'Terms: תאוצה, תאוצה צנטריפטלית, כוח שקול, כוח נורמלי, מתיחות בחוט, גלגלת, אנרגיה קינטית, אנרגיה פוטנציאלית כובדית, אנרגיה אלסטית, שימור תנע, התנגשות אלסטית, התנגשות פלסטית, קפיץ שקבועו $k$, התכווצות הקפיץ, כא״מ, כא״מ מושרה, מתח הדקים, התנגדות פנימית, התנגדות שקולה, נגד, שטף מגנטי, חוק לנץ, שדה חשמלי, פונקציית עבודה, תדירות סף.',
  maths:
    'Terms: תחום הגדרה, נקודת קיצון, מקסימום מקומי, מינימום מקומי, תחומי עלייה וירידה, נקודת פיתול, קעורה כלפי מעלה, קעורה כלפי מטה, אסימפטוטה, שיפוע, משיק, סטיית תקן, הסתברות מותנית, מאורעות בלתי תלויים.',
};

const GLOSSARY = {
  physics:
    'tension = המתיחות בחוט; string = חוט; pulley = גלגלת; rope = חבל; incline = מישור משופע; smooth = חלק; rough = מחוספס; coefficient of kinetic friction = מקדם החיכוך הקינטי; normal force = הכוח הנורמלי; net force = הכוח השקול; weight = כוח הכובד; free fall = נפילה חופשית; at rest = במנוחה; from rest = ממנוחה; accelerates uniformly = נע בתאוצה קבועה; decelerates, brakes = מאט, בולם; speed = גודל המהירות, or מהירות; displacement = העתק; distance travelled = הדרך שעבר; circular motion = תנועה מעגלית; centripetal acceleration = תאוצה צנטריפטלית; period = זמן מחזור; frequency = תדירות; loop = מסילה מעגלית אנכית; work = עבודה; kinetic energy = אנרגיה קינטית; potential energy = אנרגיה פוטנציאלית כובדית; spring = קפיץ; compression = התכווצות; lowest/highest point = הנקודה הנמוכה/הגבוהה ביותר; block = גוף, or תיבה; ball = כדור; track = מסילה; air resistance = התנגדות האוויר; terminal voltage = מתח ההדקים; internal resistance = התנגדות פנימית; negligible = זניח.',
  maths:
    'local maximum = מקסימום מקומי; tangent = משיק; slope = שיפוע; increasing/decreasing = עולה/יורדת; area enclosed = השטח המוגבל; parameter = פרמטר; domain = תחום הגדרה; standard deviation = סטיית תקן; given that = ידוע ש; at random = באקראי.',
};

/** How an exam says it. Not about any topic that is asked for more than others. */
const STYLE = `Example.
English: A block of mass [F1] is released from rest at the top of a smooth incline. Let [F2] be its speed at the bottom. Calculate the magnitude of its acceleration. Dana claims the acceleration would grow if the mass were doubled. Is she right? Explain. Express [F3] by [F4] and [F5].
Hebrew: גוף שמסתו [F1] משוחרר ממנוחה מראש מישור משופע חלק. נסמן ב-[F2] את גודל מהירותו בתחתית המישור. חשבו את גודל התאוצה של הגוף. דנה טוענת שאם מסת הגוף תהיה גדולה פי שניים, התאוצה תגדל. האם דנה צודקת? נמקו. בטאו את [F3] באמצעות [F4] ו-[F5].`;

const prompt = (physics: boolean) =>
  `You edit Israeli ${physics ? 'physics' : 'mathematics'} exams. Put this exam question into Hebrew, as in the questionnaires of the Bagrut.
- Do not translate word by word. Write every sentence as an Israeli teacher would say it, short and clear. Keep every fact, condition and direction, and add none.
- [F1], [F2] and so on stand for formulas and for values with their units. Put each one exactly once in its text, where it belongs. Before one, a prefix gets a hyphen: ב-[F1].
- Instructions are in the plural: חשבו, מצאו, הסבירו, נמקו, קבעו, בטאו, ציינו.
- A number that is outside the marks stays as it is: a digit as a digit, a word as a word.
- No English words, and only Hebrew letters in words. The same object has the same name everywhere, and verbs and adjectives agree with it.
- ${HEBREW.style}
- ${physics ? GLOSSARY.physics : GLOSSARY.maths}

${STYLE}

Return only the Hebrew texts, each between the tags it came in: <t n="1">...</t>`;

/** What must be the same in both languages: the marks, and the numbers outside them. */
const kept = (text: string) => (text.match(/\[F\d+\]|\d+(?:\.\d+)?/g) ?? []).sort().join();

/** Null when it did not work, or when something was lost, doubled or left in English. */
export async function toHebrew(q: TestQuestion, physics: boolean): Promise<TestQuestion | null> {
  const formulas: string[] = [];
  const marked = [q.stem, ...q.parts.map((p) => p.body)].map((text) =>
    text.replace(FORMULA, (all) => `[F${formulas.push(all)}]`),
  );
  const reply = await inHebrew(
    prompt(physics),
    marked.map((text, i) => `<t n="${i + 1}">${text}</t>`).join('\n'),
  );
  const got = tags(reply ?? '', 't');
  const texts = marked.map((source, i) => {
    const text = got.find((t) => Number(attr(t.attrs, 'n')) === i + 1)?.body ?? '';
    if (kept(text) !== kept(source)) return null;
    if (!/[א-ת]/.test(text) || /[A-Za-z]{3}/.test(text)) return null;
    return naturalHebrew(text.replace(/\[F(\d+)\]/g, (_, n: string) => formulas[Number(n) - 1]!));
  });
  if (!texts.every((t) => t !== null)) return null;
  const [stem, ...bodies] = texts;
  return { ...q, stem: stem!, parts: q.parts.map((p, i) => ({ ...p, body: bodies[i]! })) };
}
