/**
 * The rules for a lesson that is read one screen at a time. They keep a lesson
 * short, concrete and full of things to try. How to write one:
 * docs/curriculum/lesson-steps.md
 */

/** Proving is part of the exam in these topics. Everywhere else it is optional reading. */
const PROOF_IS_THE_TASK = /triangle|quadrilateral|circles|geometry|induction|vectors|solid|spatial/;
const PROOF_WORDS = /הוכח|נוכיח|פורמלי|אפסילון|סכומי רימן|\bproof\b|\bprove\b|\bformally\b|\brigorous|\bepsilon\b|Riemann sum/i;
const FIGURES = new Set(['plot', 'shape', 'bars', 'line', 'tree', 'tank']);
const VIEWS = new Set(['numbers', 'graph', 'drawing', 'words', 'life']);
const MAX_WORDS = { body: 170, view: 110, more: 150, prompt: 70 };

export function isStepLesson(raw) {
  return (raw.sections ?? []).some((s) => s.step);
}

/** Words a person reads. A formula is one word, and table lines count by their cells. */
function words(text) {
  return text
    .replace(/\$\$[\s\S]*?\$\$|\$[^$\n]+\$/g, ' M ')
    .replace(/[-|*#>]+/g, ' ')
    .split(/\s+/)
    .filter(Boolean).length;
}

/** Every text in the lesson must exist in both languages, wherever it is. */
function oneLanguageOnly(value, path, found) {
  if (Array.isArray(value)) value.forEach((v, i) => oneLanguageOnly(v, `${path}[${i}]`, found));
  else if (value && typeof value === 'object') {
    for (const [key, v] of Object.entries(value)) {
      const pair = /^(.*)_(he|en)((?:_md)?)$/.exec(key);
      if (pair) {
        const other = value[`${pair[1]}_${pair[2] === 'he' ? 'en' : 'he'}${pair[3]}`];
        const missing = Array.isArray(v) ? !Array.isArray(other) || other.length !== v.length : !String(v).trim() || !other?.trim();
        if (missing) found.push(`${path}.${key} needs text in both languages`);
      } else oneLanguageOnly(v, `${path}.${key}`, found);
    }
  }
}

function texts(value, out = []) {
  if (typeof value === 'string') out.push(value);
  else if (value && typeof value === 'object') Object.values(value).forEach((v) => texts(v, out));
  return out;
}

/** What is wrong with a step lesson, as sentences. Empty when it is fine. */
export function stepLessonProblems(raw) {
  const problems = [];
  const sections = raw.sections ?? [];
  const id = raw.concept_id ?? '';
  const say = (i, text) => problems.push(`screen ${i + 1}: ${text}`);

  if (sections.length < 5 || sections.length > 10) problems.push(`${sections.length} screens, needs 5 to 10`);
  oneLanguageOnly(sections, 'sections', problems);

  const answers = [];
  sections.forEach((s, i) => {
    const step = s.step;
    if (!step) return say(i, 'has no step');
    for (const lang of ['he', 'en']) {
      const long = (text, limit, name) => {
        const n = words(text ?? '');
        if (n > limit) say(i, `${name} (${lang}) has ${n} words, at most ${limit}`);
      };
      long(s[`body_${lang}_md`], MAX_WORDS.body, 'text');
      long(step.more?.[`body_${lang}`], MAX_WORDS.more, 'optional part');
      for (const v of step.views ?? []) long(v[`body_${lang}`], MAX_WORDS.view, `view "${v.kind}"`);
      for (const t of step.tries ?? []) long(t[`prompt_${lang}`], MAX_WORDS.prompt, 'question');
    }
    for (const v of step.views ?? []) if (!VIEWS.has(v.kind)) say(i, `unknown view "${v.kind}"`);
    const figures = [...(step.figures ?? []), ...(step.views ?? []).flatMap((v) => v.figure ?? [])];
    for (const f of figures) {
      if (!FIGURES.has(f.type)) say(i, `unknown picture "${f.type}"`);
      const { caption_he, caption_en: _en, ...drawn } = f;
      if (!caption_he && !f.alt_he) say(i, `the ${f.type} needs a caption, or alt text for people who cannot see it`);
      if (texts(drawn).some((t) => t.includes('$'))) say(i, 'text inside a picture cannot hold $formulas$');
    }
    for (const t of step.tries ?? []) {
      if (t.options_he) {
        if (t.options_he.length < 2 || !(t.correct in t.options_he)) say(i, 'options need a right answer among them');
        if (new Set(t.options_he).size !== t.options_he.length || new Set(t.options_en).size !== t.options_en.length) say(i, 'the same option twice');
        answers.push(t.correct);
      } else if (!t.accept?.length) say(i, 'question has no accepted answer');
      for (const key of ['prompt_he', 'hint_he', 'right_he']) if (!t[key]) say(i, `question has no ${key}`);
    }
    const { more: _more, ...required } = { title: [s.title_he, s.title_en], body: [s.body_he_md, s.body_en_md], ...step };
    if (!PROOF_IS_THE_TASK.test(id) && texts(required).some((t) => PROOF_WORDS.test(t))) {
      say(i, 'talks about proving. Put it in the optional part, in plain words');
    }
    for (const t of texts([s, step])) {
      if ((t.replace(/\\\$/g, '').match(/\$/g) ?? []).length % 2) say(i, `an open $ in "${t.slice(0, 40)}"`);
      if (t.includes('—')) say(i, `a long dash in "${t.slice(0, 40)}"`);
    }
  });

  const steps = sections.map((s) => s.step ?? {});
  const tried = steps.map((s) => (s.tries ?? []).length);
  if (!tried.slice(0, 2).some(Boolean)) problems.push('nothing to try on the first two screens');
  if (tried.filter(Boolean).length < sections.length - 2) problems.push('more than two screens with nothing to try');
  const seen = steps.filter((s) => s.figures?.length || s.views?.some((v) => v.figure)).length;
  if (seen < 3) problems.push(`${seen} screens with a picture, needs 3`);
  if (!steps.some((s) => (s.views ?? []).length >= 4)) problems.push('the main idea needs at least 4 ways to see it');
  if (sections.filter((s) => s.kind === 'worked_example').length < 2) problems.push('needs 2 worked examples');
  if (sections.at(-1)?.kind !== 'summary' || !tried.at(-1)) problems.push('must end with a summary and something to do alone');
  if ((raw.questions ?? []).filter((q) => q.kind === 'open').length < 2) {
    problems.push('needs 2 questions with a full solution (kind "open"): the weekly test takes its questions from them');
  }
  if (answers.length > 2 && new Set(answers).size === 1) problems.push('the right option is always in the same place');
  return problems;
}

/** A section as running text: what the learner reads on it, without pictures and questions. */
export function sectionText(section, lang) {
  const { key_he, key_en, views, more } = section.step ?? {};
  return [
    section[`body_${lang}_md`],
    lang === 'he' ? key_he : key_en,
    ...(views ?? []).map((v) => v[`body_${lang}`]),
    more?.[`body_${lang}`],
  ]
    .filter((t) => t?.trim())
    .join('\n\n');
}
