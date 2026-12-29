import { requireUser } from '@/lib/auth/require-user';
import { isDeadAuthorization, parseAuthorizationId } from '@/lib/oauth/authorization';

type ConsentBody = { authorizationId?: unknown; allow?: unknown };

/** Answers a program's request to sign in as the reader, and says where the browser goes next. */
export async function POST(req: Request) {
  try {
    const { supabase } = await requireUser();
    const body = (await req.json().catch(() => null)) as ConsentBody | null;
    const authorizationId = parseAuthorizationId(body?.authorizationId);
    if (!authorizationId || typeof body?.allow !== 'boolean') {
      return Response.json({ message: 'Invalid answer' }, { status: 400 });
    }

    const { oauth } = supabase.auth;
    const { data, error } = body.allow
      ? await oauth.approveAuthorization(authorizationId, { skipBrowserRedirect: true })
      : await oauth.denyAuthorization(authorizationId, { skipBrowserRedirect: true });
    if (isDeadAuthorization(error)) {
      return Response.json({ message: 'This link no longer works' }, { status: 410 });
    }
    if (error) throw error;
    return Response.json({ redirectUrl: data.redirect_url });
  } catch (e) {
    if (e instanceof Response) return e;
    throw e;
  }
}
