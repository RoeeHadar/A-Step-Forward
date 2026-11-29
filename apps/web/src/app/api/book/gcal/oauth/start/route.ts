/**
 * GET /api/book/gcal/oauth/start — admin starts Google Calendar OAuth.
 */
import { NextResponse } from 'next/server';
import { randomBytes } from 'node:crypto';
import { getAuthContext, requireRole } from '@/lib/auth';
import {
  buildGoogleCalendarAuthUrl,
  googleCalendarOAuthConfigured,
} from '@/lib/google-calendar';
import { withRouteErrorGuard, serviceUnavailableResponse } from '@/lib/api-error';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

async function handleGET() {
  const auth = await getAuthContext();
  if (!auth) return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
  try {
    requireRole(auth, ['admin']);
  } catch {
    return NextResponse.json({ error: 'forbidden' }, { status: 403 });
  }
  if (!googleCalendarOAuthConfigured()) {
    return serviceUnavailableResponse(
      '[api/book/gcal/oauth/start] GET',
      'Google Calendar OAuth client id/secret not configured',
    );
  }

  const state = randomBytes(16).toString('base64url');
  const res = NextResponse.redirect(buildGoogleCalendarAuthUrl(state));
  res.cookies.set('gcal_oauth_state', state, {
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production',
    sameSite: 'lax',
    path: '/',
    maxAge: 600,
  });
  return res;
}
export const GET = withRouteErrorGuard('[api/book/gcal/oauth/start] GET failed', handleGET);
