# Lessons read one screen at a time

A school lesson should make a student understand, not hand them the material.
This is the format for that. The first one is `definite_integrals__5pt`.

## What a lesson does

1. **Starts with something real**: a tap, a trip, a shop. No definition, no formula.
2. **Puts one idea on each screen**, in 5 to 10 screens, in plain words.
3. **Gives something to try on almost every screen**, from the first or second one.
4. **Gives the formula only after its meaning.** The student could nearly have found it.
5. **Shows the main idea in at least four ways**: `numbers`, `graph`, `drawing`, `words`, `life`. The student picks.
6. **Works an exam-style question together**, step by step, and then leaves one to do alone.

No proof on the main path. If a student may wonder why something is true, a few plain
sentences go in `more`, which is closed until pressed. Topics where the exam itself asks
for a proof (geometry, induction) are the exception.

## The data

A lesson is still `scripts/seed_data/lessons/<id>.json`. Each section is one screen: `kind`,
titles and text as before, plus `step`. All types are in `apps/web/src/lib/lesson-steps.ts`.
On the screen the order is: text, `slider` and `readouts`, `figures`, `key` (the one
sentence to remember), `views`, `tries`, `more`.

- Every text is in Hebrew and in English.
- `figures` are data: `plot`, `shape`, `line` (number line), `bars`, `tree`, `tank`. A number
  can be a formula in `t`, the slider's value: `"2t"`. Text in a picture has no `$...$`.
  Each picture has a `caption`, or an `alt` that says it in words for people who cannot see it.
- `tries`: either `accept` (typed) or `options` with `correct`. `right` holds the answer and
  why. `slips` name wrong answers with a known cause. When the question is to simplify, name the
  question's own expression as a slip, or copying it back counts as right. The page says "Correct." and "Not yet."
- Use the kind `worked_example` for at least two screens. Practice shows that text alone to
  a student, so it must hold the whole question and the whole solution.
- At least two quiz questions, and better four, have the kind `open`, with a full worked solution. The weekly
  test takes its questions from those.

## Checks

- `scripts/lib/lesson-steps.mjs`: length, languages, tries, pictures, no proofs. Runs in CI
  with `npm run test:scripts` and in the rewrite-bar audit, which asks nothing about length.
- `apps/web/src/lib/lesson-steps.test.ts`: every lesson accepts its own answers, knows its
  slips and draws its pictures.

Neither can tell whether a lesson is clear. Read it as the student would.
