import {
  internalErrorResponse,
  withRouteErrorGuard,
  serviceUnavailableResponse,
} from '@/lib/api-error';
import { auth } from '@clerk/nextjs/server';
import {
  getDiagnosticSession,
  recordDiagnosticAnswer,
  completeDiagnostic,
  getDiagnosticItemById,
  updateDiagnosticSessionResults,
  persistDiagnosticSummary,
  itemToQuestion,
  dbConfigured,
} from '@/lib/neon-db';
import {
  advanceDiagnosticSession,
  diagnosticStateToResults,
  loadDiagnosticStateFromSession,
  resolveDiagnosticItemFromSession,
} from '@/lib/diagnostic-service';
import {
  diagnosticAnsweredCount,
  isDiagnosticSessionComplete,
  resolveCurrentDiagnosticItem,
} from '@/lib/diagnostic-plan';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const KEY_ORDER = ['A', 'B', 'C', 'D'];

function resolveCorrectLetter(options: { choices: string[]; correct: string }): string {
  const key = (options.correct ?? '').trim().toUpperCase();
  if (/^[A-D]$/.test(key)) return key;
  const idx = options.choices.findIndex((c) => c.trim() === key);
  return idx >= 0 ? (KEY_ORDER[idx] ?? 'A') : 'A';
}

async function handlePOST(
  req: Request,
  { params }: { params: Promise<{ sessionId: string }> },
) {
  const { userId } = await auth();
  if (!userId) return new Response('Unauthorized', { status: 401 });
  if (!dbConfigured) {
    return serviceUnavailableResponse(
      '[api/diagnostic/[sessionId]/answer] POST',
      'DATABASE_URL not configured',
    );
  }

  const { sessionId } = await params;
  const body = (await req.json()) as { item_id?: string; chosen?: string };
  if (!body.item_id || !body.chosen) {
    return Response.json({ error: 'item_id and chosen required' }, { status: 400 });
  }

  const session = await getDiagnosticSession(sessionId);
  if (!session) {
    return Response.json({ error: 'session not found' }, { status: 404 });
  }
  if (session.learner_id !== userId) {
    return Response.json({ error: 'forbidden' }, { status: 403 });
  }
  if (session.status === 'completed') {
    return Response.json({ error: 'session already completed' }, { status: 409 });
  }

  const priorState = loadDiagnosticStateFromSession(session.results);
  if (!priorState) {
    return Response.json(
      { error: 'Diagnostic session state is invalid. Please start a new diagnostic.' },
      { status: 409 },
    );
  }

  let item = await getDiagnosticItemById(body.item_id);
  if (!item) {
    item = resolveDiagnosticItemFromSession(body.item_id, priorState);
  }
  if (!item) {
    return Response.json({ error: 'item not found' }, { status: 404 });
  }

  const alreadyAnswered = priorState.responses.some((r) => r.item_id === body.item_id);
  if (alreadyAnswered) {
    const answeredCount = diagnosticAnsweredCount(priorState);
    const pending = resolveCurrentDiagnosticItem(priorState);
    if (pending && !isDiagnosticSessionComplete(priorState)) {
      return Response.json({
        complete: false,
        status: 'question',
        question: itemToQuestion(
          resolveDiagnosticItemFromSession(pending.id, priorState)!,
        ),
        question_number: answeredCount + 1,
        total: priorState.validation_queue.length,
      });
    }
  }

  const raw = item.options as { choices?: string[]; correct?: string };
  const correctLetter = resolveCorrectLetter({
    choices: raw?.choices ?? [],
    correct: raw?.correct ?? 'A',
  });
  const chosenLetter = body.chosen.trim().toUpperCase();
  const isCorrect = chosenLetter === correctLetter;

  try {
    await recordDiagnosticAnswer(
      sessionId,
      body.item_id,
      chosenLetter,
      isCorrect,
      item.topic,
      userId,
    );
  } catch (err) {
    return internalErrorResponse('[api/diagnostic/answer] record failed', err, {
      error: 'Could not save your answer. Please try again.',
    });
  }

  const advanced = await advanceDiagnosticSession(userId, priorState, {
    item_id: body.item_id,
    topic: item.topic,
    difficulty: item.difficulty,
    correct: isCorrect,
    chosen: chosenLetter,
  });

  await updateDiagnosticSessionResults(
    sessionId,
    diagnosticStateToResults(advanced.state, advanced.summary),
  );

  const answeredCount = diagnosticAnsweredCount(advanced.state);

  if (advanced.complete && advanced.summary) {
    await persistDiagnosticSummary(userId, advanced.summary);
    // Plan creation is handled by /plan-setup (thin bootstrap) — do NOT call
    // kickoffOnboardingPlan here. That function imports the neon-db monolith's
    // generateLearningPlan which caused FUNCTION_INVOCATION_TIMEOUT. Mastery
    // updates from completeDiagnostic below feed directly into the rolling-window
    // planner on the next /api/learning-plan/next call.
    const mastery = await completeDiagnostic(
      sessionId,
      userId,
      diagnosticStateToResults(advanced.state, advanced.summary),
    );
    return Response.json({
      complete: true,
      status: 'calibration_complete',
      results: {
        mastery_by_topic: mastery,
        summary: advanced.summary,
      },
      questions_answered: answeredCount,
      total: advanced.state.validation_queue.length,
    });
  }

  return Response.json({
    complete: false,
    status: 'question',
    question: itemToQuestion(advanced.nextItem!),
    question_number: answeredCount + 1,
    total: advanced.state.validation_queue.length,
  });
}
export const POST = withRouteErrorGuard(
  '[api/diagnostic/[sessionId]/answer] POST failed',
  handlePOST,
);
