/**
 * Week-gate quiz format constant and types. Kept apart from gate-question-bank, which
 * loads the ~29 MB lesson bundle, so quiz routes can read them for free.
 */

/** v3: exam-style multipart corpus preferred; v2 lesson-bank hard items still accepted. */
export const GATE_BANK_FORMAT_VERSION = 3 as const;

/** Kinds the week-gate UI + grader support today. */
export type GateQuestionKind =
  | 'mcq'
  | 'true_false'
  | 'numeric'
  | 'short_answer'
  | 'open'
  | 'derivation';
