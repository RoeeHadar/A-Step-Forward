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

First four passages, all 327 or 328 lessons in a local Postgres. Before is `main`
at e5bab27c, which is what the live site ran.

| set | questions | right lesson found | ...in the student's own version | passages not the student's own |
|---|---|---|---|---|
| `dev` | 40 | 37 → 38 | 33 → 37 | 68 → 6 of 160 |
| `test` | 40 | 32 → 38 | 24 → 35 | 81 → 15 of 160 |
| `final` | 40 | 31 → 32 | 29 → 31 | 90 → 12 of 160 |
| `follow_up` | 8 | 1 → 8 | 1 → 8 | 26 → 2 of 32 |
| `other_topic` | 6 | 4 → 6 | 4 → 6 | 14 → 2 of 24 |

`final` is the fair one for ordinary questions: the search no longer brings other
levels, but it finds the topic about as often as before. The misses use none of
the lesson's words ("קודם כפל או קודם חיבור?"), which word search cannot fix.

The AI classifier that names the topic of a question was off in both columns. It
is usually on in the tutor, so it may find topics that word search misses.
Whether the tutor's replies get better was not measured.
