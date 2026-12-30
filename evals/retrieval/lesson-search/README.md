# Lesson search: does a student get the right lesson, at their level?

`questions.json` holds 134 made-up questions (none from real students) for six
kinds of student. `topics` lists the lessons that answer each one, without the
level ending (`limits` covers `limits_5pt`).

| set | what | used for |
|---|---|---|
| `dev` | 40 ordinary questions | choosing the weights in `rag-lesson-weights.ts` |
| `test` | 40 ordinary questions | its misses with the old search were seen before the new one was written |
| `final` | 40 messier questions | written after the search was finished; nothing was changed for them |
| `follow_up` | 8 such as "I still don't get it", with a lesson open | choosing the weights |
| `other_topic` | 6 about something else than the open lesson | choosing the weights |

Run: `cd apps/web && npx vitest run src/lib/lesson-search.test.ts` (no network, no
AI provider, about 25 seconds).

## Measured Dec 30, 2026

First four passages, over every lesson file of this branch in a local Postgres.
Before is the search on `main` at e5bab27c, on the same lessons.

| set | questions | right lesson found | ...in the student's own version | passages not the student's own |
|---|---|---|---|---|
| `dev` | 40 | 38 → 38 | 34 → 37 | 65 → 6 of 160 |
| `test` | 40 | 33 → 38 | 26 → 35 | 77 → 13 of 160 |
| `final` | 40 | 32 → 32 | 30 → 31 | 85 → 10 of 160 |
| `follow_up` | 8 | 1 → 8 | 0 → 8 | 26 of 32 → 2 of 30 |
| `other_topic` | 6 | 4 → 6 | 4 → 6 | 12 → 0 of 24 |

`final` is the fair one for ordinary questions: other levels are mostly gone, but
the topic is found no more often than before. The misses use none of the lesson's
words ("קודם כפל או קודם חיבור?"), which word search cannot fix.

"The student's own" is what `ownLessons()` says, the same list the search uses.
`lesson-scope.test.ts` checks that list against the study plans.

The AI classifier that names the topic of a question was off in both columns.
Whether the tutor's replies get better was not measured.
