import { getServerConfig } from "./server-config";
import { GitHubApiError, githubApi, githubPath } from "./github-api";
import type { UserSession } from "./sealed-cookie";

type GitHubUser = { id: number; login: string; name: string | null };
type GitHubRepository = {
  id: number;
  full_name: string;
  default_branch: string;
  permissions?: { push?: boolean; pull?: boolean };
};
type Installation = {
  id: number;
  account: { login: string };
  permissions?: { contents?: "read" | "write" };
};
type AccessibleRepository = { id: number; full_name: string; permissions?: { push?: boolean } };
type PagedInstallations = {
  installations?: Installation[];
  repositories?: AccessibleRepository[];
};

export class RepositoryAuthorizationError extends Error {
  constructor(
    readonly stage: string,
    readonly httpStatus?: number,
  ) {
    super(`Repository authorization failed during ${stage}.`);
  }
}

async function verifyAtStage<T>(stage: string, operation: () => Promise<T>): Promise<T> {
  try {
    return await operation();
  } catch (error) {
    throw new RepositoryAuthorizationError(
      stage,
      error instanceof GitHubApiError ? error.status : undefined,
    );
  }
}

async function allPages<T>(
  path: string,
  token: string,
    select: (result: PagedInstallations) => T[],
): Promise<T[]> {
  const values: T[] = [];
  for (let page = 1; page <= 10; page += 1) {
    const result = await githubApi<PagedInstallations>(
      `${path}${path.includes("?") ? "&" : "?"}per_page=100&page=${page}`,
      token,
    );
    const pageValues = select(result);
    values.push(...pageValues);
    if (pageValues.length < 100) return values;
  }
  throw new Error("GitHub returned more than 1000 installation records.");
}

export async function verifyRepositoryAuthorization(accessToken: string): Promise<{
  user: GitHubUser;
  repository: GitHubRepository;
  installationId: number;
}> {
  const { repositoryId } = getServerConfig();
  const [user, repository] = await verifyAtStage("load_user_and_repository", () => Promise.all([
    githubApi<GitHubUser>("/user", accessToken),
    githubApi<GitHubRepository>(`/repositories/${encodeURIComponent(repositoryId)}`, accessToken),
  ]));

  if (String(repository.id) !== repositoryId || !repository.full_name || !repository.default_branch) {
    throw new RepositoryAuthorizationError("configured_repository_match");
  }
  if (repository.permissions?.push !== true) {
    throw new RepositoryAuthorizationError("user_write_permission");
  }

  const installations = await verifyAtStage("user_installations_list", () => allPages<Installation>(
    "/user/installations",
    accessToken,
    (result) => result.installations ?? [],
  ));
  const repositoryOwner = repository.full_name.split("/")[0];
  const matchingInstallations = installations.filter(
    ({ account }) => account.login.toLowerCase() === repositoryOwner.toLowerCase(),
  );
  if (matchingInstallations.length === 0) {
    throw new RepositoryAuthorizationError("installation_visible_to_user");
  }

  let installationId: number | undefined;
  for (const installation of matchingInstallations) {
    const repositories = await verifyAtStage("installation_repositories_list", () => allPages<AccessibleRepository>(
      `/user/installations/${installation.id}/repositories`,
      accessToken,
      (result) => result.repositories ?? [],
    ));
    const hasConfiguredRepository = repositories.some(({ id }) => String(id) === repositoryId);
    if (hasConfiguredRepository && installation.permissions?.contents === "write") {
      installationId = installation.id;
      break;
    }
  }
  if (installationId === undefined) {
    throw new RepositoryAuthorizationError("app_repository_write_permission");
  }

  return { user, repository, installationId };
}

export function createUserSession(
  accessToken: string,
  expiresInSeconds: number | undefined,
  verified: Awaited<ReturnType<typeof verifyRepositoryAuthorization>>,
): UserSession {
  const localLimitSeconds = 8 * 60 * 60;
  const tokenLimitSeconds = expiresInSeconds && expiresInSeconds > 0 ? expiresInSeconds : localLimitSeconds;
  const expiresAt = Date.now() + Math.min(localLimitSeconds, tokenLimitSeconds) * 1000;

  return {
    accessToken,
    user: { id: verified.user.id, login: verified.user.login, name: verified.user.name },
    repository: {
      id: verified.repository.id,
      fullName: verified.repository.full_name,
      defaultBranch: verified.repository.default_branch,
      installationId: verified.installationId,
    },
    expiresAt,
  };
}

export function repositoryApiPath(session: UserSession, path: string): string {
  const { repositoryId } = getServerConfig();
  if (String(session.repository.id) !== repositoryId) {
    throw new Error("Session repository does not match this SADF deployment.");
  }
  return `/repositories/${encodeURIComponent(repositoryId)}${path ? `/${githubPath(path)}` : ""}`;
}
