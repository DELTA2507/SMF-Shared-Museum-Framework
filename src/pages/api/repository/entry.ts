import type { APIRoute } from "astro";
import { parseFrontmatter } from "astro/markdown";
import { apiErrorResponse, configurationErrorResponse } from "../../../lib/api-errors";
import { jsonResponse, requireUserSession } from "../../../lib/api-security";
import { getServerConfig } from "../../../lib/server-config";
import { GitHubContentRepository } from "../../../lib/github-repository";
import { validateEntryPayload } from "../../../lib/metadata-schema";

export const prerender = false;
const repository = new GitHubContentRepository();

function decode(content: string): string {
  return Buffer.from(content, "base64").toString("utf8");
}

export const GET: APIRoute = async ({ cookies, request }) => {
  try {
    getServerConfig();
    const session = requireUserSession(cookies);
    if (!session) return jsonResponse({ error: "unauthenticated", message: "Sign in to continue." }, 401);
    const parameters = new URL(request.url).searchParams;
    const collection = parameters.get("collection") ?? "";
    const entry = parameters.get("entry") ?? "";
    if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(collection) || !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(entry)) {
      return jsonResponse({ error: "invalid_request", message: "Collection and entry slugs are required." }, 400);
    }

    const root = `content/collections/${collection}`;
    const [markdownFile, metadataFile, collectionFile] = await Promise.all([
      repository.readFile(session, `${root}/${entry}/index.md`),
      repository.readFile(session, `${root}/${entry}/data.json`),
      repository.readFile(session, `${root}/collection.json`),
    ]);
    const markdown = decode(markdownFile.content);
    const dataText = decode(metadataFile.content);
    const collectionText = decode(collectionFile.content);
    const data = JSON.parse(dataText) as unknown;
    const collectionDefinition = JSON.parse(collectionText) as unknown;
    const parsed = parseFrontmatter(markdown);
    validateEntryPayload(markdown, data, collectionDefinition, entry);
    return jsonResponse({
      collection,
      entry,
      markdownPath: markdownFile.path,
      markdownSha: markdownFile.sha,
      metadataPath: metadataFile.path,
      metadataSha: metadataFile.sha,
      head: markdownFile.head,
      frontmatter: parsed.frontmatter,
      body: parsed.content.trimStart(),
      dataText,
    });
  } catch (error) {
    try {
      getServerConfig();
    } catch {
      return configurationErrorResponse();
    }
    return apiErrorResponse(error, cookies);
  }
};
