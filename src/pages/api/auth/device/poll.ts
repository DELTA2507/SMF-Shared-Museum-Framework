import type { APIRoute } from "astro";
import { apiErrorResponse, configurationErrorResponse } from "../../../../lib/api-errors";
import { jsonResponse, verifySameOrigin } from "../../../../lib/api-security";
import { createUserSession, RepositoryAuthorizationError, verifyRepositoryAuthorization } from "../../../../lib/github-auth";
import { interpretDeviceTokenResponse } from "../../../../lib/device-flow";
import { getServerConfig } from "../../../../lib/server-config";
import {
  clearDeviceState,
  readDeviceState,
  writeDeviceState,
  writeUserSession,
} from "../../../../lib/sealed-cookie";

export const prerender = false;

export const POST: APIRoute = async ({ request, cookies }) => {
  try {
    const originError = verifySameOrigin(request);
    if (originError) return originError;
    const config = getServerConfig();
    const state = readDeviceState(cookies);
    if (!state) return jsonResponse({ error: "device_flow_expired", message: "Start sign-in again to receive a new code." }, 410);

    const waitMilliseconds = state.nextPollAt - Date.now();
    if (waitMilliseconds > 0) {
      const retryAfterSeconds = Math.ceil(waitMilliseconds / 1000);
      return jsonResponse({ status: "pending", intervalSeconds: retryAfterSeconds }, 429, { "Retry-After": String(retryAfterSeconds) });
    }

    const response = await fetch("https://github.com/login/oauth/access_token", {
      method: "POST",
      headers: { Accept: "application/json", "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        client_id: config.clientId,
        device_code: state.deviceCode,
        grant_type: "urn:ietf:params:oauth:grant-type:device_code",
        repository_id: config.repositoryId,
      }),
      signal: AbortSignal.timeout(12000),
    });
    const body = await response.json().catch(() => undefined) as { access_token?: string; expires_in?: number; error?: string } | undefined;
    if (!response.ok || !body) return jsonResponse({ error: "github_unavailable", message: "GitHub could not complete sign-in." }, 502);

    const result = interpretDeviceTokenResponse(body, state);
    if (result.kind === "pending") {
      writeDeviceState(cookies, result.state);
      return jsonResponse({ status: "pending", intervalSeconds: result.state.intervalSeconds }, 202);
    }
    if (result.kind === "expired") {
      clearDeviceState(cookies);
      return jsonResponse({ error: "device_flow_expired", message: "That GitHub code expired. Start sign-in again." }, 410);
    }
    if (result.kind === "denied") {
      clearDeviceState(cookies);
      return jsonResponse({ error: "access_denied", message: "GitHub authorization was denied." }, 403);
    }
    if (result.kind === "failed") {
      clearDeviceState(cookies);
      return jsonResponse({ error: "authorization_failed", message: "GitHub did not return an access token. Start sign-in again." }, 401);
    }

    try {
      const verified = await verifyRepositoryAuthorization(result.accessToken);
      const session = createUserSession(result.accessToken, result.expiresIn, verified);
      clearDeviceState(cookies);
      writeUserSession(cookies, session);
      return jsonResponse({
        status: "authenticated",
        user: { login: session.user.login, name: session.user.name },
        repository: session.repository.fullName,
        expiresAt: session.expiresAt,
      });
    } catch (error) {
      clearDeviceState(cookies);
      if (import.meta.env.DEV) {
        console.warn("[github-auth-debug]", {
          stage: error instanceof RepositoryAuthorizationError ? error.stage : "unexpected_verification_error",
          httpStatus: error instanceof RepositoryAuthorizationError ? error.httpStatus ?? null : null,
        });
      }
      return jsonResponse({
        error: "repository_access_denied",
        message: "GitHub sign-in succeeded, but repository verification failed. Check the VS Code terminal for the safe [github-auth-debug] stage and try again.",
      }, 403);
    }
  } catch {
    try {
      getServerConfig();
    } catch {
      return configurationErrorResponse();
    }
    return apiErrorResponse(new Error("GitHub authorization could not be completed."));
  }
};
