import { NextResponse } from 'next/server';
import { API_BASE_URL } from '@/lib/api';
import { withRouteErrorGuard } from '@/lib/api-error';

export const runtime = 'nodejs';

async function handleGET() {
  try {
    await fetch(`${API_BASE_URL}/v1/warmup`, {
      signal: AbortSignal.timeout(5000),
    });
  } catch {
    // best-effort — ignore failures
  }
  return NextResponse.json({ status: 'ok' });
}
export const GET = withRouteErrorGuard('[api/warmup] GET failed', handleGET);
