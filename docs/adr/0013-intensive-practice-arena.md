# ADR 0013: Intensive practice arena

- **Status:** Accepted (v3, 2026-12-30: the site chooses; replaces points 1 to 6 of v2)
- **Date:** 2026-07-23
- **Deciders:** Product owner + Composer (grilling sessions)
- **Related:** [ADR-0011](0011-agent-communication-quality.md), [ADR-0012](0012-agent-context-under-pressure.md), custom quiz / process-grader seal pattern

## Context

Learners need a **continuous practice arena** distinct from lessons and timed mock exams: deliberate open exam-style reps on topics they choose, with trustworthy supply, no recycle, Finish → summary, and student/teacher review.

## Decision (v3, 2026-12-30)

The product owner found practice "amateurish and bare", with questions "not matching to the student level", and tests with "so much choises it feels frightening". Both pages now start from the shared student picture (`apps/web/src/lib/student-picture.ts`).

1. **The site chooses** one session and says why; "something else" offers at most three others. There is no topic list. A lesson or the weekly plan can still open practice on its own topic.
2. **A session has 3, 6 or 8 questions** in a planned order, from warm-up to exam question, at a level set by how the topic is going and by the last answers. After a mistake comes one extra short question on the same topic, at most one for every three planned, and then the plan goes on.
3. **New students** get four short questions along their track. "Not learned yet" is an answer, not a mistake.
4. **Hints are steps of the question's own solution**, never the last one, and then a solved example. Students who want an explanation first get the example open.
5. **Typed answers are compared as maths.** What cannot be compared goes to the AI checker. Units, scientific notation and correct rounding are accepted. An answer nobody checked is not a mistake.
6. **Authored questions come first**, mostly ones that can be checked at once; the last one asks for a full written solution. One already seen returns only when nothing new is left; AI writes one only after that.
7. **Tests** open on one test that fits now. Bigger ones say what is still missing, and can be tried anyway.
8. Reasons on screen say what was counted, and say so when there are too few answers to tell.

Points 7 and 8 of v2 (grading of open work, review by students and teachers) still hold.

## Decision (v2, partly replaced)

### Product

1. Surface **`/app/practice`**: one item at a time; **no timer**. Soft goals optional; always-visible **Finish training**.
2. **Topic multi-select** from a curated bilingual full-catalog topic list (not limited to the active plan). Remember last selection. Topics locked for the session.
3. **Open-first** (≥~90%): `open` / constructed response; rare closed only when exam-faithful. Typed answers + side KaTeX cheat sheet. Bilingual stems by UI locale; no language mix; math integrity gates.
4. **Exam register** from learner goal (bagrut/uni); difficulty adapts from recent process success (≥~0.6) and light mastery.
5. **No recycle** permanently per learner (authored `question_id` + generated stem fingerprint). Authored-first from the **exam-worthy** lesson/test bank (skip pedagogical “lesson facets” fillers) + gated LLM fill; soft skip of `source_question_id`s seen in recent `test_attempts`. Honest thin-topic UI — never recycle, never junk MCQ filler. Practice and timed tests share the same corpus ecosystem; exact duplicates across them are avoided, with a small allowed thematic overlap (different numbers).
6. **Hints + Coach**: 3-step ladder + in-panel Coach no-answer until graded.
7. **Grading**: process/rubric for open (partial credit); mastery + XP on success.
8. **Review**: finished sessions persisted; learner history + linked teacher (test-attempts RBAC pattern).

### Replaces wave-1 defaults

Closed-first server queue, due/explore as main modes, and MCQ-as-default are superseded on the same route.

## Consequences

**Positive:** Learners train what they intend; exam thinking + form; durable history for teachers.

**Risks:** Open grading latency/cost; topic bank depth — mitigate with gates + authored expansion.

## Alternatives considered

- Server-picked weak-atom queue only — rejected in v2 (learners know what they want), and reversed in v3: free choice frightened learners and led them to unsuitable material.
- Fold into mock exam — rejected (no clock; endless reps).
- Photo upload of work — deferred.
