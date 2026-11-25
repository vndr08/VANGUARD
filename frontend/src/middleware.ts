import { NextRequest, NextResponse } from "next/server";

function isAuthorised(request: NextRequest, username: string, password: string): boolean {
  const authorization = request.headers.get("authorization");
  if (!authorization?.startsWith("Basic ")) return false;

  try {
    const decoded = atob(authorization.slice("Basic ".length));
    const separator = decoded.indexOf(":");
    return separator >= 0
      && decoded.slice(0, separator) === username
      && decoded.slice(separator + 1) === password;
  } catch {
    return false;
  }
}

export function middleware(request: NextRequest) {
  const username = process.env.STAGING_ACCESS_USER;
  const password = process.env.STAGING_ACCESS_PASSWORD;

  if (username && password && !isAuthorised(request, username, password)) {
    return new NextResponse("Authentication required", {
      status: 401,
      headers: { "WWW-Authenticate": 'Basic realm="VANGUARD Staging"' },
    });
  }

  const requestHeaders = new Headers(request.headers);
  const operatorToken = process.env.OPERATOR_WRITE_TOKEN;
  const isProtectedWrite = request.method !== "GET"
    && request.method !== "HEAD"
    && (request.nextUrl.pathname.startsWith("/api/operations/")
      || request.nextUrl.pathname.startsWith("/api/geofences/"));

  if (operatorToken && isProtectedWrite) {
    requestHeaders.set("X-Vanguard-Operator-Token", operatorToken);
  }

  return NextResponse.next({ request: { headers: requestHeaders } });
}

export const config = {
  matcher: ["/((?!_next/static|_next/image|favicon.ico).*)"],
};
