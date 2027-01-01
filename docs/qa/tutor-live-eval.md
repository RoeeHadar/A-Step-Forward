# Live tutor eval

20 invented questions, asked 3 times each through the real `POST /api/chat` handler and the real model. A question counts only if all 3 replies pass. Code: `apps/web/src/evals/tutor/`.

Never add a real learner's message. Some learners are children.

## Running it

```
pnpm --filter @asf/web eval:tutor
```

or the "Evals - Tutor (live model)" workflow. It needs:

| Setting | Meaning |
| --- | --- |
| `LLM_API_KEY` or `GROQ_API_KEY` | The key. Missing key: the run fails. The workflow uses only `GROQ_API_KEY`. |
| `LLM_BASE_URL`, `LLM_PRIMARY_MODEL`, `LLM_FALLBACK_MODELS`, `LLM_CHEAP_MODEL`, `CHAT_MODEL_POLICY` | Same values as Vercel. Leave unset if Vercel has none. |
| `TUTOR_EVAL_FREE_HOST` | Host of the provider, such as `api.groq.com`. The workflow defaults to `api.groq.com`. Change it only after someone has checked that the key is on a free tier. Requests to any other host are blocked. |
| `TUTOR_EVAL_FREE_MODELS` | The models on that key confirmed as free, comma-separated. No other model is asked. The tutor's first model must be on the list. |
| `TUTOR_EVAL_MAX_REQUESTS` | The run stops here. The workflow defaults to 30. |
| `TUTOR_EVAL_PAUSE_SECONDS` | Wait between replies. Default 65, so a full run takes over an hour. |

Results: `passed`, `failed`, or `not_finished`. The run stops at the request limit, or as soon as the provider rejects the key or reports a rate, quota or credit limit, and is then `not_finished`, never `passed`. The next run on the same commit, provider and models carries on where it stopped. Any new commit starts over.

## Size

Measured on Dec 30, 2026 with the real prompts and a fake model: one pass over the 20 questions is 48 requests (39 to the main model) and about 85,000 prompt tokens on the main model. A lookup that needs a second planning round, or a reply that needs a repair, adds one request each. A full run of 3 passes is therefore about 120 to 180 requests on the main model.

Groq's free plan gives the whole account 100 requests and 200,000 tokens a day per model, and learners use the same account. The workflow stops after 30 requests, so a full run takes about 6 starts, one a day, and more if Groq's limit of 8,000 tokens a minute stops one early. The cap is per start, not per day. Start it from a branch made for the run, not from `main`: any new commit begins the run again.

## What differs from the live site

- The learner profile is invented, and there is no plan, mastery or saved notes.
- Lesson text comes from the bundled lessons, not Neon. Passage search over Neon is off.
- NVIDIA fallback models are never called.

## Production log

Each model-written reply logs one `chat: reply outcome` line with `outcome` set to `passed_first_time`, `repaired` or `shown_although_failed`, plus failure codes, provider and model. It holds no message text and no learner id. Status replies built from data, and turns where no model answered, are not in it.

## Grading eval

`pnpm --filter @asf/web eval:grading`, or the same workflow with `suite` set to `grading` (or `solutions`, for the first part only: 10 requests, all to the smaller model). Code: `apps/web/src/evals/grading/`. About 24 requests (14 to the main model), 20 minutes.

- **Solutions:** six right and four wrong ones go through the check that runs before an AI-written quiz is shown. All ten must be judged correctly.
- **Grades:** seven invented answers, graded twice each. Every grade must fall in the range set for it.

It needs the same settings as above. It stops after one request if Groq does not report the free plan's daily limit.

## Teacher tests

The same workflow with `suite` set to one of the three below. Code: `apps/web/src/evals/teacher/`. They call the functions the teacher's page calls.

- **teacher-write** (`only` picks some of its cases): 9 requests write 21 questions: every type, physics and maths, three levels, a teacher's own text (with an order hidden in it) and English. The run counts only whether each came out usable and whether the second solve agreed. `mechanics-1` to `mechanics-3` together are a class test of three questions as long as in the Bagrut. `only` with `no-check` in it writes without the second solve, which spares the main model. It prints them in full, with the English they were made in, because whether a question is right, clear and at its level has to be judged by a person who solves it. A question with parts takes three requests to the main model and one to `qwen/qwen3.8-27b`, which puts it into Hebrew. Each model has its own daily limit, and the log lists what each request used. The smaller main model only compares results.
- **teacher-check:** 24 questions with a known right or wrong key go through the check a teacher relies on. 12 requests to the main model, 8 to the smaller one, which only compares results. `only` picks groups by number, from 1.
- **teacher-marks:** 17 invented answers, with the fair points for each section set by hand before any run. 17 requests to the main model.

Learners share the free limits, so all runs of a day together stay within a third of them, in requests and in tokens: about 33 requests and 65,000 tokens for each model. A run stops at that many tokens, but does not know about earlier runs of the day. A full round of all three takes about three days; `only` splits it.

## Our chat against a plain chatbot

`pnpm --filter @asf/web eval:compare`, or the same workflow with `suite` set to `compare`. Code: `apps/web/src/evals/compare/`. It needs the same settings and stops at the same limits. Don't start it on the same day as the other test: together they would use twice the daily share.

Each question comes from an invented student. It is answered once by the real chat route, which is told about the student, and once by the same model with a one-line prompt and nothing about the student. A pair is saved only when both answers are in; otherwise the next start asks again. It is judged only when both came from the same model and our limit did not cut the plain answer short. With a fake model all 14 pairs took about 45 requests, so expect at least 2 starts at 30 each.

When all pairs are in, the run writes:

- `compare-sheet.json`: the question, the note about the student, and answers A and B in a mixed order. Give judges only this file.
- `compare-key.json`: which answer is ours.

How to judge and read the result: [tutor-compare.md](tutor-compare.md). `tally` in `sheet.ts` counts the votes on one question of that sheet and says how often a result that uneven would come from chance alone.

The site answers some messages with a fixed text and never asks the model. Those are judged too, because learners see them; the summary names them.

Different from the live site: without a database, our chat gets no lesson search results, saved notes, XP, weekly training block or skill path (the prerequisites with a percentage each). The student's profile, answers, averages and this week's topics are invented but go through the site's own code. Topics due for review are worked out from those answers, with one skill for each topic.
