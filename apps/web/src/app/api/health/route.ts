import { withRouteErrorGuard } from '@/lib/api-error';
async function handleGET() {
  return Response.json({ status: 'ok', service: 'web' });
}
export const GET = withRouteErrorGuard('[api/health] GET failed', handleGET);
