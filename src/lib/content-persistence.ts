export type ContentRepositorySession = {
  accessToken: string;
  repository: {
    id: number;
    fullName: string;
    defaultBranch: string;
    installationId: number;
  };
};

export type RepositoryChange =
  | { path: string; operation: "upsert"; content: string; encoding: "utf-8" | "base64"; expectedSha?: string }
  | { path: string; operation: "delete"; expectedSha: string };

export type RepositoryCommitRequest = {
  message: string;
  expectedHead: string;
  changes: RepositoryChange[];
};

export type RepositoryCommitResult = {
  revision: string;
  url: string;
};

export type RepositoryFile = {
  path: string;
  sha: string;
  encoding: "base64";
  content: string;
  size: number;
  head: string;
};

export type RepositoryCollectionList = {
  repository: string;
  branch: string;
  head: string;
  collections: Array<{ slug: string; entries: string[] }>;
};

export interface ContentRepository {
  listCollections(session: ContentRepositorySession): Promise<RepositoryCollectionList>;
  readFile(session: ContentRepositorySession, path: string): Promise<RepositoryFile>;
  commit(session: ContentRepositorySession, request: RepositoryCommitRequest): Promise<RepositoryCommitResult>;
}
