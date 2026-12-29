import { createServerClient } from '@supabase/ssr';
import { NextResponse, type NextRequest } from 'next/server';
import { isAllowedEmail } from '@/lib/auth/allowed-email';
import { AUTHORIZATION_PARAM, CONSENT_PATH, parseAuthorizationId } from '@/lib/oauth/authorization';
import type { Database } from '@/lib/supabase/database.types';

// Page requests without an allowed session go to /login. API routes check the
// session themselves (requireUser) and answer 401/403.
export async function proxy(req: NextRequest) {
  const { pathname } = req.nextUrl;
  if (pathname === '/login' || pathname.startsWith('/api/')) {
    return NextResponse.next();
  }
  let res = NextResponse.next({ request: req });
  const supabase = createServerClient<Database>(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    {
      cookies: {
        getAll: () => req.cookies.getAll(),
        setAll(cookiesToSet) {
          for (const { name, value } of cookiesToSet) req.cookies.set(name, value);
          res = NextResponse.next({ request: req });
          for (const { name, value, options } of cookiesToSet) {
            res.cookies.set(name, value, options);
          }
        },
      },
    },
  );
  const { data } = await supabase.auth.getUser();
  if (!isAllowedEmail(data.user?.email)) {
    const login = new URL('/login', req.url);
    // The one page to come back to after signing in. Only its id is passed on, never an address.
    const authorizationId =
      pathname === CONSENT_PATH && parseAuthorizationId(req.nextUrl.searchParams.get(AUTHORIZATION_PARAM));
    if (authorizationId) login.searchParams.set(AUTHORIZATION_PARAM, authorizationId);
    return NextResponse.redirect(login);
  }
  return res;
}

export const config = {
  // The browser fetches the manifest without cookies, so it and the app icons must not redirect to /login.
  matcher: ['/((?!_next/static|_next/image|icon\\.svg|apple-icon\\.png|manifest\\.webmanifest|icons/).*)'],
};
