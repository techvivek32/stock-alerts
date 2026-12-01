import { type NextRequest, NextResponse } from "next/server";
import {
  SESSION_COOKIE,
  hasSecret,
  verifySessionToken,
} from "@/lib/auth/session";

/**
 * Gate every page and API route behind a valid session.
 *
 * This runs on the Edge runtime, so it can only verify the JWT signature —
 * no MongoDB, no bcrypt. The tokenVersion check that kills sessions after a
 * password change happens in the route handlers, which run on Node.
 */

const PUBLIC_PATHS = ["/login", "/api/auth/login", "/api/auth/status"];

function isPublic(pathname: string): boolean {
  return PUBLIC_PATHS.some(
    (p) => pathname === p || pathname.startsWith(`${p}/`),
  );
}

export async function middleware(request: NextRequest) {
  const { pathname } = request.nextUrl;

  if (isPublic(pathname)) return NextResponse.next();

  // Without a secret no token can be trusted, so fail closed rather than
  // leaving the dashboard open.
  if (!hasSecret()) {
    if (pathname.startsWith("/api/")) {
      return NextResponse.json(
        {
          error:
            "SESSION_SECRET is not configured. Run npm run seed:admin and add the value it prints to .env.local, then restart.",
        },
        { status: 503 },
      );
    }
    const url = request.nextUrl.clone();
    url.pathname = "/login";
    url.searchParams.set("error", "no-secret");
    return NextResponse.redirect(url);
  }

  const token = request.cookies.get(SESSION_COOKIE)?.value;
  const session = token ? await verifySessionToken(token) : null;

  if (session) return NextResponse.next();

  if (pathname.startsWith("/api/")) {
    return NextResponse.json(
      { error: "Not signed in" },
      { status: 401 },
    );
  }

  const url = request.nextUrl.clone();
  url.pathname = "/login";
  // Send the user back where they were headed once they sign in.
  if (pathname !== "/") url.searchParams.set("next", pathname);
  return NextResponse.redirect(url);
}

export const config = {
  /**
   * Everything except Next's own assets and the icon. Static files must stay
   * reachable or the login page itself cannot render.
   */
  matcher: ["/((?!_next/static|_next/image|favicon.ico|icon.svg).*)"],
};
