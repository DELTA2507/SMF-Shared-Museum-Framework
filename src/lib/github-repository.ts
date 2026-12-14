import { getServerConfig } from "./server-config";
import { githubApi, githubPath } from "./github-api";
import { validateEntryPayload } from "./metadata-schema";
import type { ContentRepository, ContentRepositorySession, RepositoryChange, RepositoryCommitRequest } from "./content-persistence";
import { isAllowedRepositoryPath, isConfiguredRepositorySession } from "./repository-path";

export class RepositoryConflictError extends Error {}
export class RepositoryInputError extends Error {}

type GitHubRepository = {
  id: number;
  full_name: string;
  default_branch: string;
  permissions?: { push?: boolean };
};
type GitReference = { object: { sha: string } };
type GitCommit = { sha: string; tree: { sha: string } };
type GitTree = { sha: string; truncated?: boolean; tree: Array<{ path: string; sha: string; type: string }> };
type ContentsFile = { type: string; path: string; sha: string; encoding: string; content: string; size: number };
type GitHubContent = { sha: string };

const maxTextFileBytes = 512 * 1024;
const maxImageBytes = 2.5 * 1024 * 1024;

function apiRepoPath(session: ContentRepositorySession): string {
  const { repositoryId } = getServerConfig();
  if (!isConfiguredRepositorySession(session.repository.id, repositoryId)) {
    throw new RepositoryInputError("Session repository does not match this deployment.");
  }
  return `/repositories/${encodeURIComponent(repositoryId)}`;
}

async function repo(session: ContentRepositorySession): Promise<GitHubRepository> {
  return githubApi<GitHubRepository>(apiRepoPath(session), session.accessToken);
}

async function head(session: ContentRepositorySession) {
  const repository = await repo(session);
  const reference = await githubApi<GitReference>(
    `/repos/${githubPath(repository.full_name)}/git/ref/heads/${encodeURIComponent(repository.default_branch)}`,
    session.accessToken,
  );
  const commit = await githubApi<GitCommit>(
    `/repos/${githubPath(repository.full_name)}/git/commits/${encodeURIComponent(reference.object.sha)}`,
    session.accessToken,
  );
  return { repository, revision: reference.object.sha, treeSha: commit.tree.sha };
}

async function treeAt(session: ContentRepositorySession, repositoryName: string, treeSha: string): Promise<GitTree> {
  const tree = await githubApi<GitTree>(
    `/repos/${githubPath(repositoryName)}/git/trees/${encodeURIComponent(treeSha)}?recursive=1`,
    session.accessToken,
  );
  if (tree.truncated) throw new Error("Repository tree is too large to list safely.");
  return tree;
}

async function fileAt(session: ContentRepositorySession, repositoryName: string, path: string, branch: string): Promise<ContentsFile> {
  return githubApi<ContentsFile>(
    `/repos/${githubPath(repositoryName)}/contents/${githubPath(path)}?ref=${encodeURIComponent(branch)}`,
    session.accessToken,
  );
}

export function validateRepositoryPath(path: string): void {
  if (!isAllowedRepositoryPath(path)) {
    throw new RepositoryInputError("CMS operations are limited to collection metadata, entry Markdown/data, and public images.");
  }
}

function byteLength(change: Extract<RepositoryChange, { operation: "upsert" }>): number {
  if (change.encoding !== "base64") return Buffer.byteLength(change.content, "utf8");
  const bytes = Buffer.from(change.content, "base64");
  if (!change.content || bytes.toString("base64") !== change.content) {
    throw new RepositoryInputError("Image content must be valid base64.");
  }
  return bytes.byteLength;
}

function decodeChange(change: Extract<RepositoryChange, { operation: "upsert" }>): string {
  return change.encoding === "base64"
    ? Buffer.from(change.content, "base64").toString("utf8")
    : change.content;
}

function validateImageBytes(change: Extract<RepositoryChange, { operation: "upsert" }>): void {
  if (!change.path.startsWith("public/images/")) return;
  const bytes = Buffer.from(change.content, "base64");
  const extension = change.path.split(".").at(-1)?.toLowerCase();
  const valid = extension === "png"
    ? bytes.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))
    : extension === "jpg" || extension === "jpeg"
      ? bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff
      : extension === "gif"
        ? bytes.subarray(0, 3).toString("ascii") === "GIF"
        : extension === "webp"
          ? bytes.subarray(0, 4).toString("ascii") === "RIFF" && bytes.subarray(8, 12).toString("ascii") === "WEBP"
          : false;
  if (!valid) throw new RepositoryInputError("Image extension and file content do not match a supported image format.");
}

async function validateEntryChanges(
  session: ContentRepositorySession,
  repositoryName: string,
  branch: string,
  treeEntries: GitTree["tree"],
  changes: RepositoryChange[],
): Promise<void> {
  const byPath = new Map(changes.map((change) => [change.path, change]));
  const affectedEntries = new Set<string>();

  for (const change of changes) {
    const match = change.path.match(/^content\/collections\/([a-z0-9-]+)\/([a-z0-9-]+)\/(index\.md|data\.json)$/);
    if (match) affectedEntries.add(`${match[1]}/${match[2]}`);
    if (change.path.startsWith("content/collections/") && change.path.endsWith("/collection.json")) {
      throw new RepositoryInputError("Collection schemas cannot be changed through the entry CMS.");
    }
  }

  for (const entryKey of affectedEntries) {
    const [collectionSlug, entrySlug] = entryKey.split("/") as [string, string];
    const markdownPath = `content/collections/${entryKey}/index.md`;
    const metadataPath = `content/collections/${entryKey}/data.json`;
    const markdownChange = byPath.get(markdownPath);
    const metadataChange = byPath.get(metadataPath);
    const deleteMarkdown = markdownChange?.operation === "delete";
    const deleteMetadata = metadataChange?.operation === "delete";
    if (deleteMarkdown !== deleteMetadata) {
      throw new RepositoryInputError("Delete both index.md and data.json together to remove an entry.");
    }
    if (deleteMarkdown && deleteMetadata) continue;

    const markdown = markdownChange?.operation === "upsert"
      ? decodeChange(markdownChange)
      : Buffer.from((await fileAt(session, repositoryName, markdownPath, branch)).content, "base64").toString("utf8");
    const metadataText = metadataChange?.operation === "upsert"
      ? decodeChange(metadataChange)
      : Buffer.from((await fileAt(session, repositoryName, metadataPath, branch)).content, "base64").toString("utf8");
    let metadata: unknown;
    try {
      metadata = JSON.parse(metadataText) as unknown;
    } catch {
      throw new RepositoryInputError(`${metadataPath} must contain valid JSON.`);
    }
    const collectionPath = `content/collections/${collectionSlug}/collection.json`;
    const collectionChange = byPath.get(collectionPath);
    const collectionText = collectionChange?.operation === "upsert"
      ? decodeChange(collectionChange)
      : Buffer.from((await fileAt(session, repositoryName, collectionPath, branch)).content, "base64").toString("utf8");
    let collection: unknown;
    try {
      collection = JSON.parse(collectionText) as unknown;
    } catch {
      throw new RepositoryInputError(`${collectionPath} must contain valid JSON.`);
    }

    let validated: ReturnType<typeof validateEntryPayload>;
    try {
      validated = validateEntryPayload(markdown, metadata, collection, entrySlug);
    } catch (error) {
      throw new RepositoryInputError(error instanceof Error ? error.message : "Entry content does not match its collection schema.");
    }
    const referencedAssets = [
      validated.metadata.coverImage,
      ...validated.metadata.attachments.map(({ src }) => src),
    ].filter((value): value is string => Boolean(value));
    const treePathSet = new Set(treeEntries.filter(({ type }) => type === "blob").map(({ path }) => path));
    for (const src of referencedAssets) {
      if (!src.startsWith("/") || src.startsWith("//") || src.includes("..")) {
        throw new RepositoryInputError(`Media reference must be a root-relative public path: ${src}`);
      }
      const assetPath = `public${src}`;
      const changedAsset = byPath.get(assetPath);
      if (changedAsset?.operation === "delete" || (!treePathSet.has(assetPath) && !changedAsset)) {
        throw new RepositoryInputError(`Referenced media does not exist in this repository: ${src}`);
      }
    }
  }
}

export async function listRepositoryCollections(session: ContentRepositorySession) {
  const current = await head(session);
  const tree = await treeAt(session, current.repository.full_name, current.treeSha);
  const collections = new Map<string, Set<string>>();
  for (const item of tree.tree) {
    const collectionMatch = item.type === "blob" && item.path.match(/^content\/collections\/([a-z0-9-]+)\/collection\.json$/);
    if (collectionMatch) {
      if (!collections.has(collectionMatch[1]!)) collections.set(collectionMatch[1]!, new Set<string>());
      continue;
    }
    const match = item.type === "blob" && item.path.match(/^content\/collections\/([a-z0-9-]+)\/([a-z0-9-]+)\/index\.md$/);
    if (!match) continue;
    const collectionSlug = match[1]!;
    const entrySlug = match[2]!;
    const entries = collections.get(collectionSlug) ?? new Set<string>();
    entries.add(entrySlug);
    collections.set(collectionSlug, entries);
  }
  return {
    repository: current.repository.full_name,
    branch: current.repository.default_branch,
    head: current.revision,
    collections: [...collections.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([slug, entries]) => ({
      slug,
      entries: [...entries].sort((a, b) => a.localeCompare(b)),
    })),
  };
}

export async function readRepositoryFile(session: ContentRepositorySession, path: string) {
  validateRepositoryPath(path);
  const current = await head(session);
  const file = await fileAt(session, current.repository.full_name, path, current.repository.default_branch);
  if (file.type !== "file" || file.size > maxTextFileBytes) {
    throw new RepositoryInputError("Repository file is not a supported text file or exceeds the size limit.");
  }
  return {
    path: file.path,
    sha: file.sha,
    encoding: "base64" as const,
    content: file.content.replace(/\s/g, ""),
    size: file.size,
    head: current.revision,
  };
}

export async function commitRepositoryChanges(session: ContentRepositorySession, request: RepositoryCommitRequest) {
  if (!request.message.trim() || request.message.length > 120) {
    throw new RepositoryInputError("Commit messages must contain between 1 and 120 characters.");
  }
  if (!request.expectedHead || request.changes.length < 1 || request.changes.length > 20) {
    throw new RepositoryInputError("A current branch head and between 1 and 20 file changes are required.");
  }
  const totalBytes = request.changes.reduce((sum, change) => {
    validateRepositoryPath(change.path);
    if (change.operation === "delete") {
      if (change.path.startsWith("public/images/")) {
        throw new RepositoryInputError("Image deletion is not enabled in the CMS; remove image references first.");
      }
      return sum;
    }
    const bytes = byteLength(change);
    const isImage = change.path.startsWith("public/images/");
    if (bytes > (isImage ? maxImageBytes : maxTextFileBytes)) {
      throw new RepositoryInputError(`File exceeds the permitted size: ${change.path}`);
    }
    if (isImage && change.encoding !== "base64") {
      throw new RepositoryInputError("Image files must be sent as base64.");
    }
    if (!isImage && change.encoding !== "utf-8") {
      throw new RepositoryInputError("Content files must be sent as UTF-8 text.");
    }
    return sum + bytes;
  }, 0);
  for (const change of request.changes) {
    if (change.operation === "upsert") validateImageBytes(change);
  }
  if (totalBytes > 4 * 1024 * 1024) throw new RepositoryInputError("Commit exceeds the total file size limit.");
  if (new Set(request.changes.map(({ path }) => path)).size !== request.changes.length) {
    throw new RepositoryInputError("A commit cannot contain duplicate file paths.");
  }

  const current = await head(session);
  if (current.revision !== request.expectedHead) {
    throw new RepositoryConflictError("The branch changed since it was loaded. Reload the entry before saving.");
  }
  const tree = await treeAt(session, current.repository.full_name, current.treeSha);
  const existing = new Map(tree.tree.filter(({ type }) => type === "blob").map((item) => [item.path, item]));

  for (const change of request.changes) {
    const file = existing.get(change.path);
    if (change.operation === "delete" || change.expectedSha) {
      if (!file || file.sha !== change.expectedSha) {
        throw new RepositoryConflictError(`File changed since it was loaded: ${change.path}`);
      }
    } else if (file) {
      throw new RepositoryConflictError(`File already exists: ${change.path}`);
    }
  }

  await validateEntryChanges(
    session,
    current.repository.full_name,
    current.repository.default_branch,
    tree.tree,
    request.changes,
  );

  const treeEntries = await Promise.all(request.changes.map(async (change) => {
    if (change.operation === "delete") {
      return { path: change.path, mode: "100644", type: "blob", sha: null };
    }
    const blob = await githubApi<GitHubContent>(
      `/repos/${githubPath(current.repository.full_name)}/git/blobs`,
      session.accessToken,
      {
        method: "POST",
        body: JSON.stringify({ content: change.content, encoding: change.encoding }),
      },
    );
    return { path: change.path, mode: "100644", type: "blob", sha: blob.sha };
  }));

  const createdTree = await githubApi<{ sha: string }>(
    `/repos/${githubPath(current.repository.full_name)}/git/trees`,
    session.accessToken,
    { method: "POST", body: JSON.stringify({ base_tree: current.treeSha, tree: treeEntries }) },
  );
  const createdCommit = await githubApi<{ sha: string; html_url: string }>(
    `/repos/${githubPath(current.repository.full_name)}/git/commits`,
    session.accessToken,
    {
      method: "POST",
      body: JSON.stringify({ message: request.message.trim(), tree: createdTree.sha, parents: [current.revision] }),
    },
  );

  try {
    await githubApi(
      `/repos/${githubPath(current.repository.full_name)}/git/refs/heads/${encodeURIComponent(current.repository.default_branch)}`,
      session.accessToken,
      { method: "PATCH", body: JSON.stringify({ sha: createdCommit.sha, force: false }) },
    );
  } catch (error) {
    if (typeof error === "object" && error !== null && "status" in error && error.status === 422) {
      throw new RepositoryConflictError("The branch moved during this save. Reload before trying again.");
    }
    throw error;
  }

  return { revision: createdCommit.sha, url: createdCommit.html_url };
}

export class GitHubContentRepository implements ContentRepository {
  listCollections(session: ContentRepositorySession) {
    return listRepositoryCollections(session);
  }

  readFile(session: ContentRepositorySession, path: string) {
    return readRepositoryFile(session, path);
  }

  commit(session: ContentRepositorySession, request: RepositoryCommitRequest) {
    return commitRepositoryChanges(session, request);
  }
}
