import type { APIRoute } from "astro";
import { apiErrorResponse, configurationErrorResponse } from "../../../lib/api-errors";
import { jsonResponse, requireUserSession } from "../../../lib/api-security";
import { getServerConfig } from "../../../lib/server-config";
import { GitHubContentRepository } from "../../../lib/github-repository";

export const prerender = false;
const repository = new GitHubContentRepository();

export const GET: APIRoute = async ({ cookies }) => {
  try {
    getServerConfig();
    const session = requireUserSession(cookies);
    if (!session) return jsonResponse({ error: "unauthenticated", message: "Sign in to continue." }, 401);
    return jsonResponse(await repository.listCollections(session));
  } catch (error) {
    try {
      getServerConfig();
    } catch {
      return configurationErrorResponse();
    }
    return apiErrorResponse(error, cookies);
  }
};
