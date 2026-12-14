import { GitHubApiError } from "./github-api";
import { RepositoryConflictError, RepositoryInputError } from "./github-repository";
import { jsonResponse } from "./api-security";
import { clearUserSession } from "./sealed-cookie";
import type { AstroCookies } from "astro";

export function apiErrorResponse(error: unknown, cookies?: AstroCookies): Response {
  if (error instanceof RepositoryConflictError) {
    return jsonResponse({ error: "conflict", message: error.message }, 409);
  }
  if (error instanceof RepositoryInputError) {
    return jsonResponse({ error: "invalid_request", message: error.message }, 400);
  }
  if (error instanceof GitHubApiError) {
    if (error.status === 401) {
      if (cookies) clearUserSession(cookies);
      return jsonResponse({ error: "reauthenticate", message: "Your GitHub session expired. Sign in again." }, 401);
    }
    if (error.status === 403) return jsonResponse({ error: "forbidden", message: "GitHub denied access. Check App installation and repository permissions." }, 403);
    if (error.status === 404) return jsonResponse({ error: "not_found", message: "The configured repository or file could not be found." }, 404);
    if (error.status === 422) return jsonResponse({ error: "conflict", message: "GitHub rejected this change because the branch changed. Reload and retry." }, 409);
  }
  return jsonResponse({ error: "server_error", message: "The repository operation failed. Try again or sign in again." }, 502);
}

export function configurationErrorResponse(): Response {
  return jsonResponse({
    error: "configuration_required",
    message: "This deployment is not configured. Set the four SADF server environment variables before using the CMS.",
  }, 503);
}
