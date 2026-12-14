import type { APIRoute } from "astro";
import { configurationErrorResponse } from "../../../lib/api-errors";
import { jsonResponse } from "../../../lib/api-security";
import { getServerConfig } from "../../../lib/server-config";
import { readUserSession } from "../../../lib/sealed-cookie";

export const prerender = false;

export const GET: APIRoute = ({ cookies }) => {
  try {
    getServerConfig();
    const session = readUserSession(cookies);
    return jsonResponse(session ? {
      authenticated: true,
      user: { login: session.user.login, name: session.user.name },
      repository: session.repository.fullName,
      expiresAt: session.expiresAt,
    } : { authenticated: false });
  } catch {
    return configurationErrorResponse();
  }
};
