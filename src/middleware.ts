import { NextResponse, type NextRequest } from "next/server";

/**
 * HTTP Basic Auth for the admin area (/admin and /api/admin/*).
 * Credentials come from ADMIN_USERNAME (default "admin") and ADMIN_PASSWORD.
 * If ADMIN_PASSWORD is not set the admin area is disabled entirely.
 */
export const config = {
  matcher: ["/admin", "/admin/:path*", "/api/admin/:path*"],
};

function safeEqual(a: string, b: string): boolean {
  // Constant-time comparison over the longer length to avoid timing leaks.
  const len = Math.max(a.length, b.length);
  let diff = a.length ^ b.length;
  for (let i = 0; i < len; i++) {
    diff |= (a.charCodeAt(i) || 0) ^ (b.charCodeAt(i) || 0);
  }
  return diff === 0;
}

function decodeBasic(header: string | null): { user: string; pass: string } | null {
  if (!header || !header.toLowerCase().startsWith("basic ")) return null;
  try {
    const decoded = new TextDecoder().decode(
      Uint8Array.from(atob(header.slice(6).trim()), (c) => c.charCodeAt(0))
    );
    const sep = decoded.indexOf(":");
    if (sep < 0) return null;
    return { user: decoded.slice(0, sep), pass: decoded.slice(sep + 1) };
  } catch {
    return null;
  }
}

export function middleware(request: NextRequest) {
  const expectedUser = process.env.ADMIN_USERNAME || "admin";
  const expectedPass = process.env.ADMIN_PASSWORD || "";

  if (!expectedPass) {
    return new NextResponse(
      "Admin area is disabled: set ADMIN_PASSWORD in web/.env.local and restart the server.",
      { status: 503, headers: { "Content-Type": "text/plain; charset=utf-8" } }
    );
  }

  const creds = decodeBasic(request.headers.get("authorization"));
  const userOk = creds ? safeEqual(creds.user, expectedUser) : false;
  const passOk = creds ? safeEqual(creds.pass, expectedPass) : false;
  if (userOk && passOk) {
    return NextResponse.next();
  }

  return new NextResponse("Authentication required", {
    status: 401,
    headers: {
      "WWW-Authenticate": 'Basic realm="XiaoZhi Admin", charset="UTF-8"',
      "Content-Type": "text/plain; charset=utf-8",
      "Cache-Control": "no-store",
    },
  });
}
