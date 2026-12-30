/**
 * Authoritative tutor chat intent router + interaction mode contracts.
 *
 * Replaces scattered regex → prompt patches in the chat route. Every tutor turn
 * is classified once; behavior (Socratic vs direct, plan catalog, instructions)
 * flows from the contract — not from ad-hoc heuristics in route.ts.
 */
import { wantsHintOnly } from '@/lib/hint-only';
import { isPlanChangeTemplate, normalizePlanChangeMessage } from '@/lib/plan-change-template';
import { learnerPlanChangeIntentHeuristic } from '@/lib/plan-actions';

/** Ordered by routing priority (classifier checks top → bottom). */
export type TutorChatIntent =
  | 'plan_template'
  | 'hint_only'
  | 'conversation_advance'
  | 'agent_correction'
  | 'context_challenge'
  | 'plan_ownership'
  | 'casual_plan_change'
  | 'study_hours_increase'
  | 'exam_anxiety'
  | 'exam_readiness'
  | 'progress_status'
  | 'recovery_simplify'
  | 'worked_solution'
  | 'study_next'
  | 'learn';

export type TutorTeachingStyle = 'socratic' | 'direct';

export interface TutorIntentContext {
  recentTurns?: Array<{ role: string; content: string }>;
  tutorModePreference?: 'socratic' | 'direct' | null;
  subjects?: string[];
  goalKey?: string | null;
  hoursPerWeek?: number | null;
  daysUntilExam?: number | null;
}

export interface TutorInteractionContract {
  intent: TutorChatIntent;
  teachingStyle: TutorTeachingStyle;
  /** May the tutor open with a Socratic question before answering? */
  allowSocraticOpening: boolean;
  /** May the tutor run a multi-step topic diagnostic checklist? */
  allowTopicChecklist: boolean;
  injectPlanCatalog: boolean;
  injectCasualPlanChangeGuide: boolean;
  injectLearningPlanSnapshot: boolean;
  /** Null on teaching turns: the plan is not the subject. */
  planGuidanceLine: string | null;
  /** Null when the turn has its own THIS TURN block at the end of the prompt, or needs none. */
  turnInstruction: string | null;
  templateSuggestion: string | null;
}

export interface PlanTemplateSuggestionContext {
  subjects?: string[];
  goalKey?: string | null;
  goal?: string | null;
  hoursPerWeek?: number | null;
}

// --- Intent detectors (exported for tests) ---

const STUDY_NEXT_RE =
  /what should i study|what.?s next|study next|root cause|why am i stuck|what to learn|מה ללמוד|מה הלאה|למה אני תקוע|מה כדאי|הבא בתור|עוד נושא|על מה (?:כדאי )?שאעבוד|what should i (?:work on|do) now/i;

const EXAM_READINESS_RE =
  /(?:האם|האם\s+התוכנית).{0,50}(?:תכין|מספיק|מוכן|בזמן)/i;

const EXAM_READINESS_EN_RE =
  /(?:will the plan|is the plan|am i ready).{0,40}(?:prepare|ready|enough|in time)/i;

/** Bagrut / exam odds without requiring the word "plan". */
const EXAM_ODDS_RE =
  /(?:איך|מה).{0,25}(?:יהיה|יקרה|סיכוי).{0,40}(?:בגרות|מבחן)|how (?:will|would) i (?:do|fare).{0,30}(?:exam|bagrut|test)|bagrut odds|exam (?:odds|chances)/i;

const PROGRESS_STATUS_RE =
  /(?:מה|what(?:'s| is)?).{0,40}(?:הסטטוס|סטטוס|המצב|status)|איך אני מתקדם|איך ההתקדמות|התקדמות(?:י| שלי)?.{0,48}(?:לקראת|יחסית|קצב|ביחס)|לקראת (?:ה)?(?:מטרה|יעד)|יחסית ל(?:קצב|הקצב)|קצב ההתקדמות|מה המצב שלי|הסטטוס שלי|סטטוס.{0,24}תוכנית|תוכנית.{0,24}סטטוס|תוכנית עבודה|איפה אני עומד|שיעורים שסיימ(?:תי|ת)|מה עשיתי עד כה|מה עוד יש לי לעשות|ביחס (?:אליה|לתוכנית|ליעד)|מהי (?:ה)?תוכנית|how am i doing|my (?:current )?status|current status|progress toward|pace vs|lessons (?:i )?(?:finished|completed)|what have i (?:done|completed)|כמה XP|how much xp|מה ה-?XP/i;

/** "What do you know about me?" — load profile + status, not a Socratic teach turn. */
const LEARNER_RECALL_RE =
  /מה אתה יודע עלי(?:י)?|מה ידוע לך עלי(?:י)?|מה זכור לך עלי(?:י)?|what do you know about me|tell me what you know about me/i;

const RECOVERY_SIMPLIFY_RE =
  /(?:מסובך|לא מבין|לא הבנתי|תסביר.{0,20}(?:פשוט|פשוטה|יותר)|בצורה יותר פשוטה|צריך להכיר(?: את)? זה|האם אני צריך|too (?:hard|complicated)|simplify|explain (?:simpler|more simply)|do i need (?:to know )?this|i don'?t understand)/i;

const WORKED_SOLUTION_RE =
  /(?:פתור|תפתור|הראה לי איך|תן לי את השלבים|שלב אחר שלב|worked example|show me how|solve (?:it|the)|step[- ]by[- ]step|המשך,?\s*התגובה)/i;

/** Asks to be given the solution: "תן לי פתרון מלא", "can I see the solution?". */
const SOLUTION_REQUEST_RE = new RegExp(
  [
    '(?<!לא |האם )(?:(?:תן|תני|תנו|תראה|תראי|תראו|הראה|תביא|תביאי)(?: לי| לנו)?|(?:^|אני )(?:רוצה|צריך|צריכה)|אפשר)(?: בבקשה)?(?: לראות| לקבל)?(?: את)?(?: כל)? ה?פתרון',
    '^(?:אז )?מה הפתרון',
    '^פתרון מלא(?: ל\\S+.*|,? בבקשה)?$',
    '(?:give|show) (?:me |us )(?:the |a )?(?:full |complete )?solution',
    '\\b(?:i (?:want|need)|can i (?:see|get|have)) (?:the |a )?(?:full |complete )?solution',
    '^full solution(?:,? please)?$',
  ].join('|'),
  'i',
);

/** Talks about a solution that is already written, or about what the exam needs. */
const NOT_A_SOLUTION_REQUEST_RE =
  /פתרון(?: ה?מלא)? (?:שלי|שלנו|משלי|של (?:חבר|מישהו|המורה|הספר)|ש(?:כתבתי|עשיתי|פתרתי|הגעתי|יצא|קיבלתי))|\b(?:my|our) (?:full |own |complete )?solution|\bi wrote\b|(?:צריך|צריכה|need) .*(?:בבגרות|במבחן|bagrut|exam)/i;

function asksForSolution(message: string): boolean {
  return message
    .split(/[,.;:!?\n]+/)
    .map((clause) => clause.trim())
    .some((c) => SOLUTION_REQUEST_RE.test(c) && !NOT_A_SOLUTION_REQUEST_RE.test(c));
}

const CONVERSATION_ADVANCE_RE =
  /(?:כתבת את זה כבר|אמרת את זה|חזרת על|תמשיך|המשך|די עם|stop repeating|you already (?:said|wrote|asked)|move on|continue\b|נעצרה באמצע|cut off|was cut)/i;

/** Learner correcting the agent's math / solution (not a status/exam ask). */
const AGENT_CORRECTION_RE =
  /(?:שטעית|טעית|טעות שלך|זה מראה שטעית|זה לא נכון|לא נכון[,.]|תיקנ(?:תי|ת)|you (?:were |are )?wrong|you made a mistake|that'?s not correct|that is not correct|actually[,:]?\s+(?:it'?s|the answer|x\s*=)|correction:|איזה משולש|אין משולש|איך משולשים)/i;

const READINESS_AFFIRM_RE =
  /^(?:כן(?:\s|,|$)|נכון|בטח|ברור|יודע|אני יודע|כן,? אני יודע|yes\b|i know|i do\b)/i;

/** Anxiety / readiness stress — avoid bare math stems like «מה החסר» / «לא מספיק נתונים». */
const EXAM_ANXIETY_RE =
  /(?:לא מוכן(?:\s+ל(?:מבחן|בגרות))?|לא אהיה מוכן|עוד נושאים (?:ש)?(?:לא|חסר)|נושאים נוספים|לא נגענו (?:ב|ל)|missing topics|not ready for (?:the )?(?:exam|test)|won't be ready|מרגיש שאני לא מוכן|לפי הלו.?ז|לפי הלוז|אני לחוץ(?:\s+מ(?:ה)?מבחן)?|לחוץ ממש (?:מהמבחן|מהבגרות)|(?:exam |test )?stress(?:ed)?|overwhelmed (?:by|about)|(?:זה |זהו )?לא מספיק(?:\s+(?:זמן|ללמוד|להספיק|למבחן|לבגרות)))/i;

const MATH_STEM_RE =
  /(?:מה החסר|חסר ב|ממוצע|פתור|חשב|אינטגרל|נגזר|משווא|\\int|\\frac|solve|calculate|derivative|integral|what(?:'s| is) (?:the )?missing)/i;

const CONTEXT_CHALLENGE_RE =
  /(?:אתה לא יודע|אתה אמור(?: לדעת)?|אתה המורה|תגיד לי מה (?:ה)?מצב|יש לך את (?:ה)?מידע|בזיכרון שלך|זה בזיכרון|don'?t you (?:have|know)|in your memory|you (?:already )?have (?:this|that|the) (?:info|information)|you (?:don'?t|do not) know|you should know|you'?re (?:my )?teacher|tell me (?:my )?status)/i;

const PLAN_OWNERSHIP_RE =
  /(?:יש לי כבר תוכנית|אתה מציע לשנות|לא לשנות את התוכנית|I already have (?:a )?plan|are you (?:suggesting|proposing) (?:to )?change|don'?t change my plan)/i;

const STUDY_HOURS_RE =
  /(?:יותר שעות|הגדיל|להגדיל|להוסיף שעות|more hours|increase.*hours|study more|ללמוד יותר|כמה שצריך|כמה זמן שצריך)/i;

export function wantsLearningPlanSnapshot(message: string): boolean {
  return STUDY_NEXT_RE.test(message);
}

export function wantsExamReadinessAnswer(message: string): boolean {
  const t = message.trim();
  if (!t) return false;
  const lower = t.toLowerCase();
  return (
    EXAM_READINESS_RE.test(t) ||
    EXAM_READINESS_EN_RE.test(lower) ||
    EXAM_ODDS_RE.test(t) ||
    /(?:התוכנית|the plan).{0,40}(?:תכין|מספיק|prepare|ready|enough).{0,40}(?:מבחן|בגרות|exam|test)/i.test(
      t,
    )
  );
}

export function wantsLearnerRecall(message: string): boolean {
  return LEARNER_RECALL_RE.test(message.trim());
}

export function wantsProgressStatus(message: string): boolean {
  const t = message.trim();
  return PROGRESS_STATUS_RE.test(t) || LEARNER_RECALL_RE.test(t);
}

/**
 * True when the learner's message is a question (status, what/why/how, or '?').
 * Hebrew must NOT use `\\b` — JS word boundaries are ASCII-only, so `^מה\\b`
 * never matches "מה הסטטוס…" and previously let an open plan-change session
 * hijack status asks as slot answers.
 */
export function looksLikeLearnerQuestion(message: string): boolean {
  const t = message.trim();
  if (!t) return false;
  if (/[?？]/.test(t)) return true;
  if (
    /^(what|why|how|when|who|which|where|explain|define|prove|solve|calculate|describe)(\b|\s|$)/i.test(
      t,
    )
  ) {
    return true;
  }
  if (/^(מה|למה|איך|מתי|מי|כמה|היכן|הסבר|הגדר|הוכח|פתור|חשב)(?=$|\s|[?？,.:;])/u.test(t)) {
    return true;
  }
  return wantsProgressStatus(t) || wantsExamReadinessAnswer(t) || wantsLearningPlanSnapshot(t);
}

export function wantsRecoverySimplify(message: string): boolean {
  return RECOVERY_SIMPLIFY_RE.test(message.trim());
}

export function wantsWorkedSolution(message: string): boolean {
  const t = message.trim();
  return WORKED_SOLUTION_RE.test(t) || asksForSolution(t);
}

export function wantsConversationAdvance(message: string): boolean {
  return CONVERSATION_ADVANCE_RE.test(message.trim());
}

export function wantsAgentCorrection(message: string): boolean {
  return AGENT_CORRECTION_RE.test(message.trim());
}

/** A "hint" about what to study, not about an exercise. */
const WHAT_TO_STUDY_RE = /מה (?:\S{1,10} )?ללמוד|\bwhat (?:\S{1,10} ){1,2}(?:study|learn)\b/i;
const EXERCISE_RE = /פת(?:ור|רו|רי|רון)|משווא|תרגיל|שאלה|=|\b(?:solve|equation|exercise|question|problem|answer)/i;

/** Higher maxTokens budget for continue / step-by-step asks (ADR-0011). */
export function wantsExpandedOutputBudget(message: string): boolean {
  if (wantsHintOnly(message)) return false;
  return (
    wantsConversationAdvance(message) ||
    wantsWorkedSolution(message) ||
    wantsRecoverySimplify(message)
  );
}

export function wantsExamAnxietySupport(message: string): boolean {
  const t = message.trim();
  if (!t) return false;
  // Math / worked-solution stems must not trip anxiety (ADR-0015).
  if (MATH_STEM_RE.test(t) && !/(?:מבחן|בגרות|exam|test|לחוץ|stressed|מוכן)/i.test(t)) {
    return false;
  }
  return EXAM_ANXIETY_RE.test(t);
}

export function wantsContextChallenge(message: string): boolean {
  return CONTEXT_CHALLENGE_RE.test(message.trim());
}

export function wantsPlanOwnership(message: string): boolean {
  return PLAN_OWNERSHIP_RE.test(message.trim());
}

export function wantsStudyHoursIncrease(message: string): boolean {
  return STUDY_HOURS_RE.test(message.trim());
}

/** ADR-0012 pressure-family intents that require authoritative status packs. */
export function isPressureFamilyIntent(intent: TutorChatIntent): boolean {
  return (
    intent === 'exam_anxiety' ||
    intent === 'exam_readiness' ||
    intent === 'progress_status' ||
    intent === 'study_next' ||
    intent === 'context_challenge' ||
    intent === 'plan_ownership'
  );
}

export function isReadinessFollowUp(
  message: string,
  recent: Array<{ role: string; content: string }>,
): boolean {
  const t = message.trim();
  if (!t || t.length > 120) return false;
  if (!READINESS_AFFIRM_RE.test(t)) return false;
  return recent.some((turn) =>
    /(?:בגרות|מבחן|exam|תוכנית|תכין|prepare|readiness|שבוע|week)/i.test(turn.content),
  );
}

/** Single entry point — priority-ordered classification. */
export function classifyTutorChatIntent(
  message: string,
  ctx: TutorIntentContext = {},
): TutorChatIntent {
  const normalized = normalizePlanChangeMessage(message);
  const recent = ctx.recentTurns ?? [];

  if (isPlanChangeTemplate(normalized)) return 'plan_template';
  // Before the solve/simplify checks: "only a hint: how do I solve…" matches those too.
  if (
    wantsHintOnly(message) &&
    !WHAT_TO_STUDY_RE.test(message) &&
    (!wantsExamAnxietySupport(message) || EXERCISE_RE.test(message))
  ) {
    return 'hint_only';
  }
  if (wantsConversationAdvance(message)) return 'conversation_advance';
  if (wantsAgentCorrection(message)) return 'agent_correction';
  // Teach / solve intents beat anxiety false positives (ADR-0015).
  if (wantsRecoverySimplify(message)) return 'recovery_simplify';
  if (wantsWorkedSolution(message)) return 'worked_solution';
  if (wantsContextChallenge(message)) return 'context_challenge';
  if (wantsPlanOwnership(message)) return 'plan_ownership';
  // Status about the current plan must beat casual plan-change (mentions of
  // "תוכנית" used to look like an edit request).
  if (
    wantsProgressStatus(message) &&
    !/(?:לשנות|לעדכן|שנה את|עדכן את|change my (?:weekly )?plan|update my (?:weekly )?plan)/i.test(
      message,
    )
  ) {
    return 'progress_status';
  }
  if (learnerPlanChangeIntentHeuristic(message) && !isPlanChangeTemplate(normalized)) {
    return 'casual_plan_change';
  }
  if (wantsStudyHoursIncrease(message)) return 'study_hours_increase';
  if (wantsExamAnxietySupport(message)) return 'exam_anxiety';
  if (wantsExamReadinessAnswer(message) || isReadinessFollowUp(message, recent)) {
    return 'exam_readiness';
  }
  if (wantsProgressStatus(message)) return 'progress_status';
  if (wantsLearningPlanSnapshot(message)) return 'study_next';
  return 'learn';
}

// --- Mode contracts ---

const EXAM_READINESS_INSTRUCTION = `## Interaction mode: EXAM READINESS (mandatory)
Answer DIRECTLY — timeline verdict using days until exam, hours/week, plan topics, mastery gaps, and the bilingual progress briefing.
- No Socratic opening. No topic-by-topic diagnostic checklist unless explicitly requested.
- Never claim 100% / ~100% / "מאה אחוז" / "guaranteed" for bagrut success — not even as an aspirational target. Use humble readiness band/pace only (ADR-0010/0011).
- If learner already affirmed they know topics, accept it → recommend practice/drills.
- End with ONE concrete action for remaining days.
- Plan edits: only if they explicitly ask — then the guided chat flow (propose → confirm). Never invent a rewrite on this turn.`;

const EXAM_ANXIETY_INSTRUCTION = `## Interaction mode: EXAM ANXIETY (ADR-0012, mandatory)
Follow the pressure-family 4-beat contract.
- Validate briefly in natural language.
- Honest status from the AUTHORITATIVE learner-facing pack (pace + readiness). If at_risk: no empty reassurance.
- Exactly ONE next step from the pack — never a topic menu; never invent a new plan.
- Offer to start that one topic.
- Plan/hour changes only if they explicitly ask — then the guided chat flow. Do NOT volunteer a rewrite on this turn.`;

const CONTEXT_CHALLENGE_INSTRUCTION = `## Interaction mode: CONTEXT CHALLENGE (ADR-0012, mandatory)
Learner challenges that you don't know their plan/status.
- You DO know — use the AUTHORITATIVE pack immediately.
- Never say you don't know. One next step from the pack.`;

const PLAN_OWNERSHIP_INSTRUCTION = `## Interaction mode: PLAN OWNERSHIP (ADR-0012, mandatory)
Learner already has a plan; asks if you want to change it.
- You are NOT replacing their plan. No new daily/weekly plan offer.
- Changes → guided chat flow only if they insist. Never send them to a form.
- Address concern via status pack + one next step.`;

const PROGRESS_STATUS_INSTRUCTION = `## Interaction mode: PROGRESS STATUS (ADR-0012, mandatory)
The learner is asking about THEIR current study plan / progress / what you know about them — not to change it.
Answer from the AUTHORITATIVE learner-facing status pack + profile/plan/persona blocks.
- You already have their goal, deadline, hours/week, pace, and (when present) weekly plan. NEVER ask them for pace, weekly hours, theory load, program name, or subjects.
- Never say you lack status/memory when those packs are present. Never offer to build a new plan on this turn.
- Never start a plan-change / slot-filling flow on this turn.
- No XP/ISO/raw dumps; no "gaps: none flagged"; no knowledge denial.
- End with the pack's single next step.`;

const STUDY_HOURS_INSTRUCTION = `## Interaction mode: STUDY HOURS INCREASE (mandatory)
Acknowledge the extra hours. Continue the guided plan-change conversation so weekly hours update after they confirm a proposal.
Never tell them to ask parents/teachers for permission. Never send them to a form.`;

const CASUAL_PLAN_CHANGE_INSTRUCTION = `## Interaction mode: CASUAL PLAN CHANGE (mandatory)
Handle the change in this chat: one clarifying question at a time (exact goal/exam, then date), then propose a diff and wait for yes/no.
Do NOT claim the plan was updated. Do NOT mention a sidebar, a form, or a copy-paste template.
You may name a concrete example of a specific goal so they know what "specific" means.`;

export function buildPlanTemplateSuggestion(
  ctx: PlanTemplateSuggestionContext,
  locale: 'he' | 'en' = 'he',
): string | null {
  const subjects = ctx.subjects ?? [];
  const isPhysics =
    subjects.includes('physics') ||
    ctx.goalKey === 'bagrut_physics' ||
    /פיזיק|physics/i.test(ctx.goal ?? '');
  const isMath =
    subjects.includes('math') ||
    /bagrut_math|calculus1|linear_algebra|university_prep/.test(ctx.goalKey ?? '') ||
    /מתמטיק|math/i.test(ctx.goal ?? '');

  const dailyHours =
    ctx.hoursPerWeek && ctx.hoursPerWeek >= 14
      ? Math.min(8, Math.round(ctx.hoursPerWeek / 7))
      : 5;

  if (locale === 'he') {
    if (isPhysics) {
      return [
        '**דוגמה למטרה מדויקת (שאלו בשיחה — בלי טופס):**',
        'מטרה או מבחן: בגרות פיזיקה מכניקה (036-361)',
        'מועד: עוד שבוע',
        `שעות: מוכן ללמוד ${dailyHours} שעות ביום`,
      ].join('\n');
    }
    if (isMath) {
      return [
        '**דוגמה למטרה מדויקת (שאלו בשיחה — בלי טופס):**',
        'מטרה או מבחן: בגרות מתמטיקה 5 יח״ל',
        'מועד: עוד שבוע',
        `שעות: מוכן ללמוד ${dailyHours} שעות ביום`,
      ].join('\n');
    }
    return [
      '**שאלו בשיחה (בלי טופס):**',
      'מטרה או מבחן: [מבחן / מטרה מדויקת במתמטיקה או פיזיקה]',
      'מועד: [תאריך או "עוד שבוע"]',
      'שעות: [שעות ביום אם רלוונטי]',
    ].join('\n');
  }

  if (isPhysics) {
    return [
      '**Example of a specific goal (ask in chat — no form):**',
      'Goal or exam: Bagrut Physics Mechanics (036-361)',
      'Target date: in one week',
      `Hours: ready to study ${dailyHours} hours/day`,
    ].join('\n');
  }
  return [
    '**Ask in chat (no form):**',
    'Goal or exam: [specific math or physics exam]',
    'Target date: [date or "in one week"]',
    'Hours: [hours/day if relevant]',
  ].join('\n');
}

/** Turns about the material itself. */
const TEACHING_INTENTS: ReadonlySet<TutorChatIntent> = new Set<TutorChatIntent>([
  'learn',
  'hint_only',
  'worked_solution',
  'recovery_simplify',
  'conversation_advance',
  'agent_correction',
]);

export function isTeachingIntent(intent: TutorChatIntent): boolean {
  return TEACHING_INTENTS.has(intent);
}

export function buildTutorInteractionContract(
  intent: TutorChatIntent,
  locale: 'he' | 'en',
  ctx: TutorIntentContext = {},
): TutorInteractionContract {
  const pref = ctx.tutorModePreference ?? 'socratic';
  const suggestionCtx: PlanTemplateSuggestionContext = {
    subjects: ctx.subjects,
    goalKey: ctx.goalKey,
    hoursPerWeek: ctx.hoursPerWeek,
  };
  const templateSuggestion =
    intent === 'casual_plan_change' || intent === 'study_hours_increase'
      ? buildPlanTemplateSuggestion(suggestionCtx, locale)
      : null;

  const base: TutorInteractionContract = {
    intent,
    teachingStyle: pref,
    allowSocraticOpening: pref === 'socratic',
    allowTopicChecklist: true,
    injectPlanCatalog: false,
    injectCasualPlanChangeGuide: false,
    injectLearningPlanSnapshot: false,
    planGuidanceLine: TEACHING_INTENTS.has(intent)
      ? null
      : locale === 'he'
        ? 'שינוי תוכנית — בשיחה כאן: שאלה אחת בכל פעם, הצגת השינוי, ואישור לפני החלה.'
        : 'Plan changes happen in this chat: one question at a time, show the diff, apply after they confirm.',
    turnInstruction: null,
    templateSuggestion,
  };

  switch (intent) {
    case 'plan_template':
      return {
        ...base,
        teachingStyle: 'direct',
        allowSocraticOpening: false,
        allowTopicChecklist: false,
        injectPlanCatalog: true,
        planGuidanceLine:
          locale === 'he'
            ? 'השרת מעדכן את התוכנית מההודעה הזו. אל תמציא תוכנית; המתן לאישור ✅ מהמערכת.'
            : 'The server applies the plan from this message. Do not invent a plan; wait for system ✅.',
        turnInstruction:
          locale === 'he'
            ? '## Interaction mode: PLAN APPLY\nאל תוסיף שאלות. אל תמציא תוכנית. השרת מטפל בעדכון.'
            : '## Interaction mode: PLAN APPLY\nNo questions. Do not invent a plan. Server handles the update.',
      };

    case 'hint_only':
      return {
        ...base,
        teachingStyle: 'socratic',
        allowSocraticOpening: true,
        allowTopicChecklist: false,
        turnInstruction: null,
      };

    case 'conversation_advance':
      return {
        ...base,
        teachingStyle: 'direct',
        allowSocraticOpening: false,
        allowTopicChecklist: false,
        turnInstruction: null,
      };

    case 'agent_correction':
      return {
        ...base,
        teachingStyle: 'direct',
        allowSocraticOpening: false,
        allowTopicChecklist: false,
        turnInstruction: null,
      };

    case 'context_challenge':
      return {
        ...base,
        teachingStyle: 'direct',
        allowSocraticOpening: false,
        allowTopicChecklist: false,
        injectLearningPlanSnapshot: true,
        turnInstruction: CONTEXT_CHALLENGE_INSTRUCTION,
      };

    case 'plan_ownership':
      return {
        ...base,
        teachingStyle: 'direct',
        allowSocraticOpening: false,
        allowTopicChecklist: false,
        turnInstruction: PLAN_OWNERSHIP_INSTRUCTION,
      };

    case 'casual_plan_change':
      return {
        ...base,
        teachingStyle: 'direct',
        allowSocraticOpening: false,
        allowTopicChecklist: false,
        injectCasualPlanChangeGuide: true,
        turnInstruction: [
          CASUAL_PLAN_CHANGE_INSTRUCTION,
          templateSuggestion ?? '',
        ]
          .filter(Boolean)
          .join('\n\n'),
      };

    case 'study_hours_increase':
      return {
        ...base,
        teachingStyle: 'direct',
        allowSocraticOpening: false,
        allowTopicChecklist: false,
        injectCasualPlanChangeGuide: true,
        turnInstruction: [
          STUDY_HOURS_INSTRUCTION,
          templateSuggestion ?? '',
        ]
          .filter(Boolean)
          .join('\n\n'),
      };

    case 'exam_anxiety':
      return {
        ...base,
        teachingStyle: 'direct',
        allowSocraticOpening: false,
        allowTopicChecklist: false,
        injectCasualPlanChangeGuide: false,
        injectLearningPlanSnapshot: true,
        planGuidanceLine:
          locale === 'he'
            ? 'אל תציע תוכנית חדשה. צעד אחד מהשבוע הפעיל. שינוי תוכנית — רק אם ביקשו במפורש, ואז בשיחה כאן.'
            : 'Do not offer a new plan. One step from the active week. Plan edits only if they explicitly ask — then in this chat.',
        turnInstruction: EXAM_ANXIETY_INSTRUCTION,
      };

    case 'exam_readiness':
      return {
        ...base,
        teachingStyle: 'direct',
        allowSocraticOpening: false,
        allowTopicChecklist: false,
        planGuidanceLine:
          locale === 'he'
            ? 'תן פסק דין ישיר על מוכנות לפי התוכנית (ימים, שעות, נושאים). בלי רשימת נושאים. לעולם אל תבטיח הצלחה.'
            : 'Direct readiness verdict from plan (days, hours, topics). No topic checklist. Never promise success.',
        turnInstruction: EXAM_READINESS_INSTRUCTION,
      };

    case 'progress_status':
      return {
        ...base,
        teachingStyle: 'direct',
        allowSocraticOpening: false,
        allowTopicChecklist: false,
        turnInstruction: PROGRESS_STATUS_INSTRUCTION,
      };

    case 'recovery_simplify':
      return {
        ...base,
        teachingStyle: 'direct',
        allowSocraticOpening: false,
        allowTopicChecklist: false,
        injectLearningPlanSnapshot: true,
        turnInstruction: null,
      };

    case 'worked_solution':
      return {
        ...base,
        teachingStyle: 'direct',
        allowSocraticOpening: false,
        allowTopicChecklist: false,
        turnInstruction: null,
      };

    case 'study_next':
      return {
        ...base,
        teachingStyle: 'direct',
        allowSocraticOpening: false,
        allowTopicChecklist: false,
        injectLearningPlanSnapshot: true,
        turnInstruction: null,
      };

    case 'learn':
    default:
      return {
        ...base,
        teachingStyle: pref,
        allowSocraticOpening: pref === 'socratic',
      };
  }
}

/** Apply contract to system prompt fragments (testable without DB). */
export function appendTutorContractToContext(
  context: string,
  contract: TutorInteractionContract,
): string {
  let out = context;
  if (contract.planGuidanceLine) {
    out += `\n\n## Plan guidance\n${contract.planGuidanceLine}`;
  }
  if (contract.turnInstruction) {
    out += `\n\n${contract.turnInstruction}`;
  }
  // How to teach is said in teaching-moves.ts.
  if (isTeachingIntent(contract.intent)) return out;
  out += `\n\n## Interaction guardrails`;
  out += contract.allowSocraticOpening
    ? '\n- Socratic opening allowed for this turn.'
    : '\n- Do NOT open with a Socratic question — answer directly first.';
  out += contract.allowTopicChecklist
    ? ''
    : '\n- Do NOT run a multi-step topic diagnostic checklist.';
  return out;
}
