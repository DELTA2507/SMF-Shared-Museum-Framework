import type { APIRoute } from "astro";
import { z } from "astro/zod";
import { apiErrorResponse, configurationErrorResponse } from "../../../lib/api-errors";
import { jsonResponse, isJsonRequest, requireUserSession, verifySameOrigin } from "../../../lib/api-security";
import { GitHubContentRepository } from "../../../lib/github-repository";
import { getServerConfig } from "../../../lib/server-config";

export const prerender = false;
const repository = new GitHubContentRepository();

const changeSchema = z.discriminatedUnion("operation", [
  z.object({
    path: z.string().min(1).max(300),
    operation: z.literal("upsert"),
    content: z.string().max(4_500_000),
    encoding: z.enum(["utf-8", "base64"]),
    expectedSha: z.string().optional(),
  }),
  z.object({ path: z.string().min(1).max(300), operation: z.literal("delete"), expectedSha: z.string().min(1) }),
]);

const requestSchema = z.object({
  message: z.string().min(1).max(120),
  expectedHead: z.string().min(1),
  changes: z.array(changeSchema).min(1).max(20),
});

export const POST: APIRoute = async ({ cookies, request }) => {
  try {
    const originError = verifySameOrigin(request);
    if (originError) return originError;
    getServerConfig();
    const session = requireUserSession(cookies);
    if (!session) return jsonResponse({ error: "unauthenticated", message: "Sign in to continue." }, 401);
    if (!isJsonRequest(request)) return jsonResponse({ error: "invalid_request", message: "Send a JSON request." }, 415);
    const contentLength = Number(request.headers.get("content-length") ?? 0);
    if (contentLength > 5_000_000) return jsonResponse({ error: "invalid_request", message: "Commit request is too large." }, 413);
    const input = await request.json().catch(() => undefined);
    const parsed = requestSchema.safeParse(input);
    if (!parsed.success) return jsonResponse({ error: "invalid_request", message: "Commit request is invalid." }, 400);
    const result = await repository.commit(session, parsed.data);
    return jsonResponse(result);
  } catch (error) {
    try {
      getServerConfig();
    } catch {
      return configurationErrorResponse();
    }
    return apiErrorResponse(error, cookies);
  }
};
