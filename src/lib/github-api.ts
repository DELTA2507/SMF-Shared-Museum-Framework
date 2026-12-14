export class GitHubApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly details?: unknown,
  ) {
    super(message);
  }
}

export async function githubApi<T>(path: string, accessToken: string, init: RequestInit = {}): Promise<T> {
  const response = await fetch(`https://api.github.com${path}`, {
    ...init,
    headers: {
      Accept: "application/vnd.github+json",
      Authorization: `Bearer ${accessToken}`,
      "X-GitHub-Api-Version": "2026-03-10",
      ...(init.body ? { "Content-Type": "application/json" } : {}),
      ...init.headers,
    },
    signal: AbortSignal.timeout(15000),
  });
  const body = await response.json().catch(() => undefined) as unknown;
  if (!response.ok) {
    const message = typeof body === "object" && body !== null && "message" in body
      ? String(body.message)
      : `GitHub API request failed with status ${response.status}.`;
    throw new GitHubApiError(message, response.status, body);
  }
  return body as T;
}

export function githubPath(value: string): string {
  return value.split("/").map(encodeURIComponent).join("/");
}
