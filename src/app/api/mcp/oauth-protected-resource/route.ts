import { protectedResourceMetadata } from '@/lib/mcp/auth.server';

/** Public: a client reads this before it can sign in. */
export function GET(req: Request) {
  return Response.json(protectedResourceMetadata(req));
}
