/**
 * The shared text about a student (`learner_profiles.learner_persona`): how a
 * line is added, and which part of it the chats read.
 *
 * Pure. The text is markdown with `## ` sections. The student can edit it on
 * /settings/persona, so nothing here assumes a fixed shape.
 */

import { replacedBy } from './remember-request';

export const PERSONA_MAX_CHARS = 4000;
export const PERSONA_ASKED_SECTION = 'מה ביקשתי לזכור';

const MAX_ASKED = 8;
/** Lines the chats read from the sections that collect events over time. */
const CHAT_RECENT_LINES = 6;

const ASKED_RE = /^(?:מה ביקשתי לזכור|What I asked to remember):?$/i;
const DIAGNOSTIC_RE = /^(?:Diagnostic calibration|כיול אבחון)\b|^כיול אבחון/i;
const RECENT_RE = /^(?:תצפיות(?: יציבות)? אחרונות|Recent (?:durable )?observations)/i;

/**
 * Written by the site when something happened: a score, a submitted exam, a
 * changed plan. The chats get these facts fresh from the answers and the plan.
 */
const EVENT_RE =
  /^(?:שער שבוע \d|Week \d+ gate:|מבחן לדוגמה: ציון|הגיש\/ה מבחן|Submitted seed mock exam|עודכנה תוכנית הלימודים)/;
const DATE_RE = /^\(\d{4}-\d{2}-\d{2}\) /;
/** Older lines carry the teacher's name, which must not reach the AI provider. */
const TEACHER_RE = /^(\s*(?:[-*]\s+)?(?:\(\d{4}-\d{2}-\d{2}\) )?המורה ).{1,80}? (?=עדכן\/ה את התוכנית:)/gm;

export const withoutTeacherNames = (text: string) => text.replace(TEACHER_RE, '$1');

interface Section {
  /** Null for text before the first header. */
  title: string | null;
  lines: string[];
}

function parse(text: string): Section[] {
  const out: Section[] = [{ title: null, lines: [] }];
  for (const line of text.split('\n')) {
    const title = /^##\s/.test(line) ? line.slice(2).trim() : '';
    if (title) out.push({ title, lines: [] });
    // Empty lines inside a section stay: they are the student's own layout.
    else if (line.trim() || out.at(-1)!.lines.length > 0) out.at(-1)!.lines.push(line.trimEnd());
  }
  for (const s of out) while (s.lines.at(-1) === '') s.lines.pop();
  return out.filter((s) => s.title !== null || s.lines.length > 0);
}

const render = (sections: Section[]) =>
  sections
    .filter((s) => s.lines.length > 0)
    .map((s) => [...(s.title === null ? [] : [`## ${s.title}`]), ...s.lines].join('\n'))
    .join('\n\n');

const content = (line: string) => line.replace(/^\s*[-*]\s+/, '').replace(DATE_RE, '').trim();
const is = (s: Section, re: RegExp) => s.title !== null && re.test(s.title);

/** A paragraph longer than this is shortened to fit; anything else goes as a whole line. */
const PARAGRAPH_CHARS = 200;

/** Takes lines from the end until the text fits. */
function cutToFit(sections: Section[], max: number): string {
  const left = sections.map((s) => ({ ...s, lines: [...s.lines] }));
  while (render(left).length > max) {
    const last = left.findLast((s) => s.lines.length > 0);
    if (!last) return '';
    const line = last.lines.pop()!;
    if (line.length <= PARAGRAPH_CHARS) continue;
    last.lines.push('');
    const room = max - render(left).length;
    last.lines.pop();
    if (room >= PARAGRAPH_CHARS) last.lines.push(line.slice(0, room).replace(/\s+\S*$/, ''));
  }
  return render(left);
}

/** Shortens a text to `max`, by whole lines except in a long paragraph. */
export function fitPersona(text: string, max = PERSONA_MAX_CHARS): string {
  // What is far past the limit goes first: cutting it line by line is slow.
  return text.length <= max ? text : cutToFit(parse(text.slice(0, max * 2)), max);
}

/**
 * Adds one line under `section`. A new sign-up test replaces the old one, a
 * repeated line moves to the end instead of appearing twice, and lines about
 * what happened get a date. When the text is full the oldest of those go first,
 * never the new line or what the student wrote.
 */
export function addPersonaLine(text: string, section: string, line: string, now = new Date()): string {
  const clean = line.trim().replace(/\s+/g, ' ');
  const title = section.trim();
  if (!clean || !title) return text;

  const sections = parse(text);
  const sameKind = [ASKED_RE, RECENT_RE].find((re) => re.test(title));
  let target = sections.find((s) => s.title === title || (sameKind && is(s, sameKind)));
  if (!target) {
    target = { title, lines: [] };
    // What the student asked for comes first, so it is the last to be cut.
    if (ASKED_RE.test(title)) sections.unshift(target);
    else sections.push(target);
  }
  const day = now.toLocaleDateString('en-CA', { timeZone: 'Asia/Jerusalem' });
  target.lines = DIAGNOSTIC_RE.test(title)
    ? []
    : target.lines.filter((l) => ![clean, ...replacedBy(clean)].includes(content(l)));
  target.lines.push(`- ${RECENT_RE.test(title) ? `(${day}) ` : ''}${clean}`);
  if (ASKED_RE.test(title)) target.lines = target.lines.slice(-MAX_ASKED);

  while (render(sections).length > PERSONA_MAX_CHARS) {
    const old =
      sections.find((s) => is(s, RECENT_RE) && s.lines.length > (s === target ? 1 : 0)) ??
      sections.find((s) => is(s, DIAGNOSTIC_RE) && s !== target && s.lines.length > 0);
    if (!old) break;
    old.lines.shift();
  }
  if (render(sections).length <= PERSONA_MAX_CHARS) return render(sections);
  // Only the student's own text is left: it stays, unless they asked for this line.
  return ASKED_RE.test(title) ? cutToFit(sections, PERSONA_MAX_CHARS) : text;
}

/** What the student asked to remember, as stored lines. */
export function askedLines(text: string): string[] {
  return parse(text).filter((s) => is(s, ASKED_RE)).flatMap((s) => s.lines);
}

/** Puts the student's own requests back, whatever a rewrite did to them. */
export function withAskedLines(text: string, asked: string[]): string {
  const rest = parse(text).filter((s) => !is(s, ASKED_RE));
  return cutToFit(
    asked.length > 0 ? [{ title: PERSONA_ASKED_SECTION, lines: asked }, ...rest] : rest,
    PERSONA_MAX_CHARS,
  );
}

/**
 * The part the chats read: requests first, then how the student learns, then
 * the latest events. Sign-up results and old scores are left out, because they
 * go out of date and the chats get today's facts from the graded answers.
 */
export function personaForChat(text: string, max: number): string {
  const kept = parse(withoutTeacherNames(text))
    .filter((s) => !is(s, DIAGNOSTIC_RE))
    .map((s) => ({
      ...s,
      lines: s.lines.filter(
        (l) => l && !DIAGNOSTIC_RE.test(content(l)) && !EVENT_RE.test(content(l)),
      ),
    }));
  const recent = kept
    .filter((s) => is(s, RECENT_RE))
    // Newest first, so that the cut takes the oldest.
    .map((s) => ({ ...s, lines: s.lines.slice(-CHAT_RECENT_LINES).reverse() }));
  // `### `, because the prompt is split at `## ` and a part it does not know is
  // the first to be dropped when the prompt is full.
  return cutToFit(
    [
      ...kept.filter((s) => is(s, ASKED_RE)),
      ...kept.filter((s) => !is(s, ASKED_RE) && !is(s, RECENT_RE)),
      ...recent,
    ],
    max - kept.length,
  ).replace(/^## /gm, '### ');
}
