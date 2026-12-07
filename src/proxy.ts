import { NextRequest, NextResponse } from "next/server";

export function proxy(request: NextRequest) {
  const response = NextResponse.next();

  // Emitir HSTS únicamente en producción real sobre HTTPS (nunca sobre http://127.0.0.1:3000)
  const forwardedProto = request.headers.get("x-forwarded-proto")?.split(",")[0]?.trim().toLowerCase();
  const isHttps = forwardedProto === "https" || request.nextUrl.protocol === "https:";
  if (process.env.NODE_ENV === "production" && isHttps) {
    response.headers.set("Strict-Transport-Security", "max-age=31536000; includeSubDomains");
  }

  return response;
}

export const config = {
  matcher: ["/((?!api|_next/static|_next/image|favicon.ico|logo.png|.*\\.png$).*)"],
};
