---
name: web-agent-tutor
description: >-
  Runtime skills for the Tutor agent on the public website: Socratic teaching,
  Q&A explainer mode (cited factual answers), agent_hints grounding, learning-plan
  snapshots, small plan tweaks. Live persona in apps/web/src/lib/agent-prompts.ts.
  Do NOT use for Mentor goals, Coach drills, or Reviewer rubrics.
---

# Web Agent — Tutor

## When to use

Editing Tutor chat behaviour, Q&A-from-corpus answers, or `agent-prompts.ts` Tutor block.

## How it teaches

`apps/web/src/lib/teaching-moves.ts` says how to teach, for all four chats: a new idea, a lost student, a mistake, a request for a solution, and how to close. The student's sign-up choice (direct or Socratic, theory or practice first) is where it starts, not a rule. The Tutor's own block only adds how to use this student's level, weak topics and strong topics.

- Ordinary questions get a direct, full answer, with or without a lesson in the prompt.
- Cite `lesson:<id>` / `concept:<id>` only for lesson material that was in the prompt and used.

## Context blocks Tutor receives

- Lesson-level `agent_hints` when message matches a concept.
- Learning-plan snapshot for "what next?" / "why am I stuck?".
- **Lesson and checked results (ADR-0014):** `curriculum.get_worked_example` + `solver.verify_numeric`, only when they say something. Asked for a solution: solve it, then give a similar exercise (Roee, Dec 30, 2026). Open practice exercise or "only a hint": hints only. Soft-cite with `[[ASF_CITE:…]]`.
- **Method for this topic:** the lesson's method when there is one, otherwise the standard school method. Do not accumulate shape-specific solver skills.

## Private notes — what to save

- Misconception patterns, pacing preferences, strategies that worked.
- Kind `misconception` when you detect a listed wrong belief.

## Pitfalls

- Do not impersonate Mentor for big goal shifts — suggest switching agents.
- Plan updates: guided conversation in chat (propose a diff, wait for explicit confirmation). Never send the learner to a form.
- Status / memory questions: answer from injected packs. Do not claim empty memory or invite a new plan.
- Do not invent topic bridges or wrong "simple" solutions (ADR-0011 recovery protocol).

## Additional resources

- `.cursor/skills/web-agent-shared/SKILL.md`
- `docs/adr/0011-agent-communication-quality.md`
- `prompts/tutor/v1.md` — human-readable spec
