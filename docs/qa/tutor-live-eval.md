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
| `LLM_API_KEY` or `GROQ_API_KEY` | The key. Missing key: the run fails. |
| `LLM_BASE_URL`, `LLM_PRIMARY_MODEL`, `LLM_FALLBACK_MODELS`, `LLM_CHEAP_MODEL`, `CHAT_MODEL_POLICY` | Same values as Vercel. Leave unset if Vercel has none. |
| `TUTOR_EVAL_FREE_HOST` | Host of the provider, such as `api.groq.com`. Set it only after someone has checked that the key is on a free tier. Requests to any other host are blocked. |
| `TUTOR_EVAL_FREE_MODELS` | The models on that key confirmed as free, comma-separated. No other model is asked. The tutor's first model must be on the list. |
| `TUTOR_EVAL_MAX_REQUESTS` | The run stops here. |
| `TUTOR_EVAL_PAUSE_SECONDS` | Wait between replies. Default 65, so a full run takes over an hour. |

Results: `passed`, `failed`, or `not_finished`. The run stops at the request limit, or as soon as the provider reports a rate, quota or credit limit, and is then `not_finished`, never `passed`. The next run on the same commit, provider and models carries on where it stopped. Any new commit starts over.

## Size

A full run is about 150 requests (concept lookup, tool planning, answer), more when replies need a repair, and about 1.4 million characters of prompts. That can be several days of a free tier. If the key is the same as the live site's, it uses up the same limits that learners need, so set `TUTOR_EVAL_MAX_REQUESTS` low.

## What differs from the live site

- The learner profile is invented, and there is no plan, mastery or saved notes.
- Lesson text comes from the bundled lessons, not Neon. Passage search over Neon is off.
- NVIDIA fallback models are never called.

## Production log

Each model-written reply logs one `chat: reply outcome` line with `outcome` set to `passed_first_time`, `repaired` or `shown_although_failed`, plus failure codes, provider and model. It holds no message text and no learner id. Status replies built from data, and turns where no model answered, are not in it.

## Grading eval

`pnpm --filter @asf/web eval:grading`, or the same workflow with `suite` set to `grading` (or `solutions`, for the first part only: 12 requests, all to the smaller model). Code: `apps/web/src/evals/grading/`. About 26 requests (14 to the main model), 20 minutes.

- **Solutions:** seven right and five faulty ones go through the check that runs before an AI-written quiz is shown. All twelve must be judged correctly.
- **Grades:** seven invented answers, graded twice each. Every grade must fall in the range set for it.

It needs the same settings as above. It stops after one request if Groq does not report the free plan's daily limit.
