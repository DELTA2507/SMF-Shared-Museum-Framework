import assert from "node:assert/strict";
import { test } from "node:test";
import { apiErrorResponse } from "../src/lib/api-errors.ts";
import { resolveAdminPageState } from "../src/lib/admin-page-state.ts";
import { pendingPollInterval, interpretDeviceTokenResponse } from "../src/lib/device-flow.ts";
import { GitHubApiError } from "../src/lib/github-api.ts";
import { commitRepositoryChanges, RepositoryConflictError } from "../src/lib/github-repository.ts";
import { isConfiguredRepositorySession } from "../src/lib/repository-path.ts";
import { clearDeviceState } from "../src/lib/sealed-cookie.ts";
import { getServerConfig } from "../src/lib/server-config.ts";
import { verifySameOrigin } from "../src/lib/api-security.ts";
import { verifyRepositoryAuthorization } from "../src/lib/github-auth.ts";
import { POST as cancelDeviceEndpoint } from "../src/pages/api/auth/device/cancel.ts";

const repoId = "123456789";
process.env.GITHUB_APP_CLIENT_ID = "test-client-id";
process.env.GITHUB_REPOSITORY_ID = repoId;
process.env.SITE_URL = "http://localhost:4321";
process.env.SESSION_SECRET = Buffer.alloc(32, 7).toString("base64url");

test("device polling preserves pending state and applies GitHub slow_down interval", () => {
  const state = { deviceCode: "private", userCode: "ABCD-EFGH", intervalSeconds: 5, nextPollAt: 0, expiresAt: 50_000 };
  const pending = interpretDeviceTokenResponse({ error: "authorization_pending" }, state, 1000);
  assert.equal(pending.kind, "pending");
  assert.equal(pending.state.nextPollAt, 6000);
  assert.equal(state.nextPollAt, 0, "poll state update is immutable");

  const slowed = interpretDeviceTokenResponse({ error: "slow_down" }, state, 1000);
  assert.equal(slowed.kind, "pending");
  assert.equal(slowed.state.intervalSeconds, 10);
  assert.equal(slowed.state.nextPollAt, 11_000);
});

test("device polling handles expiration and 429 retry instructions", () => {
  const state = { deviceCode: "private", userCode: "ABCD-EFGH", intervalSeconds: 5, nextPollAt: 0, expiresAt: 50_000 };
  assert.equal(interpretDeviceTokenResponse({ error: "expired_token" }, state).kind, "expired");
  assert.equal(pendingPollInterval(429, { status: "pending" }, "7"), 7);
  assert.equal(pendingPollInterval(429, { status: "pending", intervalSeconds: 9 }, "7"), 9);
  assert.equal(pendingPollInterval(429, { status: "failed" }, "7"), undefined);
});

test("device cancellation clears the encrypted device cookie", () => {
  const deleted = [];
  clearDeviceState({ delete: (...args) => deleted.push(args) });
  assert.deepEqual(deleted, [["sadf_device", { path: "/" }]]);
});

test("repository authorization uses the user-token installation endpoints", async () => {
  const originalFetch = globalThis.fetch;
  const calls = [];
  globalThis.fetch = async (input) => {
    const url = new URL(String(input));
    calls.push(url.pathname);
    if (url.pathname === "/user") {
      return Response.json({ id: 1, login: "writer", name: "Writer" });
    }
    if (url.pathname === `/repositories/${repoId}`) {
      return Response.json({
        id: Number(repoId),
        full_name: "museum/archive",
        default_branch: "main",
        permissions: { push: true },
      });
    }
    if (url.pathname === "/user/installations") {
      return Response.json({ installations: [{
        id: 5,
        account: { login: "Museum" },
        permissions: { contents: "write" },
      }] });
    }
    if (url.pathname === "/user/installations/5/repositories") {
      return Response.json({ repositories: [{ id: Number(repoId), full_name: "museum/archive" }] });
    }
    throw new Error(`Unexpected mocked GitHub call: ${url.pathname}`);
  };

  try {
    const result = await verifyRepositoryAuthorization("mock-user-token");
    assert.equal(result.installationId, 5);
    assert.equal(result.repository.full_name, "museum/archive");
    assert.equal(calls.includes("/repos/museum/archive/installation"), false);
    assert.equal(calls.includes(`/user/installations/5/repositories`), true);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("device cancellation endpoint enforces same origin before clearing the cookie", async () => {
  const deleted = [];
  const cookies = { delete: (...args) => deleted.push(args) };
  const foreignRequest = new Request("http://localhost:4321/api/auth/device/cancel", {
    method: "POST", headers: { Origin: "https://attacker.example" },
  });
  const rejected = await cancelDeviceEndpoint({ request: foreignRequest, cookies });
  assert.equal(rejected.status, 403);
  assert.deepEqual(deleted, []);

  const sameOriginRequest = new Request("http://localhost:4321/api/auth/device/cancel", {
    method: "POST", headers: { Origin: "http://localhost:4321" },
  });
  const cancelled = await cancelDeviceEndpoint({ request: sameOriginRequest, cookies });
  assert.equal(cancelled.status, 200);
  assert.deepEqual(deleted, [["sadf_device", { path: "/" }]]);
});

test("GitHub 401 invalidates the encrypted session cookie", async () => {
  const deleted = [];
  const response = apiErrorResponse(new GitHubApiError("sensitive upstream detail", 401), {
    delete: (...args) => deleted.push(args),
  });
  assert.equal(response.status, 401);
  assert.deepEqual(deleted, [["sadf_session", { path: "/" }]]);
  assert.doesNotMatch(await response.text(), /sensitive upstream detail/);
});

test("admin route state handles missing server configuration without reading session", () => {
  const saved = {
    clientId: process.env.GITHUB_APP_CLIENT_ID,
    repositoryId: process.env.GITHUB_REPOSITORY_ID,
    siteUrl: process.env.SITE_URL,
    sessionSecret: process.env.SESSION_SECRET,
  };
  delete process.env.GITHUB_APP_CLIENT_ID;
  const state = resolveAdminPageState(getServerConfig, () => { throw new Error("must not read session"); });
  process.env.GITHUB_APP_CLIENT_ID = saved.clientId;
  process.env.GITHUB_REPOSITORY_ID = saved.repositoryId;
  process.env.SITE_URL = saved.siteUrl;
  process.env.SESSION_SECRET = saved.sessionSecret;
  assert.deepEqual(state, { configurationError: true, session: null });
});

test("repository isolation accepts only the configured repository ID", () => {
  assert.equal(isConfiguredRepositorySession(repoId, repoId), true);
  assert.equal(isConfiguredRepositorySession("987654321", repoId), false);
});

test("origin validation rejects missing and foreign origins and accepts the configured origin", () => {
  assert.equal(verifySameOrigin(new Request("http://localhost:4321/api/mutate", { method: "POST" })).status, 403);
  assert.equal(verifySameOrigin(new Request("http://localhost:4321/api/mutate", {
    method: "POST", headers: { Origin: "https://attacker.example" },
  })).status, 403);
  assert.equal(verifySameOrigin(new Request("http://localhost:4321/api/mutate", {
    method: "POST", headers: { Origin: "http://localhost:4321" },
  })), undefined);
});

test("atomic commit reports a branch update race as a conflict", async () => {
  assert.equal(getServerConfig().repositoryId, repoId);
  const originalFetch = globalThis.fetch;
  const calls = [];
  let blobCount = 0;
  globalThis.fetch = async (input, init = {}) => {
    const url = new URL(String(input));
    const method = init.method ?? "GET";
    calls.push({ path: url.pathname, method, body: init.body ? JSON.parse(String(init.body)) : undefined });
    if (url.pathname === `/repositories/${repoId}` && method === "GET") {
      return Response.json({ id: Number(repoId), full_name: "museum/archive", default_branch: "main" });
    }
    if (url.pathname.endsWith("/git/ref/heads/main") && method === "GET") {
      return Response.json({ object: { sha: "head-current" } });
    }
    if (url.pathname.endsWith("/git/commits/head-current") && method === "GET") {
      return Response.json({ sha: "head-current", tree: { sha: "tree-current" } });
    }
    if (url.pathname.endsWith("/git/trees/tree-current") && method === "GET") {
      return Response.json({ tree: [
        { path: "content/collections/stories/collection.json", sha: "collection-sha", type: "blob" },
        { path: "content/collections/stories/entry/index.md", sha: "markdown-sha", type: "blob" },
        { path: "content/collections/stories/entry/data.json", sha: "metadata-sha", type: "blob" },
      ] });
    }
    if (url.pathname.endsWith("/contents/content/collections/stories/collection.json") && method === "GET") {
      return Response.json({ type: "file", path: "content/collections/stories/collection.json", sha: "collection-sha", encoding: "base64", content: Buffer.from(JSON.stringify({ title: "Stories", description: "Stories", metadata: {} })).toString("base64"), size: 65 });
    }
    if (url.pathname.endsWith("/git/blobs") && method === "POST") {
      blobCount += 1;
      return Response.json({ sha: `blob-${blobCount}` });
    }
    if (url.pathname.endsWith("/git/trees") && method === "POST") return Response.json({ sha: "new-tree" });
    if (url.pathname.endsWith("/git/commits") && method === "POST") return Response.json({ sha: "new-commit", html_url: "https://github.com/museum/archive/commit/new-commit" });
    if (url.pathname.endsWith("/git/refs/heads/main") && method === "PATCH") {
      return Response.json({ message: "Reference update failed" }, { status: 422 });
    }
    throw new Error(`Unexpected mocked GitHub call: ${method} ${url.pathname}`);
  };

  try {
    await assert.rejects(commitRepositoryChanges({
      accessToken: "mock-token",
      repository: { id: Number(repoId), fullName: "museum/archive", defaultBranch: "main", installationId: 5 },
    }, {
      message: "Update entry",
      expectedHead: "head-current",
      changes: [
        { path: "content/collections/stories/entry/index.md", operation: "upsert", content: "---\ntitle: Story\nslug: entry\ndescription: Notes\n---\n\nBody", encoding: "utf-8", expectedSha: "markdown-sha" },
        { path: "content/collections/stories/entry/data.json", operation: "upsert", content: "{}", encoding: "utf-8", expectedSha: "metadata-sha" },
      ],
    }), RepositoryConflictError);
    assert.equal(calls.filter(({ path, method }) => path.endsWith("/git/refs/heads/main") && method === "PATCH").length, 1);
    assert.equal(calls.some(({ path }) => path.startsWith("/repos/other/")), false);
  } finally {
    globalThis.fetch = originalFetch;
  }
});
