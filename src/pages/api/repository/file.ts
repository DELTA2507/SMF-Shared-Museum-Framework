import type { APIRoute } from "astro";
import { apiErrorResponse, configurationErrorResponse } from "../../../lib/api-errors";
import { jsonResponse, requireUserSession } from "../../../lib/api-security";
import { getServerConfig } from "../../../lib/server-config";
import { GitHubContentRepository } from "../../../lib/github-repository";

export const prerender = false;
const repository = new GitHubContentRepository();

export const GET: APIRoute = async ({ cookies, request }) => {
  try {
    getServerConfig();
    const session = requireUserSession(cookies);
    if (!session) return jsonResponse({ error: "unauthenticated", message: "Sign in to continue." }, 401);
    const path = new URL(request.url).searchParams.get("path") ?? "";
    if (path.length > 300) return jsonResponse({ error: "invalid_request", message: "Path is too long." }, 400);
    return jsonResponse(await repository.readFile(session, path));
  } catch (error) {
    try {
      getServerConfig();
    } catch {
      return configurationErrorResponse();
    }
    return apiErrorResponse(error, cookies);
  }
};
