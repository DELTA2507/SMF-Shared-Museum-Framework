import { randomUUID } from "node:crypto";
import type { APIRoute } from "astro";
import { apiErrorResponse, configurationErrorResponse } from "../../../lib/api-errors";
import { jsonResponse, requireUserSession, verifySameOrigin } from "../../../lib/api-security";
import { GitHubContentRepository } from "../../../lib/github-repository";
import { getServerConfig } from "../../../lib/server-config";

export const prerender = false;
const repository = new GitHubContentRepository();

const supportedImages: Record<string, string> = {
  "image/png": "png",
  "image/jpeg": "jpg",
  "image/webp": "webp",
  "image/gif": "gif",
};

export const POST: APIRoute = async ({ cookies, request }) => {
  try {
    const originError = verifySameOrigin(request);
    if (originError) return originError;
    getServerConfig();
    const session = requireUserSession(cookies);
    if (!session) return jsonResponse({ error: "unauthenticated", message: "Sign in to continue." }, 401);
    const contentLength = Number(request.headers.get("content-length") ?? 0);
    if (contentLength > 3_500_000) return jsonResponse({ error: "invalid_request", message: "Image upload is too large." }, 413);
    const form = await request.formData();
    const image = form.get("image");
    const expectedHead = form.get("expectedHead");
    if (!(image instanceof File) || typeof expectedHead !== "string" || !expectedHead) {
      return jsonResponse({ error: "invalid_request", message: "Choose an image and reload the repository before uploading." }, 400);
    }
    if (image.size < 1 || image.size > 2.5 * 1024 * 1024 || !supportedImages[image.type]) {
      return jsonResponse({ error: "invalid_request", message: "Upload a PNG, JPEG, WebP, or GIF image up to 2.5 MB." }, 400);
    }

    const extension = supportedImages[image.type]!;
    const slug = image.name.replace(/\.[^.]+$/, "").normalize("NFKD").replace(/[\u0300-\u036f]/g, "")
      .toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 40) || "image";
    const path = `public/images/${slug}-${randomUUID().slice(0, 8)}.${extension}`;
    const content = Buffer.from(await image.arrayBuffer()).toString("base64");
    const result = await repository.commit(session, {
      message: `Add media: ${slug}`,
      expectedHead,
      changes: [{ path, operation: "upsert", content, encoding: "base64" }],
    });
    return jsonResponse({ path: `/${path.replace(/^public\//, "")}`, ...result }, 201);
  } catch (error) {
    try {
      getServerConfig();
    } catch {
      return configurationErrorResponse();
    }
    return apiErrorResponse(error, cookies);
  }
};
