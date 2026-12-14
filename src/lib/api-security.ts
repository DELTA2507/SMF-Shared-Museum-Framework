import type { AstroCookies } from "astro";
import { getServerConfig } from "./server-config";
import { clearDeviceState, readUserSession, type UserSession } from "./sealed-cookie";

export function verifySameOrigin(request: Request): Response | undefined {
  let origin: string | undefined;
  try {
    origin = request.headers.get("origin") ?? undefined;
  } catch {
    return new Response("Invalid request origin.", { status: 403 });
  }
  if (origin !== getServerConfig().siteOrigin) {
    return new Response("Cross-origin request rejected.", { status: 403 });
  }
  return undefined;
}

export function jsonResponse(data: unknown, status = 200, headers?: HeadersInit): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store", ...Object.fromEntries(new Headers(headers)) },
  });
}

export function requireUserSession(cookies: AstroCookies): UserSession | undefined {
  const session = readUserSession(cookies);
  if (!session) clearDeviceState(cookies);
  return session;
}

export function isJsonRequest(request: Request): boolean {
  return request.headers.get("content-type")?.includes("application/json") ?? false;
}
